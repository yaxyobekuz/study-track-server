const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * OMMAVIY O'CHIRISH — `chat.service.deleteMessages` haqiqiy kodi, baza
 * xotirada.
 *
 * Tekshirilayotgan qoidalar: o'z xabari muddat ichida o'chadi, muddatdan
 * keyin — `DELETE_WINDOW_EXPIRED`; boshqa odamning xabari — `FORBIDDEN`;
 * moderator va guruh admini hammasini o'chiradi; boshqa suhbatning id'si
 * va yo'q id — `NOT_FOUND`; takrorlangan id bir marta; allaqachon
 * o'chirilgani XATO emas (idempotent); 101 ta id — rad; bitta ham
 * o'chmasa 404 yoki 403; hodisa BITTA ketadi; oxirgi xabar o'chsa suhbat
 * kartasidagi matn yangilanadi.
 */

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

const id = (c) => c.repeat(24);
const CONV = id("1");
const OTHER_CONV = id("2");
const ME = id("a");
const PEER = id("b");
const MOD = id("c");
const MINUTE = 60 * 1000;

let db;
let emitted;

const reset = () => {
  db = {
    conversation: { id: CONV, type: "group", lastPreview: "oxirgi", lastSeq: 5 },
    members: [
      { conversationId: CONV, userId: ME, role: "member", leftAt: null },
      { conversationId: CONV, userId: PEER, role: "member", leftAt: null },
    ],
    messages: [],
  };
  emitted = [];
};

/** Xabar qo'yadi (`ago` — necha daqiqa oldin yozilgan). */
const seed = (over = {}) => {
  const row = {
    id: `m${String(db.messages.length + 1).padStart(23, "0")}`,
    conversationId: CONV,
    senderId: ME,
    seq: db.messages.length + 1,
    type: "text",
    text: `xabar ${db.messages.length + 1}`,
    createdAt: new Date(Date.now() - (over.agoMin || 0) * MINUTE),
    deletedAt: null,
    deletedBy: null,
    ...over,
  };
  delete row.agoMin;
  db.messages.push(row);
  return row;
};

const matchMessage = (row, where = {}) =>
  (!where.id || (where.id.in ? where.id.in.includes(row.id) : row.id === where.id)) &&
  (!where.conversationId || row.conversationId === where.conversationId) &&
  (where.deletedAt === undefined || (where.deletedAt === null ? !row.deletedAt : true));

const platform = {
  $transaction: async (arg) => (typeof arg === "function" ? arg(platform) : Promise.all(arg)),
  conversation: {
    findUnique: async ({ where }) => (where.id === CONV ? { ...db.conversation } : null),
    update: async ({ data }) => Object.assign(db.conversation, data),
  },
  conversationMember: {
    findUnique: async ({ where }) => {
      const key = where.conversationId_userId;
      return db.members.find((m) => m.conversationId === key.conversationId && m.userId === key.userId) || null;
    },
    findMany: async ({ where }) => db.members.filter((m) => m.conversationId === where.conversationId && !m.leftAt),
  },
  message: {
    findUnique: async ({ where }) => db.messages.find((m) => m.id === where.id) || null,
    findMany: async ({ where = {}, orderBy, take } = {}) => {
      let rows = db.messages.filter((m) => matchMessage(m, where));
      if (orderBy?.seq === "desc") rows = [...rows].sort((a, b) => b.seq - a.seq);
      return (take ? rows.slice(0, take) : rows).map((r) => ({ ...r }));
    },
    update: async ({ where, data }) => Object.assign(db.messages.find((m) => m.id === where.id), data),
    updateMany: async ({ where, data }) => {
      const rows = db.messages.filter((m) => matchMessage(m, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
  },
  mediaUpload: { findMany: async () => [] },
};

fakeModule("../../src/config/platformPrisma", platform);
fakeModule("../../src/config/prisma", { user: { findMany: async () => [] } });
fakeModule("../../src/realtime/emitter", {
  emitToUsers: (users, event, payload) => emitted.push({ event, payload }),
});
fakeModule("../../src/services/push.service", { sendToUsers: () => {} });
fakeModule("../../src/services/mediaUpload.service", { present: async () => null });
fakeModule("../../src/utils/logger", { info: () => {}, warn: () => {}, error: () => {} });
fakeModule("../../src/services/socialAccess.service", {
  isChatModerator: (user) => user.id === MOD,
  loadUserCards: async () => new Map(),
  assertStaff: () => {},
  assertNotParentChannel: () => {},
  assertEnabled: () => {},
});

const chat = require("../../src/services/chat.service");

const actorOf = (userId) => ({ id: userId, role: "teacher", permissions: [] });
const run = (userId, ids, isStaff = true) =>
  chat.deleteMessages({ actor: actorOf(userId), conversationId: CONV, ids, isStaff });

test.beforeEach(reset);

test("o'z xabarlari muddat ichida — hammasi o'chadi, hodisa BITTA", async () => {
  const a = seed();
  const b = seed();
  const result = await run(ME, [a.id, b.id]);

  assert.deepEqual(result.deleted.sort(), [a.id, b.id].sort());
  assert.deepEqual(result.failed, []);
  assert.equal(result.conversationId, CONV);
  assert.ok(db.messages[0].deletedAt && db.messages[1].deletedAt);
  assert.equal(db.messages[0].deletedBy, ME);

  const batch = emitted.filter((e) => e.event === "chat:messages_deleted");
  assert.equal(batch.length, 1, "xabar soniga qarab N ta hodisa yo'q");
  assert.deepEqual(batch[0].payload.ids.sort(), [a.id, b.id].sort());
  assert.equal(batch[0].payload.deletedBy, ME);
  assert.equal(emitted.filter((e) => e.event === "message:updated").length, 0);
});

test("xodim 48 soatdan keyin o'chira olmaydi — DELETE_WINDOW_EXPIRED", async () => {
  const fresh = seed();
  const old = seed({ agoMin: 49 * 60 });
  const result = await run(ME, [fresh.id, old.id]);

  assert.deepEqual(result.deleted, [fresh.id], "qisman bajariladi");
  assert.deepEqual(result.failed, [{ id: old.id, code: "DELETE_WINDOW_EXPIRED" }]);
});

test("o'quvchi oynasi 10 daqiqa", async () => {
  db.members.push({ conversationId: CONV, userId: id("d"), role: "member", leftAt: null });
  const student = id("d");
  const fresh = seed({ senderId: student, agoMin: 5 });
  const old = seed({ senderId: student, agoMin: 11 });

  const result = await chat.deleteMessages({
    actor: actorOf(student),
    conversationId: CONV,
    ids: [fresh.id, old.id],
    isStaff: false,
  });
  assert.deepEqual(result.deleted, [fresh.id]);
  assert.equal(result.failed[0].code, "DELETE_WINDOW_EXPIRED");
});

test("boshqa odamning xabari — FORBIDDEN", async () => {
  const mine = seed();
  const peer = seed({ senderId: PEER });
  const result = await run(ME, [mine.id, peer.id]);
  assert.deepEqual(result.deleted, [mine.id]);
  assert.deepEqual(result.failed, [{ id: peer.id, code: "FORBIDDEN" }]);
});

test("moderator muddatdan keyin ham, begona xabarni ham o'chiradi", async () => {
  const peerOld = seed({ senderId: PEER, agoMin: 60 * 24 * 10 });
  const result = await run(MOD, [peerOld.id]);
  assert.deepEqual(result.deleted, [peerOld.id]);
  assert.deepEqual(result.failed, []);
});

test("guruh admini ham hammasini o'chiradi", async () => {
  db.members.find((m) => m.userId === ME).role = "admin";
  const peerOld = seed({ senderId: PEER, agoMin: 60 * 24 * 10 });
  const result = await run(ME, [peerOld.id]);
  assert.deepEqual(result.deleted, [peerOld.id]);
});

test("boshqa suhbatning id'si va yo'q id — NOT_FOUND", async () => {
  const mine = seed();
  const alien = seed({ conversationId: OTHER_CONV, seq: 1 });
  const ghost = id("9");
  const result = await run(ME, [mine.id, alien.id, ghost]);

  assert.deepEqual(result.deleted, [mine.id]);
  assert.deepEqual(result.failed.map((f) => f.code), ["NOT_FOUND", "NOT_FOUND"]);
  assert.equal(db.messages.find((m) => m.id === alien.id).deletedAt, null, "begona suhbatga tegilmaydi");
});

test("takrorlangan id bir marta hisoblanadi", async () => {
  const a = seed();
  const result = await run(ME, [a.id, a.id, a.id]);
  assert.deepEqual(result.deleted, [a.id]);
  assert.deepEqual(result.failed, []);
});

test("allaqachon o'chirilgani XATO emas (idempotent)", async () => {
  const a = seed({ deletedAt: new Date(), deletedBy: ME });
  const b = seed();
  const result = await run(ME, [a.id, b.id]);
  assert.deepEqual(result.deleted.sort(), [a.id, b.id].sort());
  assert.deepEqual(result.failed, []);

  // So'rov qayta yuborildi — yana xato yo'q.
  const again = await run(ME, [a.id, b.id]);
  assert.deepEqual(again.failed, []);
  assert.equal(again.deleted.length, 2);
});

test("101 ta id — rad etiladi", async () => {
  const ids = Array.from({ length: 101 }, (_, i) => `m${String(i).padStart(23, "0")}`);
  await assert.rejects(() => run(ME, ids), /ko'pi bilan 100/);
});

test("bo'sh ro'yxat — 400", async () => {
  await assert.rejects(() => run(ME, []), /bo'sh/);
});

test("bitta ham o'chmasa: hammasi topilmasa 404, aks holda 403", async () => {
  const ghost = id("9");
  await assert.rejects(
    () => run(ME, [ghost]),
    (error) => {
      assert.equal(error.statusCode, 404);
      assert.deepEqual(error.details.failed, [{ id: ghost, code: "NOT_FOUND" }]);
      return true;
    },
  );

  const peer = seed({ senderId: PEER });
  await assert.rejects(
    () => run(ME, [peer.id, ghost]),
    (error) => {
      assert.equal(error.statusCode, 403);
      assert.equal(error.details.failed.length, 2);
      return true;
    },
  );
});

test("a'zo bo'lmagan odam — 403, moderator esa o'chiradi", async () => {
  const mine = seed();
  await assert.rejects(() => run(id("e"), [mine.id]), /a'zosi emassiz/);
  const result = await run(MOD, [mine.id]);
  assert.deepEqual(result.deleted, [mine.id]);
});

test("oxirgi xabar o'chsa suhbat kartasidagi matn yangilanadi", async () => {
  seed({ text: "birinchi" });
  const last = seed({ text: "oxirgi" });
  db.conversation.lastPreview = "oxirgi";
  const before = db.conversation.lastMessageAt;

  await run(ME, [last.id]);
  assert.equal(db.conversation.lastPreview, "birinchi");
  assert.equal(db.conversation.lastMessageAt, before, "ro'yxat tartibi o'zgarmaydi");
});

test("hamma xabar o'chsa karta matni bo'sh qoladi", async () => {
  const a = seed();
  const b = seed();
  await run(ME, [a.id, b.id]);
  assert.equal(db.conversation.lastPreview, null);
});

test("bittalik o'chirish AYNI huquq funksiyasidan o'tadi", async () => {
  const old = seed({ agoMin: 49 * 60 });
  await assert.rejects(
    () => chat.deleteMessage({ actor: actorOf(ME), messageId: old.id, isStaff: true }),
    /muddati tugagan \(48 soat\)/,
  );
  const verdict = chat.canDeleteMessage(old, { actor: actorOf(ME), member: null, isStaff: true });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.code, "DELETE_WINDOW_EXPIRED");
});

/* ───────────── `validateIdArray` (route darajasidagi qavat) ───────────── */

const { validateIdArray } = require("../../src/middleware/validate.middleware");

const runMiddleware = (body, options) => {
  const req = { body };
  let passed = false;
  validateIdArray("ids", options)(req, {}, () => {
    passed = true;
  });
  return { req, passed };
};

test("middleware takrorlarni olib tashlaydi va `req.body` ga qayta yozadi", () => {
  const { req, passed } = runMiddleware({ ids: [id("a"), id("a"), id("b")] });
  assert.equal(passed, true);
  assert.deepEqual(req.body.ids, [id("a"), id("b")]);
});

test("middleware: 24-hex bo'lmagan id, bo'sh ro'yxat va chegara — 400", () => {
  assert.throws(() => runMiddleware({ ids: ["qisqa"] }), /Noto'g'ri ids formati/);
  assert.throws(() => runMiddleware({ ids: [] }), /bo'sh bo'lmagan/);
  assert.throws(() => runMiddleware({}), /bo'sh bo'lmagan/);
  assert.throws(() => runMiddleware({ ids: [id("a"), id("b")] }, { max: 1 }), /ko'pi bilan 1 ta/);
});
