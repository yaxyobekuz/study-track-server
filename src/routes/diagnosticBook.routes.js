/**
 * DIAGNOSTIKA — KITOB VA TEST MANBALARI (`/diagnostic-books`).
 *
 * To'liq qoida: `.claude/rules/education.md` §16.
 *
 * ⚠️ ALOHIDA ROUTER, `diagnostic.routes.js` ICHIDA EMAS: o'sha faylda
 * `router.use(authorizePermission(DIAGNOSTICS_ANALYTICS))` qatoridan
 * KEYINGI hamma yo'l tahlil ruxsatini talab qiladi — kitob yuklashning esa
 * tahlilga aloqasi yo'q va u huquqni bekorga kengaytirardi (savollar,
 * testlar va urinishlar ham shu sababdan alohida routerda).
 */

const express = require("express");
const router = express.Router();

const {
  uploadBook,
  listBooks,
  getMeta,
  getBook,
  updateBook,
  reprocessBook,
  deleteBook,
  downloadBook,
} = require("../controllers/subjectBook.controller");

const {
  protect,
  authorizePermission,
  authorizeSection,
} = require("../middleware/auth.middleware");
const { PERMISSIONS, SECTIONS } = require("../utils/permissions");
const { validateObjectId } = require("../middleware/validate.middleware");
const {
  createDiskFileUpload,
  handleFileUploadError,
} = require("../middleware/fileUpload.middleware");
const { MAX_FILE_MB, TMP_DIR } = require("../services/subjectBook.service");

router.use(protect);
router.use(authorizeSection(SECTIONS.DIAGNOSTICS));

/**
 * ⚠️ YUKLASH DISKKA, XOTIRAGA EMAS (`createDiskFileUpload`): 300 MB lik
 * darslikni xotirada ushlash bitta yuklash bilan butun API ni (hamma
 * filialni) xotirasiz qoldirishi mumkin edi.
 *
 * ⚠️ GLOBAL YUKLASH CHEGARASI KO'TARILMAYDI — faqat shu marshrutda
 * (`MAX_FILE_MB`). Aks holda har bir yuklash yo'li 300 MB qabul qilib
 * ketardi.
 */
router.post(
  "/",
  authorizePermission(PERMISSIONS.DIAGNOSTICS_BOOKS),
  createDiskFileUpload({
    fieldName: "file",
    categories: ["bookSource"],
    maxFileSizeMb: MAX_FILE_MB,
    tmpDir: TMP_DIR,
  }),
  handleFileUploadError,
  uploadBook,
);

// ⚠️ `/meta` — `/:id` DAN OLDIN: "meta" id emas va `validateObjectId` uni
// rad etardi (`topic.routes.js` dagi AYNI tartib).
router.get("/meta", authorizePermission(PERMISSIONS.DIAGNOSTICS_VIEW), getMeta);

router.get("/", authorizePermission(PERMISSIONS.DIAGNOSTICS_VIEW), listBooks);

// ⚠️ Faylning O'ZI — `books` ruxsati bilan, `view` BILAN EMAS: kitob
// mualliflik huquqi bilan himoyalangan material va ro'yxatni ko'rish uni
// yuklab olish huquqini bermaydi (`devices.reports` bilan AYNI mulohaza).
router.get(
  "/:id/download",
  validateObjectId("id"),
  authorizePermission(PERMISSIONS.DIAGNOSTICS_BOOKS),
  downloadBook,
);

router.get(
  "/:id",
  validateObjectId("id"),
  authorizePermission(PERMISSIONS.DIAGNOSTICS_VIEW),
  getBook,
);

router.patch(
  "/:id",
  validateObjectId("id"),
  authorizePermission(PERMISSIONS.DIAGNOSTICS_BOOKS),
  updateBook,
);

router.post(
  "/:id/reprocess",
  validateObjectId("id"),
  authorizePermission(PERMISSIONS.DIAGNOSTICS_BOOKS),
  reprocessBook,
);

router.delete(
  "/:id",
  validateObjectId("id"),
  authorizePermission(PERMISSIONS.DIAGNOSTICS_BOOKS),
  deleteBook,
);

module.exports = router;
