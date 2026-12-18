/**
 * DIAGNOSTIKA — O'QUVCHINING KUNLIK REJASI ("Bugungi reja").
 *
 * Reja kuniga bitta va o'quvchi uni BIRINCHI ochganda tuziladi (tungi
 * cron yo'q: hech qachon kirmaydigan o'quvchiga reja yozish ortiqcha). Bandlar:
 *   1. "Xatolar ustida ishlash" — takrorlash navbatida muddati yetgan
 *      savollar (`diagnosticReview.service.js`);
 *   2–3. Zaif mavzular — diagnostikalardagi eng past natijali ikki mavzu.
 *
 * Har band MAVJUD mashq urinishi sifatida ochiladi (`startAttempt`): savol
 * muhri, baholash, natija sahifasi va AI izohi — hammasi o'sha yo'ldan.
 * Urinish topshirilganda band o'zi "bajarildi" bo'ladi
 * (`onAttemptFinished`, `_finalizeAttempt` dan).
 *
 * ⚠️ REJA KUN DAVOMIDA O'ZGARMAYDI. Ertalab ochilgan reja tushda
 * qayta hisoblansa, o'quvchi bajarib bo'lgan band yo'qolib, o'rniga
 * boshqasi chiqardi — "bugun nima qilaman" degan savolga javob har
 * safar boshqa bo'lardi.
 *
 * ⚠️ AI YO'Q: bandlar va "nega bu?" izohi raqamlardan (natija foizi,
 * takrorlash soni) — reja har kuni har o'quvchi uchun tuziladi va model
 * chaqiruvi bu yerda faqat pul va kechikish qo'shardi.
 */

const prisma = require("../config/prisma");
const logger = require("../utils/logger");
const { BadRequestError, NotFoundError, ForbiddenError } = require("../utils/errors");
const {
  tashkentDayStart,
  tashkentToday,
  shiftDayKey,
} = require("../helpers/diagnostic.helpers");
const studentService = require("./diagnosticStudent.service");
const reviewService = require("./diagnosticReview.service");

const REVIEW_MAX = 10;
const TOPIC_QUESTIONS = 8;
const TOPIC_MIN_QUESTIONS = 3;
const WEAK_TOPICS = 2;
const STREAK_WINDOW_DAYS = 60;

/** `YYYY-MM-DD` → `@db.Date` qiymati (UTC yarim tuni). */
const asDbDate = (day) => new Date(`${day}T00:00:00.000Z`);
const dayOf = (date) => date.toISOString().slice(0, 10);

/**
 * Bandlar ro'yxatini tuzadi (bazaga yozmaydi).
 *
 * ⚠️ BANKDA SAVOLI YO'Q MAVZU BERILMAYDI: "zaif mavzu" bandi ochilganda
 * "savol topilmadi" xatosi chiqsa, reja bajarib bo'lmaydigan bo'lib
 * qolardi va kun hech qachon yakunlanmasdi.
 */
async function _composeItems(studentId, today) {
  const items = [];

  const until = tashkentDayStart(shiftDayKey(today, 1));
  const dueIds = await reviewService.dueQuestionIds(studentId, until, REVIEW_MAX);
  if (dueIds.length) {
    items.push({
      kind: "review",
      title: "Xatolar ustida ishlash",
      reason: `Avval xato qilingan ${dueIds.length} ta savolni takrorlash vaqti keldi`,
      questionCount: dueIds.length,
    });
  }

  const weak = await studentService.weakTopics(studentId);
  for (const topic of weak) {
    if (items.filter((i) => i.kind === "weak_topic").length >= WEAK_TOPICS) break;
    const available = await prisma.diagnosticQuestion.count({
      where: { topicId: topic.topicId, status: "approved", type: { not: "essay" } },
    });
    if (available < TOPIC_MIN_QUESTIONS) continue;

    items.push({
      kind: "weak_topic",
      subjectId: topic.subjectId,
      topicId: topic.topicId,
      title: `${topic.subject}: ${topic.topic}`,
      reason: `Diagnostikalarda shu mavzuda natija ${Math.round(topic.score)}% (${topic.correct}/${topic.answered})`,
      questionCount: Math.min(TOPIC_QUESTIONS, available),
    });
  }

  return items.map((item, position) => ({ ...item, position }));
}

/** Ketma-ket bajarilgan kunlar (bugun bajarilgan bo'lsa u ham). */
async function _streak(studentId, today) {
  const done = await prisma.diagnosticDailyPlan.findMany({
    where: {
      studentId,
      status: "done",
      date: { gte: asDbDate(shiftDayKey(today, -STREAK_WINDOW_DAYS)) },
    },
    select: { date: true },
  });
  const days = new Set(done.map((p) => dayOf(p.date)));

  // Bugun hali bajarilmagan bo'lsa, seriya kechadan sanaladi — ertalab
  // "seriya 0" deb ko'rsatish o'quvchini tushkunlikka solardi.
  let day = days.has(today) ? today : shiftDayKey(today, -1);
  let streak = 0;
  while (days.has(day)) {
    streak += 1;
    day = shiftDayKey(day, -1);
  }
  return streak;
}

function _shape(plan, streak) {
  const items = (plan?.items || [])
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      reason: item.reason,
      questionCount: item.questionCount,
      status: item.status,
      attemptId: item.attemptId,
    }));
  return {
    date: plan ? dayOf(plan.date) : tashkentToday(),
    status: plan?.status || "empty",
    streak,
    progress: {
      done: items.filter((i) => i.status === "done").length,
      total: items.length,
    },
    items,
  };
}

/**
 * Bugungi reja — bo'lmasa tuziladi.
 *
 * Bandsiz kun (hali diagnostika yo'q, hamma mavzu yaxshi, navbat bo'sh)
 * BAZAGA YOZILMAYDI: o'quvchi kun davomida diagnostika topshirsa, reja
 * o'sha zahoti paydo bo'lishi kerak.
 */
async function getToday(studentId) {
  const today = tashkentToday();
  const date = asDbDate(today);

  let plan = await prisma.diagnosticDailyPlan.findUnique({
    where: { studentId_date: { studentId, date } },
    include: { items: true },
  });

  if (!plan) {
    const items = await _composeItems(studentId, today);
    if (items.length) {
      try {
        plan = await prisma.diagnosticDailyPlan.create({
          data: { studentId, date, items: { create: items } },
          include: { items: true },
        });
      } catch (error) {
        // Ikki oyna bir vaqtda ochdi — g'olibning rejasi qaytadi.
        if (error?.code !== "P2002") throw error;
        plan = await prisma.diagnosticDailyPlan.findUnique({
          where: { studentId_date: { studentId, date } },
          include: { items: true },
        });
      }
    }
  }

  return _shape(plan, await _streak(studentId, today));
}

/**
 * Bandni boshlaydi — mashq urinishini ochadi (yoki ochiqini qaytaradi).
 *
 * ⚠️ FAQAT BUGUNGI REJA: kechagi bandni bugun bajarish seriyani sun'iy
 * uzaytirardi va takrorlash navbatining muddatlarini buzardi.
 */
async function startItem(studentId, itemId) {
  const item = await prisma.diagnosticDailyPlanItem.findUnique({
    where: { id: itemId },
    include: { plan: true },
  });
  if (!item) throw new NotFoundError("Reja bandi topilmadi");
  if (item.plan.studentId !== studentId) {
    throw new ForbiddenError("Bu reja sizga tegishli emas");
  }
  if (dayOf(item.plan.date) !== tashkentToday()) {
    throw new BadRequestError("Bu reja eskirgan — bugungi rejani oching");
  }
  if (item.status === "done") throw new BadRequestError("Bu band allaqachon bajarilgan");

  const attemptService = require("./diagnosticAttempt.service");

  if (item.attemptId) {
    const open = await prisma.diagnosticAttempt.findUnique({
      where: { id: item.attemptId },
      select: { status: true },
    });
    if (open?.status === "in_progress") {
      return attemptService.getActiveAttempt(studentId, item.attemptId);
    }
  }

  let attempt;
  if (item.kind === "review") {
    const until = tashkentDayStart(shiftDayKey(tashkentToday(), 1));
    const questionIds = await reviewService.dueQuestionIds(studentId, until, REVIEW_MAX);
    if (!questionIds.length) {
      // Navbat boshqa urinishda allaqachon yopilgan — band bajarilgan.
      await _completeItem(item.id);
      throw new BadRequestError("Takrorlash uchun savol qolmadi — band bajarilgan deb belgilandi");
    }
    attempt = await attemptService.startAttempt(
      studentId,
      { mode: "practice", questionCount: questionIds.length },
      { questionIds },
    );
  } else {
    attempt = await attemptService.startAttempt(studentId, {
      mode: "practice",
      subjectId: item.subjectId,
      topicId: item.topicId,
      questionCount: item.questionCount,
    });
  }

  await prisma.diagnosticDailyPlanItem.update({
    where: { id: item.id },
    data: { attemptId: attempt.id },
  });
  return attempt;
}

async function _completeItem(itemId) {
  const updated = await prisma.diagnosticDailyPlanItem.updateMany({
    where: { id: itemId, status: "pending" },
    data: { status: "done" },
  });
  if (!updated.count) return;

  const item = await prisma.diagnosticDailyPlanItem.findUnique({
    where: { id: itemId },
    select: { planId: true },
  });
  const pending = await prisma.diagnosticDailyPlanItem.count({
    where: { planId: item.planId, status: "pending" },
  });
  if (pending === 0) {
    await prisma.diagnosticDailyPlan.update({
      where: { id: item.planId },
      data: { status: "done" },
    });
  }
}

/** Urinish yakunlandi — u reja bandiga tegishli bo'lsa, band bajarildi. */
async function onAttemptFinished(attemptId) {
  const item = await prisma.diagnosticDailyPlanItem.findUnique({
    where: { attemptId },
    select: { id: true },
  });
  if (!item) return;
  await _completeItem(item.id);
  logger.debug(`Kunlik reja bandi bajarildi: ${item.id}`);
}

module.exports = {
  getToday,
  startItem,
  onAttemptFinished,
  // sinov uchun
  _composeItems,
  _streak,
};
