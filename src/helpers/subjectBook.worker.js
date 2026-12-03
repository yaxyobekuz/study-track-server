/**
 * KITOB FAYLINI O'QISH — ALOHIDA ISH OQIMIDA (worker thread).
 *
 * Kirish (`workerData`): `{ filePath: string, format: "pdf"|"docx"|"xlsx", limits }`
 * Chiqish (xabar): `{ ok: true, result }` yoki `{ ok: false, message, statusCode }`
 * Natija — oddiy JSON: `{ chunks, charCount, truncated, pageCount }`.
 *
 * ⚠️ FAYL DISKDAN O'QILADI, BUFER UZATILMAYDI. `workerData` tuzilma
 * nusxalash (structured clone) bilan ketadi, ya'ni 300 MB lik darslik
 * ASOSIY jarayonda ham, oqimda ham bir vaqtda turardi — 600 MB. Yo'l
 * uzatilsa, baytlar faqat shu oqimda bo'ladi.
 *
 * ⚠️ NIMA UCHUN ASOSIY JARAYONDA EMAS (`scheduleSheet.worker.js` bilan AYNI
 * mulohaza): 300 betlik PDF'ni o'qish prosessorni band qiladigan ish va u
 * event loop'ni BLOKLAYDI — ya'ni bitta kitob yuklash paytida BUTUN API
 * (hamma filial) javob bermay qolardi. Bu yerda xotira va vaqt
 * chegaralangan: oshib ketsa faqat shu oqim to'xtaydi va foydalanuvchiga
 * tushunarli sabab qaytadi.
 *
 * ⚠️ MATN BO'LAKLARI SHU OQIMDA YASALADI (`bookText.helpers.js`): bo'laklar
 * chegarasi (`maxChunks`, `maxChars`) tekshirilgandan KEYIN natija
 * chegaradan o'tadi. Butun kitob matnini xom holda asosiy jarayonga uzatish
 * uni yana bir marta xotiraga nusxalardi.
 *
 * ⚠️ `pdfjs-dist` DINAMIK `import()` BILAN: paket faqat ESM (`.mjs`), loyiha
 * esa CommonJS. `require` qilib bo'lmaydi va shuning uchun u ASOSIY
 * jarayonga umuman yuklanmaydi ham — og'ir paket faqat kitob o'qilganda
 * xotiraga keladi.
 */

const { parentPort, workerData } = require("worker_threads");
const fs = require("fs");
const path = require("path");
const XLSX = require("xlsx");
const { buildChunks } = require("./bookText.helpers");

/** Sarlavha deb tanilishi uchun qatorning eng katta uzunligi. */
const HEADING_MAX_CHARS = 90;

/**
 * "12.", "12-mavzu", "§12", "1.2.3", "Bob 4", "Unit 7" ko'rinishidagi boshlanish.
 *
 * ⚠️ Faqat shu naqsh va KATTA SHRIFT sarlavha deb qabul qilinadi. Qolgan
 * qisqa qatorlarni sarlavha deb olish (rasm izohi, jadval katagi, bet
 * kolontituli) mavzuni topishdagi eng kuchli signalni shovqinga aylantirardi.
 */
const HEADING_PREFIX =
  /^(?:§\s*\d+|\d+(?:[.\-)]\d+)*\s*[.\-)]?\s|\d+\s*-\s*\p{L}+|(?:bob|mavzu|dars|unit|lesson|chapter|глава|тема|урок)\b)/iu;

/* ═══════════════════════════════════════════════════════════════
   PDF
   ═══════════════════════════════════════════════════════════════ */

/**
 * PDF betlarini matn bloklariga aylantiradi.
 *
 * Sarlavha ikki belgidan taniladi: qator shrifti betning ASOSIY shriftidan
 * kattaroq, YOKI qator raqam/"bob" bilan boshlanadi. Shrift ma'lumoti
 * bo'lmasa (ba'zi PDF'larda `height` nolga teng) faqat ikkinchi belgi
 * ishlatiladi — taxmin qilinmaydi.
 */
async function readPdf(filePath, limits) {
  // ⚠️ `legacy` qurilishi ATAYLAB: asosiy qurilish brauzerning zamonaviy
  // API'lariga (`DOMMatrix`, `structuredClone`) tayanadi va Node'da
  // ba'zi hujjatlarda yiqiladi. Legacy qurilish aynan shu muhit uchun.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

  let doc;
  try {
    doc = await pdfjs.getDocument({
      // ⚠️ `Uint8Array` MAJBURIY: pdfjs `Buffer` ni ham qabul qiladi,
      // lekin uni ichida nusxalaydi — bu yerda esa bitta nusxa yetarli.
      data: new Uint8Array(fs.readFileSync(filePath)),
      // Xavfsizlik: hujjat ichidagi JS ham, tashqi havolalar ham kerak emas.
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      // Standart shriftlar lokal paketdan o'qiladi — tarmoqqa chiqmaydi va
      // log ogohlantirish bilan to'lmaydi.
      standardFontDataUrl: `${path.join(
        path.dirname(require.resolve("pdfjs-dist/package.json")),
        "standard_fonts",
      )}${path.sep}`,
    }).promise;
  } catch (error) {
    throw buildError(
      error?.name === "PasswordException"
        ? "PDF parol bilan himoyalangan — parolsiz nusxasini yuklang"
        : "PDF faylini o'qib bo'lmadi — fayl buzilgan bo'lishi mumkin",
    );
  }

  const blocks = [];
  let chars = 0;
  let truncated = false;
  const pageCount = doc.numPages;
  const maxPages = Math.min(pageCount, limits.maxPages);

  try {
    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
      if (chars >= limits.maxChars) {
        truncated = true;
        break;
      }

      const page = await doc.getPage(pageNumber);
      let content;
      try {
        content = await page.getTextContent();
      } finally {
        page.cleanup();
      }

      // ── Betni QATORLARGA yig'ish ──
      const lines = [];
      let line = { text: "", height: 0 };
      for (const item of content.items) {
        if (typeof item.str !== "string") continue;
        line.text += item.str;
        if (Number.isFinite(item.height) && item.height > line.height) {
          line.height = item.height;
        }
        if (item.hasEOL) {
          lines.push(line);
          line = { text: "", height: 0 };
        }
      }
      if (line.text.trim()) lines.push(line);

      // Betning asosiy shrifti — eng ko'p uchraydigan balandlik.
      const heights = lines.map((l) => Math.round(l.height)).filter((h) => h > 0);
      const bodyHeight = mode(heights);

      let heading = null;
      let text = "";
      const flush = () => {
        const value = text.trim();
        text = "";
        if (!value) return;
        blocks.push({ page: pageNumber, heading, text: value });
        chars += value.length;
      };

      for (const entry of lines) {
        const value = entry.text.replace(/\s+/g, " ").trim();
        if (!value) continue;

        const bigFont =
          bodyHeight > 0 && entry.height >= bodyHeight * 1.15 && entry.height > 0;
        const isHeading =
          value.length <= HEADING_MAX_CHARS &&
          !/[.;:,]$/.test(value) &&
          (bigFont || HEADING_PREFIX.test(value));

        if (isHeading) {
          flush();
          heading = value;
          // ⚠️ Sarlavhaning O'ZI ham matnga kiradi: mavzu nomi faqat
          // sarlavhada bo'lsa, `heading` ustuni bo'yicha moslik ishlaydi,
          // lekin promptga ketadigan parchada mavzu nomi KO'RINMASDI.
          text = value;
          continue;
        }
        text += `\n${value}`;
      }
      flush();
    }
  } finally {
    await doc.destroy().catch(() => {});
  }

  if (maxPages < pageCount) truncated = true;
  return { blocks, pageCount, truncated };
}

/** Massivdagi eng ko'p uchraydigan qiymat (bo'sh bo'lsa 0). */
function mode(values) {
  if (!values.length) return 0;
  const counts = new Map();
  let best = 0;
  let bestCount = 0;
  for (const value of values) {
    const next = (counts.get(value) || 0) + 1;
    counts.set(value, next);
    if (next > bestCount || (next === bestCount && value > best)) {
      best = value;
      bestCount = next;
    }
  }
  return best;
}

/* ═══════════════════════════════════════════════════════════════
   WORD (.docx)
   ═══════════════════════════════════════════════════════════════ */

const ENTITIES = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&nbsp;": " ",
};

function decodeEntities(value) {
  return value
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, (hit) => ENTITIES[hit] || hit)
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

/**
 * `.docx` ni sarlavha + matn bloklariga aylantiradi.
 *
 * ⚠️ `extractRawText` EMAS, `convertToHtml`: xom matn SARLAVHALARNI
 * yo'qotadi, holbuki Word'dagi "Heading" uslubi — mavzuni topishdagi eng
 * ishonchli signal (darslikning mundarijasi aynan shundan yasaladi).
 *
 * ⚠️ RASMLAR TASHLANADI: sukut bo'yicha `mammoth` ularni base64 `data:`
 * havolasi qilib HTML ichiga qo'yadi — rasmli darslikda bu yuzlab megabayt
 * matn degani va u xotirani yeb qo'yardi.
 *
 * ⚠️ HTML regex bilan o'qiladi va bu holat ISTISNO: kirish — ixtiyoriy
 * HTML emas, `mammoth` ning O'Z chiqishi (h1..h6, p, ul/li, table/tr/td,
 * strong/em/a/br). Shu sababli to'liq parser kerak emas; qolgan hamma teg
 * baribir olib tashlanadi.
 */
async function readDocx(filePath, limits) {
  assertSignature(filePath, "docx");
  const mammoth = require("mammoth");

  let html;
  try {
    const result = await mammoth.convertToHtml(
      { buffer: fs.readFileSync(filePath) },
      { convertImage: mammoth.images.imgElement(() => ({ src: "" })) },
    );
    html = result.value || "";
  } catch (error) {
    throw buildError(
      /not a valid zip|End of data|central directory/i.test(error?.message || "")
        ? "Word faylini o'qib bo'lmadi. Eski .doc formati qo'llanmaydi — faylni .docx sifatida saqlang"
        : "Word faylini o'qib bo'lmadi — fayl buzilgan bo'lishi mumkin",
    );
  }

  // Rasmlar butunlay olib tashlanadi (`src` ichida base64 qolishi mumkin).
  const withoutImages = html.replace(/<img[^>]*>/gi, " ");

  const blocks = [];
  let chars = 0;
  let truncated = false;

  /**
   * ⚠️ SARLAVHA ALOHIDA BLOK BO'LMAYDI — u BO'LIM MATNINING BOSHIDA
   * turadi. Ilgari sarlavha o'z bloki bo'lib chiqardi va qisqaligi uchun
   * bo'laklash bosqichida tashlanib ketardi (`CHUNK_MIN_LETTERS`): natijada
   * mavzuni topishdagi eng kuchli signal ham, mavzu nomining matndagi
   * ko'rinishi ham yo'qolardi.
   */
  const emit = (headingValue, sectionText) => {
    const value = sectionText.trim();
    if (!value) return true;
    if (chars >= limits.maxChars) {
      truncated = true;
      return false;
    }
    blocks.push({ page: null, heading: headingValue || null, text: value });
    chars += value.length;
    return true;
  };

  /**
   * ⚠️ SARLAVHA TO'LIQ ELEMENT BO'YICHA TOPILADI (`<h1>…</h1>`), teglar
   * esa FAQAT shundan keyin tozalanadi. Avval `</h1>` ni yangi qatorga
   * almashtirib, keyin sarlavhani qidirish — aynan shu tartib buzilganda
   * sarlavha umuman ajralmay, butun bo'lim bitta matn bo'lib ketgan edi
   * (`heading: null`).
   *
   * ⚠️ Orqaga ishora (`\1`): `<h2>` ni `</h3>` bilan yopilgan deb
   * o'qimasligi uchun.
   */
  const HEADING_RE = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let cursor = 0;
  let heading = null;
  let section = "";

  for (const match of withoutImages.matchAll(HEADING_RE)) {
    // Sarlavhadan OLDINGI matn — OLDINGI bo'limga tegishli.
    const before = stripTags(withoutImages.slice(cursor, match.index));
    if (before) section = section ? `${section}\n${before}` : before;
    if (!emit(heading, section)) break;

    heading = stripTags(match[2]).slice(0, HEADING_MAX_CHARS * 3) || null;
    // Yangi bo'lim sarlavhaning O'ZIDAN boshlanadi.
    section = heading || "";
    cursor = match.index + match[0].length;
  }

  if (chars < limits.maxChars) {
    const tail = stripTags(withoutImages.slice(cursor));
    if (tail) section = section ? `${section}\n${tail}` : tail;
    emit(heading, section);
  }

  return { blocks, pageCount: null, truncated };
}

/**
 * HTML dan toza matn: blok teglari qator uzadi, jadval kataklari "|" bilan
 * ajratiladi, qolgan teglar olib tashlanadi.
 */
function stripTags(value) {
  const text = String(value)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|li|tr|div|h[1-6]|table|thead|tbody)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]*>/g, " ");

  return decodeEntities(text)
    .replace(/[ \t\u00a0]+/g, " ")
    // Jadval qatorining oxiridagi bo'sh ajratgich ("A | B |") olib tashlanadi.
    .replace(/\s*\|\s*$/gm, "")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/* ═══════════════════════════════════════════════════════════════
   EXCEL (.xlsx / .xls)
   ═══════════════════════════════════════════════════════════════ */

/**
 * Excel kitobini bloklarga aylantiradi: HAR VARAQ — alohida blok, varaq
 * nomi sarlavha bo'ladi.
 *
 * ⚠️ `sheetReader.helpers.js` ISHLATILMAYDI va bu takrorlash EMAS: u
 * strukturali IMPORT uchun — faqat BIRINCHI varaqni o'qiydi va qatorlarni
 * sarlavha ustunlari bo'yicha obyektga aylantiradi. Kitobda esa sarlavha
 * qatori yo'q va hamma varaq kerak.
 *
 * ⚠️ `raw: false` — katak faylda QANDAY ko'rinsa shunday olinadi: aks holda
 * sana va formatlangan son xom raqam bo'lib chiqib, savol matniga mantiqsiz
 * qiymat tushardi (`topic.service.js` dagi AYNI mulohaza).
 */
function readXlsx(filePath, limits) {
  assertSignature(filePath, "xlsx");

  let workbook;
  try {
    workbook = XLSX.readFile(filePath, { cellDates: false });
  } catch {
    throw buildError("Excel faylini o'qib bo'lmadi — format buzilgan bo'lishi mumkin");
  }

  const blocks = [];
  let chars = 0;
  let truncated = false;

  workbook.SheetNames.forEach((sheetName, position) => {
    if (chars >= limits.maxChars) {
      truncated = true;
      return;
    }
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) return;

    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      defval: "",
      raw: false,
      blankrows: false,
    });

    const lines = [];
    for (const row of rows) {
      const line = (Array.isArray(row) ? row : [])
        .map((cell) => String(cell ?? "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" | ");
      if (line) lines.push(line);
    }
    if (!lines.length) return;

    const text = lines.join("\n");
    blocks.push({ page: position + 1, heading: sheetName, text });
    chars += text.length;
  });

  return { blocks, pageCount: workbook.SheetNames.length, truncated };
}

/* ═══════════════════════════════════════════════════════════════
   OQIM
   ═══════════════════════════════════════════════════════════════ */

function buildError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

/**
 * FAYLNING HAQIQIY TURINI BOSHIDAGI BAYTLARDAN tekshiradi.
 *
 * ⚠️ KENGAYTMA YETARLI EMAS: `.txt` faylni `.xlsx` deb qayta nomlash
 * mumkin va kutubxonalar bunday faylni XATO BERMASDAN "bitta katakli
 * varaq" qilib o'qib beradi. Natijada manba `ready` bo'lib turardi, lekin
 * matni bo'sh bo'lardi — admin esa nega savollar kitobdan yozilmayotganini
 * bilmasdi. Imzo tekshiruvi sababni YUKLASH paytida aytadi
 * (`scheduleSheetSync.service.js` dagi `PK\x03\x04` tekshiruvi bilan AYNI
 * mulohaza).
 *
 * @param {string} filePath
 * @param {"docx"|"xlsx"} format
 */
function assertSignature(filePath, format) {
  const head = Buffer.alloc(8);
  let read = 0;
  const handle = fs.openSync(filePath, "r");
  try {
    read = fs.readSync(handle, head, 0, 8, 0);
  } finally {
    fs.closeSync(handle);
  }

  // OOXML (.docx / .xlsx) — ZIP arxiv.
  const isZip = read >= 4 && head.readUInt32LE(0) === 0x04034b50;
  // Eski Office binar formati (.doc / .xls) — OLE2 konteyner.
  const isOle =
    read >= 8 &&
    head[0] === 0xd0 &&
    head[1] === 0xcf &&
    head[2] === 0x11 &&
    head[3] === 0xe0;

  if (format === "docx" && !isZip) {
    throw buildError(
      isOle
        ? "Eski .doc formati o'qilmaydi — faylni Word'da \"Save As\" bilan .docx sifatida saqlab yuklang"
        : "Bu fayl Word hujjati emas (kengaytmasi .docx bo'lsa ham). Haqiqiy .docx faylni yuklang",
    );
  }

  // `.xls` (OLE) ham qabul qilinadi — `xlsx` kutubxonasi uni o'qiydi.
  if (format === "xlsx" && !isZip && !isOle) {
    throw buildError(
      "Bu fayl Excel kitobi emas (kengaytmasi .xlsx bo'lsa ham). Haqiqiy .xlsx yoki .xls faylni yuklang",
    );
  }
}

const READERS = { pdf: readPdf, docx: readDocx, xlsx: readXlsx };

(async () => {
  try {
    const { filePath, format, limits } = workerData;
    const reader = READERS[format];
    if (!reader) {
      parentPort.postMessage({
        ok: false,
        message: "Noma'lum fayl turi",
        statusCode: 400,
      });
      return;
    }

    const read = await reader(filePath, limits);
    const built = buildChunks(read.blocks, {
      maxChunks: limits.maxChunks,
      maxChars: limits.maxChars,
    });

    parentPort.postMessage({
      ok: true,
      result: {
        chunks: built.chunks,
        charCount: built.charCount,
        pageCount: read.pageCount,
        truncated: Boolean(read.truncated || built.truncated),
      },
    });
  } catch (error) {
    parentPort.postMessage({
      ok: false,
      message: error?.message || "Faylni o'qib bo'lmadi",
      statusCode: error?.statusCode || 500,
    });
  }
})();
