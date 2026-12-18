/**
 * DIAGNOSTIKA IMPORTI — HUJJAT MATNIDAN SAVOLLAR.
 *
 * PDF/Word testlar har xil yoziladi: kalit oxirida, javob savol ichida,
 * yulduzcha bilan, variantlar bitta qatorda. Har shakl import QATORIGA
 * to'g'ri tushishi va noaniq javob TAXMIN QILINMASLIGI shu yerda
 * qo'riqlanadi.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  cleanImportedText,
  isQuestionDocument,
  parseQuestionsText,
  renderPdfPage,
} = require("../src/helpers/questionDocument.helpers");

test("raqamlangan savollar va oxiridagi javoblar kaliti", () => {
  const rows = parseQuestionsText(
    [
      "1. Poytaxt qaysi shahar?",
      "A) Samarqand",
      "B) Toshkent",
      "C) Buxoro",
      "D) Xiva",
      "2. 2 + 2 = ?",
      "A) 3",
      "B) 4",
      "C) 5",
      "D) 6",
      "Javoblar kaliti",
      "1-B 2-B",
    ].join("\n"),
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].__line, 1);
  assert.equal(rows[0].savol, "Poytaxt qaysi shahar?");
  assert.equal(rows[0].variant_b, "Toshkent");
  assert.equal(rows[0].togri_javob, "b");
  assert.equal(rows[1].togri_javob, "b");
});

test("savol ichidagi 'Javob: C' va yulduzchali variant", () => {
  const rows = parseQuestionsText(
    [
      "1. Birinchi savol",
      "A) bir",
      "B) ikki",
      "C) uch",
      "Javob: C",
      "2. Ikkinchi savol",
      "A) bir",
      "B) *ikki",
      "C) uch",
    ].join("\n"),
  );

  assert.equal(rows[0].togri_javob, "c");
  assert.equal(rows[1].togri_javob, "b");
  assert.equal(rows[1].variant_b, "ikki");
});

test("javob topilmasa TAXMIN QILINMAYDI — bo'sh qoladi", () => {
  const [row] = parseQuestionsText("1. Savol\nA) bir\nB) ikki");
  assert.equal(row.togri_javob, "");
});

test("bir qatordagi variantlar ajratiladi", () => {
  const [row] = parseQuestionsText("1. Kimyoviy belgi?\nA) K B) O C) N D) C\nJavob: B");
  assert.equal(row.variant_a, "K");
  assert.equal(row.variant_d, "C");
  assert.equal(row.togri_javob, "b");
});

test("savol shartidagi '1. … 2. …' ro'yxati savolni bo'lib yubormaydi", () => {
  const rows = parseQuestionsText(
    [
      "1. Quyidagilardan qaysilari to'g'ri?",
      "1. Yer aylanadi",
      "2. Oy yorug'lik chiqaradi",
      "A) faqat 1",
      "B) faqat 2",
      "Javob: A",
      "2. Keyingi savol",
      "A) x",
      "B) y",
      "Javob: B",
    ].join("\n"),
  );

  assert.equal(rows.length, 2);
  assert.match(rows[0].savol, /Yer aylanadi/);
  assert.equal(rows[1].savol, "Keyingi savol");
});

test("alohida qatordagi bo'lim sarlavhasi va daraja belgisi", () => {
  const rows = parseQuestionsText(
    [
      "I. IMLO — 2 TA SAVOL",
      "1. Savol bir OSON",
      "A) a",
      "B) b",
      "Javob: A",
      "II. MA'NODOSH SO'ZLAR",
      "2. Savol ikki O'RTACHA",
      "A) a",
      "B) b",
      "Javob: B",
    ].join("\n"),
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].savol, "Savol bir");
  assert.equal(rows[0].qiyinlik, "oson");
  assert.equal(rows[1].qiyinlik, "o'rta");
  assert.equal(rows[0].variant_b, "b");
});

test("variant oxiriga yopishgan bo'lim sarlavhasi kesiladi", () => {
  const result = cleanImportedText(
    "O‘zbekiston Respublikasi oliy Majlisi II. MA’NODOSH SO‘ZLAR — 4 TA SAVOL",
  );
  assert.equal(result.text, "O‘zbekiston Respublikasi oliy Majlisi");
  assert.equal(result.strippedSection, true);

  // Kichik harfli "I. Mutlaq monarxiya" — oddiy matn, tegilmaydi.
  const plain = cleanImportedText("Javob: I. Mutlaq monarxiya");
  assert.equal(plain.strippedSection, false);
  assert.equal(plain.text, "Javob: I. Mutlaq monarxiya");
});

test("savol boshidagi raqam faqat so'ralganda olib tashlanadi", () => {
  assert.equal(cleanImportedText("12. Savol?", { stripNumber: true }).text, "Savol?");
  assert.equal(cleanImportedText("2024 yil", { stripNumber: true }).text, "2024 yil");
});

test("PDF bo'laklari koordinatadan qator va bo'shliqqa yig'iladi", () => {
  const text = renderPdfPage([
    { str: "1.", transform: [10, 0, 0, 10, 0, 100], width: 8 },
    { str: "Savol", transform: [10, 0, 0, 10, 12, 100], width: 25 },
    { str: "A)", transform: [10, 0, 0, 10, 0, 80], width: 10 },
    { str: "bir", transform: [10, 0, 0, 10, 14, 80], width: 15 },
  ]);
  assert.equal(text, "1. Savol\nA) bir");
});

test("hujjat kengaytmalari", () => {
  assert.equal(isQuestionDocument({ originalname: "test.PDF" }), true);
  assert.equal(isQuestionDocument({ originalname: "test.docx" }), true);
  assert.equal(isQuestionDocument({ originalname: "test.xlsx" }), false);
});
