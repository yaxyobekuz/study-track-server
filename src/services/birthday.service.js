/**
 * TUG'ILGAN KUN TABRIGI — panel banneri va ertalabki bot xabari.
 *
 * Qoidalar va matn — `helpers/birthday.helpers.js` (yagona joy). Bu fayl
 * faqat ma'lumotni o'qiydi va xabarni yetkazadi.
 */

const prisma = require("../config/prisma");
const platformPrisma = require("../config/platformPrisma");
const telegramService = require("./telegram.service");
const logger = require("../utils/logger");
const { config } = require("../config/env.config");
const { currentDayDate } = require("../helpers/month.helpers");
const {
  isBirthdayOn,
  ageOn,
  buildGreeting,
  buildTelegramGreeting,
} = require("../helpers/birthday.helpers");

const LOG = "[Birthday]";

/**
 * Joriy foydalanuvchining bugungi tabrigi (`GET /birthdays/my`).
 *
 * Ruxsat kaliti yo'q — id TOKENDAN (`/tutor-groups/my` bilan AYNI qoida):
 * odam faqat O'ZINING tabrigini ko'radi.
 *
 * ⚠️ "BUGUN" SERVERDA hal qilinadi, panelda emas: brauzer soati boshqa
 * mintaqada bo'lsa (sayohatdagi o'qituvchi) yoki noto'g'ri qo'yilgan bo'lsa,
 * tabrik kechikib yoki ertaroq chiqardi. Server Toshkent kunini biladi.
 *
 * @param {string} userId
 * @returns {Promise<{ isBirthday: boolean, hasBirthDate: boolean, greeting?: object }>}
 */
async function getMyBirthday(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, role: true, birthDate: true },
  });

  if (!user?.birthDate) return { isBirthday: false, hasBirthDate: false };

  const today = currentDayDate();
  if (!isBirthdayOn(user.birthDate, today)) {
    return { isBirthday: false, hasBirthDate: true };
  }

  const isStudent = user.role === "student";
  return {
    isBirthday: true,
    hasBirthDate: true,
    greeting: buildGreeting({
      firstName: user.firstName,
      lastName: user.lastName,
      isStudent,
      age: ageOn(user.birthDate, today),
    }),
  };
}

/**
 * Bot orqali tabrik oladigan Telegram chatlar.
 *
 * ⚠️ O'QUVCHI `student` USTUNI bo'yicha, `userId` bo'yicha EMAS (bot
 * qoidasi, `study-track-bot/CLAUDE.md`): xodim qatorida `student` NULL,
 * ya'ni o'quvchiga atalgan xabar xodimga hech qachon urilmaydi. Xodim esa
 * `linkKind: "staff"` bilan — farzandi shu maktabdagi xodimning ota-ona
 * bog'lanishiga uning O'Z tabrigi ketmasin.
 *
 * @param {{ id: string, role: string }} user
 * @returns {Promise<string[]>} chatId lar (takrorsiz)
 */
async function loadRecipientChats(user) {
  const where =
    user.role === "student"
      ? { student: user.id }
      : { userId: user.id, linkKind: "staff" };

  const rows = await prisma.tgUser.findMany({
    where: { ...where, isActive: true, notificationsEnabled: true },
    select: { chatId: true },
  });

  return [...new Set(rows.map((r) => r.chatId).filter(Boolean))];
}

/**
 * Bitta odamni tabriklaydi — "bu yil tabriklandimi" qatorini EGALLAB.
 *
 * ⚠️ AVVAL EGALLASH, KEYIN YUBORISH: `(userId, year)` yagona indeksi bor
 * (`BirthdayGreeting`), `createMany` + `skipDuplicates` faqat birinchi
 * pass uchun `count === 1` qaytaradi. Server qayta ishga tushsa yoki
 * 14:00 dagi takroriy pass ishlasa, tabrik ikkinchi marta ketmaydi.
 *
 * ⚠️ HECH BIRI YETIB BORMASA egallash QAYTARILADI (Telegram ishlamay
 * qolgan): keyingi pass qayta urinadi. Bog'langan chat umuman yo'q
 * bo'lsa esa qator `sentCount = 0` bilan QOLADI — qayta urinishdan
 * foyda yo'q, "nega kelmadi" degan savolga esa javob turadi.
 *
 * @param {object} user - { id, firstName, lastName, role, birthDate }
 * @param {Date} today
 * @returns {Promise<"sent"|"noChat"|"already"|"failed">}
 */
async function greetUser(user, today) {
  const year = today.getUTCFullYear();

  const { count } = await prisma.birthdayGreeting.createMany({
    data: [{ userId: user.id, year }],
    skipDuplicates: true,
  });
  if (count !== 1) return "already";

  const chats = await loadRecipientChats(user);
  if (chats.length === 0) return "noChat";

  const text = buildTelegramGreeting({
    firstName: user.firstName,
    lastName: user.lastName,
    isStudent: user.role === "student",
    age: ageOn(user.birthDate, today),
  });

  let delivered = 0;
  for (const chatId of chats) {
    const result = await telegramService.sendMessage(chatId, text);
    if (result.success) delivered += 1;
    else logger.warn(`${LOG} ${user.id} → ${chatId}: ${result.error}`);
    await telegramService.sleep(config.messageRateLimitMs);
  }

  if (delivered === 0) {
    await prisma.birthdayGreeting.deleteMany({
      where: { userId: user.id, year, sentCount: 0 },
    });
    return "failed";
  }

  await prisma.birthdayGreeting.updateMany({
    where: { userId: user.id, year },
    data: { sentCount: delivered },
  });
  return "sent";
}

/**
 * Joriy filialdagi bugungi tug'ilgan kunlarni bot orqali tabriklaydi.
 *
 * `branchCron` / `forEachBranch` ichida chaqiriladi (filial konteksti kerak).
 *
 * ⚠️ FAQAT UY FILIALIDA: xodim bir nechta filialda AYNI `id` bilan turadi
 * (owner esa har filialda). Har filial o'zi tabriklasa, bitta odam
 * filiallar soniga teng tabrik olardi. Uy filiali —
 * `platform.user_directory.branch_id`, login ham o'sha yerga tushadi va
 * xodimning bot bog'lanishi (`TgUser`) ham o'sha yerda yotadi.
 *
 * ⚠️ SARALASH XOTIRADA, `isBirthdayOn` bilan: SQL da `EXTRACT(MONTH/DAY)`
 * yozilsa 29-fevral qoidasi ikkinchi joyda takrorlanardi va panel banneri
 * bilan bot bir-biridan ajralib qolishi mumkin edi. Ro'yxat — sanasi
 * kiritilgan joriy odamlar, kuniga bir marta: bu arzon.
 *
 * @param {object} branch - joriy filial
 * @param {{ today?: Date }} [options] - test uchun
 * @returns {Promise<{ sent: number, noChat: number, already: number, failed: number }>}
 */
async function runBirthdayGreetingPass(branch, { today = currentDayDate() } = {}) {
  const stats = { sent: 0, noChat: 0, already: 0, failed: 0 };

  // Bot sozlanmagan bo'lsa qator EGALLANMAYDI — aks holda token keyin
  // qo'yilganda ham bugungi tabriklar "yuborilgan" bo'lib qolardi.
  if (!config.telegramBotToken) {
    logger.warn(`${LOG} Telegram bot sozlanmagan — tabrik yuborilmadi`);
    return stats;
  }

  const candidates = await prisma.user.findMany({
    where: { birthDate: { not: null }, isArchived: false, isActive: true },
    select: { id: true, firstName: true, lastName: true, role: true, birthDate: true },
  });
  const todays = candidates.filter((u) => isBirthdayOn(u.birthDate, today));
  if (todays.length === 0) return stats;

  const homes = await platformPrisma.userDirectory.findMany({
    where: { id: { in: todays.map((u) => u.id) } },
    select: { id: true, branchId: true },
  });
  const homeOf = new Map(homes.map((h) => [h.id, h.branchId]));

  for (const user of todays) {
    if (homeOf.get(user.id) !== branch.id) continue;

    try {
      const outcome = await greetUser(user, today);
      stats[outcome] += 1;
    } catch (error) {
      // Bitta odamning xatosi qolganlarni to'xtatmaydi
      stats.failed += 1;
      logger.error(`${LOG} ${user.id} tabriklanmadi: ${error.message}`);
    }
  }

  logger.info(
    `${LOG} "${branch.name}": yuborildi ${stats.sent}, bot bog'lanmagan ${stats.noChat}, ` +
      `avval yuborilgan ${stats.already}, xato ${stats.failed}`,
  );
  return stats;
}

module.exports = {
  getMyBirthday,
  runBirthdayGreetingPass,
};
