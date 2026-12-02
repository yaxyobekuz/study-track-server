/**
 * ISTORIYALAR, MEDIA VA SHIKOYATLAR — `/api/social/*`.
 *
 * ⚠️ SUKUT — FAQAT XODIM. O'quvchi va ota-onaga ochiq yo'llar fayl
 * o'rtasidagi `router.use(staffOnly)` dan OLDIN aniq sanab o'tilgan.
 *
 * ⚠️ RUXSAT KALITI YO'Q (`stories.moderate` dan tashqari): huquq XODIM
 * BO'LISHDAN keladi — `/tutor-groups/my` va `/class-leaders/my` bilan
 * AYNI qoida. Kalit qo'yilsa, yangi o'qituvchi uni kimdir qo'lda
 * bergunicha lentani umuman ko'rmasdi.
 */

const express = require("express");
const rateLimit = require("express-rate-limit");
// ⚠️ IPv6 uchun MAJBURIY: `express-rate-limit` v8 xom IP'ni kalit qilib
// olishni rad etadi (bitta /64 tarmoqdan cheksiz manzil chiqarib, chegarani
// aylanib o'tish mumkin). Odam tokeni bo'lmagan holat uchun zaxira kalit.
const { ipKeyGenerator } = require("express-rate-limit");

const router = express.Router();

const { protect, authorizePermission } = require("../middleware/auth.middleware");
const { validateObjectId } = require("../middleware/validate.middleware");
const { createSingleFileUpload } = require("../middleware/fileUpload.middleware");
const { PERMISSIONS } = require("../utils/permissions");
const socialAccess = require("../services/socialAccess.service");
const controller = require("../controllers/social.controller");

/**
 * TEZLIK CHEGARALARI — bir odamga.
 *
 * ⚠️ `keyGenerator` FOYDALANUVCHI BO'YICHA, IP bo'yicha EMAS: maktabda
 * hamma bitta NAT ortida turadi, ya'ni IP bo'yicha chegara bitta
 * o'qituvchining faolligi sababli butun maktabni to'sib qo'yardi.
 */
const perUser = (max, windowMs, message) =>
  rateLimit({
    max,
    windowMs,
    keyGenerator: (req) => (req.user?.id ? String(req.user.id) : ipKeyGenerator(req.ip)),
    message: { success: false, message },
  });

const commentLimiter = perUser(20, 60_000, "Juda ko'p izoh yozildi, biroz kuting");
const likeLimiter = perUser(60, 60_000, "Juda ko'p urinish, biroz kuting");
const viewLimiter = perUser(30, 60_000, "Juda ko'p so'rov, biroz kuting");
const uploadLimiter = perUser(30, 60_000, "Juda ko'p fayl yuklandi, biroz kuting");

router.use(protect);
router.use((req, res, next) => {
  socialAccess.assertEnabled(req.branch);
  next();
});

/**
 * ⚠️ UCH XIL ODAM, UCH DARVOZA (biznes qarori, 2026-11-27):
 *   `noParent`   — xodim va o'quvchi (sinf chatidagi ovoz/rasm uchun);
 *                  o'quvchi nimani yuklay olishi `socialMedia.helpers.js`
 *                  (`STUDENT_UPLOADS`) da;
 *   `anyViewer`  — xodim, o'quvchi va ota-ona: istoriyani ko'rish, layk,
 *                  shikoyat. Nimani ko'rishi `story.service.js` da;
 *   `staffOnly`  — QOLGAN HAMMASI.
 *
 * ⚠️ SUKUT — XODIM: ochiq yo'llar yuqorida ANIQ sanab o'tiladi, keyin
 * `router.use(staffOnly)` turadi. Keyin qo'shilgan har bir yo'l o'z-o'zidan
 * faqat xodimga ochiq bo'ladi — unutilgan darvoza o'quvchiga yo'l ochmaydi
 * (`finance.md` §15 bilan AYNI mulohaza: darvoza BITTA joyda).
 */
const staffOnly = (req, res, next) => {
  socialAccess.assertStaff(req.user, req.sessionChannel);
  next();
};
const noParent = (req, res, next) => {
  socialAccess.assertNotParentChannel(req.sessionChannel);
  next();
};

/* ─────────────────────────── MEDIA ─────────────────────────── */

router.post("/uploads", noParent, uploadLimiter, controller.createUpload);
router.post("/uploads/:id/complete", noParent, validateObjectId("id"), controller.completeUpload);
// LOKAL DEV: presign bo'lmaganda ilova faylni serverga yuboradi.
// ⚠️ `createSingleFileUpload` MAJBURIY (bare `multer` EMAS): u filial
// kontekstini saqlaydi (`fileUpload.middleware.js` izohi).
router.post(
  "/uploads/:id/binary",
  noParent,
  validateObjectId("id"),
  ...createSingleFileUpload({
    fieldName: "file",
    categories: ["image", "video", "socialAudio", "document"],
  }),
  controller.putBinary,
);
// Kim ochishi `controller.getMedia` da (egasi / istoriya / lenta / suhbat a'zosi).
router.get("/media/:id", validateObjectId("id"), controller.getMedia);

/* ───────────── ISTORIYALAR — xodim, o'quvchi va ota-ona ───────────── */

// ⚠️ STATIK YO'LLAR `/:id` DAN OLDIN: aks holda "feed" va "quota"
// istoriya id si sifatida o'qilardi.
router.get("/stories/feed", controller.getFeed);
router.get("/stories/quota", staffOnly, controller.getQuota);
router.post("/stories/views", viewLimiter, controller.recordViews);
router.post("/stories", staffOnly, controller.createStory);

router.get("/stories/:id", validateObjectId("id"), controller.getStory);
router.post("/stories/:id/like", validateObjectId("id"), likeLimiter, controller.likeStory);
router.delete("/stories/:id/like", validateObjectId("id"), likeLimiter, controller.unlikeStory);
router.get("/users/:userId/stories", validateObjectId("userId"), controller.getUserStories);

// Shikoyat — o'quvchi va ota-ona ham (faqat o'zi ko'radigan narsaga).
router.post("/reports", controller.createReport);

/* ───────────────────── QOLGANI — FAQAT XODIM ───────────────────── */

router.use(staffOnly);

router.delete("/stories/:id", validateObjectId("id"), controller.deleteStory);
router.get("/stories/:id/viewers", validateObjectId("id"), controller.listViewers);
router.get("/stories/:id/likes", validateObjectId("id"), controller.listLikes);
router.get("/stories/:id/comments", validateObjectId("id"), controller.listComments);
router.post(
  "/stories/:id/comments",
  validateObjectId("id"),
  commentLimiter,
  controller.addComment,
);
router.patch(
  "/stories/:id/comments/:commentId",
  validateObjectId("id"),
  validateObjectId("commentId"),
  commentLimiter,
  controller.editComment,
);
router.delete(
  "/stories/:id/comments/:commentId",
  validateObjectId("id"),
  validateObjectId("commentId"),
  controller.deleteComment,
);

// Nomaqbul profil rasmini olib tashlash — moderator huquqi
router.delete(
  "/users/:userId/avatar",
  validateObjectId("userId"),
  authorizePermission(PERMISSIONS.STORIES_MODERATE),
  controller.removeUserAvatar,
);

router.get(
  "/reports",
  authorizePermission(PERMISSIONS.STORIES_MODERATE),
  controller.listReports,
);
router.patch(
  "/reports/:id/resolve",
  validateObjectId("id"),
  authorizePermission(PERMISSIONS.STORIES_MODERATE),
  controller.resolveReport,
);

module.exports = router;
