/**
 * DIAGNOSTIKA — TAKRORLASH NAVBATI VA KUNLIK REJA.
 *
 * Qo'riqlanadigan narsalar:
 *   · oraliqlar: xato → ertaga, to'g'ri → 3, 7, 16, 35 kun, keyin chiqadi;
 *   · javobi yopiq test navbatga TUSHMAYDI (kalit oshkor bo'lmasin);
 *   · reja: takrorlash + zaif mavzular, savolsiz mavzu berilmaydi,
 *     bandsiz kun bazaga yozilmaydi, kun davomida o'zgarmaydi;
 *   · band urinish topshirilganda bajariladi, hammasi bajarilsa — reja;
 *   · seriya ketma-ket bajarilgan kunlardan.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

// ── Xotiradagi soxta baza (faqat shu servislar ishlatadigan qism) ──
let seq = 0;
const id = () => String(++seq).padStart(24, "0");
const db = { reviews: [], plans: [], items: [], questions: [], tests: [], attempts: [] };

const matchWhere = (row, where = {}) =>
  Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(value);
      if ("lte" in cond) return value <= cond.lte;
      if ("gte" in cond) return value >= cond.gte;
      if ("not" in cond) return value !== cond.not;
    }
    if (cond instanceof Date) return value?.getTime() === cond.getTime();
    return value === cond;
  });

const withItems = (plan) => plan && { ...plan, items: db.items.filter((i) => i.planId === plan.id) };

const prisma = {
  diagnosticTest: {
    findUnique: async ({ where }) => db.tests.find((t) => t.id === where.id) || null,
  },
  diagnosticReviewItem: {
    findMany: async ({ where, take }) =>
      db.reviews
        .filter((r) => matchWhere(r, where))
        .sort((a, b) => a.dueAt - b.dueAt)
        .slice(0, take ?? Infinity),
    deleteMany: async ({ where }) => {
      db.reviews = db.reviews.filter((r) => !matchWhere(r, where));
    },
    upsert: async ({ where, create, update }) => {
      const key = where.studentId_questionId;
      const row = db.reviews.find(
        (r) => r.studentId === key.studentId && r.questionId === key.questionId,
      );
      if (row) Object.assign(row, update);
      else db.reviews.push({ id: id(), ...create });
    },
  },
  diagnosticQuestion: {
    findMany: async ({ where }) => db.questions.filter((q) => matchWhere(q, where)),
    count: async ({ where }) => db.questions.filter((q) => matchWhere(q, where)).length,
  },
  diagnosticDailyPlan: {
    findUnique: async ({ where }) => {
      const key = where.studentId_date;
      const plan = key
        ? db.plans.find((p) => p.studentId === key.studentId && p.date.getTime() === key.date.getTime())
        : db.plans.find((p) => p.id === where.id);
      return withItems(plan) || null;
    },
    findMany: async ({ where }) => db.plans.filter((p) => matchWhere(p, where)),
    create: async ({ data }) => {
      const plan = { id: id(), studentId: data.studentId, date: data.date, status: "active" };
      db.plans.push(plan);
      for (const item of data.items.create) {
        db.items.push({ id: id(), planId: plan.id, status: "pending", attemptId: null, subjectId: null, topicId: null, ...item });
      }
      return withItems(plan);
    },
    update: async ({ where, data }) => Object.assign(db.plans.find((p) => p.id === where.id), data),
  },
  diagnosticDailyPlanItem: {
    findUnique: async ({ where }) => {
      const item = where.id
        ? db.items.find((i) => i.id === where.id)
        : db.items.find((i) => i.attemptId === where.attemptId);
      return item ? { ...item, plan: db.plans.find((p) => p.id === item.planId) } : null;
    },
    update: async ({ where, data }) => Object.assign(db.items.find((i) => i.id === where.id), data),
    updateMany: async ({ where, data }) => {
      const rows = db.items.filter((i) => matchWhere(i, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    count: async ({ where }) => db.items.filter((i) => matchWhere(i, where)).length,
  },
  diagnosticAttempt: {
    findUnique: async ({ where }) => db.attempts.find((a) => a.id === where.id) || null,
  },
};

fakeModule("../src/config/prisma", prisma);
fakeModule("../src/config/platformPrisma", {});
let weak = [];
fakeModule("../src/services/diagnosticStudent.service", { weakTopics: async () => weak });
const started = [];
fakeModule("../src/services/diagnosticAttempt.service", {
  startAttempt: async (studentId, input, internal) => {
    const attempt = { id: id(), status: "in_progress" };
    db.attempts.push(attempt);
    started.push({ input, internal });
    return attempt;
  },
  getActiveAttempt: async (studentId, attemptId) => ({ id: attemptId, resumed: true }),
});

const review = require("../src/services/diagnosticReview.service");
const plan = require("../src/services/diagnosticDailyPlan.service");
const { tashkentToday, shiftDayKey } = require("../src/helpers/diagnostic.helpers");

const STUDENT = "s".repeat(24);
const reset = () => {
  Object.keys(db).forEach((k) => (db[k] = []));
  weak = [];
  started.length = 0;
};
const row = (questionId, isCorrect, extra = {}) => ({
  questionId,
  type: "single",
  subjectId: "sub",
  topicId: "top",
  answer: { isCorrect, isSkipped: false },
  ...extra,
});

test("oraliqlar: xato ertaga, to'g'ri javoblarda uzayadi, oxirida chiqadi", () => {
  const now = new Date("2026-12-19T00:00:00Z");
  const wrong = review.nextReviewState(null, false, now);
  assert.equal(wrong.data.intervalDays, 1);
  assert.equal(wrong.data.lapses, 1);

  let state = { reps: 0, lapses: 1 };
  const intervals = [];
  for (let i = 0; i < 4; i += 1) {
    const next = review.nextReviewState(state, true, now);
    intervals.push(next.data.intervalDays);
    state = next.data;
  }
  assert.deepEqual(intervals, [3, 7, 16, 35]);
  assert.equal(review.nextReviewState(state, true, now).action, "delete");
  assert.equal(review.nextReviewState(null, true, now).action, "skip");
});

test("navbat: xato yoziladi, tashlab ketilgan va javobi yopiq test yozilmaydi", async () => {
  reset();
  await review.recordAttempt({ studentId: STUDENT, testId: null }, [
    row("q1", false),
    row("q2", true),
    row("q3", false, { answer: { isCorrect: false, isSkipped: true } }),
  ]);
  assert.deepEqual(db.reviews.map((r) => r.questionId), ["q1"]);

  db.tests.push({ id: "t1", showAnswers: false });
  await review.recordAttempt({ studentId: STUDENT, testId: "t1" }, [row("q9", false)]);
  assert.equal(db.reviews.some((r) => r.questionId === "q9"), false);
});

test("reja: takrorlash + zaif mavzu, savolsiz mavzu tashlanadi, kun ichida o'zgarmaydi", async () => {
  reset();
  db.questions.push(
    { id: "q1", status: "approved", type: "single", topicId: "tA" },
    ...["a", "b", "c", "d"].map((x) => ({ id: `qa${x}`, status: "approved", type: "single", topicId: "tA" })),
    { id: "qb1", status: "approved", type: "single", topicId: "tB" },
  );
  db.reviews.push({ studentId: STUDENT, questionId: "q1", dueAt: new Date(Date.now() - 1000) });
  weak = [
    { topicId: "tB", topic: "Kasrlar", subjectId: "m", subject: "Matematika", score: 20, correct: 1, answered: 5 },
    { topicId: "tA", topic: "Darajalar", subjectId: "m", subject: "Matematika", score: 40, correct: 2, answered: 5 },
  ];

  const today = await plan.getToday(STUDENT);
  assert.deepEqual(today.items.map((i) => i.kind), ["review", "weak_topic"]);
  assert.equal(today.items[0].questionCount, 1);
  // "Kasrlar" mavzusida bankda 1 ta savol — berilmaydi.
  assert.equal(today.items[1].title, "Matematika: Darajalar");
  assert.equal(today.items[1].questionCount, 5);

  weak = [];
  const again = await plan.getToday(STUDENT);
  assert.equal(again.items.length, 2, "reja kun davomida o'zgarmasligi kerak");
});

test("bandsiz kun bazaga yozilmaydi", async () => {
  reset();
  const today = await plan.getToday(STUDENT);
  assert.equal(today.status, "empty");
  assert.equal(db.plans.length, 0);
});

test("band: urinish ochiladi, qayta bosilsa o'sha qaytadi, topshirilsa bajariladi", async () => {
  reset();
  db.questions.push(...[1, 2, 3].map((n) => ({ id: `t${n}`, status: "approved", type: "single", topicId: "tA" })));
  weak = [{ topicId: "tA", topic: "T", subjectId: "m", subject: "M", score: 10, correct: 1, answered: 3 }];
  const today = await plan.getToday(STUDENT);
  const itemId = today.items[0].id;

  const attempt = await plan.startItem(STUDENT, itemId);
  assert.equal(started[0].input.topicId, "tA");
  assert.equal(started[0].input.mode, "practice");

  const resumed = await plan.startItem(STUDENT, itemId);
  assert.equal(resumed.resumed, true);
  assert.equal(started.length, 1);

  await assert.rejects(plan.startItem("x".repeat(24), itemId), /tegishli emas/);

  await plan.onAttemptFinished(attempt.id);
  const after = await plan.getToday(STUDENT);
  assert.equal(after.items[0].status, "done");
  assert.equal(after.status, "done");
  assert.equal(after.streak, 1);
  await assert.rejects(plan.startItem(STUDENT, itemId), /bajarilgan/);
});

test("takrorlash bandi faqat navbatdagi savollar bilan ochiladi", async () => {
  reset();
  db.questions.push({ id: "q1", status: "approved", type: "single", topicId: null });
  db.reviews.push({ studentId: STUDENT, questionId: "q1", dueAt: new Date(Date.now() - 1000) });
  const today = await plan.getToday(STUDENT);
  await plan.startItem(STUDENT, today.items[0].id);
  assert.deepEqual(started[0].internal.questionIds, ["q1"]);
});

test("seriya ketma-ket bajarilgan kunlardan; bugun bajarilmagan bo'lsa kechadan", async () => {
  reset();
  const today = tashkentToday();
  for (const back of [1, 2, 4]) {
    db.plans.push({ id: id(), studentId: STUDENT, date: new Date(`${shiftDayKey(today, -back)}T00:00:00.000Z`), status: "done" });
  }
  assert.equal(await plan._streak(STUDENT, today), 2);
});
