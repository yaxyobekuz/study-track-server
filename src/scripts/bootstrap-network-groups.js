#!/usr/bin/env node
/**
 * «MBSI SCHOOL XODIMLARI» VA «RAHBARLAR» GURUHLARINI YARATADI/TO'G'RILAYDI.
 *
 *     npm run chat:bootstrap-staff-group      # ikkala guruh
 *     npm run chat:bootstrap-leaders-group    # ayni skript (hujjatdagi nom)
 *
 * ⚠️ AVVAL `npm run roles:mark-leaders -- --apply`: rahbar rollari
 * belgilanmagan bo'lsa «Rahbarlar» da faqat ta'sischi qoladi.
 *
 * ⚠️ IDEMPOTENT: sinxron farqni hisoblaydi, ikki marta ishga tushirish hech
 * narsani o'zgartirmaydi. Keyin bu ish o'z-o'zidan bo'ladi — hodisadan
 * keyin (`networkChat.requestSync`) va kechki pass (03:45).
 *
 * ⚠️ GURUH NOMI HAM SHU PASSDA TO'G'RILANADI: nom o'zgarganda («Barcha
 * xodimlar» → «MBSI School xodimlari») migratsiya emas, shu skript (yoki
 * kechki pass) ishga tushiriladi.
 */

require("dotenv").config();

const platformPrisma = require("../config/platformPrisma");
const { disconnectAll } = require("../config/branchRegistry");
const networkChatService = require("../services/networkChat.service");

async function main() {
  const result = await networkChatService.syncAll();
  console.log("\n💬 UMUMIY GURUHLAR");
  console.log(
    `  ${networkChatService.GROUPS.staff.title}: +${result.staff.added} / -${result.staff.removed} / rol ${result.staff.roleChanged}`,
  );
  console.log(
    `  ${networkChatService.GROUPS.leaders.title}: +${result.leaders.added} / -${result.leaders.removed} / rol ${result.leaders.roleChanged}`,
  );
  if (!result.complete) console.log("  ⚠️ Birorta filial o'qilmadi — hech kim chiqarilmadi");
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await platformPrisma.$disconnect();
    await disconnectAll?.();
  });
