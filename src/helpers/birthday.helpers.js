/**
 * TUG'ILGAN KUN — sof qoidalar va tabrik matni.
 *
 * Bitta joy: panel bannerini beradigan `GET /birthdays/my` ham, ertalabki
 * bot tabrigi (`birthdayGreeting.job.js`) ham SHU funksiyalarni chaqiradi.
 * Ikkita nusxa bo'lsa, panel "bugun tug'ilgan kuningiz" deb turib, bot
 * jim qolishi (yoki aksincha) mumkin edi — yoki ikki joyda ikki xil
 * tabrik matni chiqardi, holbuki talab "AYNAN shu tabrik" edi.
 *
 * ⚠️ SANA — KALENDAR KUNI (`@db.Date`, UTC yarim tuni), faqat `getUTC*`
 * bilan o'qiladi. "Bugun" esa TOSHKENT kuni (`currentDayDate`): server
 * UTC da ishlasa, 00:00–05:00 Toshkent oralig'ida kechagi kun olinib,
 * tabrik bir kun kech chiqardi.
 */

const { BadRequestError } = require("../utils/errors");
const { currentDayDate, parseOptionalDayDate } = require("./month.helpers");

/** Tug'ilgan sananing eng kichik yili — undan oldingisi xato kiritilgan. */
const MIN_BIRTH_YEAR = 1900;

/** Fevral — `getUTCMonth()` bo'yicha (0 = yanvar). */
const FEBRUARY = 1;

/** @param {number} year */
const isLeapYear = (year) =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/**
 * `day` shu odamning tug'ilgan kunimi.
 *
 * ⚠️ 29-FEVRALDA TUG'ILGANLAR kabisa bo'lmagan yilda 28-FEVRALDA
 * tabriklanadi. Busiz ular to'rt yilda bir marta tabrik olardi — tizim
 * jim qolardi va buni hech kim sezmasdi.
 *
 * @param {Date|null} birthDate - UTC yarim tuni
 * @param {Date} day - UTC yarim tuni (Toshkent kuni)
 * @returns {boolean}
 */
function isBirthdayOn(birthDate, day) {
  if (!(birthDate instanceof Date) || Number.isNaN(birthDate.getTime())) {
    return false;
  }

  const bMonth = birthDate.getUTCMonth();
  const bDay = birthDate.getUTCDate();
  const month = day.getUTCMonth();
  const date = day.getUTCDate();

  if (bMonth === month && bDay === date) return true;

  return (
    bMonth === FEBRUARY &&
    bDay === 29 &&
    month === FEBRUARY &&
    date === 28 &&
    !isLeapYear(day.getUTCFullYear())
  );
}

/**
 * `day` kuni necha yoshda.
 *
 * Tug'ilgan kuni bo'lsa — yillar farqining O'ZI (29-fevral ham shu yerga
 * tushadi: u 28-fevralda "to'ldi"). Aks holda bu yilgi tug'ilgan kuni hali
 * kelmagan bo'lsa bitta kam.
 *
 * @param {Date} birthDate - UTC yarim tuni
 * @param {Date} day - UTC yarim tuni
 * @returns {number}
 */
function ageOn(birthDate, day) {
  const years = day.getUTCFullYear() - birthDate.getUTCFullYear();
  if (isBirthdayOn(birthDate, day)) return years;

  const beforeBirthday =
    day.getUTCMonth() < birthDate.getUTCMonth() ||
    (day.getUTCMonth() === birthDate.getUTCMonth() &&
      day.getUTCDate() < birthDate.getUTCDate());

  return beforeBirthday ? years - 1 : years;
}

/**
 * Formadan kelgan tug'ilgan sanani tekshiradi.
 *
 * `undefined` — maydon yuborilmagan (tegilmaydi), `null`/`""` — o'chirildi.
 * Format `parseOptionalDayDate` bilan AYNI ("YYYY-MM-DD", mavjud bo'lmagan
 * "2010-02-30" rad etiladi).
 *
 * ⚠️ KELAJAK SANA RAD ETILADI: u xato kiritilgan sana va "−3 yosh" degan
 * tabrik chiqarardi. 1900 dan oldingisi ham — yil yozishdagi xato.
 *
 * @param {string|null|undefined} value
 * @param {Date} [today] - test uchun
 * @returns {Date|null|undefined}
 * @throws {BadRequestError}
 */
function parseBirthDate(value, today = currentDayDate()) {
  if (value === undefined) return undefined;

  const date = parseOptionalDayDate(value, "Tug'ilgan sana");
  if (!date) return null;

  if (date.getTime() > today.getTime()) {
    throw new BadRequestError("Tug'ilgan sana kelajakda bo'lishi mumkin emas");
  }
  if (date.getUTCFullYear() < MIN_BIRTH_YEAR) {
    throw new BadRequestError("Tug'ilgan sana noto'g'ri (yil juda eski)");
  }

  return date;
}

/* ─────────────────────────── TABRIK MATNI ─────────────────────────── */

/**
 * Tilaklar. Uchinchisi o'quvchi va xodimda boshqacha: bolaga "ishda zafar",
 * kattaga "bilim yo'lida natija" tilash g'alati eshitilardi.
 */
const COMMON_WISHES = [
  { icon: "💚", text: "Mustahkam sog'-salomatlik" },
  { icon: "😊", text: "Baxt, quvonch va xotirjamlik" },
];
const STUDENT_WISH = { icon: "🌟", text: "Bilim yo'lida yuksak natijalar" };
const STAFF_WISH = { icon: "🌟", text: "Ishingizda ulkan zafarlar" };
const DREAM_WISH = { icon: "✨", text: "Barcha orzu-niyatlaringiz ushalsin" };

/**
 * Tabrikning tuzilgan matni (panel o'zi chizadi, bot HTML ga aylantiradi).
 *
 * ⚠️ YOSH FAQAT O'QUVCHIDA: bola uchun "15 yoshga to'ldi" — quvonch,
 * katta odam uchun esa yoshini butun ekranga chiqarish noqulay bo'lishi
 * mumkin. Shuning uchun xodimda `age` umuman berilmaydi.
 *
 * @param {{ firstName: string, lastName?: string|null, isStudent: boolean, age?: number|null }} person
 * @returns {{ title: string, message: string, wishesTitle: string, wishes: {icon: string, text: string}[], closing: string, age: number|null }}
 */
function buildGreeting({ firstName, lastName = null, isStudent, age = null }) {
  const name = String(firstName || "").trim();
  const fullName = [name, String(lastName || "").trim()].filter(Boolean).join(" ");

  return {
    title: name ? `Tug'ilgan kuningiz muborak, ${name}!` : "Tug'ilgan kuningiz muborak!",
    message: `Hurmatli ${fullName || name}, bugun — sizning kuningiz! MBSI jamoasi sizni chin qalbdan tabriklaydi.`,
    wishesTitle: "Sizga tilaymiz:",
    wishes: [...COMMON_WISHES, isStudent ? STUDENT_WISH : STAFF_WISH, DREAM_WISH],
    closing: "Yangi yoshingiz muborak bo'lsin! 🎉",
    age: isStudent && Number.isInteger(age) && age > 0 ? age : null,
  };
}

/**
 * HTML maxsus belgilarini qochiradi. Telegram `parse_mode: "HTML"` bilan
 * ketadi (`telegram.service.js`), ism esa erkin matn: "<" bo'lsa butun
 * xabar 400 bilan rad etilardi.
 *
 * @param {string} text
 * @returns {string}
 */
const escapeHtml = (text) =>
  String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

/**
 * Bot xabari — `buildGreeting` dan, ya'ni panel banneri bilan AYNI tilaklar.
 *
 * ⚠️ IKKI XIL MUROJAAT. O'quvchi logini bilan botdan asosan OTA-ONA
 * foydalanadi (`TgUser.linkKind = "student"`), shuning uchun bu xabar
 * uchinchi shaxsda: "Bugun Alining tug'ilgan kuni". Xodim esa botga o'z
 * logini bilan kiradi — unga to'g'ridan-to'g'ri "sizni tabriklaymiz".
 *
 * @param {{ firstName: string, lastName?: string|null, isStudent: boolean, age?: number|null }} person
 * @returns {string} Telegram HTML
 */
function buildTelegramGreeting(person) {
  const greeting = buildGreeting(person);
  const fullName = escapeHtml(
    [person.firstName, person.lastName].filter(Boolean).join(" ").trim(),
  );
  const wishes = greeting.wishes.map((w) => `${w.icon} ${w.text}`).join("\n");

  if (person.isStudent) {
    const ageLine = greeting.age
      ? `\n🎈 Bugun u <b>${greeting.age} yoshga</b> to'ldi!\n`
      : "";
    return (
      `🎉🎂 <b>Tug'ilgan kun muborak!</b>\n\n` +
      `Bugun <b>${fullName}</b>ning tug'ilgan kuni! ` +
      `MBSI jamoasi uni chin qalbdan tabriklaydi.\n` +
      ageLine +
      `\nUnga tilaymiz:\n${wishes}\n\n` +
      `Yangi yoshi muborak bo'lsin! 🎉`
    );
  }

  return (
    `🎉🎂 <b>${escapeHtml(greeting.title)}</b>\n\n` +
    `${escapeHtml(greeting.message)}\n\n` +
    `${greeting.wishesTitle}\n${wishes}\n\n` +
    greeting.closing
  );
}

module.exports = {
  MIN_BIRTH_YEAR,
  isLeapYear,
  isBirthdayOn,
  ageOn,
  parseBirthDate,
  buildGreeting,
  buildTelegramGreeting,
};
