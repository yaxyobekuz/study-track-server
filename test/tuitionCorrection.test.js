const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * TO'LOV KUZATUVI — XATO BELGINI TUZATISH (`tuition.service` haqiqiy kodi,
 * baza xotirada).
 *
 * Tekshirilayotgan qoidalar:
 *   - belgi `unpaid` ga qaytariladi, `paidAt` / `leftAt` / sana tozalanadi,
 *     jurnalga qator tushadi, ikkinchi so'rov `changed: false`;
 *   - `left` ni QO'YISH faqat tyutorda, QAYTARISH rahbarda ham;
 *   - oraliqda holat o'zgarsa — 409 (compare-and-swap);
 *   - va'da sanasi o'chirilganda `promised` → `unpaid`, `paid` da esa
 *     faqat sana ketadi;
 *   - izoh bo'sh qiymat bilan O'CHIRILADI, `note` maydonisiz — 400;
 *   - chek yumshoq o'chiriladi, belgi AVTOMAT qaytmaydi
 *     (`shouldReviewState`), begona chek — 403;
 *   - qo'ng'iroq yozuvi tahrirlanganda/o'chirilganda holat TENGLIK
 *     bo'yicha ergashadi va eski va'da TIKLANMAYDI;
 *   - kunlik hisobot qaytarilgan belgini va o'chirilgan yozuvni hisobga oladi.
 */

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

/* ───────────────────── soxta baza (umumiy matcher) ───────────────────── */

const isObj = (v) => v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v);
const num = (v) => (v instanceof Date ? v.getTime() : v);

function matchValue(value, cond) {
  if (cond === undefined) return true;
  if (cond === null) return value === null || value === undefined;
  if (cond instanceof Date) return num(value) === num(cond);
  if (isObj(cond)) {
    return Object.entries(cond).every(([op, arg]) => {
      if (op === "in") return arg.some((x) => String(x) === String(value));
      if (op === "not") return !matchValue(value, arg);
      if (op === "gte") return value != null && num(value) >= num(arg);
      if (op === "gt") return value != null && num(value) > num(arg);
      if (op === "lte") return value != null && num(value) <= num(arg);
      if (op === "lt") return value != null && num(value) < num(arg);
      throw new Error(`mock: "${op}" qo'llanmagan`);
    });
  }
  return String(value) === String(cond);
}

function matchRow(row, where = {}) {
  return Object.entries(where).every(([key, cond]) => {
    if (key === "OR") return cond.some((c) => matchRow(row, c));
    return matchValue(row[key], cond);
  });
}

const applyData = (row, data, touch) => {
  for (const [key, value] of Object.entries(data)) {
    row[key] = isObj(value) && "increment" in value ? (row[key] || 0) + value.increment : value;
  }
  if (touch) row.updatedAt = new Date();
  return row;
};

let seq = 0;
function table(rows, { touch = false, pk = "id" } = {}) {
  const sort = (list, orderBy) => {
    if (!orderBy) return list;
    const [[field, dir]] = Object.entries(orderBy);
    return [...list].sort((a, b) => {
      const d = num(a[field]) > num(b[field]) ? 1 : num(a[field]) < num(b[field]) ? -1 : 0;
      return dir === "desc" ? -d : d;
    });
  };
  const find = (where = {}) => {
    const keys = Object.keys(where);
    // Kompozit kalit: `{ tutorId_clientId: { … } }`
    if (keys.length === 1 && isObj(where[keys[0]]) && !pk.includes(keys[0]) && keys[0].includes("_")) {
      return rows.find((r) => matchRow(r, where[keys[0]]));
    }
    return rows.find((r) => matchRow(r, where));
  };
  // ⚠️ O'qish NUSXA qaytaradi: haqiqiy bazada ham o'qilgan qiymat qatorga
  // bog'lanmaydi — compare-and-swap sinovi aynan shunga tayanadi.
  const copy = (row) => (row ? { ...row } : null);
  return {
    rows,
    findUnique: async ({ where }) => copy(find(where)),
    findFirst: async ({ where, orderBy } = {}) => copy(sort(rows.filter((r) => matchRow(r, where)), orderBy)[0]),
    findMany: async ({ where = {}, orderBy, take } = {}) => {
      const out = sort(rows.filter((r) => matchRow(r, where)), orderBy).map((r) => ({ ...r }));
      return take ? out.slice(0, take) : out;
    },
    count: async ({ where = {} } = {}) => rows.filter((r) => matchRow(r, where)).length,
    create: async ({ data }) => {
      seq += 1;
      const row = { id: `id${String(seq).padStart(22, "0")}`, createdAt: new Date(), ...data };
      if (touch) row.updatedAt = new Date();
      rows.push(row);
      return row;
    },
    update: async ({ where, data }) => applyData(find(where), data, touch),
    updateMany: async ({ where, data }) => {
      const hit = rows.filter((r) => matchRow(r, where));
      hit.forEach((r) => applyData(r, data, touch));
      return { count: hit.length };
    },
    upsert: async ({ where, create, update }) => {
      const row = find(where);
      if (row) return applyData(row, update, touch);
      seq += 1;
      const made = { createdAt: new Date(), ...create };
      if (touch) made.updatedAt = new Date();
      rows.push(made);
      return made;
    },
    delete: async ({ where }) => {
      const row = find(where);
      rows.splice(rows.indexOf(row), 1);
      return row;
    },
  };
}

/* ───────────────────────────── ma'lumot ───────────────────────────── */

const id = (c) => c.repeat(24);
const TUTOR = id("a");
const OTHER_TUTOR = id("b");
const LEADER = id("c");
const S1 = id("1");
const S2 = id("2");
const CLS = id("9");
const BRANCH = id("f");
const DAY_MS = 24 * 3600 * 1000;
const dayKeyOf = (d) => new Date(d.getTime() + 5 * 3600 * 1000).toISOString().slice(0, 10);
const TODAY = dayKeyOf(new Date());
const TOMORROW = dayKeyOf(new Date(Date.now() + DAY_MS));
const dateOf = (key) => new Date(`${key}T00:00:00.000Z`);

let db;
let emitted;
/** Holat o'qilgandan KEYIN ishga tushadigan ilgak (poyga sinovi uchun). */
let statusHook;

const reset = () => {
  db = { statuses: [], calls: [], receipts: [], events: [] };
  emitted = [];
  destroyed.length = 0;
  statusHook = null;
};

const platform = {
  $transaction: async (arg) => (typeof arg === "function" ? arg(platform) : Promise.all(arg)),
  get tuitionStatus() {
    const api = table(db.statuses, { touch: true, pk: "studentId" });
    if (!statusHook) return api;
    return { ...api, findUnique: async (args) => statusHook(await api.findUnique(args)) };
  },
  get tuitionCall() {
    return table(db.calls);
  },
  get tuitionReceipt() {
    return table(db.receipts);
  },
  get tuitionEvent() {
    return table(db.events);
  },
  mediaUpload: {
    findUnique: async ({ where }) => ({ id: String(where.id), key: `k/${where.id}` }),
    findMany: async () => [],
  },
  conversation: { findMany: async () => [] },
  role: { findMany: async () => [] },
  userDirectory: { findMany: async () => [] },
};

fakeModule("../src/config/platformPrisma", platform);
fakeModule("../src/config/prisma", {
  userClass: {
    findMany: async ({ where }) => [
      { classId: CLS, user: { id: String(where.userId), parentPhone: "+998901112233", isArchived: false } },
    ],
  },
  class: { findUnique: async () => ({ id: CLS, name: "IT 1" }), findMany: async () => [] },
  user: { findMany: async () => [] },
  monthlyInvoice: { findMany: async () => [] },
  tutorGroup: { findMany: async () => [{ tutorId: TUTOR }] },
});
const destroyed = [];
fakeModule("../src/services/mediaUpload.service", {
  attachUploadInTx: async () => ({ id: "media", purpose: "tuition_receipt" }),
  present: async (row) => (row ? { id: row.id } : null),
  destroy: async (row) => destroyed.push(row.id),
});
fakeModule("../src/services/socialAccess.service", {
  assertStaff: () => {},
  loadUserCards: async () => new Map(),
});
fakeModule("../src/services/tutorGroup.service", { getMyGroupClassIds: async () => [CLS] });
fakeModule("../src/realtime/emitter", {
  emitToUsers: (users, event, payload) => emitted.push({ event, payload }),
});
fakeModule("../src/utils/logger", { info: () => {}, warn: () => {}, error: () => {} });

const tuition = require("../src/services/tuition.service");

const tutor = { id: TUTOR, isOwner: false, isLeader: false, isTutor: true, tutorClassIds: [CLS], isManager: false };
const leader = { id: LEADER, isOwner: false, isLeader: true, isTutor: false, tutorClassIds: [], isManager: true };
const stranger = { id: OTHER_TUTOR, isOwner: false, isLeader: false, isTutor: false, tutorClassIds: [], isManager: false };

/** Holat qatorini to'g'ridan-to'g'ri qo'yadi (belgi allaqachon bor holat). */
const seedStatus = (over = {}) => {
  const row = {
    studentId: S1,
    branchId: BRANCH,
    classId: CLS,
    state: "unpaid",
    plannedDate: null,
    paidAt: null,
    leftAt: null,
    lastOutcome: null,
    lastNote: null,
    lastCallAt: null,
    updatedBy: TUTOR,
    version: 1,
    updatedAt: new Date(),
    ...over,
  };
  db.statuses.push(row);
  return row;
};

const seedCall = (over = {}) => {
  const row = {
    id: `call${String(db.calls.length + 1).padStart(20, "0")}`,
    branchId: BRANCH,
    classId: CLS,
    studentId: S1,
    tutorId: TUTOR,
    clientId: `c${db.calls.length + 1}`,
    outcome: null,
    plannedDate: null,
    note: null,
    parentPhone: null,
    createdAt: new Date(),
    editedAt: null,
    editedBy: null,
    deletedAt: null,
    deletedBy: null,
    ...over,
  };
  db.calls.push(row);
  return row;
};

const revert = (actor = tutor, body = {}) =>
  tuition.setState({ actor, branchId: BRANCH, studentId: S1, body: { state: "unpaid", ...body } });

test.beforeEach(reset);

/* ═════════════════════════ BELGINI QAYTARISH ═════════════════════════ */

test("«To'ladi» qaytariladi: paidAt va sana tozalanadi, jurnalga tushadi", async () => {
  seedStatus({ state: "paid", paidAt: new Date(), plannedDate: dateOf(TODAY) });
  const result = await revert(tutor, { reason: "Adashib bosdim" });

  assert.equal(result.changed, true);
  assert.equal(result.status.state, "unpaid");
  assert.equal(result.status.paidAt, null);
  assert.equal(result.status.plannedDate, null);
  assert.equal(result.status.version, 2);
  assert.equal(db.events.length, 1);
  assert.equal(db.events[0].action, "state.revert");
  assert.equal(db.events[0].reason, "Adashib bosdim");
  assert.match(db.events[0].summary, /To'ladi/);
  assert.equal(emitted.at(-1).event, "tuition:status");
  assert.equal(emitted.at(-1).payload.state, "unpaid");
});

test("ikkinchi marta qaytarish — changed: false, yangi jurnal qatori yo'q", async () => {
  seedStatus({ state: "paid", paidAt: new Date() });
  await revert();
  const again = await revert();
  assert.equal(again.changed, false);
  assert.equal(db.events.length, 1);
});

test("holat qatori yo'q bo'lsa qaytarish hech narsa yozmaydi", async () => {
  const result = await revert();
  assert.equal(result.changed, false);
  assert.equal(db.statuses.length, 0);
  assert.equal(db.events.length, 0);
});

test("«Chiqib ketdi» ni rahbar QAYTARADI, lekin QO'YA olmaydi", async () => {
  seedStatus({ state: "left", leftAt: new Date() });
  const result = await revert(leader);
  assert.equal(result.status.state, "unpaid");
  assert.equal(result.status.leftAt, null);

  await assert.rejects(
    () => tuition.setState({ actor: leader, branchId: BRANCH, studentId: S1, body: { state: "left" } }),
    /faqat tyutor/,
  );
});

test("tyutorligi ham, rahbarligi ham yo'q xodim qaytara olmaydi", async () => {
  seedStatus({ state: "paid", paidAt: new Date() });
  await assert.rejects(() => revert(stranger), /guruhingizda emas|tyutor/);
  assert.equal(db.events.length, 0);
});

test("oraliqda holat o'zgarsa — 409, hech narsa yozilmaydi", async () => {
  const row = seedStatus({ state: "paid", paidAt: new Date() });
  // Holat o'qilgandan keyin boshqa odam belgini o'zgartirdi (version oshdi).
  statusHook = (found) => {
    statusHook = null;
    row.version += 1;
    return found;
  };

  await assert.rejects(() => revert(), /oraliqda o'zgardi/);
  assert.equal(db.events.length, 0);
  assert.equal(row.state, "paid", "belgi o'z joyida qoladi");
});

/* ═════════════════════════ VA'DA SANASI ═════════════════════════ */

test("va'da sanasi o'chirilsa promised → unpaid", async () => {
  seedStatus({ state: "promised", plannedDate: dateOf(TOMORROW) });
  const result = await tuition.clearPromise({ actor: tutor, branchId: BRANCH, studentId: S1, body: {} });
  assert.equal(result.changed, true);
  assert.equal(result.status.state, "unpaid");
  assert.equal(result.status.plannedDate, null);
  assert.equal(db.events[0].action, "promise.clear");
});

test("«To'ladi» da sana ketadi, belgi O'Z JOYIDA qoladi", async () => {
  seedStatus({ state: "paid", paidAt: new Date(), plannedDate: dateOf(TOMORROW) });
  const result = await tuition.clearPromise({ actor: leader, branchId: BRANCH, studentId: S1, body: {} });
  assert.equal(result.status.state, "paid");
  assert.equal(result.status.plannedDate, null);
  assert.ok(result.status.paidAt);
});

test("sana yo'q bo'lsa — changed: false", async () => {
  seedStatus();
  const result = await tuition.clearPromise({ actor: tutor, branchId: BRANCH, studentId: S1, body: {} });
  assert.equal(result.changed, false);
  assert.equal(db.events.length, 0);
});

/* ═════════════════════════ IZOH ═════════════════════════ */

test("izoh bo'sh qiymat bilan o'chiriladi", async () => {
  seedStatus({ lastNote: "Dushanba kuni to'laymiz" });
  const result = await tuition.setNote({ actor: tutor, branchId: BRANCH, studentId: S1, body: { note: "   " } });
  assert.equal(result.changed, true);
  assert.equal(result.status.lastNote, null);
  assert.equal(db.events[0].action, "note.clear");
  assert.equal(db.events[0].meta.oldNote, "Dushanba kuni to'laymiz");
});

test("izoh tahrirlanadi; `note` maydoni yuborilmasa — 400", async () => {
  seedStatus({ lastNote: "eski" });
  const result = await tuition.setNote({ actor: tutor, branchId: BRANCH, studentId: S1, body: { note: "yangi" } });
  assert.equal(result.status.lastNote, "yangi");
  assert.equal(db.events[0].action, "note.update");

  await assert.rejects(
    () => tuition.setNote({ actor: tutor, branchId: BRANCH, studentId: S1, body: {} }),
    /majburiy/,
  );
});

test("holat qatori yo'q bo'lsa izoh bilan birga ochiladi", async () => {
  const result = await tuition.setNote({ actor: tutor, branchId: BRANCH, studentId: S1, body: { note: "kutamiz" } });
  assert.equal(result.changed, true);
  assert.equal(result.status.state, "unpaid");
  assert.equal(result.status.lastNote, "kutamiz");
  assert.equal(db.statuses.length, 1);
});

/* ═════════════════════════ CHEK ═════════════════════════ */

const seedReceipt = (over = {}) => {
  const row = {
    id: `rcpt${String(db.receipts.length + 1).padStart(20, "0")}`,
    branchId: BRANCH,
    classId: CLS,
    studentId: S1,
    mediaId: `media${db.receipts.length + 1}`,
    uploadedBy: TUTOR,
    createdAt: new Date(),
    deletedAt: null,
    deletedBy: null,
    ...over,
  };
  db.receipts.push(row);
  return row;
};

test("oxirgi chek o'chirilsa belgi QAYTMAYDI, lekin shouldReviewState aytiladi", async () => {
  seedStatus({ state: "paid", paidAt: new Date() });
  const receipt = seedReceipt();
  const result = await tuition.deleteReceipt({
    actor: tutor,
    branchId: BRANCH,
    receiptId: receipt.id,
    body: { reason: "Rasm qiyshiq" },
  });

  assert.equal(result.deleted, true);
  assert.equal(result.receiptsLeft, 0);
  assert.equal(result.shouldReviewState, true);
  assert.equal(result.status.state, "paid");
  assert.ok(db.receipts[0].deletedAt);
  assert.equal(db.events[0].action, "receipt.delete");
  assert.equal(emitted.at(-1).payload.receiptDeletedId, receipt.id);
});

test("boshqa chek qolsa shouldReviewState — false", async () => {
  seedStatus({ state: "paid", paidAt: new Date() });
  seedReceipt();
  const second = seedReceipt();
  const result = await tuition.deleteReceipt({ actor: tutor, branchId: BRANCH, receiptId: second.id, body: {} });
  assert.equal(result.receiptsLeft, 1);
  assert.equal(result.shouldReviewState, false);
});

test("tyutor begona chekni o'chira olmaydi, rahbar — o'chiradi", async () => {
  seedStatus({ state: "paid", paidAt: new Date() });
  const receipt = seedReceipt({ uploadedBy: OTHER_TUTOR });
  await assert.rejects(
    () => tuition.deleteReceipt({ actor: tutor, branchId: BRANCH, receiptId: receipt.id, body: {} }),
    /siz yuklamagansiz/,
  );
  const ok = await tuition.deleteReceipt({ actor: leader, branchId: BRANCH, receiptId: receipt.id, body: {} });
  assert.equal(ok.deleted, true);
});

test("o'chirilgan chek ikkinchi marta o'chirilmaydi va ro'yxatda yo'q", async () => {
  seedStatus({ state: "paid", paidAt: new Date() });
  const receipt = seedReceipt();
  await tuition.deleteReceipt({ actor: tutor, branchId: BRANCH, receiptId: receipt.id, body: {} });
  await assert.rejects(
    () => tuition.deleteReceipt({ actor: tutor, branchId: BRANCH, receiptId: receipt.id, body: {} }),
    /topilmadi/,
  );
  const list = await tuition.listReceipts({ actor: tutor, branchId: BRANCH, studentId: S1 });
  assert.equal(list.length, 0);
});

test("tozalash passi faqat 30 kundan oshgan o'chirilgan chekni o'chiradi", async () => {
  seedReceipt({ deletedAt: new Date(Date.now() - 31 * DAY_MS) });
  seedReceipt({ deletedAt: new Date(Date.now() - 2 * DAY_MS) });
  const alive = seedReceipt();

  const result = await tuition.purgeDeletedReceipts();
  assert.equal(result.purged, 1);
  assert.equal(destroyed.length, 1, "fayl ham o'chiriladi");
  assert.equal(db.receipts.length, 2);
  assert.ok(db.receipts.some((r) => r.id === alive.id), "o'chirilmagan chekka tegilmaydi");
});

/* ═════════════════════════ QO'NG'IROQ YOZUVI ═════════════════════════ */

test("yozuvdagi sana o'chirilsa va'da ham bekor bo'ladi", async () => {
  const call = seedCall({ plannedDate: dateOf(TOMORROW), note: "ertaga" });
  seedStatus({ state: "promised", plannedDate: dateOf(TOMORROW), lastNote: "ertaga" });

  const result = await tuition.editCall({
    actor: tutor,
    branchId: BRANCH,
    callId: call.id,
    body: { plannedDate: null },
  });
  assert.equal(result.status.state, "unpaid");
  assert.equal(result.status.plannedDate, null);
  assert.equal(db.events[0].action, "call.update");
  assert.deepEqual(db.events[0].meta.statusFollowed.sort(), ["plannedDate", "state"]);
});

test("boshqa yozuvdan kelgan sanaga TEGILMAYDI", async () => {
  const old = seedCall({ plannedDate: dateOf(TODAY) });
  seedStatus({ state: "promised", plannedDate: dateOf(TOMORROW) });

  const result = await tuition.editCall({ actor: tutor, branchId: BRANCH, callId: old.id, body: { plannedDate: null } });
  assert.equal(result.status.state, "promised");
  assert.equal(result.status.plannedDate, TOMORROW);
  assert.deepEqual(db.events[0].meta.statusFollowed, []);
});

test("yozuv o'chirilsa shu yozuvdan kelgan va'da ketadi, eskisi TIKLANMAYDI", async () => {
  seedCall({ plannedDate: dateOf(TODAY) });
  const latest = seedCall({ plannedDate: dateOf(TOMORROW), note: "ertaga" });
  seedStatus({ state: "promised", plannedDate: dateOf(TOMORROW), lastNote: "ertaga" });

  const result = await tuition.deleteCall({ actor: tutor, branchId: BRANCH, callId: latest.id, body: { reason: "xato" } });
  assert.equal(result.deleted, true);
  assert.equal(result.status.state, "unpaid");
  assert.equal(result.status.plannedDate, null, "eski va'da tiklanmaydi");
  assert.equal(result.status.lastNote, null);
  assert.ok(db.calls[1].deletedAt);
  assert.equal(db.events[0].action, "call.delete");
});

test("tyutor begona yozuvni tahrirlay olmaydi; o'chirilgani topilmaydi", async () => {
  const call = seedCall({ tutorId: OTHER_TUTOR, note: "boshqa tyutor" });
  seedStatus();
  await assert.rejects(
    () => tuition.editCall({ actor: tutor, branchId: BRANCH, callId: call.id, body: { note: "men" } }),
    /siz kiritmagansiz/,
  );
  call.deletedAt = new Date();
  await assert.rejects(
    () => tuition.editCall({ actor: leader, branchId: BRANCH, callId: call.id, body: { note: "men" } }),
    /topilmadi/,
  );
});

test("bo'sh tahrir — 400; o'tgan sana — 400", async () => {
  const call = seedCall({ note: "bor" });
  seedStatus();
  await assert.rejects(
    () => tuition.editCall({ actor: tutor, branchId: BRANCH, callId: call.id, body: {} }),
    /kamida bittasi/,
  );
  await assert.rejects(
    () =>
      tuition.editCall({
        actor: tutor,
        branchId: BRANCH,
        callId: call.id,
        body: { plannedDate: dayKeyOf(new Date(Date.now() - 2 * DAY_MS)) },
      }),
    /bugun yoki keyingi kun/,
  );
});

test("tarix o'chirilganlarsiz qaytadi va tuzatishlar jurnalini ham beradi", async () => {
  const call = seedCall({ note: "bor" });
  seedCall({ note: "o'chirilgan", deletedAt: new Date() });
  seedStatus({ lastNote: "bor" });
  await tuition.setNote({ actor: tutor, branchId: BRANCH, studentId: S1, body: { note: null } });

  const history = await tuition.listCalls({ actor: tutor, branchId: BRANCH, studentId: S1 });
  assert.equal(history.items.length, 1);
  assert.equal(history.items[0].id, call.id);
  assert.equal(history.items[0].canEdit, true);
  assert.equal(history.events.length, 1);
  assert.equal(history.events[0].action, "note.clear");
});

/* ═════════════════════════ KUNLIK HISOBOT ═════════════════════════ */

test("qaytarilgan belgi va bekor qilingan va'da hisobotdan chiqadi", async () => {
  // S1 — bugun «to'ladi» belgilangan, keyin qaytarilgan.
  seedStatus({ state: "paid", paidAt: new Date() });
  // S2 — bugunga va'da qilgan, keyin va'dasi bekor qilingan.
  db.statuses.push({
    studentId: S2,
    branchId: BRANCH,
    classId: CLS,
    state: "promised",
    plannedDate: dateOf(TODAY),
    paidAt: null,
    leftAt: null,
    updatedBy: TUTOR,
    version: 1,
    updatedAt: new Date(),
  });
  seedCall({ studentId: S2, plannedDate: dateOf(TODAY), outcome: "reached" });
  const deleted = seedCall({ studentId: S1, outcome: "reached" });

  const before = await tuition.dailyReport({ actor: leader, branchId: BRANCH, date: TODAY });
  assert.equal(before.totals.paidToday, 1);
  assert.equal(before.totals.plannedToday, 1);
  assert.equal(before.totals.called, 2);

  await revert(leader);
  await tuition.clearPromise({ actor: leader, branchId: BRANCH, studentId: S2, body: {} });
  await tuition.deleteCall({ actor: leader, branchId: BRANCH, callId: deleted.id, body: {} });

  const after = await tuition.dailyReport({ actor: leader, branchId: BRANCH, date: TODAY });
  assert.equal(after.totals.paidToday, 0, "qaytarilgan «To'ladi» qatorda qolmaydi");
  assert.equal(after.totals.plannedToday, 0, "bekor qilingan va'da chiqadi");
  assert.equal(after.totals.called, 1, "o'chirilgan qo'ng'iroq sanalmaydi");
  assert.equal(after.paid.length, 0);
  assert.equal(after.payingToday.length, 0);
});
