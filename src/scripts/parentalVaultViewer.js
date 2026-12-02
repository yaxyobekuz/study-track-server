#!/usr/bin/env node
/**
 * OTA-ONA PIN'LARINI KO'RUVCHINI BELGILAYDI.
 *
 *     npm run parental-vault:set-viewer -- mashxuraxon
 *     npm run parental-vault:remove-viewer -- mashxuraxon
 *
 * ⚠️ FAQAT SHU SKRIPT: API orqali o'zgartirib bo'lmaydi. Kalit — USERNAME:
 * username o'zgarsa ko'rish huquqi yo'qoladi va skript qayta ishga
 * tushiriladi.
 */

require("dotenv").config();

const platformPrisma = require("../config/platformPrisma");

async function main() {
  const [command, rawUsername] = process.argv.slice(2);
  const username = String(rawUsername || "").trim();
  if (!["set", "remove"].includes(command) || !username) {
    throw new Error("Foydalanish: parentalVaultViewer.js set|remove <username>");
  }

  if (command === "remove") {
    await platformPrisma.parentalVaultViewer.deleteMany({ where: { username } });
    console.log(`✓ ${username} — ko'ruvchilikdan olindi`);
    return;
  }

  const user = await platformPrisma.userDirectory.findUnique({
    where: { username },
    select: { id: true, role: true },
  });
  if (!user) throw new Error(`"${username}" topilmadi`);
  if (user.role === "student") throw new Error("O'quvchi ko'ruvchi bo'la olmaydi");

  await platformPrisma.parentalVaultViewer.upsert({
    where: { username },
    create: { username },
    update: { failedCount: 0, lockedUntil: null },
  });
  console.log(`✓ ${username} — ota-ona PIN'larini ko'ruvchi`);
}

main()
  .catch((error) => {
    console.error(`✗ ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => platformPrisma.$disconnect());
