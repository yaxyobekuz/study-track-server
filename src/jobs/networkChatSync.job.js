/**
 * «BARCHA XODIMLAR» VA «RAHBARLAR» — KECHKI SINXRON (03:45, Asia/Tashkent).
 *
 * ⚠️ NIMA UCHUN KERAK, hodisadan keyingi sinxron bo'lsa ham: hodisa
 * o'tkazib yuborilishi mumkin (server qayta ishga tushdi, yangi yo'l
 * `networkChat.requestSync` ni chaqirishni unutdi). Bunday xato hech qanday
 * xato bermaydi — odam jimgina guruhsiz qoladi. To'liq solishtirish o'zini
 * O'ZI tuzatadi.
 *
 * ⚠️ `branchCron` KERAK EMAS: guruhlar platformada, filial ma'lumoti
 * (`extraRoles`, `permissions`) esa `mapBranches` bilan servis ichida
 * o'qiladi.
 *
 * ⚠️ 03:45 — sinf guruhlari (03:30) va qurilma supurgisi (03:40) dan
 * KEYIN: kechasi og'ir joblar bir-birining ulanishlarini yeb qo'ymasin.
 */

const cron = require("node-cron");

const networkChatService = require("../services/networkChat.service");
const logger = require("../utils/logger");

async function runNetworkChatSync() {
  try {
    const result = await networkChatService.syncAll();
    logger.info(
      `[NetworkChatSync] xodimlar +${result.staff.added}/-${result.staff.removed}, ` +
        `rahbarlar +${result.leaders.added}/-${result.leaders.removed}` +
        (result.complete ? "" : " (filial o'qilmadi — chiqarish to'xtatildi)"),
    );
  } catch (error) {
    logger.error("[NetworkChatSync] cron xatosi", error);
  }
}

/** Cron jobni belgilaydi. Har kuni 03:45 (Asia/Tashkent). */
function startNetworkChatSyncCron() {
  cron.schedule("45 3 * * *", runNetworkChatSync, { scheduled: true, timezone: "Asia/Tashkent" });
  logger.info("Umumiy guruhlar sinxroni cron job belgilandi: Har kuni 03:45 (Asia/Tashkent)");
}

module.exports = { startNetworkChatSyncCron, runNetworkChatSync };
