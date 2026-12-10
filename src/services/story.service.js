/**
 * ISTORIYALAR — xodimlarning kunlik rasm/video/matn lentasi.
 *
 * Qoida bitta jumlada:
 *
 * > Xodim kuniga 3 ta istoriya qo'yadi; u 24 soat LENTADA turadi, keyin
 * > muallif PROFILIDA doimiy qoladi va faqat muallifning o'z qo'li bilan
 * > yo'qoladi. O'quvchi va ota-ona uni faqat KO'RADI va LAYK bosadi.
 *
 * ⚠️ KUNLIK LIMIT POYGASIZ BO'LISHI SHART. Ikki tugmani bir vaqtda bosish
 * (yoki ikki telefon) 4-chi istoriya bermasligi kerak, shuning uchun
 * sanoq ADVISORY LOCK ichida bajariladi.
 *
 * ⚠️ O'CHIRILGANI HAM HISOBLANADI. Aks holda "qo'y → o'chir → qo'y"
 * bilan limitni cheksiz aylanib o'tib bo'lardi. Matnli istoriya ham
 * o'sha 3 taga kiradi.
 *
 * ⚠️ KUN — TOSHKENT KUNI (`tashkentDayKey`, `helpers/lessonHours.js`).
 *
 * ⚠️ KIM NIMANI KO'RADI (biznes qarori, 2026-11-27) — `viewer.kind`:
 *   staff   — hamma istoriya; izohlarni o'qiydi va yozadi;
 *   student — faqat `audience = everyone` va muallif O'Z filialida
 *   parent    ishlaydigan istoriyalar; ko'radi va layk bosadi, xolos:
 *             izoh yo'q (403), sonlar umuman kelmaydi.
 * Ota-ona va bola BITTA `userId` — ularni faqat seans kanali ajratadi,
 * shuning uchun ko'rish/layk kaliti `viewerKind` ni ham o'z ichiga oladi.
 *
 * ⚠️ SONLAR (layk, izoh): istoriya AKTIV (24 soat) paytida hamma xodimga,
 * keyin (profilda) faqat muallifga. Ko'rganlar soni va ro'yxati — faqat
 * muallif va moderatorga.
 */

const platformPrisma = require("../config/platformPrisma");
const mediaService = require("./mediaUpload.service");
const socialAccess = require("./socialAccess.service");
const pushService = require("./push.service");
const emitter = require("../realtime/emitter");
const logger = require("../utils/logger");
const { config } = require("../config/env.config");
const { tashkentDayKey } = require("../helpers/lessonHours");
const {
  BadRequestError,
  NotFoundError,
  ForbiddenError,
  TooManyRequestsError,
} = require("../utils/errors");
const {
  STORY_CAPTION_MAX,
  STORY_COMMENT_MAX,
  cleanText,
} = require("../helpers/socialMedia.helpers");
const { storyCommentPush, STORY_PUSH_ENABLED } = require("../helpers/socialPush.helpers");
const { containsProfanity } = require("../helpers/profanity.helpers");

/** Lentadagi umr — 24 soat. */
const FEED_TTL_MS = 24 * 3600 * 1000;

/** Bir paketda yuboriladigan ko'rishlar soni. */
const MAX_VIEW_BATCH = 50;

/** Ro'yxatlarning sahifasi. */
const LIST_LIMIT = 30;
const LIST_LIMIT_MAX = 100;

/** Xato kodi — mobil ilova shu bo'yicha oyna ko'rsatadi. */
const DAILY_LIMIT_CODE = "STORY_DAILY_LIMIT";

/** Matnli istoriya: yozuv chegarasi va tayyor fonlar (`bg01`…`bg12`). */
const STORY_TEXT_MAX = 300;
const STORY_BACKGROUNDS = Object.freeze(
  Array.from({ length: 12 }, (_, i) => `bg${String(i + 1).padStart(2, "0")}`),
);

const AUDIENCES = Object.freeze(["everyone", "staff"]);
const VIEWER_KINDS = Object.freeze(["staff", "student", "parent"]);

/* ───────────────────────────── KVOTA ───────────────────────────── */

/**
 * Toshkent kunining TUGASHI (UTC instant) — limit qachon tiklanadi.
 *
 * ⚠️ Mahalliy `setHours` ISHLATILMAYDI: server mintaqasi UTC bo'lsa ham,
 * Toshkent yarim tuni UTC da 19:00.
 *
 * @param {Date} [at]
 * @returns {Date}
 */
function tashkentDayEnd(at = new Date()) {
  const shifted = new Date(at.getTime() + 5 * 3600000);
  const nextMidnightUtcShifted = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate() + 1,
  );
  return new Date(nextMidnightUtcShifted - 5 * 3600000);
}

/**
 * Bugun qancha qoldi.
 *
 * @param {{id: string}} actor
 * @returns {Promise<{limit: number, used: number, remaining: number, resetsAt: string}>}
 */
async function getQuota(actor) {
  const dayKey = tashkentDayKey(new Date());
  const used = await platformPrisma.story.count({
    where: { authorId: String(actor.id), dayKey },
  });
  const limit = config.storyDailyLimit;

  return {
    limit,
    used,
    remaining: Math.max(0, limit - used),
    resetsAt: tashkentDayEnd().toISOString(),
  };
}

/* ──────────────────────────── YARATISH ──────────────────────────── */

/**
 * So'rov tanasidan istoriya ma'lumoti — media yoki matnli.
 *
 * ⚠️ IKKI SHAKL ARALASHMAYDI: `uploadId` bilan `text` birga kelsa — xato.
 * Aks holda ilovadagi xato rasmli istoriyaga ko'rinmas yozuv qo'shib
 * yuborardi.
 */
function parseStoryBody(body = {}) {
  const uploadId = String(body.uploadId || "").trim();
  const hasText = body.text != null && String(body.text).trim() !== "";

  const audience = body.audience == null ? "everyone" : String(body.audience);
  if (!AUDIENCES.includes(audience)) {
    throw new BadRequestError("Auditoriya noto'g'ri — everyone yoki staff");
  }

  if (uploadId && hasText) {
    throw new BadRequestError("Istoriya yoki rasm/video, yoki matnli bo'ladi — ikkalasi birga emas");
  }

  if (hasText) {
    const text = cleanText(body.text, STORY_TEXT_MAX);
    const background = String(body.background || "").trim();
    if (!STORY_BACKGROUNDS.includes(background)) {
      throw new BadRequestError("Fon kodi noto'g'ri — bg01 … bg12 dan biri");
    }
    return { type: "text", text, background, caption: null, uploadId: null, audience };
  }

  if (!uploadId) throw new BadRequestError("Fayl tanlanmagan yoki matn yozilmagan");
  return {
    type: "media",
    uploadId,
    caption: cleanText(body.caption, STORY_CAPTION_MAX),
    text: null,
    background: null,
    audience,
  };
}

/**
 * Istoriya qo'yadi.
 *
 * @param {{ actor: object, branchId: string, body: object }} input
 * @returns {Promise<object>}
 */
async function createStory({ actor, branchId, body = {} }) {
  const input = parseStoryBody(body);
  const dayKey = tashkentDayKey(new Date());
  const limit = config.storyDailyLimit;

  const story = await platformPrisma.$transaction(async (tx) => {
    // ⚠️ QULF SANOQDAN OLDIN: izoh fayl boshida.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`story:${actor.id}`}))`;

    const used = await tx.story.count({ where: { authorId: String(actor.id), dayKey } });
    if (used >= limit) {
      const error = new TooManyRequestsError(
        `Bugun ${limit} ta istoriya qo'ydingiz — ertaga yana qo'yasiz`,
      );
      error.details = { code: DAILY_LIMIT_CODE, limit, used, resetsAt: tashkentDayEnd().toISOString() };
      throw error;
    }

    const media = input.uploadId
      ? await mediaService.attachUploadInTx(tx, {
          uploadId: input.uploadId,
          ownerId: String(actor.id),
          kind: ["image", "video"],
        })
      : null;

    const now = new Date();
    return tx.story.create({
      data: {
        authorId: String(actor.id),
        authorBranchId: String(branchId),
        type: input.type,
        audience: input.audience,
        mediaId: media?.id || null,
        caption: input.caption,
        text: input.text,
        background: input.background,
        dayKey,
        expiresAt: new Date(now.getTime() + FEED_TTL_MS),
      },
      include: { media: true },
    });
  });

  // ⚠️ YANGI ISTORIYA UCHUN PUSH YUBORILMAYDI (biznes qarori): 60 xodim
  // kuniga 3 ta qo'ysa, bu kuniga 180 bildirishnoma bo'lardi. Lentada
  // halqa yonishi yetarli — u socket orqali darhol keladi.
  const author = await socialAccess.loadUserCard(actor.id);
  const presented = await presentStory(story, { viewer: authorViewer(actor) });
  emitter.emitToUsers(await storyAudience(story, actor.id), "story:new", {
    story: presented,
    author,
  });

  return presented;
}

/** Muallifning o'zi — javob shakli uchun. */
const authorViewer = (actor) => ({ id: String(actor.id), kind: "staff", isModerator: false });

/**
 * Hodisani kimga yuborish kerak.
 *
 * Xodimlar — hamma (istoriya butun tarmoqqa ko'rinadi). `everyone`
 * istoriyada qo'shimcha: muallif ishlaydigan filiallarning o'quvchilari
 * (ota-ona ilovasi bola bilan bir `userId`, socket xonasi ham bitta).
 *
 * @param {{audience: string, authorId: string}} story
 * @param {string} [exceptId]
 * @returns {Promise<string[]>}
 */
async function storyAudience(story, exceptId = null) {
  const ids = new Set(await staffAudience(exceptId));
  if (story.audience === "everyone") {
    const branches = await authorBranchIds(story.authorId);
    if (branches.length) {
      const students = await platformPrisma.userDirectory.findMany({
        where: {
          role: "student",
          isActive: true,
          isArchived: false,
          branchId: { in: branches },
        },
        select: { id: true },
      });
      for (const row of students) ids.add(row.id);
    }
  }
  return [...ids];
}

/**
 * Lentani ko'radigan BARCHA xodimlar.
 *
 * @param {string} [exceptId] - o'zini chiqarib tashlash (`story:new` da)
 * @returns {Promise<string[]>}
 */
async function staffAudience(exceptId = null) {
  const rows = await platformPrisma.userDirectory.findMany({
    where: { role: { not: "student" }, isActive: true, isArchived: false },
    select: { id: true },
  });
  return rows.map((r) => r.id).filter((id) => id !== String(exceptId || ""));
}

/**
 * LAYK VA IZOH SONI — ISTORIYANI KO'RIB TURGAN HAMMAGA (biznes qarori,
 * 2026-12-10): `story:stats { storyId, likesCount, commentsCount }`.
 *
 * Ilgari `story:liked` / `story:unliked` / `story:commented` FAQAT
 * muallifga ketardi, ya'ni boshqaning istoriyasini ko'rib turgan odam
 * yangi sonni bilmasdi — ilova shu sababli istoriya ochiq turganda har
 * 4 soniyada `GET /social/stories/:id` so'rab turardi. Bitta hodisa shu
 * so'rashni butunlay yopadi.
 *
 * ⚠️ SONLAR `visibleCounts` QOIDASIGA BO'YSUNADI:
 * - FAQAT XODIMGA (`staffAudience`, `storyAudience` EMAS): o'quvchi va
 *   ota-onaga HECH QANDAY son ko'rsatilmaydi, ya'ni ularga raqam yuborish
 *   qoidani buzardi va ekranda hech narsani ham o'zgartirmasdi;
 * - KO'RISHLAR SONI YO'Q: u faqat muallif va moderatorga ko'rinadi,
 *   muallif esa uni avvalgidek `story:viewed` dan oladi;
 * - LENTADAN CHIQQAN istoriyada sonlar faqat MUALLIFGA ko'rinadi, shu
 *   sababli hodisa ham faqat unga ketadi (moderator o'sha sonlarni ekran
 *   ochilganda oladi).
 *
 * ⚠️ Muallifga atalgan ESKI hodisalar (`story:liked` va boshqalar) JOYIDA
 * QOLDI: ularda "kim bosdi" bor, bu hodisada esa faqat yig'ma son.
 *
 * @param {object|null} story - tranzaksiya qaytargan YANGI qator.
 */
async function emitStats(story) {
  if (!story || story.deletedAt) return;
  const targets = isActive(story) ? await staffAudience() : [story.authorId];
  emitter.emitToUsers(targets, "story:stats", {
    storyId: story.id,
    likesCount: story.likesCount,
    commentsCount: story.commentsCount,
  });
}

/* ───────────────────── O'QUVCHI / OTA-ONA QAMROVI ───────────────────── */

/**
 * Muallif qaysi filiallarda ishlaydi (uy filiali ham).
 *
 * ⚠️ OWNER HAMMA FILIALDA (root `CLAUDE.md`): u har filial schema'sida
 * biriktirish yozuvisiz mavjud, ya'ni `user_branch_access` da qatori
 * bo'lmasligi mumkin.
 */
async function authorBranchIds(authorId) {
  const [dir, access] = await Promise.all([
    platformPrisma.userDirectory.findUnique({
      where: { id: String(authorId) },
      select: { branchId: true, role: true },
    }),
    platformPrisma.userBranchAccess.findMany({
      where: { userId: String(authorId) },
      select: { branchId: true },
    }),
  ]);
  if (!dir) return [];
  if (dir.role === "owner") {
    const all = await platformPrisma.branch.findMany({ select: { id: true } });
    return all.map((b) => b.id);
  }
  return [...new Set([dir.branchId, ...access.map((a) => a.branchId)])];
}

/**
 * Berilgan mualliflardan qaysilari `branchId` filialida ishlaydi.
 *
 * ⚠️ BITTA SO'ROV JUFTI, N+1 YO'Q: lenta 300 muallifni bir vaqtda
 * tekshiradi.
 *
 * @param {string[]} authorIds
 * @param {string} branchId
 * @returns {Promise<Set<string>>}
 */
async function authorsWorkingIn(authorIds, branchId) {
  const ids = [...new Set(authorIds.map(String))];
  if (ids.length === 0 || !branchId) return new Set();

  const [dirs, access] = await Promise.all([
    platformPrisma.userDirectory.findMany({
      where: { id: { in: ids } },
      select: { id: true, branchId: true, role: true },
    }),
    platformPrisma.userBranchAccess.findMany({
      where: { userId: { in: ids }, branchId: String(branchId) },
      select: { userId: true },
    }),
  ]);

  const result = new Set(access.map((a) => a.userId));
  for (const d of dirs) {
    if (d.branchId === String(branchId) || d.role === "owner") result.add(d.id);
  }
  return result;
}

/**
 * Istoriya shu odamga ko'rinadimi.
 *
 * ⚠️ O'QUVCHIGA "YO'Q" DEGANI 404, 403 EMAS: 403 istoriya BORLIGINI
 * aytib qo'yardi ("faqat xodimlarga" istoriyalarni id bo'yicha sanab
 * chiqish yo'li).
 */
async function assertCanSee(story, viewer) {
  if (viewer.kind === "staff") return;
  if (story.audience !== "everyone") throw new NotFoundError("Istoriya topilmadi");
  const allowed = await authorsWorkingIn([story.authorId], viewer.branchId);
  if (!allowed.has(story.authorId)) throw new NotFoundError("Istoriya topilmadi");
}

/**
 * «MENING USTOZLARIM» — o'quvchining sinf guruhlaridagi xodimlar
 * (dars beradiganlar, sinf rahbari, tyutor).
 *
 * ⚠️ MANBA — SINF GURUHI A'ZOLIGI (platforma): u `classChat.service.js`
 * sinxroni bilan AYNI qoidada yuritiladi, ya'ni filial bazasiga qayta
 * borib ikkinchi "ustozlar ro'yxati" yozilmaydi.
 */
async function myTeacherIds(studentId) {
  const mine = await platformPrisma.conversationMember.findMany({
    where: { userId: String(studentId), leftAt: null, conversation: { type: "class" } },
    select: { conversationId: true },
  });
  if (mine.length === 0) return new Set();

  const admins = await platformPrisma.conversationMember.findMany({
    where: {
      conversationId: { in: mine.map((m) => m.conversationId) },
      leftAt: null,
      role: { in: ["admin", "owner"] },
    },
    select: { userId: true },
  });
  return new Set(admins.map((a) => a.userId));
}

/* ─────────────────────────────── LENTA ─────────────────────────────── */

/**
 * BOSH SAHIFADAGI LENTA — muallif bo'yicha guruhlangan aktiv istoriyalar.
 *
 * Tartib (xodim): o'zim → ko'rilmaganlar (eng yangisi tepada) →
 * ko'rilganlar. O'quvchi va ota-ona: «Mening ustozlarim» → ko'rilmaganlar
 * → ko'rilganlar. Muallif ichida eskidan yangiga (o'qish tartibi).
 *
 * @param {{ viewer: object, scope?: "all"|"branch" }} input
 */
async function getFeed({ viewer, scope = "all" }) {
  const now = new Date();
  const viewerId = String(viewer.id);
  const isFamily = viewer.kind !== "staff";

  const stories = await platformPrisma.story.findMany({
    where: {
      deletedAt: null,
      expiresAt: { gt: now },
      ...(isFamily ? { audience: "everyone" } : {}),
      ...(!isFamily && scope === "branch" ? { authorBranchId: String(viewer.branchId) } : {}),
    },
    include: {
      media: true,
      views: { where: { viewerId, viewerKind: viewer.kind }, select: { viewedAt: true } },
      likes: { where: { userId: viewerId, userKind: viewer.kind }, select: { createdAt: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  if (stories.length === 0) return [];

  const visibleAuthors = isFamily
    ? await authorsWorkingIn(stories.map((s) => s.authorId), viewer.branchId)
    : null;
  const teachers = isFamily ? await myTeacherIds(viewerId) : new Set();

  // ⚠️ ARXIVLANGAN / FAOLSIZ MUALLIF LENTADAN CHIQADI (o'chirilmaydi).
  const cards = await socialAccess.loadUserCards(stories.map((s) => s.authorId));

  const groups = new Map();
  for (const story of stories) {
    if (visibleAuthors && !visibleAuthors.has(story.authorId)) continue;
    const author = cards.get(story.authorId);
    if (!author || author.isArchived || author.isActive === false) continue;

    if (!groups.has(story.authorId)) {
      groups.set(story.authorId, { author, stories: [], hasUnseen: false, latestAt: story.createdAt });
    }
    const group = groups.get(story.authorId);
    const seen = story.views.length > 0;
    group.stories.push(
      await presentStory(story, { viewer, seen, liked: story.likes.length > 0 }),
    );
    if (!seen && story.authorId !== viewerId) group.hasUnseen = true;
    if (story.createdAt > group.latestAt) group.latestAt = story.createdAt;
  }

  const list = [...groups.values()].map((g) => ({
    author: g.author,
    isMyTeacher: teachers.has(g.author.id),
    hasUnseen: g.hasUnseen,
    latestAt: g.latestAt.toISOString(),
    stories: g.stories,
  }));

  list.sort((a, b) => {
    const firstA = isFamily ? (a.isMyTeacher ? 0 : 1) : a.author.id === viewerId ? 0 : 1;
    const firstB = isFamily ? (b.isMyTeacher ? 0 : 1) : b.author.id === viewerId ? 0 : 1;
    if (firstA !== firstB) return firstA - firstB;
    if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
    return b.latestAt.localeCompare(a.latestAt);
  });

  return list;
}

/**
 * BITTA ISTORIYA — push'dan yoki havoladan ochilganda.
 *
 * ⚠️ 24 SOATDAN O'TGANI 404 BERMAYDI: u profil istoriyasi bo'lib qoladi.
 * 404 faqat O'CHIRILGANDA (yoki o'quvchiga ko'rinmasa).
 */
async function getStory({ viewer, id }) {
  const story = await loadStory(id);
  await assertCanSee(story, viewer);

  const [view, like] = await Promise.all([
    platformPrisma.storyView.findUnique({
      where: {
        storyId_viewerId_viewerKind: {
          storyId: story.id,
          viewerId: String(viewer.id),
          viewerKind: viewer.kind,
        },
      },
      select: { viewedAt: true },
    }),
    platformPrisma.storyLike.findUnique({
      where: {
        storyId_userId_userKind: { storyId: story.id, userId: String(viewer.id), userKind: viewer.kind },
      },
      select: { createdAt: true },
    }),
  ]);

  const author = await socialAccess.loadUserCard(story.authorId);
  return {
    ...(await presentStory(story, { viewer, seen: Boolean(view), liked: Boolean(like) })),
    author,
  };
}

/**
 * PROFIL ISTORIYALARI — odamning hamma istoriyalari, eng yangisi tepada.
 *
 * ⚠️ O'QUVCHI VA OTA-ONA faqat `everyone` istoriyalarni va faqat o'z
 * filialida ishlaydigan ustozning profilida ko'radi.
 *
 * @param {{viewer: object, userId: string, cursor?: string, limit?: number}} input
 */
async function getUserStories({ viewer, userId, cursor, limit }) {
  const take = clampLimit(limit);
  const author = await socialAccess.loadUserCard(userId);
  if (!author) throw new NotFoundError("Foydalanuvchi topilmadi");

  const isFamily = viewer.kind !== "staff";
  if (isFamily) {
    const ok = await authorsWorkingIn([String(userId)], viewer.branchId);
    if (!ok.has(String(userId))) throw new NotFoundError("Foydalanuvchi topilmadi");
  }

  const viewerId = String(viewer.id);
  const where = {
    authorId: String(userId),
    deletedAt: null,
    ...(isFamily ? { audience: "everyone" } : {}),
  };

  const rows = await platformPrisma.story.findMany({
    where,
    include: {
      media: true,
      views: { where: { viewerId, viewerKind: viewer.kind }, select: { viewedAt: true } },
      likes: { where: { userId: viewerId, userKind: viewer.kind }, select: { createdAt: true } },
    },
    orderBy: { createdAt: "desc" },
    take: take + 1,
    ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;

  const items = [];
  for (const story of page) {
    items.push(
      // eslint-disable-next-line no-await-in-loop
      await presentStory(story, {
        viewer,
        seen: story.views.length > 0,
        liked: story.likes.length > 0,
      }),
    );
  }

  return {
    author,
    storiesCount: await platformPrisma.story.count({ where }),
    items,
    pagination: { nextCursor: hasMore ? page[page.length - 1].id : null, hasMore },
  };
}

/* ─────────────────────────── O'CHIRISH ─────────────────────────── */

/**
 * Muallif yoki moderator o'chiradi.
 *
 * ⚠️ SOFT DELETE: qator qoladi (kunlik limitda hisoblanadi) va media
 * 30 kundan keyin o'chiriladi (`storyMediaPurge`).
 */
async function deleteStory({ actor, id }) {
  const story = await loadStory(id);
  const isAuthor = story.authorId === String(actor.id);
  if (!isAuthor && !socialAccess.isStoryModerator(actor)) {
    throw new ForbiddenError("Bu istoriyani o'chirish huquqi sizda yo'q");
  }

  await platformPrisma.story.update({
    where: { id: story.id },
    data: { deletedAt: new Date(), deletedBy: String(actor.id) },
  });

  emitter.emitToUsers(await storyAudience(story), "story:deleted", { storyId: story.id });

  if (!isAuthor) {
    pushService.sendToUsers([story.authorId], {
      title: "Istoriyangiz olib tashlandi",
      body: "Moderator istoriyangizni olib tashladi",
      data: { type: "story", event: "removed", storyId: story.id },
    });
  }

  return { id: story.id, deleted: true };
}

/* ──────────────────── KO'RISH / LAYK / IZOH ──────────────────── */

/**
 * KO'RISHLAR PAKETI — ilova 2–3 sekundda bir yuboradi.
 *
 * ⚠️ IDEMPOTENT: `createMany` + `skipDuplicates`, sanoqchi esa faqat
 * HAQIQATAN yozilgan qatorlar soniga oshadi.
 *
 * ⚠️ MUALLIFNING O'Z KO'RISHI YOZILMAYDI; ko'rinmaydigan istoriya
 * (o'quvchi "faqat xodimlarga" id sini yuborsa) jim o'tkazib yuboriladi.
 */
async function recordViews({ viewer, storyIds = [] }) {
  const ids = [...new Set(storyIds.filter(Boolean).map(String))].slice(0, MAX_VIEW_BATCH);
  if (ids.length === 0) return { recorded: 0 };

  const isFamily = viewer.kind !== "staff";
  const stories = await platformPrisma.story.findMany({
    where: { id: { in: ids }, deletedAt: null, ...(isFamily ? { audience: "everyone" } : {}) },
    select: { id: true, authorId: true },
  });

  const viewerId = String(viewer.id);
  let targets = stories.filter((s) => !(viewer.kind === "staff" && s.authorId === viewerId));
  if (isFamily && targets.length) {
    const allowed = await authorsWorkingIn(targets.map((s) => s.authorId), viewer.branchId);
    targets = targets.filter((s) => allowed.has(s.authorId));
  }
  if (targets.length === 0) return { recorded: 0 };

  let recorded = 0;
  for (const story of targets) {
    // Har istoriya O'Z tranzaksiyasida (ommaviy amallar doktrinasi).
    // eslint-disable-next-line no-await-in-loop
    const added = await platformPrisma.$transaction(async (tx) => {
      const { count } = await tx.storyView.createMany({
        data: [{ storyId: story.id, viewerId, viewerKind: viewer.kind }],
        skipDuplicates: true,
      });
      if (count === 1) {
        await tx.story.update({
          where: { id: story.id },
          data: { viewsCount: { increment: 1 } },
        });
      }
      return count;
    });

    if (added === 1) {
      recorded += 1;
      emitter.emitToUser(story.authorId, "story:viewed", {
        storyId: story.id,
        viewerId,
        viewerKind: viewer.kind,
      });
    }
  }

  return { recorded };
}

/** Layk qo'yish — idempotent. */
async function like({ viewer, id }) {
  const story = await loadStory(id);
  await assertCanSee(story, viewer);
  const userId = String(viewer.id);

  const fresh = await platformPrisma.$transaction(async (tx) => {
    const { count } = await tx.storyLike.createMany({
      data: [{ storyId: story.id, userId, userKind: viewer.kind }],
      skipDuplicates: true,
    });
    if (count !== 1) return null;
    // ⚠️ YANGI SONLAR TRANZAKSIYANING O'ZIDAN olinadi: keyin qayta
    // o'qilsa, oraliqdagi boshqa layk hisobga tushib, hodisa bilan
    // javobdagi son bir-biriga mos kelmay qolardi.
    return tx.story.update({
      where: { id: story.id },
      data: { likesCount: { increment: 1 } },
    });
  });

  if (fresh) {
    if (!(viewer.kind === "staff" && story.authorId === userId)) {
      emitter.emitToUser(story.authorId, "story:liked", {
        storyId: story.id,
        userId,
        userKind: viewer.kind,
      });
      // ⚠️ PUSH YUBORILMAYDI (`STORY_PUSH_ENABLED`, biznes qarori
      // 2026-12-10). Yoqilsa — `storyLikeDigest` 10 daqiqada bir paket
      // qilib yuboradi ("Ali va yana 4 kishi").
    }
    await emitStats(fresh);
  }

  return likeResult(story.id, viewer, true, fresh);
}

/** Laykni olish — idempotent. */
async function unlike({ viewer, id }) {
  const story = await loadStory(id);
  await assertCanSee(story, viewer);
  const userId = String(viewer.id);

  const fresh = await platformPrisma.$transaction(async (tx) => {
    const { count } = await tx.storyLike.deleteMany({
      where: { storyId: story.id, userId, userKind: viewer.kind },
    });
    if (count !== 1) return null;
    return tx.story.update({
      where: { id: story.id },
      data: { likesCount: { decrement: 1 } },
    });
  });

  if (fresh) {
    emitter.emitToUser(story.authorId, "story:unliked", {
      storyId: story.id,
      userId,
      userKind: viewer.kind,
    });
    await emitStats(fresh);
  }
  return likeResult(story.id, viewer, false, fresh);
}

/**
 * `{ liked, likesCount? }` — son LENTADAGI qoida bo'yicha.
 *
 * @param {object|null} [updated] - tranzaksiya qaytargan qator; bo'lmasa
 *   (amal idempotent takror bo'lsa) qator qayta o'qiladi.
 */
async function likeResult(storyId, viewer, liked, updated = null) {
  const fresh = updated || (await platformPrisma.story.findUnique({ where: { id: storyId } }));
  const counts = visibleCounts(fresh, viewer);
  return { liked, ...(counts.likesCount != null ? { likesCount: counts.likesCount } : {}) };
}

/**
 * Izoh yozish va o'qish huquqi — FAQAT XODIM (route darajasida ham
 * to'silgan). Aktiv istoriyada hamma xodim, profildagisida faqat muallif
 * (o'qishda — moderator ham).
 */
function assertCommentAccess(story, viewer, { write = false } = {}) {
  if (viewer.kind !== "staff") {
    throw new ForbiddenError("Izohlar faqat xodimlar uchun");
  }
  if (isActive(story)) return;
  const isAuthor = story.authorId === String(viewer.id);
  if (isAuthor) return;
  if (!write && viewer.isModerator) return;
  throw new ForbiddenError(
    write
      ? "Bu istoriya lentadan chiqqan — izohni faqat muallif yozadi"
      : "Bu istoriyaning izohlari faqat muallifga ko'rinadi",
  );
}

/** IZOH yozish. */
async function addComment({ viewer, id, text }) {
  const story = await loadStory(id);
  assertCommentAccess(story, viewer, { write: true });

  const clean = cleanText(text, STORY_COMMENT_MAX);
  if (!clean) throw new BadRequestError("Izoh matni bo'sh");

  const { comment, fresh } = await platformPrisma.$transaction(async (tx) => {
    const row = await tx.storyComment.create({
      data: { storyId: story.id, authorId: String(viewer.id), text: clean },
    });
    const updated = await tx.story.update({
      where: { id: story.id },
      data: { commentsCount: { increment: 1 } },
    });
    return { comment: row, fresh: updated };
  });

  const author = await socialAccess.loadUserCard(viewer.id);

  if (story.authorId !== String(viewer.id)) {
    emitter.emitToUser(story.authorId, "story:commented", {
      storyId: story.id,
      comment: presentComment(comment, author),
    });
    // ⚠️ PUSH YUBORILMAYDI (`STORY_PUSH_ENABLED`, biznes qarori
    // 2026-12-10): ilova yopiq bo'lsa bildirishnomani telefon ko'rsatadi
    // va ilova uni to'xtata olmaydi. Yoqilsa — bitta satr, xabar esa
    // `channelId: "social"` bilan ketadi.
    if (STORY_PUSH_ENABLED) {
      pushService.sendToUsers(
        [story.authorId],
        storyCommentPush({
          storyId: story.id,
          authorName: author?.fullName || "Xodim",
          text: clean,
        }),
      );
    }
  }

  await emitStats(fresh);

  return presentComment(comment, author);
}

/**
 * Izohni TAHRIRLASH — faqat izoh muallifi (biznes qarori, 2026-11-27).
 */
async function editComment({ viewer, id, commentId, text }) {
  const story = await loadStory(id);
  const comment = await loadComment(story, commentId);
  if (viewer.kind !== "staff" || comment.authorId !== String(viewer.id)) {
    throw new ForbiddenError("Faqat o'z izohingizni tahrirlaysiz");
  }

  const clean = cleanText(text, STORY_COMMENT_MAX);
  if (!clean) throw new BadRequestError("Izoh matni bo'sh");

  const updated = await platformPrisma.storyComment.update({
    where: { id: comment.id },
    data: { text: clean, editedAt: new Date() },
  });
  return presentComment(updated, await socialAccess.loadUserCard(viewer.id));
}

/**
 * Izohni O'CHIRISH — FAQAT izoh muallifi.
 *
 * ⚠️ ISTORIYA MUALLIFI HAM, MODERATOR HAM O'CHIRA OLMAYDI (biznes qarori,
 * 2026-11-27): izoh — yozgan odamning gapi. Nomaqbul izoh shikoyat orqali
 * ko'rib chiqiladi.
 */
async function deleteComment({ viewer, id, commentId }) {
  const story = await loadStory(id);
  const comment = await loadComment(story, commentId);
  if (viewer.kind !== "staff" || comment.authorId !== String(viewer.id)) {
    throw new ForbiddenError("Izohni faqat uni yozgan odam o'chiradi");
  }

  const fresh = await platformPrisma.$transaction(async (tx) => {
    await tx.storyComment.update({
      where: { id: comment.id },
      data: { deletedAt: new Date(), deletedBy: String(viewer.id) },
    });
    return tx.story.update({
      where: { id: story.id },
      data: { commentsCount: { decrement: 1 } },
    });
  });

  await emitStats(fresh);

  return { id: comment.id, deleted: true };
}

/* ───────────────────────── RO'YXATLAR ───────────────────────── */

/**
 * `?kind=staff|student|parent` filtri (statistika oynasidagi tablar).
 * Noma'lum qiymat — filtrsiz.
 */
const kindFilter = (kind) => (VIEWER_KINDS.includes(String(kind)) ? String(kind) : null);

/** Kursor: `<userId>:<kind>` — bola va ota-ona bitta `userId`. */
function parseKindCursor(cursor) {
  if (!cursor) return null;
  const [userId, kind] = String(cursor).split(":");
  if (!userId || !VIEWER_KINDS.includes(kind)) return null;
  return { userId, kind };
}

/** KO'RGANLAR — faqat muallif (va moderator). */
async function listViewers({ viewer, id, cursor, limit, kind }) {
  const story = await assertStatsAccess(viewer, id);
  const take = clampLimit(limit);
  const only = kindFilter(kind);
  const from = parseKindCursor(cursor);

  const rows = await platformPrisma.storyView.findMany({
    where: { storyId: story.id, ...(only ? { viewerKind: only } : {}) },
    orderBy: [{ viewedAt: "desc" }, { viewerId: "asc" }],
    take: take + 1,
    ...(from
      ? {
          cursor: {
            storyId_viewerId_viewerKind: {
              storyId: story.id,
              viewerId: from.userId,
              viewerKind: from.kind,
            },
          },
          skip: 1,
        }
      : {}),
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const people = await loadPeople(page.map((r) => ({ userId: r.viewerId, kind: r.viewerKind })));
  const likes = await platformPrisma.storyLike.findMany({
    where: { storyId: story.id, userId: { in: page.map((r) => r.viewerId) } },
    select: { userId: true, userKind: true },
  });
  const liked = new Set(likes.map((l) => `${l.userId}:${l.userKind}`));

  return {
    items: page.map((row) => ({
      ...people(row.viewerId, row.viewerKind),
      viewedAt: row.viewedAt.toISOString(),
      liked: liked.has(`${row.viewerId}:${row.viewerKind}`),
    })),
    pagination: {
      nextCursor: hasMore ? `${page[page.length - 1].viewerId}:${page[page.length - 1].viewerKind}` : null,
      hasMore,
    },
  };
}

/** LAYK BOSGANLAR — faqat muallif (va moderator). */
async function listLikes({ viewer, id, cursor, limit, kind }) {
  const story = await assertStatsAccess(viewer, id);
  const take = clampLimit(limit);
  const only = kindFilter(kind);
  const from = parseKindCursor(cursor);

  const rows = await platformPrisma.storyLike.findMany({
    where: { storyId: story.id, ...(only ? { userKind: only } : {}) },
    orderBy: [{ createdAt: "desc" }, { userId: "asc" }],
    take: take + 1,
    ...(from
      ? {
          cursor: {
            storyId_userId_userKind: { storyId: story.id, userId: from.userId, userKind: from.kind },
          },
          skip: 1,
        }
      : {}),
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const people = await loadPeople(page.map((r) => ({ userId: r.userId, kind: r.userKind })));

  return {
    items: page.map((row) => ({
      ...people(row.userId, row.userKind),
      emoji: row.emoji,
      createdAt: row.createdAt.toISOString(),
    })),
    pagination: {
      nextCursor: hasMore ? `${page[page.length - 1].userId}:${page[page.length - 1].userKind}` : null,
      hasMore,
    },
  };
}

/**
 * Ro'yxat qatoridagi odam: kartochka + KIMLIGI.
 *
 * Xodim — kartochkadagi rol va filial; o'quvchi — «o'quvchi, 7-A»;
 * ota-ona — «Ali Valiyevning ota-onasi». Sinf nomi sinf guruhidan
 * (platforma) olinadi — filial bazasiga borilmaydi.
 *
 * @returns {Promise<(userId: string, kind: string) => object>}
 */
async function loadPeople(pairs = []) {
  const ids = [...new Set(pairs.map((p) => p.userId))];
  const cards = await socialAccess.loadUserCards(ids);

  const familyIds = [...new Set(pairs.filter((p) => p.kind !== "staff").map((p) => p.userId))];
  const classByStudent = new Map();
  if (familyIds.length) {
    const rows = await platformPrisma.conversationMember.findMany({
      where: {
        userId: { in: familyIds },
        leftAt: null,
        role: "member",
        conversation: { type: "class", closedAt: null },
      },
      select: { userId: true, conversation: { select: { title: true } } },
    });
    for (const row of rows) {
      if (!classByStudent.has(row.userId)) classByStudent.set(row.userId, row.conversation.title);
    }
  }

  return (userId, kind) => {
    const user = cards.get(userId) || null;
    const className = classByStudent.get(userId) || null;
    let kindLabel = null;
    if (kind === "student") kindLabel = className ? `o'quvchi, ${className}` : "o'quvchi";
    if (kind === "parent") {
      kindLabel = user?.fullName ? `${user.fullName}ning ota-onasi` : "ota-ona";
    }
    return { user, kind, kindLabel, className: kind === "staff" ? null : className };
  };
}

/** IZOHLAR — faqat xodim; profildagi istoriyada faqat muallif va moderator. */
async function listComments({ viewer, id, cursor, limit }) {
  const story = await loadStory(id);
  assertCommentAccess(story, viewer);
  const take = clampLimit(limit);

  const rows = await platformPrisma.storyComment.findMany({
    where: { storyId: story.id, deletedAt: null },
    orderBy: { createdAt: "asc" },
    take: take + 1,
    ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const cards = await socialAccess.loadUserCards(page.map((r) => r.authorId));

  return {
    items: page.map((row) => presentComment(row, cards.get(row.authorId) || null)),
    pagination: { nextCursor: hasMore ? page[page.length - 1].id : null, hasMore },
  };
}

/* ───────────────────────── TOZALASH (cron) ───────────────────────── */

/**
 * O'CHIRILGANIGA 30 KUN BO'LGAN istoriyalarning media'si va qatori.
 *
 * ⚠️ O'CHIRILMAGAN ISTORIYA HECH QACHON O'CHMAYDI: shart `deletedAt`
 * bo'yicha, `expiresAt` bo'yicha EMAS — bu ikkisini aralashtirish butun
 * arxivni yo'q qilardi.
 */
async function purgeDeleted({ olderThanDays = 30, batch = 200 } = {}) {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 3600 * 1000);
  const rows = await platformPrisma.story.findMany({
    where: { deletedAt: { not: null, lt: cutoff } },
    include: { media: true },
    take: batch,
  });

  let purged = 0;
  for (const story of rows) {
    try {
      // Tartib: avval istoriya (media'ga FK bilan ishora qiladi), keyin fayl.
      // eslint-disable-next-line no-await-in-loop
      await platformPrisma.story.delete({ where: { id: story.id } });
      // Matnli istoriyada fayl yo'q.
      // eslint-disable-next-line no-await-in-loop
      if (story.media) await mediaService.destroy(story.media);
      purged += 1;
    } catch (error) {
      logger.warn(`[social] istoriyani tozalashda xato (${story.id}): ${error.message}`);
    }
  }

  return { scanned: rows.length, purged };
}

/* ───────────────────────────── YORDAMCHI ───────────────────────────── */

async function loadStory(id) {
  const story = await platformPrisma.story.findUnique({
    where: { id: String(id) },
    include: { media: true },
  });
  if (!story || story.deletedAt) throw new NotFoundError("Istoriya topilmadi");
  return story;
}

async function loadComment(story, commentId) {
  const comment = await platformPrisma.storyComment.findUnique({
    where: { id: String(commentId) },
  });
  if (!comment || comment.storyId !== story.id || comment.deletedAt) {
    throw new NotFoundError("Izoh topilmadi");
  }
  return comment;
}

/** Ko'rganlar / layklar ro'yxati — faqat muallif va moderator. */
async function assertStatsAccess(viewer, id) {
  const story = await loadStory(id);
  if (viewer.kind !== "staff") throw new ForbiddenError("Bu ro'yxat faqat muallifga ko'rinadi");
  if (story.authorId !== String(viewer.id) && !viewer.isModerator) {
    throw new ForbiddenError("Ko'rganlar ro'yxati faqat muallifga ko'rinadi");
  }
  return story;
}

/** Istoriya hali lentadami (24 soat). */
const isActive = (story, now = new Date()) => story.expiresAt > now;

/**
 * Qaysi SONLAR ko'rinadi.
 *
 * ⚠️ O'QUVCHI VA OTA-ONAGA HECH QANDAY SON YO'Q (maydon javobda umuman
 * bo'lmaydi, `null` emas). Xodimga: aktiv istoriyada layk va izoh soni;
 * profildagisida faqat muallifga. Ko'rishlar soni — faqat muallif va
 * moderatorga.
 */
function visibleCounts(story, viewer) {
  if (!viewer || viewer.kind !== "staff") return {};
  const isAuthor = story.authorId === String(viewer.id);
  const owner = isAuthor || viewer.isModerator;
  if (owner) {
    return {
      viewsCount: story.viewsCount,
      likesCount: story.likesCount,
      commentsCount: story.commentsCount,
    };
  }
  if (isActive(story)) {
    return { likesCount: story.likesCount, commentsCount: story.commentsCount };
  }
  return {};
}

/** Javob shakli. */
async function presentStory(story, { viewer, seen = false, liked = false } = {}) {
  const isStaffViewer = viewer?.kind === "staff";
  return {
    id: story.id,
    type: story.type || "media",
    audience: story.audience || "everyone",
    media: story.media ? await mediaService.present(story.media) : null,
    text: story.text || null,
    background: story.background || null,
    caption: story.caption,
    createdAt: story.createdAt.toISOString(),
    expiresAt: story.expiresAt.toISOString(),
    // Lentadan chiqqan, lekin profilda turgan istoriya
    inFeed: isActive(story),
    seen,
    liked,
    ...visibleCounts(story, viewer),
    // So'kinish filtri BELGILAYDI, bloklamaydi — faqat xodimga ko'rinadi.
    ...(isStaffViewer && story.text ? { flagged: containsProfanity(story.text) } : {}),
  };
}

function presentComment(comment, author) {
  return {
    id: comment.id,
    text: comment.text,
    createdAt: comment.createdAt.toISOString(),
    editedAt: comment.editedAt ? comment.editedAt.toISOString() : null,
    author,
    flagged: containsProfanity(comment.text),
  };
}

function clampLimit(limit) {
  const n = parseInt(limit, 10);
  if (!Number.isFinite(n) || n <= 0) return LIST_LIMIT;
  return Math.min(LIST_LIMIT_MAX, n);
}

module.exports = {
  FEED_TTL_MS,
  MAX_VIEW_BATCH,
  DAILY_LIMIT_CODE,
  STORY_BACKGROUNDS,
  STORY_TEXT_MAX,
  tashkentDayEnd,
  parseStoryBody,
  visibleCounts,
  getQuota,
  createStory,
  getFeed,
  getStory,
  getUserStories,
  deleteStory,
  recordViews,
  like,
  unlike,
  addComment,
  editComment,
  deleteComment,
  listViewers,
  listLikes,
  listComments,
  purgeDeleted,
  staffAudience,
  emitStats,
  authorsWorkingIn,
  assertCanSee,
};
