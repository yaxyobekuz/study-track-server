/**
 * AI XARAJATI — JURNAL VA HISOBOT.
 *
 * Yozuv ikki joydan keladi: `aiProvider.service.js` (diagnostika, baholar
 * tahlili, guruh signallari va boshqa hamma servis) va AI yordamchining
 * o'z oqimi (`aiAssistant/assistantChat.service.js`) — u modelga
 * to'g'ridan-to'g'ri ulanadi va provayder qatlamidan o'tmaydi.
 *
 * ⚠️ YOZUV HECH QACHON AI CHAQIRUVINI YIQITMAYDI. `recordAiUsage` kutilmaydi
 * va xatoni yutadi: jurnal bazasi ishlamay qolsa ham o'qituvchi testini
 * yig'a olishi kerak (push xabarnomasidagi AYNI qoida).
 *
 * ⚠️ NARX TAXMINIY. Provayder hisob-fakturasi asosiy manba; bu yerda narx
 * tokenlar × `AI_PRICES` (1 mln token uchun USD) dan hisoblanadi. Narxi
 * noma'lum model (masalan o'zimizdagi zaxira) uchun narx `null` — 0 EMAS:
 * "bepul" deb ko'rsatish yolg'on bo'lardi.
 */

const platformPrisma = require("../config/platformPrisma");
const { getBranch } = require("../config/branchContext");
const { config } = require("../config/env.config");
const logger = require("../utils/logger");
const { BadRequestError } = require("../utils/errors");
const {
  tashkentDayStart,
  tashkentToday,
  shiftDayKey,
} = require("../helpers/diagnostic.helpers");

/**
 * Sukut narxlar — 1 mln token uchun USD `[kirish, chiqish]`.
 * `AI_PRICES` (JSON) bilan to'ldiriladi yoki almashtiriladi.
 */
const DEFAULT_PRICES = Object.freeze({
  "gpt-4o-mini": [0.15, 0.6],
  "gpt-4o": [2.5, 10],
  "gpt-4.1-nano": [0.1, 0.4],
  "gpt-4.1-mini": [0.4, 1.6],
  "gpt-4.1": [2, 8],
  "gpt-5-nano": [0.05, 0.4],
  "gpt-5-mini": [0.25, 2],
  "gpt-5": [1.25, 10],
});

const MAX_RANGE_DAYS = 366;

let _prices = null;
function _priceTable() {
  if (!_prices) {
    _prices = { ...DEFAULT_PRICES, ...(config.aiPrices || {}) };
  }
  return _prices;
}

/**
 * Model nomiga narx — ENG UZUN prefiks bo'yicha.
 *
 * ⚠️ API javobidagi nom sanali bo'ladi ("gpt-4o-mini-2024-07-18") va
 * "gpt-4o" prefiksi "gpt-4o-mini" ga ham mos keladi — eng uzuni olinmasa,
 * mini model katta modelning narxida hisoblanardi.
 */
function priceFor(model) {
  if (!model) return null;
  const name = String(model).toLowerCase();
  let best = null;
  for (const [key, price] of Object.entries(_priceTable())) {
    if (name.startsWith(key.toLowerCase()) && (!best || key.length > best.key.length)) {
      best = { key, price };
    }
  }
  return best ? best.price : null;
}

/** Tokenlardan USD (narxi noma'lum bo'lsa `null`). */
function costOf(model, promptTokens, completionTokens) {
  const price = priceFor(model);
  if (!price) return null;
  const [input, output] = price;
  return (promptTokens * input + completionTokens * output) / 1e6;
}

const _int = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

/**
 * Bitta so'rovni jurnalga yozadi — fonda, xatoni yutib.
 *
 * @param {object} entry
 * @param {string} entry.feature - qaysi bo'lim ("DiagnosticAI", ...)
 * @param {string} [entry.provider] - "primary" | "fallback"
 * @param {string} [entry.model]
 * @param {number} [entry.promptTokens]
 * @param {number} [entry.completionTokens]
 * @param {boolean} [entry.ok]
 * @param {string} [entry.errorCode]
 * @param {number} [entry.durationMs]
 */
function recordAiUsage(entry) {
  try {
    const branch = getBranch();
    platformPrisma.aiUsageLog
      .create({
        data: {
          feature: String(entry.feature || "AI").slice(0, 60),
          provider: String(entry.provider || "primary").slice(0, 20),
          model: entry.model ? String(entry.model).slice(0, 80) : null,
          promptTokens: _int(entry.promptTokens),
          completionTokens: _int(entry.completionTokens),
          ok: entry.ok !== false,
          errorCode: entry.errorCode ? String(entry.errorCode).slice(0, 60) : null,
          durationMs: entry.durationMs == null ? null : _int(entry.durationMs),
          branchId: branch?.id || null,
        },
      })
      .catch((error) => logger.warn("[AI] xarajat jurnaliga yozilmadi", { error: error.message }));
  } catch (error) {
    logger.warn("[AI] xarajat jurnaliga yozilmadi", { error: error.message });
  }
}

/** So'rovdagi `from`/`to` (YYYY-MM-DD, Toshkent kuni) — sukut oxirgi 30 kun. */
function _range(query = {}) {
  const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
  const to = isDay(query.to) ? query.to : tashkentToday();
  const from = isDay(query.from) ? query.from : shiftDayKey(to, -29);
  const start = tashkentDayStart(from);
  const end = tashkentDayStart(shiftDayKey(to, 1));
  if (!start || !end || start >= end) {
    throw new BadRequestError("Sana oralig'i noto'g'ri");
  }
  if ((end - start) / 86400000 > MAX_RANGE_DAYS) {
    throw new BadRequestError(`Oraliq ${MAX_RANGE_DAYS} kundan oshmasligi kerak`);
  }
  return { from, to, start, end };
}

const _emptyTotals = () => ({
  requests: 0,
  failed: 0,
  promptTokens: 0,
  completionTokens: 0,
  costUsd: 0,
  unpricedTokens: 0,
});

function _add(target, row) {
  target.requests += row.requests;
  target.failed += row.failed;
  target.promptTokens += row.promptTokens;
  target.completionTokens += row.completionTokens;
  if (row.costUsd == null) target.unpricedTokens += row.promptTokens + row.completionTokens;
  else target.costUsd += row.costUsd;
}

const _round = (t) => ({ ...t, costUsd: Math.round(t.costUsd * 10000) / 10000 });

/**
 * Hisobot: jami, kunlar, bo'limlar, modellar va filiallar kesimi.
 *
 * ⚠️ BAZADA GURUHLANADI (kun × bo'lim × model × filial × provayder × ok),
 * qatorlarning o'zi o'qilmaydi: oyiga o'n minglab so'rov bo'lishi mumkin,
 * guruhlar esa yuzlab. Narx model bo'yicha JS da qo'shiladi.
 */
async function getUsageReport(query = {}) {
  const { from, to, start, end } = _range(query);

  const groups = await platformPrisma.$queryRaw`
    SELECT
      to_char(created_at + interval '5 hours', 'YYYY-MM-DD') AS day,
      feature,
      provider,
      model,
      branch_id AS "branchId",
      COUNT(*)::int AS requests,
      COUNT(*) FILTER (WHERE NOT ok)::int AS failed,
      COALESCE(SUM(prompt_tokens), 0)::int AS "promptTokens",
      COALESCE(SUM(completion_tokens), 0)::int AS "completionTokens"
    FROM ai_usage_logs
    WHERE created_at >= ${start} AND created_at < ${end}
    GROUP BY 1, 2, 3, 4, 5
  `;

  const totals = _emptyTotals();
  const byDay = new Map();
  const byFeature = new Map();
  const byModel = new Map();
  const byBranch = new Map();
  const bucket = (map, key, extra) => {
    if (!map.has(key)) map.set(key, { ...extra, ..._emptyTotals() });
    return map.get(key);
  };

  for (const group of groups) {
    const row = {
      requests: Number(group.requests) || 0,
      failed: Number(group.failed) || 0,
      promptTokens: Number(group.promptTokens) || 0,
      completionTokens: Number(group.completionTokens) || 0,
    };
    row.costUsd = costOf(group.model, row.promptTokens, row.completionTokens);

    _add(totals, row);
    _add(bucket(byDay, group.day, { day: group.day }), row);
    _add(bucket(byFeature, group.feature, { feature: group.feature }), row);
    _add(
      bucket(byModel, `${group.provider}|${group.model || ""}`, {
        provider: group.provider,
        model: group.model,
        priced: priceFor(group.model) != null,
      }),
      row,
    );
    _add(bucket(byBranch, group.branchId || "", { branchId: group.branchId }), row);
  }

  const branchIds = [...byBranch.keys()].filter(Boolean);
  const branches = branchIds.length
    ? await platformPrisma.branch.findMany({
        where: { id: { in: branchIds } },
        select: { id: true, name: true },
      })
    : [];
  const branchName = new Map(branches.map((b) => [b.id, b.name]));

  // Bo'sh kunlar ham chiqadi — grafikda uzilish "ma'lumot yo'q" emas, "0".
  const days = [];
  for (let day = from; day && day <= to; day = shiftDayKey(day, 1)) {
    days.push(_round(byDay.get(day) || { day, ..._emptyTotals() }));
  }

  const byCost = (a, b) => b.costUsd - a.costUsd || b.requests - a.requests;

  return {
    from,
    to,
    currency: "USD",
    totals: _round(totals),
    days,
    features: [...byFeature.values()].map(_round).sort(byCost),
    models: [...byModel.values()].map(_round).sort(byCost),
    branches: [...byBranch.values()]
      .map((b) => _round({ ...b, name: b.branchId ? branchName.get(b.branchId) || "—" : "Filialsiz" }))
      .sort(byCost),
  };
}

module.exports = {
  DEFAULT_PRICES,
  priceFor,
  costOf,
  recordAiUsage,
  getUsageReport,
  // sinov uchun
  _resetPrices: () => {
    _prices = null;
  },
};
