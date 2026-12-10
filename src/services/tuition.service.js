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
 *
 * ⚠️ XATO BELGI TUZATILADI, QOTIB QOLMAYDI (biznes qarori, 2026-12-09):
 * belgi `unpaid` ga qaytariladi, va'da sanasi va izoh o'chiriladi, chek
 * yumshoq o'chiriladi, qo'ng'iroq yozuvi tahrirlanadi. Ilgari bir marta
 * bosilgan «To'ladi» ni hech kim qaytara olmasdi va yolg'on belgi
 * hisobotda abadiy qolib ketardi.
 *
 * ⚠️ HAR TUZATISH JURNALGA (`tuitionEvent.service.js`): holat qatori faqat
 * OXIRGI qiymatni biladi (`updatedBy` keyingi o'zgarishda ustidan
 * yoziladi), ya'ni "nega bu o'quvchi avval «to'ladi» edi, kim qaytardi"
 * degan savolga javob ma'lumotning o'zidan tiklanmas edi.
 *
 * ⚠️ TUZATISH ESKI QIYMATNI TIKLAMAYDI: o'chirilgan/tahrirlangan yozuvdan
 * KELGAN ko'rsatkich (va'da sanasi, izoh, natija) holatdan ham ketadi,
 * lekin undan OLDINGI yozuvdan qayta hisoblanmaydi — "eski va'dani
 * tiklash" taxmin bo'lardi (`education.md` §10 moslash doktrinasi).
 * Shuning uchun qoida tenglik bo'yicha: holatdagi qiymat AYNAN shu
 * yozuvdan kelgan bo'lsa — ergashadi, boshqasidan kelgan bo'lsa tegilmaydi.
 *
 * ⚠️ BELGINI QAYTARISH CHEKNI O'CHIRMAYDI va aksincha — ikkisi BOSHQA
 * qaror: "chek rasmi xato" bilan "to'lov bo'lmagan" bir narsa emas.
 */

const prisma = require("../config/prisma");
const platformPrisma = require("../config/platformPrisma");
const mediaService = require("./mediaUpload.service");
const socialAccess = require("./socialAccess.service");
const tuitionAccess = require("./tuitionAccess.service");
const tuitionEvent = require("./tuitionEvent.service");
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
/** `PUT …/state` qabul qiladigan holatlar (`unpaid` — belgini qaytarish). */
const STATES = Object.freeze(["paid", "left", "unpaid"]);
const CALLS_LIMIT = 50;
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

/** Izoh / sabab matni: bo'sh — `null` (ya'ni "o'chirish"). */
function cleanNote(value, label = "Izoh") {
  if (value == null) return null;
  const text = String(value).replace(/\u0000/g, "").trim();
  if (!text) return null;
  if (text.length > NOTE_MAX) throw new BadRequestError(`${label} ${NOTE_MAX} belgidan oshmasin`);
  return text;
}

/** So'rov tanasida maydon BOR-YO'QLIGI (bo'sh qiymat — "o'chirish"). */
const sent = (body, field) => Object.prototype.hasOwnProperty.call(body || {}, field);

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
        deletedAt: null,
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
  // ⚠️ O'CHIRILGAN YOZUV HAM KALITNI EGALLAB TURADI: ayni `clientId` bilan
  // qayta yuborilgan so'rov uni TIKLAMAYDI (admin o'chirgan narsani
  // ilovaning qayta urinishi qaytarmasligi kerak) — javobda `deletedAt`
  // turadi va ilova yangi `clientId` bilan yozadi.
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
    plannedDateLabel: call.plannedDate ? formatDateUz(call.plannedDate, { utc: true }) : null,
    note: call.note,
    createdAt: call.createdAt.toISOString(),
    createdAtLabel: formatDateTimeUz(call.createdAt),
    editedAt: call.editedAt ? call.editedAt.toISOString() : null,
    deletedAt: call.deletedAt ? call.deletedAt.toISOString() : null,
  };
}

/* ═══════════════════════════ HOLAT ═══════════════════════════ */

/**
 * «To'lov qildi», «Chiqib ketdi» yoki BELGINI QAYTARISH.
 *
 * `paid`   — tyutor (o'z sinfi), rahbar yoki ta'sischi; `receiptUploadId`
 *            MAJBURIY (yuklash `ready` va hali biriktirilmagan, aks holda 400).
 * `left`   — FAQAT TYUTOR, faqat hisobot uchun: keyingi qarorni ta'sischi va
 *            rahbar hal qiladi. Qo'ng'iroq jurnali O'CHIRILMAYDI.
 * `unpaid` — BELGINI QAYTARISH (`paid` / `promised` / `left` → `unpaid`):
 *            tyutor (o'z sinfi), rahbar va ta'sischi.
 *
 * ⚠️ `left` NI QAYTARISHGA RAHBAR HAM RUXSATLI, qo'yishga esa faqat tyutor
 * (biznes qarori, 2026-12-09). Nosimmetrik va bu ataylab: qo'yish — tyutor
 * ko'rgan faktni qayd etish, qaytarish esa XATONI tuzatish. Simmetrik
 * qilinsa, guruhi olib qo'yilgan (yoki ishdan ketgan) tyutorning xato
 * belgisini HECH KIM tuzata olmasdi — `devices.unlock` naqshidagi "ayni
 * qarorni orqaga qaytarish" shu modulda rahbarning ustunligi bilan
 * birlashadi (u baribir filialning hamma sinfini ko'radi).
 *
 * ⚠️ IDEMPOTENT: ayni chek bilan qayta yuborilgan `paid`, qayta `left` yoki
 * allaqachon toza `unpaid` — joriy holatni qaytaradi, yangi yozuv
 * yaratmaydi.
 */
async function setState({ actor, branchId, studentId, body = {} }) {
  const state = String(body.state || "");
  if (!STATES.includes(state)) {
    throw new BadRequestError("Holat noto'g'ri — paid, left yoki unpaid");
  }

  const student = await resolveStudent(actor, studentId);
  if (state === "left") tuitionAccess.assertTutor(actor, student.classId);
  if (state === "unpaid") tuitionAccess.assertTutorOrManager(actor);

  const current = await platformPrisma.tuitionStatus.findUnique({
    where: { studentId: student.studentId },
  });

  if (state === "unpaid") {
    return revertToUnpaid({ actor, branchId, student, current, reason: body.reason });
  }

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

/* ═══════════════════════════ TUZATISHLAR ═══════════════════════════ */

/** Holat "toza" — hech qanday belgi qo'yilmagan. */
const isClean = (row) =>
  row.state === "unpaid" && !row.plannedDate && !row.paidAt && !row.leftAt;

/**
 * Holatni YOZADI va jurnalga qator qo'shadi — BITTA tranzaksiyada.
 *
 * ⚠️ COMPARE-AND-SWAP (`version`): oraliqda boshqa odam belgi qo'ygan
 * bo'lsa yozuv o'tmaydi (409). Ikki tyutor bir vaqtda "qaytar" va "to'ladi"
 * bosganda biri jimgina ikkinchisini bosib ketmasligi kerak.
 *
 * ⚠️ JURNAL AYNI TRANZAKSIYADA: yozilmay qolsa holat ham qaytadi —
 * tuzatilgan-u izsiz holat bo'lmaydi.
 */
async function applyCorrection({ actor, branchId, student, current, data, event, extra = {} }) {
  const saved = await platformPrisma.$transaction(async (tx) => {
    const { count } = await tx.tuitionStatus.updateMany({
      where: { studentId: student.studentId, version: current.version },
      data: { ...data, updatedBy: actor.id, version: { increment: 1 } },
    });
    if (count !== 1) {
      throw new ConflictError("Holat oraliqda o'zgardi — ro'yxatni yangilang");
    }
    await tuitionEvent.recordInTx(tx, {
      branchId,
      classId: current.classId || student.classId,
      studentId: student.studentId,
      actorId: actor.id,
      ...event,
    });
    return tx.tuitionStatus.findUnique({ where: { studentId: student.studentId } });
  });

  await notify(saved, branchId, extra);
  return { status: presentStatus(saved), changed: true };
}

/**
 * BELGINI OLIB TASHLASH — `paid` / `promised` / `left` → `unpaid`.
 *
 * `paidAt`, `leftAt` va va'da sanasi TOZALANADI: kunlik hisobot aynan shu
 * ustunlardan o'qiydi, ya'ni bugun belgilanib keyin qaytarilgan o'quvchi
 * «To'ladi» ro'yxatida qolmaydi.
 *
 * ⚠️ CHEK O'CHIRILMAYDI: u yuklangan hujjat, belgi esa qaror. Keraksiz
 * chek alohida o'chiriladi (`deleteReceipt`).
 * ⚠️ SABAB IXTIYORIY (mobil shartnoma: `reason?`) — lekin yozilsa
 * jurnalda qoladi.
 */
async function revertToUnpaid({ actor, branchId, student, current, reason }) {
  if (!current || isClean(current)) {
    return { status: presentStatus(current), changed: false };
  }
  return applyCorrection({
    actor,
    branchId,
    student,
    current,
    data: { state: "unpaid", plannedDate: null, paidAt: null, leftAt: null },
    event: {
      action: tuitionEvent.ACTIONS.STATE_REVERT,
      summary: `${tuitionEvent.STATE_LABELS[current.state] || current.state} → ${
        tuitionEvent.STATE_LABELS.unpaid
      }`,
      reason: cleanNote(reason, "Sabab"),
      meta: {
        from: current.state,
        plannedDate: dateToDay(current.plannedDate),
        paidAt: current.paidAt ? current.paidAt.toISOString() : null,
        leftAt: current.leftAt ? current.leftAt.toISOString() : null,
      },
    },
  });
}

/**
 * VA'DA SANASINI O'CHIRISH — `DELETE …/promise`.
 *
 * Holat `promised` bo'lsa `unpaid` ga tushadi; `paid` / `left` da esa faqat
 * sana tozalanadi (belgi o'z joyida — u boshqa qaror).
 */
async function clearPromise({ actor, branchId, studentId, body = {} }) {
  const student = await resolveStudent(actor, studentId);
  tuitionAccess.assertTutorOrManager(actor);

  const current = await platformPrisma.tuitionStatus.findUnique({
    where: { studentId: student.studentId },
  });
  if (!current || (!current.plannedDate && current.state !== "promised")) {
    return { status: presentStatus(current), changed: false };
  }

  const nextState = current.state === "promised" ? "unpaid" : current.state;
  return applyCorrection({
    actor,
    branchId,
    student,
    current,
    data: { plannedDate: null, state: nextState },
    event: {
      action: tuitionEvent.ACTIONS.PROMISE_CLEAR,
      summary: current.plannedDate
        ? `Va'da sanasi o'chirildi: ${formatDateUz(current.plannedDate, { utc: true })}`
        : "Va'da sanasi o'chirildi",
      reason: cleanNote(body.reason, "Sabab"),
      meta: { plannedDate: dateToDay(current.plannedDate), from: current.state, to: nextState },
    },
  });
}

/**
 * IZOHNI TAHRIRLASH VA O'CHIRISH — `PATCH …/note`.
 *
 * ⚠️ `note` MAYDONI MAJBURIY, QIYMATI esa bo'sh bo'lishi mumkin: bo'sh
 * qator yoki `null` — "izohni o'chirish". Ilgari bo'sh izoh JIMGINA
 * e'tiborsiz qolardi va xato yozilgan matnni olib tashlashning yo'li
 * yo'q edi.
 *
 * ⚠️ QO'NG'IROQ YOZUVIGA TEGMAYDI: bu holat kartasidagi izoh
 * (`lastNote`). Jurnaldagi matnni tuzatish — `editCall`.
 */
async function setNote({ actor, branchId, studentId, body = {} }) {
  const student = await resolveStudent(actor, studentId);
  tuitionAccess.assertTutorOrManager(actor);
  if (!sent(body, "note")) {
    throw new BadRequestError("`note` maydoni majburiy (o'chirish uchun bo'sh qator yoki null)");
  }

  const note = cleanNote(body.note);
  const current = await platformPrisma.tuitionStatus.findUnique({
    where: { studentId: student.studentId },
  });
  if ((current?.lastNote || null) === note) {
    return { status: presentStatus(current), changed: false };
  }

  const event = {
    action: note ? tuitionEvent.ACTIONS.NOTE_UPDATE : tuitionEvent.ACTIONS.NOTE_CLEAR,
    summary: note ? "Izoh o'zgartirildi" : "Izoh o'chirildi",
    reason: cleanNote(body.reason, "Sabab"),
    meta: { oldNote: current?.lastNote || null, newNote: note },
  };

  // Holat qatori hali yo'q (faqat izoh yozilmoqda) — `upsert` bilan ochiladi.
  if (!current) {
    const saved = await platformPrisma.$transaction(async (tx) => {
      const row = await tx.tuitionStatus.upsert({
        where: { studentId: student.studentId },
        create: {
          studentId: student.studentId,
          branchId: String(branchId),
          classId: student.classId,
          state: "unpaid",
          lastNote: note,
          updatedBy: actor.id,
          version: 1,
        },
        update: { lastNote: note, updatedBy: actor.id, version: { increment: 1 } },
      });
      await tuitionEvent.recordInTx(tx, {
        branchId,
        classId: student.classId,
        studentId: student.studentId,
        actorId: actor.id,
        ...event,
      });
      return row;
    });
    await notify(saved, branchId);
    return { status: presentStatus(saved), changed: true };
  }

  return applyCorrection({ actor, branchId, student, current, data: { lastNote: note }, event });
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
      // ⚠️ O'chirilgan chek ro'yxatda YO'Q (fayli 30 kun turadi).
      deletedAt: null,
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

/**
 * XATO YUKLANGAN CHEKNI O'CHIRISH — `DELETE /tuition/receipts/:receiptId`.
 *
 * Tyutor — faqat O'ZI yuklagan chekni (va faqat o'z sinfidagi o'quvchida),
 * rahbar va ta'sischi — istalganini.
 *
 * ⚠️ O'CHIRISH YUMSHOQ (`Story` doktrinasi): qator `deletedAt` oladi va
 * ro'yxatdan darhol chiqadi, FAYL esa 30 kundan keyin tozalanadi
 * (`purgeDeletedReceipts`) — shikoyatni tekshirish uchun oyna kerak.
 *
 * ⚠️ BELGI AVTOMAT QAYTARILMAYDI (biznes qarori, 2026-12-09), hatto
 * o'quvchining OXIRGI cheki o'chirilsa ham. Sabab: odatiy hol —
 * "rasm xato/qiyshiq tushgan, to'g'risini yuklayman"; belgi avtomat
 * qaytarilsa tyutor har marta «To'ladi» ni qaytadan bosishi kerak
 * bo'lardi, holbuki to'lov haqiqatan bo'lgan. Buning o'rniga javobda
 * `receiptsLeft` va `shouldReviewState` qaytadi: cheki qolmagan «To'ladi»
 * ilovada OCHIQ ko'rinadi va bir bosishda qaytariladi (`state: "unpaid"`).
 * Jim qolmaslik — bu modulning umumiy qoidasi.
 */
async function deleteReceipt({ actor, branchId, receiptId, body = {} }) {
  const receipt = await platformPrisma.tuitionReceipt.findUnique({
    where: { id: String(receiptId) },
  });
  if (!receipt || receipt.deletedAt) throw new NotFoundError("Chek topilmadi");
  // ⚠️ Boshqa filialning cheki — 404 (403 "bor" deb aytardi).
  if (!actor.isOwner && receipt.branchId !== String(branchId)) {
    throw new NotFoundError("Chek topilmadi");
  }
  if (!actor.isManager && receipt.uploadedBy !== actor.id) {
    throw new ForbiddenError("Bu chekni siz yuklamagansiz");
  }
  // O'quvchiga tegish huquqi — bittalik yo'l bilan AYNI (tyutor — o'z sinfi).
  const student = await resolveStudent(actor, receipt.studentId);
  const reason = cleanNote(body.reason, "Sabab");

  const receiptsLeft = await platformPrisma.$transaction(async (tx) => {
    // ⚠️ CAS: ikki marta bosish ikkinchi jurnal qatorini yozmaydi.
    const { count } = await tx.tuitionReceipt.updateMany({
      where: { id: receipt.id, deletedAt: null },
      data: { deletedAt: new Date(), deletedBy: actor.id },
    });
    if (count !== 1) throw new ConflictError("Chek allaqachon o'chirilgan");
    await tuitionEvent.recordInTx(tx, {
      branchId: receipt.branchId,
      classId: receipt.classId,
      studentId: receipt.studentId,
      actorId: actor.id,
      action: tuitionEvent.ACTIONS.RECEIPT_DELETE,
      summary: "Chek o'chirildi",
      reason,
      meta: {
        receiptId: receipt.id,
        mediaId: receipt.mediaId,
        uploadedBy: receipt.uploadedBy,
        uploadedAt: receipt.createdAt.toISOString(),
      },
    });
    return tx.tuitionReceipt.count({
      where: { studentId: receipt.studentId, branchId: receipt.branchId, deletedAt: null },
    });
  });

  const status = await platformPrisma.tuitionStatus.findUnique({
    where: { studentId: student.studentId },
  });
  if (status) await notify(status, branchId, { receiptDeletedId: receipt.id });

  return {
    deleted: true,
    receiptsLeft,
    // Cheki qolmagan «To'ladi» — ilova buni ochiq ko'rsatadi.
    shouldReviewState: receiptsLeft === 0 && status?.state === "paid",
    status: presentStatus(status),
  };
}

/**
 * O'CHIRILGANIGA 30 KUN BO'LGAN CHEK FAYLLARI (cron, `socialSweep`).
 *
 * ⚠️ Shart `deletedAt` bo'yicha: o'chirilmagan chek HECH QACHON
 * tozalanmaydi (`story.purgeDeleted` bilan AYNI doktrina).
 */
async function purgeDeletedReceipts({ olderThanDays = 30, batch = 200 } = {}) {
  const cutoff = new Date(Date.now() - olderThanDays * DAY_MS);
  const rows = await platformPrisma.tuitionReceipt.findMany({
    where: { deletedAt: { not: null, lt: cutoff } },
    take: batch,
  });

  let purged = 0;
  for (const row of rows) {
    try {
      const media = await platformPrisma.mediaUpload.findUnique({ where: { id: row.mediaId } });
      // Tartib: avval chek qatori (media'ga `media_id` bilan ishora qiladi).
      await platformPrisma.tuitionReceipt.delete({ where: { id: row.id } });
      if (media) await mediaService.destroy(media);
      purged += 1;
    } catch (error) {
      // Bitta buzuq qator butun tozalashni to'xtatmasligi kerak.
      logger.warn(`[tuition] chekni tozalashda xato (${row.id}): ${error.message}`);
    }
  }
  return { scanned: rows.length, purged };
}

/* ═══════════════════════════ QO'NG'IROQ TARIXI ═══════════════════════════ */

/**
 * O'quvchining qo'ng'iroq tarixi va TUZATISHLAR jurnali — ilovadagi
 * «Tahrirlash» oynasi shu ro'yxatdan `callId` oladi.
 *
 * ⚠️ TYUTOR O'Z SINFIDAGI O'QUVCHINING BARCHA YOZUVINI KO'RADI (oldingi
 * tyutorning yozuvi ham), cheklardan farqli: kim nima va'da qilganini
 * bilmagan odamning qayta qo'ng'irog'i ma'nosiz bo'lardi. Telefon raqami
 * bu javobda YO'Q — u faqat o'quvchi ro'yxatida (access log bilan).
 */
async function listCalls({ actor, branchId, studentId }) {
  const student = await resolveStudent(actor, studentId);
  const [rows, events] = await Promise.all([
    platformPrisma.tuitionCall.findMany({
      where: {
        studentId: student.studentId,
        deletedAt: null,
        ...(actor.isOwner ? {} : { branchId: String(branchId) }),
      },
      orderBy: { createdAt: "desc" },
      take: CALLS_LIMIT,
    }),
    tuitionEvent.listForStudent({ studentId: student.studentId }),
  ]);
  const cards = await socialAccess.loadUserCards([
    ...rows.map((r) => r.tutorId),
    ...events.map((e) => e.actorId),
  ]);
  return {
    items: rows.map((row) => ({
      ...presentCall(row),
      tutor: cards.get(row.tutorId) || { id: row.tutorId },
      canEdit: actor.isManager || row.tutorId === actor.id,
    })),
    events: events.map((e) => ({ ...e, actor: cards.get(e.actorId) || { id: e.actorId } })),
  };
}

/**
 * QO'NG'IROQ YOZUVINI TAHRIRLASH — `PATCH /tuition/calls/:callId`.
 *
 * Faqat yuborilgan maydon o'zgaradi (`outcome`, `plannedDate`, `note`);
 * bo'sh qiymat — "o'chirish". Tekshiruvlar yangi yozuv bilan AYNI
 * (`recordCall`): natija ro'yxatdan, sana bugun yoki keyin.
 *
 * ⚠️ HOLAT TENGLIK BO'YICHA ERGASHADI: kartadagi qiymat AYNAN shu
 * yozuvdan kelgan bo'lsa (sana, izoh, natija bir xil) — u ham
 * yangilanadi; boshqa yozuvdan kelgan bo'lsa TEGILMAYDI. Aks holda eski
 * qo'ng'iroqdagi xatoni tuzatish bugungi va'dani bosib ketardi.
 * ⚠️ Shu sababli `plannedDate: null` — va'dani BEKOR QILISH yo'li ham
 * (`DELETE …/promise` bilan AYNI natija).
 */
async function editCall({ actor, branchId, callId, body = {} }) {
  const call = await loadEditableCall({ actor, branchId, callId });
  const student = await resolveStudent(actor, call.studentId);

  const data = {};
  if (sent(body, "outcome")) {
    const outcome = body.outcome == null || body.outcome === "" ? null : String(body.outcome);
    if (outcome && !OUTCOMES.includes(outcome)) {
      throw new BadRequestError("Natija noto'g'ri — reached yoki not_reached");
    }
    data.outcome = outcome;
  }
  if (sent(body, "plannedDate")) {
    const day = body.plannedDate ? parseDayKey(body.plannedDate, "To'lov sanasi") : null;
    if (day && day < tashkentDayKey(new Date())) {
      throw new BadRequestError("To'lov sanasi bugun yoki keyingi kun bo'lishi kerak");
    }
    data.plannedDate = day ? dayToDate(day) : null;
  }
  if (sent(body, "note")) data.note = cleanNote(body.note);
  if (Object.keys(data).length === 0) {
    throw new BadRequestError("Natija, sana yoki izohdan kamida bittasi kerak");
  }

  const current = await platformPrisma.tuitionStatus.findUnique({
    where: { studentId: call.studentId },
  });
  const patch = statusFollowUp(current, call, data);

  const { saved, status } = await platformPrisma.$transaction(async (tx) => {
    const updated = await tx.tuitionCall.update({
      where: { id: call.id },
      data: { ...data, editedAt: new Date(), editedBy: actor.id },
    });
    let row = current;
    if (current && Object.keys(patch).length) {
      const { count } = await tx.tuitionStatus.updateMany({
        where: { studentId: call.studentId, version: current.version },
        data: { ...patch, updatedBy: actor.id, version: { increment: 1 } },
      });
      if (count !== 1) throw new ConflictError("Holat oraliqda o'zgardi — ro'yxatni yangilang");
      row = await tx.tuitionStatus.findUnique({ where: { studentId: call.studentId } });
    }
    await tuitionEvent.recordInTx(tx, {
      branchId: call.branchId,
      classId: call.classId,
      studentId: call.studentId,
      actorId: actor.id,
      action: tuitionEvent.ACTIONS.CALL_UPDATE,
      summary: "Qo'ng'iroq yozuvi tahrirlandi",
      reason: cleanNote(body.reason, "Sabab"),
      meta: {
        callId: call.id,
        before: { outcome: call.outcome, plannedDate: dateToDay(call.plannedDate), note: call.note },
        after: {
          outcome: updated.outcome,
          plannedDate: dateToDay(updated.plannedDate),
          note: updated.note,
        },
        statusFollowed: Object.keys(patch),
      },
    });
    return { saved: updated, status: row };
  });

  if (status && Object.keys(patch).length) await notify(status, branchId);
  // ⚠️ `student` QAYTARILMAYDI: unda ota-ona telefoni bor va u faqat
  // o'quvchi ro'yxatida, access log bilan beriladi.
  return { call: presentCall(saved), status: presentStatus(status), changed: true };
}

/**
 * QO'NG'IROQ YOZUVINI O'CHIRISH — `DELETE /tuition/calls/:callId`.
 *
 * ⚠️ YUMSHOQ: qator `deletedAt` oladi. Hisobot (`dailyReport`) va tarix
 * uni o'tkazib yuboradi, ya'ni o'chirilgan qo'ng'iroq kunlik sanoqdan ham
 * chiqadi — xato yozuv hisobotda qolmasligi kerak.
 * ⚠️ HOLATDAN faqat SHU yozuvdan kelgan qiymat ketadi (tenglik bo'yicha),
 * oldingi yozuvdan QAYTA HISOBLANMAYDI.
 */
async function deleteCall({ actor, branchId, callId, body = {} }) {
  const call = await loadEditableCall({ actor, branchId, callId });
  const student = await resolveStudent(actor, call.studentId);

  const current = await platformPrisma.tuitionStatus.findUnique({
    where: { studentId: call.studentId },
  });
  const patch = statusFollowUp(current, call, { outcome: null, plannedDate: null, note: null });

  const status = await platformPrisma.$transaction(async (tx) => {
    const { count } = await tx.tuitionCall.updateMany({
      where: { id: call.id, deletedAt: null },
      data: { deletedAt: new Date(), deletedBy: actor.id },
    });
    if (count !== 1) throw new ConflictError("Yozuv allaqachon o'chirilgan");
    let row = current;
    if (current && Object.keys(patch).length) {
      const { count: done } = await tx.tuitionStatus.updateMany({
        where: { studentId: call.studentId, version: current.version },
        data: { ...patch, updatedBy: actor.id, version: { increment: 1 } },
      });
      if (done !== 1) throw new ConflictError("Holat oraliqda o'zgardi — ro'yxatni yangilang");
      row = await tx.tuitionStatus.findUnique({ where: { studentId: call.studentId } });
    }
    await tuitionEvent.recordInTx(tx, {
      branchId: call.branchId,
      classId: call.classId,
      studentId: call.studentId,
      actorId: actor.id,
      action: tuitionEvent.ACTIONS.CALL_DELETE,
      summary: "Qo'ng'iroq yozuvi o'chirildi",
      reason: cleanNote(body.reason, "Sabab"),
      meta: {
        callId: call.id,
        outcome: call.outcome,
        plannedDate: dateToDay(call.plannedDate),
        note: call.note,
        createdAt: call.createdAt.toISOString(),
        statusFollowed: Object.keys(patch),
      },
    });
    return row;
  });

  if (status && Object.keys(patch).length) await notify(status, branchId);
  return { deleted: true, status: presentStatus(status) };
}

/** Tahrirlanadigan/o'chiriladigan yozuvni topadi va huquqni tekshiradi. */
async function loadEditableCall({ actor, branchId, callId }) {
  const call = await platformPrisma.tuitionCall.findUnique({ where: { id: String(callId) } });
  if (!call || call.deletedAt) throw new NotFoundError("Qo'ng'iroq yozuvi topilmadi");
  if (!actor.isOwner && call.branchId !== String(branchId)) {
    throw new NotFoundError("Qo'ng'iroq yozuvi topilmadi");
  }
  // Tyutor — faqat O'ZI kiritgan yozuvni; rahbar va ta'sischi — istalganini.
  if (!actor.isManager && call.tutorId !== actor.id) {
    throw new ForbiddenError("Bu yozuvni siz kiritmagansiz");
  }
  return call;
}

/**
 * HOLAT SHU YOZUVGA ERGASHADIMI — tenglik bo'yicha (yuqoridagi doktrina).
 *
 * @returns {object} `tuitionStatus` uchun patch (bo'sh — tegilmaydi)
 */
function statusFollowUp(status, call, next) {
  if (!status) return {};
  const patch = {};

  if (sent(next, "plannedDate")) {
    const nextDay = next.plannedDate ? dateToDay(next.plannedDate) : null;
    // Manba AYNAN shu yozuv bo'lsa — yoki holatda sana umuman bo'lmasa
    // (hech narsa bosib ketilmaydi) — ergashadi.
    const sameSource =
      (!!call.plannedDate && dateToDay(status.plannedDate) === dateToDay(call.plannedDate)) ||
      (!status.plannedDate && !!nextDay);
    if (sameSource && nextDay !== dateToDay(status.plannedDate)) {
      patch.plannedDate = next.plannedDate || null;
      // Va'da olinsa holat ham ochiladi; «To'ladi»/«Chiqib ketdi» — qaror,
      // u faqat `setState` bilan o'zgaradi.
      if (!nextDay && status.state === "promised") patch.state = "unpaid";
      if (nextDay && status.state === "unpaid") patch.state = "promised";
    }
  }

  if (sent(next, "note")) {
    const nextNote = next.note || null;
    if (call.note && status.lastNote === call.note && nextNote !== status.lastNote) {
      patch.lastNote = nextNote;
    }
  }

  if (sent(next, "outcome")) {
    const nextOutcome = next.outcome || null;
    if (call.outcome && status.lastOutcome === call.outcome && nextOutcome !== status.lastOutcome) {
      patch.lastOutcome = nextOutcome;
      // Natija olinsa "oxirgi qo'ng'iroq vaqti" ham ma'nosini yo'qotadi.
      if (!nextOutcome) patch.lastCallAt = null;
    }
  }

  return patch;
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

  // ⚠️ «To'ladi» va «Chiqib ketdi» AYNAN `paidAt` / `leftAt` dan o'qiladi:
  // belgi qaytarilganda ular tozalanadi, ya'ni bugun belgilanib keyin
  // qaytarilgan o'quvchi bu ro'yxatlardan O'Z-O'ZIDAN chiqadi.
  // ⚠️ O'chirilgan qo'ng'iroq yozuvi esa sanoqqa KIRMAYDI.
  const [calls, plannedCalls, paid, left] = await Promise.all([
    platformPrisma.tuitionCall.findMany({
      where: { ...scope, deletedAt: null, createdAt: { gte: start, lt: end } },
      select: { tutorId: true, outcome: true },
    }),
    platformPrisma.tuitionCall.findMany({
      where: { ...scope, deletedAt: null, plannedDate: dayToDate(day) },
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
  const unique = [];
  const seen = new Set();
  for (const c of plannedCalls) {
    if (seen.has(c.studentId)) continue;
    seen.add(c.studentId);
    unique.push(c);
  }

  // ⚠️ BEKOR QILINGAN VA'DA RO'YXATDA QOLMAYDI: qo'ng'iroq yozuvi o'z
  // joyida turadi (append-only tarix), lekin holatda sana tozalangan va
  // o'quvchi to'lamagan bo'lsa — u bugun to'laydiganlardan emas.
  // Qatori yo'q o'quvchi (nazariy hol) ro'yxatda QOLADI: "yo'q" degan
  // ma'lumotni "bekor qilindi" deb o'qish taxmin bo'lardi.
  const promiseRows = unique.length
    ? await platformPrisma.tuitionStatus.findMany({
        where: { studentId: { in: unique.map((c) => c.studentId) } },
        select: { studentId: true, state: true, plannedDate: true },
      })
    : [];
  const withdrawn = new Set(
    promiseRows.filter((r) => !r.plannedDate && r.state === "unpaid").map((r) => r.studentId),
  );
  const planned = unique.filter((c) => !withdrawn.has(c.studentId));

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
      lastNote: status.lastNote || null,
      lastCallAt: status.lastCallAt ? status.lastCallAt.toISOString() : null,
      receiptMediaId: extra.receiptMediaId || null,
      receiptDeletedId: extra.receiptDeletedId || null,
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
  statusFollowUp,
  listClasses,
  listStudents,
  home,
  recordCall,
  listCalls,
  editCall,
  deleteCall,
  setState,
  clearPromise,
  setNote,
  listReceipts,
  deleteReceipt,
  purgeDeletedReceipts,
  dailyReport,
};
