/**
 * KITOB MATNI — BO'LAKLARGA AJRATISH VA MAVZUNI TOPISH (toza funksiyalar).
 *
 * Bu fayl bazaga ham, faylga ham, modelga ham tegmaydi: kirishi — matn,
 * chiqishi — bo'laklar va ball. Shuning uchun uni test bilan to'liq qamrab
 * olish mumkin (`test/bookText.helpers.test.js`) va "kitobdan savol
 * yoziladi" degan va'da taxminda qolmaydi.
 *
 * ⚠️ VEKTOR (embedding) ISHLATILMAYDI va bu ONGLI qaror. Embedding har
 * kitob uchun yuzlab qo'shimcha pullik so'rov degani va u ASOSIY
 * provayderga bog'lanib qolardi — zaxira provayderda (`aiProvider`) esa
 * embedding modeli bo'lmasligi mumkin, ya'ni "zaxira bilinmasin" va'dasi
 * buzilardi. Diagnostikada mavzular rejasi odatda KITOBNING O'Z
 * mundarijasidan olinadi, ya'ni mavzu nomi kitob matnida deyarli so'zma-so'z
 * uchraydi — leksik qidiruv bu holatda aniqroq ham, tushunarliroq ham:
 * nega aynan shu parcha tanlanganini ekranda ko'rsatib berish mumkin.
 *
 * ⚠️ APOSTROF TASHLANADI. `o'` va `g'` o'zbek tilining alohida harflari,
 * lekin fayllarda ular yetti xil belgi bilan yoziladi (`'`, `ʻ`, `ʼ`, `‘`,
 * `’`, `` ` ``, `´`). Ikki tomonda ham tashlab yuborish solishtirishni shu
 * farqdan XOLI qiladi: "o'rin", "oʻrin" va "orin" bitta kalitga tushadi.
 */

/**
 * Qo'shimcha (suffiks) farqiga chidamlilik uchun eng qisqa moslik.
 *
 * ⚠️ O'zbek tili agglyutinativ: "son" → "sonlar" → "sonlarning". To'liq
 * tenglik talab qilinsa, mavzu nomi ("Butun sonlar") kitob matnidagi
 * "butun sonlarni" bilan mos kelmasdi. Shu sababli 4 belgidan uzun so'zlar
 * PREFIKS bo'yicha ham solishtiriladi — ikki tomonga: qaysi biri uzun
 * bo'lsa, qisqasi uning boshi bo'lishi yetarli.
 *
 * ⚠️ 4 dan qisqa so'zlar FAQAT aynan teng bo'lganda mos keladi: "bir"
 * prefiksi "birlashma", "birikma", "birinchi" ni ham tutib, ballni ma'nosiz
 * qilardi.
 */
const MIN_PREFIX = 4;

/**
 * Qidiruvda hisobga olinmaydigan so'zlar (uz / ru / en).
 *
 * ⚠️ Ro'yxatga "mavzu", "dars", "bob", "sinf" kabi STRUKTURA so'zlari ham
 * kirgan: ular mavzu nomlarida ham, kitobning har betida ham uchraydi,
 * ya'ni hech narsani ajratmaydi — lekin ballni ko'tarib, butunlay boshqa
 * bo'lakni "mos" qilib qo'yardi.
 */
const STOPWORDS = new Set([
  // o'zbek (apostrofsiz yozilgan — `normalizeForMatch` bilan AYNI shaklda)
  "va", "bilan", "uchun", "bu", "shu", "osha", "ham", "yoki", "lekin", "ammo",
  "biz", "siz", "ular", "men", "sen", "har", "qanday", "qancha", "nima",
  "kerak", "mumkin", "bolsa", "boladi", "edi", "emas", "yoq", "bor", "deb",
  "dan", "ga", "ning", "ni", "da", "ta", "gi", "ki",
  "mavzu", "mavzular", "dars", "darslar", "bob", "paragraf", "sinf", "qism",
  "bolim", "mashq", "topshiriq", "jadval", "rasm", "bet",
  // rus
  "и", "в", "на", "с", "по", "для", "это", "как", "что", "не", "или", "но",
  "из", "от", "до", "за", "то", "же", "бы", "он", "она", "они", "мы", "вы",
  "тема", "темы", "урок", "глава", "параграф", "класс", "раздел", "часть",
  // ingliz
  "the", "an", "and", "or", "but", "of", "in", "on", "at", "to", "for",
  "with", "is", "are", "was", "were", "be", "this", "that", "it", "as", "by",
  "from", "unit", "lesson", "chapter", "topic", "grade", "part", "exercise",
]);

/**
 * Solishtirish uchun matnni normallashtiradi.
 *
 * ⚠️ `diagnostic.helpers.js` dagi `normalizeText` DAN FARQ QILADI va u
 * almashtirilmaydi: o'sha funksiya savol matnlarini TAKROR uchun
 * solishtiradi (apostrof saqlanadi, tinish belgilari qoladi), bu yerda esa
 * qidiruv kaliti kerak — tinish belgisi, apostrof va harf bo'lmagan hamma
 * narsa ajratgichga aylanadi.
 *
 * @param {unknown} value
 * @returns {string}
 */
function normalizeForMatch(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[‘’ʻʼ'`´ʹ]/g, "")
    // `\p{L}` kirill va lotin harflarini BIRGA oladi, ya'ni rus kitobi
    // uchun alohida yo'l yozish kerak emas.
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normallashtirilgan matnni so'zlarga ajratadi.
 *
 * @param {unknown} value
 * @param {{keepStopwords?: boolean}} [options]
 * @returns {string[]}
 */
function tokenize(value, { keepStopwords = false } = {}) {
  const normalized = normalizeForMatch(value);
  if (!normalized) return [];
  return normalized
    .split(" ")
    .filter((token) => token.length >= 2 && (keepStopwords || !STOPWORDS.has(token)));
}

/** Sarlavha deb tanilishi uchun qatorning eng katta uzunligi. */
const HEADING_MAX_CHARS = 90;

/**
 * "12.", "12-mavzu", "§12", "1.2.3", "Bob 4", "Unit 7" ko'rinishidagi boshlanish.
 *
 * ⚠️ Faqat shu naqsh va KATTA SHRIFT sarlavha deb qabul qilinadi. Qolgan
 * qisqa qatorlarni sarlavha deb olish (rasm izohi, jadval katagi, bet
 * kolontituli) mavzuni topishdagi eng kuchli signalni shovqinga aylantirardi.
 *
 * ⚠️ KALIT SO'ZLAR BITTA JOYDA (`HEADING_WORDS`): PDF matn qatlami ham,
 * skaner qilingan betni tanish (OCR) ham shu ro'yxatni ishlatadi — ikki
 * nusxa bo'lsa, bir xil kitob ikki yo'lda ikki xil bo'laklanardi.
 *
 * ⚠️ `\b` EMAS, `(?!\p{L})`: JS'da `\b` hatto `u` bayrog'i bilan ham faqat
 * ASCII harflarni "so'z" deb biladi, ya'ni "Глава 3" HECH QACHON mos
 * kelmasdi — rus darsligida bob sarlavhalari jimgina tanilmay qolgan edi
 * (2026-12-04 da topildi).
 */
const HEADING_WORDS = "bob|mavzu|dars|unit|lesson|chapter|глава|тема|урок";
const HEADING_PREFIX = new RegExp(
  `^(?:§\\s*\\d+|\\d+(?:[.\\-)]\\d+)*\\s*[.\\-)]?\\s|\\d+\\s*-\\s*\\p{L}+|(?:${HEADING_WORDS})(?!\\p{L}))`,
  "iu",
);

/**
 * QATTIQROQ SARLAVHA NAQSHI — faqat kalit so'z VA RAQAM: "Unit 4",
 * "Lesson 2", "3-bob", "12-mavzu", "§5", "Глава 3", "Unit4" (OCR bo'shliqni
 * yutib yuboradi).
 *
 * ⚠️ SKANER QILINGAN BET UCHUN (`bookOcr.helpers.js`): u yerda shrift
 * o'lchami yo'q, qator balandligi esa ishonchsiz (o'lchangan — oddiy
 * qatorlar 1.3–3× baland chiqdi), shuning uchun sarlavhaning YAGONA
 * belgisi shu. Raqamsiz kalit ("Bob and Sue") va mashq raqami
 * ("4 Listen and complete") sarlavha EMAS.
 */
const HEADING_KEYWORD = new RegExp(
  `^(?:§\\s*\\d+|\\d+\\s*-\\s*(?:${HEADING_WORDS})(?!\\p{L})|(?:${HEADING_WORDS})\\s*(?:\\d+|[IVX]+(?!\\p{L})))`,
  "iu",
);

/**
 * BET HAVOLALARI — mundarija va ko'rsatkichning TUZILMAVIY belgisi.
 *
 * "p8", "pp. 12", "стр. 5", "12-bet", "14-sahifa" va nuqtali qator
 * ("Kasr sonlar ......... 23"). Oddiy matnda ular bir-ikkita uchraydi
 * ("Grammar reference p14"), mundarijada esa har qatorda.
 *
 * ⚠️ ODDIY RAQAMLAR SANALMAYDI: matematika kitobining mazmunli beti raqamga
 * to'la — uni "mundarija" deb jazolash eng kerakli parchani o'chirardi.
 *
 * ⚠️ `\b` EMAS (`HEADING_PREFIX` dagi AYNI sabab): kirillcha "стр" uchun
 * `\b` ishlamaydi.
 */
const PAGE_REF_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:p|pp|pg|bet|sah|стр)\.?\s?\d{1,3}(?!\p{N})/giu,
  /(?<!\p{N})\d{1,3}\s?-\s?(?:bet|sahifa)(?!\p{L})/giu,
  /(?:\.{3,}|…+|·{3,}|_{3,})\s*\d{1,3}(?!\p{N})/gu,
];

/** Matndagi bet havolalari soni. */
function countPageRefs(value) {
  const text = String(value ?? "");
  let hits = 0;
  for (const pattern of PAGE_REF_PATTERNS) {
    const found = text.match(pattern);
    if (found) hits += found.length;
  }
  return hits;
}

/** Matndagi harflar soni — "mazmunli matn" o'lchovi. */
function letterCount(value) {
  const hits = String(value ?? "").match(/\p{L}/gu);
  return hits ? hits.length : 0;
}

/* ═══════════════════════════════════════════════════════════════
   BO'LAKLARGA AJRATISH
   ═══════════════════════════════════════════════════════════════ */

/** Bo'lakning maqsadli va eng katta uzunligi (belgi). */
const CHUNK_TARGET_CHARS = 1200;
const CHUNK_MAX_CHARS = 1900;
/** Shundan qisqa bo'lak alohida saqlanmaydi — keyingisiga qo'shiladi. */
const CHUNK_MIN_CHARS = 180;
/** Shundan kam harf bo'lsa bo'lak umuman yozilmaydi (raqamlar jadvali, bet raqami). */
const CHUNK_MIN_LETTERS = 40;

/** Uzun abzasni GAP chegarasida bo'ladi (chegara bo'lmasa — bo'shliqda). */
function splitLongParagraph(paragraph) {
  const sentences = paragraph.match(/[^.!?…]+[.!?…]*\s*/gu) || [paragraph];
  const parts = [];
  let current = "";

  for (const sentence of sentences) {
    let piece = sentence;
    // Gapning O'ZI ham chegaradan uzun bo'lsa (tinish belgisi yo'q matn) —
    // oxirgi bo'shliqda kesiladi, SO'Z O'RTASIDA emas: kesilgan so'z ham
    // qidiruvda, ham promptda zarar qiladi.
    while (piece.length > CHUNK_MAX_CHARS) {
      const window = piece.slice(0, CHUNK_MAX_CHARS);
      const cut = window.lastIndexOf(" ");
      const head = cut > CHUNK_MAX_CHARS / 2 ? window.slice(0, cut) : window;
      parts.push(head.trim());
      piece = piece.slice(head.length);
    }
    if (current && current.length + piece.length > CHUNK_TARGET_CHARS) {
      parts.push(current.trim());
      current = "";
    }
    current += piece;
  }
  if (current.trim()) parts.push(current.trim());
  return parts.filter(Boolean);
}

/**
 * Bitta matn blokini bo'laklarga bo'ladi — ABZAS chegarasida.
 *
 * @param {unknown} text
 * @returns {string[]}
 */
function splitIntoPieces(text) {
  const paragraphs = String(text ?? "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const pieces = [];
  let current = "";

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) pieces.push(trimmed);
    current = "";
  };

  for (const paragraph of paragraphs) {
    // Juda uzun abzas (PDF'da butun bet bitta abzas bo'lishi mumkin).
    const parts =
      paragraph.length <= CHUNK_MAX_CHARS ? [paragraph] : splitLongParagraph(paragraph);

    for (const part of parts) {
      if (current && current.length + part.length + 1 > CHUNK_TARGET_CHARS) flush();
      current = current ? `${current}\n${part}` : part;
      if (current.length >= CHUNK_TARGET_CHARS) flush();
    }
  }
  flush();

  return pieces;
}

/**
 * O'QILGAN BLOKLARNI BO'LAKLARGA AJRATADI.
 *
 * Kirish — fayl o'quvchining natijasi: `[{ page?, heading?, text }]`
 * (PDF'da bet, Word'da sarlavha ostidagi matn, Excel'da varaq).
 *
 * ⚠️ USTMA-UST TUSHISH (overlap) QO'SHILMAYDI: u omborni va promptni
 * takroriy matn bilan to'ldiradi. Uzilib qolgan mazmun o'rniga QO'SHNI
 * BO'LAK olinadi (`subjectBookGrounding.service.js` → sarlavha topilganda
 * undan keyingi bo'lak ham qo'shiladi), ya'ni "sarlavha topildi, mazmuni
 * keyingi bo'lakda" holati baribir yopiladi.
 *
 * @param {Array<{page?: number|null, heading?: string|null, text: string}>} blocks
 * @param {{maxChunks?: number, maxChars?: number}} [limits]
 * @returns {{chunks: Array<{index: number, page: number|null, heading: string|null, text: string}>, charCount: number, truncated: boolean}}
 */
function buildChunks(blocks, { maxChunks = Infinity, maxChars = Infinity } = {}) {
  const chunks = [];
  let charCount = 0;
  let truncated = false;
  /** Qisqa bo'lak keyingisiga qo'shilishi uchun navbatda turadi. */
  let carry = null;

  /** @returns {boolean} chegaraga yetilmagan bo'lsa `true` */
  const push = (piece, page, heading) => {
    if (chunks.length >= maxChunks || charCount >= maxChars) {
      truncated = true;
      return false;
    }
    chunks.push({
      index: chunks.length,
      page: Number.isFinite(page) ? page : null,
      heading: heading || null,
      text: piece,
    });
    charCount += piece.length;
    return true;
  };

  const flushCarry = () => {
    if (!carry) return true;
    const pending = carry;
    carry = null;
    if (letterCount(pending.text) < CHUNK_MIN_LETTERS) return true;
    return push(pending.text, pending.page, pending.heading);
  };

  for (const block of Array.isArray(blocks) ? blocks : []) {
    const page = Number.isFinite(block?.page) ? block.page : null;
    const heading =
      typeof block?.heading === "string" ? block.heading.trim() || null : null;

    for (const piece of splitIntoPieces(block?.text)) {
      // ⚠️ Qisqa bo'lak TASHLANMAYDI, keyingisiga QO'SHILADI: PDF'da
      // sarlavha ko'pincha o'z abzasida yolg'iz turadi va uni tashlab
      // yuborish aynan eng qimmatli signalni yo'qotardi.
      const joinable = carry && carry.heading === heading;
      const text = joinable ? `${carry.text}\n${piece}` : piece;
      const pieceHeading = joinable ? carry.heading : heading;
      const piecePage = joinable ? carry.page : page;

      // Qo'shib bo'lmasa (sarlavha boshqa) — qoldiq o'z holida yoziladi.
      if (carry && !joinable && !flushCarry()) {
        return { chunks, charCount, truncated: true };
      }
      carry = null;

      if (text.length < CHUNK_MIN_CHARS) {
        carry = { text, heading: pieceHeading, page: piecePage };
        continue;
      }
      if (letterCount(text) < CHUNK_MIN_LETTERS) continue;
      if (!push(text, piecePage, pieceHeading)) {
        return { chunks, charCount, truncated: true };
      }
    }

    // Blok tugadi — qoldiq keyingi blokning matni bilan qo'shilib ketmasin.
    if (!flushCarry()) return { chunks, charCount, truncated: true };
  }

  flushCarry();
  return { chunks, charCount, truncated };
}

/* ═══════════════════════════════════════════════════════════════
   MAVZUNI TOPISH
   ═══════════════════════════════════════════════════════════════ */

/**
 * Bo'lakning qidiruv indeksi: so'zlar jadvali + 4 belgili prefikslar.
 *
 * ⚠️ Prefiks jadvali chidamlilikni O(1) qiladi: har so'rov so'zi uchun
 * bo'lakning hamma so'zini aylanib chiqish kerak emas — 800 bo'lakli kitob
 * va 8 mavzuli paket uchun bu farq sezilarli.
 *
 * @param {{page?: number|null, heading?: string|null, text: string}} chunk
 */
function indexChunk(chunk) {
  const headingTokens = tokenize(chunk?.heading || "");
  const textTokens = tokenize(chunk?.text || "");

  const counts = new Map();
  for (const token of textTokens) counts.set(token, (counts.get(token) || 0) + 1);
  // Sarlavha so'zlari ham bo'lakda haqiqatan bor, shuning uchun umumiy
  // jadvalga kiradi; alohida to'plam esa sarlavha MOSLIGINI tekshirish
  // uchun saqlanadi (eng kuchli signal).
  for (const token of headingTokens) counts.set(token, (counts.get(token) || 0) + 1);

  const byPrefix = new Map();
  for (const token of counts.keys()) {
    if (token.length < MIN_PREFIX) continue;
    const prefix = token.slice(0, MIN_PREFIX);
    let bucket = byPrefix.get(prefix);
    if (!bucket) byPrefix.set(prefix, (bucket = []));
    bucket.push(token);
  }

  return {
    chunk,
    counts,
    byPrefix,
    headingTokens: new Set(headingTokens),
    normalizedText: normalizeForMatch(`${chunk?.heading || ""} ${chunk?.text || ""}`),
    normalizedHeading: normalizeForMatch(chunk?.heading || ""),
    letters: letterCount(chunk?.text),
    // Normallashtirishdan OLDIN: nuqtali qator va "p8" shakli unda yo'qoladi.
    pageRefs: countPageRefs(chunk?.text),
  };
}

/**
 * Bo'laklar ro'yxatidan korpus indeksi (`df` jadvali bilan).
 *
 * @param {Array} chunks
 */
function buildCorpusIndex(chunks) {
  const entries = (Array.isArray(chunks) ? chunks : []).map(indexChunk);
  const df = new Map();
  for (const entry of entries) {
    for (const token of entry.counts.keys()) df.set(token, (df.get(token) || 0) + 1);
  }
  return { entries, df, total: entries.length };
}

/**
 * Kam uchraydigan so'z ko'proq vazn oladi.
 *
 * ⚠️ Busiz butun kitobda uchraydigan so'z ("son", "formula") mavzu nomidagi
 * noyob so'zni bosib ketardi va qidiruv har doim bitta-ikkita betni
 * ko'rsatardi.
 */
function idf(index, token) {
  const df = index.df.get(token) || 0;
  return Math.log(1 + (index.total + 1) / (df + 1));
}

/**
 * Bo'lakda so'z bormi — aynan yoki qo'shimcha farqi bilan.
 *
 * @returns {number} topilgan so'zning takrorlanish soni (0 — yo'q)
 */
function lookup(entry, token) {
  const exact = entry.counts.get(token);
  if (exact) return exact;
  if (token.length < MIN_PREFIX) return 0;

  const bucket = entry.byPrefix.get(token.slice(0, MIN_PREFIX));
  if (!bucket) return 0;
  let best = 0;
  for (const candidate of bucket) {
    if (candidate.startsWith(token) || token.startsWith(candidate)) {
      best = Math.max(best, entry.counts.get(candidate) || 0);
    }
  }
  return best;
}

/**
 * MAVZUDAN QIDIRUV SO'ROVI YASAYDI.
 *
 * ⚠️ MAVZU NOMI va MAZMUNI BIR XIL VAZN OLMAYDI. Nom — mavzuning kaliti
 * (u kitobda sarlavha bo'lib turadi), "nimalar o'rgatiladi" esa ko'pincha
 * umumiy so'zlardan iborat ("o'quvchi tushunadi, mustahkamlaydi"). Teng
 * vazn berilsa, mazmunning umumiy so'zlari butun kitobga mos kelib,
 * mavzuni topishni buzardi.
 *
 * @param {{name?: string, description?: string|null}} topic
 */
function buildTopicQuery(topic) {
  const nameTokens = [...new Set(tokenize(topic?.name || ""))];
  const nameSet = new Set(nameTokens);
  const descTokens = [...new Set(tokenize(topic?.description || ""))].filter(
    (token) => !nameSet.has(token),
  );

  const phrase = normalizeForMatch(topic?.name || "");
  return {
    nameTokens,
    descTokens,
    /**
     * Nom bo'yicha SO'ZMA-SO'Z qidirish uchun (mundarija mosligi). Bitta
     * so'zli yoki juda qisqa nom uchun yozilmaydi: u allaqachon so'zlar
     * bo'yicha hisoblangan va qo'shimcha bonus ballni ikki marta berardi.
     */
    phrase: phrase.split(" ").length >= 2 && phrase.length >= 8 ? phrase : null,
  };
}

/** So'rovdagi NOM so'zlarining umumiy vazni — qamrovni o'lchash uchun. */
function queryWeight(index, query) {
  return query.nameTokens.reduce((sum, token) => sum + idf(index, token), 0);
}

const DESC_WEIGHT = 0.25;
const HEADING_MULTIPLIER = 2.5;
const PHRASE_BONUS = 0.6;

/**
 * BITTA BO'LAKNI BITTA MAVZUGA SOLISHTIRADI.
 *
 * `coverage` — mavzu nomining qancha qismi (vazn bo'yicha) bo'lakda
 * topilgani. Chaqiruvchi aynan shunga qarab "kitobdan foydalanamizmi"
 * degan qarorni qabul qiladi: YARIM mos kelgan parcha kitobsiz
 * yozishdan BATTAR, chunki model unga ishonib boshqa mavzudan savol
 * tuzardi.
 *
 * @returns {{score: number, coverage: number, viaHeading: boolean, viaPhrase: boolean}}
 */
function scoreChunk(entry, query, index) {
  let score = 0;
  let matchedWeight = 0;

  for (const token of query.nameTokens) {
    const tf = lookup(entry, token);
    if (!tf) continue;
    const weight = idf(index, token);
    matchedWeight += weight;
    score += weight * (1 + Math.log(tf));
  }
  for (const token of query.descTokens) {
    const tf = lookup(entry, token);
    if (!tf) continue;
    score += DESC_WEIGHT * idf(index, token) * (1 + Math.log(tf));
  }

  const total = queryWeight(index, query);
  const coverage = total > 0 ? matchedWeight / total : 0;

  const viaPhrase = Boolean(query.phrase && entry.normalizedText.includes(query.phrase));
  if (viaPhrase) score += PHRASE_BONUS * total;

  // ⚠️ SARLAVHA MOSLIGI — ENG KUCHLI SIGNAL: darslikda mavzu nomi aynan
  // sarlavha bo'lib turadi va undan keyin mavzuning MAZMUNI keladi.
  const viaHeading = Boolean(
    entry.normalizedHeading &&
      query.nameTokens.length > 0 &&
      ((query.phrase && entry.normalizedHeading.includes(query.phrase)) ||
        query.nameTokens.every((token) => entry.headingTokens.has(token))),
  );
  if (viaHeading) score *= HEADING_MULTIPLIER;

  return { score, coverage, viaHeading, viaPhrase };
}

module.exports = {
  MIN_PREFIX,
  STOPWORDS,
  CHUNK_TARGET_CHARS,
  CHUNK_MAX_CHARS,
  CHUNK_MIN_CHARS,
  CHUNK_MIN_LETTERS,
  DESC_WEIGHT,
  HEADING_MULTIPLIER,
  PHRASE_BONUS,
  HEADING_MAX_CHARS,
  HEADING_PREFIX,
  HEADING_KEYWORD,
  normalizeForMatch,
  tokenize,
  letterCount,
  countPageRefs,
  splitLongParagraph,
  splitIntoPieces,
  buildChunks,
  indexChunk,
  buildCorpusIndex,
  idf,
  lookup,
  buildTopicQuery,
  queryWeight,
  scoreChunk,
};
