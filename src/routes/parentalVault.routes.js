/**
 * OTA-ONA PIN'LARINI KO'RISH — `/api/parental-vault/*`.
 *
 * ⚠️ RUXSAT KALITI YO'Q va owner-bypass YO'Q: kim ko'rishi faqat
 * `ParentalVaultViewer` jadvalidan (server skripti yozadi), PIN'lar esa
 * faqat maxsus kod bilan olingan `X-Vault-Token` bilan.
 */

const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/auth.middleware");
const asyncHandler = require("../middleware/async.middleware");
const vaultService = require("../services/parentalVault.service");

router.use(protect);

const ctxOf = (req) => ({
  jti: req.tokenJti,
  sessionChannel: req.sessionChannel,
  branchId: req.branch?.id ?? null,
  vaultToken: req.get("X-Vault-Token"),
});

router.get(
  "/me",
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: { isViewer: await vaultService.isViewer(req.user, req.sessionChannel) } });
  }),
);

router.post(
  "/unlock",
  asyncHandler(async (req, res) => {
    const data = await vaultService.unlock(req.user, req.body, ctxOf(req));
    res.json({ success: true, data });
  }),
);

router.get(
  "/pins",
  asyncHandler(async (req, res) => {
    const { items, total, page, limit, failedBranches } = await vaultService.listPins(
      req.user,
      req.query,
      ctxOf(req),
    );
    const pages = Math.max(1, Math.ceil(total / limit));
    res.json({
      success: true,
      data: items,
      failedBranches,
      pagination: { page, limit, total, pages, hasNext: page < pages, hasPrev: page > 1 },
    });
  }),
);

module.exports = router;
