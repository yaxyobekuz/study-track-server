/**
 * CHIQUVCHI TARMOQ SOZLAMASI — IPv4 BIRINCHI.
 *
 * ⚠️ BU FAYL HAR QANDAY HTTP MIJOZIDAN OLDIN YUKLANADI (`index.js` ning
 * birinchi qatorlari). Node ning `autoSelectFamily` (Happy Eyeballs)
 * sozlamasi global va u ALLAQACHON ochilgan ulanishlarga ta'sir qilmaydi:
 * kech chaqirilsa, tuzatish o'z vazifasini bajarmaydi.
 *
 * NIMA UCHUN KERAK (2026-11-27 da topilgan, aniq o'lchov bilan):
 * `api.openai.com` DNS da ham IPv4, ham IPv6 manzil qaytaradi, lekin
 * serverda IPv6 YO'LI YO'Q (`ENETUNREACH`). Node 20+ da Happy Eyeballs
 * yoqilgan va `autoSelectFamilyAttemptTimeout` SUKUT BO'YICHA 250 ms:
 * IPv4 ulanishi shu oynada ulgurmasa (bizda qo'l siqish ~400-1000 ms),
 * Node IPv6 ga o'tadi, u esa yiqiladi va butun so'rov `ETIMEDOUT` bo'ladi.
 *
 *   o'lchov        | natija
 *   ---------------|---------------------------
 *   sukut holat    | FAIL (ETIMEDOUT, 711 ms)
 *   ipv4first+3000 | HTTP 200 (1017 ms)
 *
 * Ya'ni kalit ham, limit ham joyida edi — AI chaqiruvlari TARMOQ
 * darajasida yiqilardi va diagnostika "birorta savol yozilmadi" deb
 * qaytarardi. Sabab ko'rinmagani uchun u AI xatosi bo'lib tuyulardi.
 *
 * ⚠️ `autoSelectFamily` BUTUNLAY O'CHIRILMAYDI, faqat oynasi uzaytiriladi:
 * o'chirilsa, haqiqatan IPv6 kerak bo'ladigan muhitda (ba'zi bulut
 * provayderlarida baza va S3 shunday) ulanish yo'li yopilib qolardi.
 * Oynani uzaytirish esa IPv4 ni BIRINCHI qilib qo'yadi va IPv6 ni
 * zaxira sifatida qoldiradi.
 */

const dns = require("dns");
const net = require("net");

/** IPv4 ulanishiga beriladigan vaqt. 250 ms (Node sukuti) bu yerda kam. */
const DEFAULT_ATTEMPT_TIMEOUT_MS = 3000;

function applyNetworkDefaults() {
  const applied = {};

  // `ipv4first` — `dns.lookup` natijasida IPv4 manzillar oldinga chiqadi.
  // ⚠️ `verbatim` (Node 17+ sukuti) DNS serveri bergan tartibni saqlaydi va
  // ba'zi resolverlar AAAA ni birinchi qaytaradi.
  if (process.env.NET_IPV4_FIRST !== "false") {
    dns.setDefaultResultOrder("ipv4first");
    applied.resultOrder = "ipv4first";
  }

  const timeout =
    parseInt(process.env.NET_FAMILY_ATTEMPT_TIMEOUT_MS, 10) ||
    DEFAULT_ATTEMPT_TIMEOUT_MS;

  if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === "function") {
    net.setDefaultAutoSelectFamilyAttemptTimeout(timeout);
    applied.attemptTimeoutMs = timeout;
  }

  return applied;
}

module.exports = { applyNetworkDefaults, DEFAULT_ATTEMPT_TIMEOUT_MS };
