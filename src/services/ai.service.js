// OpenAI orqali test savollarini generatsiya qilish servisi.
// Matn prompti yoki rasmlar (Vision) asosida ishlaydi.
const aiProvider = require("./aiProvider.service");
const { config } = require("../config/env.config");
const logger = require("../utils/logger");
const { BadRequestError } = require("../utils/errors");

const MAX_COUNT = config.aiMaxQuestionsPerRequest;

// AI ba'zan formatga to'g'ri kelmaydigan savollar qaytaradi va ular validatsiyada
// filtrlanadi. So'ralgan songa yetish uchun bir necha marta to'ldirib so'raymiz.
const MAX_GEN_ATTEMPTS = 3;

/**
 * ⚠️ XATO OTADI, `null` QAYTARMAYDI (`diagnosticAi.service.js` dan farqli):
 * u yerda AI qo'shimcha qatlam, bu yerda esa foydalanuvchi aynan
 * "savol generatsiya qil" tugmasini bosgan va javobsiz qolmasligi kerak.
 */
function _assertConfigured() {
  if (!aiProvider.isConfigured()) {
    throw new BadRequestError(
      "AI sozlanmagan. Administrator AI kalitini kiritishi kerak.",
    );
  }
}

function _clampCount(count) {
  const n = parseInt(count, 10);
  if (Number.isNaN(n) || n < 1) return 5;
  return Math.min(n, MAX_COUNT);
}

function _buildSystemPrompt({ count, difficulty, type }) {
  const difficultyText =
    { easy: "oson", medium: "o'rta", hard: "qiyin" }[difficulty] || "o'rta";

  const typeRules =
    type === "open"
      ? `Savollar "open" turida bo'lsin (ochiq, matnli javob). "options" massivi bo'sh bo'lsin.`
      : `Savollar "standard" turida bo'lsin (variantli). Har bir savolda aynan 4 ta "options" bo'lsin va ulardan FAQAT bittasida "isCorrect": true bo'lsin, qolganlarida false.`;

  return [
    "Sen tajribali o'qituvchi va test tuzuvchisan.",
    `Berilgan mavzu yoki material asosida ${count} ta ${difficultyText} darajadagi test savolini tuz.`,
    "Barcha savol va javob matnlari O'ZBEK tilida bo'lishi shart.",
    typeRules,
    "Har bir savolning 'points' qiymati 1 bo'lsin.",
    "Javobni FAQAT quyidagi JSON formatda qaytar (boshqa hech narsa yozma):",
    `{"questions":[{"type":"${type}","text":"savol matni","points":1,"options":[{"text":"variant","isCorrect":true}]}]}`,
  ].join(" ");
}

function _buildUserText({ prompt, extractedText }) {
  const parts = [];
  if (prompt && prompt.trim()) {
    parts.push(`Mavzu / ko'rsatma: ${prompt.trim()}`);
  }
  if (extractedText && extractedText.trim()) {
    parts.push(
      `Quyidagi material asosida savollar tuz:\n"""\n${extractedText.trim()}\n"""`,
    );
  }
  if (parts.length === 0) {
    parts.push("Umumiy bilim asosida savollar tuz.");
  }
  return parts.join("\n\n");
}

function _normalizeAndValidate(rawQuestions, requestedType) {
  if (!Array.isArray(rawQuestions)) return [];

  const result = [];

  for (const raw of rawQuestions) {
    if (!raw || typeof raw !== "object") continue;

    const type = raw.type === "open" ? "open" : "standard";
    const text = typeof raw.text === "string" ? raw.text.trim() : "";
    if (!text) continue; // matnsiz savol yaroqsiz (AI rasm yaratmaydi)

    const points =
      typeof raw.points === "number" && raw.points >= 0 ? raw.points : 1;

    if (type === "open") {
      result.push({ type: "open", text, points, options: [] });
      continue;
    }

    // standard
    const rawOptions = Array.isArray(raw.options) ? raw.options : [];
    const options = rawOptions
      .map((opt) => ({
        text: typeof opt?.text === "string" ? opt.text.trim() : "",
        isCorrect: Boolean(opt?.isCorrect),
      }))
      .filter((opt) => opt.text.length > 0);

    if (options.length < 2) continue; // kamida 2 variant kerak

    // Aynan bitta to'g'ri variant bo'lishini ta'minlash
    const correctCount = options.filter((o) => o.isCorrect).length;
    if (correctCount === 0) {
      options[0].isCorrect = true;
    } else if (correctCount > 1) {
      let seen = false;
      for (const o of options) {
        if (o.isCorrect && !seen) {
          seen = true;
        } else {
          o.isCorrect = false;
        }
      }
    }

    result.push({ type: "standard", text, points, options: options.slice(0, 99) });
  }

  // requestedType "open" bo'lsa ham faqat yaroqli savollarni qaytaramiz
  return result;
}

async function _requestQuestions(messages, type) {
  _assertConfigured();

  /**
   * ⚠️ MODEL VA ZAXIRA BU YERDA TANLANMAYDI — `aiProvider.service.js` da.
   * Asosiy provayder yiqilsa, ayni so'rov zaxiraga ketadi va foydalanuvchi
   * buni sezmaydi: u faqat savollarini oladi.
   */
  let result;
  try {
    result = await aiProvider.createJsonCompletion(
      { messages, temperature: 0.7 },
      { label: "QuestionGen" },
    );
  } catch (error) {
    logger.error(`AI generatsiya xatosi: ${error.message}`);
    throw new BadRequestError(
      "AI savol generatsiya qila olmadi. Keyinroq qayta urinib ko'ring.",
    );
  }

  if (!result) {
    throw new BadRequestError("AI noto'g'ri formatda javob qaytardi.");
  }

  return _normalizeAndValidate(result.data?.questions, type);
}

/**
 * Validatsiyadan keyin kerakli songa yetguncha AI'dan to'ldirib so'raydi.
 * Takror savollar (matn bo'yicha) chiqarib tashlanadi, oxirida aniq target taga kesiladi.
 * @param {object} params
 * @param {(remaining:number)=>Array} params.buildMessages Qolgan miqdor uchun messages quruvchi.
 * @param {number} params.target Kerakli savollar soni.
 * @param {string} params.type Savol turi.
 * @returns {Promise<Array>} Yig'ilgan savollar (<= target).
 */
async function _collectQuestions({ buildMessages, target, type }) {
  const collected = [];
  const seen = new Set();

  for (let i = 0; i < MAX_GEN_ATTEMPTS && collected.length < target; i++) {
    const remaining = target - collected.length;
    const batch = await _requestQuestions(buildMessages(remaining), type);
    for (const q of batch) {
      const key = (q.text || "").trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      collected.push(q);
      if (collected.length >= target) break;
    }
  }

  return collected.slice(0, target);
}

async function generateFromPrompt({ prompt, count, difficulty, type }) {
  const target = _clampCount(count);
  return _collectQuestions({
    target,
    type,
    buildMessages: (remaining) => [
      { role: "system", content: _buildSystemPrompt({ count: remaining, difficulty, type }) },
      { role: "user", content: _buildUserText({ prompt }) },
    ],
  });
}

async function generateFromImages({
  images,
  prompt,
  count,
  difficulty,
  type,
}) {
  const target = _clampCount(count);

  // Rasmlarni bir marta base64 ga aylantiramiz (har urinishda qayta ishlatiladi)
  const imageParts = [];
  for (const img of images || []) {
    if (!img?.buffer) continue;
    const base64 = img.buffer.toString("base64");
    imageParts.push({
      type: "image_url",
      image_url: { url: `data:${img.mimeType};base64,${base64}` },
    });
  }

  return _collectQuestions({
    target,
    type,
    buildMessages: (remaining) => [
      { role: "system", content: _buildSystemPrompt({ count: remaining, difficulty, type }) },
      {
        role: "user",
        content: [
          { type: "text", text: _buildUserText({ prompt }) },
          ...imageParts,
        ],
      },
    ],
  });
}
function isAiEnabled() {
  // ⚠️ Zaxira provayder ham yetadi — asosiysi bo'lmasa ham AI ishlaydi.
  return aiProvider.isConfigured();
}

module.exports = {
  generateFromPrompt,
  generateFromImages,
  isAiEnabled,
};
