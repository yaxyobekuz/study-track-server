/**
 * Environment Variables Validation & Centralized Config
 *
 * Server ishga tushishidan oldin barcha kerakli environment variables'lar
 * mavjudligini tekshiradi va markazlashtirilgan config object export qiladi.
 *
 * MUHIM: Bu fayl logger init bo'lishidan oldin ishlaydi,
 * shuning uchun faqat console.log ishlatiladi.
 */

const requiredEnvVars = ["DATABASE_URL", "JWT_SECRET"];

const optionalEnvVars = {
  PORT: 5000,
  NODE_ENV: "development",
  JWT_EXPIRES_IN: "30d",
  LOG_LEVEL: "info",
  DO_REGION: "fra1",
  MAX_UPLOAD_FILE_SIZE_MB: 20,
  // Filiallashtirish
  PLATFORM_SCHEMA: "platform",
  BRANCH_SCHEMA_PREFIX: "br_",
  BRANCH_CONNECTION_LIMIT: 5,
  PLATFORM_CONNECTION_LIMIT: 5,
  DB_CONNECTION_BUDGET: 25,
  DB_POOL_TIMEOUT: 20,
  // Istoriyalar va chat
  SOCIAL_MEDIA_PREFIX: "social",
  SOCIAL_SIGNED_URL_TTL_SEC: 3600,
  STORY_DAILY_LIMIT: 3,
};

/**
 * Ulanish satrining `schema` parametrini almashtiradi.
 *
 * `helpers/schemaUrl.helpers.js` dagi `buildSchemaUrl` bilan bir xil ish
 * qiladi, lekin bu fayl LOGGER'DAN ham, `utils/errors.js` dan ham OLDIN
 * yuklanadi (izohga qarang) — shuning uchun bu yerda mustaqil, tashqi
 * bog'liqliksiz nusxa turadi.
 */
const withSchema = (url, schema) => {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    parsed.searchParams.set("schema", schema);
    return parsed.toString();
  } catch {
    return undefined; // noto'g'ri URL — validateEnv baribir xato beradi
  }
};

/**
 * Environment variables'larni tekshiradi
 * @throws {Error} Agar majburiy environment variable yo'q bo'lsa
 */
const validateEnv = () => {
  const missingVars = [];

  // Majburiy variables'larni tekshirish
  requiredEnvVars.forEach((varName) => {
    if (!process.env[varName]) {
      missingVars.push(varName);
    }
  });

  if (missingVars.length > 0) {
    throw new Error(
      `Quyidagi environment variables kiritilmagan: ${missingVars.join(", ")}\n` +
        `Iltimos, .env faylida ushbu qiymatlarni to'ldiring.`,
    );
  }

  // Optional variables uchun default qiymatlarni belgilash
  Object.entries(optionalEnvVars).forEach(([key, defaultValue]) => {
    if (!process.env[key]) {
      process.env[key] = String(defaultValue);
      console.log(
        `${key} environment variable kiritilmagan. Default qiymat ishlatilmoqda: ${defaultValue}`,
      );
    }
  });

  // PLATFORM_DATABASE_URL — `DATABASE_URL` dan hosila. `process.env` ga ham
  // yoziladi, chunki uni IKKI iste'molchi o'qiydi: platforma client'i (bu
  // yerdan) va `prisma migrate deploy` child-process'i (env orqali — filial
  // ochilganda va `npm run branch:migrate` da).
  if (!process.env.PLATFORM_DATABASE_URL) {
    const derived = withSchema(process.env.DATABASE_URL, process.env.PLATFORM_SCHEMA);
    if (!derived) {
      throw new Error(
        "PLATFORM_DATABASE_URL hosil qilinmadi: DATABASE_URL noto'g'ri formatda",
      );
    }
    process.env.PLATFORM_DATABASE_URL = derived;
    console.log(
      `PLATFORM_DATABASE_URL kiritilmagan. DATABASE_URL dan hosil qilindi (schema=${process.env.PLATFORM_SCHEMA})`,
    );
  }

  console.log("Environment variables tekshirildi");
};

/**
 * Markazlashtirilgan config object
 * Barcha env var'lar shu yerdan olinadi - boshqa fayllar process.env ishlatmasligi kerak
 */
const config = {
  // Server
  port: parseInt(process.env.PORT, 10) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  isProduction: (process.env.NODE_ENV || "development") === "production",
  isDevelopment: (process.env.NODE_ENV || "development") === "development",
  isTest: (process.env.NODE_ENV || "development") === "test",

  // Database (PostgreSQL — Prisma)
  // `DATABASE_URL` — BAZAGA ulanish satri. Filial u yerdagi `schema`
  // parametri bilan tanlanadi (helpers/schemaUrl.helpers.js), shuning uchun
  // yangi filial yangi ulanish satri, parol yoki zaxira nusxa TALAB QILMAYDI.
  databaseUrl: process.env.DATABASE_URL,

  // Filiallashtirish
  platformSchema: process.env.PLATFORM_SCHEMA || "platform",
  platformDatabaseUrl:
    process.env.PLATFORM_DATABASE_URL ||
    withSchema(process.env.DATABASE_URL, process.env.PLATFORM_SCHEMA || "platform"),
  branchSchemaPrefix: process.env.BRANCH_SCHEMA_PREFIX || "br_",
  // Har filial client'ining pool hajmi. Prisma standarti (CPU×2+1) o'n
  // filialda Postgres `max_connections` ini yeb qo'yardi.
  branchConnectionLimit: parseInt(process.env.BRANCH_CONNECTION_LIMIT, 10) || 5,
  // Platforma client'ining pool hajmi — SHU YERDA ham cheklanadi, chunki
  // uning ulanish satri `buildSchemaUrl` dan o'tmaydi va filial cheklovi
  // unga tegmaydi (`config/platformPrisma.js` izohiga qarang). Platforma
  // faqat kataloglarni o'qiydi, shuning uchun filial bilan bir xil kichik
  // pool yetarli.
  platformConnectionLimit: parseInt(process.env.PLATFORM_CONNECTION_LIMIT, 10) || 5,
  // ⚠️ BU JARAYON OLA OLADIGAN JAMI ULANISH. Filial cheklovining o'zi
  // yetarli EMAS: u HAR BIR client uchun amal qiladi, jami esa filiallar
  // soniga ko'payib ketadi (6 filial × 5 + platforma 5 = 35). Rolda
  // `rolconnlimit = 100` va bazaga bir nechta nusxa ulanadi (prod, dev,
  // pgAdmin) — shuning uchun chegara filialga emas, JARAYONGA qo'yiladi:
  // `branchRegistry` budjetni ochiq filiallarga bo'lib beradi.
  dbConnectionBudget: parseInt(process.env.DB_CONNECTION_BUDGET, 10) || 25,
  // Pool bo'shashini kutish (sekund). Prisma standarti 10 — og'ir
  // hisobotda yetmay "Timed out fetching a new connection" beradi.
  dbPoolTimeout: parseInt(process.env.DB_POOL_TIMEOUT, 10) || 20,

  // JWT
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "30d",

  // Logging
  logLevel: process.env.LOG_LEVEL || "info",

  // DigitalOcean Spaces
  doEndpoint: process.env.DO_ENDPOINT || "",
  doRegion: process.env.DO_REGION || "fra1",
  doAccessKey: process.env.DO_ACCESS_KEY,
  doSecretKey: process.env.DO_SECRET_KEY,
  doBucketName: process.env.DO_BUCKET_NAME,
  doBucketPublicBaseUrl: process.env.DO_BUCKET_PUBLIC_BASE_URL,

  // Upload
  maxUploadFileSizeMb: parseInt(process.env.MAX_UPLOAD_FILE_SIZE_MB, 10) || 30,
  // ⚠️ BITTA SO'ROVNING UMUMIY CHEGARASI (fayl hajmidan ALOHIDA).
  // Multer fayllarni XOTIRADA ushlaydi (`memoryStorage`), ya'ni bitta
  // so'rovda 10 ta 30 MB lik fayl 300 MB operativ xotira degani. Umumiy
  // chegara bo'lmasa, bir nechta parallel yuklash serverni yiqitardi.
  //
  // ⚠️ Bu son proksidagi `client_max_body_size` dan OSHMASLIGI kerak: aks
  // holda so'rovni tarmoq uzadi va brauzer buni "CORS xatosi" deb
  // ko'rsatadi (rad etilgan javobda CORS sarlavhalari bo'lmaydi).
  maxUploadRequestMb: parseInt(process.env.MAX_UPLOAD_REQUEST_MB, 10) || 100,

  // Telegram
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN,
  // O'quvchi paneli (Telegram WebApp) public URL - bot tugmalari uchun
  studentWebappUrl: process.env.STUDENT_WEBAPP_URL || "http://localhost:3000",

  // AI (OpenAI) - savol generatsiyasi uchun (ixtiyoriy)
  openaiApiKey: process.env.OPENAI_API_KEY,
  openaiModel: process.env.OPENAI_MODEL || "gpt-4o-mini",
  // Asosiy provayderning manzili. Bo'sh bo'lsa SDK o'z sukutini oladi
  // (api.openai.com) — mahalliy proksi orqali ishlashi uchun ochib qo'yilgan.
  openaiBaseUrl: process.env.OPENAI_BASE_URL || "",
  aiMaxQuestionsPerRequest:
    parseInt(process.env.AI_MAX_QUESTIONS_PER_REQUEST, 10) || 20,

  // ── AI ZAXIRA PROVAYDERI ────────────────────────────────
  // Asosiy provayder javob bermasa (tarmoq, limit, kalit muddati, 5xx),
  // AYNI so'rov shu manzilga yuboriladi. Foydalanuvchi buni BILMAYDI:
  // javob shakli bir xil, hech qanday "zaxiraga o'tdik" xabari yo'q.
  // Mantig'i — `services/aiProvider.service.js`.
  //
  // ⚠️ KALIT SUKUT BO'YICHA YOZILMAYDI: manzil va model nomi sir emas,
  // kalit esa faqat `.env` dan keladi. Kalit bo'lmasa zaxira o'chiq va
  // tizim avvalgidek faqat asosiy provayder bilan ishlaydi.
  aiFallbackBaseUrl:
    process.env.AI_FALLBACK_BASE_URL || "https://api.vircity.uz/v1",
  aiFallbackApiKey: process.env.AI_FALLBACK_API_KEY || "",
  aiFallbackModel: process.env.AI_FALLBACK_MODEL || "qwen3.5:122b",
  // ⚠️ Zaxira TEZ bo'lishi kerak: u allaqachon birinchi urinish
  // yiqilgandan keyin chaqirilyapti va foydalanuvchi kutib turibdi.
  aiFallbackTimeoutMs:
    parseInt(process.env.AI_FALLBACK_TIMEOUT_MS, 10) || 45000,
  aiPrimaryTimeoutMs:
    parseInt(process.env.AI_PRIMARY_TIMEOUT_MS, 10) || 60000,

  // Fikrlovchi modellar (gpt-5.x) uchun mulohaza darajasi: minimal | low |
  // medium | high. Sukut "low" — fikrlash pullik chiquvchi token, diagnostika
  // matnlari esa chuqur mulohaza talab qilmaydi. Bo'sh qatorda yuborilmaydi.
  aiReasoningEffort: process.env.AI_REASONING_EFFORT ?? "low",

  // AI xarajati hisobotidagi narxlar (`services/aiUsage.service.js`):
  // JSON, model prefiksi → 1 mln token uchun USD [kirish, chiqish], masalan
  // {"gpt-4o-mini":[0.15,0.6]}. Sukut narxlarni to'ldiradi/almashtiradi.
  // ⚠️ Buzuq JSON serverni YIQITMAYDI — sukut narxlar qoladi.
  aiPrices: (() => {
    if (!process.env.AI_PRICES) return {};
    try {
      const parsed = JSON.parse(process.env.AI_PRICES);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      console.warn("[env] AI_PRICES — JSON emas, sukut narxlar ishlatiladi");
      return {};
    }
  })(),

  // Firebase Cloud Messaging — mobil ilovaga push (ixtiyoriy).
  // Service account JSON'ining base64 ko'rinishi: fayl diskda turmaydi va
  // ko'p qatorli `private_key` .env ni buzmaydi. Bo'sh bo'lsa push o'chiq,
  // server normal ishlaydi.
  firebaseServiceAccountBase64: process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || "",
  // Ovozsiz "ping" bilan o'chirilgan ilovalarni aniqlash (`pushTokenProbe.job.js`).
  // ⚠️ Faqat mobil ilovaning `data.type = "ping"` ni jimgina e'tiborsiz
  // qoldiradigan versiyasi chiqqach `true` qilinadi — undan oldin eski
  // ilova ping'ni noma'lum xabar sifatida ko'rsatishi mumkin.
  pushTokenProbeEnabled: process.env.PUSH_TOKEN_PROBE_ENABLED === "true",

  // Ota-ona nazorati — PIN hash'i (PBKDF2-HMAC-SHA256) iteratsiyalari.
  // ⚠️ Yangi PIN'larga ta'sir qiladi: har hash o'z iteratsiyasini qatorda
  // saqlaydi (`pinIterations`), shuning uchun eski PIN'lar tekshirilaveradi.
  // Chegara 10 000..1 000 000: pastrog'i hash'ni oflayn terishni osonlashtiradi,
  // balandrog'i esa telefonda PIN tekshiruvini sekinlashtiradi.
  parentalPinIterations: Math.min(
    1000000,
    Math.max(10000, parseInt(process.env.PARENTAL_PIN_ITERATIONS, 10) || 100000),
  ),
  // PIN'ning SHIFRLANGAN nusxasi uchun kalit (AES-256-GCM, 32 bayt: 64 hex
  // yoki base64). Bo'sh — PIN'lar shifrlanmaydi va ko'ruvchida "noma'lum"
  // bo'ladi (server baribir ishlaydi). ⚠️ Kalit almashsa eski nusxalar
  // ochilmaydi — ota-ona PIN'ni bir marta almashtirguncha "noma'lum".
  parentalPinVaultKey: process.env.PARENTAL_PIN_VAULT_KEY || "",
  // PM2 nusxa raqami (cluster rejimida 0, 1, 2…). Cron joblar FAQAT 0-nusxada
  // (yoki o'zgaruvchi yo'q bo'lsa — bitta jarayon) ishga tushadi (`index.js`).
  appInstance: process.env.NODE_APP_INSTANCE ?? null,
  isPrimaryInstance: [undefined, "", "0"].includes(process.env.NODE_APP_INSTANCE),
  // PIN bilan olinadigan boshqaruv tokenining umri (daqiqa), 1..60.
  parentalTokenTtlMin: Math.min(
    60,
    Math.max(1, parseInt(process.env.PARENTAL_TOKEN_TTL_MIN, 10) || 15),
  ),

  // ── ISTORIYALAR VA CHAT ──────────────────────────────────────────
  // Spaces ichidagi papka: `social/{userId}/{yyyy}/{mm}/{id}.{ext}`.
  socialMediaPrefix: process.env.SOCIAL_MEDIA_PREFIX || "social",
  // ⚠️ IMZOLANGAN GET HAVOLASINING UMRI (sekund). Media bucket ichida
  // YOPIQ, ya'ni har javobda yangi imzolangan havola beriladi. Ilova
  // keshni URL bo'yicha emas, `mediaId` bo'yicha saqlaydi — aks holda
  // har soatda o'sha rasmni qaytadan yuklab olardi (`docs/social-api.md`).
  // Chegara 60..86400: juda qisqasi lenta ochilgandan keyin rasmni
  // o'ldiradi, juda uzuni esa tarqatilgan havolani kunlab tirik qoldiradi.
  socialSignedUrlTtlSec: Math.min(
    86400,
    Math.max(60, parseInt(process.env.SOCIAL_SIGNED_URL_TTL_SEC, 10) || 3600),
  ),
  // Bir xodim bir KUNDA (Toshkent kalendar kuni) qo'yadigan istoriya soni.
  // ⚠️ O'chirilgani ham hisoblanadi — izoh `story.service.js` da.
  storyDailyLimit: Math.min(
    20,
    Math.max(1, parseInt(process.env.STORY_DAILY_LIMIT, 10) || 3),
  ),
  // PILOT: faqat shu filiallarda yoqiladi (bo'sh → HAMMASIDA).
  // ⚠️ Istoriya butun tarmoqqa ko'rinadi, shuning uchun bu ro'yxat
  // KO'RISHNI emas, bo'limning OCHIQLIGINI hal qiladi: ro'yxatdan
  // tashqaridagi filialga kirgan odamga `/api/social/*` va `/api/chat/*`
  // 403 qaytaradi.
  socialEnabledBranches: process.env.SOCIAL_ENABLED_BRANCHES
    ? process.env.SOCIAL_ENABLED_BRANCHES.split(",").map((s) => s.trim()).filter(Boolean)
    : [],
  // Socket.IO bir nechta nusxada ishlasa (PM2 cluster) — Redis adapter.
  // ⚠️ Bo'sh bo'lsa bitta nusxa rejimi: onlayn holat xotirada yuritiladi.
  // Ikki nusxa bo'lib, REDIS_URL berilmasa, bir nusxadagi xabar boshqa
  // nusxaga ulangan odamga YETMAYDI — shuning uchun server ogohlantiradi.
  redisUrl: process.env.REDIS_URL || "",

  // Message queue
  messageRateLimitMs: parseInt(process.env.MESSAGE_RATE_LIMIT_MS, 10) || 1000,

  // Grade
  enableScheduleTimeValidation: process.env.ENABLE_SCHEDULE_TIME_VALIDATION === "true",

  // CORS
  corsOrigins: process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(",").map((s) => s.trim())
    : [],

  // Default owner
  defaultOwnerUsername: process.env.DEFAULT_OWNER_USERNAME || "admin",
  defaultOwnerPassword: process.env.DEFAULT_OWNER_PASSWORD || "admin123",
  defaultOwnerFirstname: process.env.DEFAULT_OWNER_FIRSTNAME || "Administrator",
  defaultOwnerLastname: process.env.DEFAULT_OWNER_LASTNAME,
};

module.exports = { validateEnv, config };
