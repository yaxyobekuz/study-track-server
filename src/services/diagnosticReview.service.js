/**
 * DIAGNOSTIKA — TAKRORLASH NAVBATI (oraliq takrorlash).
 *
 * Xato javob berilgan savol navbatga tushadi va ertaga qaytadi. Keyin har
 * to'g'ri javobda oraliq uzayadi (`STEPS`), xatoda esa boshiga qaytadi.
 * Oxirgi oraliqda ham to'g'ri topilsa — savol o'zlashtirilgan, navbatdan
 * chiqadi.
 *
 * ⚠️ JAVOBI YOPIQ TEST NAVBATGA TUSHMAYDI. O'qituvchi "javoblarni
 * ko'rsatma" degan testning savollari takrorlash mashqiga tushsa, mashq
 * natijasi (u javoblarni ko'rsatadi) o'sha testning kalitini ochib
 * qo'yardi — test bir necha urinishga ruxsat bersa, o'quvchi qayta
 * topshirishdan oldin javoblarni bilib olardi.
 */

const prisma = require("../config/prisma");
const { isAutoGraded } = require("../helpers/diagnostic.helpers");

/** Ketma-ket to'g'ri javoblardagi oraliq (kun). */
const STEPS = [1, 3, 7, 16, 35];

const DAY_MS = 24 * 3600 * 1000;

/**
 * Bitta natija bo'yicha navbatning keyingi holati (sof funksiya).
 *
 * @param {{reps: number, lapses: number}|null} current - mavjud qator
 * @param {boolean} correct
 * @param {Date} now
 * @returns {{action: "upsert"|"delete"|"skip", data?: object}}
 */
function nextReviewState(current, correct, now = new Date()) {
  if (!correct) {
    return {
      action: "upsert",
      data: {
        reps: 0,
        lapses: (current?.lapses ?? 0) + 1,
        intervalDays: STEPS[0],
        dueAt: new Date(now.getTime() + STEPS[0] * DAY_MS),
      },
    };
  }
  // To'g'ri javob — faqat navbatdagi savol uchun ahamiyatli.
  if (!current) return { action: "skip" };

  const reps = current.reps + 1;
  if (reps >= STEPS.length) return { action: "delete" };
  return {
    action: "upsert",
    data: {
      reps,
      lapses: current.lapses,
      intervalDays: STEPS[reps],
      dueAt: new Date(now.getTime() + STEPS[reps] * DAY_MS),
    },
  };
}

/**
 * Yakunlangan urinish natijalarini navbatga yozadi.
 *
 * @param {{id, studentId, testId}} attempt
 * @param {Array} rows - `DiagnosticAttemptQuestion` (answer bilan)
 */
async function recordAttempt(attempt, rows) {
  if (attempt.testId) {
    const test = await prisma.diagnosticTest.findUnique({
      where: { id: attempt.testId },
      select: { showAnswers: true },
    });
    if (!test?.showAnswers) return;
  }

  // Tashlab ketilgan savol "bilmadi" emas, "ulgurmadi" bo'lishi mumkin —
  // uni navbatga qo'yish taxmin bo'lardi.
  const graded = rows.filter(
    (row) => isAutoGraded(row.type) && row.answer && !row.answer.isSkipped,
  );
  if (!graded.length) return;

  const existing = await prisma.diagnosticReviewItem.findMany({
    where: {
      studentId: attempt.studentId,
      questionId: { in: graded.map((row) => row.questionId) },
    },
  });
  const byQuestion = new Map(existing.map((item) => [item.questionId, item]));
  const now = new Date();

  for (const row of graded) {
    const current = byQuestion.get(row.questionId) || null;
    const next = nextReviewState(current, row.answer.isCorrect === true, now);

    if (next.action === "skip") continue;
    if (next.action === "delete") {
      await prisma.diagnosticReviewItem.deleteMany({
        where: { studentId: attempt.studentId, questionId: row.questionId },
      });
      continue;
    }
    await prisma.diagnosticReviewItem.upsert({
      where: {
        studentId_questionId: {
          studentId: attempt.studentId,
          questionId: row.questionId,
        },
      },
      create: {
        studentId: attempt.studentId,
        questionId: row.questionId,
        subjectId: row.subjectId,
        topicId: row.topicId,
        ...next.data,
      },
      update: next.data,
    });
  }
}

/**
 * Muddati yetgan (`dueAt <= until`) va HALI TASDIQLANGAN savollar.
 *
 * ⚠️ Arxivlangan yoki ko'rikka qaytgan savol navbatdan o'chirilmaydi
 * (qaytib tasdiqlanishi mumkin), faqat bu yerda chetlab o'tiladi.
 */
async function dueQuestionIds(studentId, until, limit = 10) {
  const items = await prisma.diagnosticReviewItem.findMany({
    where: { studentId, dueAt: { lte: until } },
    orderBy: { dueAt: "asc" },
    take: 100,
    select: { questionId: true },
  });
  if (!items.length) return [];

  const approved = await prisma.diagnosticQuestion.findMany({
    where: {
      id: { in: items.map((i) => i.questionId) },
      status: "approved",
      type: { not: "essay" },
    },
    select: { id: true },
  });
  const ok = new Set(approved.map((q) => q.id));
  return items
    .map((i) => i.questionId)
    .filter((id) => ok.has(id))
    .slice(0, limit);
}

module.exports = {
  STEPS,
  nextReviewState,
  recordAttempt,
  dueQuestionIds,
};
