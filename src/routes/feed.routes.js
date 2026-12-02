/**
 * TA'LIM VIDEOLARI LENTASI — `/api/feed/*`.
 *
 * ⚠️ XODIM, O'QUVCHI VA OTA-ONA KIRADI: auditoriya TOKENDAN (seans kanali +
 * rol) aniqlanadi va servisda filtrlanadi. Qo'yish, o'chirish va boshqarish
 * huquqi `FeedEditor` jadvalidan — ruxsat kaliti YO'Q (biznes qarori).
 *
 * ⚠️ STATIK YO'LLAR `/:id` DAN OLDIN.
 */

const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/auth.middleware");
const { validateObjectId } = require("../middleware/validate.middleware");
const socialAccess = require("../services/socialAccess.service");
const controller = require("../controllers/feed.controller");

router.use(protect);
router.use((req, res, next) => {
  socialAccess.assertEnabled(req.branch);
  next();
});

router.get("/me", controller.me);
router.get("/categories", controller.categories);
router.post("/categories", controller.createCategory);
router.post("/categories/reorder", controller.reorderCategories);
router.patch("/categories/:id", validateObjectId("id"), controller.updateCategory);
router.delete("/categories/:id", validateObjectId("id"), controller.deleteCategory);

router.get("/editors", controller.listEditors);
router.post("/editors", controller.upsertEditor);
router.patch("/editors/:userId", validateObjectId("userId"), controller.upsertEditor);
router.delete("/editors/:userId", validateObjectId("userId"), controller.removeEditor);

router.get("/", controller.list);
router.post("/", controller.create);
router.delete("/:id", validateObjectId("id"), controller.remove);

module.exports = router;
