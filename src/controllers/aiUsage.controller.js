const asyncHandler = require("../middleware/async.middleware");
const aiUsageService = require("../services/aiUsage.service");
const aiProvider = require("../services/aiProvider.service");

/**
 * AI xarajati hisoboti: `?from=YYYY-MM-DD&to=YYYY-MM-DD` (Toshkent kuni,
 * sukut — oxirgi 30 kun). Provayderlar holati ham qo'shiladi: "nega
 * zaxira ko'p ishlatildi" degan savolning javobi shu yerda.
 */
const getUsageReport = asyncHandler(async (req, res) => {
  const report = await aiUsageService.getUsageReport(req.query);
  res.json({ success: true, data: { ...report, providers: aiProvider.getStatus() } });
});

module.exports = { getUsageReport };
