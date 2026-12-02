/**
 * OTA-ONADAN BOLAGA XABAR — OYNALAR (sof funksiyalar, bazasiz).
 *
 * Qoida (biznes qarori):
 *   morning — 05:00 dan bolaning BUGUNGI 1-darsi boshlanguncha; bugun dars
 *             yo'q bo'lsa (dam olish, bayram, ta'til) — 08:30 gacha;
 *   evening — 19:00–20:30.
 * Har oynada bittadan xabar. Vaqt — Toshkent (+5, DST yo'q).
 *
 * ⚠️ CHEGARALAR BITTA JOYDA: servis ham, javobdagi `opensAt/closesAt` ham,
 * "keyingi oyna" ham shu fayldan. Ikki joyda hisoblansa, ilova "ochiq"
 * desa-yu server 409 qaytarardi.
 */

const TASHKENT_OFFSET_MS = 5 * 3600 * 1000;
const SLOTS = Object.freeze(["morning", "evening"]);

const MORNING_FROM = "05:00";
const MORNING_FALLBACK_TO = "08:30";
const EVENING_FROM = "19:00";
const EVENING_TO = "20:30";

/** Toshkent kuni + "HH:MM" → UTC instant. */
function tashkentInstant(day, time) {
  const [h, m] = String(time).split(":").map(Number);
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + (h * 60 + m) * 60000 - TASHKENT_OFFSET_MS);
}

/** Keyingi Toshkent kuni ("YYYY-MM-DD"). */
function nextDay(day) {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + 24 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Kunning ikkala oynasi.
 *
 * ⚠️ 1-dars 05:00 dan OLDIN yoki aynan 05:00 bo'lsa ertalabki oyna YOPIQ
 * (bo'sh oyna) — 08:30 ga surib qo'yilmaydi: bola darsda o'tirgan bo'ladi.
 *
 * @param {string} day - Toshkent kuni
 * @param {string|null} firstLessonStart - "HH:MM" yoki `null` (dars yo'q)
 * @returns {{morning: {opensAt: Date, closesAt: Date}, evening: {opensAt: Date, closesAt: Date}}}
 */
function dayWindows(day, firstLessonStart) {
  const morningOpens = tashkentInstant(day, MORNING_FROM);
  const morningCloses = tashkentInstant(day, firstLessonStart || MORNING_FALLBACK_TO);
  return {
    morning: {
      opensAt: morningOpens,
      closesAt: morningCloses > morningOpens ? morningCloses : morningOpens,
    },
    evening: { opensAt: tashkentInstant(day, EVENING_FROM), closesAt: tashkentInstant(day, EVENING_TO) },
  };
}

/** Hozir qaysi oyna ochiq (`null` — hech biri). */
function currentSlot(windows, now = new Date()) {
  for (const slot of SLOTS) {
    const w = windows[slot];
    if (now >= w.opensAt && now < w.closesAt) return slot;
  }
  return null;
}

/**
 * Keyingi (yoki hozirgi) oyna — "Keyingi oyna: 19:00" uchun.
 *
 * @param {object} today - `dayWindows(bugun)`
 * @param {object} tomorrow - `dayWindows(ertaga)` (ertaga ertalabki oyna uchun)
 */
function nextSlot(today, tomorrow, now = new Date()) {
  const candidates = [
    { slot: "morning", ...today.morning },
    { slot: "evening", ...today.evening },
    { slot: "morning", ...tomorrow.morning },
    { slot: "evening", ...tomorrow.evening },
  ];
  return candidates.find((c) => c.closesAt > now && c.closesAt > c.opensAt) || null;
}

module.exports = {
  SLOTS,
  MORNING_FROM,
  MORNING_FALLBACK_TO,
  EVENING_FROM,
  EVENING_TO,
  tashkentInstant,
  nextDay,
  dayWindows,
  currentSlot,
  nextSlot,
};
