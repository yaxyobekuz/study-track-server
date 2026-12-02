/**
 * TO'LOV KUZATUVI — tyutor ota-ona bilan bog'lanadi va natijani yozadi.
 *
 * Qoida bitta jumlada:
 *
 * > Tyutor (yoki rahbar) qo'ng'iroq natijasi, va'da qilingan sana, «To'landi»
 * > (chek bilan) yoki «Chiqib ketdi» ni belgilaydi; bu FAQAT KUZATUV —
 * > o'quvchi hisobiga pul kirim qilinmaydi, qarz va balans o'zgarmaydi.
 *
 * ⚠️ MOLIYAGA TEGMAYDI (biznes qarori): `monthly_invoices`, `payments`,
 * kassa — FAQAT O'QILADI (kartadagi to'lov summasi uchun). Moliyaviy
 * yozuvni ta'sischi yoki rahbar hisobotni ko'rib O'ZI kiritadi; tizim buni
 * avtomatik qilmaydi (`finance.md` qoidalari tegilmaydi).
 *
 * ⚠️ JURNAL VA HOLAT BITTA TRANZAKSIYADA: `TuitionCall` (append-only tarix)
 * va `TuitionStatus` (joriy holat, har o'quvchiga bitta qator). Ikkinchisi
 * yiqilsa birinchisi ham qaytadi — "yozildi, lekin ko'rinmadi" bo'lmaydi.
 *
 * ⚠️ `clientId` IDEMPOTENTLIK KALITI: qayta yuborish yangi yozuv
 * yaratmaydi, avvalgi javobni qaytaradi (`chat.service` doktrinasi).
 *
 * ⚠️ KUN — TOSHKENT KUNI: sana ustunlari `@db.Date` (UTC yarim tuni),
 * "bugun" esa `tashkentDayKey` bilan olinadi.
 *
 * ⚠️ OTA-ONA TELEFONI faqat REST javobida va har berilishi access log'ga
 * yoziladi; real vaqt hodisasida telefon YO'Q.
 */

const prisma = require("../config/prisma");
const platformPrisma = require("../config/platformPrisma");
const mediaService = require("./mediaUpload.service");
const socialAccess = require("./socialAccess.service");
const tuitionAccess = require("./tuitionAccess.service");
const emitter = require("../realtime/emitter");
const logger = require("../utils/logger");
const { tashkentDayKey } = require("../helpers/lessonHours");
const { currentMonthKey } = require("../helpers/month.helpers");
const { formatAmount, toDecimal } = require("../helpers/money.helpers");
const { formatDateUz, formatDateTimeUz } = require("../helpers/date.helpers");
const { ROLES } = require("../utils/constants");
const {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} = require("../utils/errors");

const NOTE_MAX = 300;
const OUTCOMES = Object.freeze(["reached", "not_reached"]);
const DAY_MS = 24 * 3600 * 1000;
const TASHKENT_OFFSET_MS = 5 * 3600 * 1000;

/* ═══════════════════════════ SANA ═══════════════════════════ */

/** "YYYY-MM-DD" → `@db.Date` qiymati (UTC yarim tuni). */
const dayToDate = (dayKey) => new Date(`${dayKey}T00:00:00.000Z`);

/** `@db.Date` → "YYYY-MM-DD" (yoki `null`). */
const dateToDay = (value) => (value ? value.toISOString().slice(0, 10) : null);

/** Toshkent kunining chegaralari (UTC instant): [start, end). */
function tashkentDayRange(dayKey) {
  const start = new Date(dayToDate(dayKey).getTime() - TASHKENT_OFFSET_MS);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

function parseDayKey(value, label = "Sana") {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(dayToDate(text).getTime())) {
    throw new BadRequestError(`${label} YYYY-MM-DD ko'rinishida bo'lishi kerak`);
  }
  return text;
}

function cleanNote(value) {
  if (value == null) return null;
  const text = String(value).replace(/\u0000/g, "").trim();
  if (!text) return null;
  if (text.length > NOTE_MAX) throw new BadRequestError(`Izoh ${NOTE_MAX} belgidan oshmasin`);
  return text;
}

function cleanClientId(value) {
  const id = String(value || "").trim();
  if (!id || id.length > 36) throw new BadRequestError("`clientId` majburiy (ilova yaratgan UUID)");
  return id;
}

/* ═══════════════════════════ SINFLAR ═══════════════════════════ */

/**
 * Sinflar ro'yxati: tyutorga — o'z guruhlari, rahbar va ta'sischiga —
 * filialning barcha faol sinflari.
 */
async function listClasses({ actor }) {
  if (!actor.isManager && !actor.isTutor) {
    throw new ForbiddenError("Sizga tyutor guruhi biriktirilmagan");
  }
  const classes = await prisma.class.findMany({
    where: {
      isActive: true,
      ...(actor.isManager ? {} : { id: { in: actor.tutorClassIds } }),
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return classes.map((c) => ({ id: c.id, name: c.name }));
}

/**
 * Sinf o'quvchilari — holat, to'lov summasi, chek va ota-ona telefoni.
 *
 * Tartib: eng so'nggi o'zgarish yuqorida, qolganlari ism bo'yicha.
 */
async function listStudents({ actor, branchId, classId }) {
  tuitionAccess.assertClass(actor, classId);
  const cls = await prisma.class.findUnique({
    where: { id: String(classId) },
    select: { id: true, name: true },
  });
  if (!cls) throw new NotFoundError("Sinf topilmadi");

  const memberships = await prisma.userClass.findMany({
    where: { classId: cls.id, user: { role: ROLES.STUDENT, isArchived: false } },
    select: { userId: true },
  });
  const rows = await buildRows({
    actor,
    branchId,
    studentIds: memberships.map((m) => m.userId),
    classNames: new Map([[cls.id, cls.name]]),
    fallbackClassId: cls.id,
  });

  logger.info(
    `[tuition] ota-ona telefonlari berildi: aktyor=${actor.id} sinf=${cls.id} soni=${rows.length}`,
  );

  rows.sort((a, b) => {
    const ta = a.status?.updatedAt || "";
    const tb = b.status?.updatedAt || "";
    if (ta !== tb) return tb.localeCompare(ta);
    return a.student.fullName.localeCompare(b.student.fullName);
  });
  return { class: { id: cls.id, name: cls.name }, items: rows };
}

/**
 * HOME — bugun to'lov qilishi kutilayotganlar (tyutor ilovasining birinchi
 * ekrani): `promised` va `plannedDate = bugun` (Toshkent), faqat o'z sinflari.
 * ⚠️ Kechagi sanaga belgilanganlar bu ro'yxatga KIRMAYDI (biznes qarori).
 */
async function home({ actor, branchId }) {
  tuitionAccess.assertTutor(actor);
  const today = tashkentDayKey(new Date());
  const statuses = await platformPrisma.tuitionStatus.findMany({
    where: {
      branchId: String(branchId),
      classId: { in: actor.tutorClassIds },
      state: "promised",
      plannedDate: dayToDate(today),
    },
    select: { studentId: true, classId: true },
  });

  const classes = await prisma.class.findMany({
    where: { id: { in: [...new Set(statuses.map((s) => s.classId))] } },
    select: { id: true, name: true },
  });
  const rows = await buildRows({
    actor,
    branchId,
    studentIds: statuses.map((s) => s.studentId),
    classNames: new Map(classes.map((c) => [c.id, c.name])),
  });
  if (rows.length) {
    logger.info(`[tuition] ota-ona telefonlari berildi (home): aktyor=${actor.id} soni=${rows.length}`);
  }
  rows.sort((a, b) => a.student.fullName.localeCompare(b.student.fullName));
  return { date: today, dateLabel: formatDateUz(dayToDate(today), { utc: true }), items: rows };
}

/**
 * O'quvchi qatorlari — bitta so'rov to'plami bilan (N+1 yo'q).
 */
async function buildRows({ actor, branchId, studentIds, classNames, fallbackClassId = null }) {
  const ids = [...new Set(studentIds.map(String))];
  if (ids.length === 0) return [];

  const [users, statuses, invoices, receipts, classLinks] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, firstName: true, lastName: true, parentPhone: true },
    }),
    platformPrisma.tuitionStatus.findMany({ where: { studentId: { in: ids } } }),
    prisma.monthlyInvoice.findMany({
      where: { studentId: { in: ids }, month: currentMonthKey(), status: { not: "cancelled" } },
      select: { studentId: true, month: true, amount: true, paidAmount: true, status: true },
    }),
    platformPrisma.tuitionReceipt.findMany({
      where: {
        studentId: { in: ids },
        branchId: String(branchId),
        ...(actor.isManager ? {} : { uploadedBy: actor.id }),
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, studentId: true, mediaId: true, uploadedBy: true, createdAt: true },
    }),
    fallbackClassId
      ? Promise.resolve([])
      : prisma.userClass.findMany({ where: { userId: { in: ids } }, select: { userId: true, classId: true } }),
  ]);

  const statusMap = new Map(statuses.map((s) => [s.studentId, s]));
  const invoiceMap = new Map(invoices.map((i) => [i.studentId, i]));
  const receiptMap = new Map();
  for (const r of receipts) if (!receiptMap.has(r.studentId)) receiptMap.set(r.studentId, r);
  const classOf = new Map(classLinks.map((l) => [l.userId, l.classId]));

  return users.map((u) => {
    const status = statusMap.get(u.id) || null;
    const classId = status?.classId || fallbackClassId || classOf.get(u.id) || null;
    const invoice = invoiceMap.get(u.id) || null;
    const receipt = receiptMap.get(u.id) || null;
    return {
      student: {
        id: u.id,
        fullName: `${u.firstName || ""} ${u.lastName || ""}`.trim(),
      },
      class: classId ? { id: classId, name: classNames.get(classId) || null } : null,
      // ⚠️ Ota-ona ismi o'quvchi kartasida hozircha saqlanmaydi — `null`.
      parent: { name: null, phone: u.parentPhone || null },
      payment: invoice
        ? {
            month: invoice.month,
            amount: formatAmount(invoice.amount),
            paidAmount: formatAmount(invoice.paidAmount),
            debt: formatAmount(toDecimal(invoice.amount).minus(toDecimal(invoice.paidAmount))),
            invoiceStatus: invoice.status,
          }
        : null,
      status: presentStatus(status),
      receipt: receipt
        ? { id: receipt.id, mediaId: receipt.mediaId, uploadedBy: receipt.uploadedBy, createdAt: receipt.createdAt.toISOString() }
        : null,
    };
  });
}

function presentStatus(status) {
  if (!status) {
    return { state: "unpaid", plannedDate: null, plannedDateLabel: null, version: 0, updatedAt: null };
  }
  return {
    state: status.state,
    plannedDate: dateToDay(status.plannedDate),
    plannedDateLabel: status.plannedDate ? formatDateUz(status.plannedDate, { utc: true }) : null,
    paidAt: status.paidAt ? status.paidAt.toISOString() : null,
    paidAtLabel: status.paidAt ? formatDateTimeUz(status.paidAt) : null,
    leftAt: status.leftAt ? status.leftAt.toISOString() : null,
    lastOutcome: status.lastOutcome || null,
    lastNote: status.lastNote || null,
    lastCallAt: status.lastCallAt ? status.lastCallAt.toISOString() : null,
    updatedBy: status.updatedBy,
    updatedAt: status.updatedAt.toISOString(),
    version: status.version,
  };
}

/* ═══════════════════════════ O'QUVCHINI TOPISH ═══════════════════════════ */

/**
 * O'quvchi qaysi sinfda va aktyor unga tega oladimi.
 * Tyutor — faqat o'z sinflaridagi o'quvchi; rahbar — filialdagi istalgan.
 */
async function resolveStudent(actor, studentId) {
  const links = await prisma.userClass.findMany({
    where: { userId: String(studentId), user: { role: ROLES.STUDENT } },
    select: { classId: true, user: { select: { id: true, parentPhone: true, isArchived: true } } },
  });
  if (links.length === 0) throw new NotFoundError("O'quvchi topilmadi");

  const link = actor.isManager
    ? links[0]
    : links.find((l) => actor.tutorClassIds.includes(l.classId));
  if (!link) throw new ForbiddenError("Bu o'quvchi sizning guruhingizda emas");
  return { studentId: link.user.id, classId: link.classId, parentPhone: link.user.parentPhone };
}

/* ═══════════════════════════ QO'NG'IROQ ═══════════════════════════ */

/**
 * Qo'ng'iroq natijasi, sana va izoh — tyutor.
 *
 * ⚠️ SANA HAR QANDAY NATIJADA QABUL QILINADI (telefon ko'tarilmagan
 * bo'lsa ham — ota-ona bilan yuzma-yuz gaplashilgan bo'lishi mumkin) va u
 * bugun yoki kelajak bo'lishi kerak. Sana berilsa holat `promised`.
 * ⚠️ Natija ("ko'tarildi"/"ko'tarilmadi") FAQAT JURNALGA — holatga ta'sir
 * qilmaydi. «To'landi» / «Chiqib ketdi» dagi o'quvchiga sana holatni
 * o'zgartirmaydi.
 */
async function recordCall({ actor, branchId, body = {} }) {
  const clientId = cleanClientId(body.clientId);

  const existing = await platformPrisma.tuitionCall.findUnique({
    where: { tutorId_clientId: { tutorId: actor.id, clientId } },
  });
  if (existing) {
    const status = await platformPrisma.tuitionStatus.findUnique({
      where: { studentId: existing.studentId },
    });
    return { call: presentCall(existing), status: presentStatus(status), created: false };
  }

  tuitionAccess.assertTutor(actor);
  const student = await resolveStudent({ ...actor, isManager: false }, body.studentId);

  const outcome = body.outcome == null || body.outcome === "" ? null : String(body.outcome);
  if (outcome && !OUTCOMES.includes(outcome)) {
    throw new BadRequestError("Natija noto'g'ri — reached yoki not_reached");
  }
  const plannedDay = body.plannedDate ? parseDayKey(body.plannedDate, "To'lov sanasi") : null;
  if (plannedDay && plannedDay < tashkentDayKey(new Date())) {
    throw new BadRequestError("To'lov sanasi bugun yoki keyingi kun bo'lishi kerak");
  }
  const note = cleanNote(body.note);
  if (!outcome && !plannedDay && !note) {
    throw new BadRequestError("Natija, sana yoki izohdan kamida bittasi kerak");
  }

  const now = new Date();
  const { call, status } = await platformPrisma.$transaction(async (tx) => {
    const created = await tx.tuitionCall.create({
      data: {
        branchId: String(branchId),
        classId: student.classId,
        studentId: student.studentId,
        tutorId: actor.id,
        clientId,
        outcome,
        plannedDate: plannedDay ? dayToDate(plannedDay) : null,
        note,
        parentPhone: student.parentPhone ? String(student.parentPhone).slice(0, 20) : null,
      },
    });

    const current = await tx.tuitionStatus.findUnique({ where: { studentId: student.studentId } });
    const closed = current && ["paid", "left"].includes(current.state);
    const patch = {
      branchId: String(branchId),
      classId: student.classId,
      updatedBy: actor.id,
      ...(plannedDay && !closed ? { state: "promised", plannedDate: dayToDate(plannedDay) } : {}),
      ...(outcome ? { lastOutcome: outcome, lastCallAt: now } : {}),
      ...(note ? { lastNote: note } : {}),
    };
    const saved = await tx.tuitionStatus.upsert({
      where: { studentId: student.studentId },
      create: { studentId: student.studentId, state: "unpaid", ...patch, version: 1 },
      update: { ...patch, version: { increment: 1 } },
    });
    return { call: created, status: saved };
  });

  await notify(status, branchId);
  return { call: presentCall(call), status: presentStatus(status), created: true };
}

function presentCall(call) {
  return {
    id: call.id,
    clientId: call.clientId,
    studentId: call.studentId,
    classId: call.classId,
    tutorId: call.tutorId,
    outcome: call.outcome,
    plannedDate: dateToDay(call.plannedDate),
    note: call.note,
    createdAt: call.createdAt.toISOString(),
  };
}

/* ═══════════════════════════ HOLAT ═══════════════════════════ */

/**
 * «To'lov qildi» (chek bilan) yoki «Chiqib ketdi».
 *
 * `paid`  — tyutor (o'z sinfi), rahbar yoki ta'sischi; `receiptUploadId`
 *           MAJBURIY (yuklash `ready` va hali biriktirilmagan, aks holda 400).
 * `left`  — FAQAT TYUTOR, faqat hisobot uchun: keyingi qarorni ta'sischi va
 *           rahbar hal qiladi. Qo'ng'iroq jurnali O'CHIRILMAYDI.
 *
 * ⚠️ IDEMPOTENT: ayni chek bilan qayta yuborilgan `paid` yoki qayta
 * `left` — joriy holatni qaytaradi, yangi yozuv yaratmaydi.
 */
async function setState({ actor, branchId, studentId, body = {} }) {
  const state = String(body.state || "");
  if (!["paid", "left"].includes(state)) {
    throw new BadRequestError("Holat noto'g'ri — paid yoki left");
  }

  const student = await resolveStudent(actor, studentId);
  if (state === "left") tuitionAccess.assertTutor(actor, student.classId);

  const current = await platformPrisma.tuitionStatus.findUnique({
    where: { studentId: student.studentId },
  });

  if (state === "left") {
    if (current?.state === "left") return { status: presentStatus(current), changed: false };
    const saved = await platformPrisma.tuitionStatus.upsert({
      where: { studentId: student.studentId },
      create: {
        studentId: student.studentId,
        branchId: String(branchId),
        classId: student.classId,
        state: "left",
        leftAt: new Date(),
        updatedBy: actor.id,
        version: 1,
      },
      update: {
        state: "left",
        leftAt: new Date(),
        updatedBy: actor.id,
        version: { increment: 1 },
      },
    });
    await notify(saved, branchId);
    return { status: presentStatus(saved), changed: true };
  }

  // ── paid ──
  const uploadId = String(body.receiptUploadId || "").trim();
  if (!uploadId) throw new BadRequestError("Chek rasmi majburiy");

  const already = await platformPrisma.tuitionReceipt.findUnique({ where: { mediaId: uploadId } });
  if (already) {
    if (already.studentId !== student.studentId) {
      throw new ConflictError("Bu chek boshqa o'quvchiga biriktirilgan");
    }
    return { status: presentStatus(current), changed: false };
  }

  const now = new Date();
  const saved = await platformPrisma.$transaction(async (tx) => {
    const media = await mediaService.attachUploadInTx(tx, {
      uploadId,
      ownerId: actor.id,
      kind: "image",
    });
    if (media.purpose !== "tuition_receipt") {
      throw new BadRequestError("Rasm chek sifatida yuklanmagan");
    }
    await tx.tuitionReceipt.create({
      data: {
        branchId: String(branchId),
        classId: student.classId,
        studentId: student.studentId,
        mediaId: media.id,
        uploadedBy: actor.id,
      },
    });
    return tx.tuitionStatus.upsert({
      where: { studentId: student.studentId },
      create: {
        studentId: student.studentId,
        branchId: String(branchId),
        classId: student.classId,
        state: "paid",
        paidAt: now,
        updatedBy: actor.id,
        version: 1,
      },
      update: { state: "paid", paidAt: now, updatedBy: actor.id, version: { increment: 1 } },
    });
  });

  await notify(saved, branchId, { receiptMediaId: uploadId });
  return { status: presentStatus(saved), changed: true };
}

/* ═══════════════════════════ CHEKLAR ═══════════════════════════ */

/**
 * Cheklar: rahbar va ta'sischi — hammasi; tyutor — faqat o'zi yuklagani.
 * ⚠️ Rasm VAQTINCHALIK (imzolangan) havola bilan, doimiy URL EMAS.
 */
async function listReceipts({ actor, branchId, studentId }) {
  const student = await resolveStudent(actor, studentId);
  const rows = await platformPrisma.tuitionReceipt.findMany({
    where: {
      studentId: student.studentId,
      ...(actor.isOwner ? {} : { branchId: String(branchId) }),
      ...(actor.isManager ? {} : { uploadedBy: actor.id }),
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const media = await platformPrisma.mediaUpload.findMany({
    where: { id: { in: rows.map((r) => r.mediaId) } },
  });
  const mediaMap = new Map(media.map((m) => [m.id, m]));
  const cards = await socialAccess.loadUserCards(rows.map((r) => r.uploadedBy));

  const items = [];
  for (const row of rows) {
    items.push({
      id: row.id,
      // eslint-disable-next-line no-await-in-loop
      media: await mediaService.present(mediaMap.get(row.mediaId) || null),
      uploadedBy: cards.get(row.uploadedBy) || { id: row.uploadedBy },
      createdAt: row.createdAt.toISOString(),
      createdAtLabel: formatDateTimeUz(row.createdAt),
    });
  }
  return items;
}

/* ═══════════════════════════ KUNLIK HISOBOT ═══════════════════════════ */

/**
 * KUNLIK HISOBOT — faqat ko'rish uchun, moliyaga ta'sir qilmaydi.
 *
 * Ta'sischi — barcha filiallar (`?branchId=` bilan bittasi), filial
 * rahbari — faqat o'z filiali. Har yozuv Toshkent kuni bo'yicha.
 */
async function dailyReport({ actor, branchId, date, filterBranchId }) {
  tuitionAccess.assertManager(actor);
  const day = date ? parseDayKey(date) : tashkentDayKey(new Date());
  const { start, end } = tashkentDayRange(day);

  const scope = actor.isOwner
    ? filterBranchId
      ? { branchId: String(filterBranchId) }
      : {}
    : { branchId: String(branchId) };

  const [calls, plannedCalls, paid, left] = await Promise.all([
    platformPrisma.tuitionCall.findMany({
      where: { ...scope, createdAt: { gte: start, lt: end } },
      select: { tutorId: true, outcome: true },
    }),
    platformPrisma.tuitionCall.findMany({
      where: { ...scope, plannedDate: dayToDate(day) },
      orderBy: { createdAt: "desc" },
      select: { studentId: true, classId: true, branchId: true, parentPhone: true, plannedDate: true },
    }),
    platformPrisma.tuitionStatus.findMany({
      where: { ...scope, paidAt: { gte: start, lt: end } },
      select: { studentId: true, classId: true, branchId: true, paidAt: true },
    }),
    platformPrisma.tuitionStatus.findMany({
      where: { ...scope, leftAt: { gte: start, lt: end } },
      select: { studentId: true, classId: true, branchId: true, leftAt: true },
    }),
  ]);

  // Bugun to'laydiganlar — har o'quvchidan oxirgi yozuv (raqam ham undan).
  const planned = [];
  const seen = new Set();
  for (const c of plannedCalls) {
    if (seen.has(c.studentId)) continue;
    seen.add(c.studentId);
    planned.push(c);
  }

  const studentIds = [...planned, ...paid, ...left].map((r) => r.studentId);
  const [people, tutors, classTitles] = await Promise.all([
    socialAccess.loadUserCards(studentIds),
    socialAccess.loadUserCards(calls.map((c) => c.tutorId)),
    loadClassTitles([...planned, ...paid, ...left]),
  ]);
  const name = (id) => people.get(id)?.fullName || "—";
  const className = (r) => classTitles.get(`${r.branchId}:${r.classId}`) || null;

  const byTutor = new Map();
  for (const c of calls) {
    if (!c.outcome) continue;
    const row = byTutor.get(c.tutorId) || { calls: 0, notReached: 0 };
    row.calls += 1;
    if (c.outcome === "not_reached") row.notReached += 1;
    byTutor.set(c.tutorId, row);
  }

  const called = calls.filter((c) => c.outcome);
  return {
    date: day,
    dateLabel: formatDateUz(dayToDate(day), { utc: true }),
    totals: {
      called: called.length,
      reached: called.filter((c) => c.outcome === "reached").length,
      notReached: called.filter((c) => c.outcome === "not_reached").length,
      plannedToday: planned.length,
      paidToday: paid.length,
      leftToday: left.length,
    },
    byTutor: [...byTutor.entries()]
      .map(([tutorId, row]) => ({
        tutor: tutors.get(tutorId) || { id: tutorId },
        calls: row.calls,
        notReached: row.notReached,
      }))
      .sort((a, b) => b.calls - a.calls),
    paid: paid.map((r) => ({
      studentId: r.studentId,
      studentName: name(r.studentId),
      className: className(r),
      paidAt: r.paidAt.toISOString(),
      paidAtLabel: formatDateTimeUz(r.paidAt),
    })),
    payingToday: planned.map((r) => ({
      studentId: r.studentId,
      studentName: name(r.studentId),
      className: className(r),
      parentPhone: r.parentPhone,
      plannedDate: dateToDay(r.plannedDate),
      plannedDateLabel: formatDateUz(r.plannedDate, { utc: true }),
    })),
    left: left.map((r) => ({
      studentId: r.studentId,
      studentName: name(r.studentId),
      className: className(r),
      leftAt: r.leftAt.toISOString(),
      leftAtLabel: formatDateUz(r.leftAt),
    })),
  };
}

/**
 * Sinf nomlari — sinf GURUHIDAN (platforma), filial bazasiga borilmaydi:
 * ta'sischi hisoboti bir nechta filialni qamraydi.
 */
async function loadClassTitles(rows) {
  const pairs = rows.filter((r) => r.branchId && r.classId);
  if (pairs.length === 0) return new Map();
  const convs = await platformPrisma.conversation.findMany({
    where: {
      type: "class",
      OR: pairs.map((p) => ({ branchId: p.branchId, classId: p.classId })),
    },
    select: { branchId: true, classId: true, title: true },
  });
  return new Map(convs.map((c) => [`${c.branchId}:${c.classId}`, c.title]));
}

/* ═══════════════════════════ REAL VAQT ═══════════════════════════ */

/**
 * `tuition:status` — tyutor va rahbar ekrani darhol yangilanadi.
 *
 * ⚠️ XONA — `user:<id>` (`social.md` §7: suhbat/sinf xonasi EMAS): kimga
 * borishi har safar QAYTA hisoblanadi — sinf tyutori, filial rahbarlari va
 * ta'sischi. Xona boshqarish (kirdi/chiqdi) xatosi shu bilan yo'q.
 * ⚠️ TELEFON YO'Q: u faqat REST orqali, access log bilan.
 * ⚠️ XATOSI YUTILADI: holat bazaga yozilgan; ilova qayta ulanganda ro'yxatni
 * qayta o'qiydi.
 */
async function notify(status, branchId, extra = {}) {
  try {
    const recipients = await recipientsFor(status.classId);
    emitter.emitToUsers(recipients, "tuition:status", {
      studentId: status.studentId,
      classId: status.classId,
      branchId: String(branchId),
      state: status.state,
      plannedDate: dateToDay(status.plannedDate),
      paidAt: status.paidAt ? status.paidAt.toISOString() : null,
      leftAt: status.leftAt ? status.leftAt.toISOString() : null,
      lastOutcome: status.lastOutcome || null,
      lastCallAt: status.lastCallAt ? status.lastCallAt.toISOString() : null,
      receiptMediaId: extra.receiptMediaId || null,
      updatedBy: status.updatedBy,
      version: status.version,
    });
  } catch (error) {
    logger.warn(`[tuition] real vaqt hodisasi yuborilmadi: ${error.message}`);
  }
}

/** Sinf tyutorlari + filial rahbarlari + ta'sischi (filial kontekstida). */
async function recipientsFor(classId) {
  const month = currentMonthKey();
  const [tutors, leaderRoles, owners] = await Promise.all([
    prisma.tutorGroup.findMany({
      where: {
        classId: String(classId),
        startMonth: { lte: month },
        OR: [{ endMonth: null }, { endMonth: { gte: month } }],
      },
      select: { tutorId: true },
    }),
    platformPrisma.role.findMany({ where: { isLeader: true }, select: { value: true } }),
    platformPrisma.userDirectory.findMany({
      where: { role: ROLES.OWNER, isActive: true },
      select: { id: true },
    }),
  ]);
  const values = leaderRoles.map((r) => r.value);
  const leaders = values.length
    ? await prisma.user.findMany({
        where: {
          isActive: true,
          isArchived: false,
          OR: [{ role: { in: values } }, { extraRoles: { hasSome: values } }],
        },
        select: { id: true },
      })
    : [];
  return [
    ...new Set([...tutors.map((t) => t.tutorId), ...leaders.map((l) => l.id), ...owners.map((o) => o.id)]),
  ];
}

module.exports = {
  tashkentDayRange,
  presentStatus,
  listClasses,
  listStudents,
  home,
  recordCall,
  setState,
  listReceipts,
  dailyReport,
};
