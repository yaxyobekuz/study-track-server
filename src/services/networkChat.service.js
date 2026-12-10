/**
 * UMUMIY GURUHLAR — «MBSI School xodimlari» va «Rahbarlar».
 *
 * Qoida bitta jumlada:
 *
 * > Butun tarmoqda har biridan BITTA suhbat; a'zolik qo'lda emas,
 * > "kerakli holat → farq → tuzatish" usulida (`classChat.service.js`
 * > bilan AYNI) sinxronlanadi.
 *
 *   staff    — roli `student` bo'lmagan, faol va arxivlanmagan HAR BIR
 *              xodim; ta'sischi va `chat.moderate` egalari — admin.
 *   leaders  — asosiy YOKI qo'shimcha roli `Role.isLeader` bo'lgan faol
 *              xodimlar + ta'sischi; ta'sischi va `chat.moderate` — admin.
 *              ⚠️ Sinf rahbari (`isClassLeader`) bu guruhga KIRMAYDI.
 *
 * ⚠️ NIMA UCHUN RECONCILIATION: xodim yaratish, arxivlash, rol berish,
 * qo'shimcha rol, filiallararo ko'chirish — har biri alohida yo'l va
 * bittasida chaqiruv unutilsa odam jimgina guruhsiz qolardi. To'liq
 * solishtirish o'zini O'ZI tuzatadi (kechki pass).
 *
 * ⚠️ `extraRoles` VA `permissions` FILIAL SCHEMA'SIDA: `user_directory`
 * da faqat asosiy rol bor. Shuning uchun rahbarlar va `chat.moderate`
 * egalari `mapBranches` bilan har filialdan yig'iladi. BIRORTA FILIAL
 * O'QILMASA — «Rahbarlar» dan o'sha sinxronda HECH KIM CHIQARILMAYDI,
 * faqat qo'shiladi: aks holda bitta filial bazasining uzilishi o'sha
 * filialning hamma rahbarini guruhdan chiqarib yuborardi.
 *
 * ⚠️ FAQAT `source = "auto"` QATORLARGA TEGADI va a'zo O'CHIRILMAYDI —
 * `leftAt` qo'yiladi (yozgan xabarlari qoladi, rol qaytarilsa o'sha qator
 * tiklanadi).
 */

const prisma = require("../config/prisma");
const platformPrisma = require("../config/platformPrisma");
const { mapBranches } = require("../helpers/branchIterator");
const { PERMISSIONS } = require("../utils/permissions");
const logger = require("../utils/logger");
const emitter = require("../realtime/emitter");

/** Guruhlarning sozlamasi — tur → nom. */
const GROUPS = Object.freeze({
  staff: { title: "MBSI School xodimlari" },
  leaders: { title: "Rahbarlar" },
});

/** `createdBy` — TIZIM (odam yaratmagan): `ObjectId` shaklidagi nol. */
const SYSTEM_ID = "0".repeat(24);

/** Hodisadan keyingi sinxron kechikishi (`classChat.service.js` bilan AYNI). */
const DEBOUNCE_MS = 3000;
let pendingTimer = null;

/** `chat.moderate` ni beradigan kalitlar (bare bo'lim kaliti ham). */
const MODERATE_KEYS = [PERMISSIONS.CHAT_MODERATE, PERMISSIONS.CHAT_MODERATE.split(".")[0]];

/* ════════════════════════ GURUHNI TOPISH ════════════════════════ */

/**
 * Guruhni topadi yoki ochadi va NOMINI `GROUPS` ga tenglashtiradi.
 *
 * ⚠️ ADVISORY LOCK: `type` bo'yicha yagona indeks yo'q (class/direct
 * qatorlari ham shu jadvalda), ya'ni ikki parallel sinxron ikkita
 * «MBSI School xodimlari» ochib qo'yardi.
 *
 * ⚠️ NOM HAM "KERAKLI HOLAT → FARQ → TUZATISH" bilan boradi (sinf guruhi
 * qayta nomlanishi bilan AYNI, `classChat.service.js`): guruhlar
 * allaqachon ochilgan, ya'ni `GROUPS` dagi nomni o'zgartirish faqat
 * YANGILARIGA ta'sir qilardi va push bildirishnomasi (sarlavha
 * `conversation.title` dan olinadi) eski nom bilan ketaverardi. Endi
 * nomni o'zgartirish BITTA SATR: kechki pass (03:45), hodisadan keyingi
 * sinxron va `npm run chat:bootstrap-staff-group` uni o'zi to'g'rilaydi,
 * migratsiya KERAK EMAS.
 */
async function ensureConversation(type) {
  const { conversation, renamed } = await platformPrisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`chat:network:${type}`}))`;
    const existing = await tx.conversation.findFirst({
      where: { type },
      orderBy: { createdAt: "asc" },
    });
    if (!existing) {
      const created = await tx.conversation.create({
        data: { type, title: GROUPS[type].title, createdBy: SYSTEM_ID },
      });
      return { conversation: created, renamed: false };
    }
    if (existing.title === GROUPS[type].title) return { conversation: existing, renamed: false };
    // Eski nom YOZISHDAN OLDIN olinadi — log va hodisa uchun.
    const previous = existing.title;
    const updated = await tx.conversation.update({
      where: { id: existing.id },
      data: { title: GROUPS[type].title },
    });
    return { conversation: updated, renamed: previous };
  });

  if (renamed) {
    logger.info(`[networkChat] guruh qayta nomlandi: «${renamed}» → «${conversation.title}»`);
    await notifyRenamed(conversation.id);
  }
  return conversation;
}

/**
 * Nom o'zgardi — ochiq ilovalar ro'yxatni qayta o'qisin.
 *
 * ⚠️ XATOSI YUTILADI: nom bazaga yozilgan, push ham undan oladi — real
 * vaqt faqat tezlatgich (`social.md` §7).
 */
async function notifyRenamed(conversationId) {
  try {
    const members = await platformPrisma.conversationMember.findMany({
      where: { conversationId, leftAt: null },
      select: { userId: true },
    });
    emitter.emitToUsers(
      members.map((m) => m.userId),
      "conversation:updated",
      { conversationId },
    );
  } catch (error) {
    logger.warn(`[networkChat] qayta nomlash hodisasi yuborilmadi: ${error.message}`);
  }
}

/* ════════════════════════ KERAKLI HOLAT ════════════════════════ */

/**
 * Filiallardan: kim `chat.moderate` egasi va kim rahbar.
 *
 * @param {string[]} leaderRoles - `isLeader` rollarning `value` lari
 * @returns {Promise<{moderators: Set<string>, leaders: Set<string>, complete: boolean}>}
 */
async function collectFromBranches(leaderRoles) {
  const results = await mapBranches(
    async () => {
      const [mods, leaders] = await Promise.all([
        prisma.user.findMany({
          where: { isActive: true, isArchived: false, permissions: { hasSome: MODERATE_KEYS } },
          select: { id: true },
        }),
        leaderRoles.length
          ? prisma.user.findMany({
              where: {
                isActive: true,
                isArchived: false,
                OR: [{ role: { in: leaderRoles } }, { extraRoles: { hasSome: leaderRoles } }],
              },
              select: { id: true },
            })
          : [],
      ]);
      return { mods: mods.map((u) => u.id), leaders: leaders.map((u) => u.id) };
    },
    { label: "[networkChat]" },
  );

  const moderators = new Set();
  const leaders = new Set();
  let complete = true;
  for (const r of results) {
    if (r.error || !r.value) {
      complete = false;
      continue;
    }
    r.value.mods.forEach((id) => moderators.add(id));
    r.value.leaders.forEach((id) => leaders.add(id));
  }
  return { moderators, leaders, complete };
}

/**
 * Ikkala guruh uchun kerakli a'zolar — `Map<userId, "admin"|"member">`.
 */
async function computeDesired() {
  const [directory, leaderRoleRows] = await Promise.all([
    platformPrisma.userDirectory.findMany({
      where: { role: { not: "student" }, isActive: true, isArchived: false },
      select: { id: true, role: true },
    }),
    platformPrisma.role.findMany({ where: { isLeader: true }, select: { value: true } }),
  ]);

  const { moderators, leaders, complete } = await collectFromBranches(
    leaderRoleRows.map((r) => r.value),
  );
  const activeIds = new Set(directory.map((d) => d.id));
  const owners = new Set(directory.filter((d) => d.role === "owner").map((d) => d.id));
  const isAdmin = (id) => owners.has(id) || moderators.has(id);

  const staff = new Map();
  for (const d of directory) staff.set(d.id, isAdmin(d.id) ? "admin" : "member");

  const leadersMap = new Map();
  for (const id of [...leaders, ...owners]) {
    // Katalogda faol bo'lmagan (arxivlangan) odam qo'shilmaydi.
    if (activeIds.has(id)) leadersMap.set(id, isAdmin(id) ? "admin" : "member");
  }

  return { staff, leaders: leadersMap, complete };
}

/* ════════════════════════ SINXRON ════════════════════════ */

/**
 * Bitta guruhni kerakli holatga keltiradi.
 *
 * @param {"staff"|"leaders"} type
 * @param {Map<string,string>} desired
 * @param {{allowRemove: boolean, allowDemote?: boolean}} options
 */
async function reconcile(type, desired, { allowRemove, allowDemote = true }) {
  const conversation = await ensureConversation(type);
  const current = await platformPrisma.conversationMember.findMany({
    where: { conversationId: conversation.id, source: "auto" },
  });
  const currentMap = new Map(current.map((row) => [row.userId, row]));

  const toAdd = [];
  const toRestore = [];
  const toRoleChange = [];
  for (const [userId, role] of desired) {
    const row = currentMap.get(userId);
    if (!row) toAdd.push({ userId, role });
    else if (row.leftAt) toRestore.push({ userId, role });
    else if (row.role !== role && (allowDemote || role === "admin")) {
      toRoleChange.push({ userId, role });
    }
  }
  const toRemove = allowRemove
    ? current.filter((r) => !r.leftAt && !desired.has(r.userId)).map((r) => r.userId)
    : [];

  if (!toAdd.length && !toRestore.length && !toRoleChange.length && !toRemove.length) {
    return { conversationId: conversation.id, added: 0, removed: 0, roleChanged: 0 };
  }

  // ⚠️ `createMany` + `skipDuplicates`: xodimlar guruhida yuzlab qator
  // bitta so'rovda yoziladi; parallel sinxron ikkinchi qator yozolmaydi
  // (kompozit PK).
  await platformPrisma.$transaction([
    ...(toAdd.length
      ? [
          platformPrisma.conversationMember.createMany({
            data: toAdd.map(({ userId, role }) => ({
              conversationId: conversation.id,
              userId,
              role,
              source: "auto",
            })),
            skipDuplicates: true,
          }),
        ]
      : []),
    ...toRestore.map(({ userId, role }) =>
      platformPrisma.conversationMember.update({
        where: { conversationId_userId: { conversationId: conversation.id, userId } },
        data: { leftAt: null, role },
      }),
    ),
    ...toRoleChange.map(({ userId, role }) =>
      platformPrisma.conversationMember.update({
        where: { conversationId_userId: { conversationId: conversation.id, userId } },
        data: { role },
      }),
    ),
    ...(toRemove.length
      ? [
          platformPrisma.conversationMember.updateMany({
            where: { conversationId: conversation.id, userId: { in: toRemove }, leftAt: null },
            data: { leftAt: new Date() },
          }),
        ]
      : []),
  ]);

  // Yangi a'zoda suhbat DARHOL paydo bo'ladi, chiqarilganda yo'qoladi.
  emitter.emitToUsers(
    [...toAdd, ...toRestore, ...toRoleChange].map((r) => r.userId).concat(toRemove),
    "conversation:updated",
    { conversationId: conversation.id },
  );

  return {
    conversationId: conversation.id,
    added: toAdd.length + toRestore.length,
    removed: toRemove.length,
    roleChanged: toRoleChange.length,
  };
}

/**
 * IKKALA GURUHNI SINXRONLAYDI — kechki pass, hodisa va skript shuni chaqiradi.
 *
 * ⚠️ Filial o'qilmasa (`complete = false`): xodimlar guruhi a'zoligi
 * katalogdan (to'liq), lekin ADMIN rolini tushirish to'xtatiladi;
 * «Rahbarlar» dan hech kim chiqarilmaydi.
 *
 * @returns {Promise<{staff: object, leaders: object, complete: boolean}>}
 */
async function syncAll() {
  const desired = await computeDesired();
  const staff = await reconcile("staff", desired.staff, {
    allowRemove: true,
    allowDemote: desired.complete,
  });
  const leaders = await reconcile("leaders", desired.leaders, {
    allowRemove: desired.complete,
    allowDemote: desired.complete,
  });
  if (!desired.complete) {
    logger.warn("[networkChat] filial o'qilmadi — guruhlardan hech kim chiqarilmadi");
  }
  return { staff, leaders, complete: desired.complete };
}

/**
 * HODISADAN KEYIN SINXRON — debounce bilan, kutilmaydi.
 *
 * ⚠️ XATO YUTILADI: fon ishi; asosiy amal (xodim yaratish, rol berish)
 * orqaga qaytmasligi kerak, kechki pass baribir to'g'rilaydi.
 * ⚠️ Filial konteksti kerak EMAS: `mapBranches` har filialni o'zi o'raydi.
 */
function requestSync() {
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = setTimeout(async () => {
    pendingTimer = null;
    try {
      const result = await syncAll();
      const changed =
        result.staff.added + result.staff.removed + result.leaders.added + result.leaders.removed;
      if (changed) {
        logger.info(
          `[networkChat] xodimlar +${result.staff.added}/-${result.staff.removed}, ` +
            `rahbarlar +${result.leaders.added}/-${result.leaders.removed}`,
        );
      }
    } catch (error) {
      logger.error(`[networkChat] sinxron xatosi: ${error.message}`);
    }
  }, DEBOUNCE_MS);
  pendingTimer.unref?.();
}

module.exports = {
  GROUPS,
  ensureConversation,
  computeDesired,
  reconcile,
  syncAll,
  requestSync,
};
