/**
 * OTA-ONA NAZORATI — DARS VAQTI VA UYQU UCHUN JADVAL BO'YICHA BLOK.
 *
 * Qoida bitta jumlada:
 *
 * > Ota-ona `lessons` (dars vaqti — jadvaldan o'zi olinadi) va `sleep`
 * > (o'zi belgilagan soatlar) blokini yoqadi; server policy'da keyingi
 * > 48 SOATNING ANIQ ORALIQLARINI beradi va qurilma ularni internetsiz
 * > qo'llaydi.
 *
 * ⚠️ NIMA UCHUN ANIQ ORALIQLAR, QOIDA EMAS: dars vaqti sinf jadvali, bayram
 * va ta'til oyiga bog'liq — qurilma ularni bilmaydi. Server hisoblab beradi,
 * policy esa har 15–30 daqiqada yangilanadi, ya'ni oyna doim oldinda.
 *
 * ⚠️ OYNA ICHIDA HAM `alwaysAllowed` (favqulodda qo'ng'iroq) va o'quvchi
 * ilovasining o'zi OCHIQ qoladi, bola odatdagidek ruxsat so'ray oladi —
 * bu qurilma tomonidagi qoida, policy'da `alwaysAllowed` bilan keladi.
 *
 * ⚠️ HAR O'ZGARISH `policyVersion` NI OSHIRADI (qoida yozuvi bilan BITTA
 * tranzaksiyada) va jim push tranzaksiyadan KEYIN (`parental.md` §3).
 */

const prisma = require("../config/prisma");
const policyService = require("./parentalPolicy.service");
const eventService = require("./parentalEvent.service");
const { getClassDayWindow } = require("./scheduleWorkTime.service");
const { tashkentDayKey } = require("../helpers/lessonHours");
const { tashkentInstant, nextDay } = require("../helpers/parentMessage.helpers");
const { BadRequestError } = require("../utils/errors");

const KINDS = Object.freeze(["lessons", "sleep"]);
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** Policy shuncha soat oldinni qamraydi. */
const HORIZON_HOURS = 48;

const DEFAULTS = Object.freeze({
  lessons: { days: [1, 2, 3, 4, 5, 6], fromTime: null, toTime: null, enabled: false },
  sleep: { days: [1, 2, 3, 4, 5, 6, 7], fromTime: "22:00", toTime: "07:00", enabled: false },
});

function present(kind, row) {
  const base = row || { ...DEFAULTS[kind] };
  return {
    kind,
    enabled: Boolean(base.enabled),
    days: base.days,
    from: kind === "sleep" ? base.fromTime : null,
    to: kind === "sleep" ? base.toTime : null,
  };
}

/** `GET /parental/schedules` — ikkalasi (qator yo'q bo'lsa — sukut, o'chiq). */
async function list(studentId) {
  const rows = await prisma.parentalSchedule.findMany({ where: { studentId: String(studentId) } });
  const byKind = new Map(rows.map((r) => [r.kind, r]));
  return KINDS.map((kind) => present(kind, byKind.get(kind)));
}

function parseDays(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new BadRequestError("`days` massiv bo'lishi kerak (1..7)");
  const days = [...new Set(value.map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7);
  if (days.length !== value.length) throw new BadRequestError("Hafta kunlari 1..7 (1 = dushanba)");
  return days.sort((a, b) => a - b);
}

function parseTime(value, label) {
  if (value === undefined) return undefined;
  const text = String(value || "").trim();
  if (!TIME_RE.test(text)) throw new BadRequestError(`${label} HH:MM ko'rinishida bo'lishi kerak`);
  return text;
}

/**
 * `PUT /parental/schedules/:kind { enabled, days?, from?, to? }` [token].
 */
async function update(studentId, kindValue, body = {}, ctx = {}) {
  const kind = String(kindValue);
  if (!KINDS.includes(kind)) throw new BadRequestError("Jadval turi noto'g'ri — lessons yoki sleep");

  const data = {};
  if (body.enabled !== undefined) data.enabled = Boolean(body.enabled);
  const days = parseDays(body.days);
  if (days !== undefined) data.days = days;
  if (kind === "sleep") {
    const from = parseTime(body.from, "Boshlanish");
    const to = parseTime(body.to, "Tugash");
    if (from !== undefined) data.fromTime = from;
    if (to !== undefined) data.toTime = to;
  }

  const sid = String(studentId);
  await policyService.ensureSettings(sid);
  const { row, version } = await prisma.$transaction(async (tx) => {
    const saved = await tx.parentalSchedule.upsert({
      where: { studentId_kind: { studentId: sid, kind } },
      create: { studentId: sid, kind, ...DEFAULTS[kind], ...data },
      update: data,
    });
    if (saved.kind === "sleep" && (!saved.fromTime || !saved.toTime || saved.fromTime === saved.toTime)) {
      throw new BadRequestError("Uyqu vaqti noto'g'ri — boshlanish va tugash har xil bo'lsin");
    }
    const bumped = await policyService.bumpPolicy(sid, tx);
    return { row: saved, version: bumped };
  });

  policyService.notifyPolicy(sid, version);
  await eventService.recordEventSafe({
    studentId: sid,
    deviceId: ctx.deviceId ?? null,
    type: "schedule_changed",
    payload: { kind, enabled: row.enabled },
    alert: false,
  });
  return present(kind, row);
}

/** ISO hafta kuni (1 = dushanba … 7 = yakshanba) Toshkent kuni uchun. */
const isoWeekday = (day) => {
  const n = new Date(`${day}T00:00:00.000Z`).getUTCDay();
  return n === 0 ? 7 : n;
};

/**
 * POLICY UCHUN ANIQ ORALIQLAR — hozirdan 48 soat oldinga.
 *
 * @returns {Promise<Array<{kind: string, from: string, to: string}>>} ISO, tartiblangan
 */
async function blockWindows(studentId, now = new Date()) {
  const rows = await prisma.parentalSchedule.findMany({
    where: { studentId: String(studentId), enabled: true },
  });
  if (rows.length === 0) return [];

  const horizon = new Date(now.getTime() + HORIZON_HOURS * 3600 * 1000);
  // Kechagi uyqu bugun ertalabgacha cho'zilgan bo'lishi mumkin — kechadan boshlab.
  const yesterday = tashkentDayKey(new Date(now.getTime() - 24 * 3600 * 1000));
  const days = [yesterday];
  for (let i = 0; i < 3; i += 1) days.push(nextDay(days[days.length - 1]));

  const result = [];
  const lessons = rows.find((r) => r.kind === "lessons");
  const sleep = rows.find((r) => r.kind === "sleep");

  let classIds = null;
  for (const day of days) {
    const weekday = isoWeekday(day);

    if (lessons && lessons.days.includes(weekday)) {
      if (classIds === null) {
        const links = await prisma.userClass.findMany({
          where: { userId: String(studentId) },
          select: { classId: true },
        });
        classIds = links.map((l) => l.classId);
      }
      // eslint-disable-next-line no-await-in-loop
      const window = await getClassDayWindow(classIds, day);
      if (window) {
        result.push({
          kind: "lessons",
          from: tashkentInstant(day, window.start),
          to: tashkentInstant(day, window.end),
        });
      }
    }

    if (sleep && sleep.days.includes(weekday) && sleep.fromTime && sleep.toTime) {
      const from = tashkentInstant(day, sleep.fromTime);
      // Yarim tundan o'tsa tugash — ertasi kuni.
      const to =
        sleep.toTime > sleep.fromTime
          ? tashkentInstant(day, sleep.toTime)
          : tashkentInstant(nextDay(day), sleep.toTime);
      result.push({ kind: "sleep", from, to });
    }
  }

  return result
    .filter((w) => w.to > now && w.from < horizon && w.to > w.from)
    .sort((a, b) => a.from - b.from)
    .map((w) => ({ kind: w.kind, from: w.from.toISOString(), to: w.to.toISOString() }));
}

module.exports = { KINDS, list, update, blockWindows };
