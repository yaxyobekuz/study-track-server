/**
 * AI PROVAYDERLARI — ZAXIRAGA JIM O'TISH (failover).
 *
 * Butun tizimda modelga boradigan YAGONA nuqta. Asosiy provayder
 * (OpenAI) ishlamasa, AYNI so'rov zaxira provayderga yuboriladi va
 * chaqiruvchi buni BILMAYDI: javob shakli bir xil, xato matni bir xil,
 * foydalanuvchiga hech qanday "zaxiraga o'tdik" degan xabar chiqmaydi.
 *
 * ⚠️ NIMA UCHUN BITTA JOY. Loyihada modelga 6 ta servis murojaat qiladi
 * (`ai`, `diagnosticAi`, `diagnosticAiQuestion`, `gradeAnalysisAi`,
 * `groupSignalAi`, `academicInsight`). Zaxira har birida alohida
 * yozilsa, keyin qo'shilgan ettinchi servis uni jimgina chetlab o'tardi
 * va "AI ishlamayapti" xatosi faqat o'sha bo'limda qaytib kelardi —
 * tanga cheklovidagi (`finance.md` §13) va push kanalidagi AYNI
 * mulohaza: darvoza bitta bo'lsa, uni unutib bo'lmaydi.
 *
 * ⚠️ MODEL NOMI HAR PROVAYDERDA O'ZINIKI. Chaqiruvchi `model` bermaydi —
 * uni shu qatlam qo'yadi. Aks holda zaxiraga `gpt-4o-mini` deb ketardi
 * va u yerda bunday model yo'q.
 *
 * ⚠️ XATOLARNING IKKI TOIFASI AJRATILADI:
 *   • INFRATUZILMA (tarmoq, timeout, 5xx, 429, kalit muddati, model yo'q)
 *     → zaxiraga o'tiladi, chunki boshqa provayder yordam berishi mumkin;
 *   • SO'ROVNING O'ZI (400, kontekst uzunligi, filtr) → O'TILMAYDI,
 *     u zaxirada ham AYNI xato bilan yiqilardi va faqat vaqt hamda pul
 *     ikki barobar sarflanardi.
 *
 * ⚠️ UZILGAN PROVAYDER ESLAB QOLINADI (circuit breaker). Diagnostika
 * bitta testni yig'ishda 30 tagacha chaqiruv qiladi; asosiy provayder
 * yiqilgan bo'lsa, har chaqiruvda uning timeout'ini kutish 30 × 60 s
 * degani edi. Birinchi uzilishdan keyin provayder `cooldown` davomida
 * CHETLAB O'TILADI — ya'ni qolgan chaqiruvlar to'g'ridan-to'g'ri
 * zaxiraga, kechikishsiz ketadi.
 *
 * ⚠️ JAVOB NORMALLASHTIRILADI. Zaxira modellari (qwen va boshqa ochiq
 * modellar) JSON ni ```json ... ``` ichida yoki `<think>...</think>`
 * fikrlash bloki bilan qaytaradi. Chaqiruvchi servislar esa javobni
 * to'g'ridan-to'g'ri `JSON.parse` qiladi. Shuning uchun tozalash AYNAN
 * shu yerda: aks holda "zaxira bilinmasin" va'dasi birinchi `<think>`
 * da buzilardi.
 */

const OpenAI = require("openai");
const { config } = require("../config/env.config");
const logger = require("../utils/logger");
// ⚠️ Jurnal fonda yoziladi va xatoni yutadi — chaqiruvni hech qachon yiqitmaydi.
const { recordAiUsage } = require("./aiUsage.service");

/** Ketma-ket shuncha uzilishdan keyin provayder chetlab o'tiladi. */
const BREAKER_THRESHOLD =
  parseInt(process.env.AI_BREAKER_THRESHOLD, 10) || 2;

/** Chetlab o'tish muddati. Shundan keyin bitta sinov chaqiruvi beriladi. */
const BREAKER_COOLDOWN_MS =
  parseInt(process.env.AI_BREAKER_COOLDOWN_MS, 10) || 120000;

const DEFAULT_TIMEOUT_MS =
  parseInt(process.env.AI_REQUEST_TIMEOUT_MS, 10) || 60000;

/**
 * ⚠️ SDK ning O'Z qayta urinishi 0 ga tushirilgan. U bir xil provayderni
 * qayta chaqiradi va zaxiraga o'tishni KECHIKTIRADI: biz esa ikkinchi
 * urinishni boshqa provayderda qilamiz — tezroq ham, foydaliroq ham.
 */
const SDK_MAX_RETRIES = 0;

/**
 * Fikrlovchi (reasoning) modellar: gpt-5.x va undan keyingilar, o-seriya.
 * `gpt-5-chat-*` — oddiy chat modeli, unga tegilmaydi.
 */
const REASONING_MODEL_RE = /^(gpt-[5-9]|o[1-9])(?!.*chat)/i;

/**
 * Fikrlash tokenlari uchun qo'shimcha joy.
 *
 * ⚠️ `max_completion_tokens` ichiga FIKRLASH HAM KIRADI. Servis "javob
 * 1400 token" deb chegaralagan bo'lsa va model 1000 tokenni o'ylashga
 * sarflasa, ko'rinadigan javob kesilib qolardi (`finish_reason: length`)
 * — va servislar kesilgan javobni to'g'ri ravishda rad etadi, ya'ni AI
 * jimgina "ishlamay" qolardi.
 */
const REASONING_HEADROOM_TOKENS = 3000;

let _providers = null;
/** Provayder holati: `{ failures, openUntil }`. */
const _state = new Map();

// ─────────────────────────────────────────────
// PROVAYDERLAR RO'YXATI
// ─────────────────────────────────────────────

function _buildProviders() {
  const list = [];

  if (config.openaiApiKey) {
    list.push({
      key: "primary",
      label: "OpenAI",
      apiKey: config.openaiApiKey,
      baseURL: config.openaiBaseUrl || undefined,
      model: config.openaiModel,
      timeoutMs: config.aiPrimaryTimeoutMs || DEFAULT_TIMEOUT_MS,
      // Asosiy provayder JSON rejimini (`response_format`) qo'llab-quvvatlaydi.
      supportsJsonMode: true,
    });
  }

  if (config.aiFallbackApiKey && config.aiFallbackBaseUrl) {
    list.push({
      key: "fallback",
      label: "Zaxira",
      apiKey: config.aiFallbackApiKey,
      baseURL: config.aiFallbackBaseUrl,
      model: config.aiFallbackModel,
      timeoutMs: config.aiFallbackTimeoutMs || DEFAULT_TIMEOUT_MS,
      /**
       * ⚠️ JSON rejimi SINAB KO'RILADI, taxmin qilinmaydi. Proksi uni
       * qo'llab-quvvatlamasa, 400 qaytaradi — biz bir marta `response_format`
       * siz qayta so'raymiz va bayroqni shu provayder uchun o'chiramiz.
       * Taxmin bilan o'chirib qo'yilsa, qo'llab-quvvatlaydigan proksida
       * ham JSON sifati pasayib ketardi.
       */
      supportsJsonMode: true,
    });
  }

  return list;
}

function _getProviders() {
  if (!_providers) _providers = _buildProviders();
  return _providers;
}

/** Sozlama o'zgarganda (test) ro'yxatni qayta qurish. */
function _reset() {
  _providers = null;
  _state.clear();
}

function _client(provider) {
  if (!provider._sdk) {
    provider._sdk = new OpenAI({
      apiKey: provider.apiKey,
      baseURL: provider.baseURL,
      timeout: provider.timeoutMs,
      maxRetries: SDK_MAX_RETRIES,
    });
  }
  return provider._sdk;
}

// ─────────────────────────────────────────────
// CIRCUIT BREAKER
// ─────────────────────────────────────────────

function _stateOf(key) {
  if (!_state.has(key)) _state.set(key, { failures: 0, openUntil: 0 });
  return _state.get(key);
}

function _isOpen(key, now = Date.now()) {
  return _stateOf(key).openUntil > now;
}

function _noteFailure(provider) {
  const state = _stateOf(provider.key);
  state.failures += 1;
  if (state.failures >= BREAKER_THRESHOLD) {
    state.openUntil = Date.now() + BREAKER_COOLDOWN_MS;
    logger.warn(
      `[AI] ${provider.label} chetlab o'tilmoqda — ${Math.round(
        BREAKER_COOLDOWN_MS / 1000,
      )} s davomida so'rov yuborilmaydi`,
    );
  }
}

function _noteSuccess(provider) {
  const state = _stateOf(provider.key);
  if (state.failures || state.openUntil) {
    logger.info(`[AI] ${provider.label} qayta ishlayapti`);
  }
  state.failures = 0;
  state.openUntil = 0;
}

/**
 * Chaqiruv tartibi: avval SOG'LOM provayderlar (ro'yxat tartibida), keyin
 * chetlab o'tilganlari.
 *
 * ⚠️ UZILGANLAR RO'YXATDAN BUTUNLAY TUSHIB QOLMAYDI. Hammasi uzilgan
 * bo'lsa ham bitta urinish qilinadi: aks holda qisqa tarmoq uzilishidan
 * keyin AI `cooldown` tugaguncha "o'lik" bo'lib turardi.
 */
function _order(providers) {
  const now = Date.now();
  const healthy = providers.filter((p) => !_isOpen(p.key, now));
  const skipped = providers.filter((p) => _isOpen(p.key, now));
  return [...healthy, ...skipped];
}

// ─────────────────────────────────────────────
// XATO TOIFASI
// ─────────────────────────────────────────────

/**
 * Bu xatoda boshqa provayder yordam beradimi?
 *
 * ⚠️ 401/403 HAM ZAXIRAGA O'TKAZADI: kalit muddati tugashi aynan shunday
 * ko'rinadi va bu — provayderning ishlamay qolishi, so'rovning xatosi emas.
 */
function _isFailoverWorthy(error) {
  if (!error) return false;

  // Tarmoq / timeout — SDK sinflari bo'lmasa ham kod bo'yicha taniladi.
  const code = error.code || error.cause?.code;
  if (
    ["ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "ENETUNREACH", "EAI_AGAIN", "EPIPE"].includes(code)
  ) {
    return true;
  }
  if (error instanceof OpenAI.APIConnectionError) return true;
  if (error instanceof OpenAI.APIConnectionTimeoutError) return true;
  if (error.name === "APIConnectionError" || error.name === "APIConnectionTimeoutError") return true;

  const status = error.status;
  if (typeof status === "number") {
    if (status === 401 || status === 403 || status === 404 || status === 408 || status === 429) return true;
    if (status >= 500) return true;
    return false; // 400 va qolgan 4xx — so'rovning o'zida
  }

  // Holatsiz, lekin tarmoq hidi keladigan xato.
  return /timeout|timed out|socket|network|fetch failed/i.test(String(error.message || ""));
}

/** Proksi JSON rejimini tushunmadimi (`response_format` rad etildi). */
function _isJsonModeRejected(error) {
  if (error?.status !== 400) return false;
  return /response_format|json_object|json mode|not supported/i.test(
    String(error?.message || ""),
  );
}

// ─────────────────────────────────────────────
// JAVOBNI NORMALLASHTIRISH
// ─────────────────────────────────────────────

/**
 * Fikrlash blokini olib tashlaydi.
 *
 * ⚠️ YOPILMAGAN `<think>` HAM TOZALANADI: javob token chegarasida
 * kesilganda yopuvchi teg kelmaydi va butun matn fikrlash bo'lib qoladi.
 */
function _stripThinking(text) {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/i, "")
    .trim();
}

/**
 * Matndan JSON obyektini ajratadi: ```json``` ramkasi va atrofdagi izoh
 * matnlari olib tashlanadi.
 *
 * ⚠️ QAVSLAR MATN ICHIDA HAM BO'LADI ("{" belgisi savol matnida):
 * shuning uchun chuqurlik STRING holatini hisobga olib sanaladi. Oddiy
 * `indexOf("{")` + `lastIndexOf("}")` ba'zan yaroqsiz bo'lak kesib olardi.
 */
function _extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : text).trim();

  const start = body.search(/[{[]/);
  if (start === -1) return body;

  const open = body[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < body.length; i += 1) {
    const ch = body[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return body.slice(start, i + 1);
    }
  }

  return body.slice(start);
}

/**
 * Javobni chaqiruvchi kutgan shaklga keltiradi.
 *
 * ⚠️ FAQAT MATN TOZALANADI, STRUKTURA EMAS: `finish_reason` o'z joyida
 * qoladi, chunki servislar kesilgan javobni AYNAN shu maydon bo'yicha
 * rad etadi (`diagnosticAiQuestion.service.js`) va uni "tuzatib" qo'yish
 * yarim ro'yxatni to'liq javob qilib ko'rsatardi.
 */
function _normalizeCompletion(completion, { jsonMode }) {
  const message = completion?.choices?.[0]?.message;
  if (!message || typeof message.content !== "string") return completion;

  let content = _stripThinking(message.content);
  if (jsonMode) content = _extractJson(content);

  if (content !== message.content) message.content = content;
  return completion;
}

// ─────────────────────────────────────────────
// ASOSIY CHAQIRUV
// ─────────────────────────────────────────────

/**
 * Chat completion — zaxira bilan.
 *
 * `params` da `model` BERILMAYDI (berilsa ham e'tiborga olinmaydi):
 * har provayder o'z modelini qo'yadi.
 *
 * @param {object} params `messages`, `temperature`, `max_tokens`, `response_format`...
 * @param {object} [options] `{ timeout, signal, label, primaryModel }`
 *   `primaryModel` — ASOSIY provayderda sukut o'rniga ishlatiladigan model.
 *   ⚠️ Zaxiraga TA'SIR QILMAYDI: u yerda o'sha nom umuman mavjud emas
 *   (`gpt-4.1-mini` ni zaxiraga yuborish 404 bilan tugardi).
 * @returns {Promise<object>} OpenAI shaklidagi completion (`_provider` bilan).
 * @throws {Error} Hamma provayder yiqilsa — OXIRGI xato.
 */
async function createChatCompletion(params, options = {}) {
  const providers = _getProviders();
  if (!providers.length) {
    const error = new Error("AI sozlanmagan");
    error.code = "ai_not_configured";
    throw error;
  }

  const label = options.label || "AI";
  const jsonMode = params?.response_format?.type === "json_object";
  const ordered = _order(providers);
  let lastError = null;

  for (const provider of ordered) {
    const { model: _ignored, ...rest } = params || {};
    const model =
      provider.key === "primary" && options.primaryModel
        ? options.primaryModel
        : provider.model;
    const body = { ...rest, model };

    /**
     * ⚠️ `max_completion_tokens` — OpenAI ning YANGI nomi (5.x modellari
     * uchun). Zaxira xizmatlar odatda klassik `max_tokens` ni tushunadi,
     * yangisini esa 400 bilan rad etishi mumkin — va 400 zaxiraga
     * o'tkazmaydigan xato bo'lgani uchun butun chaqiruv shu yerda
     * yiqilardi. Shuning uchun ASOSIY provayderdan boshqasiga klassik
     * nom bilan ketadi.
     */
    if (provider.key !== "primary" && body.max_completion_tokens != null) {
      body.max_tokens = body.max_tokens ?? body.max_completion_tokens;
      delete body.max_completion_tokens;
    }

    if (provider.key === "primary") _adaptForReasoningModel(body);

    // Provayder JSON rejimini tushunmasligi aniqlangan bo'lsa — qo'ymaymiz.
    if (jsonMode && !provider.supportsJsonMode) {
      delete body.response_format;
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const startedAt = Date.now();
      try {
        const completion = await _client(provider).chat.completions.create(body, {
          timeout: options.timeout || provider.timeoutMs,
          signal: options.signal,
          maxRetries: SDK_MAX_RETRIES,
        });

        _noteSuccess(provider);
        recordAiUsage({
          feature: label,
          provider: provider.key,
          model: completion?.model || model,
          promptTokens: completion?.usage?.prompt_tokens,
          completionTokens: completion?.usage?.completion_tokens,
          durationMs: Date.now() - startedAt,
        });
        const normalized = _normalizeCompletion(completion, { jsonMode });
        // ⚠️ Faqat LOG va diagnostika uchun. Foydalanuvchiga ketmaydi.
        Object.defineProperty(normalized, "_provider", {
          value: provider.key,
          enumerable: false,
        });
        if (provider.key !== "primary") {
          logger.info(`[AI] ${label}: javob zaxira provayderdan olindi`);
        }
        return normalized;
      } catch (error) {
        // JSON rejimi rad etildi — AYNI provayderda bir marta usiz qayta.
        if (attempt === 0 && jsonMode && _isJsonModeRejected(error)) {
          provider.supportsJsonMode = false;
          delete body.response_format;
          logger.warn(
            `[AI] ${provider.label} JSON rejimini qo'llab-quvvatlamadi — usiz qayta so'ralmoqda`,
          );
          continue;
        }

        lastError = error;
        // ⚠️ Yiqilgan urinish ham yoziladi: zaxiraga o'tishlar soni va
        // asosiy provayderning ishonchliligi aynan shu qatorlardan ko'rinadi.
        recordAiUsage({
          feature: label,
          provider: provider.key,
          model,
          ok: false,
          errorCode: String(error?.status || error?.code || error?.name || "error"),
          durationMs: Date.now() - startedAt,
        });

        if (!_isFailoverWorthy(error)) {
          // So'rovning o'z xatosi: zaxira ham AYNI javobni berardi.
          logger.warn(`[AI] ${label}: so'rov rad etildi — ${error.message}`);
          throw error;
        }

        _noteFailure(provider);
        logger.warn(
          `[AI] ${label}: ${provider.label} javob bermadi (${error.status || error.code || error.message}) — keyingi provayderga o'tilmoqda`,
        );
        break; // keyingi provayder
      }
    }
  }

  throw lastError || new Error("AI javob bermadi");
}

/**
 * Chat completion → tayyor JSON.
 *
 * ⚠️ KESILGAN JAVOB PARSE QILINMAYDI (`diagnosticAi.service.js` dagi AYNI
 * qoida): yarim JSON ba'zan yaroqli ko'rinadi va yarim ro'yxat to'liq
 * javob bo'lib chiqardi.
 *
 * @returns {Promise<{data: object, model: string, provider: string}|null>}
 */
async function createJsonCompletion(params, options = {}) {
  const completion = await createChatCompletion(
    { ...params, response_format: { type: "json_object" } },
    options,
  );

  const choice = completion?.choices?.[0];
  if (choice?.finish_reason === "length") {
    logger.warn(`[AI] ${options.label || "AI"}: javob token chegarasida kesildi`);
    return null;
  }

  const content = choice?.message?.content;
  if (!content) return null;

  try {
    return {
      data: JSON.parse(content),
      model: completion.model || null,
      provider: completion._provider || "primary",
    };
  } catch {
    logger.warn(`[AI] ${options.label || "AI"}: javobni JSON sifatida o'qib bo'lmadi`);
    return null;
  }
}

/**
 * So'rovni fikrlovchi modelga moslaydi (joyida o'zgartiradi).
 *
 * ⚠️ NIMA UCHUN SHU YERDA. 5.x modellari `temperature` ni ham, klassik
 * `max_tokens` ni ham 400 bilan RAD ETADI, 400 esa zaxiraga o'tkazmaydi —
 * ya'ni `OPENAI_MODEL` almashtirilishi bilan diagnostika, baholar tahlili
 * va boshqa servislar butunlay to'xtardi. Har servisni alohida tuzatish
 * o'rniga darvoza bitta: chaqiruvchilar avvalgidek yozaveradi.
 *
 * `reasoning_effort` — `AI_REASONING_EFFORT` (sukut "low"): diagnostika
 * matnlari chuqur mulohaza talab qilmaydi, fikrlash esa pullik chiquvchi
 * token. Chaqiruvchi o'zi bergan bo'lsa — tegilmaydi.
 */
function _adaptForReasoningModel(body) {
  if (!REASONING_MODEL_RE.test(String(body.model || ""))) return body;

  delete body.temperature;
  delete body.top_p;

  if (body.max_completion_tokens == null && body.max_tokens != null) {
    body.max_completion_tokens = body.max_tokens + REASONING_HEADROOM_TOKENS;
  }
  delete body.max_tokens;

  if (body.reasoning_effort == null && config.aiReasoningEffort) {
    body.reasoning_effort = config.aiReasoningEffort;
  }
  return body;
}

/** Kamida bitta provayder sozlanganmi. */
function isConfigured() {
  return _getProviders().length > 0;
}

/** Diagnostika uchun holat (admin paneldagi "AI holati"). */
function getStatus() {
  const now = Date.now();
  return _getProviders().map((provider) => ({
    key: provider.key,
    label: provider.label,
    model: provider.model,
    healthy: !_isOpen(provider.key, now),
    failures: _stateOf(provider.key).failures,
  }));
}

module.exports = {
  createChatCompletion,
  createJsonCompletion,
  isConfigured,
  getStatus,
  // sinov uchun
  _reset,
  _adaptForReasoningModel,
  _extractJson,
  _stripThinking,
  _isFailoverWorthy,
};
