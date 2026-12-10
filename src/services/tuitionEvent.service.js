/**
 * TO'LOV KUZATUVI — TUZATISHLAR JURNALI ("kim belgini qaytardi va nega").
 *
 * ⚠️ NIMA UCHUN ALOHIDA JADVAL (`deviceAudit.service.js` doktrinasi):
 * `TuitionStatus` faqat OXIRGI holatni biladi — `updatedBy` / `updatedAt`
 * keyingi o'zgarishda ustidan yoziladi. Belgi qaytarilgandan keyin "bu
 * o'quvchi nega avval «to'ladi» bo'lgan edi, kim qaytardi" degan savolga
 * javob ma'lumotning O'ZIDAN tiklanmas edi.
 *
 * ⚠️ APPEND-ONLY: bu yerga faqat yoziladi. Tuzatishning o'zini tuzatish
 * yangi qator bo'ladi.
 *
 * ⚠️ TRANZAKSIYA ICHIDA YOZILADI (`recordInTx`) va xato TASHLAYDI: holat
 * o'zgarib, jurnal yozilmay qolsa aynan shu savol javobsiz qolardi.
 * `deviceAudit` dagi "audit asosiy amalni yiqitmaydi" yengilligi bu yerda
 * ATAYLAB yo'q — bu modulning hamma yozuvi bitta tranzaksiyada boradi
 * (`tuition.service.js` sarlavhasi).
 *
 * ⚠️ AMAL KALITI MATN, enum EMAS: yangi tuzatish turi migratsiya talab
 * qilmasin.
 */

const platformPrisma = require("../config/platformPrisma");
const { formatDateTimeUz } = require("../helpers/date.helpers");

/** Amal kalitlari — ilovada yorliqqa aylanadi. */
const ACTIONS = Object.freeze({
  STATE_REVERT: "state.revert",
  PROMISE_CLEAR: "promise.clear",
  NOTE_UPDATE: "note.update",
  NOTE_CLEAR: "note.clear",
  RECEIPT_DELETE: "receipt.delete",
  CALL_UPDATE: "call.update",
  CALL_DELETE: "call.delete",
});

/** Holat kalitlarining o'zbekcha yorlig'i (`summary` uchun). */
const STATE_LABELS = Object.freeze({
  unpaid: "To'lamagan",
  promised: "Va'da qildi",
  paid: "To'ladi",
  left: "Chiqib ketdi",
});

const SUMMARY_MAX = 300;

const clip = (value, max = SUMMARY_MAX) => {
  const text = String(value ?? "").replace(/\u0000/g, "").trim();
  return text ? text.slice(0, max) : null;
};

/**
 * Jurnal qatorini TRANZAKSIYA ICHIDA yozadi.
 *
 * @param {object} tx - platforma tranzaksiya client'i
 * @param {object} entry
 * @param {string} entry.action - `ACTIONS` dagi kalit
 * @param {string} entry.actorId
 * @param {string} entry.branchId
 * @param {string} entry.studentId
 * @param {string|null} [entry.classId]
 * @param {string} entry.summary - inson o'qiydigan qisqa izoh
 * @param {string|null} [entry.reason] - aktyor yozgan sabab (ixtiyoriy)
 * @param {object} [entry.meta] - eski qiymat va tafsilotlar
 */
function recordInTx(tx, entry) {
  return tx.tuitionEvent.create({
    data: {
      branchId: String(entry.branchId),
      classId: entry.classId ? String(entry.classId) : null,
      studentId: String(entry.studentId),
      actorId: String(entry.actorId),
      action: String(entry.action),
      summary: clip(entry.summary) || String(entry.action),
      reason: clip(entry.reason),
      meta: entry.meta ?? undefined,
    },
  });
}

/**
 * O'quvchining tuzatishlar tarixi (eng yangisi tepada).
 *
 * @param {{studentId: string, limit?: number}} input
 */
async function listForStudent({ studentId, limit = 50 }) {
  const rows = await platformPrisma.tuitionEvent.findMany({
    where: { studentId: String(studentId) },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(Number(limit) || 50, 1), 200),
  });
  return rows.map(present);
}

function present(row) {
  return {
    id: row.id,
    action: row.action,
    summary: row.summary,
    reason: row.reason || null,
    actorId: row.actorId,
    createdAt: row.createdAt.toISOString(),
    createdAtLabel: formatDateTimeUz(row.createdAt),
  };
}

module.exports = { ACTIONS, STATE_LABELS, recordInTx, listForStudent, present };
