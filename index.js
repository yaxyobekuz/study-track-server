// Load environment variables
require("dotenv").config();

// ⚠️ TARMOQ SOZLAMASI — HAR QANDAY HTTP MIJOZIDAN OLDIN.
// IPv6 yo'li yo'q serverda Node sukut bo'yicha IPv4 ulanishiga atigi
// 250 ms beradi va undan keyin yiqilgan IPv6 ga o'tadi: natijada
// `api.openai.com` ga har so'rov `ETIMEDOUT` bo'lardi. Izohi —
// `src/config/network.config.js`.
require("./src/config/network.config").applyNetworkDefaults();

// Validate environment variables
const { validateEnv, config } = require("./src/config/env.config");
validateEnv();

// Logger
const logger = require("./src/utils/logger");

// Express
const express = require("express");

// Security middleware
const cors = require("cors");
const helmet = require("helmet");
const xss = require("xss-clean");
const rateLimit = require("express-rate-limit");

// Routes
const routes = require("./src/routes");

// Swagger UI (o'qituvchi paneli API hujjati)
const swaggerUi = require("swagger-ui-express");
const teacherApiSpec = require("./src/docs/teacherSwagger");
// ⚠️ ALOHIDA SPETSIFIKATSIYA, `teacherApiSpec` ga qo'shilmagan: u yerda
// "faqat o'qituvchi ko'radigan endpointlar" degan aniq qamrov bor, istoriya
// va chatda esa xodim, o'quvchi va moderator yo'llari aralash.
const socialApiSpec = require("./src/docs/socialSwagger");

// Database connection
const connectDB = require("./src/config/database");

// Middlewares
const { errorHandler, notFound } = require("./src/middleware/error.middleware");
const { aggregateDispatch } = require("./src/middleware/aggregate.middleware");
const requestLogger = require("./src/middleware/requestLogger.middleware");

// Initialization utilities
const initOwner = require("./src/utils/initOwner");
const initRoles = require("./src/utils/initRoles");

// Yopilishda baza ulanishlarini kutish muhlati.
const SHUTDOWN_TIMEOUT_MS = 10_000;

// Cron jobs
const { startWeeklyStatsCron } = require("./src/jobs/weeklystats.job");
const { startAcademicInsightCron } = require("./src/jobs/academicInsight.job");
const { startGradeAnalysisCron } = require("./src/jobs/gradeAnalysis.job");
const { startDailyCoinCron } = require("./src/jobs/coinDaily.job");
const { startTaskPenaltyCron } = require("./src/jobs/taskPenalty.job");
const { startTaskScheduleCron } = require("./src/jobs/taskSchedule.job");
const { startAttendanceAbsentCron } = require("./src/jobs/attendanceAbsent.job");
const { startStudentAttendanceAbsentCron } = require("./src/jobs/studentAttendanceAbsent.job");
const { startGradePenaltyCron } = require("./src/jobs/gradePenalty.job");
const { startTestSessionExpiryCron } = require("./src/jobs/testSessionExpiry.job");
const {
  startDiagnosticExpiryCron,
  startDiagnosticScheduleCron,
  startDiagnosticInsightCron,
  startSubjectBookRecoveryCron,
} = require("./src/jobs/diagnostic.job");
const { startSeasonStatusCron } = require("./src/jobs/seasonStatus.job");
const { startPremiumExpiryCron } = require("./src/jobs/premiumExpiry.job");
const { startBirthdayGreetingCron } = require("./src/jobs/birthdayGreeting.job");
const { startInvoiceGenerationCron } = require("./src/jobs/invoiceGeneration.job");
const { runPayrollLegacyCleanup } = require("./src/jobs/payrollLegacyCleanup.job");
const { startFinanceReconcileCron } = require("./src/jobs/financeReconcile.job");
const { startInventoryReconcileCron } = require("./src/jobs/inventoryReconcile.job");
const {
  startInventoryCheckReminderCron,
} = require("./src/jobs/inventoryCheckReminder.job");
const {
  startChangelogNotificationCron,
} = require("./src/jobs/changelogNotification.job");
const { startSecuritySweepCron } = require("./src/jobs/securitySweep.job");
// FACE ID — kirish eshigidagi kamera kadrlarini muddatdan keyin o'chiradi
// (jurnal qatori qoladi, faqat rasm ketadi — job izohiga qarang)
const { startFaceSnapshotSweepCron } = require("./src/jobs/faceSnapshotSweep.job");
const { startPushTokenProbeCron } = require("./src/jobs/pushTokenProbe.job");
const { startScheduleSheetSyncCron } = require("./src/jobs/scheduleSheetSync.job");
const { startDeviceSweepCron } = require("./src/jobs/deviceSweep.job");
const { startParentalWatchdogCron } = require("./src/jobs/parentalWatchdog.job");
const { startScheduleRemovalCron } = require("./src/jobs/scheduleRemoval.job");
const { startGroupSignalCron } = require("./src/jobs/groupSignal.job");
// Istoriyalar: o'chirilgan istoriyalarning media'si, yetim fayllar va
// layk bildirishnomalari paketi
const { startSocialSweepCrons } = require("./src/jobs/socialSweep.job");
// Sinf guruhlari: a'zolikni filial ma'lumoti bilan solishtirish
const { startClassChatSyncCron } = require("./src/jobs/classChatSync.job");
const { startNetworkChatSyncCron } = require("./src/jobs/networkChatSync.job");
const { startParentMessageReminderCron } = require("./src/jobs/parentMessage.job");

// ================================

// Initialize app
const app = express();

// Trust proxy
app.set("trust proxy", 1);

// Swagger UI — helmet'dan OLDIN ulanadi (CSP inline skriptlarni bloklamasligi uchun)
// O'qituvchi paneli API hujjati: http://localhost:<PORT>/api-docs
// ISTORIYALAR VA CHAT API hujjati: http://localhost:<PORT>/api-docs/social
//
// ⚠️ ANIQROQ YO'L BIRINCHI MOUNT QILINADI. `app.use("/api-docs", …)`
// PREFIKS bo'yicha mos keladi, ya'ni u `/api-docs/social` ni ham ushlab
// olardi va ikkinchi hujjat HECH QACHON ochilmasdi (o'qituvchi hujjati
// chiqib turardi).
//
// ⚠️ `swaggerUi.serve` o'rniga `serveFiles(spec)`: `serve` statik
// resurslarni BIR MARTA, birinchi mount'ga bog'laydi — ikkinchi hujjat
// o'z `swagger-ui-init.js` ini olishi uchun o'ziga xos fayllar kerak.
app.use(
  "/api-docs/social",
  swaggerUi.serveFiles(socialApiSpec, {}),
  swaggerUi.setup(socialApiSpec, {
    customSiteTitle: "Study-Track — Istoriyalar va Chat",
    swaggerOptions: { persistAuthorization: true },
  }),
);

app.use(
  "/api-docs",
  swaggerUi.serve,
  swaggerUi.setup(teacherApiSpec, {
    customSiteTitle: "Study-Track — O'qituvchi API",
    swaggerOptions: { persistAuthorization: true },
  }),
);

// Security middleware
app.use(helmet());

// ⚠️ `Content-Disposition` OCHIQ QILINADI. Panellar API bilan BOSHQA
// domenda turadi (student.studytrack.uz → mbsi-api.studytrack.uz) va
// brauzer bunday javobda "xavfsiz ro'yxat"dan tashqari sarlavhalarni
// JavaScript'dan YASHIRADI. Natijada server fayl nomini yuborsa ham,
// panel uni o'qiy olmasdi va har bir Excel hisobot "hisobot.xlsx" bo'lib
// yuklanardi — ikkinchisi "hisobot (1).xlsx", uchinchisi "(2)"...
// Sarlavha allaqachon yuboriladi; bu faqat uni o'qishga ruxsat beradi.
const CORS_EXPOSED_HEADERS = ["Content-Disposition"];
app.use(
  cors(
    config.corsOrigins.length > 0
      ? {
          origin: config.corsOrigins,
          credentials: true,
          exposedHeaders: CORS_EXPOSED_HEADERS,
        }
      : { exposedHeaders: CORS_EXPOSED_HEADERS },
  ),
);
// ⚠️ TANA PARSERI `xss()` DAN OLDIN. `xss-clean` middleware'i
// `if (req.body) req.body = clean(req.body)` shaklida ishlaydi —
// tana hali parse qilinmagan bo'lsa, u faqat `req.query` va
// `req.params` ni tozalab, TANANI umuman ko'rmasdi. Ya'ni butun
// tizim bo'ylab POST/PUT tanalari sanitizatsiyadan o'tmagan edi.
//
// ⚠️ Limiterdan OLDIN ham turadi va bu ataylab: 429 qaytganda ham
// xavfsizlik jurnaliga `username` yozilishi kerak. Tana hajmi
// `express.json()` ning standart 100kb chegarasi bilan cheklangan,
// shuning uchun bu qo'shimcha yuk ahamiyatsiz.
//
// ⚠️ OTA-ONA NAZORATI — bolaning telefoni katta paket yuboradi: ilovalar
// ro'yxati ikonkalari bilan (500 ta, har biri ≤ 20 KB PNG base64), kunlik
// statistika (1000 qator, iOS tokeni 2 KB gacha). Standart 100 KB ularga
// sig'masdi. Shu yo'llarning tanasi bu yerda O'QILMAYDI — uni
// `parental.routes.js` AUTENTIFIKATSIYADAN KEYIN kattaroq chegara bilan
// o'qiydi (va `xss()` ni o'zi qo'llaydi). Aks holda 10 MB lik tana
// tokensiz so'rovda ham xotiraga olinardi.
const jsonParser = express.json();
// `i` — Express yo'llari registrga sezgir emas (`/api/Parental/...` ham o'sha router)
const PARENTAL_DEVICE_PATH = /^\/api\/parental\/device(\/|$)/i;
app.use((req, res, next) =>
  PARENTAL_DEVICE_PATH.test(req.path) ? next() : jsonParser(req, res, next),
);
app.use(express.urlencoded({ extended: true }));

app.use(xss());

// LOKAL DEV: Spaces kalitlari yo'q/dummy bo'lsa fayllar diskka yozilgan —
// ularni server o'zi tarqatadi. Produksiyada (haqiqiy kalitlar bilan) bu
// blok yoqilmaydi — "uploads/ produksiyada tarqatilmaydi" qoidasi kuchda.
const fileStorage = require("./src/services/fileStorage.service");
if (fileStorage.isLocalStorage) {
  app.use(
    "/uploads",
    express.static(fileStorage.LOCAL_UPLOADS_DIR, {
      // helmet CORP=same-origin admin (5173) dan rasm/pdf ochishni bloklaydi
      setHeaders: (res) =>
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin"),
    }),
  );
}

// Rate limiting
const limiter = rateLimit({
  max: 100,
  windowMs: 1 * 60 * 1000,
  message: { message: "Juda ko'p so'rov yuborildi, iltimos biroz kuting." },
});
app.use("/api", limiter);

// Stricter rate limit for login (brute force protection)
//
// ⚠️ `handler` MAJBURIY: limiter 429 qaytarganda so'rov CONTROLLERGA
// yetib bormaydi, ya'ni o'sha urinishlar xavfsizlik jurnaliga tushmasdi
// — va aynan hujum eng qizigan paytda jurnal "jim" bo'lib qolardi.
const loginLimiter = rateLimit({
  max: 10,
  windowMs: 15 * 60 * 1000,
  message: {
    message: "Juda ko'p urinish. 15 daqiqadan so'ng qayta urinib ko'ring.",
  },
  handler: (req, res) => {
    const securityService = require("./src/services/security.service");
    const { clientInfo } = require("./src/helpers/request.helpers");

    securityService.recordAttempt({
      username: String(req.body?.username || "").slice(0, 120),
      success: false,
      reason: "rate_limited",
      client: clientInfo(req),
    });

    res.status(429).json({
      success: false,
      message: "Juda ko'p urinish. 15 daqiqadan so'ng qayta urinib ko'ring.",
    });
  },
});
// ⚠️ `app.post`, `app.use` EMAS: `app.use` PREFIKS bo'yicha mos keladi,
// ya'ni `/api/auth/login/branch` (filial tanlash — login'ning ikkinchi
// qadami) ham shu 10 urinishlik hisobga tushardi. Ko'p filialli xodim
// har kirishda IKKI so'rov yuboradi, demak limiti ikki barobar tez
// tugardi; jurnalga esa `username` siz "rate_limited" qatori yozilardi
// (tanlov so'rovida username yo'q).
app.post("/api/auth/login", loginLimiter);

// FILIAL TANLASH — o'z limiti.
//
// Bu qadam brute-force nishoni EMAS: hakam — imzolangan tanlov tokeni,
// uni taxmin qilib bo'lmaydi. Shuning uchun chegara login'dan yumshoq,
// lekin cheksiz ham emas (bitta tanlov bir necha urinishga arziydi:
// odam adashib boshqa filialni bosishi mumkin).
const branchSelectLimiter = rateLimit({
  max: 30,
  windowMs: 15 * 60 * 1000,
  message: {
    message: "Juda ko'p urinish. 15 daqiqadan so'ng qayta urinib ko'ring.",
  },
});
app.post("/api/auth/login/branch", branchSelectLimiter);

// Request logger (har bir so'rovni log qiladi)
app.use(requestLogger);

// Routes
//
// ⚠️ UMUMIY KO'RINISH (`scope: "all"` tokeni) uchun router TO'G'RIDAN-TO'G'RI
// emas, dispatcher ORQALI chaqiriladi: u so'rovni har filialda alohida
// bajaradi va javoblarni birlashtiradi (`middleware/aggregate.middleware.js`).
// Oddiy token bilan kelgan so'rov esa avvalgidek, bitta `if` dan keyin
// to'g'ridan-to'g'ri router'ga tushadi — mavjud yo'lda hech narsa
// o'zgarmaydi.
app.use("/api", aggregateDispatch(routes));

// Error handling
app.use(notFound);
app.use(errorHandler);

/**
 * Server va barcha async tizimlarni ketma-ket ishga tushiradi
 * DB ulanish → Owner init → Roles init → Cron jobs → HTTP server
 */
const bootstrap = async () => {
  // `connectDB` platformaga ulanadi, filiallar reyestrini o'qiydi va har bir
  // filial schema'sida migratsiyalar qo'llanganini tekshiradi.
  await connectDB();

  // TARTIB: avval rollar (platformada), keyin owner — `initOwner` yangi
  // foydalanuvchiga rolning boshlang'ich ruxsatlarini beradi.
  await initRoles();

  const branchService = require("./src/services/branch.service");
  const defaultBranch = await branchService.getDefaultBranch();
  await initOwner(defaultBranch);

  // Cron job'larni faqat DB ulanganidan keyin ishga tushirish
  //
  // ⚠️ FAQAT BITTA NUSXADA (PM2 cluster / bir nechta jarayon): har nusxa
  // hamma jobni ishga tushirsa layk push'i, jarima, hisob-faktura N marta
  // takrorlanardi. Bitta nusxada (fork) `NODE_APP_INSTANCE` yo'q yoki "0" —
  // xatti-harakat o'zgarmaydi (`config.isPrimaryInstance`).
  if (config.isPrimaryInstance) {
    startWeeklyStatsCron();
    startAcademicInsightCron();
    startGradeAnalysisCron();
    startDailyCoinCron();
    await startTaskPenaltyCron();
    startTaskScheduleCron();
    await startAttendanceAbsentCron();
    await startStudentAttendanceAbsentCron();
    startGradePenaltyCron();
    startTestSessionExpiryCron();
    // Diagnostika: ochiq qolgan urinishlarni yopish + navbatdagi AI tahlili
    startDiagnosticExpiryCron();
    startDiagnosticScheduleCron();
    startDiagnosticInsightCron();
    startSubjectBookRecoveryCron();
    startSeasonStatusCron();
    startPremiumExpiryCron();
    startInvoiceGenerationCron();
    startFinanceReconcileCron();
    startInventoryReconcileCron();
    startInventoryCheckReminderCron();
    startChangelogNotificationCron();
    startSecuritySweepCron();
    startFaceSnapshotSweepCron();
    // O'chirilgan mobil ilovalar seansini yopish (PUSH_TOKEN_PROBE_ENABLED bilan)
    startPushTokenProbeCron();
    // Dars jadvali: Google Sheets manbasini avtomatik tekshirish (faqat sheet rejimida)
    startScheduleSheetSyncCron();
    // Qurilma nazorati: muddati o'tgan ochishlar/kodlar va eski ekran vaqti hisoboti
    startDeviceSweepCron();
    // Ota-ona nazorati: jim qurilma, muddati o'tgan so'rov/blok va eski statistika
    startParentalWatchdogCron();
    // Filiallararo ko'chirish: ko'chgan sinfning jadvalini keyingi oy boshida
    // manbadan olib tashlash (oy o'rtasida o'chirish o'tilgan darslarni
    // o'qituvchi oyligidan olib tashlardi)
    startScheduleRemovalCron();
    // Guruh kuzatuvi: rasmiy Telegram guruhlaridan kelgan xabarlarni AI bilan
    // tahlil qilib, shikoyat/taklif/savolni "Guruh signallari" tabiga chiqaradi
    startGroupSignalCron();
    // Istoriyalar: o'chirilganlarning media'si (04:30), yetim fayllar (har
    // soat) va layk bildirishnomalari paketi (har 10 daqiqa)
    startSocialSweepCrons();
    // Sinf guruhlari: hodisa o'tkazib yuborilgan bo'lsa ham ertalabgacha
    // to'g'rilanadi (03:30, har filialda)
    startClassChatSyncCron();
    // «MBSI School xodimlari» va «Rahbarlar» guruhlari (03:45, platforma)
    startNetworkChatSyncCron();
    // Ota-onaga «Farzandingizga xabar yozing» eslatmasi (07:00, 19:00)
    startParentMessageReminderCron();
    // Tug'ilgan kun tabrigi bot orqali (08:00, zaxira 14:00; startup tiklash)
    startBirthdayGreetingCron();
  } else {
    logger.info(`[Cron] nusxa ${config.appInstance}: cron joblar faqat 0-nusxada ishlaydi`);
  }

  // Tizimga o'tishdan oldingi (sentabr, 2026 dan avvalgi) fantom oylik
  // majburiyatlarini bir marta tozalaydi + polni o'rnatadi. Bloklamaydi.
  runPayrollLegacyCleanup().catch((err) =>
    logger.error("[PayrollCleanup] Startup tozalash xatosi:", err),
  );

  // Tayyor savollar banki (`data/question-bank`) — faqat 0-nusxada, aks
  // holda ikki nusxa bir vaqtda yozib, takror savol yaratardi. Bloklamaydi.
  if (config.isPrimaryInstance) {
    require("./src/services/questionBankSeed.service")
      .runQuestionBankSeed()
      .catch((err) => logger.error("[QuestionBank] Avtomatik yuklash xatosi:", err));
  }

  // Navbatlar: modul yuklanganda filial konteksti yo'q, shuning uchun
  // "qotib qolgan" yozuvlarni tiklash va navbatni uyg'otish BOOTSTRAP'da,
  // filiallar bo'ylab bajariladi.
  await require("./src/services/messageQueue.service").recoverAll();
  await require("./src/services/penaltyNotificationQueue.service").recoverAll();

  const server = app.listen(config.port, () => {
    logger.info(`Server port ${config.port} da ishga tushdi`);
    logger.info(`Muhit: ${config.nodeEnv}`);
  });

  // ── REAL VAQT (Socket.IO) ────────────────────────────────────────
  //
  // ⚠️ AYNI HTTP SERVER USTIGA o'rnatiladi: alohida port yoki alohida
  // xizmat bo'lsa, tokenni tekshirish, filial kontekstini ko'tarish va
  // `chat.service` ni chaqirish uchun ikkinchi nusxa kerak bo'lardi.
  //
  // ⚠️ YIQILSA SERVER ISHLASHDA DAVOM ETADI: chat REST orqali ham
  // ishlaydi (`chat.handlers.js` socket uchun alohida mantiq yozmaydi),
  // real vaqt esa faqat tezlatgich. Socket uchun butun API'ni to'xtatish
  // nomutanosib bo'lardi.
  const { initSocket, closeSocket } = require("./src/realtime/socket");
  await initSocket(server).catch((err) => {
    logger.error(`[socket] ishga tushmadi (REST ishlashda davom etadi): ${err.message}`);
  });

  // app.listen xatolarini ushlash (masalan, port band bo'lsa EADDRINUSE)
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      // console.error ishlatamiz, chunki logger faylga yozib ulgurmasdan process.exit bo'lib ketadi
      console.error(
        `\n[XATO] Port ${config.port} band. Boshqa jarayon shu portni egallab turibdi.\n` +
          `Yechim: o'sha jarayonni to'xtating yoki .env faylida PORT qiymatini o'zgartiring.\n`,
      );
      logger.error(`Port ${config.port} band (EADDRINUSE)`);
    } else {
      console.error("[XATO] Server ishga tushmadi:", err);
      logger.error("Server listen xatosi:", err);
    }
    process.exit(1);
  });

  // Graceful shutdown — platforma VA barcha ochiq filial ulanishlarini yopish.
  // `config/prisma.js` endi Proxy: unda `$disconnect` yo'q, chunki u joriy
  // filialga bog'liq. Reyestr esa hammasini biladi.
  const platformPrisma = require("./src/config/platformPrisma");
  const branchRegistry = require("./src/config/branchRegistry");
  //
  // ⚠️ `server.close()` CALLBACK'IGA TAYANMAYDI. U faqat OCHIQ ULANISHLAR
  // tugagach chaqiriladi; brauzer esa `keep-alive` bilan o'tirgan bo'ladi,
  // ya'ni callback hech qachon kelmasligi mumkin. Oldin baza aynan shu
  // callback ichida yopilardi — natijada SIGINT "server yopilmoqda" deb
  // yozib, jarayon osilib qolar va o'nlab ulanish bazada `idle` holatda
  // qolib ketardi. Bir necha marta qayta ishga tushirilsa, rol bo'yicha
  // ulanish cheklovi aynan shu "yetim" ulanishlar bilan tugardi.
  //
  // Shuning uchun: ulanishlarni yopishga buyruq beramiz, lekin baza
  // client'larini callback'siz, muhlat bilan yopamiz.
  let shuttingDown = false;
  const shutdown = async (signal) => {
    // Ikkinchi Ctrl+C — darhol chiqish.
    if (shuttingDown) {
      logger.warn(`${signal} takroriy — darhol chiqilmoqda`);
      process.exit(1);
    }
    shuttingDown = true;
    logger.info(`${signal} qabul qilindi, server yopilmoqda...`);

    // ⚠️ SOCKET BIRINCHI YOPILADI: ochiq WebSocket ulanishi `keep-alive`
    // dan ham qattiq ushlab turadi — `server.close()` ulardan oldin
    // chaqirilsa, jarayon ularni kutib osilib qolardi.
    await closeSocket().catch(() => {});

    server.close();
    // Node 18.2+: `keep-alive` ulanishlarni majburan uzadi, aks holda
    // `server.close()` ochiq brauzer tabini abadiy kutardi.
    server.closeIdleConnections?.();
    setTimeout(() => server.closeAllConnections?.(), 3_000).unref();

    // Baza yopilishi cho'zilsa ham jarayon osilib qolmaydi.
    // ⚠️ `unref()` QO'YILMAYDI: bu taymer — oxirgi himoya, ya'ni hodisa
    // halqasi bo'shab qolganda ham ISHLASHI kerak. `unref()` bilan u aynan
    // o'sha holatda jim o'tkazib yuborilardi.
    const timer = setTimeout(() => {
      logger.warn("Baza ulanishlari o'z vaqtida yopilmadi — majburan chiqish");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    try {
      await branchRegistry.disconnectAll();
      await platformPrisma.$disconnectBase();
      logger.info("Baza ulanishlari yopildi");
    } catch (error) {
      logger.error(`Yopishda xato: ${error.message}`);
    }

    clearTimeout(timer);
    process.exit(0);
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
};

bootstrap().catch((err) => {
  // logger async faylga yozadi, process.exit dan oldin flush bo'lmasligi mumkin -
  // shuning uchun konsolga ham chiqaramiz
  console.error("[XATO] Server ishga tushishda xato:", err);
  logger.error("Server ishga tushishda xato:", err);
  process.exit(1);
});

module.exports = app;
