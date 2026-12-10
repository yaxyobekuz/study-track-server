const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * LAYK/IZOH SONI JONLI YETADI, PUSH ESA YUBORILMAYDI (2026-12-10).
 *
 * `story.service` haqiqiy kodi, baza va socket xotirada. Tekshiriladigan
 * ikki qoida:
 *   1. layk va izoh uchun push YUBORILMAYDI (`STORY_PUSH_ENABLED = false`);
 *   2. `story:stats` istoriyani ko'radigan HAMMA XODIMGA ketadi va
 *      `visibleCounts` qoidasini buzmaydi (ko'rishlar soni yo'q).
 */

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

const AUTHOR = "1".repeat(24);
const OTHER_STAFF = "2".repeat(24);
const STUDENT = "3".repeat(24);
const BRANCH = "b".repeat(24);

const base = {
  type: "media",
  media: null,
  mediaId: null,
  caption: null,
  text: null,
  background: null,
  deletedAt: null,
  createdAt: new Date(),
  viewsCount: 7,
  likesCount: 0,
  commentsCount: 0,
};

let stories = [];
let likes = [];
let comments = [];
let emitted = [];
let pushes = [];
let seq = 0;

const nextId = () => String(++seq).padStart(24, "0");
const copy = (row) => (row ? { ...row } : null);
const findStory = (id) => stories.find((s) => s.id === id) || null;

function reset() {
  stories = [
    { ...base, id: "a".repeat(24), authorId: AUTHOR, audience: "everyone", expiresAt: new Date(Date.now() + 3600e3) },
    { ...base, id: "e".repeat(24), authorId: AUTHOR, audience: "everyone", expiresAt: new Date(Date.now() - 3600e3) },
  ];
  likes = [];
  comments = [];
  emitted = [];
  pushes = [];
}

fakeModule("../../src/config/platformPrisma", {
  $transaction: async (fn) => fn(tx),
  story: {
    findUnique: async ({ where }) => copy(findStory(where.id)),
    update: async ({ where, data }) => tx.story.update({ where, data }),
  },
  storyLike: { createMany: async (args) => tx.storyLike.createMany(args) },
  storyComment: {
    findUnique: async ({ where }) => copy(comments.find((c) => c.id === where.id) || null),
  },
  userDirectory: {
    findMany: async ({ where }) => {
      // `staffAudience`: xodimlar (o'quvchi emas)
      if (where.role && where.role.not === "student") {
        return [{ id: AUTHOR }, { id: OTHER_STAFF }];
      }
      return [{ id: AUTHOR, branchId: BRANCH, role: "teacher" }];
    },
  },
  userBranchAccess: { findMany: async () => [{ userId: AUTHOR, branchId: BRANCH }] },
  conversationMember: { findMany: async () => [] },
});

/** Tranzaksiya mijozi — qatorlarni O'ZIDA o'zgartiradi. */
const tx = {
  story: {
    update: async ({ where, data }) => {
      const row = findStory(where.id);
      for (const [key, value] of Object.entries(data)) {
        if (value && typeof value === "object" && "increment" in value) row[key] += value.increment;
        else if (value && typeof value === "object" && "decrement" in value) row[key] -= value.decrement;
        else row[key] = value;
      }
      return copy(row);
    },
  },
  storyLike: {
    createMany: async ({ data }) => {
      const [row] = data;
      const exists = likes.some(
        (l) => l.storyId === row.storyId && l.userId === row.userId && l.userKind === row.userKind,
      );
      if (exists) return { count: 0 };
      likes.push({ ...row, createdAt: new Date() });
      return { count: 1 };
    },
    deleteMany: async ({ where }) => {
      const before = likes.length;
      likes = likes.filter(
        (l) => !(l.storyId === where.storyId && l.userId === where.userId && l.userKind === where.userKind),
      );
      return { count: before - likes.length };
    },
  },
  storyComment: {
    create: async ({ data }) => {
      const row = { id: nextId(), ...data, deletedAt: null, editedAt: null, createdAt: new Date() };
      comments.push(row);
      return copy(row);
    },
    update: async ({ where, data }) => {
      const row = comments.find((c) => c.id === where.id);
      Object.assign(row, data);
      return copy(row);
    },
  },
};

fakeModule("../../src/services/mediaUpload.service", { present: async () => null });
fakeModule("../../src/services/push.service", {
  sendToUsers: (ids, message) => pushes.push({ ids, message }),
});
fakeModule("../../src/realtime/emitter", {
  emitToUsers: (ids, event, payload) => emitted.push({ ids, event, payload }),
  emitToUser: (id, event, payload) => emitted.push({ ids: [id], event, payload }),
});
fakeModule("../../src/services/socialAccess.service", {
  loadUserCards: async (ids) => new Map(ids.map((id) => [id, { id, firstName: "Ali", fullName: "Ali V" }])),
  loadUserCard: async (id) => ({ id, firstName: "Ali", fullName: "Ali V" }),
  isStoryModerator: () => false,
});

const storyService = require("../../src/services/story.service");
const { STORY_PUSH_ENABLED, SOCIAL_PUSH_CHANNEL } = require("../../src/helpers/socialPush.helpers");

const ACTIVE = "a".repeat(24);
const EXPIRED = "e".repeat(24);

const staff = { id: OTHER_STAFF, kind: "staff", branchId: BRANCH, isModerator: false };
const student = { id: STUDENT, kind: "student", branchId: BRANCH, isModerator: false };

const statsOf = () => emitted.filter((e) => e.event === "story:stats");

test.beforeEach(reset);

test("layk: `story:stats` hamma xodimga, ko'rishlar soni YO'Q", async () => {
  const result = await storyService.like({ viewer: staff, id: ACTIVE });
  assert.equal(result.likesCount, 1);

  const stats = statsOf();
  assert.equal(stats.length, 1);
  assert.deepEqual(stats[0].payload, { storyId: ACTIVE, likesCount: 1, commentsCount: 0 });
  assert.ok(!("viewsCount" in stats[0].payload));
  assert.deepEqual(stats[0].ids.sort(), [AUTHOR, OTHER_STAFF].sort());
});

test("layk uchun PUSH yuborilmaydi", async () => {
  await storyService.like({ viewer: staff, id: ACTIVE });
  assert.equal(pushes.length, 0);
  // Muallifga atalgan eski hodisa joyida qoldi ("kim bosdi" bor).
  assert.ok(emitted.some((e) => e.event === "story:liked"));
});

test("takror layk — ikkinchi hodisa yo'q (idempotent)", async () => {
  await storyService.like({ viewer: staff, id: ACTIVE });
  await storyService.like({ viewer: staff, id: ACTIVE });
  assert.equal(statsOf().length, 1);
  assert.equal(findStory(ACTIVE).likesCount, 1);
});

test("laykni olish: son kamayadi va hodisa ketadi", async () => {
  await storyService.like({ viewer: staff, id: ACTIVE });
  emitted = [];
  const result = await storyService.unlike({ viewer: staff, id: ACTIVE });
  assert.equal(result.likesCount, 0);
  assert.deepEqual(statsOf()[0].payload, { storyId: ACTIVE, likesCount: 0, commentsCount: 0 });
});

test("o'quvchi layk bossa ham hodisa FAQAT xodimlarga ketadi", async () => {
  const result = await storyService.like({ viewer: student, id: ACTIVE });
  // O'quvchiga son ko'rsatilmaydi (`visibleCounts`)
  assert.ok(!("likesCount" in result));
  assert.deepEqual(statsOf()[0].ids.sort(), [AUTHOR, OTHER_STAFF].sort());
});

test("izoh: son oshadi, hodisa ketadi, PUSH yo'q", async () => {
  await storyService.addComment({ viewer: staff, id: ACTIVE, text: "Zo'r" });
  assert.equal(pushes.length, 0);
  assert.deepEqual(statsOf()[0].payload, { storyId: ACTIVE, likesCount: 0, commentsCount: 1 });
  assert.ok(emitted.some((e) => e.event === "story:commented"));
});

test("izoh o'chirilsa son kamayadi", async () => {
  const comment = await storyService.addComment({ viewer: staff, id: ACTIVE, text: "Zo'r" });
  emitted = [];
  await storyService.deleteComment({ viewer: staff, id: ACTIVE, commentId: comment.id });
  assert.deepEqual(statsOf()[0].payload, { storyId: ACTIVE, likesCount: 0, commentsCount: 0 });
});

test("lentadan chiqqan istoriyada hodisa FAQAT muallifga", async () => {
  await storyService.like({ viewer: staff, id: EXPIRED });
  assert.deepEqual(statsOf()[0].ids, [AUTHOR]);
});

test("push bayrog'i o'chiq va xabar `social` kanalida yig'iladi", () => {
  assert.equal(STORY_PUSH_ENABLED, false);
  assert.equal(SOCIAL_PUSH_CHANNEL, "social");
});

test("layk paketi passi bazaga ham bormaydi", async () => {
  const job = require("../../src/jobs/socialSweep.job");
  const result = await job.runLikeDigest();
  assert.deepEqual(result, { stories: 0, sent: 0, disabled: true });
  assert.equal(pushes.length, 0);
});
