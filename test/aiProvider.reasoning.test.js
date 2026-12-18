const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

/**
 * FIKRLOVCHI MODELLAR (gpt-5.x) — SO'ROV MOSLASHUVI.
 *
 * 5.x modellari `temperature` va klassik `max_tokens` ni 400 bilan rad
 * etadi. Servislar (diagnostika, baholar tahlili) ikkalasini ham yuboradi,
 * shuning uchun `OPENAI_MODEL` almashtirilganda ular to'xtamasligi
 * provayder qatlamida qo'riqlanadi:
 *   · `temperature` olib tashlanadi;
 *   · `max_tokens` → `max_completion_tokens` + fikrlash uchun joy;
 *   · `reasoning_effort` sukut bo'yicha qo'yiladi;
 *   · oddiy model (gpt-4o-mini) va zaxira so'rovi O'ZGARMAYDI.
 */

function loadProvider(env) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  for (const key of Object.keys(require.cache)) {
    if (key.includes("env.config") || key.includes("aiProvider.service")) {
      delete require.cache[key];
    }
  }
  const aiProvider = require("../src/services/aiProvider.service");
  aiProvider._reset();
  return { aiProvider, restore: () => (process.env = saved) };
}

test("gpt-5 so'rovi: temperature yo'q, max_completion_tokens va reasoning_effort bor", () => {
  const { aiProvider, restore } = loadProvider({ AI_REASONING_EFFORT: "low" });
  try {
    const body = aiProvider._adaptForReasoningModel({
      model: "gpt-5-mini",
      temperature: 0.7,
      max_tokens: 1400,
    });
    assert.equal(body.temperature, undefined);
    assert.equal(body.max_tokens, undefined);
    assert.equal(body.max_completion_tokens, 1400 + 3000);
    assert.equal(body.reasoning_effort, "low");
  } finally {
    restore();
  }
});

test("oddiy model va chat varianti o'zgarmaydi; chaqiruvchi bergan qiymat saqlanadi", () => {
  const { aiProvider, restore } = loadProvider({});
  try {
    const classic = aiProvider._adaptForReasoningModel({ model: "gpt-4o-mini", temperature: 0.7, max_tokens: 500 });
    assert.deepEqual(classic, { model: "gpt-4o-mini", temperature: 0.7, max_tokens: 500 });

    const chat = aiProvider._adaptForReasoningModel({ model: "gpt-5-chat-latest", temperature: 0.3 });
    assert.equal(chat.temperature, 0.3);

    const own = aiProvider._adaptForReasoningModel({
      model: "gpt-5.4-nano",
      max_completion_tokens: 900,
      reasoning_effort: "minimal",
    });
    assert.equal(own.max_completion_tokens, 900);
    assert.equal(own.reasoning_effort, "minimal");
  } finally {
    restore();
  }
});

test("haqiqiy HTTP so'rovi: gpt-5-mini ga to'g'ri tana ketadi", async () => {
  const hits = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      hits.push(JSON.parse(raw));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          model: "gpt-5-mini-2025-08-07",
          choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: '{"ok":true}' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
      );
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));

  const { aiProvider, restore } = loadProvider({
    OPENAI_API_KEY: "sk-test-key-123",
    OPENAI_MODEL: "gpt-5-mini",
    OPENAI_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`,
    AI_FALLBACK_API_KEY: "",
    AI_REASONING_EFFORT: "low",
  });
  try {
    const result = await aiProvider.createJsonCompletion(
      { messages: [{ role: "user", content: "salom" }], temperature: 0.7, max_tokens: 1200 },
      { label: "Test" },
    );
    assert.deepEqual(result.data, { ok: true });
    const [body] = hits;
    assert.equal(body.model, "gpt-5-mini");
    assert.equal("temperature" in body, false);
    assert.equal("max_tokens" in body, false);
    assert.equal(body.max_completion_tokens, 4200);
    assert.equal(body.reasoning_effort, "low");
    assert.deepEqual(body.response_format, { type: "json_object" });
  } finally {
    server.close();
    restore();
  }
});
