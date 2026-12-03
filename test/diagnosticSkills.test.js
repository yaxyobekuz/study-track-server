const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * DIAGNOSTIKA — READING VA WRITING KO'NIKMALARI.
 *
 * ⚠️ SHU FAYLDA QOTIRILGAN QOIDALAR:
 *
 *   1. MATN VA SAVOLLAR AJRALMAS: javobda matn bo'lmasa savollar ham
 *      tashlanadi. Matnsiz reading savoli o'quvchi ekranida "nima
 *      haqida?" bo'lib turardi.
 *
 *   2. BITTA MATNGA 3–5 SAVOL va har matn O'Z MAVZUSIDAN: bitta matnga
 *      ikki mavzuning savolini qo'shish "javob aynan matnda bo'lsin"
 *      qoidasini buzardi.
 *
 *   3. WRITING — `essay` TURI, VARIANTSIZ: u avtomat baholanmaydi va ball
 *      maxrajiga kirmaydi (mavjud `diagnosticAttempt` doktrinasi).
 *
 *   4. WRITING TOPSHIRIQLARI SONI CHEKLANGAN: insho avtomat baholanmaydi
 *      va har biri 15–20 daqiqa oladi.
 *
 *   5. MANBA TARTIBI KO'NIKMAGA BOG'LIQ: reading uchun avval `reading`
 *      to'plami, writing uchun `writing`.
 */

const ai = require("../src/services/diagnosticAiQuestion.service");
const {
  parseBlueprint,
  MAX_WRITING_TASKS,
} = require("../src/helpers/diagnosticBlueprint.helpers");

const SUBJECT = "s".repeat(24);

const topics = (count) =>
  Array.from({ length: count }, (_, i) => ({
    id: `t${String(i + 1).padStart(23, "0")}`,
    order: i + 1,
    name: `Unit ${i + 1}`,
    description: null,
  }));

// ═══════════════════════════════════════════════
// TAQSIMOT: KO'NIKMA
// ═══════════════════════════════════════════════

test("taqsimot: ko'nikma berilmasa `general` bo'ladi (eski yo'l o'zgarmaydi)", () => {
  const rows = parseBlueprint([{ subjectId: SUBJECT, topicMode: "current", medium: 5 }]);
  assert.equal(rows[0].skill, "general");
});

test("taqsimot: noma'lum ko'nikma RAD ETILADI", () => {
  assert.throws(
    () =>
      parseBlueprint([
        { subjectId: SUBJECT, topicMode: "current", medium: 5, skill: "listening" },
      ]),
    /noma'lum ko'nikma/,
  );
});

test("taqsimot: writing qatorida topshiriqlar soni CHEKLANGAN", () => {
  assert.throws(
    () =>
      parseBlueprint([
        {
          subjectId: SUBJECT,
          topicMode: "current",
          medium: MAX_WRITING_TASKS + 1,
          skill: "writing",
        },
      ]),
    /writing uchun/,
  );

  const ok = parseBlueprint([
    {
      subjectId: SUBJECT,
      topicMode: "current",
      medium: MAX_WRITING_TASKS,
      skill: "writing",
    },
  ]);
  assert.equal(ok[0].skill, "writing");
});

// ═══════════════════════════════════════════════
// READING PAKETLARI
// ═══════════════════════════════════════════════

test("reading: bitta matnga 5 tadan ko'p savol bo'lmaydi, jami SAQLANADI", () => {
  for (const want of [3, 4, 8, 12, 20]) {
    const batches = ai.planReadingBatches({
      topics: topics(30),
      counts: { easy: 0, medium: want, hard: 0 },
    });

    const total = batches.reduce((sum, batch) => sum + batch.count, 0);
    assert.equal(total, want, `${want} savol so'raldi, ${total} ta rejalashtirildi`);

    for (const batch of batches) {
      assert.ok(batch.count <= 5, `bitta matnga ${batch.count} savol — chegaradan oshdi`);
    }
  }
});

test("reading: savollar matnlar orasida TENG taqsimlanadi", () => {
  // 8 savol → 5+3 emas, 4+4: keskin farq o'quvchiga "biri uzun, biri
  // qisqa" matn berardi, holbuki ikkalasi ham bir xil darajadagi topshiriq.
  const batches = ai.planReadingBatches({
    topics: topics(30),
    counts: { easy: 0, medium: 8, hard: 0 },
  });
  assert.deepEqual(
    batches.map((batch) => batch.count),
    [4, 4],
  );
});

test("reading: HAR MATN O'Z MAVZUSIDAN (bitta matnga bitta mavzu)", () => {
  const batches = ai.planReadingBatches({
    topics: topics(30),
    counts: { easy: 0, medium: 15, hard: 0 },
  });
  for (const batch of batches) {
    assert.ok(batch.topic?.order, "paketda mavzu bo'lishi kerak");
  }
  const orders = batches.map((batch) => batch.topic.order);
  assert.equal(new Set(orders).size, orders.length, "mavzular takrorlanmaydi");
});

test("reading: har daraja ALOHIDA matn oladi", () => {
  const batches = ai.planReadingBatches({
    topics: topics(30),
    counts: { easy: 3, medium: 3, hard: 3 },
  });
  assert.deepEqual(
    [...new Set(batches.map((batch) => batch.levelKey))].sort(),
    ["easy", "hard", "medium"],
  );
});

// ═══════════════════════════════════════════════
// READING JAVOBINI TEKSHIRISH
// ═══════════════════════════════════════════════

const readingAnswer = (over = {}) => ({
  passage: {
    title: "The Water Cycle",
    text: "Water moves between the ocean, the air and the land. ".repeat(10),
  },
  questions: [
    {
      topicOrder: 4,
      text: "Where does water move according to the text?",
      options: [
        { text: "Between ocean, air and land", isCorrect: true },
        { text: "Only in rivers", isCorrect: false },
        { text: "Only in the air", isCorrect: false },
        { text: "Nowhere", isCorrect: false },
      ],
      explanation: "The first sentence says so.",
    },
  ],
  ...over,
});

const validateReading = (over) =>
  ai._validateReading(readingAnswer(over), {
    allowedOrders: new Set([3, 4, 5]),
    levelKey: "medium",
  });

test("reading: yaroqli javob qabul qilinadi, so'zlar soni hisoblanadi", () => {
  const result = validateReading();
  assert.equal(result.ok, true);
  assert.equal(result.passage.title, "The Water Cycle");
  assert.ok(result.passage.wordCount > 50, `so'zlar: ${result.passage.wordCount}`);
  assert.equal(result.questions.length, 1);
  assert.equal(result.questions[0].options.length, 4);
});

test("reading: MATN YO'Q bo'lsa savollar ham TASHLANADI", () => {
  const noText = validateReading({ passage: { title: "X", text: "" } });
  assert.equal(noText.ok, false);
  assert.equal(noText.reason, "matn uzunligi");

  const noPassage = validateReading({ passage: undefined });
  assert.equal(noPassage.ok, false);
});

test("reading: juda qisqa matn RAD ETILADI", () => {
  const result = validateReading({ passage: { title: "X", text: "Short text." } });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "matn uzunligi");
});

test("reading: matnga birorta yaroqli savol bo'lmasa — hammasi tashlanadi", () => {
  // Mavzudan chiqib ketgan savol bittalik tekshiruvda tashlanadi, natijada
  // matn savolsiz qoladi — bunday matn bazaga yozilmasligi kerak.
  const result = validateReading({
    questions: [{ ...readingAnswer().questions[0], topicOrder: 99 }],
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /savol/);
});

test("reading: BITTALIK TEKSHIRUV qayta ishlatiladi (javob kaliti bitta bo'lsin)", () => {
  const twoCorrect = validateReading({
    questions: [
      {
        ...readingAnswer().questions[0],
        options: [
          { text: "A", isCorrect: true },
          { text: "B", isCorrect: true },
          { text: "C", isCorrect: false },
          { text: "D", isCorrect: false },
        ],
      },
    ],
  });
  assert.equal(twoCorrect.ok, false, "ikki to'g'ri javobli savol o'tmasligi kerak");
});

test("reading: prompt javob AYNAN MATNDA bo'lishini talab qiladi", () => {
  const prompt = ai._readingSystemPrompt({
    subjectName: "English",
    grade: 7,
    levelKey: "medium",
    count: 4,
    language: "en",
    grounding: null,
  });
  assert.match(prompt, /HAR SAVOLNING JAVOBI AYNAN MATNDA/);
  assert.match(prompt, /ENGLISH/, "til sharti so'ralgan tildan kelishi kerak");
  // Reading'da matnga ishora qilish MUMKIN — o'quvchi matnni ko'rib turadi.
  assert.match(prompt, /o'quvchi matnni ko'rib turadi/);
});

// ═══════════════════════════════════════════════
// WRITING
// ═══════════════════════════════════════════════

const writingTask = (over = {}) => ({
  topicOrder: 4,
  text: "Write a letter to your friend about your summer holiday (about 120 words).",
  guidance: "Use past tenses; include three activities.",
  ...over,
});

const validateWriting = (over) =>
  ai._validateWriting(writingTask(over), {
    allowedOrders: new Set([3, 4, 5]),
    levelKey: "medium",
  });

test("writing: topshiriq `essay` turida va VARIANTSIZ saqlanadi", () => {
  const result = validateWriting();
  assert.equal(result.ok, true);
  assert.equal(result.question.type, "essay");
  assert.deepEqual(result.question.options, [], "inshoda variant ma'nosiz");
  assert.equal(result.question.difficulty, "medium");
  assert.match(result.question.explanation, /past tenses/);
});

test("writing: juda qisqa topshiriq RAD ETILADI", () => {
  const result = validateWriting({ text: "Write." });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "topshiriq matni");
});

test("writing: mavzudan chiqib ketgan topshiriq tashlanadi", () => {
  const result = validateWriting({ topicOrder: 99 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "mavzu");
});

test("writing: har darajada BITTA so'rov (topshiriqlar bir-birini takrorlamasin)", () => {
  const batches = ai.planWritingBatches({
    topics: topics(10),
    counts: { easy: 2, medium: 2, hard: 0 },
  });
  assert.equal(batches.length, 2, "har daraja — bitta so'rov");
  assert.equal(
    batches.reduce(
      (sum, batch) => sum + batch.entries.reduce((n, entry) => n + entry.count, 0),
      0,
    ),
    4,
  );
});

test("writing: prompt to'g'ri javob va variant SO'RAMAYDI", () => {
  const prompt = ai._writingSystemPrompt({
    subjectName: "English",
    grade: 7,
    levelKey: "medium",
    count: 2,
    language: "en",
    grounding: null,
  });
  assert.match(prompt, /YOZMA ISH/);
  assert.match(prompt, /Variant yozma va to'g'ri javob ko'rsatma/);
  assert.doesNotMatch(prompt, /isCorrect/);
});

// ═══════════════════════════════════════════════
// MANBA TURI
// ═══════════════════════════════════════════════

test("manba turi: fayl shunchaki KITOB — AI ichidagisini o'zi ajratadi", () => {
  /**
   * ⚠️ "Darslik / test / reading / writing" ajratish OLIB TASHLANDI:
   * har bir tur foydalanuvchidan hech narsa bermaydigan qaror talab
   * qilardi va xato tanlansa, fayl o'sha ko'nikmada umuman
   * ishlatilmay qolardi.
   */
  const bookService = require("../src/services/subjectBook.service");
  assert.deepEqual(bookService.KINDS, ["book"]);
  for (const legacy of ["test", "reading", "writing"]) {
    assert.equal(bookService._assertKind(legacy), "book", legacy);
  }

  const prompt = ai._systemPrompt({
    subjectName: "Ingliz tili",
    grade: 7,
    levelKey: "medium",
    count: 5,
    language: "en",
    grounding: "book",
  });
  assert.match(prompt, /TAYYOR SAVOLLAR to'plami bo'lsa/);
  assert.match(prompt, /QIYINLIKNI O'ZING BAHOLA/);
});

// ═══════════════════════════════════════════════
// FAN DARVOZASI — FAQAT INGLIZ TILI
// ═══════════════════════════════════════════════

/**
 * ⚠️ TEKSHIRUV FANNING BELGISIGA (`Subject.skillTests`) qaraydi, fan
 * NOMIGA emas (§10 "moslash taxmin qilmaydi") va `Class.language` ga ham
 * emas: u guruh qaysi tilda o'qishini bildiradi, ingliz tili esa o'zbek
 * guruhlariga ham o'qitiladi — bu farq bir marta chalkashtirilib, tanlov
 * "Ingliz tili" tanlangan qatorda ham ko'rinmay qolgan edi.
 */
const { assertSkillSubjects } = require("../src/services/diagnosticTest.service");

test("fan: belgisi yoqilgan fanda reading/writing ochiq", () => {
  const rows = [{ skill: "reading" }, { skill: "writing" }];
  const scopes = [
    { subjectName: "Ingliz tili", subjectSkillTests: true },
    { subjectName: "Ingliz tili", subjectSkillTests: true },
  ];
  assert.deepEqual(assertSkillSubjects(rows, scopes), []);
});

test("fan: belgisi yo'q fanda reading/writing RAD ETILADI, sababi aytiladi", () => {
  // ⚠️ Jim `general` ga tushirilmaydi: "reading tanladim, oddiy savollar
  // keldi" degan holatni odam faqat testni ochganda bilardi.
  const errors = assertSkillSubjects(
    [{ skill: "reading" }, { skill: "writing" }],
    [
      { subjectName: "Dasturlash va AI", subjectSkillTests: false },
      { subjectName: "Matematika", subjectSkillTests: false },
    ],
  );
  assert.equal(errors.length, 2);
  assert.match(errors[0], /Dasturlash va AI/);
  assert.match(errors[0], /Reading/);
  for (const message of errors) {
    assert.match(message, /Fanlar sahifasida/);
  }
});

test("fan: bilim savollari HAR FANDA ochiq (mavjud oqim o'zgarmaydi)", () => {
  const scopes = [
    { subjectName: "Matematika", subjectSkillTests: false },
    { subjectName: "Tarix", subjectSkillTests: false },
  ];
  assert.deepEqual(assertSkillSubjects([{ skill: "general" }, {}], scopes), []);
});

test("prompt: ko'nikma promptlari INGLIZ TILIGA qotirilmagan", () => {
  // Savolning tili `LANGUAGE_RULES` bilan aytiladi: fan belgisi yoqilgan
  // bo'lsa, matn sinfning tilida yoziladi.
  const uz = ai._readingSystemPrompt({
    subjectName: "Ona tili",
    grade: 7,
    levelKey: "medium",
    count: 4,
    language: "uz",
    grounding: null,
  });
  assert.doesNotMatch(uz, /Sen ingliz tili o'qituvchisi/);
  assert.match(uz, /O'ZBEK tilida/);

  const ru = ai._writingSystemPrompt({
    subjectName: "Русский язык",
    grade: 7,
    levelKey: "medium",
    count: 2,
    language: "ru",
    grounding: null,
  });
  assert.match(ru, /РУССКОМ/);
});

// ═══════════════════════════════════════════════
// KO'NIKMA — TANLOV EMAS, SON
// ═══════════════════════════════════════════════

test("qator: reading/writing SONI kiritiladi, qator uchga YOYILADI", () => {
  /**
   * ⚠️ Avvalgi "ko'nikma" tanlagichi bitta fanga bilim savoli ham,
   * reading ham kerak bo'lganda ikki-uch qator qo'shishga majbur
   * qilardi. Endi bitta qatorda beshta son turadi va u ichkarida
   * yoyiladi — quyi oqim (qamrov, generatsiya, bank) avvalgidek
   * HAR QATOR BITTA KO'NIKMA qoidasiga tayanadi.
   */
  const rows = parseBlueprint([
    {
      subjectId: SUBJECT,
      topicMode: "current",
      easy: 5,
      medium: 10,
      hard: 5,
      reading: 4,
      writing: 1,
    },
  ]);

  assert.deepEqual(
    rows.map((row) => row.skill),
    ["general", "reading", "writing"],
  );
  assert.equal(rows[0].easy + rows[0].medium + rows[0].hard, 20);
  assert.equal(rows[1].medium, 4, "reading soni o'z qatoriga tushadi");
  assert.equal(rows[2].medium, 1);
});

test("qator: faqat reading so'ralsa bilim qatori YOZILMAYDI", () => {
  const rows = parseBlueprint([
    { subjectId: SUBJECT, topicMode: "current", reading: 3 },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].skill, "reading");
});

test("qator: eski shakl (`skill`) ham qabul qilinadi", () => {
  // Saqlangan taqsimot va eski mijoz butun qatorni bitta ko'nikma deb
  // yuboradi — u yoyilmaydi.
  const rows = parseBlueprint([
    { subjectId: SUBJECT, topicMode: "current", medium: 5, skill: "reading" },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].skill, "reading");
  assert.equal(rows[0].medium, 5);
});
