const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * KIM QAYSI ISTORIYANI KO'RADI — `story.service` haqiqiy kodi, baza xotirada.
 *
 * O'quvchi va ota-ona: faqat `everyone` va muallif O'Z filialida
 * ishlaydigan istoriyalar; "faqat xodimlarga" yoki boshqa filial ustozining
 * istoriyasi — 404 (403 emas: "bor" degan ma'lumot ham sizmasin).
 */

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

const BRANCH = "b".repeat(24);
const OTHER_BRANCH = "c".repeat(24);
const TEACHER = "1".repeat(24); // shu filialda
const FAR_TEACHER = "2".repeat(24); // boshqa filialda
const STUDENT = "3".repeat(24);

const stories = [
  { id: "a".repeat(24), authorId: TEACHER, audience: "everyone" },
  { id: "d".repeat(24), authorId: TEACHER, audience: "staff" },
  { id: "e".repeat(24), authorId: FAR_TEACHER, audience: "everyone" },
].map((s) => ({
  ...s,
  type: "media",
  media: null,
  mediaId: null,
  caption: null,
  text: null,
  background: null,
  deletedAt: null,
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 3600e3),
  viewsCount: 0,
  likesCount: 0,
  commentsCount: 0,
  views: [],
  likes: [],
}));

const directory = [
  { id: TEACHER, branchId: BRANCH, role: "teacher" },
  { id: FAR_TEACHER, branchId: OTHER_BRANCH, role: "teacher" },
];

fakeModule("../../src/config/platformPrisma", {
  story: {
    findMany: async ({ where }) =>
      stories.filter((s) => !where.audience || s.audience === where.audience),
    findUnique: async ({ where }) => stories.find((s) => s.id === where.id) || null,
  },
  userDirectory: {
    findMany: async ({ where }) => directory.filter((d) => where.id.in.includes(d.id)),
  },
  userBranchAccess: { findMany: async () => [] },
  conversationMember: { findMany: async () => [] },
});
fakeModule("../../src/services/mediaUpload.service", { present: async () => null });
fakeModule("../../src/services/push.service", { sendToUsers: () => {} });
fakeModule("../../src/realtime/emitter", { emitToUsers: () => {}, emitToUser: () => {} });
fakeModule("../../src/services/socialAccess.service", {
  loadUserCards: async (ids) =>
    new Map(ids.map((id) => [id, { id, fullName: id, isArchived: false, isActive: true }])),
  loadUserCard: async (id) => ({ id }),
  isStoryModerator: () => false,
});

const storyService = require("../../src/services/story.service");

const studentViewer = { id: STUDENT, kind: "student", branchId: BRANCH, isModerator: false };
const parentViewer = { ...studentViewer, kind: "parent" };
const staffViewer = { id: "9".repeat(24), kind: "staff", branchId: OTHER_BRANCH, isModerator: false };

test("o'quvchi lentasida faqat o'z filiali ustozining `everyone` istoriyasi", async () => {
  const feed = await storyService.getFeed({ viewer: studentViewer });
  const ids = feed.flatMap((g) => g.stories.map((s) => s.id));
  assert.deepEqual(ids, ["a".repeat(24)]);
  // Sonlar o'quvchiga umuman kelmaydi
  assert.equal("likesCount" in feed[0].stories[0], false);
  assert.equal("commentsCount" in feed[0].stories[0], false);
});

test("xodim hamma istoriyani ko'radi (auditoriya va filialdan qat'i nazar)", async () => {
  const feed = await storyService.getFeed({ viewer: staffViewer });
  assert.equal(feed.flatMap((g) => g.stories).length, 3);
});

test("o'quvchi va ota-ona `staff` yoki boshqa filial istoriyasini id bilan ham ocholmaydi (404)", async () => {
  for (const viewer of [studentViewer, parentViewer]) {
    for (const id of ["d".repeat(24), "e".repeat(24)]) {
      await assert.rejects(
        () => storyService.getStory({ viewer, id }),
        (error) => error.statusCode === 404,
      );
    }
  }
});

test("o'quvchi va ota-ona izoh o'qiy ham, yoza ham olmaydi (403)", async () => {
  for (const viewer of [studentViewer, parentViewer]) {
    await assert.rejects(
      () => storyService.listComments({ viewer, id: "a".repeat(24) }),
      (error) => error.statusCode === 403,
    );
    await assert.rejects(
      () => storyService.addComment({ viewer, id: "a".repeat(24), text: "salom" }),
      (error) => error.statusCode === 403,
    );
  }
});
