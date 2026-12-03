const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * KITOB SO'ROVLARINING SHAKLI HAQIQIY SXEMAGA MOS KELADIMI.
 *
 * ⚠️ NIMA UCHUN SHU TEST BOR. Qolgan testlarda baza SOXTA, ya'ni
 * `include: { uploader: … }` kabi YO'Q relatsiya ham jim o'tib ketadi va
 * xato faqat ISHLAB TURGAN serverda, faylni yuklab bo'lgandan KEYIN
 * ko'rinadi: 86 MB lik kitob omborga ketadi, qator esa yozilmaydi.
 * Aynan shunday bo'lgan (2026-12-03).
 *
 * Shuning uchun bu yerda servis HAQIQIY funksiyalari bilan chaqiriladi,
 * baza esa so'rov ARGUMENTLARINI yozib oladi va ular generatsiya qilingan
 * Prisma client'ning DMMF'iga (ya'ni `schema.prisma` ning o'ziga)
 * solishtiriladi.
 *
 * ⚠️ AKTYOR USTUNLARI — SOFT REF: `uploadedBy`, `createdBy`, `grantedBy`
 * va shunga o'xshashlar domenda FK siz yotadi (`Image.uploadedBy` bilan
 * AYNI), ya'ni ularni `include` bilan olib bo'lmaydi — nomlar alohida
 * so'rov bilan yuklanadi (`gradingUnlock.service.js` dagi `loadNames`).
 */

const { Prisma } = require("../src/generated/prisma");

const MODELS = new Map(Prisma.dmmf.datamodel.models.map((model) => [model.name, model]));

function fieldOf(modelName, key) {
  const model = MODELS.get(modelName);
  assert.ok(model, `Sxemada "${modelName}" modeli yo'q`);
  return model.fields.find((field) => field.name === key) || null;
}

/** `select` ichidagi har bir kalit o'sha modelning haqiqiy maydonimi. */
function assertSelect(modelName, select, where) {
  for (const key of Object.keys(select || {})) {
    assert.ok(
      fieldOf(modelName, key),
      `${where}.${key} — "${modelName}" modelida bunday maydon yo'q`,
    );
  }
}

/** `include` ichidagi har bir kalit o'sha modelning haqiqiy RELATSIYASIMI. */
function assertInclude(modelName, include, where) {
  for (const [key, value] of Object.entries(include || {})) {
    if (key === "_count") {
      assertInclude(modelName, value?.select, `${where}._count.select`);
      continue;
    }
    const field = fieldOf(modelName, key);
    assert.ok(
      field && field.kind === "object",
      `${where}.${key} — "${modelName}" modelida bunday relatsiya yo'q`,
    );
    if (value && typeof value === "object" && value.select) {
      assertSelect(field.type, value.select, `${where}.${key}.select`);
    }
  }
}

/* ═══════════════════════════════════════════════════════════════
   SOXTA BAZA — faqat argumentlarni yozib oladi
   ═══════════════════════════════════════════════════════════════ */

function fakeModule(request, exports) {
  const resolved = require.resolve(request);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

/** Yozib olingan so'rovlar: `{ model, args }`. */
const calls = [];

const BOOK_ROW = Object.freeze({
  id: "b".repeat(24),
  subjectId: "s".repeat(24),
  subject: { id: "s".repeat(24), name: "Ingliz tili" },
  language: "uz",
  grade: null,
  title: "Headway Beginner",
  kind: "book",
  fileName: "headway.pdf",
  fileFormat: "pdf",
  mimeType: "application/pdf",
  sizeBytes: 90679324,
  status: "ready",
  pageCount: 120,
  charCount: 100000,
  chunkCount: 80,
  truncated: false,
  failReason: null,
  attempts: 1,
  isActive: true,
  processedAt: new Date(),
  createdAt: new Date(),
  uploadedBy: "u".repeat(24),
  _count: { questions: 3 },
});

function record(model, args) {
  calls.push({ model, args });
}

const prismaFake = {
  subjectBook: {
    findMany: async (args) => {
      record("SubjectBook", args);
      return [BOOK_ROW];
    },
    count: async () => 1,
    findUnique: async (args) => {
      record("SubjectBook", args);
      return BOOK_ROW;
    },
    update: async (args) => {
      record("SubjectBook", args);
      return { ...BOOK_ROW, title: args.data.title ?? BOOK_ROW.title };
    },
  },
  subjectBookChunk: {
    findMany: async (args) => {
      record("SubjectBookChunk", args);
      return [{ index: 0, page: 1, heading: "Unit 1", text: "Hello" }];
    },
  },
  user: {
    findMany: async (args) => {
      record("User", args);
      return [{ id: "u".repeat(24), firstName: "Sardorbek", lastName: "Tohirov" }];
    },
  },
};

fakeModule("../src/config/prisma", prismaFake);
fakeModule("../src/services/fileStorage.service", {
  uploadPrivateFile: async () => ({ key: "x" }),
  deleteObject: async () => {},
  getSignedUrl: async () => "https://example.invalid/x",
  downloadToFile: async () => {},
});
fakeModule("../src/utils/logger", {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
});

const bookService = require("../src/services/subjectBook.service");

/* ═══════════════════════════════════════════════════════════════
   TESTLAR
   ═══════════════════════════════════════════════════════════════ */

test("ro'yxat so'rovi sxemadagi relatsiyalarni so'raydi", async () => {
  calls.length = 0;
  await bookService.listBooks({}, { page: 1, limit: 20, skip: 0 });

  const query = calls.find((call) => call.model === "SubjectBook");
  assert.ok(query, "SubjectBook so'rovi bo'lishi kerak");
  assertInclude("SubjectBook", query.args.include, "listBooks.include");
});

test("bitta kitob so'rovi sxemadagi relatsiyalarni so'raydi", async () => {
  calls.length = 0;
  await bookService.getBook(BOOK_ROW.id, { sampleSize: 2 });

  for (const call of calls.filter((item) => item.model === "SubjectBook")) {
    assertInclude("SubjectBook", call.args.include, "getBook.include");
  }
});

test("tahrir so'rovi sxemadagi relatsiyalarni so'raydi", async () => {
  calls.length = 0;
  await bookService.updateBook(BOOK_ROW.id, { title: "Yangi nom" });

  for (const call of calls.filter((item) => item.model === "SubjectBook")) {
    assertInclude("SubjectBook", call.args.include, "updateBook.include");
  }
});

test("yuklagan odamning ismi ALOHIDA so'rov bilan keladi", async () => {
  calls.length = 0;
  const result = await bookService.listBooks({}, { page: 1, limit: 20, skip: 0 });

  const names = calls.find((call) => call.model === "User");
  assert.ok(names, "`uploadedBy` soft ref — nomlar alohida so'rov bilan yuklanadi");
  assert.deepEqual(names.args.where, { id: { in: [BOOK_ROW.uploadedBy] } });
  assert.equal(result.items[0].uploader.lastName, "Tohirov");
});

test("`uploader` sxemada YO'Q — include bilan so'ralmaydi", () => {
  const relation = fieldOf("SubjectBook", "uploader");
  assert.equal(
    relation,
    null,
    "Sxemaga `uploader` relatsiyasi qo'shilsa, bu testni va soft ref izohini yangilang",
  );
});
