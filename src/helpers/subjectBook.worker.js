/**
 * KITOB FAYLINI O'QISH — ALOHIDA ISH OQIMIDA (worker thread).
 *
 * Kirish (`workerData`): `{ filePath: string, format: "pdf"|"docx"|"xlsx", limits }`
 * Oraliq xabar: `{ type: "progress", phase: "text"|"detect"|"ocr", done, total, language? }`
 * Oxirgi xabar: `{ ok: true, result }` yoki `{ ok: false, message, statusCode }`
 * Natija — oddiy JSON: `{ chunks, charCount, truncated, pageCount, ocr }`.
 *
 * ⚠️ ORALIQ XABARLAR BOR: tinglovchi `type: "progress"` ni o'tkazib
 * yuborishi va faqat `ok` maydoni bor xabarni natija deb olishi kerak.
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
const os = require("os");
const path = require("path");
const XLSX = require("xlsx");
const {
  buildChunks,
  letterCount,
  HEADING_MAX_CHARS,
  HEADING_PREFIX,
} = require("./bookText.helpers");
const ocr = require("./bookOcr.helpers");

/* ═══════════════════════════════════════════════════════════════
   PDF
   ═══════════════════════════════════════════════════════════════ */

/**
 * PDF betlarini matn bloklariga aylantiradi — IKKI BOSQICHDA.
 *
 *   1. MATN QATLAMI — har betdan. Sarlavha ikki belgidan taniladi: qator
 *      shrifti betning ASOSIY shriftidan kattaroq, YOKI qator raqam/"bob"
 *      bilan boshlanadi. Shrift ma'lumoti bo'lmasa (ba'zi PDF'larda
 *      `height` nolga teng) faqat ikkinchi belgi ishlatiladi.
 *   2. TANISH (OCR) — matn qatlamida deyarli harf YO'Q betlar rasmga
 *      chiziladi va tanishga beriladi (`recognizePages`). Skaner qilingan
 *      kitobda bu — hamma bet.
 *
 * ⚠️ BET TARTIBI SAQLANADI: ikkala bosqich natijasi bet raqami bo'yicha
 * birlashadi, ya'ni aralash kitobda (matnli bob + skaner qilingan ilova)
 * bo'laklar kitobdagi tartibda turadi — qo'shimcha parcha "yondoshdan"
 * olinadi (`MAX_NEIGHBOR_DISTANCE`) va tartib buzilsa u boshqa joyni olardi.
 */
async function readPdf(filePath, limits, progress) {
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

  /** Bet raqami → `{ blocks, letters }` (1-betdan, ketma-ket). */
  const pages = [];
  let chars = 0;
  let truncated = false;
  let ocrSummary = null;
  const pageCount = doc.numPages;
  const maxPages = Math.min(pageCount, limits.maxPages);

  try {
    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
      if (chars >= limits.maxChars) {
        truncated = true;
        break;
      }

      const blocks = [];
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

      pages.push({
        page: pageNumber,
        blocks,
        letters: blocks.reduce((sum, block) => sum + letterCount(block.text), 0),
      });
      progress.report({ phase: "text", done: pageNumber, total: maxPages });
    }

    // ── 2-bosqich: matn qatlami yo'q betlar ──
    const candidates = pages
      .filter((entry) => entry.letters < ocr.OCR_MIN_PAGE_LETTERS)
      .map((entry) => entry.page);

    if (candidates.length) {
      const recognized = await recognizePages(doc, candidates, limits, progress);
      ocrSummary = recognized.summary;
      if (recognized.summary.truncated) truncated = true;

      for (const [pageNumber, result] of recognized.byPage) {
        const entry = pages[pageNumber - 1];
        // Tanish faqat KO'PROQ matn bersa olinadi: matn qatlamida biroz harf
        // bor betda (bob sarlavhasi) natija ikki marta yozilmasin.
        if (entry && result.letters > entry.letters) entry.blocks = result.blocks;
      }
    }
  } finally {
    await doc.destroy().catch(() => {});
  }

  if (maxPages < pageCount) truncated = true;
  return {
    blocks: pages.flatMap((entry) => entry.blocks),
    pageCount,
    truncated,
    ocr: ocrSummary,
  };
}

/* ═══════════════════════════════════════════════════════════════
   SKANER QILINGAN BETLAR (OCR)
   ═══════════════════════════════════════════════════════════════ */

/**
 * Tanish kutubxonasini yuklaydi.
 *
 * ⚠️ YO'Q BO'LSA KITOB YIQILMAYDI, SABAB AYTILADI: serverda `npm install`
 * qilinmagan bo'lsa matnli kitoblar avvalgidek o'qiladi, skaner qilingani
 * esa "tanish moduli o'rnatilmagan" degan aniq sabab bilan qaytadi —
 * "matn topilmadi" degan noto'g'ri sabab bilan emas.
 */
function loadTesseract() {
  try {
    return { tesseract: require("tesseract.js") };
  } catch {
    return {
      error: "rasmdan matn tanish moduli serverda o'rnatilmagan (tesseract.js)",
    };
  }
}

/**
 * Bitta til modeli bilan tanish oqimini ochadi.
 *
 * ⚠️ MODEL NPM PAKETIDAN, TARMOQDAN EMAS: sukut bo'yicha tesseract.js
 * modelni CDN'dan yuklaydi va ishchi papkaga keshlaydi. Serverda bu har
 * qayta ishga tushishda tarmoqqa bog'liqlik va `cwd` ga yozilgan fayl
 * bo'lardi (`cacheMethod: "none"`).
 *
 * ⚠️ `debug_file` → `/dev/null`: model rasm ustidagi har bir "tanib
 * bo'lmadi" holatini stderr'ga yozadi va 150 betlik kitob server logini
 * yuzlab "Line cannot be recognized!!" qatori bilan to'ldirardi.
 */
async function openRecognizer(tesseract, language) {
  const langPath = path.join(
    path.dirname(require.resolve(`@tesseract.js-data/${language}/package.json`)),
    "4.0.0_best_int",
  );
  const worker = await tesseract.createWorker(language, tesseract.OEM.LSTM_ONLY, {
    langPath,
    gzip: true,
    cacheMethod: "none",
  });
  await worker.setParameters({ debug_file: "/dev/null" });
  return worker;
}

/**
 * Betni rasmga (PNG) chizadi.
 *
 * ⚠️ OQ FON MAJBURIY: sukut bo'yicha kanva shaffof, vektor matnli betda
 * esa model shaffof fonni QORA deb oladi — qora fonda qora harf tanilmaydi.
 */
async function renderPage(doc, pageNumber) {
  const page = await doc.getPage(pageNumber);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: ocr.renderScale(base.width, base.height) });
    const factory = doc.canvasFactory;
    const target = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      await page.render({
        canvasContext: target.context,
        canvas: target.canvas,
        viewport,
        background: "#ffffff",
      }).promise;
      return target.canvas.toBuffer("image/png");
    } finally {
      factory.destroy(target);
    }
  } finally {
    page.cleanup();
  }
}

/**
 * MATN QATLAMI YO'Q BETLARNI TANIYDI.
 *
 *   1. Til — namuna betlarda HAR model sinab ko'riladi va eng yuqori
 *      ishonch bergani olinadi (`pickLanguage`). Namuna natijalari keyin
 *      qayta tanilmaydi.
 *   2. Qolgan betlar — o'sha model bilan, `ocrConcurrency` ta oqimda.
 *      Chizish (shu oqimda) va tanish (model oqimlarida) USTMA-UST ketadi,
 *      lekin navbatdagi rasmlar soni cheklangan — 300 betlik kitob
 *      rasmlari xotirada to'planib qolmasin.
 *
 * ⚠️ BITTA BET YIQILSA KITOB YIQILMAYDI: buzuq rasm (noma'lum siqish)
 * tashlab ketiladi va sanaladi (`failedPages`). Faqat kutubxona yoki
 * kanva umuman ishlamasa — sabab qaytadi.
 *
 * @returns {Promise<{byPage: Map<number, {blocks, letters, weighted}>, summary: object}>}
 */
async function recognizePages(doc, candidates, limits, progress) {
  const maxOcrPages = limits.maxOcrPages ?? ocr.DEFAULT_MAX_OCR_PAGES;
  const deadline = Date.now() + (limits.ocrBudgetMs ?? ocr.DEFAULT_OCR_BUDGET_MS);
  const toRead = candidates.slice(0, maxOcrPages);
  const byPage = new Map();
  const summary = {
    total: candidates.length,
    pages: 0,
    failedPages: 0,
    language: null,
    confidence: null,
    truncated: toRead.length < candidates.length,
    unavailable: null,
  };

  const loaded = loadTesseract();
  if (loaded.error) {
    summary.unavailable = loaded.error;
    return { byPage, summary };
  }
  const { tesseract } = loaded;

  let done = 0;
  const report = (force) =>
    progress.report(
      { phase: "ocr", done, total: toRead.length, language: summary.language },
      force,
    );

  // ── 1. Til: namuna betlar ──
  const samples = new Map();
  let renderError = null;
  for (const pageNumber of ocr.pickSamplePages(toRead)) {
    try {
      samples.set(pageNumber, await renderPage(doc, pageNumber));
    } catch (error) {
      renderError = error;
    }
  }
  if (!samples.size) {
    // Odatda — kanva moduli yo'q (`@napi-rs/canvas`): sabab ochiq aytiladi.
    summary.unavailable = `betni rasmga chizib bo'lmadi (${renderError?.message || "noma'lum sabab"})`;
    return { byPage, summary };
  }

  report(true);

  /** Model → (bet → tanish natijasi): namuna qayta tanilmasin. */
  const sampleResults = {};
  const readSamples = async (language) => {
    if (sampleResults[language]) return sampleResults[language];
    const results = new Map();
    const recognizer = await openRecognizer(tesseract, language);
    try {
      for (const [pageNumber, png] of samples) {
        const { data } = await recognizer.recognize(png, {}, { blocks: true });
        results.set(pageNumber, data);
        progress.report({ phase: "detect", done: 0, total: toRead.length }, true);
      }
    } finally {
      await recognizer.terminate().catch(() => {});
    }
    sampleResults[language] = results;
    return results;
  };

  // 1-bosqich: yozuv — har yozuvning sinovchi modeli bilan.
  const scriptScores = {};
  for (const [script, [probe]] of Object.entries(ocr.OCR_SCRIPTS)) {
    const score = { letters: 0, weighted: 0 };
    for (const data of (await readSamples(probe)).values()) {
      const part = ocr.scoreRecognition(data);
      score.letters += part.letters;
      score.weighted += part.weighted;
    }
    scriptScores[script] = score;
  }
  // Namunada matn umuman bo'lmasa (rasm betlari) — lotin.
  const script = ocr.pickScript(scriptScores) || "latin";

  // 2-bosqich: yozuv ichida til — sinovchi o'qigan matndagi yordamchi so'zlar.
  const probeText = [...sampleResults[ocr.OCR_SCRIPTS[script][0]].values()]
    .map((data) => ocr.recognitionText(data))
    .join(" ");
  const chosen = ocr.pickLanguageInScript(script, probeText);
  await readSamples(chosen);
  summary.language = chosen;

  let letters = 0;
  let weighted = 0;
  const accept = (pageNumber, data) => {
    const result = ocr.recognitionToBlocks(data, { page: pageNumber });
    byPage.set(pageNumber, result);
    letters += result.letters;
    weighted += result.weighted;
    done += 1;
    report(false);
  };
  for (const [pageNumber, data] of sampleResults[chosen]) accept(pageNumber, data);

  // ── 2. Qolgan betlar ──
  const concurrency = ocr.ocrConcurrency(os.availableParallelism?.() ?? os.cpus().length);
  const scheduler = tesseract.createScheduler();
  try {
    for (let i = 0; i < concurrency; i += 1) {
      scheduler.addWorker(await openRecognizer(tesseract, chosen));
    }

    const inflight = new Set();
    for (const pageNumber of toRead) {
      if (byPage.has(pageNumber)) continue;
      if (Date.now() > deadline) {
        summary.truncated = true;
        break;
      }

      let png;
      try {
        png = await renderPage(doc, pageNumber);
      } catch {
        summary.failedPages += 1;
        done += 1;
        continue;
      }

      const job = scheduler
        .addJob("recognize", png, {}, { blocks: true })
        .then(({ data }) => accept(pageNumber, data))
        .catch(() => {
          summary.failedPages += 1;
          done += 1;
        })
        .finally(() => inflight.delete(job));
      inflight.add(job);
      if (inflight.size >= concurrency * 2) await Promise.race(inflight);
    }
    await Promise.all(inflight);
  } finally {
    await scheduler.terminate().catch(() => {});
  }

  summary.pages = byPage.size;
  summary.confidence = letters ? Math.round(weighted / letters) : null;
  report(true);
  return { byPage, summary };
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

/** Oraliq xabarlar orasidagi eng qisqa vaqt. */
const PROGRESS_EVERY_MS = 1000;

/**
 * ORALIQ XABAR — "TIRIKMAN" VA "QAYERDAMAN".
 *
 * ⚠️ NIMA UCHUN KERAK. Skaner qilingan 150 betlik kitobni tanish 6–10
 * daqiqa oladi. Asosiy jarayon esa oqimni QOTIB QOLGAN deb hisoblashi
 * uchun faqat jimlikka qaraydi (`WORKER_STALL_MS`) va qatorni tiklash
 * passi `processing` da uzoq turgan qatorni qayta navbatga qo'yadi —
 * xabarlarsiz ishlayotgan kitob ikkinchi marta o'qila boshlardi.
 *
 * ⚠️ SIYRAKLASHTIRILADI: 1200 betlik matnli PDF har betda xabar yuborsa,
 * asosiy jarayon har biri uchun bazaga yozardi.
 */
function createProgress() {
  let last = 0;
  return {
    report(payload, force = false) {
      const now = Date.now();
      if (!force && now - last < PROGRESS_EVERY_MS) return;
      last = now;
      parentPort.postMessage({ type: "progress", ...payload });
    },
  };
}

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

    const read = await reader(filePath, limits, createProgress());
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
        ocr: read.ocr || null,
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
