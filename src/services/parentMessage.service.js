/**
 * OTA-ONADAN BOLAGA KUNLIK XABAR.
 *
 * Qoida bitta jumlada:
 *
 * > Ota-ona kuniga 2 ta xabar yozadi — ertalab darsdan oldin va kechqurun
 * > 19:00–20:30 da; xabar DARHOL yetadi va bolaning bosh sahifasida
 * > keyingisi kelguncha turadi.
 *
 * ⚠️ OTA-ONA VA BOLA BITTA `userId` (`parental.md` §1): `studentId` doim
 * `req.user.id`, tanadan id QABUL QILINMAYDI. Kim yozayotgani — SEANS
 * KANALI: ota-ona yo'llari `requireParentChannel`, bola yo'llari
 * `rejectParentChannel` ortida.
 *
 * ⚠️ PIN (parental token) SO'RALMAYDI: bola o'ziga "ota-onadan" xabar
 * yozsa zarari yo'q, ota-onani esa har xabarda PIN bilan qiynamaslik kerak.
 *
 * ⚠️ OYNA CHEGARALARI — `helpers/parentMessage.helpers.js` (yagona joy),
 * ertalabki oyna esa bolaning sinfi jadvalidan (`getClassDayWindow`).
 */

const prisma = require("../config/prisma");
const { getBranch } = require("../config/branchContext");
const pushService = require("./push.service");
const { getClassDayWindow } = require("./scheduleWorkTime.service");
const { tashkentDayKey } = require("../helpers/lessonHours");
const { formatDateTimeUz, formatTimeUz } = require("../helpers/date.helpers");
const {
  SLOTS,
  dayWindows,
  currentSlot,
  nextSlot,
  nextDay,
} = require("../helpers/parentMessage.helpers");
const { BadRequestError, ConflictError, NotFoundError } = require("../utils/errors");

const TEXT_MAX = 1000;
const PAGE_MAX = 50;

/** Bolaning shu kungi ikkala oynasi. */
async function windowsFor(studentId, day) {
  const classes = await prisma.userClass.findMany({
    where: { userId: String(studentId) },
    select: { classId: true },
  });
  const window = await getClassDayWindow(
    classes.map((c) => c.classId),
    day,
  );
  return dayWindows(day, window?.start || null);
}

function cleanText(value) {
  const text = String(value ?? "").replace(/\u0000/g, "").trim();
  if (!text) throw new BadRequestError("Xabar matni bo'sh");
  if (text.length > TEXT_MAX) throw new BadRequestError(`Xabar ${TEXT_MAX} belgidan oshmasin`);
  return text;
}

function assertSlot(slot) {
  if (!SLOTS.includes(String(slot))) throw new BadRequestError("Oyna noto'g'ri — morning yoki evening");
  return String(slot);
}

function presentMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    slot: row.slot,
    day: row.dayKey,
    text: row.text,
    deliverAt: row.deliverAt.toISOString(),
    deliverAtLabel: formatDateTimeUz(row.deliverAt),
    editedAt: row.editedAt ? row.editedAt.toISOString() : null,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    readAtLabel: row.readAt ? formatDateTimeUz(row.readAt) : null,
  };
}

const presentWindow = (w, now) => ({
  open: now >= w.opensAt && now < w.closesAt,
  opensAt: w.opensAt.toISOString(),
  closesAt: w.closesAt.toISOString(),
  opensAtLabel: formatTimeUz(w.opensAt),
  closesAtLabel: formatTimeUz(w.closesAt),
});

const presentNext = (next) =>
  next
    ? {
        slot: next.slot,
        opensAt: next.opensAt.toISOString(),
        closesAt: next.closesAt.toISOString(),
        opensAtLabel: formatTimeUz(next.opensAt),
        closesAtLabel: formatTimeUz(next.closesAt),
      }
    : null;

/* ═══════════════════════════ OTA-ONA ═══════════════════════════ */

/**
 * `GET /parental/messages/today` — ikkala oyna, xabarlari va keyingi oyna.
 */
async function getToday(studentId, now = new Date()) {
  const day = tashkentDayKey(now);
  const [today, tomorrow, rows] = await Promise.all([
    windowsFor(studentId, day),
    windowsFor(studentId, nextDay(day)),
    prisma.parentMessage.findMany({ where: { studentId: String(studentId), dayKey: day } }),
  ]);
  const bySlot = new Map(rows.map((r) => [r.slot, r]));

  return {
    day,
    morning: { message: presentMessage(bySlot.get("morning")), ...presentWindow(today.morning, now) },
    evening: { message: presentMessage(bySlot.get("evening")), ...presentWindow(today.evening, now) },
    current: currentSlot(today, now),
    nextSlot: presentNext(nextSlot(today, tomorrow, now)),
  };
}

/** Oyna yopiq — 409 `slot_closed` + keyingi oyna. */
async function slotClosed(studentId, day, now) {
  const [today, tomorrow] = await Promise.all([
    windowsFor(studentId, day),
    windowsFor(studentId, nextDay(day)),
  ]);
  const error = new ConflictError("Bu oyna hozir yopiq");
  error.details = { reason: "slot_closed", nextSlot: presentNext(nextSlot(today, tomorrow, now)) };
  return error;
}

/**
 * `PUT /parental/messages/today/:slot { text }` — oyna ochiq bo'lsa yaratadi
 * yoki yangilaydi. Push FAQAT yaratishda (tahrirda qayta ketmaydi).
 *
 * ⚠️ BOLA O'QIGACH XABAR QOTADI (409 `message_read`): o'qilgan gapni
 * keyin o'zgartirish bolaga boshqa narsa ko'rsatgan bo'lardi.
 */
async function upsertToday(studentId, slotValue, body = {}, now = new Date()) {
  const slot = assertSlot(slotValue);
  const text = cleanText(body.text);
  const day = tashkentDayKey(now);

  const windows = await windowsFor(studentId, day);
  if (currentSlot(windows, now) !== slot) throw await slotClosed(studentId, day, now);

  const key = { studentId_dayKey_slot: { studentId: String(studentId), dayKey: day, slot } };
  const existing = await prisma.parentMessage.findUnique({ where: key });

  if (existing) {
    if (existing.readAt) {
      const error = new ConflictError("Farzandingiz xabarni o'qigan — uni o'zgartirib bo'lmaydi");
      error.details = { reason: "message_read" };
      throw error;
    }
    // ⚠️ CAS: oraliqda bola o'qigan bo'lsa yozuv o'tmaydi.
    const { count } = await prisma.parentMessage.updateMany({
      where: { id: existing.id, readAt: null },
      data: { text, editedAt: now },
    });
    if (count !== 1) {
      const error = new ConflictError("Farzandingiz xabarni o'qigan — uni o'zgartirib bo'lmaydi");
      error.details = { reason: "message_read" };
      throw error;
    }
    return { message: presentMessage(await prisma.parentMessage.findUnique({ where: key })), created: false };
  }

  let row;
  try {
    row = await prisma.parentMessage.create({
      data: { studentId: String(studentId), slot, dayKey: day, text, deliverAt: now },
    });
  } catch (error) {
    // Ikki parallel so'rov: ikkinchisi oynani band topadi.
    if (error?.code === "P2002") {
      const conflict = new ConflictError("Bu oynada xabar allaqachon yozilgan");
      conflict.details = { reason: "slot_used" };
      throw conflict;
    }
    throw error;
  }

  // ⚠️ KUTILMAYDI (push doktrinasi) va FAQAT BOLA TELEFONIGA: `channels`
  // qat'iy, ota-onaning o'z telefoni bu push'ni olmaydi.
  pushService.sendToUsers([String(studentId)], {
    title: "Ota-onangizdan xabar",
    body: text.length > 100 ? `${text.slice(0, 99)}…` : text,
    channelId: "parental",
    channels: ["student"],
    data: {
      type: "parent_message",
      messageId: row.id,
      slot,
      branchId: getBranch()?.id ? String(getBranch().id) : "",
    },
  });

  return { message: presentMessage(row), created: true };
}

/** `DELETE /parental/messages/today/:slot` — oyna ochiq va bola o'qimagan bo'lsa. */
async function deleteToday(studentId, slotValue, now = new Date()) {
  const slot = assertSlot(slotValue);
  const day = tashkentDayKey(now);
  const windows = await windowsFor(studentId, day);
  if (currentSlot(windows, now) !== slot) throw await slotClosed(studentId, day, now);

  const { count } = await prisma.parentMessage.deleteMany({
    where: { studentId: String(studentId), dayKey: day, slot, readAt: null },
  });
  if (count !== 1) {
    const exists = await prisma.parentMessage.findUnique({
      where: { studentId_dayKey_slot: { studentId: String(studentId), dayKey: day, slot } },
    });
    if (!exists) throw new NotFoundError("Xabar topilmadi");
    const error = new ConflictError("Farzandingiz xabarni o'qigan — uni o'chirib bo'lmaydi");
    error.details = { reason: "message_read" };
    throw error;
  }
  return { deleted: true };
}

/** Tarix — yangisi tepada (ota-ona ham, bola ham AYNI ro'yxatni ko'radi). */
async function history(studentId, { page = 1, limit = 20 } = {}) {
  const take = Math.min(PAGE_MAX, Math.max(1, parseInt(limit, 10) || 20));
  const current = Math.max(1, parseInt(page, 10) || 1);
  const where = { studentId: String(studentId) };
  const [total, rows] = await Promise.all([
    prisma.parentMessage.count({ where }),
    prisma.parentMessage.findMany({
      where,
      orderBy: { deliverAt: "desc" },
      skip: (current - 1) * take,
      take,
    }),
  ]);
  return { total, page: current, limit: take, items: rows.map(presentMessage) };
}

/* ═══════════════════════════ BOLA ═══════════════════════════ */

/** `GET /parental/inbox/latest` — bosh sahifadagi karta. */
async function latest(studentId) {
  const row = await prisma.parentMessage.findFirst({
    where: { studentId: String(studentId) },
    orderBy: { deliverAt: "desc" },
  });
  return presentMessage(row);
}

/** `POST /parental/inbox/:id/read` — `readAt` BIR MARTA yoziladi. */
async function markRead(studentId, id, now = new Date()) {
  const row = await prisma.parentMessage.findFirst({
    where: { id: String(id), studentId: String(studentId) },
  });
  if (!row) throw new NotFoundError("Xabar topilmadi");
  if (!row.readAt) {
    await prisma.parentMessage.updateMany({ where: { id: row.id, readAt: null }, data: { readAt: now } });
  }
  return presentMessage(await prisma.parentMessage.findUnique({ where: { id: row.id } }));
}

/* ═══════════════════════════ CRON ═══════════════════════════ */

/**
 * Ota-onaga eslatma: «Farzandingizga xabar yozing» — faqat shu oynada hali
 * yozmaganlarga (07:00 va 19:00, `parentMessage.job.js`, filial ichida).
 *
 * ⚠️ `channels: ["parent"]` QAT'IY: bolaning telefoni bu eslatmani olmaydi.
 * Ota-ona ilovasida Firebase ulanmaguncha push hech kimga yetmaydi — xato
 * emas, shunchaki jim o'tadi.
 */
async function remindParents(slot, now = new Date()) {
  const day = tashkentDayKey(now);
  const [parents, written] = await Promise.all([
    prisma.parentalSettings.findMany({
      where: { student: { isArchived: false } },
      select: { studentId: true },
    }),
    prisma.parentMessage.findMany({ where: { dayKey: day, slot }, select: { studentId: true } }),
  ]);
  const done = new Set(written.map((w) => w.studentId));
  const targets = parents.map((p) => p.studentId).filter((id) => !done.has(id));
  if (targets.length === 0) return { reminded: 0 };

  pushService.sendToUsers(targets, {
    title: "Farzandingizga xabar yozing",
    body: slot === "morning" ? "Darsdan oldin bir og'iz iliq so'z" : "Kechki xabar oynasi ochiq — 20:30 gacha",
    channelId: "parental",
    channels: ["parent"],
    data: { type: "parent_message_reminder", slot, branchId: getBranch()?.id ? String(getBranch().id) : "" },
  });
  return { reminded: targets.length };
}

/** 180 kundan eski xabarlar (`parentalWatchdog` ning 03:30 passi). */
async function purgeOld(days = 180) {
  const cutoff = new Date(Date.now() - days * 24 * 3600 * 1000);
  const { count } = await prisma.parentMessage.deleteMany({ where: { createdAt: { lt: cutoff } } });
  return count;
}

module.exports = {
  windowsFor,
  getToday,
  upsertToday,
  deleteToday,
  history,
  latest,
  markRead,
  remindParents,
  purgeOld,
};
