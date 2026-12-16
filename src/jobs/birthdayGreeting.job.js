const cron = require("node-cron");
const { branchCron, forEachBranch } = require("../helpers/branchIterator");
const { getNowInUzbekistan } = require("../helpers/date.helpers");
const { runBirthdayGreetingPass } = require("../services/birthday.service");
const logger = require("../utils/logger");

const LABEL = "[BirthdayCron]";

/**
 * TUG'ILGAN KUN TABRIGI — bot orqali, ertalab.
 *
 * Ikki marta (08:00 va 14:00): ikkinchisi — ZAXIRA. Tabrik yiliga bir
 * marta ketadi va buni `BirthdayGreeting` qatori kafolatlaydi
 * (`birthday.service.js` → `greetUser`), ya'ni ikkinchi pass faqat
 * birinchisida Telegram ishlamay qolganlarni qayta urinadi.
 *
 * Panel banneri bu jobga BOG'LIQ EMAS: u `GET /birthdays/my` dan jonli
 * hisoblanadi, ya'ni job ishlamay qolsa ham bosh sahifada tabrik turadi.
 */

/**
 * Server qayta ishga tushganda tiklash shu soatlar orasida ishlaydi.
 * 08:00 dan oldin — cron o'zi yuboradi; 21:00 dan keyin — tabrik
 * yarim tunga yaqin kelib, odamni bezovta qilardi.
 */
const RECOVERY_FROM_HOUR = 8;
const RECOVERY_UNTIL_HOUR = 21;

const runForBranch = async (branch) => {
  try {
    await runBirthdayGreetingPass(branch);
  } catch (error) {
    logger.error(`${LABEL} "${branch.name}" xatosi: ${error.message}`);
  }
};

/**
 * Cron jobni belgilaydi va kerak bo'lsa bugungi passni tiklaydi.
 */
function startBirthdayGreetingCron() {
  cron.schedule("0 8,14 * * *", branchCron(LABEL, runForBranch), {
    scheduled: true,
    timezone: "Asia/Tashkent",
  });

  logger.info(`${LABEL} belgilandi: har kuni 08:00 va 14:00 (Asia/Tashkent)`);

  // ⚠️ STARTUP TIKLASH: server 08:00 da o'chiq bo'lsa (deploy, qayta
  // ishga tushish) bugungi tabrik umuman ketmasdi. Takror xavfi yo'q —
  // allaqachon tabriklangan odam qatori band.
  const hour = getNowInUzbekistan().getHours();
  if (hour >= RECOVERY_FROM_HOUR && hour < RECOVERY_UNTIL_HOUR) {
    forEachBranch(runForBranch, { label: `${LABEL} recovery` }).catch((error) =>
      logger.error(`${LABEL} recovery xatosi: ${error.message}`),
    );
  }
}

module.exports = { startBirthdayGreetingCron };
