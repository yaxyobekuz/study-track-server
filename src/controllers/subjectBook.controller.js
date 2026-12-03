/**
 * FANNING KITOBI VA TEST MANBALARI — AI SAVOL YOZGANDA BIRINCHI MANBA.
 *
 * Qoida: `.claude/rules/education.md` §16. Bu qatlam YUPQA: tekshiruv va
 * qaror `subjectBook.service.js` da.
 */

const fs = require("fs/promises");
const asyncHandler = require("../middleware/async.middleware");
const bookService = require("../services/subjectBook.service");
const { getPaginationParams, formatPaginationResponse } = require("../utils/pagination");
const {
  TEACHING_LANGUAGES,
  TEACHING_LANGUAGE_LABELS,
} = require("../helpers/teachingLanguage.helpers");

/**
 * Manbani yuklaydi (kitob yoki test fayli).
 *
 * @route POST /api/diagnostic-books
 * @access `diagnostics.books`
 */
const uploadBook = asyncHandler(async (req, res) => {
  try {
    const book = await bookService.uploadBook(req.body, req.file, req.user.id);
    res.status(201).json({
      success: true,
      message: `"${book.title}" yuklandi. Matn fonda o'qilmoqda — holat ro'yxatda ko'rinadi.`,
      data: book,
    });
  } finally {
    /**
     * ⚠️ VAQTINCHALIK FAYL HAR HOLATDA TOZALANADI. Muvaffaqiyatli yo'lda
     * servis uni O'ZI boshqa papkaga ko'chiradi (o'qish oqimi uchun), ya'ni
     * bu yerdagi o'chirish "fayl yo'q" bilan tugaydi va bu normal hol. Xato
     * yo'lda esa 300 MB lik fayl diskda qolib ketardi.
     */
    if (req.file?.path) {
      await fs.rm(req.file.path, { force: true }).catch(() => {});
    }
  }
});

/**
 * Manbalar ro'yxati (sahifalangan).
 *
 * @route GET /api/diagnostic-books
 * @access `diagnostics.view`
 */
const listBooks = asyncHandler(async (req, res) => {
  const pagination = getPaginationParams(req);
  const result = await bookService.listBooks(req.query, pagination);
  res.json(
    formatPaginationResponse(result.items, result.total, result.page, result.limit),
  );
});

/**
 * Tanlagichlar uchun katalog: turlar, tillar, formatlar, holatlar va chegara.
 *
 * ⚠️ YORLIQLAR SERVERDAN: panelda nusxa yuritilsa, yangi tur qo'shilganda
 * ikkisi bir-biridan uzoqlashardi (`dates.md` dagi "yagona manba" mulohazasi).
 *
 * ⚠️ `subjectId` BERILSA TURLAR SHU FANGA KESILADI (`education.md` §17):
 * reading/writing faqat "Reading / Writing testlari" yoqilgan fanga
 * (amalda — ingliz tiliga) yuklanadi. Qaror SERVERDA bo'lgani uchun
 * panelda ikkinchi nusxa yuritilmaydi va eskirgan ekran ham ortiqcha
 * tanlovni ko'rsata olmaydi.
 *
 * @route GET /api/diagnostic-books/meta
 * @access `diagnostics.view`
 */
const getMeta = asyncHandler(async (req, res) => {
  const kinds = await bookService.listKindsForSubject(req.query.subjectId);

  res.json({
    success: true,
    data: {
      kinds,
      languages: TEACHING_LANGUAGES.map((key) => ({
        key,
        label: TEACHING_LANGUAGE_LABELS[key],
      })),
      formats: Object.entries(bookService.FORMAT_LABELS).map(([key, label]) => ({
        key,
        label,
      })),
      statuses: Object.entries(bookService.STATUS_LABELS).map(([key, label]) => ({
        key,
        label,
      })),
      maxFileMb: bookService.MAX_FILE_MB,
      acceptedExtensions: [...new Set(Object.keys(bookService.FORMAT_BY_EXTENSION))],
    },
  });
});

/**
 * Bitta manba — o'qilgan matnning namunalari bilan.
 *
 * @route GET /api/diagnostic-books/:id
 * @access `diagnostics.view`
 */
const getBook = asyncHandler(async (req, res) => {
  const book = await bookService.getBook(req.params.id, {
    sampleSize: Number(req.query.samples) || 5,
  });
  res.json({ success: true, data: book });
});

/**
 * Sarlavha / til / sinf / arxiv holatini o'zgartiradi.
 *
 * @route PATCH /api/diagnostic-books/:id
 * @access `diagnostics.books`
 */
const updateBook = asyncHandler(async (req, res) => {
  const book = await bookService.updateBook(req.params.id, req.body);
  res.json({ success: true, message: "Saqlandi", data: book });
});

/**
 * Matnni qayta o'qiydi.
 *
 * @route POST /api/diagnostic-books/:id/reprocess
 * @access `diagnostics.books`
 */
const reprocessBook = asyncHandler(async (req, res) => {
  const result = await bookService.reprocessBook(req.params.id);
  res.json({
    success: true,
    message: "Fayl qayta o'qishga qo'yildi — holat ro'yxatda yangilanadi",
    data: result,
  });
});

/**
 * Manbani o'chiradi (QO'LDA, shartsiz).
 *
 * @route DELETE /api/diagnostic-books/:id
 * @access `diagnostics.books`
 */
const deleteBook = asyncHandler(async (req, res) => {
  const result = await bookService.deleteBook(req.params.id);
  res.json({
    success: true,
    message:
      `"${result.title}" o'chirildi` +
      (result.unlinkedQuestions
        ? `. Undan yozilgan ${result.unlinkedQuestions} ta savol bankda qoladi`
        : ""),
    data: result,
  });
});

/**
 * Faylni yuklab olish.
 *
 * ⚠️ FAYL SERVER XOTIRASIDAN O'TMAYDI: ombordagi obyekt uchun imzolangan
 * havolaga yo'naltiriladi (1 soat), lokal dev rejimida esa fayl oqim bilan
 * yuboriladi. 300 MB lik faylni buferga olish bir vaqtda ikki admin yuklab
 * olganda serverni xotirasiz qoldirardi.
 *
 * @route GET /api/diagnostic-books/:id/download
 * @access `diagnostics.books`
 */
const downloadBook = asyncHandler(async (req, res) => {
  const file = await bookService.downloadBook(req.params.id);
  if (file.url) return res.redirect(file.url);
  return res.download(file.filePath, file.fileName);
});

module.exports = {
  uploadBook,
  listBooks,
  getMeta,
  getBook,
  updateBook,
  reprocessBook,
  deleteBook,
  downloadBook,
};
