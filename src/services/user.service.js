const prisma = require("../config/prisma");
// Rollar katalogi PLATFORMADA — barcha filiallarga umumiy
const platformPrisma = require("../config/platformPrisma");
const { getBranch, runWithBranch } = require("../config/branchContext");
const branchService = require("./branch.service");
const {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
} = require("../utils/errors");
const logger = require("../utils/logger");
const { hashPassword, matchPassword } = require("../utils/password");
const { generateId } = require("../utils/idGenerator");
const userDirectory = require("./userDirectory.service");
// Yangi o'quvchiga standart tarifni biriktirish uchun — biriktirish
// mantig'i YAGONA nuqtada (`studentTariff.service.js`).
const { applyDefaultForStudent, assertTariff } = require("./studentTariff.service");
const { getFinanceSettings } = require("./settings.service");
const { ROLES, WORK_TIME_SOURCE } = require("../utils/constants");
const {
  allRoles,
  expandLegacyKeys,
  normalizePermissions,
  hasRole,
  hasPermission,
  PERMISSIONS,
} = require("../utils/permissions");
const {
  currentDayDate,
  currentMonthKey,
  monthKeyOfDate,
  parseOptionalDayDate,
  parseOptionalMonthKey,
} = require("../helpers/month.helpers");
const { parseAmount } = require("../helpers/money.helpers");
// Sana MATNI yagona manbadan (`dates.md`)
const { formatDateUz } = require("../helpers/date.helpers");
// ASL SINF — daraja (1-sinf … 11-sinf). Chegara, matn ko'rinishi va sinf
// nomidan chiqarish BITTA joyda.
const {
  GRADES,
  GRADE_NONE,
  formatGrade,
  parseGrade,
  gradeFromClassName,
} = require("../helpers/grade.helpers");
const { normalizePhone, formatPhoneUz } = require("../helpers/phone.helpers");
const {
  getScheduleWorkTimes,
  getScheduleWorkTime,
  summarizeWeek,
} = require("./scheduleWorkTime.service");
const classChanges = require("./studentClassChange.service");
// SINF GURUHI (chat) — a'zolik sinf tarkibidan quriladi. ⚠️ Chaqiruv
// `await` qilinmaydi va xato bermaydi: sinxron yiqilsa ham o'quvchining
// sinfi o'zgarishi orqaga qaytmasligi kerak (`classChat.service.js`).
const classChat = require("./classChat.service");
// BOT SANOG'I — "o'qiyotgan o'quvchiga bog'langan hisob" qoidasi FAQAT
// faollik servisida yashaydi (`linkedTelegramIds`), bu yerda chaqiriladi.
// ⚠️ Teskari bog'liqlik YO'Q: `activityDashboard` bu faylga murojaat
// qilmaydi, ya'ni aylana import hosil bo'lmaydi.
const activityDashboard = require("./activityDashboard.service");
// O'quvchilar ro'yxatidagi tanga ustuni davr kesimida ham ko'rsatiladi —
// hisob YAGONA nuqtada (`coin.service.js`), bu yerda faqat biriktiriladi.
const {
  resolveCoinPeriod,
  getEarnedCoinsByStudents,
} = require("./coin.service");

/**
 * Arxivlash o'qish davrini qanday sabab bilan yopadi.
 *
 * ⚠️ "Chetlatildi" EMAS: arxivlash ma'muriy amal va ketish sababi haqida
 * hech narsa demaydi. Aniq sabab kerak bo'lsa, davr "O'qish davrlari"
 * ekranidan qo'lda yopiladi — u yerda toifa tanlanadi (`education.md` §3).
 */
const ARCHIVE_END_REASON = "left";

// Junction M2M larni eski tekis shaklga qaytaradi:
//   classes  → [{ id, name }]   (UserClass)
//   subjects → [{ id, name }]   (UserSubject)
// Frontend ikkalasini ham shu ko'rinishda kutadi, shuning uchun junction
// qatlami service'dan tashqariga chiqmaydi.
function flattenRelations(user) {
  if (!user) return user;
  const out = { ...user };
  if (Array.isArray(user.classes)) {
    out.classes = user.classes.map((uc) => (uc.class ? uc.class : uc));
  }
  if (Array.isArray(user.subjects)) {
    out.subjects = user.subjects.map((us) => (us.subject ? us.subject : us));
  }
  return out;
}

// `include` bloki — classes va subjects har doim birga yuklanadi, aks holda
// bir joyda bor, ikkinchisida yo'q holat kelib chiqardi.
const USER_RELATIONS = {
  classes: { include: { class: { select: { id: true, name: true } } } },
  subjects: { include: { subject: { select: { id: true, name: true } } } },
};

/**
 * Filialdagi `User` qatorini platformadagi login yo'naltirgichi bilan
 * moslashtiradi.
 *
 * Yo'naltirgichda `username` (global unique kalit) va bir nechta
 * denormalizatsiya ustuni bor: `role`, ism, `isActive`, `isArchived`. Ular
 * yig'ma hisobot va "bu rolda nechta odam bor" savoli uchun ishlatiladi,
 * ya'ni filial qatori o'zgargan har safar yangilanishi kerak.
 *
 * @param {string} id
 */
async function syncDirectory(id) {
  const branch = getBranch();
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      role: true,
      firstName: true,
      lastName: true,
      isActive: true,
      isArchived: true,
    },
  });
  if (!user) return;

  // ⚠️ UY FILIALI TAHRIRDA O'ZGARMAYDI. Ilgari bu yerda har doim JORIY
  // filial yozilardi: ko'p filialli xodimni ikkinchi filialda tahrirlash
  // uning login yo'naltirgichini jimgina o'sha filialga burib, ikkinchi
  // "uy" biriktirishini yaratardi. Uy filiali faqat ATAYLAB o'zgaradi —
  // `setHomeBranch` ("Asosiy qilish"), uy filialidan chiqarish yoki
  // ko'chirish (`branchTransfer.service.js`) orqali; yozuv yo'q bo'lsa —
  // joriy filial (filiallashtirishdan oldingi foydalanuvchi, lazy migratsiya).
  const existing = await userDirectory.findByUserId(id);
  const homeBranchId = existing?.branchId ?? branch.id;
  const isHome = homeBranchId === branch.id;

  await userDirectory.sync({
    id: user.id,
    username: user.username,
    branchId: homeBranchId,
    // Yo'naltirgichdagi rol — UY filialidagi rol
    role: isHome ? user.role : existing.role,
    firstName: user.firstName,
    lastName: user.lastName ?? "",
    isActive: user.isActive,
    isArchived: user.isArchived,
    currentBranchId: branch.id,
    currentRole: user.role,
  });

  // «MBSI School xodimlari» / «Rahbarlar» guruhlari: katalog o'zgardi (yaratish,
  // arxivlash, faolsizlantirish, rol). Fon ishi — kutilmaydi, xatosi
  // asosiy amalni yiqitmaydi. ⚠️ `require` FUNKSIYA ICHIDA: aylanma
  // bog'lanish (networkChat → user model) modul yuklanishida yiqilmasin.
  // eslint-disable-next-line global-require
  require("./networkChat.service").requestSync();
}

/**
 * Bu filialdagi qator odamning AMALDAGI profilimi?
 *
 * Ko'chirilgan yoki filialdan chiqarilgan odamning eski filialida qatori
 * QOLADI (baholar, davomat, to'lovlar unga ishora qiladi), lekin u QOLDIQ.
 * Identifikatsiya maydonlari esa (`propagateIdentity`) odamning AMALDAGI
 * filiallariga tarqaladi — qoldiq orqali tahrir, arxivlash yoki parol
 * almashtirish uning yangi filialdagi profilini o'zgartirib yuborardi
 * (arxivlash — tizimdan butunlay chiqarib yuborardi).
 *
 * Owner va filiallashtirishdan oldingi (yo'naltirgichsiz) foydalanuvchi
 * tekshirilmaydi.
 *
 * @param {{id: string, role: string}} user
 */
async function assertLiveProfile(user) {
  if (!user || user.role === ROLES.OWNER) return;
  const entry = await userDirectory.findByUserId(user.id);
  if (!entry) return;

  const branch = getBranch();
  const access = await userDirectory.listAccess(user.id);
  if (access.some((row) => row.branchId === branch.id)) return;

  const home = await branchService.findById(entry.branchId);
  throw new BadRequestError(
    user.role === ROLES.STUDENT
      ? `O'quvchi "${home?.name ?? "boshqa"}" filialiga ko'chirilgan — o'zgartirish o'sha filialda qilinadi`
      : `Xodim bu filialdan chiqarilgan — o'zgartirish uning amaldagi filialida ("${home?.name ?? "boshqa"}") qilinadi`,
    { reason: "not_live_profile", homeBranchId: entry.branchId },
  );
}

/**
 * Profil sahifasi uchun: bu filialdagi qator qoldiqmi va odam hozir qayerda.
 * @returns {Promise<{live: boolean, homeBranch: {id: string, name: string}|null}>}
 */
async function describeBranchPresence(user) {
  if (!user || user.role === ROLES.OWNER) return { live: true, homeBranch: null };
  const entry = await userDirectory.findByUserId(user.id);
  if (!entry) return { live: true, homeBranch: null };

  const branch = getBranch();
  const access = await userDirectory.listAccess(user.id);
  const home = await branchService.findById(entry.branchId);
  return {
    live: access.some((row) => row.branchId === branch.id),
    homeBranch: home ? { id: home.id, name: home.name } : null,
  };
}


// ─────────────────────────────────────────────
// KO'P FILIALLI XODIM
// ─────────────────────────────────────────────
//
// Xodim bir nechta filialda ishlashi mumkin. Uning har filialda O'Z `User`
// qatori bor va shu qator o'z `permissions` ini olib yuradi — aynan
// shuning uchun "Chilonzorda kassir, Yunusobodda o'qituvchi" ifodalanadi.
//
// Lekin ba'zi maydonlar ODAMNING O'ZIGA tegishli, filialga emas: login,
// parol, ism va login bayroqlari. Ular hamma qatorda BIR XIL bo'lishi shart,
// aks holda odam bir filialda kira olib, boshqasida kira olmay qolardi.
//
// ⚠️ Bu maydonlarga yozadigan har qanday kod `propagateIdentity()` dan
// o'tishi kerak. To'g'ridan-to'g'ri `prisma.user.update` faqat JORIY
// filialga yozadi va qolgan nusxalar jimgina eskirib qoladi.
/**
 * Ish vaqti manbaini tekshiradi va normallashtiradi.
 *
 * ⚠️ `schedule` FAQAT O'QITUVCHIGA berilishi mumkin. Dars jadvalida
 * o'qituvchidan boshqa hech kim turolmaydi (`validateLessonRefs` shuni
 * talab qiladi), ya'ni ma'muriyat xodimiga bu manbani qo'ysak, uning
 * ish kunlari BO'SH bo'lib qolardi va davomat undan jimgina voz kechardi.
 *
 * @param {string|undefined} value - kiruvchi qiymat
 * @param {{role: string, extraRoles?: string[]}} user - kimga qo'yilyapti
 * @returns {string} normallashgan qiymat
 */
function normalizeWorkTimeSource(value, user) {
  const next = value || WORK_TIME_SOURCE.MANUAL;

  if (!Object.values(WORK_TIME_SOURCE).includes(next)) {
    throw new BadRequestError("Ish vaqti manbai noto'g'ri");
  }

  if (next === WORK_TIME_SOURCE.SCHEDULE && !hasRole(user, ROLES.TEACHER)) {
    throw new BadRequestError(
      "Ish vaqtini dars jadvalidan olish faqat o'qituvchi uchun mumkin",
    );
  }

  return next;
}

const IDENTITY_FIELDS = [
  "username",
  "password",
  "plainPassword",
  "firstName",
  "lastName",
  "gender",
  "phone",
  "parentPhone",
  "isActive",
  "isArchived",
];

/**
 * Odamga tegishli maydonlarni uning BARCHA filiallaridagi qatorlariga yozadi.
 *
 * Joriy filial ham shu ro'yxatda — alohida yozish shart emas.
 *
 * @param {string} userId
 * @param {object} data - faqat `IDENTITY_FIELDS` dagi kalitlar olinadi
 * @returns {Promise<number>} nechta filialda yangilandi
 */
async function propagateIdentity(userId, data) {
  const patch = Object.fromEntries(
    Object.entries(data).filter(([key]) => IDENTITY_FIELDS.includes(key)),
  );
  if (Object.keys(patch).length === 0) return 0;

  const access = await userDirectory.listAccess(userId);
  let updated = 0;

  for (const row of access) {
    const branch = await branchService.findById(row.branchId);
    if (!branch) continue;

    try {
      await runWithBranch(branch, () =>
        prisma.user.update({ where: { id: userId }, data: patch }),
      );
      updated += 1;
    } catch (error) {
      // Qator yo'q bo'lishi mumkin (biriktirish bor, profil hali
      // yaratilmagan) — bu xato emas, o'tkazib yuboramiz.
      if (error.code !== "P2025") {
        logger.warn(
          `[user] "${branch.name}" filialida identifikatsiya yangilanmadi (${userId}): ${error.message}`,
        );
      }
    }
  }

  return updated;
}

// classes/subjects junction bilan user'ni yuklab, password'siz tekislangan
// shaklda qaytaradi
async function loadUser(id, { withPassword = false, withPlain = false } = {}) {
  const user = await prisma.user.findUnique({
    where: { id },
    include: USER_RELATIONS,
    ...(withPassword
      ? {}
      : { omit: { password: true, plainPassword: !withPlain } }),
  });
  return flattenRelations(user);
}

/**
 * Bitta xodim — `effectiveSchedule` bilan birga.
 *
 * `loadUser` xom qatorni beradi, bu esa ustiga "ish vaqti AMALDA qanday" ni
 * qo'shadi: dars jadvalidan ishlaydigan xodimda `workStartTime` ustuni bo'sh
 * turadi va uni to'g'ridan-to'g'ri ko'rsatgan ekran "jadval belgilanmagan"
 * deb yozib qo'yardi.
 *
 * Xodimlar RO'YXATIDAGI `effectiveSchedule` bilan bir xil shakl
 * (`getAllUsers`) — ikkita ekran bir xil maydonni boshqa-boshqa o'qimasligi
 * uchun.
 *
 * @param {string} id
 * @returns {Promise<object|null>}
 */
async function getUserById(id) {
  const user = await loadUserWithSchedule(id);
  if (!user) return user;

  // TANGA CHEKLOVI — o'quvchi profilida ochiq ko'rinadi (`finance.md` §13).
  // Usiz admin "nega bu bolaning tangasi o'smayapti" degan savol bilan
  // profilda turib, javobni boshqa bo'limda qidirishi kerak bo'lardi.
  const coinBlock =
    user.role === ROLES.STUDENT ? await getStudentCoinBlock(user.id) : null;

  // Qoldiq profilmi (boshqa filialga ko'chirilgan / filialdan chiqarilgan) —
  // profil sahifasi buni ochiq aytadi va tahrir tugmalarini yopadi
  return { ...user, coinBlock, branchPresence: await describeBranchPresence(user) };
}

/**
 * O'quvchining faol tanga cheklovi (bo'lmasa `null`).
 *
 * ⚠️ Darvoza yadrosidan o'qiladi (`coinBlock.service.js`) — ikkinchi
 * so'rov yozilsa, profil bir narsani, registr boshqasini ko'rsatardi.
 * Cheklov bo'lmasligi ODATIY hol, shuning uchun xato profilni yiqitmaydi.
 */
async function getStudentCoinBlock(studentId) {
  try {
    const { getActiveBlock } = require("./coinBlock.service");
    const block = await getActiveBlock(studentId);
    if (!block) return null;

    return {
      id: block.id,
      reason: block.reason,
      note: block.note,
      since: block.createdAt,
      sinceLabel: formatDateUz(block.createdAt),
    };
  } catch (error) {
    logger.error(`[UserService] tanga cheklovi o'qilmadi (${studentId}): ${error.message}`);
    return null;
  }
}

/**
 * "Ish vaqti yo'q" xodimning jadvali — bo'sh, lekin SABABI bilan bo'sh.
 *
 * ⚠️ `source` ataylab `none`: ekranlar "jadval belgilanmagan" bilan
 * "ish vaqti kerak emas" ni ajrata olishi kerak, aks holda admin uni
 * to'ldirilmagan ma'lumot deb o'ylab qayta kiritib qo'yardi.
 */
const EMPTY_SCHEDULE = Object.freeze({
  workStartTime: null,
  workEndTime: null,
  workDays: [],
  source: WORK_TIME_SOURCE.NONE,
});

async function loadUserWithSchedule(id) {
  const user = await loadUser(id);
  if (!user) return user;

  if (user.role === ROLES.STUDENT || user.role === ROLES.OWNER) {
    return { ...user, effectiveSchedule: null };
  }

  // ISH VAQTI YO'Q — roldan meros OLINMAYDI (bu qaror, bo'shliq emas)
  if (user.workTimeSource === WORK_TIME_SOURCE.NONE) {
    return { ...user, effectiveSchedule: EMPTY_SCHEDULE };
  }

  if (user.workTimeSource === WORK_TIME_SOURCE.SCHEDULE) {
    const window = await getScheduleWorkTime(id);
    return {
      ...user,
      effectiveSchedule: {
        ...summarizeWeek(window),
        source: WORK_TIME_SOURCE.SCHEDULE,
      },
    };
  }

  const role = await platformPrisma.role.findFirst({
    where: { value: user.role },
    select: { workStartTime: true, workEndTime: true, workDays: true },
  });
  const hasUserOverride = user.workStartTime && user.workEndTime;

  return {
    ...user,
    effectiveSchedule: {
      workStartTime: hasUserOverride
        ? user.workStartTime
        : role?.workStartTime || null,
      workEndTime: hasUserOverride
        ? user.workEndTime
        : role?.workEndTime || null,
      workDays: user.workDays?.length ? user.workDays : role?.workDays || [],
      source: hasUserOverride ? "user" : "role",
    },
  };
}

/**
 * HOZIR O'QIYOTGAN O'QUVCHILAR SONI — joriy filial.
 *
 * ⚠️ `isArchived: false` YETARLI EMAS. O'quvchi ketganda (chetlatildi,
 * chiqib ketdi) uning o'qish davri yopiladi (`StudentEnrollment.endDate`),
 * LEKIN login hisobi arxivlanmay qolishi mumkin — ketish va arxivlash
 * ALOHIDA amallar (`archiveUser` izohiga qarang: arxivlash davrni yopadi,
 * aks yo'nalish MAJBURIY emas). Shunday o'quvchi `isArchived: false`
 * bo'lgani uchun oddiy sanoqda "o'qiyapti" bo'lib turardi (bosh sahifada
 * 335, holbuki hozir 329 o'qiydi).
 *
 * Shuning uchun "o'quvchi o'qiyaptimi" degan savolga O'QISH DAVRI javob
 * beradi (`education.md` §4, `studentMovement.service.js`): davri
 * BUGUNGACHA tugagan (`endDate < bugun`) va ochiq/joriy davri YO'Q
 * o'quvchi sanoqdan chiqadi. `endDate` INKLYUZIV — oxirgi o'qigan kun,
 * ya'ni aynan bugun bilan tugaydigan davr hali o'qiyapti deb sanaladi
 * (`enrollment.helpers.js`).
 *
 * ⚠️ DAVRI UMUMAN YO'Q o'quvchi SANOQDA QOLADI: "davri yo'q = abadiy
 * o'qiydi" (hisob-faktura generatori bilan AYNI doktrina) — u ketmagan,
 * shunchaki davri kiritilmagan. FAQAT davri TUGAGANLAR chiqariladi.
 *
 * ⚠️ O'quvchilar RO'YXATI (`getStudents`) va boshqa ekranlar avvalgidek
 * `isArchived: false` bilan qoladi — bu o'zgarish FAQAT bosh sahifadagi
 * "O'quvchilar" sanog'iga tegishli (biznes qarori, 2026-11-25).
 */
async function countStudyingStudents() {
  const today = currentDayDate();

  const [current, ended] = await Promise.all([
    prisma.studentEnrollment.findMany({
      where: { OR: [{ endDate: null }, { endDate: { gte: today } }] },
      select: { studentId: true },
      distinct: ["studentId"],
    }),
    prisma.studentEnrollment.findMany({
      where: { endDate: { lt: today } },
      select: { studentId: true },
      distinct: ["studentId"],
    }),
  ]);

  // Davri tugagan, lekin ochiq/joriy davri bor o'quvchi (ketib qaytgan)
  // sanoqda QOLADI — shuning uchun "tugaganlar" dan joriy davrlilar olib
  // tashlanadi.
  const currentSet = new Set(current.map((row) => row.studentId));
  const departedIds = ended
    .map((row) => row.studentId)
    .filter((id) => !currentSet.has(id));

  return prisma.user.count({
    where: { role: "student", isArchived: false, id: { notIn: departedIds } },
  });
}

async function getStats() {
  const [telegramIds, workers, students, premiumUsers] = await Promise.all([
    // ⚠️ SANOQ `linkedTelegramIds()` DAN, oddiy `tg_users` sanog'idan
    // EMAS (`activityDashboard.service.js`). Ikki filtr shu yerda:
    //
    //   `linkKind = 'student'` — botga endi xodim ham kiradi
    //       (`link_kind = 'staff'`), bu ko'rsatkich esa "nechta OTA-ONA
    //       botga bog'langan" degani va shunday nom bilan ko'rsatiladi.
    //   O'QIYOTGAN o'quvchi — ketgan bolaning ota-onasi hisobni o'chirib
    //       yurmaydi va u sanoqda abadiy qolardi.
    //
    // ⚠️ Ikkinchisi KARTANING ICHKI ZIDDIYATINI yopadi: o'sha kartada
    // "Bugun faol 12 / 276" yozuvi turadi va uning maxraji FAQAT
    // o'qiyotganlarning hisoblari (`activityDashboard` → `getOverview`).
    // Katta raqam boshqa aholidan olinsa, bitta kartada ikki xil jami
    // ko'rinardi.
    activityDashboard.linkedTelegramIds(),
    prisma.user.count({ where: { role: { notIn: ["owner", "student"] } } }),
    // ⚠️ Sanoq LOGIN emas, O'QISH DAVRI bo'yicha — davri tugagan o'quvchi
    // chiqariladi (`countStudyingStudents` izohiga qarang).
    countStudyingStudents(),
    prisma.premium.count({ where: { status: "active" } }),
  ]);

  return { telegramUsers: telegramIds.length, workers, students, premiumUsers };
}

/**
 * UMUMIY KO'RINISH UCHUN SANOQCHILAR — ODAM BIR MARTA SANALADI.
 *
 * ⚠️ XODIM BIR NECHTA FILIALDA ISHLASHI MUMKIN va u HAR filial
 * schema'sida AYNAN O'SHA `id` bilan turadi (`attachToBranch` — profil
 * maqsad filialga `id: source.id` bilan ko'chiriladi). Shuning uchun
 * filiallarning sanoqlarini shunchaki QO'SHIB bo'lmaydi: ikki filialda
 * ishlaydigan odam "ikki xodim" bo'lib ko'rinardi va "nechta xodimimiz
 * bor" degan savolga yolg'on javob chiqardi.
 *
 * Shu sabab bu yerda sanoq EMAS, KIMLIK yig'iladi va to'plam birlashtiriladi.
 * Telegram hisobida ham AYNI holat: bolalari ikki filialda o'qiydigan
 * ota-ona har ikkala filialning `tg_users` jadvalida turadi (`telegram_id`
 * — filial ichida yagona), ya'ni u ham `telegramId` bo'yicha birlashtiriladi.
 *
 * ⚠️ O'QUVCHI va PREMIUM dedup QILINMAYDI va bu ataylab: o'quvchi
 * BITTA filialda o'qiydi (`attachToBranch` o'quvchini rad etadi), boshqa
 * filialga ko'chirilganda esa manbadagi profili ARXIVLANADI va sanoqdan
 * chiqadi. Ular uchun oddiy yig'indi — to'g'ri javob.
 *
 * ⚠️ Filiallar kesimi (`byBranch`) HAR FILIALNING O'Z soni bilan qoladi:
 * ikki filialda ishlaydigan odam ikkala qatorda ham ko'rinadi, shuning
 * uchun kesim yig'indisi jamidan KATTA bo'lishi mumkin. Farq `shared`
 * da ochiq aytiladi — "nega qo'shilmayapti" degan savol qolmasin.
 *
 * @param {object[]} branches - ruxsat etilgan filial qatorlari
 * @returns {Promise<{totals: object, perBranch: Array, shared: object}>}
 */
async function getStatsAcrossBranches(branches) {
  const rows = await Promise.all(
    branches.map((branch) =>
      runWithBranch(branch, async () => {
        const [staff, telegram, students, premiumUsers] = await Promise.all([
          prisma.user.findMany({
            where: { role: { notIn: ["owner", "student"] } },
            select: { id: true },
          }),
          // ⚠️ BITTALIK YO'L BILAN AYNI FILTR (`getStats` izohiga qarang):
          // umumiy ko'rinishda boshqa qoida ishlasa, "Umumiy" va filial
          // ko'rinishlari bitta kartada ikki xil raqam ko'rsatardi. O'quvchi
          // sanog'i ham AYNI yordamchidan — davri tugaganlar bu yerda ham
          // chiqariladi (`countStudyingStudents`).
          activityDashboard.linkedTelegramIds(),
          countStudyingStudents(),
          prisma.premium.count({ where: { status: "active" } }),
        ]);

        return {
          branch,
          staffIds: staff.map((row) => row.id),
          telegramIds: telegram,
          students,
          premiumUsers,
        };
      }),
    ),
  );

  return foldBranchStats(rows);
}

/**
 * Filiallardan yig'ilgan xom qatorlarni jamiga aylantiradi (sof funksiya).
 *
 * Bazadan ajratilgan: dedup qoidasi — kimlik to'plamini birlashtirish —
 * aynan shu yerda va u bazasiz sinaladi (`test/userStatsAggregate.test.js`).
 *
 * @param {Array<{branch: object, staffIds: string[], telegramIds: string[],
 *   students: number, premiumUsers: number}>} rows
 * @returns {{totals: object, perBranch: Array, shared: object}}
 */
function foldBranchStats(rows) {
  const staffIds = new Set();
  const telegramIds = new Set();
  let students = 0;
  let premiumUsers = 0;

  for (const row of rows) {
    row.staffIds.forEach((id) => staffIds.add(id));
    row.telegramIds.forEach((id) => telegramIds.add(id));
    students += row.students;
    premiumUsers += row.premiumUsers;
  }

  const sumOf = (key) => rows.reduce((acc, row) => acc + row[key].length, 0);

  return {
    totals: {
      telegramUsers: telegramIds.size,
      workers: staffIds.size,
      students,
      premiumUsers,
    },
    perBranch: rows.map((row) => ({
      branch: row.branch,
      telegramUsers: row.telegramIds.length,
      workers: row.staffIds.length,
      students: row.students,
      premiumUsers: row.premiumUsers,
    })),
    // Nechta odam bir nechta filialda sanalgan (kesim yig'indisi − jami).
    shared: {
      workers: sumOf("staffIds") - staffIds.size,
      telegramUsers: sumOf("telegramIds") - telegramIds.size,
    },
  };
}

// ─────────────────────────────────────────────
// KO'P ROLLILIK
// ─────────────────────────────────────────────
//
// Bir odam bir vaqtning o'zida bir nechta rolda bo'lishi mumkin:
// o'qituvchi + ma'muriyat, qabulxona + kassir.
//
// ⚠️ `role` ASOSIY BO'LIB QOLADI va uning ma'nosi zarracha o'zgarmadi.
// Butun tizimda 120 dan ortiq joy unga qarab shoxlanadi, 78 tasi esa
// BAZA DARAJASIDAGI filtr (`where: { role: "student" }`,
// `{ notIn: ["owner","student"] }`) va ular `@@index([role, isActive])`
// ga tayanadi. Massivga ko'chirilsa: (a) indekslar ishlamay qolardi,
// (b) bitta unutilgan joyda jimgina ruxsat ochilardi. `extraRoles` esa
// FAQAT AVTORIZATSIYA uchun (`hasRole`) — bitta ham filtr o'zgarmaydi.
// Yagona istisno — ro'yxatning rol filtri (`roleFilterWhere`).
//
// ⚠️ FILIALGA XOS. `permissions` bilan bir xil qoida: odam Chilonzorda
// o'qituvchi + kassir, Yunusobodda esa faqat o'qituvchi bo'lishi
// mumkin. Shu sababli `IDENTITY_FIELDS` ga KIRMAYDI.
//
// ⚠️ FAQAT OWNER TAHRIRLAYDI (`user.routes.js` dagi `authorize(OWNER)`).

/**
 * ⚠️ QO'SHIMCHA ROL SIFATIDA HAR QANDAY ROL BERILADI — cheklov YO'Q.
 *
 * Ilgari `owner` va `student` taqiqlangan edi. Taqiq OLIB TASHLANDI:
 * bu ro'yxatni faqat tizim EGASI tahrirlaydi (`authorize(ROLES.OWNER)`)
 * va u nima qilayotganini biladi — "kim kimga nima bera oladi" degan
 * qaror unga tegishli, kodga emas.
 *
 * Ikki holatning oqibati foydalanuvchiga OCHIQ aytiladi (admin
 * paneldagi oyna ogohlantiradi):
 *
 *   owner   — TO'LIQ HUQUQ. To'rtala ruxsat darvozasi uni ko'rganda
 *             hech narsa tekshirmasdan o'tkazadi (`hasRole(user,
 *             ROLES.OWNER)`), ya'ni bu odam butun tizimga va barcha
 *             filiallarga ega bo'ladi.
 *
 *   student — O'quvchi panelining yo'llarini ochadi, LEKIN moliya
 *             invariantlariga TEGMAYDI: "bu odam o'quvchimi" degan
 *             savol butun kodbazada `role === "student"` skalyari
 *             bilan o'qiladi (`hasRole` bilan HECH QAYERDA emas), ya'ni
 *             xodimga hisob-faktura ochilmaydi va o'qish davri
 *             yaratilmaydi.
 *
 * ⚠️ ASOSIY ROLI `owner` bo'lgan qatorga baribir tegilmaydi — u har
 * filialda avtomatik seed qilinadi (`initOwner`) va uni tahrirlash
 * boshqa mexanizmni buzardi.
 */

/**
 * Foydalanuvchining qo'shimcha rollarini almashtiradi (to'liq ro'yxat).
 *
 * ⚠️ RUXSATLAR QO'SHILADI, KAMAYTIRILMAYDI. Yangi rol berilganda o'sha
 * rolning boshlang'ich ruxsatlari mavjudlariga QO'SHILADI; rol olib
 * tashlanganda esa ruxsatlar TEGILMAYDI. Sabab: ruxsat — mustaqil
 * qaror (Ruxsatlar sahifasida qo'lda sozlanadi), rol esa faqat
 * boshlang'ich to'plamni beradi. Rol olib tashlanganda ruxsatni ham
 * yechib olsak, xodimning qo'lda berilgan huquqlari jimgina yo'qolardi.
 *
 * @param {string} userId
 * @param {string[]} extraRoles - yangi to'liq ro'yxat
 * @param {object} actor - amalni bajarayotgan (owner)
 * @returns {Promise<object>} - yangilangan foydalanuvchi
 */
async function setExtraRoles(userId, extraRoles, actor) {
  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, extraRoles: true, permissions: true },
  });
  if (!target) throw new NotFoundError("Foydalanuvchi topilmadi");

  if (target.role === ROLES.OWNER) {
    throw new ForbiddenError("Owner rollarini o'zgartirib bo'lmaydi");
  }
  await assertLiveProfile(target);

  const wanted = [
    ...new Set((extraRoles || []).map((r) => String(r).trim()).filter(Boolean)),
  ];

  // Asosiy rol ro'yxatda takrorlanmasin — aks holda "ikkita rol" ko'rinib,
  // aslida bitta bo'lardi
  const next = wanted.filter((r) => r !== target.role);

  // Rollar PLATFORMADA — mavjudligini o'sha yerdan tekshiramiz
  if (next.length > 0) {
    const known = await platformPrisma.role.findMany({
      where: { value: { in: next } },
      select: { value: true },
    });
    const knownSet = new Set(known.map((r) => r.value));
    const unknown = next.filter((r) => !knownSet.has(r));
    if (unknown.length > 0) {
      throw new BadRequestError(`Noma'lum rol: ${unknown.join(", ")}`);
    }
  }

  const before = target.extraRoles || [];
  const added = next.filter((r) => !before.includes(r));
  const removed = before.filter((r) => !next.includes(r));

  // ── RUXSATLARNI QAYTA HISOBLASH ──────────────────────────────────
  //
  // Rol berilganda uning ruxsatlari QO'SHILADI, olib tashlanganda esa
  // QAYTARIB OLINADI — ikkalasi ham avtomatik. Ilgari faqat qo'shish
  // avtomat edi va olib tashlangan rolning huquqlari xodimda qolib
  // ketardi: rol ro'yxatda ko'rinmasa-yu, u bergan bo'limlar ochiq
  // tursa, "bu odam nimaga kira oladi" degan savolga javob
  // ro'yxatdan chiqmasdi.
  //
  // ⚠️ QAYSI RUXSAT QAYTARIB OLINADI. Faqat olib tashlangan rolning
  // standart ruxsatlari va faqat ular QOLGAN rollarning birortasida
  // BO'LMASA. Ya'ni asosiy rol yoki boshqa qo'shimcha rol o'sha
  // ruxsatni baribir berayotgan bo'lsa, u joyida qoladi — aks holda
  // ikkita rolga ega odamdan bittasini olish uni ikkalasidan ham
  // mahrum qilardi.
  //
  // ⚠️ CHEKLOV, ochiq aytilgan: ruxsatning "kimdan kelgani" saqlanmaydi.
  // Agar xodimga "Ruxsatlar" tabidan QO'LDA berilgan ruxsat olib
  // tashlanayotgan rolning standartida ham bo'lsa, u ham qaytarib
  // olinadi. Provenansni saqlash uchun alohida jadval kerak bo'lardi;
  // amalda esa qo'lda berilgan ruxsat rol standartidan tashqarida
  // bo'ladi, shuning uchun bu holat kamdan-kam uchraydi.
  const roleValues = [...new Set([target.role, ...next, ...removed])];
  const roleRows = roleValues.length
    ? await platformPrisma.role.findMany({
        where: { value: { in: roleValues } },
        select: { value: true, permissions: true },
      })
    : [];

  const defaultsOf = new Map(
    roleRows.map((row) => [row.value, expandLegacyKeys(row.permissions || [])]),
  );

  // Qoladigan rollar bergan ruxsatlar — ular hech qachon o'chirilmaydi
  const keep = new Set(
    [target.role, ...next].flatMap((value) => defaultsOf.get(value) ?? []),
  );

  // Olib tashlangan rollar bergan, lekin qolganlarda YO'Q ruxsatlar
  const revoke = new Set(
    removed
      .flatMap((value) => defaultsOf.get(value) ?? [])
      .filter((key) => !keep.has(key)),
  );

  const granted = added.flatMap((value) => defaultsOf.get(value) ?? []);

  // ⚠️ `expandLegacyKeys` `normalizePermissions` DAN OLDIN turadi.
  // Eski yozuvlarda ruxsat amalga bo'linmagan bare bo'lim kaliti
  // bo'lishi mumkin (`"users"` — "users bo'limining hammasi").
  // `normalizePermissions` esa faqat katalogdagi aniq kalitlarni
  // qoldiradi, ya'ni bare kalit JIMGINA TASHLANARDI va xodim rol
  // berilgan zahoti eski huquqlarini yo'qotardi.
  //
  // ⚠️ FILTR `normalizePermissions` DAN OLDIN: u har bo'limga
  // `.view` ni avtomat qo'shadi, ya'ni filtrdan keyin ishlatilsa
  // olib tashlangan bo'limning `.view` i qaytib kelardi.
  const permissions = normalizePermissions(
    expandLegacyKeys([...(target.permissions || []), ...granted]).filter(
      (key) => !revoke.has(key),
    ),
  );

  await prisma.user.update({
    where: { id: userId },
    data: { extraRoles: next, permissions },
  });

  logger.info(
    `[roles] ${userId} qo'shimcha rollari: [${next.join(", ") || "—"}] ` +
      `(+${added.length} / -${removed.length}, ` +
      `${revoke.size} ruxsat qaytarib olindi, aktyor: ${actor?.id ?? "—"})`,
  );

  // Qo'shimcha rol rahbar rolini berishi/olishi mumkin («Rahbarlar» guruhi).
  // eslint-disable-next-line global-require
  require("./networkChat.service").requestSync();

  return loadUser(userId);
}

/**
 * "Bu odamni shu xodim boshqara oladimi?" — YAGONA JOY.
 *
 * ⚠️ Qoida FAQAT O'QITUVCHIGA tegishli. Qabulxona va ma'muriyat butun
 * ro'yxatni boshqaradi (ularning ishi shu), o'qituvchi esa faqat O'ZI
 * QO'SHGAN o'quvchini: `users.update` ruxsati unga berilganda ham u
 * boshqa o'qituvchining o'quvchisini tahrirlay olmasligi kerak.
 *
 * ⚠️ `createdBy = null` — "hech kim qo'shmagan" (tizimga o'tishdan
 * oldingi qatorlar). Ular o'qituvchiga OCHILMAYDI: eski ma'lumot
 * egasizligi sababli hammaga ochiq bo'lib qolardi.
 *
 * Owner bu funksiyaga umuman kelmaydi — `authorizePermission` uni
 * yuqorida o'tkazib yuboradi.
 *
 * @param {string} targetId - kimga tegilyapti
 * @param {{ id: string, role: string }} actor - amalni bajarayotgan xodim
 */
async function assertCanManageUser(targetId, actor) {
  // Ko'p rollilik — qo'shimcha `teacher` roli olgan odam ham shu
  // cheklovga tushadi, aks holda u haqiqiy o'qituvchidan ko'proq
  // huquq olardi
  if (!actor || !hasRole(actor, ROLES.TEACHER)) return;

  const target = await prisma.user.findUnique({
    where: { id: targetId },
    select: { id: true, role: true, createdBy: true },
  });

  if (!target) throw new NotFoundError("Foydalanuvchi topilmadi");

  if (target.role !== ROLES.STUDENT) {
    throw new ForbiddenError("O'qituvchi faqat o'quvchilarni boshqara oladi");
  }

  if (target.createdBy !== actor.id) {
    throw new ForbiddenError("Faqat o'zingiz qo'shgan o'quvchini boshqara olasiz");
  }
}

/**
 * Ro'yxatning ROL FILTRI — asosiy YOKI qo'shimcha rol bo'yicha.
 *
 * ⚠️ Yuqoridagi "extraRoles faqat avtorizatsiya uchun" qoidasining yagona
 * ISTISNOSI (biznes qarori, 2026-09-17): "Xodimlar → Tyutor" filtri tyutor
 * roli IKKINCHI yoki keyingi rol bo'lgan odamni ham ko'rsatishi kerak — rol
 * nechanchi o'rinda turgani ahamiyatsiz (`hasRole` bilan AYNI ma'no).
 *
 * ⚠️ `student` SKALYAR qoladi: "bu odam o'quvchimi" degan savol butun
 * kodbazada `role === "student"` bilan o'qiladi. Qo'shimcha "student" roli
 * bor xodim o'quvchilar ro'yxatiga tushsa, unga o'quvchi amallari ochilardi.
 *
 * @param {string} role
 * @returns {object} Prisma `where` bo'lagi
 */
function roleFilterWhere(role) {
  if (role === "student") return { role };
  return { AND: [{ OR: [{ role }, { extraRoles: { has: role } }] }] };
}

/**
 * Barcha foydalanuvchilarni sahifalangan holda olish.
 */
async function getAllUsers(query, actor = null) {
  const {
    role,
    class: classId,
    actualGrade,
    page = 1,
    limit = 24,
    search,
    archived,
    createdBy,
    coinPeriod,
    coinWeek,
  } = query;

  const where = {};

  // "Faqat men qo'shganlar" — o'qituvchining ro'yxati. `me` ataylab
  // qo'llab-quvvatlanadi: frontend o'z id sini bilishi shart emas va
  // boshqa xodimning id sini yozib qo'yish ham mumkin bo'lmaydi.
  if (createdBy === "me") {
    // Aktyor yo'q bo'lsa (skript chaqiruvi) filtr qo'llanmaydi
    if (actor?.id) where.createdBy = actor.id;
  } else if (createdBy) {
    where.createdBy = String(createdBy);
  }
  // "staff" — rol emas, guruh: o'quvchilardan boshqa hamma (admin paneldagi
  // "Xodimlar" tabi shu bilan ishlaydi). Owner ham xodim — ro'yxatdan
  // yo'qolmasligi uchun chiqarib tashlanmaydi.
  if (role === "staff") where.role = { not: "student" };
  else if (role) Object.assign(where, roleFilterWhere(role));
  if (classId) where.classes = { some: { classId } };
  // ASL SINF — DARAJA kesimi (`users.actual_grade`), sinf a'zoligidan
  // butunlay mustaqil. `none` — hali belgilanmaganlar.
  if (actualGrade === GRADE_NONE) where.actualGrade = null;
  else if (actualGrade) where.actualGrade = parseGrade(actualGrade);

  // Arxivlangan tab faqat arxivlanganlarni, Asosiy tab esa qolganlarni ko'rsatadi
  if (archived === "true" || archived === true) {
    where.isArchived = true;
  } else {
    where.isArchived = false;
  }

  if (search && search.trim()) {
    const s = search.trim();
    // `AND` ichida: rol filtri ham `OR` bo'lishi mumkin, ustidan yozilmasin
    where.AND = [
      ...(where.AND ?? []),
      {
        OR: [
          { firstName: { contains: s, mode: "insensitive" } },
          { lastName: { contains: s, mode: "insensitive" } },
          { username: { contains: s, mode: "insensitive" } },
        ],
      },
    ];
  }

  const pageNum = parseInt(page, 10);
  const limitNum = parseInt(limit, 10);
  const skip = (pageNum - 1) * limitNum;

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      omit: { password: true, plainPassword: true },
      include: USER_RELATIONS,
      orderBy: { createdAt: "desc" },
      skip,
      take: limitNum,
    }),
  ]);

  // Har bir foydalanuvchi uchun effektiv default ish vaqti (rol → user merosi).
  const roles = await platformPrisma.role.findMany({
    select: {
      value: true,
      workStartTime: true,
      workEndTime: true,
      workDays: true,
    },
  });
  const roleMap = {};
  roles.forEach((r) => {
    roleMap[r.value] = r;
  });

  // Dars jadvalidan ishlaydiganlarning oynasi — BITTA so'rovda (sahifadagi
  // xodimlar uchun). Bunday xodim bo'lmasa so'rov umuman ketmaydi.
  const scheduleWorkTimes = await getScheduleWorkTimes(
    users
      .filter((u) => u.workTimeSource === WORK_TIME_SOURCE.SCHEDULE)
      .map((u) => u.id),
  );

  const usersWithSchedule = users.map((u) => {
    const obj = flattenRelations(u);
    if (u.role === "student" || u.role === "owner") {
      obj.effectiveSchedule = null;
      return obj;
    }

    // ── Ish vaqti yo'q ──
    if (u.workTimeSource === WORK_TIME_SOURCE.NONE) {
      obj.effectiveSchedule = EMPTY_SCHEDULE;
      return obj;
    }

    // ── Dars jadvalidan ──
    // ⚠️ Bu yerdagi vaqtlar HAFTA BO'YICHA diapazon (`summarizeWeek` izohi):
    // ro'yxatda odamga bitta qator ajraladi, kun-kunga ajratilgani `byDay` da.
    if (u.workTimeSource === WORK_TIME_SOURCE.SCHEDULE) {
      obj.effectiveSchedule = {
        ...summarizeWeek(scheduleWorkTimes.get(u.id)),
        source: WORK_TIME_SOURCE.SCHEDULE,
      };
      return obj;
    }

    const role = roleMap[u.role];
    const hasUserOverride = u.workStartTime && u.workEndTime;
    obj.effectiveSchedule = {
      workStartTime: hasUserOverride
        ? u.workStartTime
        : role?.workStartTime || null,
      workEndTime: hasUserOverride
        ? u.workEndTime
        : role?.workEndTime || null,
      workDays: u.workDays?.length ? u.workDays : role?.workDays || [],
      source: hasUserOverride ? "user" : "role",
    };
    return obj;
  });

  // TANGA USTUNI DAVR KESIMIDA (admin → O'quvchilar → "Haftalik").
  //
  // Sukut — `coinBalance`, ya'ni hozirgi qoldiq. `coinPeriod=week` bo'lsa
  // har qatorga `periodCoins` qo'shiladi: TANLANGAN haftada topilgan tanga
  // (`coinWeek` — o'sha hafta ichidagi istalgan kun, bo'lmasa joriy hafta).
  // ⚠️ Qoldiq ustiga YOZILMAYDI — ikkalasi boshqa savolga javob beradi
  // ("qancha tangasi bor" / "shu hafta qancha topdi") va qoldiqni jimgina
  // almashtirish hisobotlarni ham, do'kon qarorini ham chalg'itardi.
  const coinRange = resolveCoinPeriod(coinPeriod, coinWeek);
  if (coinRange) {
    const students = usersWithSchedule.filter((u) => u.role === ROLES.STUDENT);
    const earned = await getEarnedCoinsByStudents(
      students.map((u) => u.id),
      coinRange,
    );
    students.forEach((student) => {
      student.periodCoins = earned.get(student.id) ?? 0;
    });
  }

  const totalPages = Math.ceil(total / limitNum);

  return {
    users: usersWithSchedule,
    // Qaysi hafta hisoblanganini panel SERVERDAN oladi: hafta chegarasini
    // ikkinchi marta frontendda hisoblash "ekranda bir hafta, raqamda
    // boshqa hafta" holatiga olib kelardi.
    // ⚠️ Faqat KALENDAR kunlari chiqadi, instantlar emas: panel sana
    // hisoblamaydi, navigatorning qo'shni haftalari ham tayyor keladi.
    ...(coinRange && {
      coinPeriod: {
        period: coinRange.period,
        fromDay: coinRange.fromDay,
        toDay: coinRange.toDay,
        prevWeek: coinRange.prevWeek,
        nextWeek: coinRange.nextWeek,
        isCurrent: coinRange.isCurrent,
      },
    }),
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages,
      hasNextPage: pageNum < totalPages,
      hasPrevPage: pageNum > 1,
    },
  };
}

/**
 * Yangi foydalanuvchi yaratish.
 *
 * O'QUVCHI uchun shu yerda O'QISH DAVRI ham ochiladi — bugungi sanadan,
 * ochiq (tugash sanasiz). Bu ixtiyoriy qadam EMAS: "davri yo'q = o'qimaydi"
 * qoidasi tufayli davrsiz o'quvchiga hisob-faktura umuman yozilmaydi.
 * Shuning uchun ikkalasi BITTA TRANZAKSIYADA yoziladi — yarim yaratilgan
 * o'quvchi (bor, lekin to'lov yozilmaydi) paydo bo'lishi mumkin emas.
 *
 * ⚠️ `createdBy` — AUDIT emas, RUXSAT maydoni: o'qituvchi keyinchalik
 * faqat o'zi qo'shgan o'quvchini tahrirlay va o'chira oladi
 * (`assertCanManageUser`). Shuning uchun u `actorId` bo'lmaganda ham
 * (skript, seed) `null` bo'lib qoladi — "hech kim qo'shmagan" degani.
 *
 * @param {object} data
 * @param {string} [actorId] - kim yaratdi (o'qish davri auditi va egalik uchun)
 * @param {{ role?: string, extraRoles?: string[], permissions?: string[] }} [actor] - yaratuvchining o'zi (rol va ruxsat cheklovi uchun)
 */
async function createUser(data, actorId, actor = null) {
  const {
    username,
    password,
    firstName,
    lastName,
    role,
    gender,
    phone,
    parentPhone,
    classes: userClasses,
    // ASL SINF — daraja (1 … 11). Berilmasa sinf nomidan chiqariladi (pastga)
    actualGrade,
    workTimeSource,
    workStartTime,
    workEndTime,
    workDays,
    weeklySchedule,
    // O'quvchi moliyasi (ixtiyoriy) — kirgan sana, to'lov oyi, birinchi oy
    // summasi, tarif
    enrollmentDate,
    firstMonthKey,
    firstMonthAmount,
    tariffId,
  } = data;

  if (!username || !password || !firstName || !lastName || !role) {
    throw new BadRequestError("Barcha majburiy maydonlarni to'ldiring");
  }

  if (role === "owner") {
    throw new BadRequestError("Owner rolini yaratish mumkin emas");
  }

  // ⚠️ O'QITUVCHI FAQAT O'QUVCHI QO'SHADI. `users.create` ruxsati unga
  // berilishi mumkin (qabulxona yo'q kichik filialda o'qituvchining o'zi
  // yozadi), lekin xodim yaratish huquqi bu bilan birga ketmasligi kerak:
  // aks holda o'qituvchi o'ziga ikkinchi, to'liq ruxsatli hisob ochib
  // olardi.
  if (hasRole(actor, ROLES.TEACHER) && role !== ROLES.STUDENT) {
    throw new ForbiddenError("O'qituvchi faqat o'quvchi qo'sha oladi");
  }

  // TELEFON — ALOHIDA RUXSAT (`users.phone`), `users.create` bilan birga
  // kelmaydi. Raqam maktabdan tashqariga qo'ng'iroq qilish yo'li, shuning
  // uchun uni kim kiritishini owner o'zi hal qiladi (`PUT /:id/phone` bilan
  // bir xil darvoza). Ruxsati yo'q xodim raqam yubormasa — jim o'tadi,
  // yuborsa — ochiq rad etiladi: jimgina tashlab yuborish "kiritdim-ku"
  // degan chalkashlik tug'dirardi.
  const canSetPhone =
    hasRole(actor, ROLES.OWNER) ||
    hasPermission(actor?.permissions ?? [], PERMISSIONS.USERS_PHONE);
  const phoneGiven = (v) => v !== undefined && v !== null && String(v).trim() !== "";
  if (!canSetPhone && (phoneGiven(phone) || phoneGiven(parentPhone))) {
    throw new ForbiddenError("Telefon raqamini kiritish uchun ruxsatingiz yo'q");
  }
  const normalizedPhone = canSetPhone ? normalizePhone(phone) : null;
  const normalizedParentPhone = canSetPhone ? normalizePhone(parentPhone) : null;

  const roleExists = await platformPrisma.role.findUnique({
    where: { value: role },
  });
  if (!roleExists) {
    throw new BadRequestError("Noto'g'ri rol");
  }

  // Birinchi tanlangan sinfning NOMI — asl sinfni chiqarish uchun (pastga)
  let firstClassName = null;
  if (role === "student" && userClasses && userClasses.length > 0) {
    for (const classId of userClasses) {
      const classExists = await prisma.class.findUnique({
        where: { id: classId },
      });
      if (!classExists) {
        throw new BadRequestError(`Sinf topilmadi: ${classId}`);
      }
      if (classId === userClasses[0]) firstClassName = classExists.name;
    }
  }

  // ASL SINF — daraja. Berilmasa tanlangan BIRINCHI sinf NOMIDAN
  // chiqariladi ("5-A" → 5), nomi daraja bilan boshlanmasa ("IT 1") bo'sh
  // qoladi: taxmin qilinmaydi (`grade.helpers.js`, migratsiya bilan AYNI
  // qoida). Keyin a'zolik o'zgarsa unga ERGASHMAYDI — boshqa guruhga
  // o'tqazilgani aynan shu farqdan ko'rinadi.
  let resolvedActualGrade = null;
  if (role === "student") {
    const given = parseGrade(actualGrade);
    resolvedActualGrade =
      given !== undefined ? given : gradeFromClassName(firstClassName);
  }

  // ── O'quvchi moliyasi — TRANZAKSIYA/CLAIM dan OLDIN tekshiriladi ──
  // Aks holda noto'g'ri sana/summa/tarif `userDirectory.claim` dan keyin
  // otilsa, platformadagi band qilingan username jimgina qolib ketardi.
  let enrollmentStartDate = null;
  let firstMonthAmountParsed = null;
  let firstMonthKeyParsed = null;
  let billingMonth = null; // to'lov (tarif + birinchi summa) boshlanadigan oy
  if (role === "student") {
    enrollmentStartDate =
      parseOptionalDayDate(enrollmentDate, "Kirgan sana") ?? currentDayDate();
    if (firstMonthAmount != null && String(firstMonthAmount).trim() !== "") {
      firstMonthAmountParsed = parseAmount(firstMonthAmount, "Birinchi oy summasi");
    }
    // To'lov oyi — bo'lmasa kirgan sana oyi. Tarif AYNAN shu oydan boshlanadi,
    // shuning uchun undan oldingi oylar hisob-fakturaga tushmaydi.
    firstMonthKeyParsed = parseOptionalMonthKey(firstMonthKey, "To'lov oyi");
    billingMonth = firstMonthKeyParsed ?? monthKeyOfDate(enrollmentStartDate);
    // Client bergan tarifni tekshiramiz (arxivlangan/yo'q tarif rad etiladi).
    // Standart tarif sozlamada allaqachon tekshirilgan — uni qayta tekshirmaymiz.
    if (tariffId) await assertTariff(tariffId, { forAssignment: true });
  }

  const hashed = await hashPassword(password);
  const branch = getBranch();
  const normalizedUsername = username.toLowerCase().trim();

  // ⚠️ IKKI SCHEMA — BITTA TRANZAKSIYA YO'Q.
  // Username butun tizim bo'ylab yagona bo'lishi kerak (login qaysi filialga
  // borishni platformadagi yo'naltirgichdan biladi), lekin `platform.user_directory`
  // va `br_x.users` alohida ulanishlarda. Shuning uchun tartib qat'iy:
  // AVVAL platformada band qilinadi, KEYIN filialda yoziladi, xato bo'lsa
  // band qilish orqaga olinadi. Teskari tartibda ikki filialda bir xil
  // username paydo bo'lishi mumkin edi.
  const id = generateId();

  await userDirectory.claim({
    id,
    username: normalizedUsername,
    branchId: branch.id,
    role,
    firstName,
    lastName,
  });

  // ⚠️ TRANZAKSIYADAN OLDIN o'qiladi: `getFinanceSettings()` singletonni
  // upsert qiladi va uni tranzaksiya ichida chaqirish boshqa ulanishda
  // yozish demakdir. O'quvchi bo'lmasa so'rov umuman qilinmaydi.
  const defaultTariffId =
    role === "student" ? (await getFinanceSettings()).defaultTariffId : null;

  let created;
  try {
    created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          id,
          username: normalizedUsername,
          password: hashed,
          plainPassword: password,
          firstName,
          lastName,
          role,
          gender: gender || null,
          phone: normalizedPhone,
          parentPhone: normalizedParentPhone,
          createdBy: actorId ?? null,
          // Xodimda har doim `null` — ustun o'quvchiga tegishli
          actualGrade: resolvedActualGrade,
          ...(role === "student" && userClasses && userClasses.length > 0
            ? {
                classes: {
                  create: userClasses.map((classId) => ({ classId })),
                },
              }
            : {}),
          ...(role !== "student" && {
            workTimeSource: normalizeWorkTimeSource(workTimeSource, {
              role,
              extraRoles: [],
            }),
            workStartTime: workStartTime || null,
            workEndTime: workEndTime || null,
            workDays: workDays || [],
            weeklySchedule: weeklySchedule || {},
            // Rolning boshlang'ich ruxsatlari (Rollar sahifasida sozlanadi).
            // Keyinchalik rol o'zgarsa, mavjud foydalanuvchiga ta'sir qilmaydi.
            permissions: roleExists.permissions || [],
          }),
        },
      });

      // Davr yo'q = o'qimaydi. Kirgan sana QO'LDA kiritiladi (bo'lmasa bugun).
      // Birinchi oy summasi ham qo'lda — kirish oyi fakturasini override qiladi.
      if (role === "student") {
        await tx.studentEnrollment.create({
          data: {
            studentId: user.id,
            startDate: enrollmentStartDate,
            firstMonthAmount: firstMonthAmountParsed,
            firstMonthKey: firstMonthKeyParsed,
            createdBy: actorId ?? user.id,
            reason: "O'quvchi yaratilganda avtomatik ochildi",
          },
        });

        // ⚠️ TARIF — o'qish davri bilan BITTA tranzaksiyada.
        //
        // Davr ochilishi bilan o'quvchi "o'qiyapti" bo'lib qoladi, lekin
        // tarifi bo'lmasa unga hisob-faktura YOZILMAYDI va u qarzdorlar
        // registrida umuman ko'rinmaydi. Ikkalasi bir vaqtda yozilmasa,
        // aynan shu jim bo'shliq paydo bo'lardi.
        //
        // Qo'lda tanlangan tarif (tariffId) ustun; bo'lmasa sozlamadagi
        // standart tarif. Ikkalasi ham bo'lmasa — tarif qo'lda biriktiriladi.
        // Tarif TO'LOV OYIDAN boshlanadi (firstMonthKey ?? kirgan sana oyi) —
        // shuning uchun undan oldingi oylar hisob-fakturaga tushmaydi.
        const effectiveTariffId = tariffId ?? defaultTariffId;
        if (effectiveTariffId) {
          await applyDefaultForStudent(
            tx,
            user.id,
            effectiveTariffId,
            billingMonth,
            actorId ?? user.id,
          );
        }
      }

      return user;
    });
  } catch (error) {
    await userDirectory.release(id);
    throw error;
  }

  return loadUser(created.id);
}

/**
 * Foydalanuvchini yangilash.
 *
 * ⚠️ `phone` / `parentPhone` bu yerda QABUL QILINMAYDI (kelsa e'tiborsiz
 * qoladi): ular alohida ruxsat ostida — `updateUserPhone`.
 *
 * ⚠️ O'QUVCHI SINFLARI: `classes` — to'liq YANGI ro'yxat (bo'sh massiv =
 * barcha sinflardan chiqarish). O'quvchi kamida bitta sinfini yo'qotsa
 * `classChangeReason` MAJBURIY va o'zgarish jurnalga yoziladi
 * (`studentClassChange.service.js`). Sof qo'shish sababsiz.
 *
 * @param {string} id
 * @param {object} data
 * @param {{ actorId?: string|null, source?: string }} [options] - jurnal uchun
 *   aktyor va manba (sinf o'zgarsa aktyor majburiy)
 */
async function updateUser(id, data, options = {}) {
  const {
    actorId = null,
    source = classChanges.CHANGE_SOURCES.PROFILE,
  } = options;
  const {
    firstName,
    lastName,
    gender,
    classes: userClasses,
    classChangeReason,
    actualGrade,
    subjects: userSubjects,
    isActive,
    workTimeSource,
    workStartTime,
    workEndTime,
    workDays,
    weeklySchedule,
  } = data;

  const user = await prisma.user.findUnique({
    where: { id },
    include: {
      classes: { select: { classId: true } },
      subjects: { select: { subjectId: true } },
    },
  });
  if (!user) {
    throw new NotFoundError("Foydalanuvchi topilmadi");
  }

  if (user.role === "owner") {
    throw new ForbiddenError(
      "Egasi foydalanuvchisini o'zgartirish mumkin emas",
    );
  }
  await assertLiveProfile(user);

  const update = {};
  if (firstName) update.firstName = firstName;
  if (lastName) update.lastName = lastName;
  if (isActive !== undefined) update.isActive = isActive;
  if (gender !== undefined) update.gender = gender || null;

  // ASL SINF — faqat o'quvchida va sinf a'zoligidan MUSTAQIL: ikkalasi bir
  // so'rovda kelsa ham bir-biriga ta'sir qilmaydi. Sabab talab qilinmaydi va
  // jurnalga yozilmaydi — bu a'zolik emas, daraja (`schema.prisma` izohi).
  if (user.role === "student" && actualGrade !== undefined) {
    update.actualGrade = parseGrade(actualGrade);
  }

  // Ish jadvali override (davomat uchun)
  if (user.role !== "student") {
    // ⚠️ Manba almashganda qo'lda kiritilgan vaqtlar O'CHIRILMAYDI: xodim
    // dars jadvalidan qat'iy vaqtga qaytarilganda eski qiymatlari joyida
    // turishi kerak, aks holda ularni qaytadan terish kerak bo'lardi.
    if (workTimeSource !== undefined)
      update.workTimeSource = normalizeWorkTimeSource(workTimeSource, user);
    if (workStartTime !== undefined)
      update.workStartTime = workStartTime || null;
    if (workEndTime !== undefined) update.workEndTime = workEndTime || null;
    if (workDays !== undefined) update.workDays = workDays || [];
    if (weeklySchedule !== undefined)
      update.weeklySchedule = weeklySchedule || {};
  }

  // Yangi sinflar ro'yxati (takrorsiz). `null` — sinflarga tegilmaydi.
  let nextClassIds = null;
  let classReason = null;
  if (user.role === "student" && userClasses) {
    if (!Array.isArray(userClasses)) {
      throw new BadRequestError("Sinflar ro'yxati noto'g'ri formatda");
    }
    nextClassIds = [...new Set(userClasses.map(String))];

    if (user.isArchived && nextClassIds.length > 0) {
      throw new BadRequestError(
        "Arxivlangan o'quvchiga sinf biriktirish mumkin emas",
      );
    }

    // Bitta so'rov bilan — har sinf uchun alohida `findUnique` emas
    const existing = await prisma.class.findMany({
      where: { id: { in: nextClassIds } },
      select: { id: true },
    });
    const existingIds = new Set(existing.map((c) => c.id));
    const missing = nextClassIds.find((classId) => !existingIds.has(classId));
    if (missing) {
      throw new BadRequestError(`Sinf topilmadi: ${missing}`);
    }

    // Sabab OLDINDAN tekshiriladi — tez va tushunarli javob uchun. Hal
    // qiluvchi farq baribir tranzaksiya ichida, qulf ostida qayta olinadi.
    const { removed } = classChanges.diffClassIds(
      user.classes.map((c) => c.classId),
      nextClassIds,
    );
    if (removed.length > 0) {
      classReason = classChanges.normalizeReason(classChangeReason);
    }
  }

  // O'QITUVCHI FANLARI — sinflarning ko'zgusi, lekin TESKARI rol uchun:
  // sinf o'quvchiga, fan esa xodimga biriktiriladi. Fan dars jadvalini
  // rejalashtirishning kirimi (planner_loads satri shundan tug'iladi).
  //
  // ⚠️ Bu maydon propagateIdentity() dan O'TMAYDI: u identifikatsiya emas.
  // Bir odam Chilonzorda matematikadan, Yunusobodda fizikadan dars berishi
  // mumkin, ya'ni fan har filialda alohida hal qilinadi.
  let subjectsChanged = false;
  if (user.role !== "student" && userSubjects) {
    for (const subjectId of userSubjects) {
      const subjectExists = await prisma.subject.findUnique({
        where: { id: subjectId },
        select: { id: true },
      });
      if (!subjectExists) {
        throw new BadRequestError(`Fan topilmadi: ${subjectId}`);
      }
    }

    const prevSubjects = user.subjects.map((us) => us.subjectId).sort();
    const nextSubjectIds = [...userSubjects].sort();
    subjectsChanged =
      prevSubjects.length !== nextSubjectIds.length ||
      prevSubjects.some((v, i) => v !== nextSubjectIds[i]);
  }

  await prisma.$transaction(async (tx) => {
    // Sinf a'zoligi qulfi — BIRINCHI amal (sinf sahifasidagi ko'chirish /
    // chiqarish bilan bir xil qulf, `studentClassChange.service.js`)
    if (nextClassIds) await classChanges.lockStudentClasses(tx, [id]);

    await tx.user.update({ where: { id }, data: update });

    if (nextClassIds) {
      // Farq QULF ICHIDA qayta olinadi: yuqoridagi o'qishdan keyin boshqa
      // amal a'zolikni o'zgartirgan bo'lishi mumkin
      const current = await tx.userClass.findMany({
        where: { userId: id },
        select: { classId: true },
      });
      const { removed, added } = classChanges.diffClassIds(
        current.map((c) => c.classId),
        nextClassIds,
      );

      if (removed.length > 0) {
        // Oraliqda qo'shilgan sinf endi olib tashlanayotgan bo'lsa ham
        // sababsiz o'tmaydi
        const reason = classReason ?? classChanges.normalizeReason(classChangeReason);
        await tx.userClass.deleteMany({
          where: { userId: id, classId: { in: removed } },
        });
        await classChanges.recordClassChanges(
          tx,
          [{ studentId: id, fromClassIds: removed, toClassIds: added }],
          { reason, source, actorId },
        );
      }
      if (added.length > 0) {
        await tx.userClass.createMany({
          data: added.map((classId) => ({ userId: id, classId })),
          skipDuplicates: true,
        });
      }
    }

    if (subjectsChanged) {
      await tx.userSubject.deleteMany({ where: { userId: id } });
      await tx.userSubject.createMany({
        data: userSubjects.map((subjectId) => ({ userId: id, subjectId })),
        skipDuplicates: true,
      });
    }
  });

  // Ism, jins va login bayrog'i — odamga tegishli, ya'ni barcha
  // filiallardagi qatorlariga yoziladi. Ish jadvali va sinflar esa ATAYLAB
  // faqat joriy filialda qoladi: ular filialga xos.
  await propagateIdentity(id, update);

  // Yo'naltirgichdagi denormalizatsiyani yangilaymiz (ism/holat qidiruvda
  // va yig'ma hisobotda platformadan o'qiladi).
  await syncDirectory(id);

  // ⚠️ SINF O'ZGARGAN BO'LSA guruhlar ham yangilanadi. Chiqarilgan sinfning
  // id si chaqiruvchida yo'q (faqat YANGI ro'yxat keladi), shuning uchun
  // o'quvchi TEGISHLI bo'lgan guruhlar ham sinxronlanadi
  // (`requestSyncForStudent`).
  if (nextClassIds) await classChat.requestSyncForStudent(id);

  return loadUser(id);
}

/**
 * Telefon raqamlarini yangilash (`PUT /users/:id/phone`).
 *
 * Alohida amal, `updateUser` ning bir qismi EMAS: ruxsati ham alohida
 * (`users.phone`), sababi `schema.prisma` dagi izohda. Owner
 * foydalanuvchisiga ham yoziladi — raqam login emas, uni cheklash shart emas.
 *
 * Faqat KELGAN kalit yoziladi: `{ parentPhone: null }` yuborilsa o'quvchi
 * raqamiga tegilmaydi. Bo'sh satr ham `null` demak (raqam o'chirildi).
 *
 * Telefon — identifikatsiya maydoni: avval joriy filialga yoziladi, keyin
 * `propagateIdentity` bilan xodimning qolgan filiallariga (mavjud
 * `updateUser` naqshi).
 *
 * @param {string} id
 * @param {{ phone?: string|null, parentPhone?: string|null }} data
 */
async function updateUserPhone(id, data = {}) {
  const { phone, parentPhone } = data;

  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true },
  });
  if (!user) {
    throw new NotFoundError("Foydalanuvchi topilmadi");
  }
  await assertLiveProfile(user);

  const update = {};
  if (phone !== undefined) update.phone = normalizePhone(phone);
  if (parentPhone !== undefined) update.parentPhone = normalizePhone(parentPhone);

  if (Object.keys(update).length === 0) {
    throw new BadRequestError("Telefon raqami kiritilmadi");
  }

  await prisma.user.update({ where: { id }, data: update });
  await propagateIdentity(id, update);

  return loadUser(id);
}

/**
 * Foydalanuvchi parolini tiklash.
 */
async function resetPassword(id, newPassword) {
  if (!newPassword) {
    throw new BadRequestError("Yangi parol majburiy");
  }

  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) {
    throw new NotFoundError("Foydalanuvchi topilmadi");
  }

  if (user.role === "owner") {
    throw new ForbiddenError(
      "Egasi foydalanuvchisi parolini tiklash mumkin emas",
    );
  }
  await assertLiveProfile(user);

  const hashed = await hashPassword(newPassword);

  // BARCHA filiallarga: parol odamga tegishli, filialga emas. Faqat joriy
  // filialga yozilsa, xodim boshqa filialda eski parol bilan qolib ketardi.
  await propagateIdentity(id, { password: hashed, plainPassword: newPassword });

  // OTA-ONA NAZORATI JURNALI: o'quvchi parolini admin tiklasa PIN
  // so'ralmaydi, lekin ota-ona buni ko'radi (`password_reset`) — parol
  // bolaning ham, ota-ona ilovasining ham kaliti.
  if (user.role === "student") {
    // eslint-disable-next-line global-require
    await require("./parentalEvent.service").recordEventSafe({
      studentId: id,
      deviceId: null,
      type: "password_reset",
    });
  }
}

/**
 * Foydalanuvchi parolini olish (plainPassword).
 */
async function getUserPassword(id) {
  const user = await prisma.user.findUnique({
    where: { id },
    select: { plainPassword: true },
  });
  if (!user) {
    throw new NotFoundError("Foydalanuvchi topilmadi");
  }

  return user.plainPassword || "Hisob eski, parolni ko'rsatib bo'lmaydi";
}

/**
 * Foydalanuvchini o'chirish.
 */
async function deleteUser(id) {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) {
    throw new NotFoundError("Foydalanuvchi topilmadi");
  }

  if (user.role === "owner") {
    throw new ForbiddenError("Egasi foydalanuvchisini o'chirish mumkin emas");
  }

  if (user.role === "student") {
    throw new BadRequestError(
      "O'quvchini o'chirib bo'lmaydi. Uning o'rniga arxivlang",
    );
  }
  await assertLiveProfile(user);

  // ⚠️ Yo'naltirgich BUTUN tizim bo'yicha — uni o'chirish odamni HAMMA
  // filialdan chiqarib yuboradi. Boshqa filialda ham ishlaydigan xodim bu
  // yerdan faqat CHIQARILADI (`detachFromBranch`), o'chirilmaydi.
  const access = await userDirectory.listAccess(id);
  if (access.some((row) => row.branchId !== getBranch().id)) {
    const isHomeHere = access.some((row) => row.isHome && row.branchId === getBranch().id);
    throw new BadRequestError(
      isHomeHere
        ? "Xodim boshqa filiallarda ham ishlaydi — o'chirish uni hamma filialdan chiqarib " +
            "yuboradi. Avval boshqa filiallardan chiqaring"
        : "Xodim boshqa filiallarda ham ishlaydi — bu filialdan chiqarish uchun uning " +
            "\"Filiallar\" bo'limidan foydalaning",
    );
  }

  await prisma.user.delete({ where: { id } });

  // Yo'naltirgichdan ham olib tashlaymiz — aks holda username abadiy band
  // bo'lib qolardi va o'sha odamni qayta kiritib bo'lmasdi.
  await userDirectory.remove(id);
}

/**
 * Foydalanuvchini arxivlash (yumshoq o'chirish).
 *
 * O'quvchi ham, xodim ham arxivlanadi: qatori o'chmaydi, shuning uchun uning
 * davomati, baholari va moliyaviy tarixi hisobotlarda qolaveradi. Arxivlangan
 * foydalanuvchi tizimga kira olmaydi (`auth.service` va `auth.middleware`
 * `isArchived` ni tekshiradi).
 *
 * `note` — nega arxivlangani (ixtiyoriy). `resetDebt` — o'quvchining oylik
 * to'lov qarzini 0 ga tushirish (`invoice.service.writeOffStudentDebt`);
 * ruxsatini controller tekshiradi (`finance.cancel` + `finance.adjust`).
 *
 * @returns {Promise<object>} foydalanuvchi; qarz tushirilgan bo'lsa
 *   `debtWriteOff` bilan (nechta oy, qancha, qaysilari yiqildi)
 */
async function archiveUser(id, options = {}) {
  const {
    resetCoins = false,
    resetPenalties = false,
    resetDebt = false,
    note = "",
    actorId = null,
  } = options;

  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) {
    throw new NotFoundError("Foydalanuvchi topilmadi");
  }

  if (user.role === "owner") {
    throw new ForbiddenError("Egasi foydalanuvchisini arxivlash mumkin emas");
  }

  if (user.isArchived) {
    throw new BadRequestError("Foydalanuvchi allaqachon arxivlangan");
  }
  // Arxivlash BARCHA filiallarga tarqaladi — qoldiq qatordan bosilsa,
  // odam amaldagi filialida ham tizimdan chiqib ketardi
  await assertLiveProfile(user);

  const today = currentDayDate();

  const update = {
    // 0lashtirishdan oldingi asl qiymatlarni saqlab qo'yamiz
    archiveSnapshot: {
      coinBalance: user.coinBalance,
      penaltyPoints: user.penaltyPoints,
    },
    isArchived: true,
    archivedAt: new Date(),
    archiveNote: note || null,
  };
  if (resetCoins) update.coinBalance = 0;
  if (resetPenalties) update.penaltyPoints = 0;

  // Arxivlangan o'quvchi barcha sinflardan avtomatik chiqariladi
  // (xodimda sinf biriktirmasi yo'q — u yerda bu amal bo'sh o'tadi)
  //
  // ⚠️ VA UNING O'QISH DAVRI YOPILADI. "O'quvchi o'qiyaptimi" degan savolga
  // faqat davr javob beradi (`education.md` §4), shuning uchun ochiq qolgan
  // davr arxivlangan o'quvchini dashboardda "o'qiyapti" deb sanab turardi,
  // holbuki hisob-faktura generatori uni `isArchived` bo'yicha chiqarib
  // tashlaydi — bitta ekranda 523, ikkinchisida 507 chiqishining sababi shu.
  // `enrollment:backfill` bir vaqtlar aynan shu invariantni o'rnatgan
  // (arxivlangan → davri arxivlangan sanada yopilgan); bu yerda u har
  // arxivlashda saqlanadi.
  // ⚠️ SINFLAR TRANZAKSIYADAN OLDIN O'QILADI: ichida ular o'chiriladi va
  // keyin "qaysi guruhni sinxronlash kerak" degan savolga javob qolmasdi.
  const archivedClassIds = (
    await prisma.userClass.findMany({ where: { userId: id }, select: { classId: true } })
  ).map((row) => row.classId);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: update });
    await tx.userClass.deleteMany({ where: { userId: id } });

    if (user.role !== ROLES.STUDENT) return;

    const open = await tx.studentEnrollment.findMany({
      where: { studentId: id, endDate: null },
      select: { id: true, startDate: true },
    });

    for (const period of open) {
      // Davr boshlangan kundan oldin yopib bo'lmaydi (bugun ochilib bugun
      // arxivlangan o'quvchida `endDate = startDate` — bir kunlik davr)
      const endDate = period.startDate > today ? period.startDate : today;

      await tx.studentEnrollment.update({
        where: { id: period.id },
        data: {
          endDate,
          endReason: ARCHIVE_END_REASON,
          reason: note
            ? `O'quvchi arxivlanganda avtomatik yopildi: ${note}`
            : "O'quvchi arxivlanganda avtomatik yopildi",
        },
      });
    }
  });

  // `isArchived` — LOGIN bayrog'i, ya'ni odamga tegishli: arxivlangan xodim
  // HECH BIR filialga kira olmasligi kerak. Bitta filialdan chiqarish uchun
  // arxivlash emas, biriktirishni bekor qilish ishlatiladi
  // (`detachFromBranch`).
  await propagateIdentity(id, { isArchived: true });

  // Arxivlangan foydalanuvchi login qila olmaydi — yo'naltirgich ham shuni
  // bilishi kerak (yig'ma sanoqlar arxivlanganlarni chiqarib tashlaydi).
  await syncDirectory(id);

  // ⚠️ QARZ ARXIVLASHDAN KEYIN tushiriladi, oldin emas: oylik pass
  // arxivlanmagan o'quvchining bekor qilingan oyini qayta tiklaydi, ya'ni
  // tartib teskari bo'lsa oraliqda kechirilgan qarz qaytib kelishi mumkin edi.
  // Har oy o'z tranzaksiyasida — yiqilgani arxivlashni orqaga qaytarmaydi,
  // `debtWriteOff.failed` bilan aytiladi.
  let debtWriteOff = null;
  if (resetDebt && user.role === ROLES.STUDENT) {
    // Lazy require: invoice.service katta bog'liqlik daraxtini yuklaydi
    const { writeOffStudentDebt } = require("./invoice.service");
    debtWriteOff = await writeOffStudentDebt(id, { note, userId: actorId });
  }

  // ⚠️ ARXIVLANGAN O'QUVCHINING TELEFONI CHEKOVDAN CHIQADI. U endi maktab
  // o'quvchisi emas va uning shaxsiy qurilmasini cheklab turish huquqimiz
  // yo'q (`.claude/rules/devices.md` §5). Qarz tushirishdan FARQLI o'laroq
  // bu ixtiyoriy emas — u huquqiy chegara, sozlama emas.
  //
  // ⚠️ Xato arxivlashni orqaga QAYTARMAYDI (qarz tushirish bilan bir xil
  // qaror): qurilma tozalanmagani uchun butun amal yiqilsa, arxivlash
  // umuman qilinmay qolardi.
  if (user.role === ROLES.STUDENT) {
    try {
      const { releaseForStudent } = require("./deviceEnrollment.service");
      await releaseForStudent(id, actorId, "O'quvchi arxivlandi");
    } catch (error) {
      logger.warn(`[devices] arxivlashda qurilma chiqarilmadi (${id}): ${error.message}`);
    }
  }

  // ⚠️ ARXIVLANGAN ODAM SINF GURUHIDAN CHIQADI: xodim bo'lsa dars
  // jadvalidagi guruhlaridan, o'quvchi bo'lsa sinfidan
  // (`.claude/rules/education.md` §4 — ketgan odam ko'rinmasin).
  if (user.role === ROLES.STUDENT) classChat.requestSyncMany(archivedClassIds);
  else await classChat.requestSyncForStaff(id);

  const archived = await loadUser(id);
  return debtWriteOff ? { ...archived, debtWriteOff } : archived;
}

/**
 * Arxivlangan foydalanuvchini qaytarish.
 * Sinf biriktirmalari qaytarilmaydi — ular qo'lda belgilanadi.
 */
async function restoreUser(id) {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) {
    throw new NotFoundError("Foydalanuvchi topilmadi");
  }

  if (!user.isArchived) {
    throw new BadRequestError("Foydalanuvchi arxivlanmagan");
  }
  // ⚠️ BOSHQA FILIALGA KO'CHIRILGAN o'quvchi bu yerda arxivda turadi (tarix
  // qatori). Uni shu yerda qaytarish o'quvchini IKKI filialda bir vaqtda
  // "o'qiyotgan" qilib qo'yardi — qaytarish faqat ko'chirish orqali.
  await assertLiveProfile(user);

  const today = currentDayDate();

  // ⚠️ O'QISH DAVRI HAM QAYTARILADI. Davr yo'q = o'qimaydi, ya'ni davrsiz
  // qaytarilgan o'quvchiga hisob-faktura yozilmasdi va u dashboardda ham
  // ko'rinmasdi — "arxivdan chiqardim, lekin hech qayerda yo'q" degan jim
  // buzilish. Sinf biriktirmasi esa qaytarilmaydi (qo'lda belgilanadi):
  // sinf narxga ta'sir qilmaydi, davr esa qiladi.
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: { isArchived: false, archivedAt: null, archiveNote: null },
    });

    if (user.role !== ROLES.STUDENT) return;

    const openCount = await tx.studentEnrollment.count({
      where: { studentId: id, endDate: null },
    });
    if (openCount > 0) return;

    const last = await tx.studentEnrollment.findFirst({
      where: { studentId: id },
      orderBy: { startDate: "desc" },
      select: { id: true, endDate: true },
    });

    // Bugun (yoki keyinroq) yopilgan davr — o'sha kuni arxivlanib o'sha kuni
    // qaytarilgan holat. Yangi davr ochilsa u eskisi bilan KESISHARDI,
    // shuning uchun eskisi qaytadan ochiladi.
    if (last?.endDate && last.endDate >= today) {
      await tx.studentEnrollment.update({
        where: { id: last.id },
        data: {
          endDate: null,
          endReason: null,
          reason: "Arxivdan qaytarilganda davr qayta ochildi",
        },
      });
      return;
    }

    await tx.studentEnrollment.create({
      data: {
        studentId: id,
        startDate: today,
        createdBy: id,
        reason: "Arxivdan qaytarilganda avtomatik ochildi",
      },
    });
  });

  await propagateIdentity(id, { isArchived: false });

  await syncDirectory(id);

  return loadUser(id);
}

/**
 * Excel eksport uchun foydalanuvchilar ma'lumotlarini tayyorlash.
 */
async function getUsersForExport(role) {
  // Arxivlanganlar eksportga ham tushmaydi — ro'yxat sahifasi bilan bir xil
  const where = { isArchived: false };
  // `getAllUsers` bilan bir xil qoida — "staff" guruhi ham eksport qilinadi.
  // "all" — filtr yo'qligini bildiradi (UI shu qiymatni yuboradi).
  if (role === "staff") {
    where.role = { notIn: ["student", "owner"] };
  } else if (role && role !== "all") {
    Object.assign(where, roleFilterWhere(role));
  } else {
    where.role = { not: "owner" };
  }

  const users = await prisma.user.findMany({
    where,
    include: { classes: { include: { class: { select: { name: true } } } } },
    orderBy: [{ role: "asc" }, { firstName: "asc" }],
  });

  const allRoles = await platformPrisma.role.findMany();
  const roleMap = {};
  allRoles.forEach((r) => {
    roleMap[r.value] = r.name;
  });

  return users.map((user) => ({
    fullName: `${user.firstName} ${user.lastName || ""}`.trim(),
    username: user.username,
    password: user.plainPassword || "N/A",
    role: roleMap[user.role] || user.role,
    classes:
      user.classes && user.classes.length > 0
        ? user.classes.map((c) => c.class.name).join(", ")
        : "-",
    // ASL SINF — o'quvchining maktab darajasi (u o'qiyotgan guruhdan farq
    // qilishi mumkin). Xodimda har doim bo'sh.
    actualGrade: formatGrade(user.actualGrade) ?? "-",
    // Ekran bilan bir xil ko'rinish (`+998 90 123 45 67`), bo'sh bo'lsa `—`
    phone: formatPhoneUz(user.phone),
    parentPhone: formatPhoneUz(user.parentPhone),
    // Ro'yxat jadvalidagi "Tangalar" va "Jarimalar" ustunlari bilan bir xil
    // manba: eksport shu ikki raqamsiz ro'yxatning to'liq nusxasi bo'lmaydi.
    coinBalance: user.coinBalance ?? 0,
    penaltyPoints: user.penaltyPoints ?? 0,
  }));
}

/**
 * O'QUVCHILAR uchun MOLIYALI eksport ma'lumoti — Excel'ga.
 *
 * Har o'quvchi uchun ma'lumot + moliya: joriy oy tarifi, jami to'langan
 * (butun tarix) va joriy qarzdorlik (to'lanmagan+qisman fakturalar). Ikkinchi
 * "Qarzdorlar" varag'i uchun to'liq to'lamaganlar alohida qaytariladi.
 *
 * `getUsersForExport("student")` bilan bir xil o'quvchi to'plami (arxivlangan
 * ham — qarz arxivlashda bekor bo'lmaydi), lekin moliya ustunlari qo'shilgan.
 *
 * `classId` berilsa — faqat o'sha sinf o'quvchilari (ro'yxat sahifasidagi
 * `class` filtri bilan AYNI shart: `UserClass` orqali). Arxivlangan o'quvchi
 * arxivlashda sinflardan chiqariladi, shuning uchun sinf eksportiga
 * o'z-o'zidan tushmaydi.
 *
 * `actualGrade` — ASL SINF (daraja) kesimi. ⚠️ Sinf bilan MUSTAQIL ikki
 * o'lcham: sinf — o'quvchi QAYSI GURUHDA o'qiydi, daraja — u NECHANCHI
 * SINF o'quvchisi. Ikkalasi berilsa shart KESISHADI ("IT 1 da o'qiydigan
 * 5-sinf o'quvchilari") — bu ma'noli savol, shuning uchun to'siq yo'q.
 * `"none"` — darajasi belgilanmaganlar.
 *
 * ⚠️ Arxivlangan o'quvchida daraja SAQLANADI (sinf a'zoligidan farqi),
 * shuning uchun daraja kesimi arxiv tanlovi bilan ham ishlaydi.
 *
 * `archived` — ARXIV TANLOVI: `"all"` (sukut) ikkalasini ham, `"true"` faqat
 * arxivlanganlarni, `"false"` faqat joriylarni beradi. ⚠️ Sukut ataylab
 * `"all"`: moliyaviy eksport arxivlanganni ko'rsatishda davom etadi
 * (`education.md` §4 "Istisno — moliya") — qarz arxivlash bilan yo'qolmaydi.
 * Ro'yxat endpointidagi `archived` bilan AYNI so'z boyligi (`true` → faqat
 * arxivlangan), faqat sukuti boshqa, chunki ro'yxatda tab ikkiga bo'lingan.
 *
 * @param {{ classId?: string, actualGrade?: number|string, archived?: "all"|"true"|"false"|boolean }} [options]
 * @returns {Promise<{ all: object[], debtors: object[] }>}
 */
async function getStudentsFinanceExport({
  classId,
  actualGrade,
  archived = "all",
} = {}) {
  const { resolveManyForMonth } = require("./tariffResolution.service");
  const { formatAmount, Decimal } = require("../helpers/money.helpers");
  const month = currentMonthKey();

  const where = { role: "student" };
  if (archived === "true" || archived === true) where.isArchived = true;
  else if (archived === "false" || archived === false) where.isArchived = false;
  if (classId) {
    // Yo'q sinf jim "bo'sh fayl" bo'lib qaytmasin — sinf o'chirilgan yoki
    // id xato bo'lsa foydalanuvchi buni aniq bilishi kerak.
    const cls = await prisma.class.findUnique({
      where: { id: classId },
      select: { id: true },
    });
    if (!cls) throw new NotFoundError("Sinf topilmadi");
    where.classes = { some: { classId } };
  }
  // Daraja kesimi — sinf bilan MUSTAQIL, ikkalasi berilsa shart kesishadi
  if (actualGrade === GRADE_NONE) where.actualGrade = null;
  else if (actualGrade !== undefined && actualGrade !== null && actualGrade !== "") {
    where.actualGrade = parseGrade(actualGrade);
  }

  const students = await prisma.user.findMany({
    where,
    include: { classes: { include: { class: { select: { name: true } } } } },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });

  if (students.length === 0) return { all: [], debtors: [] };

  const ids = students.map((s) => s.id);

  const [{ byStudent }, paidRows, debtRows] = await Promise.all([
    resolveManyForMonth(month, { studentIds: ids }),
    // Jami to'langan — butun tarix (bekor qilinmaganlar)
    prisma.monthlyInvoice.groupBy({
      by: ["studentId"],
      where: { studentId: { in: ids }, status: { not: "cancelled" } },
      _sum: { paidAmount: true },
    }),
    // Joriy qarz — to'lanmagan+qisman fakturalar
    prisma.monthlyInvoice.groupBy({
      by: ["studentId"],
      where: { studentId: { in: ids }, status: { in: ["unpaid", "partial"] } },
      _sum: { amount: true, paidAmount: true },
    }),
  ]);

  const paidMap = new Map(
    paidRows.map((r) => [r.studentId, new Decimal(r._sum.paidAmount ?? 0)]),
  );
  const debtMap = new Map(
    debtRows.map((r) => [
      r.studentId,
      new Decimal(r._sum.amount ?? 0).minus(r._sum.paidAmount ?? 0),
    ]),
  );

  const all = [];
  const debtors = [];

  for (const user of students) {
    const resolved = byStudent.get(user.id);
    const tariff = resolved?.items?.[0]?.tariff?.name ?? "—";
    const paid = paidMap.get(user.id) ?? new Decimal(0);
    const rawDebt = debtMap.get(user.id) ?? new Decimal(0);
    const debt = rawDebt.greaterThan(0) ? rawDebt : new Decimal(0);

    const row = {
      fullName: `${user.firstName} ${user.lastName || ""}`.trim(),
      username: user.username,
      // Ikkalasi bitta faylda bo'lganda qatorni ajratadigan YAGONA ustun —
      // arxivlangan o'quvchi sinfsiz turadi va boshqa belgisi yo'q
      status: user.isArchived ? "Arxivlangan" : "Joriy",
      // Arxivlashda yozilgan izoh (nega arxivlangani). Faqat arxivlanganda
      // to'ldiriladi — joriy o'quvchida har doim bo'sh. Ustun kontrollerda
      // faqat arxiv tushadigan eksportda chiziladi.
      archiveNote: user.isArchived ? user.archiveNote || "" : "",
      password: user.plainPassword || "N/A",
      className:
        user.classes && user.classes.length > 0
          ? user.classes.map((c) => c.class.name).join(", ")
          : "—",
      // Asl sinf — daraja, o'quvchi o'qiyotgan guruhdan farq qilishi mumkin
      actualGrade: formatGrade(user.actualGrade) ?? "—",
      phone: formatPhoneUz(user.phone),
      parentPhone: formatPhoneUz(user.parentPhone),
      tariff,
      // Excel raqam sifatida — saralash/yig'ish uchun (matn emas)
      paid: Number(formatAmount(paid)),
      debt: Number(formatAmount(debt)),
      coinBalance: user.coinBalance ?? 0,
      penaltyPoints: user.penaltyPoints ?? 0,
    };

    all.push(row);
    // Faqat to'liq to'lamaganlar ikkinchi varaqqa
    if (debt.greaterThan(0)) debtors.push(row);
  }

  // Qarzdorlar varag'i eng katta qarz tepada
  debtors.sort((a, b) => b.debt - a.debt);

  return { all, debtors };
}

/**
 * ASL SINFLAR KESIMI — har darajada nechta o'quvchi bor (1-sinf … 11-sinf).
 *
 * ⚠️ SINFLAR SANOG'IDAN BUTUNLAY ALOHIDA (`class.service.js` →
 * `studentCount`): sinf — o'quvchi o'qiydigan GURUH, daraja — u NECHANCHI
 * SINF o'quvchisi. Ikkisi bitta ro'yxatga qo'shilsa, "5-sinfda nechta
 * o'quvchi bor" degan savol "IT 1 da nechta" bilan aralashib ketardi.
 *
 * Daraja belgilanmaganlar ham qaytadi (`unset`): "kimga hali qo'yilmagan"
 * degan savol ham javobsiz qolmasligi kerak.
 *
 * Arxivlangan o'quvchi SANALMAYDI — sinflar sanog'i bilan AYNI qoida:
 * raqam maktabning haqiqiy holatini ko'rsatishi kerak.
 *
 * @returns {Promise<{grades: Array<{grade: number, label: string, studentCount: number}>, unset: number, total: number}>}
 */
async function getActualGradeCounts() {
  const rows = await prisma.user.groupBy({
    by: ["actualGrade"],
    where: { role: "student", isArchived: false },
    _count: { _all: true },
  });

  const byGrade = new Map(rows.map((r) => [r.actualGrade, r._count._all]));

  return {
    // Ro'yxat HAR DOIM to'liq (1 … 11), o'quvchisi yo'q daraja ham 0 bilan
    // turadi: aks holda ekrandagi kartalar soni ma'lumotga qarab o'zgarib,
    // "11-sinf qayoqqa yo'qoldi" degan savol tug'ilardi.
    grades: GRADES.map((grade) => ({
      grade,
      label: formatGrade(grade),
      studentCount: byGrade.get(grade) ?? 0,
    })),
    unset: byGrade.get(null) ?? 0,
    total: rows.reduce((sum, r) => sum + r._count._all, 0),
  };
}

/**
 * Barcha faol foydalanuvchilarning qisqa ro'yxatini olish (owner bundan mustasno).
 */
async function getAllUsersShort() {
  return prisma.user.findMany({
    where: { isActive: true, isArchived: false, role: { not: "owner" } },
    select: { id: true, firstName: true, lastName: true, role: true },
    orderBy: [{ role: "asc" }, { firstName: "asc" }],
  });
}

/**
 * Talabalar ro'yxatini olish (qidiruv bilan).
 */
async function getStudents(query) {
  const { search, limit = 500 } = query;

  const where = { role: "student", isArchived: false };

  if (search && search.trim()) {
    const s = search.trim();
    where.OR = [
      { firstName: { contains: s, mode: "insensitive" } },
      { lastName: { contains: s, mode: "insensitive" } },
      { username: { contains: s, mode: "insensitive" } },
    ];
  }

  const users = await prisma.user.findMany({
    where,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      username: true,
      phone: true,
      parentPhone: true,
      penaltyPoints: true,
      classes: { include: { class: { select: { id: true, name: true } } } },
    },
    orderBy: { firstName: "asc" },
    take: parseInt(limit, 10),
  });

  return users.map(flattenRelations);
}

/**
 * Foydalanuvchining o'z profilini yangilash.
 *
 * ⚠️ `phone` / `parentPhone` QABUL QILINMAYDI: o'quvchi o'z raqamini
 * o'zgartira olmaydi — u faqat `users.phone` ruxsati bilan yoziladi.
 */
async function updateSelfProfile(userId, data) {
  const { firstName, lastName, username, currentPassword, newPassword } = data;

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError("Foydalanuvchi topilmadi");
  }

  const update = {};
  if (firstName !== undefined) update.firstName = firstName;
  if (lastName !== undefined) update.lastName = lastName;

  // Username o'zgartirish — unikallik BUTUN TIZIM bo'yicha tekshiriladi.
  // Filial ichida tekshirish yetarli emas: login qaysi filialga borishni
  // platformadagi yo'naltirgichdan biladi, ya'ni ikki filialda bir xil
  // username bo'lsa ulardan biri kira olmay qolardi.
  if (username !== undefined) {
    const normalizedUsername = String(username).toLowerCase().trim();
    if (normalizedUsername !== user.username) {
      await userDirectory.assertUsernameFree(normalizedUsername, userId);
      update.username = normalizedUsername;
    }
  }

  // Parol o'zgartirish - joriy parolni tasdiqlash talab qilinadi
  if (newPassword) {
    if (!currentPassword) {
      throw new BadRequestError("Joriy parolni kiriting");
    }

    const isMatch = await matchPassword(currentPassword, user.password);
    if (!isMatch) {
      throw new BadRequestError("Joriy parol noto'g'ri");
    }

    update.password = await hashPassword(newPassword);
    update.plainPassword = newPassword;
  }

  // Ism, username va parol — odamning o'zi haqidagi ma'lumot: barcha
  // filiallardagi qatorlariga yoziladi.
  await propagateIdentity(userId, update);

  await syncDirectory(userId);

  return loadUser(userId);
}

// ─────────────────────────────────────────────
// XODIMNI FILIALGA BIRIKTIRISH
// ─────────────────────────────────────────────

/**
 * Xodimning barcha filiallari — har birida O'Z roli va O'Z ruxsatlari bilan.
 *
 * Ruxsatlar filial bazasidan o'qiladi (`User.permissions`), chunki aynan
 * shu narsa har filialda boshqacha bo'lishi kerak: Chilonzorda kassir,
 * Yunusobodda o'qituvchi.
 *
 * @param {string} userId
 * @returns {Promise<object[]>}
 */
async function getUserBranches(userId) {
  const access = await userDirectory.listAccess(userId);

  const rows = await Promise.all(
    access.map(async (row) => {
      const branch = await branchService.findById(row.branchId);
      if (!branch) return null;

      // Profil o'sha filialda yo'q bo'lishi mumkin (biriktirish qolib
      // ketgan) — bu holat `profileMissing` bilan OCHIQ ko'rsatiladi,
      // jimgina "ruxsati yo'q" sifatida emas.
      const profile = await runWithBranch(branch, () =>
        prisma.user.findUnique({
          where: { id: userId },
          select: {
            id: true,
            role: true,
            permissions: true,
            isActive: true,
            workTimeSource: true,
            workStartTime: true,
            workEndTime: true,
            workDays: true,
          },
        }),
      );

      // ⚠️ Ish vaqti manbai HAR FILIALDA ALOHIDA (`permissions` bilan bir xil
      // qoida): odam Chilonzorda o'qituvchi bo'lib dars jadvali bo'yicha,
      // Yunusobodda ma'muriyat bo'lib qat'iy vaqt bilan ishlashi mumkin.
      // Shu sababli oyna ham O'SHA filial kontekstida hisoblanadi.
      const scheduleWindow =
        profile?.workTimeSource === WORK_TIME_SOURCE.SCHEDULE
          ? await runWithBranch(branch, () => getScheduleWorkTime(userId))
          : null;

      return {
        branch: {
          id: branch.id,
          code: branch.code,
          name: branch.name,
          shortName: branch.shortName || branch.name,
          isArchived: branch.isArchived,
        },
        isHome: row.isHome,
        role: profile?.role ?? row.role,
        permissions: profile?.permissions ?? [],
        isActive: profile?.isActive ?? true,
        effectiveSchedule: profile
          ? scheduleWindow
            ? {
                ...summarizeWeek(scheduleWindow),
                source: WORK_TIME_SOURCE.SCHEDULE,
              }
            : // "Ish vaqti yo'q" o'sha filialda qo'lda kiritilgan vaqt
              // bilan bir xil ko'rinmasin
              profile.workTimeSource === WORK_TIME_SOURCE.NONE
              ? EMPTY_SCHEDULE
              : {
                  workStartTime: profile.workStartTime,
                  workEndTime: profile.workEndTime,
                  workDays: profile.workDays,
                  source: WORK_TIME_SOURCE.MANUAL,
                }
          : null,
        profileMissing: !profile,
      };
    }),
  );

  return rows.filter(Boolean);
}

/**
 * Xodimni BOSHQA filialga biriktiradi.
 *
 * Ikki qadam, ikki schema (tranzaksiya bo'lishi mumkin emas):
 *   1) maqsad filialda `User` qatori yaratiladi — AYNAN O'SHA `id` bilan
 *      (owner naqshi: `utils/initOwner.js`),
 *   2) platformada biriktirish yozuvi qo'yiladi.
 *
 * Tartib shunday: qator AVVAL yaratiladi, biriktirish esa oxirida — aks
 * holda "kira olaman deb yozilgan, lekin profili yo'q" holati paydo bo'lardi.
 *
 * RUXSATLAR yangi filialda ROLNING standart ruxsatlaridan boshlanadi
 * (Rollar sahifasida sozlanadi) — yangi xodim yaratilgandagi bilan bir xil
 * mantiq. Boshqa filialdagi ruxsatlar KO'CHIRILMAYDI: kassa huquqi
 * tasodifan ikkinchi filialga o'tib ketmasligi kerak.
 *
 * @param {string} userId
 * @param {{branchId: string, role?: string, actorId?: string}} params
 */
async function attachToBranch(userId, { branchId, role, actorId = null }) {
  const entry = await userDirectory.findByUserId(userId);
  if (!entry) throw new NotFoundError("Foydalanuvchi topilmadi");

  if (entry.role === "student") {
    throw new BadRequestError(
      "O'quvchini bir nechta filialga biriktirib bo'lmaydi — o'quvchi bitta filialda o'qiydi",
    );
  }

  const target = await branchService.getUsableById(branchId);

  if (await userDirectory.findAccess(userId, branchId)) {
    throw new BadRequestError(
      `Xodim "${target.name}" filialiga allaqachon biriktirilgan`,
    );
  }

  // Manba profil — UY filialidan (login, parol, ism shu yerdan olinadi).
  const home = await branchService.findById(entry.branchId);
  if (!home) throw new NotFoundError("Xodimning asosiy filiali topilmadi");

  const source = await runWithBranch(home, () =>
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        password: true,
        plainPassword: true,
        firstName: true,
        lastName: true,
        gender: true,
        phone: true,
        parentPhone: true,
        isActive: true,
        isArchived: true,
      },
    }),
  );

  if (!source) throw new NotFoundError("Xodim profili topilmadi");
  if (source.isArchived) {
    throw new BadRequestError(
      "Arxivlangan xodimni filialga biriktirib bo'lmaydi",
    );
  }

  const nextRole = role || entry.role;

  const roleRow = await platformPrisma.role.findUnique({
    where: { value: nextRole },
  });
  if (!roleRow) throw new BadRequestError("Noto'g'ri rol");

  // ── 1. Maqsad filialda profil ──
  await runWithBranch(target, () =>
    prisma.user.upsert({
      where: { id: userId },
      create: {
        id: source.id,
        username: source.username,
        password: source.password,
        plainPassword: source.plainPassword,
        firstName: source.firstName,
        lastName: source.lastName,
        gender: source.gender,
        phone: source.phone,
        parentPhone: source.parentPhone,
        role: nextRole,
        isActive: source.isActive,
        permissions: roleRow.permissions || [],
        workStartTime: roleRow.workStartTime,
        workEndTime: roleRow.workEndTime,
        workDays: roleRow.workDays || [],
        weeklySchedule: roleRow.weeklySchedule || {},
      },
      // Qator allaqachon bor bo'lsa (ilgari chiqarilgan xodim qaytdi) —
      // RUXSATLARGA TEGMAYMIZ, faqat identifikatsiyani tiklaymiz.
      update: {
        username: source.username,
        password: source.password,
        plainPassword: source.plainPassword,
        firstName: source.firstName,
        lastName: source.lastName,
        phone: source.phone,
        parentPhone: source.parentPhone,
        isActive: source.isActive,
        isArchived: false,
      },
      select: { id: true },
    }),
  );

  // ── 2. Biriktirish yozuvi ──
  await userDirectory.grantAccess({
    userId,
    branchId,
    role: nextRole,
    actorId,
  });

  logger.info(
    `[user] ${source.username} → "${target.name}" filialiga biriktirildi (${nextRole})`,
  );

  return getUserBranches(userId);
}

/**
 * Asosiy (uy) filialni almashtiradi — login shu paytdan boshlab shu
 * filialga tushadi.
 *
 * Reyestr yozuvi `userDirectory.setHomeBranch` da (u ikki jadvalni birga
 * yangilaydi), bu yerda esa FILIAL TOMONIDAGI oqibat: botdagi bog'lanish
 * uziladi, aks holda xodim botda eski filial ma'lumotini ko'rib turardi
 * (`detachFromBranch` va ko'chirish oqimi bilan AYNI qaror).
 *
 * @param {string} userId
 * @param {string} branchId
 */
async function setHomeBranch(userId, branchId) {
  const entry = await userDirectory.findByUserId(userId);
  if (!entry) throw new NotFoundError("Foydalanuvchi topilmadi");

  if (entry.role === "student") {
    throw new BadRequestError(
      "O'quvchi bitta filialda o'qiydi — uning asosiy filiali ko'chirish orqali o'zgaradi",
    );
  }
  if (entry.branchId === branchId) {
    throw new BadRequestError("Bu filial allaqachon asosiy");
  }

  const target = await branchService.getUsableById(branchId);
  const access = await userDirectory.setHomeBranch(userId, branchId);

  // Profil maqsad filialda bo'lishi shart — biriktirish bor-u profil yo'q
  // holati `getUserBranches` da `profileMissing` bilan ko'rinadi va bu
  // yerda jim o'tkazib yuborilmaydi: login tushadigan filial bu.
  const profile = await runWithBranch(target, () =>
    prisma.user.findUnique({ where: { id: userId }, select: { id: true } }),
  );
  if (!profile) {
    throw new BadRequestError(
      `"${target.name}" filialida xodim profili yo'q — biriktirishni bekor qilib qaytadan biriktiring`,
    );
  }

  await platformPrisma.telegramDirectory.deleteMany({
    where: { userId, linkKind: "staff" },
  });
  const previous = await branchService.findById(entry.branchId);
  if (previous) {
    await runWithBranch(previous, () =>
      prisma.tgUser
        .deleteMany({ where: { userId, linkKind: "staff" } })
        .catch(() => {}),
    );
  }

  logger.info(
    `[user] ${userId} — asosiy filial "${target.name}" ga o'tdi (${access.role})`,
  );

  return getUserBranches(userId);
}

/**
 * Xodimni filialdan chiqaradi — ISTALGAN filialdan, asosiysi ham.
 *
 * Profil qatori O'CHIRILMAYDI, faqat `isActive: false` qilinadi: o'sha
 * filialdagi davomat, jarima va topshiriqlar unga ishora qiladi va
 * hisobotlardan yo'qolmasligi kerak (`User` soft-ref naqshi).
 *
 * UY filialidan chiqarilganda login boshqa filialga o'tadi
 * (`nextHomeBranchId`, bir filial qolsa — avtomat). Yagona filialdan
 * chiqarib bo'lmaydi: `userDirectory.revokeAccess` tekshiradi.
 *
 * ⚠️ UY FILIALI O'ZGARSA BOTDAGI BOG'LANISH UZILADI. `tg_users` qatori
 * filial schema'sida, `telegram_directory` esa "bu telegramId qaysi filial"
 * degan yo'naltirgich: tegilmasa xodim botda ESKI filial ma'lumotini ko'rib
 * turardi. Ko'chirish oqimidagi bilan AYNI qaror
 * (`branchTransferStaff.service.js`) — ko'chirilmaydi, uziladi: xodim qayta
 * login qiladi va to'g'ri filialga tushadi.
 *
 * @param {string} userId
 * @param {string} branchId
 * @param {{nextHomeBranchId?: string}} [options]
 */
async function detachFromBranch(userId, branchId, { nextHomeBranchId } = {}) {
  const access = await userDirectory.revokeAccess(userId, branchId, {
    nextHomeBranchId,
  });
  if (!access) {
    throw new NotFoundError("Bu filialga biriktirish topilmadi");
  }

  if (access.isHome) {
    await platformPrisma.telegramDirectory.deleteMany({
      where: { userId, linkKind: "staff" },
    });
    const old = await branchService.findById(branchId);
    if (old) {
      await runWithBranch(old, () =>
        prisma.tgUser
          .deleteMany({ where: { userId, linkKind: "staff" } })
          .catch(() => {}),
      );
    }
  }

  const branch = await branchService.findById(branchId);
  if (branch) {
    await runWithBranch(branch, () =>
      prisma.user
        .update({
          where: { id: userId },
          // Ruxsatlar ham tozalanadi: biriktirish qaytarilsa ular rolning
          // standartidan qayta boshlanishi kerak, eskisi tirilib qolmasin.
          // ⚠️ `extraRoles` HAM tozalanadi. Darvozalar rolni ruxsatdan
          // MUSTAQIL o'tkazadi (`hasRole` `permissions` ga umuman
          // qaramaydi), shuning uchun faqat `permissions` ni bo'shatish
          // yetarli emas edi: filialdan chiqarilgan odam qayta
          // biriktirilganda eski qo'shimcha roli tirilib, u bilan
          // birga o'sha rolga bog'langan hamma joy qayta ochilardi.
          data: { isActive: false, permissions: [], extraRoles: [] },
        })
        .catch(() => {}),
    );
  }

  logger.info(
    `[user] ${userId} → "${branch?.name ?? branchId}" filialidan chiqarildi`,
  );

  return getUserBranches(userId);
}

module.exports = {
  setExtraRoles,
  assertCanManageUser,
  getStats,
  // Bitta foydalanuvchi — classes VA subjects bilan (`loadUser` nomining
  // tashqi ko'rinishi). Controller o'z so'rovini yozmasligi kerak: aynan
  // shunday nusxa `subjects` ni unutgani uchun detal sahifasida fanlar
  // umuman ko'rinmay yurgan edi.
  getUserById,
  getAllUsers,
  // Asl sinflar kesimi — sinflar sanog'idan ALOHIDA
  getActualGradeCounts,
  createUser,
  updateUser,
  updateUserPhone,
  resetPassword,
  getUserPassword,
  deleteUser,
  archiveUser,
  restoreUser,
  getUsersForExport,
  getStudentsFinanceExport,
  getAllUsersShort,
  getStudents,
  updateSelfProfile,
  // Bir martalik migratsiya skripti (branch-bootstrap) yo'naltirgichni shu
  // bilan to'ldiradi.
  syncDirectory,
  // Ko'p filialli xodim
  getUserBranches,
  attachToBranch,
  getStatsAcrossBranches,
  foldBranchStats,
  setHomeBranch,
  detachFromBranch,
  propagateIdentity,
  assertLiveProfile,
  describeBranchPresence,
};
