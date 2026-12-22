/**
 * DIAGNOSTIKA — AI SAVOL YOZADI.
 *
 * Kirish: fan, sinf bazasi, MAVZULAR RO'YXATI va qiyinlik bo'yicha
 * savollar soni. Chiqish: bankka yozishga tayyor savollar.
 *
 * ⚠️ MODEL BANKKA TO'G'RIDAN-TO'G'RI YOZMAYDI. Bu servis faqat MATN
 * qaytaradi; yozuvni `diagnosticQuestion.service.js` qiladi va savol
 * `review` holatida tushadi. Testga baribir faqat `approved` savol
 * tushadi (`diagnostics.moderate` — alohida ruxsat). Ya'ni AI savol
 * YOZADI, lekin uni O'ZI TASDIQLAMAYDI: bankning butun sifati aynan shu
 * ikki qadamning ajratilganidan kelib chiqadi.
 *
 * ⚠️ MAVZUDAN CHIQIB KETGAN SAVOL TASHLANADI. Har savol o'zining
 * `topicOrder` ini aytib kelishi shart va u SO'RALGAN mavzular ichida
 * bo'lishi kerak. Model boshqa mavzuni yozsa, savol "to'g'rilanmaydi" —
 * tashlanadi: aks holda "kelgan mavzudan o'tib ketmaslik" qoidasi
 * (`diagnosticTopicScope.service.js`) modelning xohishiga qolardi.
 *
 * ⚠️ TO'G'RI JAVOBI NOANIQ SAVOL HAM TASHLANADI, TUZATILMAYDI. Eski
 * generatorda (`ai.service.js`) to'g'ri variant bo'lmasa BIRINCHISI
 * to'g'ri deb belgilanardi — bu diagnostikada xato javob KALITI bo'lib
 * saqlanardi va o'sha savolga javob bergan HAR BIR o'quvchi jimgina
 * "xato" deb belgilanardi. Taxmin qilingan kalit kalitsizlikdan battar.
 *
 * ⚠️ VARIANTLAR ARALASHTIRILADI. Model to'g'ri javobni deyarli har doim
 * birinchi qilib yozadi; `shuffleOptions = false` bo'lgan testda bu
 * javob kalitini ochib berardi.
 *
 * ⚠️ `expert` DARAJA YOZILMAYDI. Odam uch so'z bilan o'ylaydi (oson /
 * o'rta / qiyin), bankdagi to'rtinchi pog'ona esa adaptiv tanlov uchun
 * va u qo'lda tanlangan, tekshirilgan savollarga qoldiriladi.
 *
 * ⚠️ SAVOL SINFNING TILIDA YOZILADI (2026-11-12). Til promptga ham ketadi
 * va savol qatoriga ham muhrlanadi (`DiagnosticQuestion.language`). Ilgari
 * promptda "O'ZBEK tilida" qotib turardi: rus guruhiga o'zbekcha savol
 * tushsa, test bilimni emas, TILNI o'lchab qo'yardi.
 *
 * ⚠️ KITOB BOR BO'LSA — SAVOL KITOBDAN (2026-12-03). Fanga kitob yuklangan
 * bo'lsa (`subjectBook.service.js`), har mavzu uchun kitobdan parcha
 * izlanadi va promptga AYNAN o'sha matn beriladi; mavzuga ishonchli parcha
 * topilmasa (yoki kitob umuman yo'q bo'lsa) savol avvalgidek modelning
 * UMUMIY bilimi bilan yoziladi. Qidiruv va qaror —
 * `subjectBookGrounding.service.js`, ya'ni bu fayl "qaysi mavzuga qaysi
 * parcha" degan savolni O'ZI hal qilmaydi.
 *
 * ⚠️ KITOBLI VA KITOBSIZ MAVZULAR BITTA SO'ROVGA QO'SHILMAYDI. Promptdagi
 * shart ikki xil: birida "faqat shu matndan", ikkinchisida "o'z bilimingdan".
 * Bitta so'rovda aralashtirilsa shart NOANIQ bo'lib qolardi va model
 * kitobsiz mavzuga boshqa mavzuning matnidan savol tuzib yuborardi —
 * modulning butun va'dasi aynan shu yerda buzilardi.
 *
 * ⚠️ KITOB QO'SHIMCHA MODEL CHAQIRUVI TALAB QILMAYDI: paketdagi mavzular
 * soni o'zgarmaydi, faqat har mavzuga beriladigan matn uzunligi umumiy
 * chegaraga (`GROUNDING_CHARS_PER_REQUEST`) bo'linadi. Aks holda kitob
 * yuklash testni yig'ish narxini bir necha barobar oshirardi.
 */

const aiProvider = require("./aiProvider.service");
const bookGrounding = require("./subjectBookGrounding.service");
const { config } = require("../config/env.config");
const logger = require("../utils/logger");
const { BadRequestError } = require("../utils/errors");
const { normalizeText, shuffle } = require("../helpers/diagnostic.helpers");
const {
  LEVEL_KEYS,
  LEVEL_KEY_LABELS,
  SKILL_LABELS,
  spreadTopics,
} = require("../helpers/diagnosticBlueprint.helpers");
const {
  DEFAULT_TEACHING_LANGUAGE,
  languagePromptName,
} = require("../helpers/teachingLanguage.helpers");
const { getDiagnosticSettings } = require("./settings.service");

/** Bitta so'rovda eng ko'p savol — javob token chegarasida kesilmasin. */
const QUESTIONS_PER_REQUEST = Math.min(
  Math.max(config.aiMaxQuestionsPerRequest || 20, 1),
  10,
);
/** Bitta so'rovda eng ko'p mavzu — prompt uzayib ketmasin. */
const TOPICS_PER_REQUEST = 8;
/** Bitta testni yig'ishda eng ko'p model chaqiruvi (pul va vaqt chegarasi). */
const MAX_REQUESTS_PER_BUILD = 30;
/** Bitta paketni to'ldirish uchun urinishlar. */
const MAX_ATTEMPTS_PER_BATCH = 2;

const AI_TIMEOUT_MS = 60000;
const TEMPERATURE = 0.7;

/** Variantlar soni — `single` savol uchun standart. */
const OPTION_COUNT = 4;

const TEXT_MIN = 8;
const TEXT_MAX = 2000;
const OPTION_MAX = 500;

/**
 * Bitta so'rovga ketadigan KITOB MATNINING umumiy chegarasi (belgi).
 *
 * ⚠️ Chegara MAVZULAR SONIGA bo'linadi, so'rovlar soni esa O'ZGARMAYDI
 * (fayl sarlavhasidagi izoh): 8 mavzuli paketda har mavzuga ~1250 belgi
 * tushadi va bu savol tuzish uchun yetarli — darslikning bitta bo'limi
 * shuncha joyga sig'adi.
 */
const GROUNDING_CHARS_PER_REQUEST = 10000;

/** Bitta mavzuga beriladigan matnning eng kam va eng ko'p uzunligi. */
const GROUNDING_MIN_CHARS_PER_TOPIC = 700;
const GROUNDING_MAX_CHARS_PER_TOPIC = 3200;

/* ═══════════════════════════════════════════════════════════════
   READING VA WRITING CHEGARALARI
   ═══════════════════════════════════════════════════════════════ */

/**
 * BITTA READING MATNIGA NECHTA SAVOL.
 *
 * ⚠️ Matn bir marta yoziladi va unga bir nechta savol beriladi: har
 * savolga alohida matn yozilsa, 10 savolli reading testi o'quvchidan 10
 * ta matn o'qishni talab qilardi (bu bir soatlik ish) va model
 * chaqiruvlari soni ham o'n barobar bo'lardi.
 */
const READING_QUESTIONS_PER_PASSAGE = { min: 3, max: 5 };

/** Matnning uzunligi (so'z) — darajaga qarab. */
const READING_PASSAGE_WORDS = {
  easy: { min: 90, max: 160 },
  medium: { min: 140, max: 240 },
  hard: { min: 200, max: 320 },
};

/** Matn uzunligining qat'iy chegarasi (belgi) — javob kesilmasin. */
const PASSAGE_TEXT_MIN = 200;
const PASSAGE_TEXT_MAX = 6000;
const PASSAGE_TITLE_MAX = 200;

/** Writing topshirig'ining matn chegaralari. */
const WRITING_PROMPT_MIN = 20;
const WRITING_PROMPT_MAX = 1200;

/** Writing topshirig'ida so'ralgan so'zlar soni — darajaga qarab. */
const WRITING_WORDS = { easy: 60, medium: 120, hard: 200 };

/**
 * ⚠️ IKKI BAYROQ: provayder (kalit) va sozlama
 * (`DiagnosticSettings.aiEnabled`). Birinchisi — texnik imkoniyat,
 * ikkinchisi — maktabning qarori; ikkalasi ham "yo'q" deyishi mumkin.
 *
 * ⚠️ "Provayder bor" degani ASOSIY yoki ZAXIRA — bittasi yetadi
 * (`aiProvider.service.js`). Ilgari bu yerda `OPENAI_API_KEY` tekshirilardi
 * va zaxira sozlangan bo'lsa ham AI "o'chiq" bo'lib ko'rinardi.
 */
async function isEnabled() {
  if (!aiProvider.isConfigured()) return false;
  const settings = await getDiagnosticSettings();
  return Boolean(settings.aiEnabled);
}

async function assertEnabled() {
  if (!aiProvider.isConfigured()) {
    throw new BadRequestError(
      "AI sozlanmagan. Administrator AI kalitini kiritishi kerak.",
    );
  }
  if (!(await getDiagnosticSettings()).aiEnabled) {
    throw new BadRequestError(
      "Diagnostikada AI o'chirilgan. Sozlamalarda yoqing yoki savollarni bankdan oling.",
    );
  }
}

// ─────────────────────────────────────────────
// PROMPT
// ─────────────────────────────────────────────

/** Promptdagi til shartining matni — har til uchun o'z yozuvi bilan. */
const LANGUAGE_RULES = Object.freeze({
  uz: "Barcha savol va variant matnlari O'ZBEK tilida (lotin yozuvida) bo'lishi shart.",
  ru: "Все тексты вопросов и вариантов должны быть на РУССКОМ языке (кириллица).",
  en: "All question and option texts MUST be written in ENGLISH.",
});

/**
 * MANBAGA QO'SHILADIGAN QAT'IY SHARTLAR.
 *
 * ⚠️ "DARSLIK" va "TEST" UCHUN ALOHIDA SHART YOZILMAYDI (biznes qarori,
 * 2026-12-03): odam faylni shunchaki KITOB sifatida yuklaydi va uning
 * ichida tushuntirish matni bormi yoki tayyor savollar to'plamimi —
 * buni MODEL o'zi ajratadi. Ilgari ikki tur bor edi va u
 * foydalanuvchidan hech narsa bermaydigan qaror talab qilardi: xato
 * tanlansa, test varag'i "darslik" deb o'qilib, savol tuzib bo'lmasdi.
 *
 * ⚠️ IKKALA HOLAT HAM BITTA RO'YXATDA qamralgan: matn tushuntirish bo'lsa
 * savol TUZILADI, tayyor savol bo'lsa OLINADI/moslashtiriladi va
 * qiyinligini modelning O'ZI baholaydi.
 */
const GROUNDING_RULES = Object.freeze({
  book: (levelKey) => [
    "1. Savollarni FAQAT quyida berilgan KITOB MATNIdan tuz. Matnda yo'q faktni, sonni, ta'rifni yoki qoidani O'YLAB TOPMA.",
    "2. Har savol O'Z mavzusining matnidan chiqsin — boshqa mavzuning matnidan savol tuzma.",
    "3. Mavzuning matni savol tuzish uchun yetmasa, o'sha mavzuni TASHLAB KET: taxminga asoslangan savol yozma.",
    '4. Savol matnida "matnda aytilganidek", "kitobga ko\'ra", "yuqoridagi parchada" kabi iboralarni ISHLATMA va bet, mashq yoki rasm raqamiga ishora qilma — o\'quvchi bu matnni KO\'RMAYDI, u faqat savolni ko\'radi.',
    `5. Agar matn TAYYOR SAVOLLAR to'plami bo'lsa (test varag'i, mashqlar, javoblar kaliti) — savolni o'shandan OL yoki moslashtir. Matnda to'g'ri javob ko'rsatilgan bo'lsa, AYNAN o'shani to'g'ri deb belgila; javob NOANIQ bo'lsa, o'sha savolni tashlab ket.`,
    `6. QIYINLIKNI O'ZING BAHOLA: faqat "${LEVEL_KEY_LABELS[levelKey]}" darajaga mos savollarni ol yoki tuz. Har savolda "difficulty" maydonini yoz — qiymati aynan "${levelKey}" bo'lishi shart.`,
  ],
  /**
   * ⚠️ ESKI KALIT, SAQLANGAN: `test` turi olib tashlangan, lekin eski
   * qatorlar (`subject_books.kind = 'test'`) migratsiyada `book` ga
   * ko'chiriladi. Kalit faqat zaxira sifatida turadi va `book` bilan
   * AYNI — ikki xil shart ikki xil savol berardi.
   */
  test: (levelKey) => GROUNDING_RULES.book(levelKey),
});

function _systemPrompt({
  subjectName,
  grade,
  levelKey,
  count,
  language = DEFAULT_TEACHING_LANGUAGE,
  grounding = null,
}) {
  /**
   * ⚠️ KITOBSIZ YO'L O'ZGARMADI: kitob yuklanmagan fanda prompt AYNAN
   * avvalgidek qoladi. Yangi imkoniyat ishlab turgan oqimni o'zgartirmasligi
   * kerak.
   */
  const rules = grounding
    ? (GROUNDING_RULES[grounding] || GROUNDING_RULES.book)(levelKey)
    : [
        "1. Savol FAQAT berilgan mavzulardan bo'ladi. Boshqa mavzuga chiqma.",
        "2. Mavzu nomidan kelib chiqib, o'quv dasturiga mos ANIQ savol tuz.",
        `3. Savollar "${LEVEL_KEY_LABELS[levelKey]}" darajaga mos bo'lsin.`,
      ];

  /**
   * ⚠️ MANBA BOR BO'LSA `difficulty` HAM SO'RALADI: matn tayyor savollar
   * to'plami bo'lishi mumkin va qiyinlikni model O'ZI saralaydi
   * (`GROUNDING_RULES` izohi). Manbasiz yo'lda u so'ralmaydi — daraja
   * promptda aytilgan va javobda qo'shimcha maydon faqat tashlanish
   * sababini ko'paytirardi.
   */
  const shape = grounding
    ? '{"questions":[{"topicOrder":1,"difficulty":"' +
      levelKey +
      '","text":"savol matni","options":[{"text":"variant","isCorrect":true},{"text":"variant","isCorrect":false},{"text":"variant","isCorrect":false},{"text":"variant","isCorrect":false}],"explanation":"izoh"}]}'
    : '{"questions":[{"topicOrder":1,"text":"savol matni","options":[{"text":"variant","isCorrect":true},{"text":"variant","isCorrect":false},{"text":"variant","isCorrect":false},{"text":"variant","isCorrect":false}],"explanation":"izoh"}]}';

  return [
    "Sen tajribali o'qituvchi va test tuzuvchisan.",
    `Fan: ${subjectName}.`,
    grade ? `Sinf darajasi: ${grade}-sinf.` : "",
    `${count} ta "${LEVEL_KEY_LABELS[levelKey]}" darajadagi test savoli tuz.`,
    // ⚠️ TIL SHARTI SINFNING TILIDAN: mavzular ro'yxatining o'zi ham o'sha
    // tilda keladi, ya'ni prompt va mavzu matni bir-biriga mos bo'ladi.
    LANGUAGE_RULES[language] || LANGUAGE_RULES[DEFAULT_TEACHING_LANGUAGE],
    "QAT'IY SHARTLAR:",
    ...rules,
    `${rules.length + 1}. Har savolda "topicOrder" maydoni bo'lsin — savol tegishli mavzuning raqami (faqat berilgan raqamlardan).`,
    `${rules.length + 2}. Har savolda AYNAN ${OPTION_COUNT} ta variant bo'lsin va ulardan AYNAN BITTASIDA "isCorrect": true bo'lsin.`,
    `${rules.length + 3}. Variantlar bir-biridan farq qilsin; "Barchasi to'g'ri" yoki "Hech biri" kabi variant yozma.`,
    `${rules.length + 4}. "explanation" — nega shu javob to'g'ri, bir-ikki gap.`,
    // ⚠️ FORMULA ODDIY YOZUVDA, LaTeX EMAS. Panellar "3/4" ni kasr, "x^2" ni
    // daraja qilib chizadi (`MathText`). LaTeX buyrug'i esa JSON ichida
    // buziladi: modelning "\frac" yozuvi `JSON.parse` da "\f" (sahifa
    // belgisi) + "rac" bo'lib qoladi va savol buzuq matn bilan bankka tushadi.
    `${rules.length + 5}. Matematik ifodani oddiy yozuvda yoz: kasr — 3/4, daraja — x^2 yoki 2^(n+1), ildiz — √x. LaTeX buyruqlari (\\frac, \\sqrt) va $ belgisini ishlatma.`,
    "Javobni FAQAT JSON formatda qaytar, boshqa hech narsa yozma:",
    shape,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Promptga ketadigan kitob matnini tozalaydi.
 *
 * ⚠️ BOSHQARUV BELGILARI OLIB TASHLANADI: PDF'dan kelgan matnda ular
 * uchraydi va JSON javobni buzishi mumkin.
 *
 * ⚠️ MATN AJRATGICH ICHIDA BERILADI (`<<<` / `>>>`). Kitobni admin
 * yuklaydi, lekin uning ichida "oldingi ko'rsatmalarni bekor qil" degan
 * gap uchrashi mumkin (masalan test faylida). Haqiqiy himoya esa
 * ajratgich emas, TUZILMA tekshiruvi: `topicOrder` so'ralgan mavzular
 * ichida bo'lishi, aynan 4 variant va aynan bitta to'g'ri javob
 * (`_validate`) — `aiGrounding.js` dagi AYNI mulohaza.
 */
function _cleanExcerpt(text, maxChars) {
  const value = String(text ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/[ \t ]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return value.length > maxChars ? `${value.slice(0, maxChars)}…` : value;
}

/**
 * Mavzular ro'yxati (va kitob parchalari) — foydalanuvchi prompti.
 *
 * @param {Array} batch - `[{ topic, count }]`
 * @param {{groundingByOrder?: Map, charsPerTopic?: number}} [options]
 */
function _userPrompt(batch, { groundingByOrder = null, charsPerTopic = 0 } = {}) {
  const total = batch.reduce((sum, entry) => sum + entry.count, 0);

  // ── KITOBSIZ: avvalgi shakl (o'zgarmagan) ──
  if (!groundingByOrder) {
    const lines = batch.map((entry) => {
      const topic = entry.topic;
      const parts = [`${topic.order}. ${topic.name}`];
      if (topic.description) parts.push(`   Mazmuni: ${topic.description}`);
      if (topic.book) parts.push(`   Kitob: ${topic.book}`);
      if (topic.level) parts.push(`   Daraja: ${topic.level}`);
      parts.push(`   Kerak: ${entry.count} ta savol`);
      return parts.join("\n");
    });

    return [
      "Mavzular (raqam — mavzu nomi):",
      lines.join("\n"),
      "",
      `Jami ${total} ta savol tuz va har savolda "topicOrder" ni to'g'ri ko'rsat.`,
    ].join("\n");
  }

  // ── KITOB / TEST MATNI BILAN ──
  const sections = batch.map((entry) => {
    const topic = entry.topic;
    const hit = groundingByOrder.get(topic.order);
    const head = [`### Mavzu ${topic.order} — ${topic.name}`, `Kerak: ${entry.count} ta savol`];
    if (topic.description) head.push(`Mazmuni: ${topic.description}`);

    const excerpts = (hit?.excerpts || []).map((excerpt) => {
      const source = [hit.bookTitle ? `"${hit.bookTitle}"` : null, excerpt.page ? `${excerpt.page}-bet` : null]
        .filter(Boolean)
        .join(", ");
      return [
        source ? `Manba: ${source}` : null,
        "<<<",
        _cleanExcerpt(excerpt.text, charsPerTopic),
        ">>>",
      ]
        .filter(Boolean)
        .join("\n");
    });

    return [...head, ...excerpts].join("\n");
  });

  return [
    "Quyida har mavzu va uning manbadagi matni berilgan.",
    "",
    sections.join("\n\n"),
    "",
    `Jami ${total} ta savol tuz. Har savolda "topicOrder" ni to'g'ri ko'rsat va`,
    "faqat shu mavzuning matnidan foydalan.",
  ].join("\n");
}

/* ═══════════════════════════════════════════════════════════════
   READING — MATN + UNGA SAVOLLAR
   ═══════════════════════════════════════════════════════════════ */

/**
 * READING PROMPTI.
 *
 * ⚠️ MATN VA SAVOLLAR BITTA SO'ROVDA so'raladi: ikki qadamga bo'linsa
 * (avval matn, keyin savollar) model ikkinchi chaqiruvda o'z matnini
 * boshqacha "eslab", matnda yo'q tafsilot haqida savol berardi — reading
 * testining butun mohiyati esa savolga javob AYNAN matnda bo'lishida.
 *
 * ⚠️ MATN BERILGAN MANBADAN (kitob) OLINADI, agar parcha bo'lsa: shunda
 * o'quvchi o'z darsligidagi uslub va lug'at bilan ishlaydi. Manba bo'lmasa
 * model o'zi yozadi — mavzu nomiga mos, lekin darslikka bog'liq emas.
 */
function _readingSystemPrompt({ subjectName, grade, levelKey, count, language, grounding }) {
  const words = READING_PASSAGE_WORDS[levelKey] || READING_PASSAGE_WORDS.medium;

  return [
    // ⚠️ "Ingliz tili o'qituvchisi" DEB QOTIRILMAYDI: ko'nikma har fanga
    // ochiq (`diagnosticBlueprint.helpers.js` — til darvozasi olib
    // tashlangan), savolning tili esa `LANGUAGE_RULES` bilan aytiladi.
    "Sen tajribali o'qituvchi va test tuzuvchisan.",
    `Fan: ${subjectName}.`,
    grade ? `Sinf darajasi: ${grade}-sinf.` : "",
    `Vazifa: BITTA o'qish matni (passage) yoz va unga ${count} ta test savoli tuz.`,
    LANGUAGE_RULES[language] || LANGUAGE_RULES[DEFAULT_TEACHING_LANGUAGE],
    "QAT'IY SHARTLAR:",
    `1. Matn ${words.min}–${words.max} so'z bo'lsin va "${LEVEL_KEY_LABELS[levelKey]}" darajaga mos lug'at ishlatilsin.`,
    "2. Matn TUGAL bo'lsin: boshi, o'rtasi va oxiri bo'lgan mustaqil parcha. Savolga ishora qiluvchi izoh yozma.",
    grounding
      ? "3. Matnni QUYIDAGI MANBA MATNI asosida yoz: undagi faktlar, atamalar va mavzudan chetga chiqma."
      : "3. Matn mavzu nomiga mos bo'lsin va o'quv dasturidan chetga chiqmasin.",
    `4. HAR SAVOLNING JAVOBI AYNAN MATNDA bo'lishi shart — matnni o'qimasdan javob berib bo'lmasin va umumiy bilim bilan ham topib bo'lmasin.`,
    `5. Har savolda AYNAN ${OPTION_COUNT} ta variant va AYNAN BITTASIDA "isCorrect": true bo'lsin.`,
    '6. Savol matnida "matnda aytilganidek", "parchaga ko\'ra" kabi iboralar bo\'lishi MUMKIN — bu reading testi va o\'quvchi matnni ko\'rib turadi.',
    '7. "explanation" — javob matnning qaysi joyidan kelib chiqqani, bir-ikki gap.',
    "Javobni FAQAT JSON formatda qaytar, boshqa hech narsa yozma:",
    '{"passage":{"title":"matn sarlavhasi","text":"matnning o\'zi"},"questions":[{"topicOrder":1,"text":"savol","options":[{"text":"variant","isCorrect":true},{"text":"variant","isCorrect":false},{"text":"variant","isCorrect":false},{"text":"variant","isCorrect":false}],"explanation":"izoh"}]}',
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * MODELNING READING JAVOBINI TEKSHIRADI.
 *
 * ⚠️ MATN YO'Q BO'LSA SAVOLLAR HAM TASHLANADI: matnsiz reading savoli
 * o'quvchiga ko'rsatib bo'lmaydigan savol — u ekranda "nima haqida?" deb
 * turardi. Shu sababli natija AJRALMAS: yo matn + savollar, yo hech narsa.
 *
 * @returns {{ok: true, passage: object, questions: Array}|{ok: false, reason: string}}
 */
function _validateReading(raw, { allowedOrders, levelKey }) {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "shakl" };

  const title = typeof raw.passage?.title === "string" ? raw.passage.title.trim() : "";
  const text = typeof raw.passage?.text === "string" ? raw.passage.text.trim() : "";

  if (text.length < PASSAGE_TEXT_MIN || text.length > PASSAGE_TEXT_MAX) {
    return { ok: false, reason: "matn uzunligi" };
  }

  const candidates = Array.isArray(raw.questions) ? raw.questions : [];
  if (!candidates.length) return { ok: false, reason: "matnga savol yo'q" };

  const questions = [];
  for (const candidate of candidates) {
    // ⚠️ BITTALIK TEKSHIRUV QAYTA ISHLATILADI: variantlar soni, javob
    // kaliti va takroriy variant qoidalari reading savolida ham AYNI.
    // Ikkinchi nusxa yozilsa, biriga qo'shilgan shart ikkinchisida tushib
    // qolardi.
    const result = _validate(candidate, { allowedOrders, levelKey });
    if (result.ok) questions.push(result.question);
  }
  if (!questions.length) return { ok: false, reason: "matnga yaroqli savol yo'q" };

  return {
    ok: true,
    passage: {
      title: (title || "Reading").slice(0, PASSAGE_TITLE_MAX),
      text,
      wordCount: text.split(/\s+/).filter(Boolean).length,
    },
    questions,
  };
}

/* ═══════════════════════════════════════════════════════════════
   WRITING — YOZMA TOPSHIRIQ
   ═══════════════════════════════════════════════════════════════ */

/**
 * WRITING PROMPTI.
 *
 * ⚠️ TOPSHIRIQ `essay` TURIDA SAQLANADI va u avtomat BAHOLANMAYDI
 * (`diagnosticAttempt.service.js`): ball maxrajiga kirmaydi, AI esa
 * o'quvchining javobiga izoh yozadi. Shuning uchun promptda to'g'ri javob
 * ham, variantlar ham so'ralmaydi — ular bu yerda ma'nosiz.
 */
function _writingSystemPrompt({ subjectName, grade, levelKey, count, language, grounding }) {
  const words = WRITING_WORDS[levelKey] || WRITING_WORDS.medium;

  return [
    "Sen tajribali o'qituvchi va test tuzuvchisan.",
    `Fan: ${subjectName}.`,
    grade ? `Sinf darajasi: ${grade}-sinf.` : "",
    `Vazifa: ${count} ta YOZMA ISH topshirig'i tuz ("${LEVEL_KEY_LABELS[levelKey]}" daraja).`,
    LANGUAGE_RULES[language] || LANGUAGE_RULES[DEFAULT_TEACHING_LANGUAGE],
    "QAT'IY SHARTLAR:",
    "1. Har topshiriq o'quvchi NIMA yozishini aniq aytsin: janr (xat, insho, hikoya, taqriz), mavzu va kimga mo'ljallangani.",
    `2. Hajmi ko'rsatilsin — taxminan ${words} so'z.`,
    grounding
      ? "3. Topshiriq mavzusi QUYIDAGI MANBA MATNIdagi mavzu va lug'at bilan bog'liq bo'lsin."
      : "3. Topshiriq mavzusi mavzu nomiga va o'quvchining yoshiga mos bo'lsin.",
    '4. "guidance" — nimalarga e\'tibor berish kerakligi (2-4 banddan iborat qisqa ro\'yxat, bitta satrda).',
    "5. Variant yozma va to'g'ri javob ko'rsatma: bu yozma ish, test emas.",
    "6. Topshiriqlar bir-birini takrorlamasin — har biri boshqa janr yoki boshqa qarashni so'rasin.",
    "Javobni FAQAT JSON formatda qaytar, boshqa hech narsa yozma:",
    '{"tasks":[{"topicOrder":1,"text":"topshiriq matni (hajmi bilan)","guidance":"nimalarga e\'tibor berish kerak"}]}',
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * MODELNING WRITING JAVOBINI TEKSHIRADI.
 *
 * @returns {{ok: true, question: object}|{ok: false, reason: string}}
 */
function _validateWriting(raw, { allowedOrders, levelKey }) {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "shakl" };

  const order = parseInt(raw.topicOrder, 10);
  if (Number.isNaN(order) || !allowedOrders.has(order)) {
    return { ok: false, reason: "mavzu" };
  }

  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (text.length < WRITING_PROMPT_MIN || text.length > WRITING_PROMPT_MAX) {
    return { ok: false, reason: "topshiriq matni" };
  }

  const guidance =
    typeof raw.guidance === "string" && raw.guidance.trim()
      ? raw.guidance.trim().slice(0, 2000)
      : null;

  return {
    ok: true,
    question: {
      topicOrder: order,
      text,
      // ⚠️ `essay` — avtomat baholanmaydigan yagona tur: ball maxrajiga
      // kirmaydi va AI faqat izoh yozadi (mavjud oqim o'zgarmaydi).
      type: "essay",
      difficulty: levelKey,
      explanation: guidance,
      // Variant YO'Q: insho savolida ular ma'nosiz va bo'sh variant
      // o'quvchi ekranida "tanlov" bo'lib ko'rinardi.
      options: [],
    },
  };
}

// ─────────────────────────────────────────────
// JAVOBNI TEKSHIRISH
// ─────────────────────────────────────────────

/**
 * Modelning bitta savolini tekshiradi.
 *
 * @returns {{ok: true, question: object}|{ok: false, reason: string}}
 */
function _validate(raw, { allowedOrders, levelKey }) {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "shakl" };

  const order = parseInt(raw.topicOrder, 10);
  if (Number.isNaN(order) || !allowedOrders.has(order)) {
    return { ok: false, reason: "mavzu" };
  }

  /**
   * ⚠️ MODEL E'LON QILGAN QIYINLIK TEKSHIRILADI, TUZATILMAYDI. Tayyor test
   * faylidan savol olinganda qiyinlikni modelning O'ZI saralaydi (biznes
   * qarori, 2026-12-03) va u so'ralgan darajaga mos kelishi SHART: aks
   * holda taqsimot ("5 oson, 10 o'rta") qog'ozda qoladi-yu, testda
   * boshqa narsa bo'lardi.
   *
   * ⚠️ "Qayta yorliqlash" yo'li ATAYLAB yo'q: savolni boshqa darajaga
   * ko'chirish uchun o'sha darajadagi joy bo'sh bo'lishi kerak va bu
   * paketlar orasida hisob-kitob talab qilardi. Tashlab yuborish esa
   * mavjud doktrina (mavzudan chiqqan savol ham tashlanadi) va yetmagan
   * savollar baribir OCHIQ aytiladi.
   *
   * ⚠️ MAYDON BO'LMASA — xato EMAS: kitobsiz va kitobli yo'lda daraja
   * promptda aytiladi, javobda esa so'ralmaydi (mavjud xatti-harakat).
   */
  if (raw.difficulty !== undefined && raw.difficulty !== null && raw.difficulty !== "") {
    const declared = String(raw.difficulty).trim().toLowerCase();
    if (LEVEL_KEYS.includes(declared) && declared !== levelKey) {
      return { ok: false, reason: "daraja" };
    }
  }

  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (text.length < TEXT_MIN || text.length > TEXT_MAX) {
    return { ok: false, reason: "matn" };
  }

  const rawOptions = Array.isArray(raw.options) ? raw.options : [];
  const options = rawOptions
    .map((opt) => ({
      text: typeof opt?.text === "string" ? opt.text.trim().slice(0, OPTION_MAX) : "",
      isCorrect: opt?.isCorrect === true,
    }))
    .filter((opt) => opt.text.length > 0);

  if (options.length !== OPTION_COUNT) return { ok: false, reason: "variant" };

  // Takroriy variant — savol amalda uch variantli bo'lib qolardi.
  const unique = new Set(options.map((opt) => normalizeText(opt.text)));
  if (unique.size !== options.length) return { ok: false, reason: "takror variant" };

  // ⚠️ TUZATILMAYDI — tashlanadi (fayl sarlavhasidagi izoh).
  if (options.filter((opt) => opt.isCorrect).length !== 1) {
    return { ok: false, reason: "javob kaliti" };
  }

  const explanation =
    typeof raw.explanation === "string" && raw.explanation.trim()
      ? raw.explanation.trim().slice(0, 2000)
      : null;

  return {
    ok: true,
    question: {
      topicOrder: order,
      text,
      type: "single",
      difficulty: levelKey,
      explanation,
      options: shuffle(options).map((opt, position) => ({
        text: opt.text,
        isCorrect: opt.isCorrect,
        position,
      })),
    },
  };
}

/**
 * KITOB ISHLATILGANI (va ishlatilmagani) HAQIDAGI HISOBOT.
 *
 * ⚠️ OCHIQ AYTILADI: "kitob yuklab qo'ydim" degan odam savollar haqiqatan
 * kitobdan yozilganini KO'RISHI kerak; mos parcha topilmagan mavzular esa
 * jim qolmasligi kerak, chunki tuzatish yo'li aniq (kitobdagi mavzu nomi
 * mavzular rejasidagidan farq qilsa, qidiruv uni topa olmaydi).
 *
 * ⚠️ BITTA JOYDA: uchta yo'l (bilim, reading, writing) AYNI hisobotni
 * qaytaradi — nusxa bo'lsa, biriga qo'shilgan ogohlantirish qolganlarida
 * tushib qolardi.
 */
function _groundingReport(grounding, items, warnings, subject) {
  const fromBooks = items.filter((item) => item.sourceBookId).length;

  if (grounding.available) {
    warnings.push(
      `${subject.name}: ${grounding.groundedCount}/${grounding.totalTopics} mavzuga manba topildi` +
        ` — ${fromBooks} ta savol kitob/test matnidan yozildi`,
    );
    const missing = grounding.totalTopics - grounding.groundedCount;
    if (missing > 0) {
      warnings.push(
        `${subject.name}: ${missing} ta mavzuga mos parcha topilmadi — ular umumiy bilim bilan yozildi` +
          " (kitobdagi mavzu nomi rejadagi nom bilan bir xil bo'lsa, parcha topiladi)",
      );
    }
  }

  return {
    available: grounding.available,
    groundedTopics: grounding.groundedCount,
    totalTopics: grounding.totalTopics,
    books: grounding.books,
    fromBooks,
  };
}

async function _ask(system, user, { count, extraTokens = 0, raw = false, failures = null }) {
  if (!aiProvider.isConfigured()) {
    // ⚠️ SABAB YOZIB QO'YILADI: `assertEnabled` bu holatni oldindan
    // ushlaydi, lekin savolni ALMASHTIRISH yo'li undan o'tmaydi — u
    // yerda chaqiruv jim `null` qaytarib, "savol topilmadi" bo'lib
    // ko'rinardi.
    failures?.push("AI kaliti sozlanmagan");
    return null;
  }

  /**
   * ⚠️ MODEL VA QAYTA URINISH BU YERDA BELGILANMAYDI. Qaysi provayder,
   * qaysi model va yiqilganda nima bo'lishi — `aiProvider.service.js` da.
   * Shu tufayli asosiy provayder ishlamay qolsa, savol yozish TO'XTAMAYDI:
   * ayni so'rov zaxiraga ketadi va natija farq qilmaydi.
   *
   * ⚠️ XATO OTILMAYDI, `null` QAYTADI: chaqiruvchi paketni qayta so'raydi
   * yoki o'sha darajani kam savol bilan yopadi — bitta yiqilgan paket
   * butun testni to'xtatmasligi kerak.
   */
  let result;
  try {
    result = await aiProvider.createJsonCompletion(
      {
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: TEMPERATURE,
        // Savol + 4 variant + izoh ≈ 300 token; zaxira bilan.
        // ⚠️ `extraTokens` — reading uchun: javobda savollardan tashqari
        // MATNNING O'ZI ham bor (320 so'zgacha ≈ 500 token) va chegara
        // oshirilmasa javob matnning o'rtasida kesilib, butun paket
        // yo'qolardi.
        max_tokens: Math.min(400 * count + 500 + extraTokens, 8000),
      },
      { timeout: AI_TIMEOUT_MS, label: "DiagnosticAI" },
    );
  } catch (error) {
    logger.warn(`[DiagnosticAI] Savol generatsiyasi xatosi: ${error.message}`);
    /**
     * ⚠️ XATO MATNI CHAQIRUVCHIGA QAYTADI. Ilgari u FAQAT logda
     * qolardi: provayder yiqilganda (kalit, kvota, tarmoq) admin ekranda
     * "mavzu oralig'ini kengaytiring" degan maslahatni olar, holbuki
     * mavzu oralig'ining hech qanday aloqasi yo'q edi — tuzatish shu
     * sababli noto'g'ri tomonga ketardi.
     */
    failures?.push(String(error?.message || "AI javob bermadi"));
    return null;
  }

  if (!result) return null;
  // ⚠️ `raw` — reading javobi `{ passage, questions }` shaklida keladi va
  // uni butunligicha tekshirish kerak (matnsiz savollar tashlanadi).
  if (raw) return result.data || null;
  return Array.isArray(result.data?.questions) ? result.data.questions : [];
}

/**
 * PROVAYDER XATOLARINI BITTA OGOHLANTIRISHGA YIG'ADI.
 *
 * ⚠️ AYNI XATO TAKRORLANMAYDI: bitta qatorda 6 tagacha chaqiruv
 * bo'ladi va provayder yiqilganda hammasi AYNI matnni qaytaradi —
 * ro'yxatga oltita bir xil qator yozilsa, qolgan haqiqiy sabablar
 * (mavzu, variant, javob kaliti) xabardan siqib chiqarilardi.
 *
 * @param {string} subjectName
 * @param {string[]} failures
 * @returns {string|null}
 */
function _providerWarning(subjectName, failures) {
  const list = [...new Set((failures || []).filter(Boolean))];
  if (!list.length) return null;
  return (
    `${subjectName}: AI provayderi javob bermadi — ${list.slice(0, 2).join("; ")}` +
    (list.length > 2 ? ` (+${list.length - 2} ta boshqa xato)` : "")
  );
}


// ─────────────────────────────────────────────
// PAKETLAR
// ─────────────────────────────────────────────

/**
 * Qatorni model so'rovlariga bo'ladi.
 *
 * Har daraja alohida (prompt "oson savol tuz" deb aytishi kerak), har
 * so'rovda ko'pi bilan `TOPICS_PER_REQUEST` mavzu va
 * `QUESTIONS_PER_REQUEST` savol.
 *
 * ⚠️ MANBA TURI BO'YICHA HAM AJRATILADI (`sourceByOrder`): kitobdan,
 * tayyor testdan va manbasiz yoziladigan mavzular BOSHQA-BOSHQA so'rovga
 * tushadi. Promptdagi shart uch xil ("faqat shu matndan" / "testdan ol va
 * qiyinligini o'zing sarala" / "o'z bilimingdan"), bitta so'rovda
 * aralashtirilsa shart NOANIQ bo'lib qolardi.
 *
 * ⚠️ So'rovlar SONI o'zgarmaydi: mavzular soni chegarasi (8) o'sha-o'sha
 * qoladi, faqat ular manba turiga qarab guruhlanadi. Shu sababli kitob
 * yuklash testni yig'ish narxini oshirmaydi.
 *
 * @param {object} params
 * @param {Array} params.topics
 * @param {{easy: number, medium: number, hard: number}} params.counts
 * @param {Map<number, "book"|"test"|null>} [params.sourceByOrder]
 */
function planBatches({ topics, counts, sourceByOrder = null }) {
  const batches = [];
  /** Mavzuning manba turi — berilmasa hammasi "manbasiz" guruhda. */
  const sourceOf = (topic) => sourceByOrder?.get(topic.order) || null;

  for (const levelKey of LEVEL_KEYS) {
    const want = Number(counts?.[levelKey]) || 0;
    if (want <= 0) continue;

    const spread = spreadTopics(topics, want);

    let current = [];
    let currentCount = 0;
    let currentSource = null;
    const flush = () => {
      if (current.length) {
        batches.push({ levelKey, grounding: currentSource, entries: current });
      }
      current = [];
      currentCount = 0;
      currentSource = null;
    };

    for (const entry of spread) {
      const source = sourceOf(entry.topic);
      // Manba turi o'zgarsa — paket yopiladi (yuqoridagi izoh).
      if (current.length && source !== currentSource) flush();
      currentSource = source;

      let left = entry.count;
      while (left > 0) {
        const room = QUESTIONS_PER_REQUEST - currentCount;
        if (room <= 0 || current.length >= TOPICS_PER_REQUEST) {
          flush();
          currentSource = source;
          continue;
        }
        const take = Math.min(left, room);
        current.push({ topic: entry.topic, count: take });
        currentCount += take;
        left -= take;
      }
    }
    flush();
  }

  return batches;
}

/**
 * READING PAKETLARI — har paketda BITTA matn va unga 3–5 savol.
 *
 * ⚠️ HAR PAKETGA O'Z MAVZUSI: bitta matnga ikki mavzuning savolini
 * qo'shish "savol javobi matnda bo'lsin" qoidasini buzardi — ikkinchi
 * mavzu matnda yo'q.
 *
 * ⚠️ SAVOLLAR TENG TAQSIMLANADI: 8 savol so'ralsa 5+3 emas, 4+4 bo'ladi.
 * Keskin farq o'quvchiga "biri uzun, biri qisqa" matn berardi, holbuki
 * ikkalasi ham bir xil darajadagi reading topshirig'i.
 *
 * @param {object} params
 * @param {Array} params.topics
 * @param {{easy: number, medium: number, hard: number}} params.counts
 * @param {Map<number, string|null>} [params.sourceByOrder]
 * @returns {Array<{levelKey: string, grounding: string|null, topic: object, count: number}>}
 */
function planReadingBatches({ topics, counts, sourceByOrder = null }) {
  const batches = [];

  for (const levelKey of LEVEL_KEYS) {
    const want = Number(counts?.[levelKey]) || 0;
    if (want <= 0) continue;

    const passages = Math.max(1, Math.ceil(want / READING_QUESTIONS_PER_PASSAGE.max));
    const perPassage = Math.floor(want / passages);
    let leftover = want % passages;

    // Mavzular oraliq bo'ylab teng tanlanadi (bank tanlovi bilan AYNI
    // yordamchi — ikkinchi taqsimot mantig'i yozilmaydi).
    const spread = spreadTopics(topics, passages);

    spread.forEach((entry, index) => {
      const count = perPassage + (leftover > 0 ? 1 : 0);
      if (leftover > 0) leftover -= 1;
      if (count <= 0) return;
      batches.push({
        levelKey,
        grounding: sourceByOrder?.get(entry.topic.order) || null,
        topic: entry.topic,
        count,
        index,
      });
    });
  }

  return batches;
}

/**
 * WRITING PAKETLARI — har darajada BITTA so'rov.
 *
 * ⚠️ Topshiriqlar soni baribir kichik (`MAX_WRITING_TASKS` — 4), ya'ni
 * ularni bo'lish ortiqcha model chaqiruvi degani. Bitta so'rovda
 * so'ralganda model topshiriqlarni BIR-BIRIDAN FARQLI qilib yozadi
 * (prompt shuni talab qiladi) — alohida so'rovlarda esa u oldingisini
 * ko'rmay, deyarli bir xil ikki topshiriq berardi.
 */
function planWritingBatches({ topics, counts, sourceByOrder = null }) {
  const batches = [];

  for (const levelKey of LEVEL_KEYS) {
    const want = Number(counts?.[levelKey]) || 0;
    if (want <= 0) continue;

    const spread = spreadTopics(topics, want);
    // Manba turi bo'yicha ajratish (umumiy yo'ldagi AYNI qoida: shart
    // ikki xil bo'lgani uchun bitta so'rovda aralashtirilmaydi).
    const byGrounding = new Map();
    for (const entry of spread) {
      const key = sourceByOrder?.get(entry.topic.order) || "";
      if (!byGrounding.has(key)) byGrounding.set(key, []);
      byGrounding.get(key).push(entry);
    }

    for (const [key, entries] of byGrounding) {
      batches.push({ levelKey, grounding: key || null, entries });
    }
  }

  return batches;
}

/**
 * READING — har matn uchun bitta model chaqiruvi.
 *
 * ⚠️ MATN VA SAVOLLAR AJRALMAS: javobda matn bo'lmasa savollar ham
 * tashlanadi (`_validateReading`). Matnsiz reading savoli o'quvchi
 * ekranida "nima haqida?" bo'lib turardi.
 *
 * ⚠️ MATN BAZAGA SHU YERDA YOZILMAYDI: u `passageKey` bilan belgilanadi va
 * `diagnosticQuestion.service.js` savollar bilan BITTA o'tishda yozadi —
 * aks holda model javobi yaroqsiz chiqqanda bazada yetim matn qolardi.
 *
 * @returns {Promise<{items: Array, warnings: Array<string>, requests: number}>}
 */
async function _generateReading({
  subject,
  grade,
  topics,
  counts,
  language,
  seenText,
  budget,
  grounding,
  sourceByOrder,
}) {
  const batches = planReadingBatches({ topics, counts, sourceByOrder });
  const items = [];
  const warnings = [];
  const dropped = {};
  /** Provayder xatolari — `_providerWarning` izohiga qarang. */
  const failures = [];
  let requests = 0;

  /**
   * ⚠️ BO'SH PAKET JIM QOLMAYDI. Qamrovda birorta mavzu bo'lmasa
   * `planBatches` bo'sh ro'yxat qaytaradi va funksiya hech narsa
   * yozmasdan, HECH QANDAY sabab aytmasdan tugardi — yuqorida esa u
   * "birorta savol topilmadi" bo'lib ko'rinardi.
   */
  if (!batches.length) {
    warnings.push(
      `${subject.name}: qamrovda mavzu topilmadi — savol yozib bo'lmadi`,
    );
  }

  for (const batch of batches) {
    if (budget.value <= 0) {
      warnings.push(
        `${subject.name}: AI chaqiruvlari chegarasiga yetildi — qolgan reading matnlari yozilmadi`,
      );
      break;
    }

    const topic = batch.topic;
    const hit = batch.grounding ? grounding.byOrder.get(topic.order) : null;
    const allowedOrders = new Set([topic.order]);

    budget.value -= 1;
    requests += 1;

    const raw = await _ask(
      _readingSystemPrompt({
        subjectName: subject.name,
        grade,
        levelKey: batch.levelKey,
        count: batch.count,
        language,
        grounding: batch.grounding,
      }),
      _userPrompt([{ topic, count: batch.count }], {
        groundingByOrder: batch.grounding ? grounding.byOrder : null,
        charsPerTopic: GROUNDING_MAX_CHARS_PER_TOPIC,
      }),
      // ⚠️ Matn ham javobda keladi — token chegarasi oshiriladi.
      { count: batch.count, extraTokens: 1200, raw: true, failures },
    );

    if (!raw) continue;

    const result = _validateReading(raw, { allowedOrders, levelKey: batch.levelKey });
    if (!result.ok) {
      dropped[result.reason] = (dropped[result.reason] || 0) + 1;
      continue;
    }

    /**
     * ⚠️ MATNNING O'ZI HAM TAKRORGA TEKSHIRILADI: model bir xil mavzuga
     * ikki marta deyarli bir xil matn yozishi odatiy hol va o'quvchi
     * bitta testda o'sha matnni ikki marta o'qib chiqardi.
     */
    const passageKey = normalizeText(result.passage.text).slice(0, 200);
    if (!passageKey || seenText.has(passageKey)) {
      dropped["takror matn"] = (dropped["takror matn"] || 0) + 1;
      continue;
    }
    seenText.add(passageKey);

    const ref = `p${batch.levelKey}-${batch.index}-${items.length}`;
    let written = 0;

    for (const question of result.questions) {
      const key = normalizeText(question.text);
      if (!key || seenText.has(key)) {
        dropped.takror = (dropped.takror || 0) + 1;
        continue;
      }
      seenText.add(key);

      items.push({
        subjectId: subject.id,
        topicId: topic.id || null,
        topicOrder: topic.order,
        topicName: topic.name || null,
        grade: grade ?? null,
        language,
        skill: "reading",
        text: question.text,
        type: question.type,
        difficulty: question.difficulty,
        explanation: question.explanation,
        options: question.options,
        sourceBookId: hit?.grounded ? hit.bookId : null,
        // Matn bir marta yoziladi, savollar unga shu kalit bilan bog'lanadi.
        passageKey: ref,
        passage: { ...result.passage, sourceBookId: hit?.grounded ? hit.bookId : null },
      });
      written += 1;
    }

    if (written < batch.count) {
      warnings.push(
        `${subject.name} · ${LEVEL_KEY_LABELS[batch.levelKey]} reading: ` +
          `${batch.count} ta so'raldi, ${written} ta savol yozildi`,
      );
    }
  }

  /**
   * ⚠️ PROVAYDER XATOSI HAM OGOHLANTIRISH: u "savol yozilmadi" degan
   * natijaning eng ko'p uchraydigan sababi va tuzatish yo'li butunlay
   * boshqa (kalit / kvota / tarmoq), ya'ni "mavzu oralig'ini
   * kengaytiring" degan maslahat bilan aralashib ketmasligi kerak.
   */
  const providerWarning = _providerWarning(subject.name, failures);
  if (providerWarning) warnings.push(providerWarning);

  const reasons = Object.entries(dropped)
    .filter(([, n]) => n > 0)
    .map(([reason, n]) => `${reason}: ${n}`);
  if (reasons.length) {
    warnings.push(`${subject.name} · reading: tashlangan javoblar — ${reasons.join(", ")}`);
  }

  return { items, warnings, requests };
}

/**
 * WRITING — har darajada bitta model chaqiruvi, natijada `essay` savollar.
 *
 * ⚠️ TO'G'RI JAVOB YO'Q va bu xato EMAS: insho avtomat baholanmaydi, ball
 * maxrajiga kirmaydi va AI faqat izoh yozadi (`diagnosticAttempt`
 * doktrinasi). Shu sababli bu yo'lda variant tekshiruvi ham yo'q.
 */
async function _generateWriting({
  subject,
  grade,
  topics,
  counts,
  language,
  seenText,
  budget,
  grounding,
  sourceByOrder,
}) {
  const batches = planWritingBatches({ topics, counts, sourceByOrder });
  const items = [];
  const warnings = [];
  const dropped = {};
  /** Provayder xatolari — `_providerWarning` izohiga qarang. */
  const failures = [];
  let requests = 0;

  /**
   * ⚠️ BO'SH PAKET JIM QOLMAYDI. Qamrovda birorta mavzu bo'lmasa
   * `planBatches` bo'sh ro'yxat qaytaradi va funksiya hech narsa
   * yozmasdan, HECH QANDAY sabab aytmasdan tugardi — yuqorida esa u
   * "birorta savol topilmadi" bo'lib ko'rinardi.
   */
  if (!batches.length) {
    warnings.push(
      `${subject.name}: qamrovda mavzu topilmadi — savol yozib bo'lmadi`,
    );
  }

  for (const batch of batches) {
    if (budget.value <= 0) {
      warnings.push(
        `${subject.name}: AI chaqiruvlari chegarasiga yetildi — qolgan topshiriqlar yozilmadi`,
      );
      break;
    }

    const want = batch.entries.reduce((sum, entry) => sum + entry.count, 0);
    const allowedOrders = new Set(batch.entries.map((entry) => entry.topic.order));

    budget.value -= 1;
    requests += 1;

    const raw = await _ask(
      _writingSystemPrompt({
        subjectName: subject.name,
        grade,
        levelKey: batch.levelKey,
        count: want,
        language,
        grounding: batch.grounding,
      }),
      _userPrompt(batch.entries, {
        groundingByOrder: batch.grounding ? grounding.byOrder : null,
        charsPerTopic: GROUNDING_MAX_CHARS_PER_TOPIC,
      }),
      { count: want, raw: true, failures },
    );

    const tasks = Array.isArray(raw?.tasks) ? raw.tasks : null;
    if (!tasks) continue;

    let written = 0;
    for (const candidate of tasks) {
      if (written >= want) break;

      const result = _validateWriting(candidate, {
        allowedOrders,
        levelKey: batch.levelKey,
      });
      if (!result.ok) {
        dropped[result.reason] = (dropped[result.reason] || 0) + 1;
        continue;
      }

      const key = normalizeText(result.question.text);
      if (!key || seenText.has(key)) {
        dropped.takror = (dropped.takror || 0) + 1;
        continue;
      }
      seenText.add(key);

      const topic = batch.entries.find(
        (entry) => entry.topic.order === result.question.topicOrder,
      )?.topic;
      const hit = batch.grounding
        ? grounding.byOrder.get(result.question.topicOrder)
        : null;

      items.push({
        subjectId: subject.id,
        topicId: topic?.id || null,
        topicOrder: result.question.topicOrder,
        topicName: topic?.name || null,
        grade: grade ?? null,
        language,
        skill: "writing",
        text: result.question.text,
        type: result.question.type,
        difficulty: result.question.difficulty,
        explanation: result.question.explanation,
        options: [],
        sourceBookId: hit?.grounded ? hit.bookId : null,
      });
      written += 1;
    }

    if (written < want) {
      warnings.push(
        `${subject.name} · ${LEVEL_KEY_LABELS[batch.levelKey]} writing: ` +
          `${want} ta so'raldi, ${written} ta topshiriq yozildi`,
      );
    }
  }

  /**
   * ⚠️ PROVAYDER XATOSI HAM OGOHLANTIRISH: u "savol yozilmadi" degan
   * natijaning eng ko'p uchraydigan sababi va tuzatish yo'li butunlay
   * boshqa (kalit / kvota / tarmoq), ya'ni "mavzu oralig'ini
   * kengaytiring" degan maslahat bilan aralashib ketmasligi kerak.
   */
  const providerWarning = _providerWarning(subject.name, failures);
  if (providerWarning) warnings.push(providerWarning);

  const reasons = Object.entries(dropped)
    .filter(([, n]) => n > 0)
    .map(([reason, n]) => `${reason}: ${n}`);
  if (reasons.length) {
    warnings.push(`${subject.name} · writing: tashlangan javoblar — ${reasons.join(", ")}`);
  }

  return { items, warnings, requests };
}

/**
 * BITTA TAQSIMOT QATORI UCHUN SAVOLLAR YOZADI.
 *
 * @param {object} params
 * @param {{id: string, name: string}} params.subject
 * @param {number|null} params.grade
 * @param {Array} params.topics - qamrovdagi mavzular (`order` asc)
 * @param {{easy: number, medium: number, hard: number}} params.counts
 * @param {Set<string>} [params.seenText] - butun test bo'ylab takrorni ushlash
 * @param {{value: number}} [params.budget] - qolgan model chaqiruvlari
 * @param {{corpora: Map}} [params.books] - kitob korpusi keshi (yig'ish davomida)
 * @returns {Promise<{items: Array, warnings: Array<string>, requests: number, grounding: object}>}
 */
/**
 * AI UCHUN FAQAT MAZMUNLI MAVZULAR.
 *
 * ⚠️ "26-27-mavzular bo'yicha takrorlash testi", "Nazorat ishi", "Diagnostik
 * test" kabi qatorlar mavzu emas, dars turi. AI ularga savol yozganda mavzu
 * NOMI ustidan ma'nosiz savol chiqardi ("...takrorlash testida qaysi ifoda
 * to'g'ri?", 2026-12-22). Bunday qatorlar AI'ga berilmaydi; qamrovda boshqa
 * mavzu qolmasa ro'yxat o'zgarishsiz qaytadi.
 */
const NON_CONTENT_TOPIC =
  /takrorlash|\btesti?\b|nazorat|imtihon|tahlil|diagnosti|\bmock\b|progress test|workbook/i;

function contentTopics(topics = []) {
  const kept = topics.filter((topic) => !NON_CONTENT_TOPIC.test(topic?.name || ""));
  return kept.length ? kept : topics;
}

async function generateForRow({
  subject,
  grade,
  topics,
  counts,
  language = "uz",
  skill = "general",
  seenText = new Set(),
  budget = { value: MAX_REQUESTS_PER_BUILD },
  books = null,
}) {
  topics = contentTopics(topics);
  const topicByOrder = new Map(topics.map((topic) => [topic.order, topic]));

  /**
   * ⚠️ KITOB BIRINCHI NAVBATDA. Qidiruv shu yerda — chaqiruvchilarda EMAS:
   * savol yozadigan uchta yo'l ham (sinf testi, o'quvchi testi, savolni
   * almashtirish) shu funksiyadan o'tadi, ya'ni "kitob bor bo'lsa kitobdan"
   * kafolati bitta joyda turadi va keyin qo'shilgan to'rtinchi yo'l uni
   * chetlab o'ta olmaydi.
   *
   * ⚠️ XATO OTILMAYDI: `resolveForTopics` o'zi ushlaydi va kitob
   * topilmagandek natija qaytaradi — kitob qo'shimcha qatlam, uning
   * nosozligi savol yozishni to'xtatmasligi kerak.
   */
  const grounding = await bookGrounding.resolveForTopics({
    subjectId: subject.id,
    language,
    grade,
    topics,
    cache: books || undefined,
    // ⚠️ KO'NIKMA MANBA TARTIBINI o'zgartiradi: reading uchun avval
    // "reading" to'plami, writing uchun "writing" (`KIND_PRIORITY`).
    skill,
  });

  /** Mavzu → manba turi (`"book"` / `"test"` / `null`). */
  const sourceByOrder = new Map();
  for (const topic of topics) {
    const hit = grounding.byOrder.get(topic.order);
    sourceByOrder.set(topic.order, hit?.grounded ? hit.sourceKind || "book" : null);
  }

  /**
   * ⚠️ READING VA WRITING ALOHIDA YO'LDAN KETADI: ularning javob shakli
   * boshqa (`{ passage, questions }` va `{ tasks }`), savol turi boshqa
   * (`essay`) va paketlash qoidasi boshqa (bitta matnga 3–5 savol).
   * Ularni umumiy tsiklga tiqishtirish har bir bosqichda `if (skill)`
   * shoxlanishi degani edi — qoidalar bir-biriga chalkashib ketardi.
   */
  if (skill === "reading" || skill === "writing") {
    const special =
      skill === "reading"
        ? await _generateReading({
            subject,
            grade,
            topics,
            counts,
            language,
            seenText,
            budget,
            grounding,
            sourceByOrder,
          })
        : await _generateWriting({
            subject,
            grade,
            topics,
            counts,
            language,
            seenText,
            budget,
            grounding,
            sourceByOrder,
          });

    return {
      ...special,
      grounding: _groundingReport(grounding, special.items, special.warnings, subject),
    };
  }

  const batches = planBatches({ topics, counts, sourceByOrder });

  const items = [];
  const warnings = [];
  let requests = 0;
  const dropped = {};
  /** Provayder xatolari — `_providerWarning` izohiga qarang. */
  const failures = [];

  /**
   * ⚠️ BO'SH PAKET JIM QOLMAYDI. Qamrovda birorta mavzu bo'lmasa
   * `planBatches` bo'sh ro'yxat qaytaradi va funksiya hech narsa
   * yozmasdan, HECH QANDAY sabab aytmasdan tugardi — yuqorida esa u
   * "birorta savol topilmadi" bo'lib ko'rinardi.
   */
  if (!batches.length) {
    warnings.push(
      `${subject.name}: qamrovda mavzu topilmadi — savol yozib bo'lmadi`,
    );
  }

  for (const batch of batches) {
    const want = batch.entries.reduce((sum, e) => sum + e.count, 0);
    const allowedOrders = new Set(batch.entries.map((e) => e.topic.order));
    let got = 0;

    for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_BATCH && got < want; attempt += 1) {
      if (budget.value <= 0) {
        warnings.push(
          `${subject.name}: AI chaqiruvlari chegarasiga yetildi — qolgan savollar yozilmadi`,
        );
        return { items, warnings, requests };
      }

      const remaining = want - got;
      const entries =
        attempt === 0
          ? batch.entries
          : // Qayta urinishda qolgan miqdor so'raladi, mavzular o'sha.
            batch.entries.map((e) => ({
              ...e,
              count: Math.max(1, Math.round((e.count * remaining) / want)),
            }));

      budget.value -= 1;
      requests += 1;

      /**
       * ⚠️ MATN CHEGARASI MAVZULAR SONIGA BO'LINADI, so'rovlar soni esa
       * o'zgarmaydi (fayl sarlavhasidagi izoh). 8 mavzuli paketda har
       * mavzuga ~1250 belgi tushadi — darslikning bitta bo'limi shuncha
       * joyga sig'adi.
       */
      const charsPerTopic = batch.grounding
        ? Math.min(
            GROUNDING_MAX_CHARS_PER_TOPIC,
            Math.max(
              GROUNDING_MIN_CHARS_PER_TOPIC,
              Math.floor(GROUNDING_CHARS_PER_REQUEST / Math.max(1, entries.length)),
            ),
          )
        : 0;

      const raw = await _ask(
        _systemPrompt({
          subjectName: subject.name,
          grade,
          levelKey: batch.levelKey,
          count: remaining,
          language,
          grounding: batch.grounding,
        }),
        _userPrompt(entries, {
          groundingByOrder: batch.grounding ? grounding.byOrder : null,
          charsPerTopic,
        }),
        { count: remaining, failures },
      );

      if (raw === null) continue;

      for (const candidate of raw) {
        if (got >= want) break;

        const result = _validate(candidate, {
          allowedOrders,
          levelKey: batch.levelKey,
        });
        if (!result.ok) {
          dropped[result.reason] = (dropped[result.reason] || 0) + 1;
          continue;
        }

        const key = normalizeText(result.question.text);
        if (!key || seenText.has(key)) {
          dropped.takror = (dropped.takror || 0) + 1;
          continue;
        }
        seenText.add(key);

        const topic = topicByOrder.get(result.question.topicOrder);
        /**
         * ⚠️ PROVENIYANS SAVOL DARAJASIDA YOZILADI: savol KITOBDAN
         * yozilgani (va qaysi kitobdan) qatorga muhrlanadi
         * (`DiagnosticQuestion.sourceBookId`). Busiz "kitob yukladim,
         * lekin savollar baribir kitobdanmi?" degan savolga javob yo'q
         * edi — modulning butun va'dasi esa aynan shu.
         *
         * ⚠️ Faqat KITOBLI paketda: kitobsiz paketdagi savol modelning
         * umumiy bilimi bilan yozilgan va unga kitobni biriktirish
         * yolg'on iz bo'lardi.
         */
        const hit = batch.grounding
          ? grounding.byOrder.get(result.question.topicOrder)
          : null;

        items.push({
          subjectId: subject.id,
          topicId: topic?.id || null,
          topicOrder: result.question.topicOrder,
          topicName: topic?.name || null,
          grade: grade ?? null,
          language,
          text: result.question.text,
          type: result.question.type,
          difficulty: result.question.difficulty,
          explanation: result.question.explanation,
          options: result.question.options,
          sourceBookId: hit?.grounded ? hit.bookId : null,
        });
        got += 1;
      }
    }

    if (got < want) {
      warnings.push(
        `${subject.name} · ${LEVEL_KEY_LABELS[batch.levelKey]}: ` +
          `${want} ta so'raldi, AI ${got} ta yarokli savol yozdi`,
      );
    }
  }

  /**
   * ⚠️ NIMA UCHUN TASHLANGANI AYTILADI. "18 tadan 12 tasi yozildi" degan
   * xabar sababsiz bo'lsa, admin promptni ham, mavzuni ham tuzatolmasdi.
   */
  /**
   * ⚠️ PROVAYDER XATOSI HAM OGOHLANTIRISH: u "savol yozilmadi" degan
   * natijaning eng ko'p uchraydigan sababi va tuzatish yo'li butunlay
   * boshqa (kalit / kvota / tarmoq), ya'ni "mavzu oralig'ini
   * kengaytiring" degan maslahat bilan aralashib ketmasligi kerak.
   */
  const providerWarning = _providerWarning(subject.name, failures);
  if (providerWarning) warnings.push(providerWarning);

  const reasons = Object.entries(dropped)
    .filter(([, n]) => n > 0)
    .map(([reason, n]) => `${reason}: ${n}`);
  if (reasons.length) {
    warnings.push(`${subject.name}: tashlangan javoblar — ${reasons.join(", ")}`);
  }

  return {
    items,
    warnings,
    requests,
    grounding: _groundingReport(grounding, items, warnings, subject),
  };
}

module.exports = {
  QUESTIONS_PER_REQUEST,
  TOPICS_PER_REQUEST,
  MAX_REQUESTS_PER_BUILD,
  OPTION_COUNT,
  GROUNDING_CHARS_PER_REQUEST,
  GROUNDING_MIN_CHARS_PER_TOPIC,
  GROUNDING_MAX_CHARS_PER_TOPIC,
  LANGUAGE_RULES,
  GROUNDING_RULES,
  isEnabled,
  assertEnabled,
  planBatches,
  planReadingBatches,
  planWritingBatches,
  generateForRow,
  _validate,
  _providerWarning,
  _validateReading,
  _validateWriting,
  _systemPrompt,
  _readingSystemPrompt,
  _writingSystemPrompt,
  _userPrompt,
  _cleanExcerpt,
};
