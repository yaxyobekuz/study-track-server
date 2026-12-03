const cron = require("node-cron");
const { branchCron } = require("../helpers/branchIterator");
const attemptService = require("../services/diagnosticAttempt.service");
const aiService = require("../services/diagnosticAi.service");
const testService = require("../services/diagnosticTest.service");
const bookService = require("../services/subjectBook.service");
const logger = require("../utils/logger");

/**
 * DIAGNOSTIKA CRON — uchta mustaqil vazifa.
 *
 * ⚠️ HAMMASI HAM "OXIRIGACHA YETKAZISH" KAFOLATI, asosiy yo'l emas.
 * Oddiy holatda:
 *   - urinish o'quvchi topshirganda yakunlanadi;
 *   - muddati o'tgani so'rov paytida (`getActiveAttempt`, `saveAnswer`)
 *     darhol yopiladi;
 *   - AI tahlili topshirilgandan keyin fonda ishlanadi.
 * Lekin o'quvchi brauzerni yopib ketsa yoki server qayta ishga tushsa,
 * hech kim bu ishlarni tugatib bermasdi. Aynan shu bo'shliq yopiladi.
 */

/**
 * Muddati o'tgan va tashlab ketilgan urinishlarni yopadi.
 *
 * ⚠️ AVTOMAT YOPISH SHART: ochiq qolgan urinish o'quvchining URINISHLAR
 * LIMITINI band qilib turadi va u boshqa hech qachon shu testni topshira
 * olmasdi ("Urinishlar tugadi" degan xato bilan qolib ketardi).
 */
function startDiagnosticExpiryCron() {
  cron.schedule(
    "*/2 * * * *",
    branchCron("[DiagnostikaUrinish]", async (branch) => {
      try {
        const result = await attemptService.expireStaleAttempts();
        if (result.closed > 0) {
          logger.info(
            `[DiagnostikaUrinish] ${branch.name}: ${result.closed} ta urinish yopildi ` +
              `(muddati o'tgan: ${result.expired}, tashlab ketilgan: ${result.abandoned})`,
          );
        }
      } catch (error) {
        logger.error(
          `[DiagnostikaUrinish] ${branch.name} xatosi: ${error.message}`,
        );
      }
    }),
    { scheduled: true, timezone: "Asia/Tashkent" },
  );

  logger.info(
    "Diagnostika urinish cron ishga tushdi: har 2 daqiqada (Asia/Tashkent)",
  );
}

/**
 * Navbatda qolgan AI tahlillarini ishlaydi.
 *
 * ⚠️ FON ISHLOVI JARAYON QAYTA ISHGA TUSHGANDA UZILADI va qator
 * `queued`/`processing` holatida osilib qolardi — o'quvchi natija
 * sahifasida "tahlil tayyorlanmoqda" yozuvi bilan abadiy qolardi.
 * `processPending` 10 daqiqadan ortiq `processing` da turgan qatorni ham
 * qaytarib oladi.
 *
 * ⚠️ Har 5 daqiqada: model chaqiruvi pullik va bu yo'l ZAXIRA — odatda
 * tahlil allaqachon tayyor bo'ladi va bu yerda hech narsa topilmaydi.
 */
function startDiagnosticInsightCron() {
  cron.schedule(
    "*/5 * * * *",
    branchCron("[DiagnostikaAI]", async (branch) => {
      try {
        const result = await aiService.processPending({ limit: 20 });
        if (result.processed > 0) {
          logger.info(
            `[DiagnostikaAI] ${branch.name}: ${result.processed}/${result.found} tahlil yakunlandi`,
          );
        }
      } catch (error) {
        logger.error(`[DiagnostikaAI] ${branch.name} xatosi: ${error.message}`);
      }
    }),
    { scheduled: true, timezone: "Asia/Tashkent" },
  );

  logger.info(
    "Diagnostika AI cron ishga tushdi: har 5 daqiqada (Asia/Tashkent)",
  );
}

/**
 * Rejalashtirilgan testni sanasi kelganda OCHADI, muddati tugaganini yopadi.
 *
 * ⚠️ Har 5 daqiqada: test sanasi daqiqa aniqligida belgilanadi, soatiga
 * bir marta tekshirish esa o'quvchini yarim soat kutishga majbur qilardi.
 * Ish arzon — bu ikkita `updateMany`, odatda hech qanday qator topmaydi.
 */
function startDiagnosticScheduleCron() {
  cron.schedule(
    "*/5 * * * *",
    branchCron("[DiagnostikaJadval]", async (branch) => {
      try {
        const result = await testService.syncTestStatuses();
        if (result.opened > 0 || result.closed > 0) {
          logger.info(
            `[DiagnostikaJadval] ${branch.name}: ${result.opened} ta test ochildi, ` +
              `${result.closed} tasi yopildi`,
          );
        }
      } catch (error) {
        logger.error(
          `[DiagnostikaJadval] ${branch.name} xatosi: ${error.message}`,
        );
      }
    }),
    { scheduled: true, timezone: "Asia/Tashkent" },
  );

  logger.info(
    "Diagnostika jadval cron ishga tushdi: har 5 daqiqada (Asia/Tashkent)",
  );
}

/**
 * KITOB O'QISHDA OSILIB QOLGAN QATORLARNI TIKLAYDI.
 *
 * ⚠️ NIMA UCHUN KERAK: kitob matni FONDA, alohida ish oqimida o'qiladi
 * (`subjectBook.service.js`). Server o'qish o'rtasida qayta ishga tushsa
 * (deploy, qulash) qator `processing` holatida ABADIY qolib ketardi: panel
 * "o'qilmoqda" deb turar, AI esa kitobni hech qachon ko'rmasdi va admin
 * nega savollar kitobdan yozilmayotganini bilmasdi.
 *
 * ⚠️ URINISH CHEKLI (`MAX_AUTO_ATTEMPTS`): o'qilmaydigan fayl har qayta
 * ishga tushishda prosessorni bekorga yeb turardi. Chegaradan keyin qator
 * `failed` bo'ladi va panelda "Qayta o'qish" tugmasi ko'rinadi.
 *
 * ⚠️ Har 10 daqiqada: bu ZAXIRA yo'l — odatda o'qish yuklashdan keyin
 * darhol tugaydi va bu yerda hech narsa topilmaydi (`startDiagnosticInsightCron`
 * bilan AYNI mulohaza).
 */
function startSubjectBookRecoveryCron() {
  cron.schedule(
    "*/10 * * * *",
    branchCron("[KitobManba]", async (branch) => {
      try {
        const result = await bookService.recoverStuck({ limit: 5 });
        if (result.requeued > 0 || result.failed > 0) {
          logger.info(
            `[KitobManba] ${branch.name}: ${result.found} ta osilgan qator — ` +
              `${result.requeued} tasi qayta o'qishga, ${result.failed} tasi "o'qilmadi"`,
          );
        }
      } catch (error) {
        logger.error(`[KitobManba] ${branch.name} xatosi: ${error.message}`);
      }
    }),
    { scheduled: true, timezone: "Asia/Tashkent" },
  );

  logger.info(
    "Kitob manbalarini tiklash cron ishga tushdi: har 10 daqiqada (Asia/Tashkent)",
  );
}

module.exports = {
  startDiagnosticExpiryCron,
  startDiagnosticScheduleCron,
  startDiagnosticInsightCron,
  startSubjectBookRecoveryCron,
};
