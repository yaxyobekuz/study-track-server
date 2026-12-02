/**
 * TO'LOV KUZATUVI — `/api/tuition/*`.
 *
 * ⚠️ FAQAT XODIM (ota-ona kanali va o'quvchi — 403): darvoza `router.use`
 * da. Kim nimani ko'rishi (tyutor — o'z sinfi, rahbar — o'z filiali,
 * ta'sischi — hammasi) `tuitionAccess.service.js` da.
 *
 * ⚠️ BU MOLIYA EMAS: endpointlar hisob-faktura, to'lov va kassaga yozmaydi.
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
router.get("/students/:studentId/receipts", validateObjectId("studentId"), controller.receipts);
router.get("/reports/daily", controller.dailyReport);

module.exports = router;
