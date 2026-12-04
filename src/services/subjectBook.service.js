/**
 * FANNING KITOBI — YUKLASH, O'QISH VA REGISTR.
 *
 * To'liq qoida: `.claude/rules/education.md` §16. Mavzuga parcha topish —
 * `subjectBookGrounding.service.js` (bu fayl faqat MANBANI tayyorlaydi).
 *
 * Oqim: fayl → maxfiy ombor → qator (`pending`) → ALOHIDA ISH OQIMIDA
 * o'qish → bo'laklar + `ready`.
 *
 * ⚠️ O'QISH SO'ROV ICHIDA BAJARILMAYDI. 300 betlik PDF prosessorni
 * sekundlab band qiladi; so'rov ichida bajarilsa admin "yuklash qotib
 * qoldi" degan ekranni ko'rardi va eng yomoni — event loop blokirovkasi
 * BUTUN API ni (hamma filialni) sekinlashtirardi. Shuning uchun yuklash
 * darhol javob beradi, o'qish esa fonda ketadi va holat registrda
 * ko'rinadi (`pending` → `processing` → `ready`/`failed`).
 *
 * ⚠️ FAYLNING O'ZI MAXFIY (`uploadPrivateBuffer`): kitob — mualliflik
 * huquqi bilan himoyalangan material, ochiq havola berilmaydi. Yuklab olish
 * faqat `diagnostics.books` ruxsati tekshiradigan endpoint orqali.
 *
 * ⚠️ SERVER QAYTA ISHGA TUSHSA QATOR OSILIB QOLMAYDI: `recoverStuck`
 * (startupda va kunlik passda) `processing` da qotgan qatorni CHEKLI marta
 * qayta navbatga qo'yadi va keyin `failed` deb belgilaydi — sababi bilan.
 * Cheksiz qayta urinish buzuq faylni abadiy aylantirardi.
 */

const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const { pipeline } = require("stream/promises");
const { Worker } = require("worker_threads");

const prisma = require("../config/prisma");
const { getBranch, runWithBranch } = require("../config/branchContext");
const fileStorage = require("./fileStorage.service");
const logger = require("../utils/logger");
const {
  BadRequestError,
  NotFoundError,
  ConflictError,
} = require("../utils/errors");
const {
  normalizeLanguage,
  isTeachingLanguage,
  TEACHING_LANGUAGES,
  languageLabel,
} = require("../helpers/teachingLanguage.helpers");
const { isGrade, formatGrade, GRADE_NONE } = require("../helpers/grade.helpers");
const { MAX_CHUNKS_LOADED } = require("./subjectBookGrounding.service");
const ocrHelpers = require("../helpers/bookOcr.helpers");

/* ═══════════════════════════════════════════════════════════════
   CHEGARALAR
   ═══════════════════════════════════════════════════════════════ */

const BOOK_WORKER = path.join(__dirname, "../helpers/subjectBook.worker.js");

/**
 * FAYLNING ENG KATTA HAJMI (biznes qarori, 2026-12-03: 300 MB).
 *
 * ⚠️ GLOBAL SOZLAMA KO'TARILMAYDI (`MAX_UPLOAD_FILE_SIZE_MB` — 30 MB):
 * u butun tizimga tegishli va 300 MB ga ko'tarilsa, HAR BIR yuklash yo'li
 * (topshiriq fayli, xabar, rasm) shuncha fayl qabul qilib ketardi. Chegara
 * faqat shu marshrutda ko'tariladi (`createDiskFileUpload`).
 *
 * ⚠️ SHUNCHA FAYL XOTIRAGA OLINMAYDI: u diskda turadi, omborga OQIM bilan
 * ketadi va o'qish oqimiga YO'L uzatiladi.
 */
const MAX_FILE_MB = 300;

/**
 * Vaqtinchalik fayllar papkasi.
 *
 * ⚠️ `uploads/` DAN TASHQARIDA: o'sha papka `index.js` da `express.static`
 * bilan tarqatiladi, ya'ni yarim yozilgan darslik havola orqali hammaga
 * ochiq bo'lardi (`fileStorage.service.js` dagi AYNI mulohaza).
 */
const TMP_DIR = path.join(os.tmpdir(), "mbsi-subject-books");

/**
 * O'QISH OQIMINING VAQT CHEGARALARI — IKKITA.
 *
 * ⚠️ QAT'IY "5 DAQIQA" EMAS: skaner qilingan 150 betlik darslikni tanish
 * (OCR) 6–10 daqiqa oladi va u qat'iy chegaraga urilib, ishlab turgan
 * holida o'ldirilardi. Endi oqim har soniyada "tirikman" xabarini yuboradi:
 *   - JIMLIK (`WORKER_STALL_MS`) — shuncha vaqt bitta ham xabar kelmasa,
 *     oqim QOTIB QOLGAN. Bitta betni chizish va tanish bir necha soniya.
 *   - UMUMIY (`WORKER_TOTAL_MS`) — har qanday holatda ham yuqori chegara.
 *     Oqimning o'zi tanishni ertaroq to'xtatadi (`ocrBudgetMs`) va bor
 *     matnni qaytaradi — bu chegara faqat sug'urta.
 */
const WORKER_STALL_MS = 4 * 60 * 1000;
const WORKER_TOTAL_MS = 70 * 60 * 1000;

/** Oraliq holat bazaga shundan tez-tez yozilmaydi. */
const PROGRESS_WRITE_MS = 10 * 1000;

/**
 * Oqimning V8 uyumi chegarasi.
 *
 * ⚠️ Faylning O'ZI bu chegaraga KIRMAYDI (`Buffer` V8 uyumidan tashqarida,
 * `ArrayBuffer` sifatida), shuning uchun 300 MB lik fayl uchun ham 1 GB
 * uyum yetarli: chegara pdfjs yasagan obyektlar uchun. Ularning hajmi esa
 * BETLAR soniga bog'liq va u `LIMITS.maxPages` bilan allaqachon cheklangan.
 */
const WORKER_MEMORY_MB = 1024;

/**
 * Bitta kitobdan olinadigan chegaralar.
 *
 * ⚠️ CHEGARA BOR VA U JIM EMAS: oshib ketsa `truncated` bayrog'i yoziladi
 * va panel "kitobning bir qismi o'qilmadi" deb aytadi. Jim kesish
 * "mavzuni kitobdan topa olmadi" degan tushunarsiz holatga olib kelardi.
 */
const LIMITS = Object.freeze({
  maxPages: 1200,
  maxChars: 1800000,
  maxChunks: MAX_CHUNKS_LOADED,
  // Skaner qilingan betlar: bet ~2.5 soniya (`bookOcr.helpers.js`).
  maxOcrPages: ocrHelpers.DEFAULT_MAX_OCR_PAGES,
  ocrBudgetMs: ocrHelpers.DEFAULT_OCR_BUDGET_MS,
});

/** `processing` da shundan uzoq turgan qator osilib qolgan hisoblanadi. */
const STUCK_AFTER_MS = 10 * 60 * 1000;

/** Avtomatik qayta o'qish urinishlari (qo'lda bosish bundan tashqarida). */
const MAX_AUTO_ATTEMPTS = 2;

/** Bo'laklarni bazaga yozish paketi. */
const INSERT_BATCH = 500;

/**
 * Kengaytma → format. ⚠️ HAQIQIY DARVOZA — KENGAYTMA, MIME turi EMAS
 * (`sheetReader.helpers.js` dagi AYNI mulohaza): brauzer .xlsx uchun
 * `application/octet-stream`, .docx uchun esa ba'zan `application/zip`
 * yuboradi.
 */
const FORMAT_BY_EXTENSION = Object.freeze({
  pdf: "pdf",
  docx: "docx",
  xlsx: "xlsx",
  xls: "xlsx",
});

const FORMAT_LABELS = Object.freeze({ pdf: "PDF", docx: "Word", xlsx: "Excel" });

const STATUS_LABELS = Object.freeze({
  pending: "Navbatda",
  processing: "O'qilmoqda",
  ready: "Tayyor",
  failed: "O'qilmadi",
});

/**
 * MANBA TURI — BITTA: KITOB.
 *
 * ⚠️ "Darslik / test / reading / writing" AJRATILMAYDI (biznes qarori,
 * 2026-12-03). Odam faylni shunchaki KITOB sifatida yuklaydi; ichida
 * tushuntirish matni bormi, tayyor savollar to'plamimi, o'qish matnlarimi
 * yoki yozma ish topshiriqlarimi — buni MODEL o'zi ajratadi va kerakli
 * joyini oladi. Har bir tur foydalanuvchidan hech narsa bermaydigan
 * qaror talab qilardi: xato tanlansa, fayl o'sha ko'nikmada umuman
 * ishlatilmay qolardi.
 *
 * ⚠️ USTUN SAQLANADI (`subject_books.kind`), lekin qiymat doim `book`:
 * uni o'chirish mavjud qatorlarga va migratsiya tarixiga tegishni talab
 * qilardi, foyda esa yo'q.
 */
const KINDS = Object.freeze(["book"]);

/**
 * Eski turlar → `book`. ⚠️ Eski mijoz yoki eski havola ularni yuborsa,
 * qator jim rad etilmasdan oddiy kitob bo'lib qabul qilinadi.
 */
const LEGACY_KINDS = Object.freeze({
  test: "book",
  reading: "book",
  writing: "book",
});

const KIND_LABELS = Object.freeze({ book: "Kitob" });

/* ═══════════════════════════════════════════════════════════════
   YORDAMCHILAR
   ═══════════════════════════════════════════════════════════════ */

/**
 * Manba turi — sukut bo'yicha `book`.
 *
 * ⚠️ Tanimagan qiymatda XATO: jim `book` ga tushirilsa, test varag'i
 * darslik o'rnida BIRINCHI navbatda ishlatilib ketardi.
 */
function _assertKind(value) {
  if (value === undefined || value === null || value === "") return "book";
  const raw = String(value).trim().toLowerCase();
  const kind = LEGACY_KINDS[raw] || raw;
  if (!KINDS.includes(kind)) {
    throw new BadRequestError(`Noma'lum manba turi "${value}"`);
  }
  return kind;
}

function _assertLanguage(value) {
  if (value === undefined || value === null || value === "") {
    throw new BadRequestError(
      `O'quv tili tanlanmadi — ${TEACHING_LANGUAGES.join(", ")} dan biri bo'lishi kerak`,
    );
  }
  if (!isTeachingLanguage(value)) {
    throw new BadRequestError(`Noma'lum o'quv tili "${value}"`);
  }
  return normalizeLanguage(value);
}

/**
 * Sinf darajasi — IXTIYORIY (`null` = "hamma sinf uchun").
 *
 * ⚠️ Tanimagan qiymatda XATO, jim `null` EMAS: "7" deb yozmoqchi bo'lib
 * "7-sinf" yuborgan panel kitobni jimgina hamma sinfga biriktirib qo'yardi
 * (`grade.helpers.js` dagi `parseGrade` bilan AYNI mulohaza; xato matni
 * boshqa, chunki u yerda gap "asl sinf" haqida).
 */
function _parseGrade(value) {
  if (value === undefined || value === null || value === "" || value === GRADE_NONE) {
    return null;
  }
  const grade = Number(value);
  if (!isGrade(grade)) {
    throw new BadRequestError("Sinf darajasi 1 dan 11 gacha bo'lishi kerak");
  }
  return grade;
}

/** Fayl nomidan kengaytma va formatni aniqlaydi. */
function _resolveFormat(fileName) {
  const name = String(fileName || "");
  const extension = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  const format = FORMAT_BY_EXTENSION[extension];

  if (!format) {
    throw new BadRequestError(
      extension === "doc"
        ? "Eski .doc formati o'qilmaydi — faylni Word'da \"Save As\" bilan .docx sifatida saqlab yuklang"
        : "Faqat PDF, Word (.docx) yoki Excel (.xlsx, .xls) fayl yuklash mumkin",
    );
  }
  return { extension, format };
}

/** Sarlavha berilmasa — fayl nomidan (kengaytmasiz). */
function _resolveTitle(title, fileName) {
  const explicit = String(title ?? "").trim();
  if (explicit) return explicit.slice(0, 200);
  const base = String(fileName || "Kitob").replace(/\.[^.]+$/, "").trim();
  return (base || "Kitob").slice(0, 200);
}

/**
 * YUKLAGAN ODAMNING ISMI — ALOHIDA SO'ROV BILAN.
 *
 * ⚠️ `uploadedBy` — SOFT REF (FK yo'q, relatsiya yo'q), domendagi boshqa
 * aktyor ustunlari bilan AYNI (`Image.uploadedBy`, `Holiday.createdBy`…).
 * Shuning uchun uni `include` bilan olib bo'lmaydi va nomlar `gradingUnlock`
 * dagi `loadNames` naqshi bo'yicha qo'lda yuklanadi. Ilgari bu yerda
 * `include: { uploader: … }` turardi va Prisma har YUKLASHDA
 * "Unknown field `uploader`" bilan yiqilardi — fayl omborga ketgan,
 * qator esa yozilmagan holat.
 */
async function _loadUploaders(ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return new Map();
  const users = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, firstName: true, lastName: true },
  });
  return new Map(users.map((user) => [user.id, user]));
}

/** Javobdagi bitta qator (panel uchun yorliqlari bilan). */
function _shape(book, uploaders) {
  if (!book) return null;
  const uploader = uploaders?.get(book.uploadedBy) || null;
  return {
    id: book.id,
    subjectId: book.subjectId,
    subject: book.subject ? { id: book.subject.id, name: book.subject.name } : null,
    language: book.language,
    languageLabel: languageLabel(book.language),
    grade: book.grade,
    gradeLabel: book.grade ? formatGrade(book.grade) : null,
    title: book.title,
    kind: book.kind,
    kindLabel: KIND_LABELS[book.kind] || book.kind,
    fileName: book.fileName,
    fileFormat: book.fileFormat,
    fileFormatLabel: FORMAT_LABELS[book.fileFormat] || book.fileFormat,
    sizeBytes: book.sizeBytes,
    status: book.status,
    statusLabel: STATUS_LABELS[book.status] || book.status,
    pageCount: book.pageCount,
    charCount: book.charCount,
    chunkCount: book.chunkCount,
    truncated: book.truncated,
    failReason: book.failReason,
    attempts: book.attempts,
    // Skaner qilingan betlar: o'qish paytida — jonli holat, keyin — natija.
    ocrPages: book.ocrPages ?? 0,
    ocrTotal: book.ocrTotal ?? null,
    ocrLanguage: book.ocrLanguage ?? null,
    ocrLanguageLabel: book.ocrLanguage
      ? ocrHelpers.OCR_LANGUAGE_LABELS[book.ocrLanguage] || book.ocrLanguage
      : null,
    ocrConfidence: book.ocrConfidence ?? null,
    isActive: book.isActive,
    processedAt: book.processedAt,
    createdAt: book.createdAt,
    uploadedBy: book.uploadedBy,
    uploader: uploader
      ? { id: uploader.id, firstName: uploader.firstName, lastName: uploader.lastName }
      : null,
    questionCount: book._count?.questions ?? undefined,
  };
}

const BOOK_INCLUDE = Object.freeze({
  subject: { select: { id: true, name: true } },
});

/* ═══════════════════════════════════════════════════════════════
   O'QISH (worker)
   ═══════════════════════════════════════════════════════════════ */

/**
 * Faylni alohida oqimda o'qiydi — xotira va vaqt chegarasi bilan.
 *
 * ⚠️ Shakl `scheduleSheetSync.service.js` dagi `readSheetInWorker` bilan
 * AYNI va bu ataylab takrorlangan emas: o'sha funksiya ExcelJS'ga va
 * jadval vazifalariga bog'langan (`task: "parse"|"tabs"`), bu yerda esa
 * boshqa parser va boshqa chegaralar. Umumiylashtirish ikkisining
 * chegaralarini bir-biriga bog'lab qo'yardi.
 */
function _readInWorker(filePath, format, { onProgress } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const worker = new Worker(BOOK_WORKER, {
      // ⚠️ BUFER EMAS, YO'L: `workerData` tuzilma nusxalash bilan ketadi,
      // ya'ni 300 MB lik fayl asosiy jarayonda ham, oqimda ham bir vaqtda
      // turardi (600 MB).
      workerData: { filePath, format, limits: LIMITS },
      resourceLimits: { maxOldGenerationSizeMb: WORKER_MEMORY_MB },
    });

    const finish = (settle, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(stallTimer);
      clearTimeout(totalTimer);
      worker.terminate().catch(() => {});
      settle(value);
    };

    const stalled = () =>
      finish(
        reject,
        new BadRequestError(
          `Faylni o'qish to'xtab qoldi — ${Math.round(WORKER_STALL_MS / 60000)} daqiqa davomida` +
            " bitta ham bet o'qilmadi. \"Qayta o'qish\" tugmasini bosing",
        ),
      );
    let stallTimer = setTimeout(stalled, WORKER_STALL_MS);
    const totalTimer = setTimeout(
      () =>
        finish(
          reject,
          new BadRequestError(
            `Faylni o'qish ${Math.round(WORKER_TOTAL_MS / 60000)} daqiqadan oshdi — kitob juda katta.` +
              " Uni bo'limlarga bo'lib yuklang",
          ),
        ),
      WORKER_TOTAL_MS,
    );

    worker.on("message", (message) => {
      if (message?.type === "progress") {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(stalled, WORKER_STALL_MS);
        // ⚠️ Kuzatuvchining xatosi o'qishni to'xtatmaydi.
        try {
          onProgress?.(message);
        } catch {
          /* jim */
        }
        return;
      }
      if (message?.ok) return finish(resolve, message.result);
      return finish(
        reject,
        message?.statusCode === 400
          ? new BadRequestError(message.message)
          : new Error(message?.message || "Faylni o'qib bo'lmadi"),
      );
    });

    worker.once("error", (error) => {
      logger.warn(`[SubjectBook] O'qish oqimi to'xtadi: ${error.code || ""} ${error.message}`);
      finish(
        reject,
        new BadRequestError(
          error.code === "ERR_WORKER_OUT_OF_MEMORY"
            ? "Kitob juda katta — uni o'qishga xotira yetmadi. Faylni bo'limlarga bo'lib yuklang"
            : "Faylni o'qib bo'lmadi",
        ),
      );
    });

    worker.once("exit", () => finish(reject, new BadRequestError("Faylni o'qib bo'lmadi")));
  });
}

/**
 * O'QISH HOLATINI BAZAGA YOZADI — siyraklashtirib (`PROGRESS_WRITE_MS`).
 *
 * ⚠️ IKKI ISH BIR YOZUVDA:
 *   1. Panel "Rasmdan o'qilmoqda: 45 / 147 bet" ni ko'rsatadi — ro'yxat
 *      `processing` qatorni o'zi qayta so'raydi.
 *   2. Har yozuv `updatedAt` ni yangilaydi va bu "TIRIKMAN" belgisi:
 *      tiklash passi (`recoverStuck`) `processing` da uzoq turgan qatorni
 *      osilgan deb QAYTA navbatga qo'yadi. Belgisiz 10 daqiqalik tanish
 *      ishlab turgan holida ikkinchi marta boshlanardi.
 *
 * ⚠️ CAS (`status: "processing"`): oraliqda kitob o'chirilgan yoki holati
 * o'zgargan bo'lsa yozuv hech narsaga tegmaydi. Xatosi o'qishni
 * to'xtatmaydi — bu faqat ko'rsatkich.
 */
function _progressWriter(bookId) {
  let lastWrite = 0;
  let chain = Promise.resolve();

  return {
    push(message) {
      const now = Date.now();
      if (now - lastWrite < PROGRESS_WRITE_MS) return;
      lastWrite = now;

      const data =
        message.phase === "text"
          ? { pageCount: message.total ?? null }
          : {
              ocrTotal: message.total ?? null,
              ocrPages: message.done ?? 0,
              ...(message.language ? { ocrLanguage: message.language } : {}),
            };

      chain = chain
        .then(() =>
          prisma.subjectBook.updateMany({
            where: { id: bookId, status: "processing" },
            data,
          }),
        )
        .catch((error) =>
          logger.warn(`[SubjectBook] ${bookId}: holatni yozib bo'lmadi — ${error.message}`),
        );
    },
    /** Navbatdagi yozuv tugashini kutadi — oxirgi natija undan KEYIN yozilsin. */
    close: () => chain,
  };
}

/**
 * MATN TOPILMAGANI SABABI — har biri boshqa harakat talab qiladi.
 *
 * @param {{total?: number, pages?: number, unavailable?: string|null} | null} ocr
 */
function _emptyReason(ocr) {
  if (ocr?.unavailable) {
    return `Kitob skaner qilingan (betlari rasm), lekin rasmdan o'qib bo'lmadi: ${ocr.unavailable}`;
  }
  if (ocr?.total) {
    return (
      `Kitob skaner qilingan: ${ocr.pages} bet rasmdan o'qildi, lekin ishonchli matn tanilmadi —` +
      " rasm sifati juda past bo'lishi mumkin. Aniqroq skaner qilingan yoki matnli nusxasini yuklang"
    );
  }
  return "Faylda o'qiladigan matn topilmadi";
}

/**
 * BITTA KITOBNI O'QIYDI VA BO'LAKLARNI YOZADI.
 *
 * ⚠️ QATORNI "EGALLAB OLADI" (compare-and-swap): `pending`/`failed` dan
 * `processing` ga o'tkazish `updateMany` bilan boradi va `count !== 1`
 * bo'lsa ish BAJARILMAYDI. Shu tufayli tugmani ikki marta bosish yoki
 * tiklash passining yuklash bilan ustma-ust tushishi bitta kitobni ikki
 * marta o'qimaydi (bo'laklar ikki barobar bo'lib qolardi).
 *
 * ⚠️ XATO OTMAYDI: natija qatorga yoziladi va chaqiruvchi (fon ishi,
 * cron) uni kutmaydi.
 *
 * ⚠️ FAYL DISKDA: yuklash paytida u allaqachon diskda yotadi va yo'li
 * uzatiladi (`localPath`); qayta o'qishda esa ombordan OQIM bilan
 * vaqtinchalik faylga tushiriladi. Ikkala holatda ham fayl `finally` da
 * o'chiriladi — aks holda vaqtinchalik papka 300 MB lik qoldiqlar bilan
 * to'lib ketardi.
 *
 * @param {string} bookId
 * @param {{localPath?: string}} [options] - yuklash paytidagi vaqtinchalik fayl
 * @returns {Promise<{status: string, reason?: string}>}
 */
async function processBook(bookId, { localPath } = {}) {
  const claimed = await prisma.subjectBook.updateMany({
    where: { id: bookId, status: { in: ["pending", "failed"] } },
    data: {
      status: "processing",
      failReason: null,
      attempts: { increment: 1 },
      // Oldingi urinishning tanish natijasi yangi o'qishga aralashmasin.
      ocrPages: 0,
      ocrTotal: null,
      ocrLanguage: null,
      ocrConfidence: null,
    },
  });
  if (claimed.count !== 1) {
    // Qator boshqa jarayon qo'lida — bizga berilgan vaqtinchalik fayl
    // kerak emas, lekin u diskda qolib ketmasligi kerak.
    if (localPath) await fsp.rm(localPath, { force: true }).catch(() => {});
    return { status: "skipped", reason: "busy" };
  }

  const book = await prisma.subjectBook.findUnique({
    where: { id: bookId },
    select: { id: true, fileKey: true, fileFormat: true },
  });
  if (!book) {
    if (localPath) await fsp.rm(localPath, { force: true }).catch(() => {});
    return { status: "skipped", reason: "missing" };
  }

  /** O'qish tugagach o'chiriladigan fayllar. */
  const temporary = [];

  try {
    let filePath = localPath;
    if (filePath && !fs.existsSync(filePath)) filePath = null;

    if (!filePath) {
      filePath = path.join(TMP_DIR, `read-${bookId}-${Date.now()}.part`);
      await fileStorage.downloadToFile(book.fileKey, filePath);
      temporary.push(filePath);
    } else {
      temporary.push(filePath);
    }

    const stat = await fsp.stat(filePath);
    if (!stat.size) throw new BadRequestError("Fayl bo'sh yoki omborda topilmadi");

    const progress = _progressWriter(bookId);
    let result;
    try {
      result = await _readInWorker(filePath, book.fileFormat, { onProgress: progress.push });
    } finally {
      await progress.close();
    }

    if (!result.chunks.length) {
      /**
       * ⚠️ BO'SH NATIJA — XATO HOLAT, "tayyor" EMAS: `ready` deb belgilansa,
       * mavzu hech qachon topilmasdi va admin nega kitob ishlamayotganini
       * bilmasdi. Sabab ANIQ aytiladi — har biri boshqa harakat talab
       * qiladi (modulni o'rnatish / sifatliroq nusxa / boshqa fayl).
       */
      throw new BadRequestError(_emptyReason(result.ocr));
    }

    await prisma.$transaction(
      async (tx) => {
        // Qayta o'qishda eski bo'laklar qoldiqsiz almashadi.
        await tx.subjectBookChunk.deleteMany({ where: { bookId } });
        for (let start = 0; start < result.chunks.length; start += INSERT_BATCH) {
          await tx.subjectBookChunk.createMany({
            data: result.chunks.slice(start, start + INSERT_BATCH).map((chunk) => ({
              bookId,
              index: chunk.index,
              page: chunk.page,
              heading: chunk.heading,
              text: chunk.text,
            })),
          });
        }
        await tx.subjectBook.update({
          where: { id: bookId },
          data: {
            status: "ready",
            pageCount: result.pageCount ?? null,
            charCount: result.charCount,
            chunkCount: result.chunks.length,
            truncated: Boolean(result.truncated),
            failReason: null,
            processedAt: new Date(),
            ocrPages: result.ocr?.pages ?? 0,
            ocrTotal: result.ocr?.total ?? null,
            ocrLanguage: result.ocr?.language ?? null,
            ocrConfidence: result.ocr?.confidence ?? null,
          },
        });
      },
      // ⚠️ Prisma'ning sukut bo'yicha 5 soniyasi yetmaydi: 6000 bo'lak
      // 12 paketda yoziladi va bu bir necha o'n soniya olishi mumkin.
      { timeout: 120000, maxWait: 20000 },
    );

    logger.info(
      `[SubjectBook] ${bookId}: ${result.chunks.length} bo'lak, ${result.charCount} belgi` +
        (result.ocr?.pages
          ? `, ${result.ocr.pages} bet rasmdan (${result.ocr.language}, ${result.ocr.confidence}%)`
          : "") +
        (result.truncated ? " (matn kesildi)" : ""),
    );
    return { status: "ready" };
  } catch (error) {
    const reason = String(error?.message || "Faylni o'qib bo'lmadi").slice(0, 500);
    await prisma.subjectBook
      .update({ where: { id: bookId }, data: { status: "failed", failReason: reason } })
      .catch(() => {});
    logger.warn(`[SubjectBook] ${bookId} o'qilmadi: ${reason}`);
    return { status: "failed", reason };
  } finally {
    for (const file of temporary) {
      await fsp.rm(file, { force: true }).catch(() => {});
    }
  }
}

/**
 * O'QISH NAVBATI — jarayonda bir vaqtda BITTA kitob.
 *
 * ⚠️ NIMA UCHUN NAVBAT. Skaner qilingan kitobni tanish prosessorni
 * daqiqalab band qiladi. Ilgari har yuklash darhol o'z oqimini ochardi:
 * uch kitob birga yuklansa, uch tanish birga ishlab, API (hamma filial)
 * sekinlashardi. Navbatda turgan kitob `pending` bo'lib ko'rinadi — bu
 * to'g'ri holat.
 *
 * ⚠️ BITTA KITOB NAVBATDA IKKI MARTA TURMAYDI (`queuedBooks`): tiklash passi
 * navbatdagi `pending` kitobni ham ko'radi. Boshqa jarayonda (cluster)
 * navbatga qo'yilgani esa `processBook` dagi CAS egallash bilan ushlanadi.
 */
let processingChain = Promise.resolve();
const queuedBooks = new Set();

/**
 * O'qishni FONDA navbatga qo'yadi (natija kutilmaydi).
 *
 * ⚠️ FILIAL KONTEKSTI QO'LDA USHLANADI: fon ishi so'rov tugagandan keyin
 * davom etadi va `runWithBranch` siz birinchi so'rov "Filial konteksti
 * yo'q" bilan yiqilardi (root `CLAUDE.md` — detached ish qoidasi).
 *
 * @returns {boolean} - navbatga qo'yildimi (allaqachon navbatda bo'lsa `false`)
 */
function enqueueProcessing(bookId, options = {}) {
  if (queuedBooks.has(bookId)) {
    // Vaqtinchalik fayl diskda qolib ketmasin.
    if (options.localPath) fsp.rm(options.localPath, { force: true }).catch(() => {});
    return false;
  }
  queuedBooks.add(bookId);

  const branch = getBranch();
  const run = () =>
    processBook(bookId, options)
      .catch((error) =>
        logger.error(`[SubjectBook] ${bookId} fon ishlovi xatosi: ${error.message}`),
      )
      .finally(() => queuedBooks.delete(bookId));

  processingChain = processingChain.then(() =>
    branch ? runWithBranch(branch, run) : run(),
  );
  return true;
}

/* ═══════════════════════════════════════════════════════════════
   YUKLASH
   ═══════════════════════════════════════════════════════════════ */

/**
 * Fayl xeshini OQIM bilan hisoblaydi (xotiraga olmasdan).
 *
 * ⚠️ `crypto.createHash().update(buffer)` 300 MB ni xotiraga talab qilardi;
 * oqimda esa bir vaqtda faqat 64 KB turadi.
 */
async function _hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest("hex");
}

/**
 * KITOBNI (yoki TEST faylini) YUKLAYDI va o'qishni navbatga qo'yadi.
 *
 * ⚠️ FAYL DISKDAN KELADI (`createDiskFileUpload` → `file.path`), buferdan
 * EMAS: 300 MB lik darslikni xotirada ushlash bitta yuklash bilan butun
 * API ni (hamma filialni) xotirasiz qoldirishi mumkin edi.
 *
 * ⚠️ VAQTINCHALIK FAYL BU YERDA O'CHIRILMAYDI: u o'qish oqimiga beriladi
 * va `processBook` tugagach o'chiradi. Yuklash xato bilan tugasa —
 * chaqiruvchi (controller) tozalaydi.
 *
 * @param {object} payload - `{ subjectId, language, grade, kind, title }`
 * @param {{originalname: string, path: string, mimetype: string, size: number}} file
 * @param {string} actorId
 * @returns {Promise<object>}
 */
async function uploadBook(payload, file, actorId) {
  if (!file?.path) throw new BadRequestError("Fayl yuklanmadi");
  if (!file.size) throw new BadRequestError("Fayl bo'sh");

  const subjectId = String(payload?.subjectId || "").trim();
  if (!subjectId) throw new BadRequestError("Fan tanlanmadi");

  const subject = await prisma.subject.findUnique({
    where: { id: subjectId },
    // ⚠️ `skillTests` — reading/writing manbasi FAQAT shu belgisi yoqilgan
    // fanga yuklanadi (`education.md` §17).
    select: { id: true, name: true, isActive: true, skillTests: true },
  });
  if (!subject) throw new NotFoundError("Fan topilmadi");

  const language = _assertLanguage(payload?.language);
  const grade = _parseGrade(payload?.grade);
  const kind = _assertKind(payload?.kind);

  const { extension, format } = _resolveFormat(file.originalname);
  const title = _resolveTitle(payload?.title, file.originalname);

  const fileHash = await _hashFile(file.path);

  /**
   * ⚠️ BIR NECHTA MANBA YONMA-YON TURADI (biznes qarori, 2026-12-03):
   * yangi kitob yuklash eskisini ALMASHTIRMAYDI va o'chirmaydi — fanga
   * nechta darslik, qo'llanma va test kerak bo'lsa, shuncha yuklanadi va
   * hammasi birga ishlatiladi. Manba faqat QO'LDA o'chiriladi yoki
   * arxivlanadi.
   *
   * ⚠️ FAQAT AYNAN O'SHA FAYL ikki marta yuklanmaydi: bitta fayl korpusga
   * ikki marta tushsa, har mavzuga bir xil parcha ikki marta berilardi —
   * prompt joyi bekorga band bo'lib, savollar xilma-xilligi kamayardi.
   * Tekshiruv FAYL MAZMUNI (SHA-256) bo'yicha: nomi o'zgartirilgan nusxa
   * ham ushlanadi. Boshqa til, boshqa sinf yoki boshqa tur bilan yuklangan
   * BOSHQA fayl esa bemalol qo'shiladi.
   */
  const duplicate = await prisma.subjectBook.findFirst({
    where: { subjectId, fileHash, isActive: true },
    select: { id: true, title: true, language: true, grade: true },
  });
  if (duplicate) {
    throw new ConflictError(
      `Bu fayl shu fanga allaqachon yuklangan: "${duplicate.title}"` +
        ` (${languageLabel(duplicate.language)}${
          duplicate.grade ? `, ${formatGrade(duplicate.grade)}` : ""
        })`,
      { bookId: duplicate.id },
    );
  }

  const key = `subject-books/${subjectId}/${Date.now()}-${crypto
    .randomBytes(6)
    .toString("hex")}.${extension}`;

  // ⚠️ MAXFIY va OQIM BILAN: ochiq havola berilmaydi va fayl xotiraga
  // olinmaydi (fayl sarlavhasidagi izoh).
  const stored = await fileStorage.uploadPrivateFile({
    key,
    filePath: file.path,
    contentType: file.mimetype || "application/octet-stream",
    size: file.size,
  });

  let book;
  try {
    book = await prisma.subjectBook.create({
      data: {
        subjectId,
        language,
        grade,
        title,
        kind,
        fileKey: stored.key,
        fileName: String(file.originalname || "").slice(0, 255),
        fileFormat: format,
        mimeType: String(file.mimetype || "application/octet-stream").slice(0, 120),
        sizeBytes: file.size,
        fileHash,
        uploadedBy: actorId,
      },
      include: BOOK_INCLUDE,
    });
  } catch (error) {
    // Qator yozilmasa fayl omborda YETIM qolmasligi kerak.
    await fileStorage.deleteObject(stored.key).catch(() => {});
    throw error;
  }

  /**
   * ⚠️ FAYLNI O'QISH OQIMIGA O'Z YO'LI BILAN BERAMIZ: multer'ning
   * vaqtinchalik fayli so'rov tugagach o'chirilishi mumkin, o'qish esa
   * FONDA davom etadi. Shuning uchun fayl avval servisning o'z papkasiga
   * ko'chiriladi.
   *
   * ⚠️ `rename` ISHLAMASA (vaqtinchalik papka boshqa diskda — `EXDEV`)
   * o'qish BARIBIR ishlaydi: yo'l berilmasa `processBook` faylni ombordan
   * o'zi tushirib oladi. Ya'ni bu TEZLASHTIRISH, shart emas.
   */
  let workPath = null;
  try {
    await fsp.mkdir(TMP_DIR, { recursive: true });
    workPath = path.join(TMP_DIR, `work-${book.id}.${extension}`);
    await fsp.rename(file.path, workPath);
  } catch (error) {
    logger.warn(
      `[SubjectBook] ${book.id}: vaqtinchalik faylni ko'chirib bo'lmadi (${error.code || error.message}) — ombordan o'qiladi`,
    );
    workPath = null;
  }

  enqueueProcessing(book.id, { localPath: workPath });
  return _shape(book, await _loadUploaders([book.uploadedBy]));
}

/* ═══════════════════════════════════════════════════════════════
   REGISTR
   ═══════════════════════════════════════════════════════════════ */

/**
 * MANBA TURLARI RO'YXATI.
 *
 * ⚠️ BITTA TUR QOLDI (`KINDS` izohi), lekin yo'l saqlanadi: panel
 * ro'yxatni SERVERDAN oladi va kelajakda tur qo'shilsa, eskirgan ekran
 * ham to'g'ri ro'yxatni ko'rsatadi. `subjectId` endi ta'sir qilmaydi.
 *
 * @returns {Promise<Array<{key: string, label: string}>>}
 */
async function listKindsForSubject() {
  return KINDS.map((key) => ({ key, label: KIND_LABELS[key] }));
}

/**
 * Kitoblar ro'yxati (sahifalangan).
 *
 * ⚠️ QIDIRUV VA FILTR SQL DARAJASIDA (`devices.md` §10 dagi AYNI qoida):
 * xotirada filtrlangan ro'yxat sahifalashdan keyin "topilmadi" deb yolg'on
 * gapirardi.
 */
async function listBooks(query = {}, { page = 1, limit = 20, skip = 0 } = {}) {
  const where = {};

  if (query.subjectId) where.subjectId = String(query.subjectId);
  if (query.language) where.language = _assertLanguage(query.language);
  if (query.kind) where.kind = _assertKind(query.kind);
  if (query.status) {
    const statuses = String(query.status)
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value in STATUS_LABELS);
    if (statuses.length) where.status = { in: statuses };
  }
  if (query.grade === "none") where.grade = null;
  else if (query.grade !== undefined && query.grade !== "") {
    where.grade = _parseGrade(query.grade);
  }
  if (query.isActive === "true") where.isActive = true;
  else if (query.isActive === "false") where.isActive = false;

  const search = String(query.search || "").trim();
  if (search) {
    where.OR = [
      { title: { contains: search, mode: "insensitive" } },
      { fileName: { contains: search, mode: "insensitive" } },
    ];
  }

  const [rows, total] = await Promise.all([
    prisma.subjectBook.findMany({
      where,
      include: { ...BOOK_INCLUDE, _count: { select: { questions: true } } },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.subjectBook.count({ where }),
  ]);

  const uploaders = await _loadUploaders(rows.map((row) => row.uploadedBy));
  return { items: rows.map((row) => _shape(row, uploaders)), total, page, limit };
}

/**
 * Bitta kitob — bo'laklarning bir nechta namunasi bilan.
 *
 * ⚠️ NAMUNA KERAK: "kitob tayyor" degan yozuvning o'zi hech narsani
 * isbotlamaydi. Admin matn haqiqatan to'g'ri o'qilganini (kodlash buzilmagan,
 * sarlavhalar joyida) KO'RISHI kerak — aks holda buzuq matndan yozilgan
 * savollar faqat o'quvchi ekranida ma'lum bo'lardi.
 */
async function getBook(bookId, { sampleSize = 5 } = {}) {
  const book = await prisma.subjectBook.findUnique({
    where: { id: bookId },
    include: { ...BOOK_INCLUDE, _count: { select: { questions: true } } },
  });
  if (!book) throw new NotFoundError("Kitob topilmadi");

  const uploaders = await _loadUploaders([book.uploadedBy]);
  const samples = book.chunkCount
    ? await prisma.subjectBookChunk.findMany({
        where: { bookId },
        select: { index: true, page: true, heading: true, text: true },
        orderBy: { index: "asc" },
        take: Math.max(1, Math.min(sampleSize, 20)),
      })
    : [];

  return {
    ...(_shape(book, uploaders) || {}),
    samples: samples.map((chunk) => ({
      index: chunk.index,
      page: chunk.page,
      heading: chunk.heading,
      // Namuna — ko'rish uchun, o'qish uchun emas: uzun matn javobni
      // bekorga kattalashtirardi.
      text: chunk.text.length > 600 ? `${chunk.text.slice(0, 600)}…` : chunk.text,
    })),
  };
}

/** Sarlavha / til / sinf tahriri (faylga tegilmaydi). */
async function updateBook(bookId, payload = {}) {
  const book = await prisma.subjectBook.findUnique({
    where: { id: bookId },
    select: { id: true },
  });
  if (!book) throw new NotFoundError("Kitob topilmadi");

  const data = {};
  if (payload.title !== undefined) {
    const title = String(payload.title || "").trim();
    if (!title) throw new BadRequestError("Sarlavha bo'sh bo'lmasligi kerak");
    data.title = title.slice(0, 200);
  }
  if (payload.language !== undefined) data.language = _assertLanguage(payload.language);
  if (payload.grade !== undefined) data.grade = _parseGrade(payload.grade);
  if (payload.isActive !== undefined) data.isActive = Boolean(payload.isActive);

  if (!Object.keys(data).length) throw new BadRequestError("O'zgartiriladigan maydon yo'q");

  const updated = await prisma.subjectBook.update({
    where: { id: bookId },
    data,
    include: BOOK_INCLUDE,
  });
  return _shape(updated, await _loadUploaders([updated.uploadedBy]));
}

/**
 * QAYTA O'QISH — "o'qilmadi" bo'lgan yoki fayl to'g'rilanganidan keyin.
 *
 * ⚠️ `attempts` NOLGA TUSHIRILADI: bu ONGLI qaror (admin tugmani bosdi),
 * avtomatik tiklash chegarasi esa buzuq faylni cheksiz aylantirmaslik
 * uchun — ikkisini aralashtirsak, tugma hech narsa qilmaydigan holatga
 * tushib qolardi.
 */
async function reprocessBook(bookId) {
  const book = await prisma.subjectBook.findUnique({
    where: { id: bookId },
    select: { id: true, status: true },
  });
  if (!book) throw new NotFoundError("Kitob topilmadi");
  if (book.status === "processing") {
    throw new ConflictError("Kitob hozir o'qilmoqda — tugashini kutib turing");
  }

  await prisma.subjectBook.update({
    where: { id: bookId },
    data: { status: "pending", failReason: null, attempts: 0 },
  });
  enqueueProcessing(bookId);
  return { status: "pending" };
}

/**
 * O'CHIRISH — QO'LDA, SHARTSIZ.
 *
 * ⚠️ MANBA O'Z-O'ZIDAN YO'QOLMAYDI (biznes qarori, 2026-12-03): yangi
 * fayl yuklash eskisini almashtirmaydi, ya'ni ro'yxatdan chiqishning
 * YAGONA yo'li — shu amal yoki arxivlash. Shu sababli bu yerda to'siq
 * YO'Q: admin "bu kitob kerak emas" deb qaror qilgan bo'lsa, tizim uni
 * qaytarib so'ramaydi.
 *
 * ⚠️ UNDAN YOZILGAN SAVOLLAR QOLADI va o'chirilmaydi: ular tasdiqlangan
 * va testda ishlatilgan bo'lishi mumkin. Faqat "qaysi kitobdan" izi
 * yo'qoladi (`source_book_id` → `NULL`, FK `SET NULL`), va javobda shu
 * son qaytariladi — panel buni oldindan ogohlantirish uchun ishlatadi.
 *
 * ⚠️ IZ SAQLANISHI KERAK bo'lsa ARXIVLASH bor (`isActive: false`):
 * arxivlangan manbadan yangi savol yozilmaydi, lekin proveniyans qoladi.
 */
async function deleteBook(bookId) {
  const book = await prisma.subjectBook.findUnique({
    where: { id: bookId },
    select: {
      id: true,
      fileKey: true,
      title: true,
      _count: { select: { questions: true } },
    },
  });
  if (!book) throw new NotFoundError("Kitob topilmadi");

  // ⚠️ Avval QATOR, keyin fayl: fayl o'chib qator qolsa, manba "tayyor"
  // ko'rinib, qayta o'qishda faylsiz yiqilardi. Bu tartibda eng yomon
  // holat — omborda yetim fayl, ya'ni ko'rinadigan va tuzatiladigan muammo.
  await prisma.subjectBook.delete({ where: { id: bookId } });
  await fileStorage.deleteObject(book.fileKey).catch((error) => {
    logger.warn(`[SubjectBook] ${bookId} fayli o'chmadi (${book.fileKey}): ${error.message}`);
  });

  return {
    deleted: true,
    title: book.title,
    /** Manbaga ishora qilgan savollar soni — o'chmadi, faqat izi uzildi. */
    unlinkedQuestions: book._count.questions,
  };
}

/**
 * YUKLAB OLISH — IMZOLANGAN HAVOLA (fayl server orqali o'tmaydi).
 *
 * ⚠️ `getObjectBuffer` ISHLATILMAYDI: u 300 MB lik faylni asosiy jarayon
 * xotirasiga olardi va bir vaqtda ikki admin yuklab olsa server
 * xotirasiz qolardi. Imzolangan havola (1 soat) bilan faylni mijoz
 * to'g'ridan-to'g'ri ombordan oladi — maxfiylik saqlanadi, chunki havola
 * faqat ruxsat tekshiruvidan o'tgan so'rovdan keyin beriladi
 * (`social.md` §2 dagi "bucket ichida hammasi private" bilan AYNI naqsh).
 *
 * ⚠️ LOKAL DEV REJIMIDA imzolangan havola yo'q: o'sha holatda fayl yo'li
 * qaytadi va controller uni `res.download` bilan yuboradi (oqim bilan).
 *
 * @returns {Promise<{url: string|null, filePath: string|null, fileName: string, mimeType: string}>}
 */
async function downloadBook(bookId) {
  const book = await prisma.subjectBook.findUnique({
    where: { id: bookId },
    select: { id: true, fileKey: true, fileName: true, mimeType: true },
  });
  if (!book) throw new NotFoundError("Kitob topilmadi");

  const fileName = book.fileName || `kitob-${book.id}`;
  const mimeType = book.mimeType || "application/octet-stream";

  if (!fileStorage.isLocalStorage) {
    const url = await fileStorage.createSignedGetUrl({
      key: book.fileKey,
      expiresIn: 3600,
      download: fileName,
    });
    if (!url) throw new NotFoundError("Fayl omborda topilmadi");
    return { url, filePath: null, fileName, mimeType };
  }

  const filePath = path.resolve(fileStorage.LOCAL_PRIVATE_DIR, book.fileKey);
  if (!filePath.startsWith(path.resolve(fileStorage.LOCAL_PRIVATE_DIR))) {
    throw new NotFoundError("Fayl omborda topilmadi");
  }
  if (!fs.existsSync(filePath)) throw new NotFoundError("Fayl omborda topilmadi");

  return { url: null, filePath, fileName, mimeType };
}

/* ═══════════════════════════════════════════════════════════════
   TIKLASH
   ═══════════════════════════════════════════════════════════════ */

/**
 * `processing` DA QOTGAN QATORLARNI TIKLAYDI.
 *
 * ⚠️ Server o'qish o'rtasida qayta ishga tushsa (deploy, qulash) qator
 * `processing` holatida abadiy qolib ketardi va admin nima bo'lganini
 * bilmasdi. Urinish CHEKLI (`MAX_AUTO_ATTEMPTS`): aks holda o'qilmaydigan
 * fayl har qayta ishga tushishda prosessorni bekorga yeb turardi.
 */
async function recoverStuck({ limit = 20 } = {}) {
  const threshold = new Date(Date.now() - STUCK_AFTER_MS);
  const stuck = await prisma.subjectBook.findMany({
    /**
     * ⚠️ `pending` HAM: navbat xotirada, ya'ni server navbatdagi kitob
     * o'qilishidan OLDIN qayta ishga tushsa, qator abadiy `pending`
     * qolardi — hech kim uni qayta navbatga qo'ymasdi.
     *
     * ⚠️ ISHLAYOTGAN KITOB BU YERGA TUSHMAYDI: o'qish har ~10 soniyada
     * holatini yozadi (`_progressWriter`) va `updatedAt` yangilanadi.
     */
    where: { status: { in: ["processing", "pending"] }, updatedAt: { lt: threshold } },
    select: { id: true, status: true, attempts: true },
    orderBy: { updatedAt: "asc" },
    take: limit,
  });
  if (!stuck.length) return { found: 0, requeued: 0, failed: 0 };

  let requeued = 0;
  let failed = 0;

  for (const book of stuck) {
    if (book.status === "pending") {
      if (enqueueProcessing(book.id)) requeued += 1;
      continue;
    }

    if (book.attempts >= MAX_AUTO_ATTEMPTS) {
      const marked = await prisma.subjectBook.updateMany({
        where: { id: book.id, status: "processing" },
        data: {
          status: "failed",
          failReason:
            "O'qish tugamadi (server qayta ishga tushgan bo'lishi mumkin). \"Qayta o'qish\" tugmasini bosing",
        },
      });
      failed += marked.count;
      continue;
    }

    // CAS: oraliqda o'qish tugagan bo'lsa tegilmaydi.
    const released = await prisma.subjectBook.updateMany({
      where: { id: book.id, status: "processing" },
      data: { status: "pending" },
    });
    if (released.count !== 1) continue;
    // Navbat orqali: bir vaqtda bir nechta kitobni o'qish prosessor va
    // xotirani yeb qo'yardi. Cron uni KUTMAYDI — 10 daqiqalik tanish keyingi
    // cron bilan ustma-ust tushmasin.
    if (enqueueProcessing(book.id)) requeued += 1;
  }

  return { found: stuck.length, requeued, failed };
}

module.exports = {
  LIMITS,
  MAX_FILE_MB,
  TMP_DIR,
  FORMAT_BY_EXTENSION,
  FORMAT_LABELS,
  STATUS_LABELS,
  KINDS,
  KIND_LABELS,
  LEGACY_KINDS,
  STUCK_AFTER_MS,
  MAX_AUTO_ATTEMPTS,
  uploadBook,
  listBooks,
  listKindsForSubject,
  getBook,
  updateBook,
  reprocessBook,
  deleteBook,
  downloadBook,
  processBook,
  enqueueProcessing,
  recoverStuck,
  _resolveFormat,
  _resolveTitle,
  _parseGrade,
  _assertKind,
};
