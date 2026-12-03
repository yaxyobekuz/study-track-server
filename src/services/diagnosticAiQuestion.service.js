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
 * MANBA TURIGA QARAB QO'SHILADIGAN QAT'IY SHARTLAR.
 *
 * ⚠️ KITOB VA TEST UCHUN SHARTLAR BOSHQA-BOSHQA. Darslik mavzuni
 * TUSHUNTIRADI — undan savol TUZILADI. Test fayli esa tayyor savollardan
 * iborat: undan savol OLINADI yoki moslashtiriladi va qiyinligini modelning
 * O'ZI saralaydi (biznes qarori, 2026-12-03). Bitta shart ikkalasiga
 * yozilsa, model darslik matnini "tayyor savol" deb o'qib, matndagi
 * mashq raqamlariga ishora qilgan savollar yozardi.
 */
const GROUNDING_RULES = Object.freeze({
  book: (levelKey) => [
    "1. Savollarni FAQAT quyida berilgan KITOB MATNIdan tuz. Matnda yo'q faktni, sonni, ta'rifni yoki qoidani O'YLAB TOPMA.",
    "2. Har savol O'Z mavzusining matnidan chiqsin — boshqa mavzuning matnidan savol tuzma.",
    "3. Mavzuning matni savol tuzish uchun yetmasa, o'sha mavzuni TASHLAB KET: taxminga asoslangan savol yozma.",
    '4. Savol matnida "matnda aytilganidek", "kitobga ko\'ra", "yuqoridagi parchada" kabi iboralarni ISHLATMA va bet, mashq yoki rasm raqamiga ishora qilma — o\'quvchi bu matnni KO\'RMAYDI, u faqat savolni ko\'radi.',
    `5. Savollar "${LEVEL_KEY_LABELS[levelKey]}" darajaga mos bo'lsin.`,
  ],
  test: (levelKey) => [
    "1. Quyida TAYYOR TEST (savollar to'plami) matni berilgan. Savolni shundan OL yoki shunga asoslanib tuz; matndagi mavzudan chetga chiqma.",
    `2. QIYINLIKNI O'ZING BAHOLA va FAQAT "${LEVEL_KEY_LABELS[levelKey]}" darajaga mos savollarni tanla. Har savolda "difficulty" maydonini yoz — qiymati aynan "${levelKey}" bo'lishi shart. Mos savol topilmasa, o'sha mavzuni TASHLAB KET.`,
    "3. Matnda to'g'ri javob ko'rsatilgan bo'lsa (javoblar kaliti, belgilangan variant), AYNAN o'shani to'g'ri deb belgila. To'g'ri javob NOANIQ bo'lsa — o'sha savolni TASHLAB KET.",
    `4. Matndagi variantlar ${OPTION_COUNT} tadan kam bo'lsa, qolganini mavzuga mos, lekin XATO variantlar bilan to'ldir.`,
    '5. Savol matnida "testda berilgan", "variantda ko\'rsatilgan" kabi iboralarni va savol raqamlarini ISHLATMA.',
  ],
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
    ? GROUNDING_RULES[grounding](levelKey)
    : [
        "1. Savol FAQAT berilgan mavzulardan bo'ladi. Boshqa mavzuga chiqma.",
        "2. Mavzu nomidan kelib chiqib, o'quv dasturiga mos ANIQ savol tuz.",
        `3. Savollar "${LEVEL_KEY_LABELS[levelKey]}" darajaga mos bo'lsin.`,
      ];

  const shape = grounding === "test"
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

async function _ask(system, user, { count }) {
  if (!aiProvider.isConfigured()) return null;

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
        max_tokens: Math.min(400 * count + 500, 8000),
      },
      { timeout: AI_TIMEOUT_MS, label: "DiagnosticAI" },
    );
  } catch (error) {
    logger.warn(`[DiagnosticAI] Savol generatsiyasi xatosi: ${error.message}`);
    return null;
  }

  if (!result) return null;
  return Array.isArray(result.data?.questions) ? result.data.questions : [];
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
async function generateForRow({
  subject,
  grade,
  topics,
  counts,
  language = "uz",
  seenText = new Set(),
  budget = { value: MAX_REQUESTS_PER_BUILD },
  books = null,
}) {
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
  });

  /** Mavzu → manba turi (`"book"` / `"test"` / `null`). */
  const sourceByOrder = new Map();
  for (const topic of topics) {
    const hit = grounding.byOrder.get(topic.order);
    sourceByOrder.set(topic.order, hit?.grounded ? hit.sourceKind || "book" : null);
  }

  const batches = planBatches({ topics, counts, sourceByOrder });

  const items = [];
  const warnings = [];
  let requests = 0;
  const dropped = {};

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
        { count: remaining },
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
  const reasons = Object.entries(dropped)
    .filter(([, n]) => n > 0)
    .map(([reason, n]) => `${reason}: ${n}`);
  if (reasons.length) {
    warnings.push(`${subject.name}: tashlangan javoblar — ${reasons.join(", ")}`);
  }

  /**
   * ⚠️ KITOB ISHLATILGANI (va ishlatilmagani) OCHIQ AYTILADI. "Kitob
   * yuklab qo'ydim" degan odam savollar haqiqatan kitobdan yozilganini
   * KO'RISHI kerak; mos parcha topilmagan mavzular esa jim qolmasligi
   * kerak, chunki tuzatish yo'li aniq (kitobdagi mavzu nomi mavzular
   * rejasidagidan farq qilsa, qidiruv uni topa olmaydi).
   */
  if (grounding.available) {
    const fromBooks = items.filter((item) => item.sourceBookId).length;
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
    items,
    warnings,
    requests,
    grounding: {
      available: grounding.available,
      groundedTopics: grounding.groundedCount,
      totalTopics: grounding.totalTopics,
      books: grounding.books,
      fromBooks: items.filter((item) => item.sourceBookId).length,
    },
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
  generateForRow,
  _validate,
  _systemPrompt,
  _userPrompt,
  _cleanExcerpt,
};
