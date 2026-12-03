const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * AI SAVOL YOZISH — KITOB/TEST MANBASI PROMPTGA QANDAY TUSHADI.
 *
 * ⚠️ SHU FAYLDA QOTIRILGAN QOIDALAR:
 *
 *   1. KITOBLI, TESTLI VA MANBASIZ MAVZULAR BITTA SO'ROVGA QO'SHILMAYDI:
 *      shart uch xil ("faqat shu matndan" / "testdan ol va qiyinligini
 *      o'zing sarala" / "o'z bilimingdan") va aralashtirilsa model
 *      manbasiz mavzuga boshqa mavzuning matnidan savol tuzardi.
 *
 *   2. KITOB QO'SHIMCHA MODEL CHAQIRUVI TALAB QILMAYDI: mavzular soni
 *      chegarasi o'zgarmaydi, faqat matn uzunligi bo'linadi.
 *
 *   3. PROMPT O'QUVCHI KO'RMAYDIGAN MATNGA ISHORA QILISHNI TAQIQLAYDI
 *      ("matnda aytilganidek", bet/mashq raqami): savol o'quvchi uchun
 *      mustaqil o'qilishi kerak.
 *
 *   4. MODEL E'LON QILGAN QIYINLIK TEKSHIRILADI, TUZATILMAYDI — aks holda
 *      "5 oson, 10 o'rta" taqsimoti qog'ozda qolib, testda boshqa narsa
 *      bo'lardi.
 */

const ai = require("../src/services/diagnosticAiQuestion.service");

const topics = (count) =>
  Array.from({ length: count }, (_, i) => ({
    order: i + 1,
    name: `Mavzu ${i + 1}`,
    description: null,
  }));

const sum = (entries) => entries.reduce((total, entry) => total + entry.count, 0);

// ═══════════════════════════════════════════════
// PAKETLARNI MANBA BO'YICHA AJRATISH
// ═══════════════════════════════════════════════

test("paketlar: manba berilmasa xatti-harakat AVVALGIDEK (kitobsiz yo'l)", () => {
  const batches = ai.planBatches({
    topics: topics(20),
    counts: { easy: 5, medium: 5, hard: 0 },
  });
  assert.equal(
    batches.every((batch) => batch.grounding === null),
    true,
  );
  assert.equal(batches.reduce((n, b) => n + sum(b.entries), 0), 10);
});

test("paketlar: kitobli, testli va manbasiz mavzular ARALASHMAYDI", () => {
  const list = topics(9);
  // 1-3 kitobdan, 4-6 testdan, 7-9 manbasiz.
  const sourceByOrder = new Map([
    [1, "book"], [2, "book"], [3, "book"],
    [4, "test"], [5, "test"], [6, "test"],
    [7, null], [8, null], [9, null],
  ]);

  const batches = ai.planBatches({
    topics: list,
    counts: { easy: 0, medium: 9, hard: 0 },
    sourceByOrder,
  });

  assert.equal(batches.reduce((n, b) => n + sum(b.entries), 0), 9, "savollar soni saqlanadi");

  for (const batch of batches) {
    const kinds = new Set(
      batch.entries.map((entry) => sourceByOrder.get(entry.topic.order)),
    );
    assert.equal(kinds.size, 1, `paketda aralash manba: ${[...kinds]}`);
    assert.equal(batch.grounding, [...kinds][0], "paket o'z manbasini aytishi kerak");
  }

  assert.deepEqual(
    [...new Set(batches.map((b) => b.grounding))].sort(),
    [null, "book", "test"].sort(),
  );
});

test("paketlar: kitob qo'shilganda ham MAVZULAR CHEGARASI o'zgarmaydi", () => {
  const list = topics(40);
  const sourceByOrder = new Map(list.map((topic) => [topic.order, "book"]));

  const batches = ai.planBatches({
    topics: list,
    counts: { easy: 10, medium: 10, hard: 10 },
    sourceByOrder,
  });

  for (const batch of batches) {
    assert.ok(batch.entries.length <= ai.TOPICS_PER_REQUEST, "mavzu chegarasi");
    assert.ok(sum(batch.entries) <= ai.QUESTIONS_PER_REQUEST, "savol chegarasi");
  }
  assert.ok(
    batches.length <= ai.MAX_REQUESTS_PER_BUILD,
    `${batches.length} so'rov — chegaradan oshdi`,
  );
});

// ═══════════════════════════════════════════════
// TIZIM PROMPTI
// ═══════════════════════════════════════════════

const systemFor = (grounding) =>
  ai._systemPrompt({
    subjectName: "Matematika",
    grade: 7,
    levelKey: "medium",
    count: 5,
    language: "uz",
    grounding,
  });

test("prompt: KITOB manbasida \"faqat shu matndan\" sharti bo'ladi", () => {
  const prompt = systemFor("book");
  assert.match(prompt, /FAQAT quyida berilgan KITOB MATNIdan/);
  assert.match(prompt, /O'YLAB TOPMA/);
  // ⚠️ O'quvchi kitob matnini ko'rmaydi — savol unga ishora qilmasligi kerak.
  assert.match(prompt, /kitobga ko'ra/);
  assert.match(prompt, /TASHLAB KET/);
});

test("prompt: TEST manbasida qiyinlikni MODEL o'zi saralaydi", () => {
  const prompt = systemFor("test");
  assert.match(prompt, /QIYINLIKNI O'ZING BAHOLA/);
  assert.match(prompt, /"difficulty"/);
  assert.match(prompt, /aynan "medium" bo'lishi shart/);
  // Javob kaliti noaniq bo'lsa savol olinmaydi (taxmin qilingan kalit
  // kalitsizlikdan battar).
  assert.match(prompt, /NOANIQ bo'lsa/);
});

test("prompt: manbasiz yo'lda kitob shartlari YO'Q", () => {
  const prompt = systemFor(null);
  assert.doesNotMatch(prompt, /KITOB MATNIdan/);
  assert.doesNotMatch(prompt, /difficulty/);
  assert.match(prompt, /FAQAT berilgan mavzulardan/);
});

test("prompt: til sharti sinfning tilidan keladi", () => {
  const ru = ai._systemPrompt({
    subjectName: "Математика",
    grade: 7,
    levelKey: "easy",
    count: 3,
    language: "ru",
    grounding: "book",
  });
  assert.match(ru, /РУССКОМ/);
});

// ═══════════════════════════════════════════════
// FOYDALANUVCHI PROMPTI (parchalar)
// ═══════════════════════════════════════════════

test("parchalar: mavzu matni AJRATGICH ichida va manbasi ko'rsatilgan holda beriladi", () => {
  const batch = [{ topic: { order: 12, name: "Kasr sonlar" }, count: 3 }];
  const byOrder = new Map([
    [
      12,
      {
        grounded: true,
        bookId: "b1",
        bookTitle: "Matematika 7-sinf",
        excerpts: [{ page: 45, heading: "Kasr sonlar", text: "Kasr son ulushni bildiradi." }],
      },
    ],
  ]);

  const prompt = ai._userPrompt(batch, { groundingByOrder: byOrder, charsPerTopic: 1200 });

  assert.match(prompt, /### Mavzu 12 — Kasr sonlar/);
  assert.match(prompt, /Kerak: 3 ta savol/);
  assert.match(prompt, /Manba: "Matematika 7-sinf", 45-bet/);
  assert.match(prompt, /<<<[\s\S]*Kasr son ulushni bildiradi\.[\s\S]*>>>/);
});

test("parchalar: manba berilmasa AVVALGI shakl qoladi", () => {
  const batch = [{ topic: { order: 3, name: "Butun sonlar", description: "Ta'rif" }, count: 2 }];
  const prompt = ai._userPrompt(batch);

  assert.match(prompt, /Mavzular \(raqam — mavzu nomi\)/);
  assert.match(prompt, /3\. Butun sonlar/);
  assert.doesNotMatch(prompt, /<<</);
});

test("parchalar: matn chegaradan uzun bo'lsa kesiladi", () => {
  const long = "A".repeat(5000);
  const cleaned = ai._cleanExcerpt(long, 100);
  assert.equal(cleaned.length, 101, "kesilgani ko'rinib turishi kerak (…)");
  assert.match(cleaned, /…$/);
});

test("parchalar: boshqaruv belgilari olib tashlanadi (JSON javobni buzmasin)", () => {
  const cleaned = ai._cleanExcerpt("Matn\u0000bilan\u0007nazorat", 500);
  assert.doesNotMatch(cleaned, /[\u0000-\u0008]/);
  assert.match(cleaned, /Matn bilan nazorat/);
});

// ═══════════════════════════════════════════════
// QIYINLIKNI TEKSHIRISH
// ═══════════════════════════════════════════════

const question = (over = {}) => ({
  topicOrder: 6,
  text: "Ikki va ikki nechaga teng?",
  options: [
    { text: "4", isCorrect: true },
    { text: "3", isCorrect: false },
    { text: "5", isCorrect: false },
    { text: "6", isCorrect: false },
  ],
  explanation: "2 + 2 = 4",
  ...over,
});

const validate = (over) =>
  ai._validate(question(over), { allowedOrders: new Set([5, 6, 7]), levelKey: "easy" });

test("qiyinlik: model so'ralgan daraja bilan AYNI deb aytsa — qabul qilinadi", () => {
  assert.equal(validate({ difficulty: "easy" }).ok, true);
  assert.equal(validate({ difficulty: "EASY" }).ok, true, "registr farq qilmaydi");
});

test("qiyinlik: BOSHQA daraja aytilsa savol TASHLANADI (tuzatilmaydi)", () => {
  const result = validate({ difficulty: "hard" });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "daraja");
});

test("qiyinlik: maydon umuman bo'lmasa xato EMAS (kitobsiz yo'l o'zgarmaydi)", () => {
  assert.equal(validate({}).ok, true);
  assert.equal(validate({ difficulty: null }).ok, true);
  assert.equal(validate({ difficulty: "" }).ok, true);
});

test("qiyinlik: notanish qiymat darajani BUZMAYDI (so'ralgani muhrlanadi)", () => {
  const result = validate({ difficulty: "juda qiyin" });
  assert.equal(result.ok, true);
  assert.equal(result.question.difficulty, "easy");
});
