/**
 * TAYYOR SAVOLLAR BANKINI SERVER STARTIDA AVTOMATIK YUKLASH.
 *
 * Manba: `data/question-bank/` (repo ichida) —
 *   questions/<fan>/<mavzu tartibi>.json  — har mavzuga 10 ta savol
 *   topics/<fan>.xlsx                     — o'sha fanning mavzular rejasi
 *
 * Har filialda:
 *   1. Fanning o'zbekcha mavzular rejasi BO'SH bo'lsa — `topics/<fan>.xlsx`
 *      yuklanadi. Reja allaqachon bor bo'lsa TEGILMAYDI: `uploadTopics`
 *      rejani to'liq almashtiradi va filial o'z rejasini yo'qotardi.
 *   2. Savollar `import-question-bank.js` orqali yoziladi, holati
 *      `approved` (bank tashqarida ikki bosqichda tekshirilgan).
 *
 * ⚠️ QAYTA STARTDA TAKRORLANMAYDI: import qilingan savoli bor mavzu
 * o'tkazib yuboriladi (`onlyEmptyTopics`). Shuning uchun admin o'chirgan
 * savol qaytib chiqmaydi, bankka keyin qo'shilgan mavzular esa keyingi
 * deploy'da o'zi yoziladi.
 *
 * ⚠️ MAVZU NOMI MOS KELMASA SAVOL YOZILMAYDI: filialda boshqa reja
 * yuklangan bo'lsa, `import-question-bank.js` raqam + nom tekshiruvi
 * savolni boshqa mavzuga bog'lab yubormaydi — faqat logga yozadi.
 *
 * O'chirish: `QUESTION_BANK_AUTOSEED=false`.
 */

const fs = require("fs");
const path = require("path");

const prisma = require("../config/prisma");
const logger = require("../utils/logger");
const { forEachBranch } = require("../helpers/branchIterator");

const BANK_DIR = path.join(__dirname, "..", "..", "data", "question-bank");

const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[‘’ʻʼ`´']/g, "'")
    .replace(/\s+/g, " ")
    .trim();

async function _ensureTopics(entry, ownerId, log) {
  const file = path.join(BANK_DIR, "topics", `${entry.slug}.xlsx`);
  if (!fs.existsSync(file)) return;

  const subjects = await prisma.subject.findMany({ select: { id: true, name: true } });
  const subject = subjects.find((s) => norm(s.name) === norm(entry.subjectName));
  if (!subject) return; // import skripti buni o'zi aytadi

  const existing = await prisma.topic.count({ where: { subjectId: subject.id, language: "uz" } });
  if (existing > 0) return;

  const topicService = require("./topic.service");
  const report = await topicService.uploadTopics(
    subject.id,
    { originalname: `${entry.slug}.xlsx`, buffer: fs.readFileSync(file) },
    ownerId,
    { language: "uz" },
  );
  log(`• ${subject.name}: mavzular rejasi yuklandi (${report?.totalTopics ?? "?"} ta)`);
}

async function runQuestionBankSeed() {
  if (String(process.env.QUESTION_BANK_AUTOSEED || "true").toLowerCase() === "false") return;
  if (!fs.existsSync(path.join(BANK_DIR, "questions"))) return;

  const { readBank, importBranch } = require("../scripts/import-question-bank");
  const bank = readBank(BANK_DIR);
  if (!bank.length) return;

  await forEachBranch(
    async (branch) => {
      const lines = [];
      const log = (line) => lines.push(line);

      const owner = await prisma.user.findFirst({ where: { role: "owner" }, select: { id: true } });
      if (!owner) return;

      for (const entry of bank) {
        try {
          await _ensureTopics(entry, owner.id, log);
        } catch (error) {
          log(`✖ ${entry.subjectName}: mavzular rejasi yuklanmadi — ${error.message}`);
        }
      }

      await importBranch({ prisma, branch, bank, log, status: "approved", onlyEmptyTopics: true });
      for (const line of lines) logger.info(`[QuestionBank] ${branch.code}: ${line.trim()}`);
    },
    { label: "[QuestionBank]" },
  );
}

module.exports = { runQuestionBankSeed };
