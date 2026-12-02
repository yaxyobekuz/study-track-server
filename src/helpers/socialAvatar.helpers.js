/**
 * AVATAR VA ODAM KARTOCHKASI — javobning YAGONA shakli.
 *
 * Istoriya lentasi, chat, sinf guruhi a'zolari va profil bosh qismi — hammasi
 * odamni AYNI shaklda qaytaradi:
 *
 *   { id, firstName, lastName, fullName, role, branchId,
 *     avatar: { url, preset, initials, color } }
 *
 * ⚠️ NIMA UCHUN BITTA SHAKL: mobil ilovada bitta `SocialAvatar` vidjeti bor
 * (`mbsi_social` paketi). Server bir joyda `avatarUrl`, boshqa joyda
 * `profileImage.variants.sm.url` qaytarsa, vidjet ikkita shoxlanishga
 * aylanardi va biri yangilanmay qolardi.
 *
 * ⚠️ `color` — `userId` DAN HOSILA, tasodifiy EMAS: bir odam uchala
 * ilovada va har ochilishda AYNI rangda bo'lishi kerak. Rang ro'yxati
 * ilovada (brend palitrasi), server faqat 0..7 indeksni beradi.
 *
 * ⚠️ TAYYOR AVATARLAR SERVERDA RASM BO'LIB TURMAYDI — faqat KOD saqlanadi
 * ("math-03"), emoji va guruh rangi `mbsi_social` paketi ichida. Shu sababli u
 * tarmoqsiz ham darhol chiziladi va yangi avatar qo'shish = paketning
 * yangi versiyasi. ⚠️ Noma'lum kod kelsa ilova bosh harflarni ko'rsatadi,
 * ya'ni server ro'yxatini kengaytirish eski ilovani SINDIRMAYDI.
 */

const { BadRequestError } = require("../utils/errors");

/** Rang indekslari soni — ilovadagi palitra uzunligi bilan AYNI. */
const AVATAR_COLORS = 8;

/**
 * TAYYOR AVATAR KATALOGI — mbsi_school emoji katalogi (Flutter bilan
 * kelishuv, 2026-12-02): 16 fan guruhi × 10 belgi = 160 kod,
 * shakli `<kalit>-NN`, NN = 01…10 ("math-03" = 🧮).
 *
 * ⚠️ SERVER FAQAT KODNI SAQLAYDI: emoji va guruhning fon rangini ilova
 * kodga qarab o'zi chizadi.
 *
 * ⚠️ TARTIB O'ZGARMAYDI (kelishuv): yangi belgi faqat guruh OXIRIGA
 * qo'shiladi, o'rtadan hech narsa o'chirilmaydi — aks holda saqlangan
 * kodlar boshqa belgiga aylanib qolardi. Guruhga 11-belgi qo'shilsa
 * `AVATAR_GROUP_SIZE` shu yerda oshiriladi.
 *
 * Eski `a01…a24` kodlari OLIB TASHLANGAN: ilovada ular rasm sifatida hech
 * qachon ishlatilmagan. Bazada qolgan bo'lsa ilova bosh harflarni chizadi.
 */
const AVATAR_GROUPS = Object.freeze([
  "teacher",
  "math",
  "physics",
  "chemistry",
  "biology",
  "geography",
  "history",
  "literature",
  "languages",
  "informatics",
  "art",
  "music",
  "sport",
  "technology",
  "animals",
  "other",
]);
const AVATAR_GROUP_SIZE = 10;

/** Barcha ruxsat etilgan kodlar: teacher-01 … other-10. */
const AVATAR_PRESETS = Object.freeze(
  AVATAR_GROUPS.flatMap((group) =>
    Array.from({ length: AVATAR_GROUP_SIZE }, (_, i) => `${group}-${String(i + 1).padStart(2, "0")}`),
  ),
);
const PRESET_SET = new Set(AVATAR_PRESETS);

/**
 * `userId` dan barqaror rang indeksi (0..7).
 *
 * ⚠️ Hash SODDA va shunday qolishi kerak: qiymat mobil ilovada ham
 * hisoblanishi mumkin (oflayn kartochka), ya'ni algoritm o'zgarsa bir odam
 * ikki xil rangda ko'rinardi.
 *
 * @param {string} userId
 * @returns {number} 0..7
 */
function avatarColor(userId) {
  const id = String(userId || "");
  let sum = 0;
  for (let i = 0; i < id.length; i += 1) sum = (sum * 31 + id.charCodeAt(i)) % 100000007;
  return sum % AVATAR_COLORS;
}

/**
 * Ism bosh harflari: "Ali Valiyev" → "AV".
 *
 * ⚠️ Familiya bo'lmasa bitta harf qaytadi ("A"), bo'sh satr EMAS: ilova
 * bo'sh doira chizib qo'ymasin.
 *
 * @param {{firstName?: string, lastName?: string}} user
 * @returns {string}
 */
function avatarInitials(user = {}) {
  const first = String(user.firstName || "").trim();
  const last = String(user.lastName || "").trim();
  const letters = [first.charAt(0), last.charAt(0)].filter(Boolean).join("");
  return letters.toUpperCase() || "?";
}

/**
 * Avatar bloki — javobning har joyida AYNI.
 *
 * @param {{id: string, firstName?: string, lastName?: string,
 *          avatarUrl?: string|null, avatarPreset?: string|null}} row
 *   `user_directory` qatori
 * @returns {{url: string|null, preset: string|null, initials: string, color: number}}
 */
function buildAvatar(row = {}) {
  return {
    url: row.avatarUrl || null,
    preset: row.avatarPreset || null,
    initials: avatarInitials(row),
    color: avatarColor(row.id),
  };
}

/**
 * ODAM KARTOCHKASI — `user_directory` qatoridan.
 *
 * ⚠️ TELEFON VA USERNAME YO'Q: bu kartochka sinf guruhida O'QUVCHIGA ham
 * ko'rinadi. "Kerak bo'lsa keyin qo'shamiz" degan maydon bir marta
 * qo'shilsa, u darhol hamma javobda bo'lardi.
 *
 * @param {object|null} row
 * @param {{branchName?: string|null}} [extra]
 * @returns {object|null}
 */
function buildUserCard(row, extra = {}) {
  if (!row) return null;
  const firstName = row.firstName || "";
  const lastName = row.lastName || "";
  return {
    id: row.id,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`.trim(),
    role: row.role || null,
    branchId: row.branchId || null,
    branchName: extra.branchName ?? null,
    isArchived: Boolean(row.isArchived),
    // ⚠️ Faolsizlantirilgan (login o'chirilgan) xodim ham lentadan chiqadi.
    isActive: row.isActive !== false,
    avatar: buildAvatar(row),
  };
}

/**
 * Tayyor avatar kodini tekshiradi.
 *
 * @param {string} value
 * @returns {string}
 */
function assertPreset(value) {
  const preset = String(value || "").trim().toLowerCase();
  if (!PRESET_SET.has(preset)) {
    throw new BadRequestError("Tayyor avatar kodi noto'g'ri");
  }
  return preset;
}

/** `user_directory` dan kartochka uchun o'qiladigan maydonlar (`select`). */
const USER_CARD_SELECT = Object.freeze({
  id: true,
  firstName: true,
  lastName: true,
  role: true,
  branchId: true,
  isActive: true,
  isArchived: true,
  avatarUrl: true,
  avatarPreset: true,
});

module.exports = {
  AVATAR_COLORS,
  AVATAR_GROUPS,
  AVATAR_GROUP_SIZE,
  AVATAR_PRESETS,
  USER_CARD_SELECT,
  avatarColor,
  avatarInitials,
  buildAvatar,
  buildUserCard,
  assertPreset,
};
