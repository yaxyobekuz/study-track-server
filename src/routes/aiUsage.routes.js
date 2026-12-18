/**
 * AI XARAJATI (`/ai-usage`).
 *
 * ⚠️ FAQAT ASOSIY EGA (`requirePrimaryOwner`, AI yordamchi bilan AYNI
 * darvoza): hisobot butun tizimning pulini va har filialning AI
 * ishlatishini ko'rsatadi — bu ruxsatlar katalogidagi biror bo'limga
 * tegishli emas va filial rahbariga ochilmasligi kerak.
 */

const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/auth.middleware");
const { requirePrimaryOwner } = require("../middleware/aiAssistant.middleware");
const { getUsageReport } = require("../controllers/aiUsage.controller");

router.use(protect, requirePrimaryOwner);

router.get("/", getUsageReport);

module.exports = router;
