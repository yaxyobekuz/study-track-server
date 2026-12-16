/**
 * TUG'ILGAN KUN — `/api/birthdays/*`.
 *
 * ⚠️ RUXSAT KALITI YO'Q: tabrik odamning O'ZIGA tegishli va id tokendan
 * olinadi (`/tutor-groups/my`, `/notes` bilan AYNI qoida). Kalit qo'yilsa,
 * uni kimdir qo'lda bergunicha hech kim tabrik ko'rmasdi.
 */

const express = require("express");

const router = express.Router();

const { protect } = require("../middleware/auth.middleware");
const controller = require("../controllers/birthday.controller");

router.get("/my", protect, controller.getMy);

module.exports = router;
