/**
 * SHAXSIY ESLATMALAR — `/api/notes/*` (faqat xodim, ota-ona kanali yopiq).
 *
 * ⚠️ DARVOZA BITTA JOYDA (`router.use`) va RUXSAT KALITI YO'Q: huquq xodim
 * bo'lishdan keladi (`/tutor-groups/my` bilan AYNI qoida), egalik esa
 * servisda har so'rovda tekshiriladi.
 *
 * ⚠️ `/import` `/:id` DAN OLDIN — aks holda "import" id deb o'qilardi.
 */

const express = require("express");
const rateLimit = require("express-rate-limit");
const { ipKeyGenerator } = require("express-rate-limit");

const router = express.Router();

const { protect } = require("../middleware/auth.middleware");
const { validateObjectId } = require("../middleware/validate.middleware");
const socialAccess = require("../services/socialAccess.service");
const controller = require("../controllers/note.controller");

/** Tezlik — ODAM bo'yicha, IP bo'yicha emas (maktab bitta NAT ortida). */
const perUser = (max, windowMs, message) =>
  rateLimit({
    max,
    windowMs,
    keyGenerator: (req) => (req.user?.id ? String(req.user.id) : ipKeyGenerator(req.ip)),
    message: { success: false, message },
  });

const writeLimiter = perUser(60, 60_000, "Juda ko'p o'zgartirish, biroz kuting");
const importLimiter = perUser(10, 3600_000, "Import soatiga 10 martadan oshmaydi");

router.use(protect);
router.use((req, res, next) => {
  socialAccess.assertStaff(req.user, req.sessionChannel);
  next();
});

router.get("/", controller.list);
router.post("/", writeLimiter, controller.create);
router.post("/import", importLimiter, controller.importNotes);
router.get("/:id", validateObjectId("id"), controller.getOne);
router.patch("/:id", validateObjectId("id"), writeLimiter, controller.update);
router.delete("/:id", validateObjectId("id"), writeLimiter, controller.remove);

module.exports = router;
