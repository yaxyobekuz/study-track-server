const multer = require("multer");
const crypto = require("crypto");
const fsp = require("fs/promises");
const { config } = require("../config/env.config");
const { getBranch, runWithBranch } = require("../config/branchContext");

const FILE_MIME_TYPES = {
  image: ["image/jpeg", "image/jpg", "image/png", "image/webp"],
  video: ["video/mp4", "video/webm", "video/quicktime"],
  audio: ["audio/mpeg", "audio/wav", "audio/ogg", "audio/mp4"],
  document: [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "text/plain",
  ],
  // Lottie animatsiya (.json) fayllari
  json: ["application/json", "text/plain", "application/octet-stream"],
  // ⚠️ ALOHIDA TOIFA, `document` GA QO'SHILMAGAN. Import faqat jadval
  // qabul qiladi va `document` ga `text/csv` qo'shilsa, u xabar/premium
  // yuklashlarida ham jimgina ochilib ketardi — mavjud endpointlarning
  // qabul qiladigan fayllari kengayishi kerak emas.
  // ⚠️ `text/plain` va `application/octet-stream` ATAYLAB kiritilgan.
  // Brauzer .csv uchun tizim sozlamasiga qarab `text/plain`, .xlsx uchun
  // esa (Excel o'rnatilmagan mashinada) `application/octet-stream`
  // yuboradi. Ilgari panel ".csv qabul qilinadi" deb va'da qilar, fayl
  // esa shu bosqichda rad etilardi. Bu bo'shashish XAVFSIZ, chunki
  // haqiqiy darvoza — umumiy KENGAYTMA tekshiruvi (`readSheet`
  // faqat .xlsx/.xls/.csv ni o'tkazadi) va faylni jadval sifatida
  // ochib bo'lmasa import baribir yiqiladi.
  spreadsheet: [
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "text/csv",
    "application/csv",
    "text/plain",
    "application/octet-stream",
  ],
  // ⚠️ ALOHIDA TOIFA, `audio` GA QO'SHILMAGAN (`spreadsheet` bilan bir xil
  // sabab): AI yordamchining ovozli xabari brauzer MediaRecorder'idan
  // keladi — Chrome/Firefox `audio/webm` (ba'zan `video/webm`), Safari
  // `audio/mp4` yuboradi. `audio` kengaytirilsa, mavjud yuklash yo'llari
  // ham jimgina yangi turlarni qabul qilib ketardi.
  // ⚠️ IJTIMOIY QATLAMNING OVOZLI XABARI (lokal dev, multipart yo'li):
  // mobil ilova ovozni `audio/m4a` deb e'lon qiladi va u `audio` ro'yxatida
  // yo'q edi. `audio` kengaytirilmaydi (yuqoridagi sabab) — ro'yxat
  // `socialMedia.helpers.js` dagi `voice` qoidasi bilan AYNI.
  socialAudio: ["audio/m4a", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/ogg"],
  // ⚠️ ALOHIDA TOIFA, `document` GA QO'SHILMAGAN (`spreadsheet` bilan AYNI
  // sabab): diagnostika manbasi (darslik, test) — 300 MB gacha bo'lishi
  // mumkin va u FAQAT bitta endpointda qabul qilinadi. `document`
  // kengaytirilsa, topshiriq, xabar va premium yuklashlari ham jimgina
  // yangi turlarni qabul qilib ketardi.
  // ⚠️ `application/zip` va `application/octet-stream` ATAYLAB kiritilgan:
  // Office o'rnatilmagan mashinada brauzer .docx uchun `application/zip`,
  // .xlsx uchun esa `application/octet-stream` yuboradi. Bu bo'shashish
  // XAVFSIZ, chunki haqiqiy darvoza — KENGAYTMA tekshiruvi
  // (`subjectBook.service.js` → `_resolveFormat`), faylni ochib bo'lmasa esa
  // o'qish baribir "o'qilmadi" sababi bilan tugaydi.
  bookSource: [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
  ],
  // ⚠️ ALOHIDA TOIFA (`spreadsheet` bilan AYNI sabab): diagnostika savollari
  // importi jadvaldan tashqari PDF/Word/TXT tayyor testni ham oladi, lekin
  // FAQAT shu endpointda. `spreadsheet` kengaytirilsa, sertifikat importi
  // ham jimgina PDF qabul qilib ketardi. Haqiqiy darvoza — kengaytma
  // (`readSheet` / `readQuestionDocument`).
  questionImport: [
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "text/csv",
    "application/csv",
    "text/plain",
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
  ],
  voice: [
    "audio/webm",
    "video/webm",
    "audio/ogg",
    "audio/mpeg",
    "audio/mp4",
    "audio/x-m4a",
    "audio/aac",
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
  ],
};

/** Toifalarning foydalanuvchiga ko'rsatiladigan nomlari. */
const CATEGORY_LABELS = {
  image: "rasm (JPG, PNG, WEBP)",
  video: "video (MP4, WEBM, MOV)",
  audio: "audio (MP3, WAV, OGG)",
  document: "hujjat (PDF, DOC, XLS, TXT)",
  bookSource: "kitob yoki test fayli (PDF, DOCX, XLSX)",
  json: "JSON fayl",
  spreadsheet: "jadval (XLSX, XLS, CSV)",
  questionImport: "jadval yoki test hujjati (XLSX, XLS, CSV, PDF, DOCX, TXT)",
  voice: "ovozli xabar (WEBM, OGG, MP3, M4A, WAV)",
  socialAudio: "ovozli xabar (M4A, AAC, OGG)",
};

/** "Faqat jadval (XLSX, XLS, CSV) yuklash mumkin" ko'rinishidagi xabar. */
const unsupportedTypeMessage = (categories = []) => {
  const labels = categories.map((c) => CATEGORY_LABELS[c]).filter(Boolean);
  return labels.length
    ? `Bu turdagi fayl qabul qilinmaydi. Faqat ${labels.join(" yoki ")} yuklash mumkin.`
    : "Bu turdagi fayl qabul qilinmaydi.";
};

/**
 * FILIAL KONTEKSTINI TIKLAYDI (multer'dan keyin MAJBURIY).
 *
 * Multer faylni `req` stream'idan busboy orqali o'qiydi. Stream hodisalari
 * so'rov emas, SOKET async resursidan keladi — u esa `runWithBranch()`
 * chaqirilishidan ANCHA OLDIN, ulanish paytida yaratilgan. Shu sababli
 * AsyncLocalStorage konteksti multer'ning tugash callback'iga tarqalmaydi
 * va undan keyingi butun zanjir (controller, service) filialsiz qoladi —
 * "Filial konteksti yo'q" xatosi aynan shundan chiqadi.
 *
 * Yechim: kontekstni yuklashdan OLDIN o'qib olamiz va `next()` ni o'sha
 * filial ichida chaqiramiz. Kontekstsiz kelgan so'rovda hech narsa
 * o'zgarmaydi.
 *
 * @param {Function} uploadMiddleware Multer middleware.
 * @returns {Function} Filial kontekstini tiklaydigan middleware.
 */
const withBranchContext = (uploadMiddleware) => (req, res, next) => {
  const branch = getBranch();

  uploadMiddleware(req, res, (err) => {
    if (!branch) return next(err);
    runWithBranch(branch, () => next(err));
  });
};

/**
 * Returns mime types for selected file categories.
 * @param {string[]} categories File categories.
 * @returns {string[]} Flattened mime type list.
 */
const getAllowedMimeTypes = (categories = []) => {
  const mimeTypes = categories.flatMap(
    (category) => FILE_MIME_TYPES[category] || [],
  );
  return [...new Set(mimeTypes)];
};

/**
 * Creates a single-file upload middleware with security limits.
 * @param {object} options Upload options.
 * @param {string} [options.fieldName=file] Multipart field name.
 * @param {string[]} [options.categories=["image"]] Allowed categories.
 * @returns {Function} Multer single-file middleware.
 */
const createSingleFileUpload = ({
  fieldName = "file",
  categories = ["image"],
} = {}) => {
  const maxFileSizeMb = config.maxUploadFileSizeMb;
  const maxFileSizeBytes = Math.max(1, maxFileSizeMb) * 1024 * 1024;
  const allowedMimeTypes = getAllowedMimeTypes(categories);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxFileSizeBytes, files: 1, fields: 30, parts: 31 },
    fileFilter: (req, file, cb) => {
      if (!allowedMimeTypes.includes(file.mimetype)) {
        return cb(new Error(unsupportedTypeMessage(categories)), false);
      }
      cb(null, true);
    },
  });

  return [assertRequestSize, withBranchContext(upload.single(fieldName))];
};

/**
 * Creates a multi-file upload middleware with security limits.
 * @param {object} options Upload options.
 * @param {string} [options.fieldName=files] Multipart field name.
 * @param {string[]} [options.categories=["image"]] Allowed categories.
 * @param {number} [options.maxFiles=3] Maximum files count.
 * @returns {Function} Multer array middleware.
 */
const createMultiFileUpload = ({
  fieldName = "files",
  categories = ["image"],
  maxFiles = 3,
} = {}) => {
  const maxFileSizeMb = config.maxUploadFileSizeMb;
  const maxFileSizeBytes = Math.max(1, maxFileSizeMb) * 1024 * 1024;
  const allowedMimeTypes = getAllowedMimeTypes(categories);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxFileSizeBytes,
      files: Math.max(1, maxFiles),
      fields: 40,
      parts: 50,
    },
    fileFilter: (req, file, cb) => {
      if (!allowedMimeTypes.includes(file.mimetype)) {
        return cb(new Error(unsupportedTypeMessage(categories)), false);
      }

      cb(null, true);
    },
  });

  return [assertRequestSize, withBranchContext(upload.array(fieldName, Math.max(1, maxFiles)))];
};

/**
 * Creates a MULTI-FIELD upload middleware (multer `.fields()`).
 *
 * ⚠️ `createMultiFileUpload` bitta maydonga bir nechta fayl oladi, bu esa
 * TURLI maydonlarga (masalan `questionImage` + `optionImage_0`,
 * `optionImage_1`) bittadan fayl oladi. Diagnostika savolida savolning
 * o'z rasmi ham, har bir variantning rasmi ham bo'lishi mumkin va ular
 * qaysi variantga tegishli ekani MAYDON NOMIDAN aniqlanadi — bitta
 * massivda tartibga tayanib bo'lmasdi (bo'sh variantlar tartibni suradi).
 *
 * ⚠️ `withBranchContext` MAJBURIY (bu fayldagi qolganlari bilan bir xil
 * sabab): busboy so'rovni soket async resursi orqali o'qiydi va u
 * `runWithBranch()` dan OLDIN yaratilgan — o'ralmasa, yuklashdan keyingi
 * butun zanjir filialsiz ishlab, birinchi so'rovda yiqilardi.
 *
 * @param {object} options
 * @param {{name: string, maxCount?: number}[]} options.fields Maydonlar ro'yxati.
 * @param {string[]} [options.categories=["image"]] Ruxsat etilgan toifalar.
 * @param {number} [options.maxFiles=12] Umumiy fayllar chegarasi.
 * @returns {Function} Multer fields middleware.
 */
const createFieldsUpload = ({
  fields = [],
  categories = ["image"],
  maxFiles = 12,
} = {}) => {
  const maxFileSizeMb = config.maxUploadFileSizeMb;
  const maxFileSizeBytes = Math.max(1, maxFileSizeMb) * 1024 * 1024;
  const allowedMimeTypes = getAllowedMimeTypes(categories);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxFileSizeBytes,
      files: Math.max(1, maxFiles),
      fields: 60,
      parts: 80,
    },
    fileFilter: (req, file, cb) => {
      if (!allowedMimeTypes.includes(file.mimetype)) {
        return cb(new Error(unsupportedTypeMessage(categories)), false);
      }
      cb(null, true);
    },
  });

  return [assertRequestSize, withBranchContext(upload.fields(fields))];
};

/**
 * SO'ROVNING UMUMIY HAJMI — multer'dan OLDIN tekshiriladi.
 *
 * ⚠️ NIMA UCHUN KERAK: multer fayllarni XOTIRADA ushlaydi, ya'ni bitta
 * so'rovdagi 10 ta 30 MB lik fayl 300 MB operativ xotira degani. Faqat
 * fayl hajmi cheklansa, umumiy hajm cheklanmay qolardi.
 *
 * ⚠️ `Content-Length` bo'yicha va O'QISHDAN OLDIN: tanani oxirigacha
 * o'qib, keyin rad etish xotirani baribir band qilardi.
 *
 * ⚠️ Javob EXPRESS'dan chiqadi, ya'ni CORS sarlavhalari bilan — brauzer
 * haqiqiy sababni o'qiy oladi. Proksi rad etsa esa javobda CORS
 * sarlavhalari bo'lmaydi va brauzer buni "CORS xatosi" deb ko'rsatadi.
 *
 * ⚠️ `minMb` — MARSHRUTNING O'Z chegarasi (`createDiskFileUpload`). Global
 * sozlama (`MAX_UPLOAD_REQUEST_MB`) butun tizimga tegishli va uni 300 MB
 * ga ko'tarish HAR BIR yuklash yo'liga shuncha ruxsat berardi; bu yerda
 * esa faqat o'sha marshrut uchun ko'tariladi. Parametrsiz chaqiruv
 * avvalgidek ishlaydi.
 */
const createRequestSizeGuard = (minMb = 0) => (req, res, next) => {
  const limitMb = Math.max(1, config.maxUploadRequestMb, minMb);
  const limitBytes = limitMb * 1024 * 1024;
  const length = Number(req.headers["content-length"] || 0);

  if (length > limitBytes) {
    return res.status(413).json({
      success: false,
      message: `So'rov juda katta (${(length / 1024 / 1024).toFixed(1)} MB). Bir martada ko'pi bilan ${limitMb} MB yuborish mumkin.`,
    });
  }

  return next();
};

/** Mavjud fabrikalar uchun — global chegara bilan (xatti-harakat o'zgarmaydi). */
const assertRequestSize = createRequestSizeGuard();

/**
 * KATTA FAYLNI DISKKA yuklaydigan fabrika (xotiraga OLMAYDI).
 *
 * ⚠️ NIMA UCHUN DISK: `createSingleFileUpload` `memoryStorage` ishlatadi
 * va 300 MB lik darslik asosiy jarayonda 300 MB xotira degani — ustiga
 * omborga yuborish va o'qish oqimiga uzatish qo'shilsa, bitta yuklash
 * serverni (hamma filialni) xotirasiz qoldirishi mumkin edi. Diskda esa
 * fayl o'z joyida turadi va omborga OQIM bilan ketadi
 * (`fileStorage.uploadPrivateFile`).
 *
 * ⚠️ VAQTINCHALIK FAYLNI CHAQIRUVCHI TOZALAYDI (`finally`): bu yerda
 * tozalash javob yuborilgandan keyin bo'lardi, servis esa o'sha faylni
 * hali o'qiyotgan bo'lishi mumkin.
 *
 * @param {object} options
 * @param {string} [options.fieldName="file"]
 * @param {string[]} [options.categories]
 * @param {number} options.maxFileSizeMb - shu marshrutning chegarasi
 * @param {string} options.tmpDir - vaqtinchalik papka (absolyut yo'l)
 */
const createDiskFileUpload = ({
  fieldName = "file",
  categories = ["bookSource"],
  maxFileSizeMb,
  tmpDir,
}) => {
  const limitMb = Math.max(1, maxFileSizeMb || config.maxUploadFileSizeMb);
  const allowedMimeTypes = getAllowedMimeTypes(categories);

  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        fsp
          .mkdir(tmpDir, { recursive: true })
          .then(() => cb(null, tmpDir))
          .catch(cb);
      },
      // ⚠️ Fayl nomi FOYDALANUVCHIDAN olinmaydi: `originalname` ichida
      // "../" bo'lishi mumkin va u papkadan chiqib ketardi. Asl nom
      // qatorda alohida saqlanadi.
      filename: (req, file, cb) =>
        cb(null, `${Date.now()}-${crypto.randomBytes(8).toString("hex")}.part`),
    }),
    limits: { fileSize: limitMb * 1024 * 1024, files: 1, fields: 30, parts: 31 },
    fileFilter: (req, file, cb) => {
      if (!allowedMimeTypes.includes(file.mimetype)) {
        return cb(new Error(unsupportedTypeMessage(categories)), false);
      }
      cb(null, true);
    },
  });

  // Chegara xato xabarida ham to'g'ri ko'rinishi uchun so'rovga yoziladi.
  const markLimit = (req, res, next) => {
    req.uploadLimitMb = limitMb;
    next();
  };

  return [
    markLimit,
    createRequestSizeGuard(limitMb + 5),
    withBranchContext(upload.single(fieldName)),
  ];
};

/**
 * Handles multer errors in a consistent JSON format.
 */
const handleFileUploadError = (err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({
        success: false,
        // ⚠️ Marshrutning O'Z chegarasi (`createDiskFileUpload` yozib
        // qo'yadi), bo'lmasa global sozlama: aks holda 300 MB ruxsat
        // etilgan joyda ham "maksimal 30 MB" deb yolg'on gapirardi.
        message: `Fayl juda katta. Maksimal hajm ${req.uploadLimitMb || config.maxUploadFileSizeMb}MB.`,
      });
    }

    return res.status(400).json({
      success: false,
      message: `Faylni yuklashda xato: ${err.message}`,
    });
  }

  if (err) {
    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }

  next();
};

module.exports = {
  FILE_MIME_TYPES,
  unsupportedTypeMessage,
  withBranchContext,
  getAllowedMimeTypes,
  createSingleFileUpload,
  createMultiFileUpload,
  createFieldsUpload,
  createDiskFileUpload,
  handleFileUploadError,
};
