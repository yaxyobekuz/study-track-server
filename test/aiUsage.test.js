/**
 * AI XARAJATI JURNALI.
 *
 * Qo'riqlanadigan narsalar:
 *   · narx ENG UZUN model prefiksi bo'yicha ("gpt-4o-mini-…" — mini narxi);
 *   · narxi noma'lum model 0 emas, `null` (hisobotda alohida sanaladi);
 *   · jurnal bazasi yiqilsa ham `recordAiUsage` xato tashlamaydi;
 *   · hisobot bo'sh kunlarni ham chiqaradi va filial nomini qo'yadi.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}

const written = [];
let failWrites = false;
let groups = [];
fakeModule("../src/config/platformPrisma", {
  aiUsageLog: {
    create: async ({ data }) => {
      if (failWrites) throw new Error("db down");
      written.push(data);
      return data;
    },
  },
  branch: {
    findMany: async () => [{ id: "b".repeat(24), name: "Chilonzor" }],
  },
  $queryRaw: async () => groups,
});
fakeModule("../src/config/branchContext", {
  getBranch: () => ({ id: "b".repeat(24) }),
});

const {
  priceFor,
  costOf,
  recordAiUsage,
  getUsageReport,
} = require("../src/services/aiUsage.service");

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("narx eng uzun prefiks bo'yicha, noma'lum model — null", () => {
  assert.deepEqual(priceFor("gpt-4o-mini-2024-07-18"), [0.15, 0.6]);
  assert.deepEqual(priceFor("gpt-4o-2024-08-06"), [2.5, 10]);
  assert.equal(priceFor("qwen3.5:122b"), null);
  assert.equal(costOf("qwen3.5:122b", 1000, 1000), null);
  // 1 mln kirish + 1 mln chiqish tokeni gpt-4o-mini da = 0.75 USD
  assert.equal(costOf("gpt-4o-mini", 1e6, 1e6), 0.75);
});

test("yozuv filial va tokenlar bilan; baza yiqilsa xato tashlanmaydi", async () => {
  written.length = 0;
  recordAiUsage({
    feature: "DiagnosticAI",
    provider: "primary",
    model: "gpt-4o-mini",
    promptTokens: 120,
    completionTokens: 30.4,
    durationMs: 900,
  });
  await tick();
  assert.equal(written.length, 1);
  assert.equal(written[0].branchId, "b".repeat(24));
  assert.equal(written[0].completionTokens, 30);
  assert.equal(written[0].ok, true);

  failWrites = true;
  assert.doesNotThrow(() => recordAiUsage({ feature: "X", ok: false, errorCode: "503" }));
  await tick();
  failWrites = false;
});

test("hisobot: jami, narxsiz tokenlar, bo'sh kunlar va filial nomi", async () => {
  groups = [
    {
      day: "2026-12-01",
      feature: "DiagnosticAI",
      provider: "primary",
      model: "gpt-4o-mini",
      branchId: "b".repeat(24),
      requests: 10,
      failed: 1,
      promptTokens: 1e6,
      completionTokens: 1e6,
    },
    {
      day: "2026-12-03",
      feature: "GroupSignal",
      provider: "fallback",
      model: "qwen3.5:122b",
      branchId: null,
      requests: 4,
      failed: 0,
      promptTokens: 500,
      completionTokens: 100,
    },
  ];

  const report = await getUsageReport({ from: "2026-12-01", to: "2026-12-03" });

  assert.equal(report.totals.requests, 14);
  assert.equal(report.totals.failed, 1);
  assert.equal(report.totals.costUsd, 0.75);
  assert.equal(report.totals.unpricedTokens, 600);
  assert.deepEqual(
    report.days.map((d) => [d.day, d.requests]),
    [
      ["2026-12-01", 10],
      ["2026-12-02", 0],
      ["2026-12-03", 4],
    ],
  );
  assert.equal(report.features[0].feature, "DiagnosticAI");
  assert.equal(report.branches.find((b) => b.branchId).name, "Chilonzor");
  assert.equal(report.branches.find((b) => !b.branchId).name, "Filialsiz");
  assert.equal(report.models.find((m) => m.provider === "fallback").priced, false);
});

test("noto'g'ri yoki juda uzun oraliq rad etiladi", async () => {
  await assert.rejects(getUsageReport({ from: "2026-12-05", to: "2026-12-01" }), /oralig/);
  await assert.rejects(getUsageReport({ from: "2024-01-01", to: "2026-12-01" }), /366/);
});
