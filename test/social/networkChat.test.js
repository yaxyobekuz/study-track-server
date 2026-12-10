const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * «BARCHA XODIMLAR» VA «RAHBARLAR» — sinxron (`networkChat.service`).
 *
 * Yangi xodim qo'shiladi, arxivlangan chiqadi, rol olingan rahbar chiqadi,
 * sinf rahbari kirmaydi, sinxron ikki marta ishlasa hech narsa o'zgarmaydi;
 * filial o'qilmasa «Rahbarlar» dan hech kim chiqarilmaydi; eski nomli guruh
 * esa sinxronda QAYTA NOMLANADI.
 */

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

let db;
let branchUsers;
let branchFails;

const reset = () => {
  db = {
    directory: [
      { id: "own", role: "owner", isActive: true, isArchived: false },
      { id: "dir", role: "direktor", isActive: true, isArchived: false },
      { id: "t1", role: "teacher", isActive: true, isArchived: false },
      { id: "cl", role: "sinf_rahbari", isActive: true, isArchived: false },
    ],
    roles: [
      { value: "direktor", isLeader: true },
      { value: "sinf_rahbari", isLeader: false },
    ],
    conversations: [],
    members: [],
  };
  branchUsers = [
    { id: "dir", role: "direktor", extraRoles: [], permissions: [] },
    { id: "t1", role: "teacher", extraRoles: [], permissions: ["chat.moderate"] },
    { id: "cl", role: "sinf_rahbari", extraRoles: [], permissions: [] },
  ];
  branchFails = false;
};

const matchMember = (m, where) =>
  (!where.conversationId || m.conversationId === where.conversationId) &&
  (where.source === undefined || m.source === where.source);

const platform = {
  $transaction: async (arg) => (typeof arg === "function" ? arg(platform) : Promise.all(arg)),
  $executeRaw: async () => 0,
  userDirectory: {
    findMany: async ({ where }) =>
      db.directory.filter((d) => d.role !== "student" && d.isActive && !d.isArchived && (!where.role?.not || d.role !== where.role.not)),
  },
  role: { findMany: async () => db.roles.filter((r) => r.isLeader) },
  conversation: {
    findFirst: async ({ where }) => db.conversations.find((c) => c.type === where.type) || null,
    create: async ({ data }) => {
      const row = { id: `conv-${data.type}`, ...data };
      db.conversations.push(row);
      return row;
    },
    update: async ({ where, data }) => {
      const row = db.conversations.find((c) => c.id === where.id);
      Object.assign(row, data);
      return row;
    },
  },
  conversationMember: {
    findMany: async ({ where }) =>
      db.members.filter(
        (m) => matchMember(m, where) && (where.leftAt === undefined || !m.leftAt),
      ),
    createMany: async ({ data }) => {
      for (const row of data) db.members.push({ ...row, leftAt: null });
      return { count: data.length };
    },
    update: async ({ where, data }) => {
      const key = where.conversationId_userId;
      const row = db.members.find((m) => m.conversationId === key.conversationId && m.userId === key.userId);
      Object.assign(row, data);
      return row;
    },
    updateMany: async ({ where, data }) => {
      const rows = db.members.filter(
        (m) => m.conversationId === where.conversationId && where.userId.in.includes(m.userId) && !m.leftAt,
      );
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
  },
};

fakeModule("../../src/config/platformPrisma", platform);
fakeModule("../../src/config/prisma", {
  user: {
    findMany: async ({ where }) => {
      if (where.permissions) {
        return branchUsers.filter((u) => u.permissions.some((p) => where.permissions.hasSome.includes(p)));
      }
      const values = where.OR[0].role.in;
      return branchUsers.filter((u) => values.includes(u.role) || u.extraRoles.some((r) => values.includes(r)));
    },
  },
});
fakeModule("../../src/helpers/branchIterator", {
  mapBranches: async (fn) => {
    if (branchFails) return [{ branch: { name: "A" }, error: new Error("down") }];
    return [{ branch: { name: "A" }, value: await fn({ name: "A" }) }];
  },
});
fakeModule("../../src/realtime/emitter", { emitToUsers: () => {} });

const networkChat = require("../../src/services/networkChat.service");

const activeIds = (type) =>
  db.members
    .filter((m) => m.conversationId === `conv-${type}` && !m.leftAt)
    .map((m) => `${m.userId}:${m.role}`)
    .sort();

test.beforeEach(reset);

test("birinchi sinxron: hamma xodim + rahbarlar; sinf rahbari «Rahbarlar» ga kirmaydi", async () => {
  await networkChat.syncAll();
  assert.deepEqual(activeIds("staff"), ["cl:member", "dir:member", "own:admin", "t1:admin"]);
  assert.deepEqual(activeIds("leaders"), ["dir:member", "own:admin"]);
});

test("ikki marta ishlasa hech narsa o'zgarmaydi", async () => {
  await networkChat.syncAll();
  const second = await networkChat.syncAll();
  assert.equal(second.staff.added + second.staff.removed + second.staff.roleChanged, 0);
  assert.equal(second.leaders.added + second.leaders.removed + second.leaders.roleChanged, 0);
});

test("arxivlangan chiqadi, rol olingan rahbar chiqadi, qaytarilsa o'sha qator tiklanadi", async () => {
  await networkChat.syncAll();
  db.directory.find((d) => d.id === "t1").isArchived = true;
  branchUsers.find((u) => u.id === "dir").role = "teacher";
  await networkChat.syncAll();
  assert.ok(!activeIds("staff").some((x) => x.startsWith("t1:")));
  assert.deepEqual(activeIds("leaders"), ["own:admin"]);

  branchUsers.find((u) => u.id === "dir").extraRoles = ["direktor"];
  await networkChat.syncAll();
  assert.deepEqual(activeIds("leaders"), ["dir:member", "own:admin"]);
  assert.equal(db.members.filter((m) => m.userId === "dir" && m.conversationId === "conv-leaders").length, 1);
});

test("guruh nomi `GROUPS` dan keladi va eski nomli guruh qayta nomlanadi", async () => {
  await networkChat.syncAll();
  const staff = db.conversations.find((c) => c.type === "staff");
  assert.equal(staff.title, "MBSI School xodimlari");

  // Nom bazada eski bo'lsa (guruh ilgari ochilgan) — sinxron to'g'rilaydi.
  staff.title = "Barcha xodimlar";
  await networkChat.syncAll();
  assert.equal(db.conversations.find((c) => c.type === "staff").title, "MBSI School xodimlari");
  assert.equal(db.conversations.filter((c) => c.type === "staff").length, 1, "ikkinchi guruh ochilmaydi");
});

test("filial o'qilmasa «Rahbarlar» dan hech kim chiqarilmaydi", async () => {
  await networkChat.syncAll();
  branchFails = true;
  const result = await networkChat.syncAll();
  assert.equal(result.complete, false);
  assert.deepEqual(activeIds("leaders"), ["dir:member", "own:admin"]);
});
