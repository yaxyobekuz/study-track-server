/**
 * DIAGNOSTIKA IMPORTI — PDF / WORD / TXT HUJJATDAN SAVOLLAR.
 *
 * Jadval importi (`sheetReader.helpers.js`) ustunlarga tayanadi. O'qituvchi
 * qo'lidagi tayyor testlar esa ko'pincha HUJJAT: raqamlangan savollar,
 * ostida "A) … B) …" variantlar va oxirida javoblar kaliti. Bu helper
 * shunday matnni jadval importi kutgan QATORLARGA aylantiradi
 * (`savol`, `variant_a…f`, `togri_javob`, `qiyinlik`) — ya'ni tekshiruv,
 * dublikat va saqlash YAGONA yo'ldan (`_prepareImportRow`) o'tadi.
 *
 * To'g'ri javob uch manbadan, shu tartibda olinadi:
 *   1. hujjat oxiridagi kalit ("Javoblar: 1-B 2-A …"),
 *   2. savol ichidagi "Javob: B" qatori,
 *   3. yulduzcha bilan belgilangan variant ("C) *Toshkent").
 * Hech biri topilmasa `togri_javob` bo'sh qoladi va qator import
 * hisobotida "To'g'ri javob ko'rsatilmagan" bo'lib chiqadi — taxmin
 * qilinmaydi.
 */

const path = require("path");
const { BadRequestError } = require("../utils/errors");

const DOCUMENT_EXTENSIONS = Object.freeze(["pdf", "docx", "txt"]);

/**
 * ⚠️ BET CHEGARASI. PDF asosiy jarayonda o'qiladi (kitob importidagi kabi
 * worker'da emas): tayyor test odatda 5–30 bet va bu bir necha yuz
 * millisekund. Chegarasiz 500 betlik darslik yuklansa esa butun API
 * shuncha vaqt javob bermay qolardi — darslik uchun alohida yo'l bor
 * (`/diagnostic-books`).
 */
const MAX_PDF_PAGES = 80;

const LETTERS = ["a", "b", "c", "d", "e", "f"];
const APOS = "['ʻ‘’`ʼ]";

const Q_START = /^(\d{1,3})\s*[.)]\s+(.+)$/;
const OPT_UP = /^([A-F])\s*\)\s*(.*)$/;
const OPT_LOW = /^([a-f])\s*\)\s*(.*)$/;
const INLINE_ANSWER = new RegExp(
  `^(?:to${APOS}?g${APOS}?ri\\s+)?javob\\s*[:\\-–]\\s*([A-Fa-f])\\b`,
  "i",
);
// Savol shartidagi ichki ro'yxat qatori ("1. …", "II. …", "a) …").
const SUB_ITEM = /^(\d{1,2}\.|[IVX]{1,4}\.|[a-f]\))\s/;
// Bo'lim sarlavhasi alohida qatorda: "II. MA'NODOSH SO'ZLAR — 4 TA SAVOL".
// Faqat katta harf: savol shartidagi "I. Mutlaq monarxiya" tushib qolmaydi.
const SECTION_LINE = /^[IVX]{1,5}\.\s+[^a-zа-яё]+$/;
const LEVEL_SUFFIX = new RegExp(
  `\\s*\\b(OSON|YENGIL|O${APOS}?RTACHA|O${APOS}?RTA|QIYIN|OG${APOS}?IR|MURAKKAB)\\s*$`,
  "i",
);

const UPPER = "A-ZА-ЯЁЎҚҒҲ";
/**
 * Qator OXIRIGA yopishib qolgan bo'lim sarlavhasi.
 *
 * ⚠️ PDF'dan Excel'ga o'tkazilgan testlarda keyingi bo'lim sarlavhasi
 * oldingi savolning oxirgi variantiga qo'shilib qoladi:
 * "…oliy Majlisi II. MA'NODOSH SO'ZLAR — 4 TA SAVOL". Rim raqamidan keyin
 * kamida IKKI katta harfli so'z kelsa, o'sha joydan oxirigacha kesiladi.
 */
const TRAILING_SECTION = new RegExp(
  `\\s+[IVX]{1,5}\\.\\s+[${UPPER}][${UPPER}‘’ʻ'\`ʼ]+(?:\\s+[${UPPER}‘’ʻ'\`ʼ]+)+[\\s\\S]*$`,
);
const LEADING_NUMBER = /^\d{1,3}\s*[.)]\s+/;

/** Daraja so'zini import kutgan qiymatga keltiradi (`IMPORT_LEVEL_ALIASES`). */
function levelWord(raw) {
  const s = String(raw ?? "")
    .toLowerCase()
    .replace(/['ʻ‘’`ʼ]/g, "")
    .trim();
  if (/^(oson|yengil)$/.test(s)) return "oson";
  if (/^(ortacha|orta)$/.test(s)) return "o'rta";
  if (/^(qiyin|ogir)$/.test(s)) return "qiyin";
  if (s === "murakkab") return "murakkab";
  return "";
}

/**
 * Import qilingan matnni tozalaydi: boshidagi "12. " raqami va oxiriga
 * yopishgan bo'lim sarlavhasi olib tashlanadi.
 *
 * @param {string} value
 * @param {{stripNumber?: boolean}} [options]
 * @returns {{text: string, strippedSection: boolean}}
 */
function cleanImportedText(value, { stripNumber = false } = {}) {
  let text = String(value ?? "").trim();
  if (stripNumber) text = text.replace(LEADING_NUMBER, "");
  const cut = text.replace(TRAILING_SECTION, "").trim();
  return { text: cut, strippedSection: cut !== text && cut.length > 0 };
}

/** Hujjat oxiridagi javoblar kaliti: `{ body, key: Map<raqam, harf> }`. */
function splitAnswerKey(lines) {
  const key = new Map();
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (/kalit|javoblar|javob\s+jadval|answer\s*key|ответ/i.test(lines[i])) {
      at = i;
      break;
    }
  }
  if (at >= 0) {
    const tail = lines.slice(at + 1).join(" ");
    const re = /(\d{1,3})\s*[:.)\-–]\s*([A-Fa-f])(?![a-z])/g;
    let m;
    while ((m = re.exec(tail))) key.set(Number(m[1]), m[2].toLowerCase());
    // Bitta-ikkita moslik — kalit emas, savol matnidagi tasodif.
    if (key.size >= 2) return { body: lines.slice(0, at), key };
    key.clear();
  }
  return { body: lines, key };
}

/**
 * Qatorlarni savol bloklariga bo'ladi.
 *
 * ⚠️ YANGI SAVOL faqat raqam KETMA-KET bo'lsa va oldingi savolning
 * variantlari tugagan bo'lsa boshlanadi — aks holda bu savol shartidagi
 * "1. … 2. …" ro'yxat qatori va u savolni ikkiga bo'lib yuborardi.
 */
function toBlocks(lines) {
  const blocks = [];
  let cur = null;
  const hasOptions = (b) =>
    b.lines.filter((l) => OPT_UP.test(l) || OPT_LOW.test(l)).length >= 2;
  for (const line of lines) {
    const m = line.match(Q_START);
    if (m && (!cur || (Number(m[1]) === cur.num + 1 && hasOptions(cur)))) {
      cur = { num: Number(m[1]), lines: [m[2]] };
      blocks.push(cur);
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  return blocks;
}

function parseBlock(block, key) {
  // Katta harfli variantlar bo'lsa — ular asosiy; kichik a)/b) shartga tegishli.
  const optRe = block.lines.some((l) => OPT_UP.test(l)) ? OPT_UP : OPT_LOW;
  const stem = [];
  const opts = [];
  let level = "";
  let inlineAnswer = null;

  for (const raw of block.lines) {
    let line = raw.trim();
    if (!line) continue;
    const lv = line.match(LEVEL_SUFFIX);
    if (lv) {
      level = level || levelWord(lv[1]);
      line = line.slice(0, lv.index).trim();
      if (!line) continue;
    }
    const ans = line.match(INLINE_ANSWER);
    if (ans) {
      inlineAnswer = ans[1].toLowerCase();
      continue;
    }
    const om = line.match(optRe);
    const nextLetter = LETTERS[opts.length];
    if (om && om[1].toLowerCase() === nextLetter) {
      let text = om[2].trim();
      let star = false;
      if (/^[*+]/.test(text) || /[*+]$/.test(text)) {
        star = true;
        text = text.replace(/^[*+]\s*|\s*[*+]$/g, "");
      }
      opts.push({ letter: nextLetter, text, star });
      continue;
    }
    if (opts.length) opts[opts.length - 1].text += ` ${line}`;
    else if (stem.length && !SUB_ITEM.test(line)) stem[stem.length - 1] += ` ${line}`;
    else stem.push(line);
  }

  const answer =
    key.get(block.num) ?? inlineAnswer ?? opts.find((o) => o.star)?.letter ?? "";

  const row = {
    __line: block.num,
    savol: stem.join("\n").replace(/[ \t]+/g, " ").trim(),
    togri_javob: opts.some((o) => o.letter === answer) ? answer : "",
    qiyinlik: level,
  };
  for (const opt of opts) {
    row[`variant_${opt.letter}`] = opt.text.replace(/\s+/g, " ").trim();
  }
  return row;
}

/** Bir qatordagi "A) K B) O C) N D) C" variantlarini alohida qatorlarga ajratadi. */
function splitInlineOptions(line) {
  if (!/^A\s*\)/.test(line) || !/\sB\s*\)\s/.test(line)) return [line];
  return line.split(/\s+(?=[B-F]\s*\)\s)/);
}

/**
 * Hujjat matnini import qatorlariga aylantiradi.
 *
 * @param {string} text
 * @returns {Record<string, unknown>[]} `__line` — savolning hujjatdagi raqami.
 */
function parseQuestionsText(text) {
  const lines = String(text ?? "")
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/ /g, " ").trim())
    .filter(
      (l) =>
        l &&
        !/^(sahifa|page)\s+\d+$/i.test(l) &&
        !/^\d+\s*\/\s*\d+$/.test(l) &&
        !SECTION_LINE.test(l),
    );
  const { body, key } = splitAnswerKey(lines.flatMap(splitInlineOptions));
  return toBlocks(body).map((block) => parseBlock(block, key));
}

/**
 * PDF betini matnga aylantiradi — bo'shliq va qator uzilishi
 * KOORDINATADAN tiklanadi.
 *
 * ⚠️ Ba'zi PDF'larda so'z orasidagi bo'shliq belgi bilan emas, joylashuv
 * bilan beriladi va oddiy birlashtirishda so'zlar yopishib qoladi
 * ("Oddiyamebaning…"), qatorlar esa bitta uzun satr bo'lib ketadi — u
 * holda "A) … B) …" variantlarini ajratib bo'lmasdi.
 */
function renderPdfPage(items) {
  let out = "";
  let lastY = null;
  let lastEnd = null;
  for (const it of items) {
    if (typeof it.str !== "string" || !Array.isArray(it.transform)) continue;
    const [a, b, , , x, y] = it.transform;
    const size = Math.hypot(a, b) || 10;
    if (lastY !== null && Math.abs(y - lastY) > size * 0.5) {
      out += "\n";
      lastEnd = null;
    } else if (
      lastEnd !== null &&
      x - lastEnd > size * 0.15 &&
      !/\s$/.test(out) &&
      !/^\s/.test(it.str)
    ) {
      out += " ";
    }
    out += it.str;
    lastY = y;
    lastEnd = x + (it.width ?? 0);
  }
  return out;
}

async function readPdfText(buffer) {
  // `legacy` qurilishi — Node uchun (`subjectBook.worker.js` bilan AYNI sabab).
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      standardFontDataUrl: `${path.join(
        path.dirname(require.resolve("pdfjs-dist/package.json")),
        "standard_fonts",
      )}${path.sep}`,
    }).promise;
  } catch (error) {
    throw new BadRequestError(
      error?.name === "PasswordException"
        ? "PDF parol bilan himoyalangan — parolsiz nusxasini yuklang"
        : "PDF faylini o'qib bo'lmadi — fayl buzilgan bo'lishi mumkin",
    );
  }

  try {
    if (doc.numPages > MAX_PDF_PAGES) {
      throw new BadRequestError(
        `PDF ${doc.numPages} betdan iborat — test fayli ${MAX_PDF_PAGES} betdan oshmasligi kerak`,
      );
    }
    const pages = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      try {
        const content = await page.getTextContent({ disableCombineTextItems: true });
        pages.push(renderPdfPage(content.items));
      } finally {
        page.cleanup();
      }
    }
    return pages.join("\n");
  } finally {
    await doc.destroy();
  }
}

async function readDocxText(buffer) {
  const mammoth = require("mammoth");
  try {
    const { value } = await mammoth.extractRawText({ buffer });
    return value || "";
  } catch {
    throw new BadRequestError(
      "Word faylini o'qib bo'lmadi. Eski .doc formati qo'llanmaydi — faylni .docx sifatida saqlang",
    );
  }
}

/** Fayl kengaytmasi (kichik harf, nuqtasiz). */
function fileExtension(file) {
  const name = String(file?.originalname || "");
  return name.includes(".") ? name.split(".").pop().toLowerCase() : "";
}

const isQuestionDocument = (file) => DOCUMENT_EXTENSIONS.includes(fileExtension(file));

/**
 * PDF / DOCX / TXT faylni import qatorlariga aylantiradi.
 *
 * @param {{originalname?: string, buffer: Buffer}} file - multer fayli
 * @returns {Promise<Record<string, unknown>[]>}
 */
async function readQuestionDocument(file) {
  if (!file || !file.buffer) throw new BadRequestError("Fayl yuklanmadi");
  const extension = fileExtension(file);

  let text;
  if (extension === "pdf") text = await readPdfText(file.buffer);
  else if (extension === "docx") text = await readDocxText(file.buffer);
  else if (extension === "txt") text = file.buffer.toString("utf8").replace(/^﻿/, "");
  else throw new BadRequestError("Faqat PDF, DOCX yoki TXT hujjat qabul qilinadi");

  if (!text.trim()) {
    throw new BadRequestError(
      "Hujjatdan matn o'qib bo'lmadi — skaner qilingan rasm bo'lishi mumkin. Matnli PDF yoki Word faylini yuklang",
    );
  }

  const rows = parseQuestionsText(text);
  if (!rows.length) {
    throw new BadRequestError(
      "Hujjatda savollar topilmadi. Kutilgan ko'rinish: \"1. Savol matni\", keyingi qatorlarda \"A) …\", \"B) …\"",
    );
  }
  return rows;
}

module.exports = {
  DOCUMENT_EXTENSIONS,
  MAX_PDF_PAGES,
  cleanImportedText,
  isQuestionDocument,
  parseQuestionsText,
  readQuestionDocument,
  renderPdfPage,
};
