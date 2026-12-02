/**
 * OTA-ONA PIN'INING SHIFRLANGAN NUSXASI — AES-256-GCM.
 *
 * Nima uchun kerak (biznes qarori): PIN parol bilan TIKLANMAYDI (bola
 * parolni biladi). Unutilgan PIN'ni maktabdagi bitta odam (PIN ko'ruvchisi)
 * KO'RADI va ota-onaga aytadi — buning uchun PIN qaytariladigan shaklda
 * saqlanishi kerak. Qurilma uchun hash (PBKDF2) avvalgidek qoladi.
 *
 * ⚠️ KALIT FAQAT ENV'DA (`PARENTAL_PIN_VAULT_KEY`, 32 bayt): bazani ko'rgan
 * odam ham PIN'ni ocholmaydi. Kalit bo'lmasa shifrlanmaydi (`null`) — server
 * ishlayveradi, ko'ruvchida esa "noma'lum".
 *
 * Shakl: `v1:<iv base64>:<tag base64>:<shifrmatn base64>` — versiya
 * kelajakda algoritm almashsa eski qatorlarni ajratish uchun.
 */

const crypto = require("crypto");
const { config } = require("../config/env.config");

const VERSION = "v1";

/** Kalitni o'qiydi: 64 hex yoki base64 (32 bayt). Noto'g'ri bo'lsa `null`. */
function vaultKey(raw = config.parentalPinVaultKey) {
  const text = String(raw || "").trim();
  if (!text) return null;
  const buffer = /^[0-9a-fA-F]{64}$/.test(text) ? Buffer.from(text, "hex") : Buffer.from(text, "base64");
  return buffer.length === 32 ? buffer : null;
}

/**
 * @param {string} pin
 * @returns {string|null} kalit bo'lmasa `null`
 */
function encryptPin(pin, raw) {
  const key = vaultKey(raw);
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(String(pin), "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

/**
 * @param {string|null} secret
 * @returns {string|null} ochilmasa (kalit yo'q / almashgan / buzuq) `null`
 */
function decryptPin(secret, raw) {
  const key = vaultKey(raw);
  if (!key || !secret) return null;
  const [version, iv, tag, data] = String(secret).split(":");
  if (version !== VERSION || !iv || !tag || !data) return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

module.exports = { encryptPin, decryptPin, vaultKey };
