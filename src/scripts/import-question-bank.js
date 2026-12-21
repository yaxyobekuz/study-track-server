/**
 * TAYYOR SAVOLLAR BANKINI (JSON) DIAGNOSTIKA BANKIGA YUKLASH.
 *
 *     npm run import:question-bank -- --dir ~/Desktop/MBSI/question-bank
 *         [--status review|approved]   # sukut: review (moderatsiya navbati)
 *         [--branch <kod>]             # faqat bitta filial (sukut: hammasi)
 *         [--subject ona-tili]         # faqat bitta fan papkasi
 *         [--dry-run]                  # yozmasdan hisobot
 *
 * Kirish: `<dir>/questions/<fan>/<order>.json` — bitta mavzuning savollari
 * (format: `<dir>/README.md`). Savol mavzuga `Topic.order` orqali bog'lanadi,
 * ya'ni fan mavzular rejasi AVVAL yuklangan bo'lishi kerak (admin panel →
 * Diagnostika → Mavzular). Reja yuklanmagan fan to'liq o'tkazib yuboriladi
 * va sababi hisobotda aytiladi — savol mavzusiz bankka tushmaydi.
 *
 * ⚠️ SUKUT HOLATI `review`, `approved` EMAS. Bank qoidasi: import qilingan
 * savol testga tushishidan oldin moderatsiyadan o'tadi
 * (`diagnostics.moderate`). `--status approved` faqat savollar tashqarida
 * tekshirilgan bo'lsa ishlatiladi.
 *
 * ⚠️ QAYTA ISHGA TUSHIRISH XAVFSIZ: savol matni + variantlari bo'yicha
 * (normallashtirilgan) bankda bori yozilmaydi.
 *
 * ⚠️ HAR FILIALNING O'Z BANKI bor (`schema` bo'yicha) — skript har filialga
 * alohida yozadi (`forEachBranch`).
 */

require("dotenv").config();

const fs = require("fs");
const path = require("path");
const os = require("os");

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const value = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};

const DRY_RUN = flag("dry-run");
const STATUS = value("status", "review");
const ONLY_BRANCH = value("branch");
const ONLY_SUBJECT = value("subject");
const DIR = (value("dir") || "").replace(/^~(?=$|\/)/, os.homedir());

const LEVELS = new Set(["medium", "hard"]);
/** Qiyin savolga ko'proq vaqt — adaptiv tanlov va "shoshildi" tashxisi shunga tayanadi. */
const ESTIMATED_TIME = { medium: 60, hard: 90 };

const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[‘’ʻʼ`´']/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/** Bir xil savolni aniqlash kaliti: matn + variantlar (tartibsiz). */
const questionKey = (text, options) =>
  `${norm(text)}||${options.map(norm).sort().join("|")}`;

function readBank(dir) {
  const root = path.join(dir, "questions");
  if (!fs.existsSync(root)) throw new Error(`Papka topilmadi: ${root}`);
  const subjects = [];
  for (const slug of fs.readdirSync(root)) {
    if (ONLY_SUBJECT && slug !== ONLY_SUBJECT) continue;
    const folder = path.join(root, slug);
    if (!fs.statSync(folder).isDirectory()) continue;
    const files = fs.readdirSync(folder).filter((f) => f.endsWith(".json"));
    const topics = files.map((file) => JSON.parse(fs.readFileSync(path.join(folder, file), "utf8")));
    if (!topics.length) continue;
    subjects.push({ slug, subjectName: topics[0].subject, topics });
  }
  return subjects;
}

/** Faylni yozishdan OLDIN tekshirish — bitta buzuq savol bazaga tushmasin. */
function checkQuestion(q) {
  if (!LEVELS.has(q.difficulty)) return `daraja "${q.difficulty}" (faqat medium/hard)`;
  if (!String(q.text || "").trim()) return "savol matni bo'sh";
  if (!Array.isArray(q.options) || q.options.length !== 4) return "4 ta variant emas";
  if (new Set(q.options.map(norm)).size !== 4) return "takroriy variant";
  if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) return "javob indeksi noto'g'ri";
  return null;
}

/**
 * Bitta filialga yozish. CLI ham, server startidagi avtomatik yuklash ham
 * shu funksiyadan o'tadi (`services/questionBankSeed.service.js`).
 *
 * @param {object} options
 * @param {"review"|"approved"|"draft"} [options.status]
 * @param {boolean} [options.dryRun]
 * @param {boolean} [options.onlyEmptyTopics] - mavzuda import qilingan savol
 *   bo'lsa, o'sha mavzu o'tkazib yuboriladi. Avtomat yuklash shu bilan
 *   ishlaydi: admin o'chirgan/tahrirlagan savol keyingi startda QAYTA
 *   TUSHMAYDI, bankka keyin qo'shilgan mavzular esa yoziladi.
 */
async function importBranch({ prisma, branch, bank, log, status = STATUS, dryRun = DRY_RUN, onlyEmptyTopics = false }) {
  const owner = await prisma.user.findFirst({ where: { role: "owner" }, select: { id: true } });
  if (!owner) throw new Error("Owner topilmadi");

  const allSubjects = await prisma.subject.findMany({ select: { id: true, name: true } });
  const subjectByName = new Map(allSubjects.map((s) => [norm(s.name), s]));

  const last = await prisma.diagnosticQuestion.findFirst({
    where: { code: { startsWith: "D-" } },
    orderBy: { code: "desc" },
    select: { code: true },
  });
  let counter = last ? parseInt(/^D-(\d+)$/.exec(last.code)?.[1] || "0", 10) : 0;

  for (const entry of bank) {
    const subject = subjectByName.get(norm(entry.subjectName));
    if (!subject) {
      log(`✖ ${entry.subjectName}: fan tizimda topilmadi — o'tkazib yuborildi`);
      continue;
    }

    const topics = await prisma.topic.findMany({
      where: { subjectId: subject.id, language: "uz" },
      select: { id: true, order: true, name: true },
    });
    if (!topics.length) {
      log(`✖ ${subject.name}: mavzular rejasi yuklanmagan — avval Mavzular bo'limidan Excel'ni yuklang`);
      continue;
    }
    const topicByOrder = new Map(topics.map((t) => [t.order, t]));

    const existing = await prisma.diagnosticQuestion.findMany({
      where: { subjectId: subject.id },
      select: { text: true, options: { select: { text: true } } },
    });
    const seen = new Set(existing.map((q) => questionKey(q.text, q.options.map((o) => o.text))));

    // Avtomat rejim: import qilingan savoli BOR mavzular (bir marta so'raladi).
    const seededTopicIds = onlyEmptyTopics
      ? new Set(
          (
            await prisma.diagnosticQuestion.groupBy({
              by: ["topicId"],
              where: { subjectId: subject.id, source: "import", topicId: { not: null } },
            })
          ).map((row) => row.topicId),
        )
      : null;

    const stats = { created: 0, duplicates: 0, invalid: 0, missingTopic: 0, nameMismatch: 0, skippedTopics: 0 };
    for (const file of entry.topics) {
      const topic = topicByOrder.get(file.topicOrder);
      if (!topic) {
        stats.missingTopic += file.questions.length;
        log(`  • ${subject.name}: ${file.topicOrder}-mavzu tizimda yo'q — ${file.questions.length} ta savol o'tkazildi`);
        continue;
      }
      // ⚠️ RAQAM + NOM: reja qayta yuklanib raqamlar surilgan bo'lsa,
      // savol boshqa mavzuga bog'lanib ketmasligi uchun nom ham solishtiriladi.
      if (file.topicName && norm(file.topicName) !== norm(topic.name)) {
        stats.nameMismatch += file.questions.length;
        log(`  • ${subject.name} ${file.topicOrder}-mavzu nomi mos emas ("${topic.name}") — o'tkazildi`);
        continue;
      }
      if (seededTopicIds?.has(topic.id)) {
        stats.skippedTopics += 1;
        continue;
      }

      for (const q of file.questions) {
        const problem = checkQuestion(q);
        if (problem) {
          stats.invalid += 1;
          log(`  • ${subject.name} ${file.topicOrder}: ${problem}`);
          continue;
        }
        const key = questionKey(q.text, q.options);
        if (seen.has(key)) {
          stats.duplicates += 1;
          continue;
        }
        seen.add(key);
        if (dryRun) {
          stats.created += 1;
          continue;
        }

        for (let attempt = 0; attempt < 3; attempt += 1) {
          counter += 1;
          try {
            await prisma.diagnosticQuestion.create({
              data: {
                code: `D-${String(counter).padStart(6, "0")}`,
                subjectId: subject.id,
                topicId: topic.id,
                text: q.text.trim(),
                type: "single",
                difficulty: q.difficulty,
                estimatedTime: ESTIMATED_TIME[q.difficulty],
                points: q.difficulty === "hard" ? 2 : 1,
                language: "uz",
                explanation: q.explanation?.trim() || null,
                acceptedAnswers: [],
                status,
                source: "import",
                authorId: owner.id,
                options: {
                  create: q.options.map((text, index) => ({
                    text: String(text).trim(),
                    isCorrect: index === q.answer,
                    position: index,
                  })),
                },
              },
            });
            stats.created += 1;
            break;
          } catch (error) {
            if (error?.code !== "P2002" || attempt === 2) throw error;
          }
        }
      }
    }
    log(
      `✔ ${subject.name}: ${stats.created} ta ${dryRun ? "yoziladi" : "yozildi"}` +
        `, takror ${stats.duplicates}, xato ${stats.invalid}` +
        `, mavzusi yo'q ${stats.missingTopic}, nomi mos emas ${stats.nameMismatch}` +
        (stats.skippedTopics ? `, oldin yuklangan mavzu ${stats.skippedTopics}` : "") +
        ` (holat: ${status})`,
    );
  }
  void branch;
  return true;
}

async function main() {
  if (!DIR) throw new Error("--dir ko'rsatilmagan");
  if (!["review", "approved", "draft"].includes(STATUS)) throw new Error("--status: review | approved | draft");
  const bank = readBank(DIR);
  if (!bank.length) throw new Error("Yuklanadigan savol topilmadi");

  const prisma = require("../config/prisma");
  const { forEachBranch } = require("../helpers/branchIterator");
  const log = (line) => console.log(`  ${line}`);

  const results = await forEachBranch(
    async (branch) => {
      if (ONLY_BRANCH && branch.code !== ONLY_BRANCH) return;
      console.log(`\n── ${branch.name} (${branch.code})${DRY_RUN ? " — dry-run" : ""} ──`);
      await importBranch({ prisma, branch, bank, log });
    },
    { label: "[QuestionBank]" },
  );
  if (results.some((r) => r.error)) process.exitCode = 1;
}

if (require.main === module) {
  main()
    .then(() => process.exit(process.exitCode || 0))
    .catch((error) => {
      console.error("✖", error.message);
      process.exit(1);
    });
}

module.exports = { questionKey, checkQuestion, readBank, importBranch };
