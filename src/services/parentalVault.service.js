/**
 * OTA-ONA PIN'LARINI KO'RISH — faqat bitta odam, faqat maxsus kod bilan.
 *
 * Qoida bitta jumlada:
 *
 * > Unutilgan PIN'ni ota-onaga aytish uchun maktabdagi BITTA odam
 * > (`ParentalVaultViewer`, skript bilan belgilanadi) maxsus kodni kiritib,
 * > hamma filial o'quvchilarining PIN'ini KO'RADI — o'zgartira olmaydi.
 *
 * ⚠️ ROL VA RUXSATDAN MUSTAQIL: ta'sischi va admin ham ko'rmaydi, owner
 * uchun "hamma narsaga ruxsat" qoidasi bu yerda ISHLAMAYDI. Tekshiruv faqat
 * `ParentalVaultViewer.username` bo'yicha.
 *
 * ⚠️ KOD KODDA MATN EMAS — bcrypt HASH: repo'ni ko'rgan odam uni o'qiy
 * olmaydi; taqqoslash doimiy vaqtli (`bcrypt.compare`). 5 xato → 15 daqiqa
 * blok va xavfsizlik jurnalida ogohlantirish.
 *
 * ⚠️ FAQAT O'QISH: bu yerda PIN qo'yish yoki almashtirish yo'li YO'Q.
 * Har ko'rish jurnalga yoziladi.
 */

const bcrypt = require("bcrypt");
const prisma = require("../config/prisma");
const platformPrisma = require("../config/platformPrisma");
const securityService = require("./security.service");
const { mapBranches } = require("../helpers/branchIterator");
const { decryptPin } = require("../helpers/parentalPinVault.helpers");
const { formatDateTimeUz } = require("../helpers/date.helpers");
const { generateParentalVaultToken, verifyParentalVaultToken } = require("../utils/jwt");
const logger = require("../utils/logger");
const {
  BadRequestError,
  ForbiddenError,
  TooManyRequestsError,
  UnauthorizedError,
} = require("../utils/errors");

/**
 * Maxsus kodning bcrypt hash'i (cost 12). Kodni almashtirish — yangi hash:
 *   node -e "require('bcrypt').hash('<yangi kod>',12).then(console.log)"
 */
const VAULT_CODE_HASH = "$2b$12$pU2hMuo1DARGPX.EjTHo4Ow7TZg4x9FMuXjQrinr.TOY5ScUv/nQ2";

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const PAGE_MAX = 100;

/** Ko'ruvchimi — aks holda 403 (bo'lim borligi ham aytilmaydi). */
async function loadViewer(user, sessionChannel) {
  if (sessionChannel === "parent") throw new ForbiddenError("Bu bo'lim sizga ochiq emas");
  const username = String(user?.username || "");
  const viewer = username
    ? await platformPrisma.parentalVaultViewer.findUnique({ where: { username } })
    : null;
  if (!viewer) throw new ForbiddenError("Bu bo'lim sizga ochiq emas");
  return viewer;
}

/** `GET /parental-vault/me` — ilova bo'limni ko'rsatadimi. */
async function isViewer(user, sessionChannel) {
  try {
    await loadViewer(user, sessionChannel);
    return true;
  } catch {
    return false;
  }
}

/**
 * `POST /parental-vault/unlock { code }` → 10 daqiqalik `vaultToken`
 * (shu seansga bog'langan).
 */
async function unlock(user, { code } = {}, { jti, sessionChannel, branchId } = {}) {
  const viewer = await loadViewer(user, sessionChannel);
  if (!jti) throw new ForbiddenError("Qaytadan tizimga kiring");
  if (typeof code !== "string" || !code || code.length > 100) {
    throw new BadRequestError("Kod kiritilmagan");
  }

  const now = new Date();
  if (viewer.lockedUntil && viewer.lockedUntil > now) {
    const retryAfterSec = Math.ceil((viewer.lockedUntil.getTime() - now.getTime()) / 1000);
    const error = new TooManyRequestsError(
      `Kod ko'p marta noto'g'ri kiritildi — ${Math.ceil(retryAfterSec / 60)} daqiqadan keyin`,
    );
    error.details = { reason: "vault_locked", retryAfterSec };
    throw error;
  }

  if (await bcrypt.compare(code, VAULT_CODE_HASH)) {
    await platformPrisma.parentalVaultViewer.update({
      where: { username: viewer.username },
      data: { failedCount: 0, lockedUntil: null },
    });
    logger.warn(`[security] PIN ko'ruvchisi ochildi: ${viewer.username}`);
    const { token, expiresAt } = generateParentalVaultToken({ userId: user.id, jti });
    return { vaultToken: token, expiresAt: expiresAt.toISOString() };
  }

  // ⚠️ ATOMAR SANOQ (`increment`), o'qilgan + 1 EMAS.
  const updated = await platformPrisma.parentalVaultViewer.update({
    where: { username: viewer.username },
    data: { failedCount: { increment: 1 } },
  });
  if (updated.failedCount >= MAX_FAILS) {
    await platformPrisma.parentalVaultViewer.update({
      where: { username: viewer.username },
      data: { failedCount: 0, lockedUntil: new Date(now.getTime() + LOCK_MS) },
    });
    await securityService.raise({
      type: "brute_force",
      severity: "high",
      dedupeKey: `parental-vault:${viewer.username}:${now.toISOString().slice(0, 13)}`,
      title: "PIN ko'ruvchisi: kod 5 marta noto'g'ri kiritildi",
      detail: "Bo'lim 15 daqiqaga yopildi",
      userId: String(user.id),
      username: viewer.username,
      branchId: branchId ?? null,
    });
    const error = new TooManyRequestsError("Kod ko'p marta noto'g'ri kiritildi — 15 daqiqadan keyin");
    error.details = { reason: "vault_locked", retryAfterSec: LOCK_MS / 1000 };
    throw error;
  }

  const error = new UnauthorizedError("Kod noto'g'ri");
  error.details = { reason: "wrong_code", attemptsLeft: MAX_FAILS - updated.failedCount };
  throw error;
}

/** `X-Vault-Token` — shu odam va SHU SEANS uchun. */
function assertVaultToken(user, token, jti) {
  const decoded = verifyParentalVaultToken(token);
  if (!decoded || decoded.sub !== String(user.id) || !jti || decoded.jti !== String(jti)) {
    const error = new ForbiddenError("Avval kodni kiriting");
    error.details = { reason: "vault_token_required" };
    throw error;
  }
}

/**
 * `GET /parental-vault/pins?search&page&limit` — HAMMA filiallar.
 *
 * Har qator: o'quvchi, sinf, filial, PIN (yoki `null` — "noma'lum": eski,
 * shifrlanmagan PIN; ota-ona bir marta almashtirguncha), PIN qachon qo'yilgan.
 */
async function listPins(user, query = {}, { jti, sessionChannel, vaultToken } = {}) {
  const viewer = await loadViewer(user, sessionChannel);
  assertVaultToken(user, vaultToken, jti);

  const search = String(query.search || "").trim().toLowerCase();
  const limit = Math.min(PAGE_MAX, Math.max(1, parseInt(query.limit, 10) || 50));
  const page = Math.max(1, parseInt(query.page, 10) || 1);

  const results = await mapBranches(
    async (branch) => {
      const rows = await prisma.parentalSettings.findMany({
        where: { pinHash: { not: null } },
        select: {
          studentId: true,
          pinSecret: true,
          pinUpdatedAt: true,
          student: {
            select: {
              firstName: true,
              lastName: true,
              isArchived: true,
              classes: { select: { class: { select: { name: true } } } },
            },
          },
        },
      });
      return rows.map((r) => ({
        studentId: r.studentId,
        studentName: `${r.student?.firstName || ""} ${r.student?.lastName || ""}`.trim(),
        className: r.student?.classes?.map((c) => c.class?.name).filter(Boolean).join(", ") || null,
        branchId: branch.id,
        branchName: branch.name,
        isArchived: Boolean(r.student?.isArchived),
        pin: decryptPin(r.pinSecret),
        pinUpdatedAt: r.pinUpdatedAt ? r.pinUpdatedAt.toISOString() : null,
        pinUpdatedAtLabel: r.pinUpdatedAt ? formatDateTimeUz(r.pinUpdatedAt) : null,
      }));
    },
    { label: "[parentalVault]" },
  );

  let items = results.flatMap((r) => r.value || []);
  if (search) {
    items = items.filter(
      (i) =>
        i.studentName.toLowerCase().includes(search) ||
        (i.className || "").toLowerCase().includes(search),
    );
  }
  items.sort((a, b) => a.studentName.localeCompare(b.studentName));

  logger.warn(
    `[security] PIN'lar ko'rildi: ${viewer.username}, qidiruv="${search}", soni=${items.length}`,
  );

  const total = items.length;
  return {
    items: items.slice((page - 1) * limit, page * limit),
    total,
    page,
    limit,
    failedBranches: results.filter((r) => r.error).map((r) => r.branch.name),
  };
}

module.exports = { VAULT_CODE_HASH, isViewer, unlock, listPins };
