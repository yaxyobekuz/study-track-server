#!/usr/bin/env node
/**
 * TA'LIM VIDEOLARI LENTASI BOSHQARUVCHISINI TAYINLAYDI.
 *
 *     npm run feed:set-owner -- --username mashxuraxon
 *     npm run feed:set-owner -- --username mashxuraxon --remove
 *
 * ⚠️ FAQAT SHU SKRIPT: boshqaruvchini API yoki ilova orqali tayinlab
 * bo'lmaydi va ta'sischi ham bu huquqni bera olmaydi (biznes qarori,
 * 2026-11-27). Skript id emas, USERNAME qabul qiladi.
 */

require("dotenv").config();

const platformPrisma = require("../config/platformPrisma");

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : null;
}

async function main() {
  const username = String(arg("username") || "").trim();
  if (!username) throw new Error("--username majburiy");
  const remove = process.argv.includes("--remove");

  const user = await platformPrisma.userDirectory.findUnique({
    where: { username },
    select: { id: true, firstName: true, lastName: true, role: true },
  });
  if (!user) throw new Error(`"${username}" topilmadi`);
  if (user.role === "student") throw new Error("O'quvchi boshqaruvchi bo'la olmaydi");

  if (remove) {
    await platformPrisma.feedEditor.updateMany({ where: { userId: user.id }, data: { isOwner: false } });
    console.log(`✓ ${user.firstName} ${user.lastName} — boshqaruvchilikdan olindi`);
  } else {
    await platformPrisma.feedEditor.upsert({
      where: { userId: user.id },
      create: { userId: user.id, isOwner: true, canPost: true, canDelete: true },
      update: { isOwner: true, canPost: true, canDelete: true },
    });
    console.log(`✓ ${user.firstName} ${user.lastName} (${username}) — lenta boshqaruvchisi`);
  }

  const owners = await platformPrisma.feedEditor.findMany({ where: { isOwner: true } });
  console.log(`  Hozirgi boshqaruvchilar soni: ${owners.length}`);
}

main()
  .catch((error) => {
    console.error(`✗ ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => platformPrisma.$disconnect());
