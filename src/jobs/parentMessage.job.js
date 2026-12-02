/**
 * OTA-ONAGA ESLATMA — «Farzandingizga xabar yozing» (07:00 va 19:00).
 *
 * Faqat SHU OYNADA hali yozmagan ota-onaga (`parentMessage.service.js` →
 * `remindParents`), `channels: ["parent"]` bilan — bolaning telefoni
 * bu eslatmani olmaydi.
 *
 * ⚠️ OTA-ONA ILOVASIDA FIREBASE ULANMAGUNCHA push hech kimga yetmaydi —
 * bu xato emas, jim o'tadi (`push.service.js`: kanali `parent` bo'lgan
 * qurilma bo'lmasa hech narsa yuborilmaydi).
 *
 * ⚠️ `branchCron` MAJBURIY: xabarlar va o'quvchilar FILIAL schema'sida.
 */

const cron = require("node-cron");

const { branchCron } = require("../helpers/branchIterator");
const parentMessageService = require("../services/parentMessage.service");
const logger = require("../utils/logger");

function remind(slot) {
  return branchCron(`[ParentMessageReminder:${slot}]`, async (branch) => {
    try {
      const { reminded } = await parentMessageService.remindParents(slot);
      if (reminded) logger.info(`[ParentMessageReminder] ${branch.name}: ${slot} — ${reminded} ta`);
    } catch (error) {
      logger.error(`[ParentMessageReminder] ${branch.name}: xato`, error);
    }
  });
}

/** Cron joblarni belgilaydi (Asia/Tashkent). */
function startParentMessageReminderCron() {
  cron.schedule("0 7 * * *", remind("morning"), { scheduled: true, timezone: "Asia/Tashkent" });
  cron.schedule("0 19 * * *", remind("evening"), { scheduled: true, timezone: "Asia/Tashkent" });
  logger.info("Ota-onaga xabar eslatmasi cron job belgilandi: 07:00 va 19:00 (Asia/Tashkent)");
}

module.exports = { startParentMessageReminderCron };
