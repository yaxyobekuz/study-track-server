const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * KITOBDAN MAVZUGA PARCHA TOPISH — ISHONCH DARVOZASI VA TARTIB.
 *
 * Baza soxta (`fakeModule`), qidiruv mantig'i HAQIQIY.
 *
 * ⚠️ SHU FAYLDA QOTIRILGAN QOIDALAR:
 *
 *   1. YARIM MOSLIK — KITOBSIZDAN BATTAR. Mavzu nomining yarmi ham
 *      topilmagan parcha promptga BERILMAYDI: model unga ishonib butunlay
 *      boshqa mavzudan savol tuzardi va natija "kitobga asoslangan" bo'lib
 *      ishonchli ko'rinardi.
 *
 *   2. AVVAL KITOB, KEYIN TEST. Darslik mavzuni tushuntiradi, test esa
 *      faqat savollardan iborat — bitta korpusda ball bo'yicha
 *      solishtirilsa, qisqa test varag'i darslikni bosib ketishi mumkin edi.
 *
 *   3. BITTA MAVZUGA BITTA MANBA. Ikki kitobning parchasini qo'shib berish
 *      "qaysi kitobdan" degan savolni javobsiz qoldirardi.
 *
 *   4. QO'SHIMCHA PARCHA FAQAT YONDOSHDAN: mundarija va javoblar kaliti
 *      promptga tushib, uning yarmini shovqin bilan to'ldirardi.
 *
 *   5. `ready` BO'LMAGAN va ARXIVLANGAN manba UMUMAN o'qilmaydi.
 */

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

const SUBJECT = "s".repeat(24);

/** Bazadagi manbalar va bo'laklar — har test o'zi to'ldiradi. */
const db = { books: [], chunks: [] };

/** Fanning "Reading / Writing testlari" belgisi — test o'zi qo'yadi. */
const subjects = new Map();

fakeModule("../src/config/prisma", {
  subject: {
    findUnique: async ({ where }) => subjects.get(where.id) || null,
  },
  subjectBook: {
    findMany: async ({ where, select }) => {
      const rows = db.books.filter((book) => {
        if (where.subjectId && book.subjectId !== where.subjectId) return false;
        if (where.language && book.language !== where.language) return false;
        if (where.status && book.status !== where.status) return false;
        if (where.isActive !== undefined && book.isActive !== where.isActive) return false;
        if (where.OR) {
          const ok = where.OR.some((cond) =>
            cond.grade === null ? book.grade === null : book.grade === cond.grade,
          );
          if (!ok) return false;
        }
        return true;
      });
      if (!select) return rows;
      return rows.map((row) =>
        Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])),
      );
    },
  },
  subjectBookChunk: {
    findMany: async ({ where }) => {
      const ids = new Set(where.bookId.in);
      return db.chunks
        .filter((chunk) => ids.has(chunk.bookId))
        .sort((a, b) =>
          a.bookId === b.bookId ? a.index - b.index : a.bookId.localeCompare(b.bookId),
        );
    },
  },
});

fakeModule("../src/utils/logger", {
  info() {},
  warn() {},
  error() {},
});

const grounding = require("../src/services/subjectBookGrounding.service");

/* ────────────────────────── YORDAMCHILAR ────────────────────────── */

const addBook = (id, over = {}) => {
  db.books.push({
    id,
    subjectId: SUBJECT,
    language: "uz",
    grade: null,
    kind: "book",
    status: "ready",
    isActive: true,
    title: `Kitob ${id}`,
    fileFormat: "pdf",
    chunkCount: 0,
    createdAt: new Date(),
    ...over,
  });
};

const addSection = (bookId, index, heading, sentence, page = index + 1) => {
  db.chunks.push({
    id: `${bookId}-${index}`,
    bookId,
    index,
    page,
    heading,
    text: `${heading}\n${Array.from({ length: 8 }, () => sentence).join(" ")}`,
  });
};

const reset = () => {
  db.books = [];
  db.chunks = [];
};

const resolve = (topics, options = {}) =>
  grounding.resolveForTopics({
    subjectId: SUBJECT,
    language: "uz",
    topics,
    ...options,
  });

/* ═══════════════════════════════════════════════
   ISHONCH DARVOZASI
   ═══════════════════════════════════════════════ */

test("kitob yo'q bo'lsa: hech narsa topilmaydi va bu XATO EMAS", async () => {
  reset();
  const result = await resolve([{ order: 1, name: "Butun sonlar" }]);
  assert.equal(result.available, false);
  assert.equal(result.groundedCount, 0);
  assert.equal(result.byOrder.get(1), undefined);
});

test("mavzu kitobda bor: parcha topiladi va MANBA ko'rsatiladi", async () => {
  reset();
  addBook("b1", { title: "Matematika 7-sinf" });
  addSection("b1", 0, "1-mavzu. Butun sonlar", "Butun sonlar musbat, manfiy va noldan iborat.", 10);
  addSection("b1", 1, "2-mavzu. Kasr sonlar", "Kasr son ulushni bildiradi, maxraji nolga teng bo'lmaydi.", 20);

  const result = await resolve([
    { order: 1, name: "Butun sonlar" },
    { order: 2, name: "Kasr sonlar" },
  ]);

  assert.equal(result.available, true);
  assert.equal(result.groundedCount, 2);

  const first = result.byOrder.get(1);
  assert.equal(first.grounded, true);
  assert.equal(first.bookId, "b1");
  assert.equal(first.bookTitle, "Matematika 7-sinf");
  assert.equal(first.sourceKind, "book");
  assert.equal(first.via, "heading");
  assert.ok(first.excerpts.length >= 1);
  assert.equal(first.excerpts[0].page, 10);
});

test("YARIM MOSLIK rad etiladi — mavzu kitobsiz yoziladi", async () => {
  reset();
  addBook("b1");
  addSection("b1", 0, "Butun sonlar", "Butun sonlar haqida ma'lumot beriladi.");

  // Kitobda "vektorlar" so'zi umuman yo'q.
  const result = await resolve([{ order: 5, name: "Vektorlar ustida amallar" }]);
  const hit = result.byOrder.get(5);

  assert.equal(hit.grounded, false);
  assert.equal(hit.excerpts.length, 0);
  assert.ok(["weak-match", "not-found"].includes(hit.reason), hit.reason);
});

test("MUNDARIJA bo'lagi mavzuni \"topdi\" deb hisoblanmaydi", async () => {
  reset();
  addBook("b1");
  // Mundarija: hamma mavzu nomi bitta qisqa bo'lakda.
  db.chunks.push({
    id: "toc",
    bookId: "b1",
    index: 0,
    page: 3,
    heading: "Mundarija",
    text:
      "1-mavzu. Butun sonlar 10\n2-mavzu. Kasr sonlar 20\n" +
      "3-mavzu. Darajali ifodalar 30\n4-mavzu. Vektorlar ustida 40\n" +
      "5-mavzu. Chiziqli tenglamalar 50",
  });

  const topics = [
    { order: 1, name: "Butun sonlar" },
    { order: 2, name: "Kasr sonlar" },
    { order: 3, name: "Darajali ifodalar" },
    { order: 4, name: "Vektorlar ustida" },
    { order: 5, name: "Chiziqli tenglamalar" },
  ];
  const result = await resolve(topics);

  assert.equal(
    result.groundedCount,
    0,
    "mundarijadan savol tuzib bo'lmaydi — u manba hisoblanmasligi kerak",
  );
});

test("MUNDARIJA bet havolalaridan ham taniladi — mavzu BITTA bo'lsa ham (skaner Headway)", async () => {
  reset();
  addBook("b1");
  // Haqiqiy holat (2026-12-04): OCR qilingan Headway mundarijasi. Mavzu
  // nomi bu yerda bir necha marta takrorlanadi va so'rovda mavzu bitta —
  // ya'ni "ro'yxatdagi nomlar soni" belgisi hech qachon ishlamaydi.
  const tocText =
    "Unit Grammar Vocabulary 5 Things I like! Present Simple positive I/you/we/they p42 " +
    "Sports, food and drinks p42 Present Simple negative p43 Languages and nationalities p46 " +
    "Present Simple questions p43 Adjective noun p47 6 Every day Present Simple he/she p54 The time p52";
  db.chunks.push({ id: "toc", bookId: "b1", index: 0, page: 4, heading: null, text: tocText });
  db.chunks.push({
    id: "lesson",
    bookId: "b1",
    index: 30,
    page: 54,
    heading: null,
    text:
      "Felipe is a shop assistant at a big supermarket. Listen to Felipe talking about his " +
      "working day. He gets up at six o'clock and he has breakfast at home. Grammar spot: the " +
      "Present Simple with he and she ends in -s. He works, he lives, he goes. Practise the " +
      "sentences with a partner and write about the working day of your friend.",
  });

  const { countPageRefs } = require("../src/helpers/bookText.helpers");
  assert.ok(countPageRefs(tocText) >= grounding.TOC_PAGE_REFS, "mundarija belgisi bor");

  const result = await resolve([{ order: 1, name: "Present Simple" }]);
  const hit = result.byOrder.get(1);
  assert.equal(hit.grounded, true);
  assert.equal(hit.excerpts[0].page, 54, "dars beti, mundarija emas");
});

/* ═══════════════════════════════════════════════
   PARCHALARNI TANLASH
   ═══════════════════════════════════════════════ */

test("sarlavha topilsa KEYINGI bo'lak ham olinadi (mazmun undan keyin keladi)", async () => {
  reset();
  addBook("b1");
  addSection("b1", 0, "Kasr sonlar", "Kasr son ulushni bildiradi.", 20);
  addSection("b1", 1, "Kasr sonlar", "Kasr sonlarni umumiy maxrajga keltirish qoidasi.", 21);

  const hit = (await resolve([{ order: 1, name: "Kasr sonlar" }])).byOrder.get(1);
  assert.equal(hit.grounded, true);
  assert.deepEqual(
    hit.excerpts.map((excerpt) => excerpt.page),
    [20, 21],
    "parchalar hujjatdagi tartibda bo'lishi kerak",
  );
});

test("UZOQDAGI bo'lak qo'shimcha parcha bo'lib qo'shilmaydi", async () => {
  reset();
  addBook("b1");
  addSection("b1", 0, "Kasr sonlar", "Kasr son ulushni bildiradi.", 20);
  // Kitobning oxiridagi javoblar kaliti — aynan shu nom bilan.
  addSection("b1", 40, "Javoblar: kasr sonlar", "Kasr sonlar bo'limi javoblari.", 300);

  const hit = (await resolve([{ order: 1, name: "Kasr sonlar" }])).byOrder.get(1);
  assert.ok(
    hit.excerpts.every((excerpt) => excerpt.page !== 300),
    "yondosh bo'lmagan bo'lak olinmasligi kerak",
  );
});

test("bitta mavzuga BITTA manba: ikki kitobning matni qo'shilmaydi", async () => {
  reset();
  addBook("b1", { title: "Birinchi kitob" });
  addBook("b2", { title: "Ikkinchi kitob" });
  addSection("b1", 0, "Kasr sonlar", "Kasr son ulushni bildiradi, birinchi kitob.");
  addSection("b2", 0, "Kasr sonlar", "Kasr son ulushni bildiradi, ikkinchi kitob.");

  const hit = (await resolve([{ order: 1, name: "Kasr sonlar" }])).byOrder.get(1);
  assert.equal(hit.grounded, true);
  assert.equal(new Set(hit.excerpts.map(() => hit.bookId)).size, 1);
  assert.ok(["b1", "b2"].includes(hit.bookId));
});

/* ═══════════════════════════════════════════════
   TARTIB: AVVAL KITOB, KEYIN TEST
   ═══════════════════════════════════════════════ */

test("manba turi SARALASHGA ta'sir qilmaydi — hammasi bitta korpus", async () => {
  /**
   * ⚠️ 2026-12-03: tur bo'yicha ikki bosqichli tartib OLIB TASHLANDI.
   * Fayl doim kitob bo'lib yuklanadi va ichidagisini model o'zi ajratadi;
   * eski qatorlarda qolgan tur esa natijaga ta'sir qilmasligi kerak.
   */
  reset();
  addBook("b1", { kind: "reading", title: "Eski turdagi qator" });
  addSection("b1", 0, "Kasr sonlar", "Kasr son ulushni bildiradi va maxraji bor.");

  for (const skill of ["general", "reading", "writing"]) {
    const hit = (
      await resolve([{ order: 1, name: "Kasr sonlar" }], { skill })
    ).byOrder.get(1);
    assert.equal(hit.grounded, true, `${skill}: parcha topilishi kerak`);
    assert.equal(hit.bookId, "b1");
  }
});

test("`ready` bo'lmagan va ARXIVLANGAN manba o'qilmaydi", async () => {
  reset();
  addBook("b1", { status: "processing" });
  addBook("b2", { isActive: false });
  addSection("b1", 0, "Kasr sonlar", "Kasr son ulushni bildiradi.");
  addSection("b2", 0, "Kasr sonlar", "Kasr son ulushni bildiradi.");

  const result = await resolve([{ order: 1, name: "Kasr sonlar" }]);
  assert.equal(result.available, false);
});

test("SINF mos kelmasa kitob ishlatilmaydi, `null` sinf esa hammaga", async () => {
  reset();
  addBook("b7", { grade: 7, title: "7-sinf" });
  addBook("ball", { grade: null, title: "Hamma sinf uchun" });
  addSection("b7", 0, "Kasr sonlar", "Kasr son ulushni bildiradi, yettinchi sinf.");
  addSection("ball", 0, "Butun sonlar", "Butun sonlar haqida umumiy ma'lumot.");

  const forGrade9 = await resolve([{ order: 1, name: "Kasr sonlar" }], { grade: 9 });
  assert.equal(
    forGrade9.byOrder.get(1).grounded,
    false,
    "7-sinf kitobi 9-sinfga berilmasligi kerak",
  );

  const universal = await resolve([{ order: 2, name: "Butun sonlar" }], { grade: 9 });
  assert.equal(universal.byOrder.get(2).grounded, true);
  assert.equal(universal.byOrder.get(2).bookId, "ball");
});

test("kesh: bir xil fan+til uchun baza IKKI MARTA o'qilmaydi", async () => {
  reset();
  addBook("b1");
  addSection("b1", 0, "Kasr sonlar", "Kasr son ulushni bildiradi.");

  const cache = grounding.createCache();
  await resolve([{ order: 1, name: "Kasr sonlar" }], { cache });
  const booksCopy = db.books;
  db.books = []; // baza "bo'shatildi" — endi faqat keshdan kelishi kerak
  const second = await resolve([{ order: 1, name: "Kasr sonlar" }], { cache });
  db.books = booksCopy;

  assert.equal(second.available, true, "ikkinchi chaqiruv keshdan kelishi kerak");
});

test("bazadan o'qish yiqilsa savol yozish TO'XTAMAYDI", async () => {
  reset();
  const prisma = require("../src/config/prisma");
  const original = prisma.subjectBook.findMany;
  prisma.subjectBook.findMany = async () => {
    throw new Error("ulanish uzildi");
  };

  const result = await resolve([{ order: 1, name: "Kasr sonlar" }]);
  prisma.subjectBook.findMany = original;

  assert.equal(result.available, false, "xato o'rniga 'kitob yo'q' natijasi");
  assert.equal(result.groundedCount, 0);
});

// ═══════════════════════════════════════════════
// QAYSI MANBA TURLARI OCHIQ
// ═══════════════════════════════════════════════

/**
 * ⚠️ RO'YXAT SERVERDA KESILADI, panelda EMAS. Panelda nusxa yuritilganda
 * eskirgan ekran reading/writing ni boshqa fanlarda ham ko'rsatib turardi
 * — aynan shunday bo'lgan ham.
 */
const bookService = require("../src/services/subjectBook.service");

const ENGLISH = "e".repeat(24);
const OTHER = "o".repeat(24);
subjects.set(ENGLISH, { skillTests: true });
subjects.set(OTHER, { skillTests: false });

test("turlar: ro'yxatda FAQAT kitob qoladi", async () => {
  // ⚠️ "Darslik / test / reading / writing" ajratish olib tashlandi:
  // har bir tur foydalanuvchidan hech narsa bermaydigan qaror talab
  // qilardi va xato tanlansa fayl o'sha ko'nikmada ishlatilmay qolardi.
  const kinds = await bookService.listKindsForSubject(ENGLISH);
  assert.deepEqual(kinds.map((kind) => kind.key), ["book"]);
  assert.deepEqual(bookService.KINDS, ["book"]);
});

test("turlar: eski tur yuborilsa kitobga ko'chadi, rad etilmaydi", () => {
  for (const legacy of ["test", "reading", "writing"]) {
    assert.equal(bookService._assertKind(legacy), "book", legacy);
  }
});
