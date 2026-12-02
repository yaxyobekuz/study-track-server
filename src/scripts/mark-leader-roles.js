#!/usr/bin/env node
/**
 * RAHBAR ROLLARINI TOPADI VA `isLeader` NI YOQADI.
 *
 *     npm run roles:mark-leaders              # faqat ro'yxat (dry-run)
 *     npm run roles:mark-leaders -- --apply   # belgini yoqadi
 *
 * Nomida direktor, rahbar, boshliq, mudir, zavuch yoki metodist bo'lgan
 * rollar. ⚠️ «Sinf rahbari» MUSTASNO — u sinf darajasidagi rol
 * (`isClassLeader`), «Rahbarlar» guruhiga kirmaydi.
 *
 * ⚠️ TAXMIN QILMAYDI, TAKLIF QILADI: rollar dinamik va nomi har o'rnatishda
 * boshqacha. Shuning uchun avval ro'yxat ko'riladi, keyin `--apply`.
 * Qolganini admin paneldagi rol oynasidagi «Rahbar roli» belgisi bilan
 * qo'lda to'g'rilash mumkin.
 */

require("dotenv").config();

const platformPrisma = require("../config/platformPrisma");

const APPLY = process.argv.includes("--apply");
const WORDS = ["direktor", "rahbar", "boshliq", "mudir", "zavuch", "metodist"];

const normalize = (text) => String(text || "").toLowerCase().replace(/[ʻʼ'`’]/g, "");

function isLeaderName(role) {
  const name = `${normalize(role.name)} ${normalize(role.value)}`;
  if (role.isClassLeader || /sinf\s*_?rahbar/.test(name)) return false;
  return WORDS.some((w) => name.includes(w));
}

async function main() {
  const roles = await platformPrisma.role.findMany({
    select: { id: true, name: true, value: true, isLeader: true, isClassLeader: true },
    orderBy: { name: "asc" },
  });
  const found = roles.filter(isLeaderName);

  console.log(`\n👔 RAHBAR ROLLARI — ${APPLY ? "YOZISH (--apply)" : "DRY-RUN"}\n`);
  for (const role of found) {
    console.log(`  ${role.isLeader ? "✓" : "+"} ${role.name} (${role.value})`);
  }
  if (found.length === 0) console.log("  Mos rol topilmadi — belgini admin panelda qo'ying");

  if (!APPLY) return;
  const ids = found.filter((r) => !r.isLeader).map((r) => r.id);
  if (ids.length) {
    await platformPrisma.role.updateMany({ where: { id: { in: ids } }, data: { isLeader: true } });
  }
  console.log(`\n  ${ids.length} ta rolga belgi qo'yildi. Endi: npm run chat:bootstrap-leaders-group`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => platformPrisma.$disconnect());
