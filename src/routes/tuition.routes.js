/**
 * TO'LOV KUZATUVI — `/api/tuition/*`.
 *
 * ⚠️ FAQAT XODIM (ota-ona kanali va o'quvchi — 403): darvoza `router.use`
 * da. Kim nimani ko'rishi (tyutor — o'z sinfi, rahbar — o'z filiali,
 * ta'sischi — hammasi) `tuitionAccess.service.js` da.
 *
 * ⚠️ BU MOLIYA EMAS: endpointlar hisob-faktura, to'lov va kassaga yozmaydi.
 *
 * ⚠️ TUZATISH YO'LLARI AYNI DARVOZADAN O'TADI: belgini qaytarish
 * (`PUT …/state { state: "unpaid" }`), va'da sanasini o'chirish, izohni
 * tahrirlash, chekni va qo'ng'iroq yozuvini o'chirish — ularga alohida,
 * yumshoqroq shart YO'Q (tugma orqali huquq oshirib olinmasin).
 */

const express = require("express");
const rateLimit = require("express-rate-limit");
const { ipKeyGenerator } = require("express-rate-limit");

const router = express.Router();

const { protect } = require("../middleware/auth.middleware");
const { validateObjectId } = require("../middleware/validate.middleware");
const socialAccess = require("../services/socialAccess.service");
const controller = require("../controllers/tuition.controller");

const writeLimiter = rateLimit({
  max: 120,
  windowMs: 60_000,
  keyGenerator: (req) => (req.user?.id ? String(req.user.id) : ipKeyGenerator(req.ip)),
  message: { success: false, message: "Juda ko'p so'rov, biroz kuting" },
});

router.use(protect);
router.use((req, res, next) => {
  socialAccess.assertStaff(req.user, req.sessionChannel);
  next();
});

router.get("/me", controller.me);
router.get("/home", controller.home);
router.get("/classes", controller.classes);
router.get("/classes/:classId/students", validateObjectId("classId"), controller.students);
router.post("/calls", writeLimiter, controller.recordCall);
router.put(
  "/students/:studentId/state",
  validateObjectId("studentId"),
  writeLimiter,
  controller.setState,
);

/* ─── TUZATISHLAR (xato belgi, sana, izoh, chek, yozuv) ─── */
router.delete(
  "/students/:studentId/promise",
  validateObjectId("studentId"),
  writeLimiter,
  controller.clearPromise,
);
router.patch(
  "/students/:studentId/note",
  validateObjectId("studentId"),
  writeLimiter,
  controller.setNote,
);
router.get("/students/:studentId/calls", validateObjectId("studentId"), controller.calls);
router.patch("/calls/:callId", validateObjectId("callId"), writeLimiter, controller.editCall);
router.delete("/calls/:callId", validateObjectId("callId"), writeLimiter, controller.deleteCall);

router.get("/students/:studentId/receipts", validateObjectId("studentId"), controller.receipts);
router.delete(
  "/receipts/:receiptId",
  validateObjectId("receiptId"),
  writeLimiter,
  controller.deleteReceipt,
);
router.get("/reports/daily", controller.dailyReport);

module.exports = router;
