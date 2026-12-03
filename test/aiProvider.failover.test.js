const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

/**
 * AI ZAXIRA PROVAYDERI — JIM O'TISH.
 *
 * ⚠️ SHU FAYLDA QOTIRILGAN TO'RT QOIDA:
 *
 *   1. ZAXIRAGA O'TISH KO'RINMAYDI. Asosiy provayder yiqilsa, chaqiruvchi
 *      AYNI shakldagi javobni oladi va qaysi xizmat javob berganini
 *      bilmaydi. Shuning uchun diagnostika "savol yozilmadi" demaydi.
 *
 *   2. MODEL HAR PROVAYDERDA O'ZINIKI. `gpt-4o-mini` ni zaxiraga yuborish
 *      404 bilan tugardi — modelni chaqiruvchi emas, provayder qatlami
 *      qo'yadi.
 *
 *   3. SO'ROVNING O'Z XATOSI (400) ZAXIRAGA O'TMAYDI. U yerda ham AYNI
 *      javob kelardi: faqat vaqt va pul ikki barobar sarflanardi.
 *
 *   4. UZILGAN PROVAYDER CHETLAB O'TILADI. Bitta testni yig'ishda 30 tagacha
 *      chaqiruv bor; har birida yiqilgan provayderning timeout'ini kutish
 *      butun amalni soatlab osib qo'yardi.
 *
 * ⚠️ QWEN USLUBIDAGI JAVOB — ALOHIDA QOIDA: ochiq modellar JSON ni
 * ```json ramkasi va <think> fikrlash bloki bilan qaytaradi, chaqiruvchi
 * servislar esa javobni to'g'ridan-to'g'ri `JSON.parse` qiladi.
 */

const SETTINGS = {
  OPENAI_API_KEY: "sk-primary-test",
  OPENAI_MODEL: "gpt-4o-mini",
  AI_FALLBACK_API_KEY: "sk-fallback-test",
  AI_FALLBACK_MODEL: "qwen-test",
  AI_BREAKER_THRESHOLD: "1",
  AI_BREAKER_COOLDOWN_MS: "60000",
};

/** Soxta OpenAI-mos provayder: kelgan so'rovlarni yozib boradi. */
function mockProvider(handler) {
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const parsed = body ? JSON.parse(body) : {};
      hits.push({ model: parsed.model, auth: req.headers.authorization, body: parsed });
      handler(res, parsed);
    });
  });
  return { server, hits, url: () => `http://127.0.0.1:${server.address().port}/v1` };
}

const replyOk = (content) => (res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      model: "mock",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
    }),
  );
};

const replyError = (status, message) => (res) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: { message, type: "error", code: String(status) } }));
};

const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const PAYLOAD = JSON.stringify({ questions: [{ topicOrder: 1, text: "2+2?" }] });

/**
 * Har stsenariy O'Z provayderlari bilan ishlaydi: `env.config` va
 * `aiProvider` keshdan tozalanadi, aks holda birinchi testning manzillari
 * qolganlariga ergashib ketardi.
 */
async function withProviders({ primary, fallback }, run) {
  const primaryMock = mockProvider(primary);
  const fallbackMock = mockProvider(fallback);
  await listen(primaryMock.server);
  await listen(fallbackMock.server);

  const saved = { ...process.env };
  Object.assign(process.env, SETTINGS, {
    OPENAI_BASE_URL: primaryMock.url(),
    AI_FALLBACK_BASE_URL: fallbackMock.url(),
  });

  for (const key of Object.keys(require.cache)) {
    if (key.includes("env.config") || key.includes("aiProvider.service")) {
      delete require.cache[key];
    }
  }
  const aiProvider = require("../src/services/aiProvider.service");
  aiProvider._reset();

  try {
    await run({ aiProvider, primary: primaryMock, fallback: fallbackMock });
  } finally {
    primaryMock.server.close();
    fallbackMock.server.close();
    process.env = saved;
  }
}

const ask = (aiProvider, content = "savol") =>
  aiProvider.createJsonCompletion({ messages: [{ role: "user", content }] });

test("asosiy provayder sog'lom bo'lsa zaxira CHAQIRILMAYDI", async () => {
  await withProviders(
    { primary: replyOk(PAYLOAD), fallback: replyOk("{}") },
    async ({ aiProvider, primary, fallback }) => {
      const result = await ask(aiProvider);
      assert.equal(result.data.questions[0].topicOrder, 1);
      assert.equal(primary.hits.length, 1);
      assert.equal(fallback.hits.length, 0, "zaxira bekorga chaqirildi");
      assert.equal(primary.hits[0].model, "gpt-4o-mini");
    },
  );
});

test("kalit muddati tugasa (401) javob ZAXIRADAN keladi", async () => {
  await withProviders(
    { primary: replyError(401, "Expired Key"), fallback: replyOk(PAYLOAD) },
    async ({ aiProvider, fallback }) => {
      const result = await ask(aiProvider);
      assert.equal(result.data.questions.length, 1, "javob kelmadi");
      assert.equal(result.provider, "fallback");
      // ⚠️ Zaxira O'Z modeli va O'Z kaliti bilan chaqiriladi.
      assert.equal(fallback.hits[0].model, "qwen-test");
      assert.equal(fallback.hits[0].auth, "Bearer sk-fallback-test");
    },
  );
});

test("asosiy provayder umuman javob bermasa ham savol yoziladi", async () => {
  await withProviders(
    { primary: replyOk(PAYLOAD), fallback: replyOk(PAYLOAD) },
    async ({ aiProvider, primary, fallback }) => {
      primary.server.close(); // tarmoq uzildi
      const result = await ask(aiProvider);
      assert.ok(result.data.questions);
      assert.equal(fallback.hits.length, 1);
    },
  );
});

test("<think> bloki va ```json ramkasi tozalanadi", async () => {
  const dirty = `<think>O'ylayapman...</think>\nMana:\n\`\`\`json\n${PAYLOAD}\n\`\`\`\nTayyor.`;
  await withProviders(
    { primary: replyError(500, "down"), fallback: replyOk(dirty) },
    async ({ aiProvider }) => {
      const result = await ask(aiProvider);
      // ⚠️ Chaqiruvchi `JSON.parse` qiladi: tozalash shu qatlamda bo'lmasa
      // zaxira javobi har safar "JSON emas" bo'lib tashlanardi.
      assert.equal(result.data.questions[0].text, "2+2?");
    },
  );
});

test("uzilgan provayder chetlab o'tiladi — keyingi so'rovlar kutmaydi", async () => {
  await withProviders(
    { primary: replyError(503, "down"), fallback: replyOk(PAYLOAD) },
    async ({ aiProvider, primary, fallback }) => {
      await ask(aiProvider, "1");
      const afterFirst = primary.hits.length;

      for (let i = 0; i < 5; i += 1) await ask(aiProvider, `so'rov ${i}`);

      assert.equal(primary.hits.length, afterFirst, "uzilgan provayder qayta chaqirildi");
      assert.equal(fallback.hits.length, 6);
      assert.equal(aiProvider.getStatus()[0].healthy, false);
    },
  );
});

test("so'rovning O'Z xatosi (400) zaxiraga O'TMAYDI", async () => {
  await withProviders(
    { primary: replyError(400, "Invalid 'messages'"), fallback: replyOk(PAYLOAD) },
    async ({ aiProvider, fallback }) => {
      await assert.rejects(() => ask(aiProvider));
      assert.equal(fallback.hits.length, 0, "zaxira bekorga sarflandi");
    },
  );
});

test("ikkala provayder ham yiqilsa xato otiladi", async () => {
  await withProviders(
    { primary: replyError(502, "bad gateway"), fallback: replyError(502, "bad gateway") },
    async ({ aiProvider, primary, fallback }) => {
      await assert.rejects(() => ask(aiProvider));
      assert.equal(primary.hits.length, 1);
      assert.equal(fallback.hits.length, 1);
    },
  );
});

test("JSON ajratish: matn ichidagi qavs butun javobni buzmaydi", () => {
  const aiProvider = require("../src/services/aiProvider.service");
  const text = 'Izoh: {"questions":[{"text":"{ belgisi nimani bildiradi?"}]} — tayyor';
  assert.equal(
    aiProvider._extractJson(text),
    '{"questions":[{"text":"{ belgisi nimani bildiradi?"}]}',
  );
});

test("yopilmagan <think> ham tozalanadi (javob kesilgan)", () => {
  const aiProvider = require("../src/services/aiProvider.service");
  assert.equal(aiProvider._stripThinking("<think>yarimta fikr"), "");
});

test("zaxiraga token chegarasi KLASSIK nom bilan ketadi", async () => {
  await withProviders(
    { primary: replyError(503, "down"), fallback: replyOk(PAYLOAD) },
    async ({ aiProvider, fallback }) => {
      // ⚠️ `max_completion_tokens` — OpenAI ning yangi nomi. Zaxira uni
      // 400 bilan rad etsa, chaqiruv butunlay yiqilardi (400 zaxiraga
      // o'tkazmaydigan xato).
      await aiProvider.createChatCompletion({
        messages: [{ role: "user", content: "savol" }],
        max_completion_tokens: 700,
      });

      const sent = fallback.hits[0].body;
      assert.equal(sent.max_tokens, 700);
      assert.equal(sent.max_completion_tokens, undefined);
    },
  );
});
