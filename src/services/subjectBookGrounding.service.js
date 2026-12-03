/**
 * KITOBDAN MAVZUGA PARCHA TOPISH — "KITOB BOR BO'LSA, SAVOL KITOBDAN".
 *
 * Bu — modulning YADROSI va qaror BITTA shu yerda: AI savol yozishdan
 * oldin har mavzu uchun kitobdan parcha izlanadi; topilsa promptga AYNAN
 * o'sha matn beriladi, topilmasa mavzu "kitobsiz" deb belgilanadi va
 * avvalgidek modelning umumiy bilimi bilan yoziladi.
 *
 * ⚠️ IKKINCHI NUSXA YOZILMAYDI. Savol yozadigan uchta yo'l bor
 * (`diagnosticTest` → sinf testi, `diagnosticStudentTest` → har o'quvchiga
 * o'z savollari, `_replacementFor` → bitta savolni almashtirish) va
 * ularning hammasi `diagnosticAiQuestion.service.js` orqali o'tadi, u esa
 * shu servisni chaqiradi. Grounding chaqiruvchilarga tarqatilsa, keyin
 * qo'shilgan to'rtinchi yo'l uni jimgina chetlab o'tardi — "kitob bor
 * bo'lsa kitobdan" kafolati aynan shunda yo'qolardi (`coinBlock.service.js`
 * dagi "darvoza bitta joyda" mulohazasi bilan AYNI).
 *
 * ⚠️ MAVZU ↔ BO'LAK BOG'LANISHI SAQLANMAYDI, HAR SAFAR HISOBLANADI.
 * Mavzular fayli qayta yuklanganda `topics` qatorlari o'chirilib qayta
 * yoziladi (`topic.service.js`), ya'ni na `topicId`, na `order` barqaror.
 * Saqlangan bog'lanish jimgina boshqa mavzuga ko'chib ketardi va kitobdan
 * BOSHQA MAVZUNING matni ketardi — bu esa xato savoldan ham yomon, chunki
 * natija "kitobga asoslangan" bo'lib ishonchli ko'rinadi.
 *
 * ⚠️ YARIM MOSLIK — KITOBSIZDAN BATTAR. Mavzu nomining yarmi ham
 * topilmagan parcha promptga BERILMAYDI. Chegara — `MIN_COVERAGE` va
 * `MIN_SCORE`.
 *
 * ⚠️ BIR NECHTA MANBA BIRGA ISHLATILADI, LEKIN BITTA MAVZUGA BITTASI.
 * Fanga nechta darslik va test yuklangan bo'lsa, hammasi korpusga kiradi
 * (yangi fayl eskisini almashtirmaydi) va har mavzu uchun eng mos
 * kelgani tanlanadi. Bitta mavzuga ikki manbaning parchasini qo'shib
 * berish "qaysi kitobdan" degan savolni javobsiz qoldirardi va manbalar
 * bir-biriga zid ta'rif bergan holatda tanlovni MODELGA topshirardi.
 *
 * ⚠️ TARTIB: AVVAL KITOB, KEYIN TEST (biznes qarori, 2026-12-03). Darslik
 * mavzuni TUSHUNTIRADI, test esa faqat savollardan iborat — ikkisi teng
 * ko'rilsa, qisqa test varag'i darslikning to'liq bo'limini ball bo'yicha
 * bosib ketishi mumkin edi ("birinchi o'rinda kitobdagi ma'lumot" qoidasi
 * aynan shunda buzilardi). Test mavzuga KITOBDAN parcha topilmaganda
 * ishlatiladi va u kitob bilan AYNI ishonch darvozasidan o'tadi.
 */

const prisma = require("../config/prisma");
const logger = require("../utils/logger");
const {
  buildCorpusIndex,
  buildTopicQuery,
  scoreChunk,
  letterCount,
} = require("../helpers/bookText.helpers");

/** Bitta fan + til uchun xotiraga olinadigan eng ko'p bo'lak. */
const MAX_CHUNKS_LOADED = 6000;

/**
 * Mavzu nomining qancha qismi parchada topilishi SHART.
 *
 * ⚠️ So'zma-so'z moslik (`viaPhrase`) bu chegarani chetlab o'tadi: "Nyuton
 * qonunlari" iborasi aynan topilgan bo'lsa, qamrov allaqachon to'liq.
 */
const MIN_COVERAGE = 0.5;

/** Shundan past ball — shovqin (tasodifiy umumiy so'zlar mosligi). */
const MIN_SCORE = 0.8;

/** Asosiy parchada kamida shuncha harf bo'lishi kerak. */
const MIN_PRIMARY_LETTERS = 120;

/** Bitta mavzuga beriladigan parchalar soni va belgilar chegarasi. */
const MAX_CHUNKS_PER_TOPIC = 3;
const MAX_CHARS_PER_TOPIC = 3200;

/**
 * MUNDARIJA JAZOSI — bitta bo'lakda shuncha mavzu nomi uchrasa, u mazmun
 * emas, RO'YXAT deb hisoblanadi.
 *
 * ⚠️ Nima uchun kerak: darslikning mundarija beti HAR BIR mavzu nomini o'z
 * ichiga oladi, ya'ni leksik qidiruvda u deyarli har mavzu uchun eng yuqori
 * ball oladi — lekin undan savol tuzib bo'lmaydi (faqat sarlavhalar va bet
 * raqamlari). Jazo tuzilmaga (nuqtalar, bet raqami) qaramaydi, faqat
 * "ro'yxatdagi nomlar soni" ni sanaydi: bu naqsh mundarija qanday
 * formatlanganiga bog'liq emas.
 */
const TOC_PHRASE_LIMIT = 4;
const TOC_PENALTY = 0.2;

/**
 * KO'NIKMA → MANBA TURLARINING TARTIBI (biznes qarori, 2026-12-03).
 *
 * ⚠️ TARTIB MA'NOLI: ro'yxatdagi birinchi tur birinchi sinaladi va u
 * ishonch darvozasidan o'tsa, keyingilariga umuman qaralmaydi.
 *
 * ⚠️ READING UCHUN AVVAL `reading` MANBASI: o'qish matnlari to'plami aynan
 * shu ish uchun yuklangan va undagi parchalar tugal matn bo'ladi. Oddiy
 * kitob ikkinchi o'rinda — uning matni qoida va mashqlar bilan aralash.
 *
 * ⚠️ "DARSLIK" va "TEST" AJRATILMAYDI (2026-12-03): hammasi `book` va
 * matn ichida tushuntirish bormi yoki tayyor savollarmi — buni MODEL
 * o'zi ajratadi (`diagnosticAiQuestion.service.js` dagi prompt ikkala
 * holatni ham qamraydi).
 */
const KIND_PRIORITY = Object.freeze({
  general: ["book"],
  reading: ["reading", "book"],
  writing: ["writing", "book"],
});

/**
 * QO'SHIMCHA PARCHA ENG MOS PARCHANING YONIDAN olinadi.
 *
 * ⚠️ Nima uchun: darslikda bitta mavzuning matni KETMA-KET bo'laklarda
 * yotadi. Masofa cheklanmasa, kitobning boshqa yeridagi (mundarija, test
 * javoblari, ko'rsatkich) qatorlar ham "mos" bo'lib qo'shilardi va promptning
 * yarmi shovqin bilan to'lardi. Mundarija jazosi (`TOC_PENALTY`) buni faqat
 * mavzular KO'P bo'lganda ushlaydi; yaqinlik sharti esa har holatda ishlaydi.
 */
const MAX_NEIGHBOR_DISTANCE = 4;

/* ═══════════════════════════════════════════════════════════════
   KORPUS
   ═══════════════════════════════════════════════════════════════ */

/**
 * Savol yozish seansi uchun kesh.
 *
 * ⚠️ MODUL DARAJASIDA KESH YO'Q va bu ataylab: tizim ko'p filialli
 * (`config/prisma.js` — Proxy), ya'ni global keshdagi bo'laklar boshqa
 * filialning savoliga tushib ketishi mumkin edi. Kesh har yig'ishda
 * chaqiruvchi tomonidan yaratiladi va o'sha yig'ish bilan birga o'ladi —
 * `seenText` va `budget` bilan AYNI naqsh.
 */
function createCache() {
  return { corpora: new Map() };
}

/** Kitob shu qator uchun yaroqlimi (sinf shartini hisobga olib). */
function _matchesGrade(book, grade) {
  if (book.grade === null || book.grade === undefined) return true;
  if (grade === null || grade === undefined) return true;
  return Number(book.grade) === Number(grade);
}

/**
 * FAN + TIL UCHUN KITOB KORPUSINI O'QIYDI.
 *
 * ⚠️ FAQAT `ready` VA `isActive`: yarim o'qilgan kitob mavzuga tasodifiy
 * parcha berardi, arxivlangani esa admin ONGLI ravishda chiqarib qo'ygan
 * manba.
 */
async function _loadCorpus(subjectId, language) {
  const books = await prisma.subjectBook.findMany({
    where: { subjectId, language, status: "ready", isActive: true },
    select: {
      id: true,
      title: true,
      grade: true,
      kind: true,
      fileFormat: true,
      chunkCount: true,
    },
    orderBy: { createdAt: "asc" },
  });
  if (!books.length) return { books: [], chunks: [], index: null };

  const chunks = await prisma.subjectBookChunk.findMany({
    where: { bookId: { in: books.map((book) => book.id) } },
    select: { id: true, bookId: true, index: true, page: true, heading: true, text: true },
    orderBy: [{ bookId: "asc" }, { index: "asc" }],
    take: MAX_CHUNKS_LOADED,
  });

  return { books, chunks, index: null };
}

/** Bo'laklardan indeks va yordamchi jadvallar quradi. */
function _withIndex(books, chunks) {
  if (!chunks.length) return { books, chunks, index: null };
  return {
    books,
    chunks,
    index: buildCorpusIndex(chunks),
    byKey: new Map(chunks.map((chunk) => [`${chunk.bookId}::${chunk.index}`, chunk])),
    bookById: new Map(books.map((book) => [book.id, book])),
  };
}

/**
 * Korpusni (indeksi bilan) keshdan oladi yoki o'qiydi.
 *
 * @param {{corpora: Map}} cache
 */
async function getCorpus(subjectId, language, cache = createCache()) {
  const key = `${subjectId}::${language}`;
  if (cache.corpora.has(key)) return cache.corpora.get(key);

  const loaded = await _loadCorpus(subjectId, language);
  const corpus = _withIndex(loaded.books, loaded.chunks);
  cache.corpora.set(key, corpus);
  return corpus;
}

/** Korpusni ruxsat etilgan kitoblar bilan cheklaydi (indeks qaytadan quriladi). */
function _narrow(corpus, allowed) {
  return _withIndex(
    corpus.books.filter((book) => allowed.has(book.id)),
    corpus.chunks.filter((chunk) => allowed.has(chunk.bookId)),
  );
}

/* ═══════════════════════════════════════════════════════════════
   MAVZULARGA PARCHA TANLASH
   ═══════════════════════════════════════════════════════════════ */

/**
 * Har bo'lak nechta mavzu nomini o'z ichiga olgani — mundarijani ushlash
 * uchun (yuqoridagi `TOC_PHRASE_LIMIT` izohi).
 */
function _countTopicPhrases(index, queries) {
  const counts = new Array(index.entries.length).fill(0);
  const phrases = queries.map((query) => query.phrase).filter(Boolean);
  // Mavzular kam bo'lsa "ro'yxat" degan xulosa chiqarib bo'lmaydi: 3 ta
  // mavzu nomi bitta bo'lakda uchrashi mazmunli matnda ham odatiy hol.
  if (phrases.length < TOC_PHRASE_LIMIT) return counts;

  index.entries.forEach((entry, position) => {
    let hits = 0;
    for (const phrase of phrases) {
      if (entry.normalizedText.includes(phrase)) hits += 1;
      if (hits >= TOC_PHRASE_LIMIT) break;
    }
    counts[position] = hits;
  });
  return counts;
}

/**
 * BITTA MAVZU UCHUN PARCHALARNI TANLAYDI.
 *
 * @returns {{grounded: boolean, bookId: string|null, excerpts: Array, reason?: string}}
 */
function _pickForTopic({ corpus, query, tocHits }) {
  const { index } = corpus;
  if (!index || !query.nameTokens.length) {
    return { grounded: false, bookId: null, excerpts: [], reason: "no-query" };
  }

  const scored = [];
  index.entries.forEach((entry, position) => {
    const result = scoreChunk(entry, query, index);
    if (result.score <= 0) return;
    // Mundarija beti — ro'yxat, mazmun emas.
    const penalty = tocHits[position] >= TOC_PHRASE_LIMIT ? TOC_PENALTY : 1;
    scored.push({ entry, ...result, score: result.score * penalty });
  });

  if (!scored.length) {
    return { grounded: false, bookId: null, excerpts: [], reason: "not-found" };
  }

  scored.sort((a, b) => b.score - a.score);

  // ── ISHONCH DARVOZASI ──
  const passing = scored.filter(
    (hit) =>
      (hit.coverage >= MIN_COVERAGE || hit.viaPhrase) &&
      hit.score >= MIN_SCORE &&
      hit.entry.letters >= MIN_PRIMARY_LETTERS,
  );
  if (!passing.length) {
    return { grounded: false, bookId: null, excerpts: [], reason: "weak-match" };
  }

  /**
   * ⚠️ SARLAVHASI MAVZU NOMIGA ENG YAQIN BO'LAK YUTADI, eng yuqori ballli
   * EMAS.
   *
   * Sabab: darslikda bitta mavzu nomi bir necha joyda sarlavha bo'ladi —
   * "Kasr sonlar" (dars matni), "Mashqlar: kasr sonlar", "Javoblar: kasr
   * sonlar". Oxirgi ikkisida mavzu nomi ZICHROQ uchraydi (qisqa matnda
   * ko'p marta), ya'ni ball bo'yicha ular DARS MATNINI bosib ketadi va
   * model javoblar kalitidan savol "tuzadi".
   *
   * ⚠️ So'z ro'yxati ("javoblar", "mashqlar", "test") ISHLATILMAYDI: u
   * tilga va kitobning uslubiga bog'lanib qolardi (`education.md` §10
   * dagi "moslash taxmin qilmaydi" doktrinasi). "Sarlavhada qancha
   * QO'SHIMCHA so'z bor" o'lchovi esa tilga bog'liq emas.
   */
  const headingExtra = (hit) =>
    hit.viaHeading
      ? Math.max(0, hit.entry.headingTokens.size - query.nameTokens.length)
      : Number.MAX_SAFE_INTEGER;

  const best = passing.reduce((current, hit) => {
    const a = headingExtra(current);
    const b = headingExtra(hit);
    if (a !== b) return b < a ? hit : current;
    return hit.score > current.score ? hit : current;
  }, passing[0]);

  /**
   * ⚠️ KITOB BITTA BO'LADI. Ikki xil kitobning parchasini bitta mavzuga
   * qo'shib berish "qaysi kitobdan" degan savolni javobsiz qoldirardi va
   * kitoblar bir-biriga zid ta'rif bergan holatda tanlovni modelga
   * topshirardi.
   */
  const bookId = best.entry.chunk.bookId;
  const picked = [best.entry.chunk];
  const seen = new Set([`${bookId}::${best.entry.chunk.index}`]);

  const add = (chunk) => {
    if (!chunk) return;
    const key = `${chunk.bookId}::${chunk.index}`;
    if (seen.has(key) || picked.length >= MAX_CHUNKS_PER_TOPIC) return;
    seen.add(key);
    picked.push(chunk);
  };

  // ⚠️ Sarlavha yoki ibora topilgan bo'lsa — KEYINGI bo'lak ham olinadi:
  // darslikda sarlavhadan keyin mavzuning MAZMUNI keladi, ya'ni eng
  // qimmatli matn aynan undan keyingi bo'lakda bo'ladi. Shu sababli
  // bo'laklarga ustma-ust tushish (overlap) qo'shilmagan.
  if (best.viaHeading || best.viaPhrase) {
    add(corpus.byKey.get(`${bookId}::${best.entry.chunk.index + 1}`));
  }

  for (const hit of scored) {
    if (picked.length >= MAX_CHUNKS_PER_TOPIC) break;
    if (hit.entry.chunk.bookId !== bookId) continue;
    // Ancha past ballli parcha mavzuga aloqasi yo'q bo'lishi mumkin —
    // promptni shovqin bilan to'ldirmaydi.
    if (hit.score < best.score * 0.35) break;
    // ⚠️ Faqat YONDOSH bo'laklar (yuqoridagi `MAX_NEIGHBOR_DISTANCE` izohi).
    if (
      Math.abs(hit.entry.chunk.index - best.entry.chunk.index) > MAX_NEIGHBOR_DISTANCE
    ) {
      continue;
    }
    add(hit.entry.chunk);
  }

  // Hujjatdagi tartibda o'qilsin — matn uzluksiz ko'rinishi kerak.
  picked.sort((a, b) => a.index - b.index);

  const excerpts = [];
  let chars = 0;
  for (const chunk of picked) {
    const room = MAX_CHARS_PER_TOPIC - chars;
    if (room <= 200) break;
    const text = chunk.text.length > room ? `${chunk.text.slice(0, room)}…` : chunk.text;
    chars += text.length;
    excerpts.push({
      chunkId: chunk.id,
      chunkIndex: chunk.index,
      page: chunk.page,
      heading: chunk.heading,
      text,
    });
  }

  if (!excerpts.length) {
    return { grounded: false, bookId: null, excerpts: [], reason: "weak-match" };
  }

  const book = corpus.bookById?.get(bookId) || null;
  return {
    grounded: true,
    bookId,
    bookTitle: book?.title || null,
    score: Number(best.score.toFixed(3)),
    coverage: Number(best.coverage.toFixed(3)),
    via: best.viaHeading ? "heading" : best.viaPhrase ? "phrase" : "terms",
    excerpts,
  };
}

/**
 * MAVZULAR RO'YXATI UCHUN KITOB PARCHALARINI QAYTARADI.
 *
 * @param {object} params
 * @param {string} params.subjectId
 * @param {string} params.language
 * @param {number|null} [params.grade]
 * @param {Array<{order: number, name: string, description?: string|null}>} params.topics
 * @param {{corpora: Map}} [params.cache]
 * @returns {Promise<{available: boolean, books: Array, byOrder: Map<number, object>, groundedCount: number, totalTopics: number}>}
 */
async function resolveForTopics({
  subjectId,
  language,
  grade = null,
  topics,
  cache,
  skill = "general",
}) {
  const list = Array.isArray(topics) ? topics : [];
  const empty = {
    available: false,
    books: [],
    byOrder: new Map(),
    groundedCount: 0,
    totalTopics: list.length,
  };
  if (!subjectId || !language || !list.length) return empty;

  let corpus;
  try {
    corpus = await getCorpus(subjectId, language, cache || createCache());
  } catch (error) {
    /**
     * ⚠️ XATO OTILMAYDI. Kitob — QO'SHIMCHA qatlam: bazadan o'qish
     * yiqilsa savol yozish TO'XTAMASLIGI kerak, aks holda yangi
     * imkoniyat ishlab turgan oqimni sindirardi (`diagnosticAi.service.js`
     * dagi "AI yo'q bo'lsa heuristika" doktrinasi bilan AYNI).
     */
    logger.warn(`[SubjectBook] Korpusni o'qib bo'lmadi: ${error.message}`);
    return empty;
  }

  // ⚠️ SINF SHARTI KITOB DARAJASIDA: mos kelmaydigan sinfning kitobi
  // korpusda bo'lsa ham mavzuga berilmaydi.
  const allowed = new Set(
    corpus.books.filter((book) => _matchesGrade(book, grade)).map((book) => book.id),
  );
  if (!corpus.index || !allowed.size) return { ...empty, books: [] };

  const usable = allowed.size === corpus.books.length ? corpus : _narrow(corpus, allowed);
  if (!usable.index || !usable.index.total) return { ...empty, books: [] };

  const queries = list.map((topic) => buildTopicQuery(topic));

  /**
   * ⚠️ IKKI BOSQICH: AVVAL KITOB, KEYIN TEST (fayl sarlavhasidagi izoh).
   * Bitta korpusda ball bo'yicha solishtirish "birinchi o'rinda kitob"
   * qoidasini TASODIFGA qoldirardi: qisqa test varag'ida mavzu nomi
   * zichroq uchrashi mumkin va u darslikning to'liq bo'limini bosib
   * ketardi. Bosqichlar ayni ISHONCH DARVOZASIDAN o'tadi, ya'ni test
   * yumshoqroq shart bilan tanlanmaydi.
   */
  const order = KIND_PRIORITY[skill] || KIND_PRIORITY.general;
  const kindIds = new Map(order.map((kind) => [kind, new Set()]));
  for (const book of usable.books) {
    // ⚠️ RO'YXATDA YO'Q TUR TASHLANADI: masalan reading testiga `writing`
    // manbasi berilsa, yozma ish topshiriqlaridan o'qish savoli tuzilardi.
    const bucket = kindIds.get(book.kind || "book");
    if (bucket) bucket.add(book.id);
  }

  const passes = [];
  for (const kind of order) {
    const ids = kindIds.get(kind);
    if (!ids.size) continue;
    const narrowed = ids.size === usable.books.length ? usable : _narrow(usable, ids);
    if (!narrowed.index || !narrowed.index.total) continue;
    passes.push({
      kind,
      corpus: narrowed,
      tocHits: _countTopicPhrases(narrowed.index, queries),
    });
  }

  const byOrder = new Map();
  let groundedCount = 0;

  list.forEach((topic, position) => {
    let result = { grounded: false, bookId: null, excerpts: [], reason: "not-found" };

    for (const pass of passes) {
      const hit = _pickForTopic({
        corpus: pass.corpus,
        query: queries[position],
        tocHits: pass.tocHits,
      });
      if (hit.grounded) {
        result = { ...hit, sourceKind: pass.kind };
        break;
      }
      // Topilmagan sababni saqlab qo'yamiz (panelda ko'rsatish uchun).
      result = hit;
    }

    byOrder.set(topic.order, result);
    if (result.grounded) groundedCount += 1;
  });

  return {
    available: true,
    books: usable.books,
    byOrder,
    groundedCount,
    totalTopics: list.length,
  };
}

/**
 * "Shu fan + til (+ sinf) uchun kitob bormi" — oldindan ko'rish ekrani
 * uchun YENGIL javob: bo'laklar o'qilmaydi va indeks qurilmaydi.
 *
 * ⚠️ Bu javob "mavzuga parcha topiladi" degani EMAS, faqat "manba bor"
 * degani. Qancha mavzu haqiqatan kitobdan yozilishini `resolveForTopics`
 * aytadi va oldindan ko'rish ekrani o'sha raqamni ko'rsatadi.
 */
async function listUsableBooks({ subjectId, language, grade = null }) {
  if (!subjectId || !language) return [];
  return prisma.subjectBook.findMany({
    where: {
      subjectId,
      language,
      status: "ready",
      isActive: true,
      ...(grade === null || grade === undefined
        ? {}
        : { OR: [{ grade: Number(grade) }, { grade: null }] }),
    },
    select: { id: true, title: true, grade: true, chunkCount: true },
    orderBy: { createdAt: "asc" },
  });
}

module.exports = {
  MAX_CHUNKS_LOADED,
  MIN_COVERAGE,
  MIN_SCORE,
  MIN_PRIMARY_LETTERS,
  MAX_CHUNKS_PER_TOPIC,
  MAX_CHARS_PER_TOPIC,
  TOC_PHRASE_LIMIT,
  TOC_PENALTY,
  KIND_PRIORITY,
  MAX_NEIGHBOR_DISTANCE,
  createCache,
  getCorpus,
  resolveForTopics,
  listUsableBooks,
  _pickForTopic,
  _countTopicPhrases,
  _matchesGrade,
};
