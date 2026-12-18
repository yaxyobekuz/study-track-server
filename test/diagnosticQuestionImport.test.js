/**
 * DIAGNOSTIKA IMPORTI — hujjat va "erkin" jadval bir xil yo'ldan o'tadi.
 *
 * Qo'riqlanadigan narsalar:
 *   · TXT/PDF hujjat jadval qatorlariga aylanib, AYNI tekshiruvdan o'tadi
 *     va hisobotda raqam "savol" bo'lib chiqadi;
 *   · "Daraja (taxminiy)" kabi izohli sarlavha jimgina tashlanmaydi;
 *   · savol boshidagi raqam va variantga yopishgan bo'lim sarlavhasi
 *     bazaga tushmaydi.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const XLSX = require("xlsx");

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

const created = [];
fakeModule("../src/config/prisma", {
  subject: { findUnique: async () => ({ id: "s1" }) },
  topic: { findMany: async () => [] },
  diagnosticQuestion: {
    findMany: async () => [],
    findFirst: async () => null,
    create: async ({ data }) => {
      created.push(data);
      return data;
    },
  },
});
fakeModule("../src/services/file.service", { uploadFile: async () => null });
fakeModule("../src/services/fileStorage.service", { deleteObject: async () => null });

const { importQuestions } = require("../src/services/diagnosticQuestion.service");

const run = (file) => {
  created.length = 0;
  return importQuestions(file, { subjectId: "s1", authorId: "u1" });
};

test("TXT hujjat: kalitli savol saqlanadi, javobsizi raqami bilan rad etiladi", async () => {
  const text = [
    "1. Poytaxt qaysi shahar?",
    "A) Samarqand",
    "B) Toshkent",
    "2. Javobsiz savol",
    "A) bir",
    "B) ikki",
    "Javoblar",
    "1-B",
    "3-A",
  ].join("\n");

  const result = await run({ originalname: "test.txt", buffer: Buffer.from(text) });

  assert.equal(result.lineUnit, "savol");
  assert.equal(result.created, 1);
  assert.equal(created[0].text, "Poytaxt qaysi shahar?");
  assert.equal(created[0].source, "import");
  assert.equal(created[0].status, "draft");
  assert.deepEqual(
    created[0].options.create.map((o) => o.isCorrect),
    [false, true],
  );
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].line, 2);
  assert.match(result.errors[0].message, /To'g'ri javob/);
});

test("jadval: izohli 'Daraja' ustuni, raqam va yopishgan sarlavha tozalanadi", async () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Savol", "A", "B", "C", "D", "Javob", "Daraja (taxminiy)"],
    [
      "4. Qaysi qatorda bosh harflar imlosiga rioya qilingan?",
      "o‘zbekiston Respublikasi",
      "O‘zbekiston Respublikasi",
      "O‘zbekiston respublikasi",
      "O‘zbekiston Respublikasi oliy Majlisi II. MA’NODOSH SO‘ZLAR — 4 TA SAVOL",
      "B",
      "Qiyin",
    ],
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Savollar");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });

  const result = await run({ originalname: "test.xlsx", buffer });

  assert.equal(result.lineUnit, "qator");
  assert.equal(result.created, 1);
  const [question] = created;
  assert.equal(question.text, "Qaysi qatorda bosh harflar imlosiga rioya qilingan?");
  assert.equal(question.difficulty, "hard");
  assert.equal(question.options.create[3].text, "O‘zbekiston Respublikasi oliy Majlisi");
  assert.ok(result.warnings.some((w) => /bo'lim sarlavhasi/.test(w.message)));
});
