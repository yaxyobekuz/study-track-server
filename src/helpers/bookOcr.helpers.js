/**
 * SKANER QILINGAN KITOB BETINI TANISH (OCR) — SOF FUNKSIYALAR.
 *
 * Qoida: `.claude/rules/education.md` §16 ("Skaner qilingan kitob").
 *
 * Bu fayl tesseract'ni ham, pdfjs'ni ham CHAQIRMAYDI: u tanish natijasidan
 * (`blocks → paragraphs → lines → words`, har so'zda `confidence`) kitob
 * bloklarini yasaydi, til modelini tanlaydi va chizish masshtabini
 * hisoblaydi. Og'ir ish `subjectBook.worker.js` da. Shu ajratish tufayli
 * qarorlar (qaysi so'z tashlanadi, qaysi qator sarlavha, qaysi til)
 * model yuklamasdan testlanadi.
 *
 * ⚠️ NIMA UCHUN KERAK. Ko'p darsliklar (masalan, Headway) skaner qilingan
 * PDF bo'lib keladi: har bet — bitta rasm, matn qatlami UMUMAN yo'q. Ular
 * ilgari "matn topilmadi" bilan rad etilardi, holbuki aynan shunday
 * kitoblar maktabda eng ko'p.
 */

const {
  letterCount,
  normalizeForMatch,
  HEADING_MAX_CHARS,
  HEADING_KEYWORD,
} = require("./bookText.helpers");

/**
 * TANISH TILLARI — har biri alohida model (`@tesseract.js-data/<kod>`).
 *
 * ⚠️ TIL KITOBDAN TAXMIN QILINMAYDI, O'LCHANADI (`pickScript` +
 * `pickLanguageInScript`): kitob qatoridagi `language` — GURUH qaysi tilda
 * o'qishi, KITOB matnining tili EMAS (ingliz tili darsligi o'zbek guruhiga
 * ham beriladi). Fan nomidan taxmin qilish esa `education.md` §10 dagi
 * "moslash taxmin qilmaydi" doktrinasini buzardi.
 */
const OCR_LANGUAGES = Object.freeze(["eng", "uzb", "rus", "uzb_cyrl"]);

/**
 * YOZUVLAR — har birida birinchi model "sinovchi": yozuvni aniqlash uchun
 * namuna betlar shu model bilan o'qiladi.
 *
 * ⚠️ IKKI BOSQICH, CHUNKI ISHONCH BAHOSI FAQAT YOZUVNI AJRATADI. O'lchangan
 * (Headway, 2026-12-04): lotin va kirill o'rtasida farq katta (ingliz
 * betida eng 80 / rus 36), lekin BITTA yozuv ichida farq yo'q — ingliz
 * betida eng 81.1 / uzb 82.8, ya'ni o'zbek modeli "yutardi". Holbuki u
 * inglizcha so'zlarni qo'shib yuboradi ("Askand", "meetata", "Menday"),
 * ingliz modeli esa o'zbekchada `q` ni `g` deb o'qiydi ("gismidan").
 * Yozuv ichidagi tanlov shuning uchun matnning O'ZIDAN — yordamchi
 * so'zlardan qilinadi (`FUNCTION_WORDS`).
 */
const OCR_SCRIPTS = Object.freeze({
  latin: Object.freeze(["eng", "uzb"]),
  cyrillic: Object.freeze(["rus", "uzb_cyrl"]),
});

/**
 * HAR TILNING YORDAMCHI SO'ZLARI — matn tilini aniqlashning standart usuli.
 *
 * ⚠️ FAQAT BOSHQA TILDA UCHRAMAYDIGAN so'zlar: "on" (o'zb. "o'n"), "it",
 * "in" kabi ikki ma'noli so'zlar ataylab yo'q. Bir harfli so'zlar ham
 * yo'q — darslikdagi dialog belgilari ("A Good morning!") va rasm
 * ustidagi shovqin ularni sanoqni buzardi.
 *
 * ⚠️ SINOVCHI MODEL O'QIGAN KO'RINISHDA ham bor: ingliz modeli o'zbekcha
 * matnni o'qiganda `q` ni `g` qiladi, rus modeli esa ҳ/қ/ғ/ў ni х/к/г/у —
 * shuning uchun "qanday" emas, q-siz so'zlar va kirillning ikkala shakli.
 * Apostrof `normalizeForMatch` da olib tashlanadi ("bo'ladi" → "boladi").
 */
const FUNCTION_WORDS = Object.freeze({
  eng: new Set([
    "the", "and", "of", "to", "is", "are", "you", "your", "what", "this",
    "that", "with", "for", "have", "has", "was", "were", "they", "he", "she",
    "we", "my", "his", "her", "from", "not", "can", "there", "where", "how",
    "do", "does", "did", "an", "at", "be", "about", "which", "who",
  ]),
  uzb: new Set([
    "va", "bilan", "uchun", "bu", "ham", "yoki", "deb", "esa", "ular",
    "emas", "nima", "kerak", "mumkin", "lekin", "hamda", "edi", "shu", "har",
    "juda", "keyin", "bir", "uni", "ushbu", "biz", "siz", "men", "boladi",
    "toping", "yozing", "hisoblang", "misol", "masala", "javob", "mavzu",
  ]),
  rus: new Set([
    "на", "не", "что", "это", "как", "по", "для", "из", "от", "же", "но",
    "или", "его", "она", "они", "мы", "вы", "был", "есть", "при", "все",
    "так", "только", "если", "уже", "когда", "чтобы",
  ]),
  uzb_cyrl: new Set([
    "ва", "билан", "учун", "бу", "ҳам", "хам", "ёки", "деб", "эса", "улар",
    "эмас", "нима", "керак", "мумкин", "лекин", "ҳамда", "хамда", "эди",
    "шу", "ҳар", "хар", "жуда", "кейин", "бир", "уни", "ушбу", "биз", "сиз",
  ]),
});

const OCR_LANGUAGE_LABELS = Object.freeze({
  eng: "Ingliz",
  uzb: "O'zbek (lotin)",
  rus: "Rus",
  uzb_cyrl: "O'zbek (kirill)",
});

/**
 * Matn qatlamida shundan KAM harf bo'lgan bet tanishga beriladi.
 *
 * ⚠️ BETMA-BET, kitob bo'yicha EMAS: bir kitobda matnli betlar ham, skaner
 * qilingan betlar ham bo'ladi (muqova va ilova rasmda, qolgani matn).
 * "Butun kitob skanermi" degan bitta qaror aralash kitobning yarmini
 * yo'qotardi.
 */
const OCR_MIN_PAGE_LETTERS = 40;

/**
 * So'z shundan PAST ishonch bilan tanilsa TASHLANADI.
 *
 * ⚠️ RASM USTIDAGI "AXLAT"NI USHLAYDIGAN YAGONA NARSA SHU. Darslik betida
 * rasm, komiks, jadval ko'p — model ularda ham "harf" ko'radi
 * (`UREA) 4`, `i bss SR a Ne`). Bunday so'zlar parchaga tushsa, AI ulardan
 * savol tuzishga urinardi.
 *
 * ⚠️ QATOR EMAS, SO'Z bo'yicha: bitta qatorda to'g'ri so'zlar bilan axlat
 * aralash keladi ("B Good morning! What a lovely day! Lg 3 - r= ?" — qator
 * ishonchi 67%). Qator bo'yicha filtr yo hammasini tashlardi, yo hammasini
 * olib qolardi. 60 — Headway betlarida o'lchangan chegara: 70 da haqiqiy
 * so'zlar ham tusha boshlaydi, 50 da axlat qaytadi.
 */
const MIN_WORD_CONFIDENCE = 60;

/** Qatorda shundan kam harf/raqam qolsa qator tashlanadi ("4 3", "|"). */
const MIN_LINE_SYMBOLS = 3;

/** Sarlavha qatorining eng past ishonchi — shovqin sarlavha bo'lmasin. */
const HEADING_MIN_CONFIDENCE = 75;
/** Sarlavhadagi eng ko'p so'z. */
const HEADING_MAX_WORDS = 10;

/**
 * Betni rasmga chizishda uzun tomon (piksel).
 *
 * ⚠️ O'LCHANGAN: Headway betida 1936 px da ishonch 78%, 2900 px da 79% —
 * kattalashtirish deyarli foyda bermaydi, vaqtni esa 30% oshiradi. Oddiy
 * A4 bet uchun bu ~190 DPI ga to'g'ri keladi.
 */
const RENDER_LONG_SIDE_PX = 2200;
/** ~300 DPI (A4) — mayda bet bundan ortiq kattalashtirilmaydi. */
const MAX_RENDER_SCALE = 4.2;

/** Til tanlash uchun namuna betlar soni. */
const SAMPLE_PAGES = 2;

/** Til tanlash uchun namunada kamida shuncha harf bo'lishi kerak. */
const MIN_SAMPLE_LETTERS = 20;

/**
 * Bitta kitobda tanishga beriladigan eng ko'p bet va vaqt.
 *
 * ⚠️ CHEGARA JIM EMAS: oshsa `truncated` yoziladi va panel aytadi.
 * Bet ~2.5 soniya — 600 bet ~25 daqiqa.
 */
const DEFAULT_MAX_OCR_PAGES = 600;
const DEFAULT_OCR_BUDGET_MS = 50 * 60 * 1000;

/** Rasm chizish masshtabi: uzun tomon `RENDER_LONG_SIDE_PX` bo'ladi. */
function renderScale(width, height) {
  const longSide = Math.max(Number(width) || 0, Number(height) || 0);
  if (!longSide) return 1;
  return Math.min(MAX_RENDER_SCALE, RENDER_LONG_SIDE_PX / longSide);
}

/**
 * Bir vaqtda ishlaydigan tanish oqimlari.
 *
 * ⚠️ KO'PI BILAN 2 va bitta yadro API uchun BO'SH qoladi: tanish prosessorni
 * to'liq band qiladi, server esa bir vaqtda hamma filialga xizmat qiladi.
 */
function ocrConcurrency(cpuCount) {
  const cores = Math.floor(Number(cpuCount) || 1);
  return Math.max(1, Math.min(2, cores - 1));
}

/**
 * Til tanlash uchun namuna betlar: kitobning 1/3 va 2/3 qismidan.
 *
 * ⚠️ BOSHIDAN EMAS: birinchi betlar — muqova, mundarija, mualliflar.
 * Ularda matn kam va u kitobning asosiy tilida bo'lmasligi ham mumkin.
 *
 * @param {number[]} candidates - tanishga beriladigan betlar (o'sish tartibida)
 * @param {number} [count]
 * @returns {number[]}
 */
function pickSamplePages(candidates, count = SAMPLE_PAGES) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length <= count) return [...list];
  const picked = new Set();
  for (let i = 1; i <= count; i += 1) {
    picked.add(list[Math.floor((list.length * i) / (count + 1))]);
  }
  return [...picked].sort((a, b) => a - b);
}

/** Tanish natijasining barcha qatorlari (bo'sh tuzilmaga chidamli). */
function* eachLine(data) {
  for (const block of data?.blocks || []) {
    for (const paragraph of block?.paragraphs || []) {
      for (const line of paragraph?.lines || []) yield { paragraph, line };
    }
  }
}

/**
 * Modelning matnga MOSLIGI: harflar bo'yicha o'rtacha ishonch.
 *
 * ⚠️ FILTRDAN OLDINGI so'zlar bo'yicha: noto'g'ri model (rus modeli
 * inglizcha betda) so'zlarni PAST ishonch bilan taniydi — filtrdan keyin
 * sanalsa, aynan shu farq ko'rinmay qolardi.
 *
 * @returns {{letters: number, weighted: number}} - `weighted` = Σ(ishonch × harf)
 */
function scoreRecognition(data) {
  let letters = 0;
  let weighted = 0;
  for (const { line } of eachLine(data)) {
    for (const word of line?.words || []) {
      const count = letterCount(word?.text);
      if (!count) continue;
      letters += count;
      weighted += (Number(word.confidence) || 0) * count;
    }
  }
  return { letters, weighted };
}

/**
 * 1-BOSQICH: YOZUV — sinovchi modellarning o'rtacha ishonchi bo'yicha.
 *
 * O'lchangan (2026-12-04): ingliz beti — eng 80 / rus 36; ruscha — rus 95 /
 * eng 42; o'zbekcha (lotin) — eng 91 / rus 26. Noto'g'ri yozuvdagi model
 * harflarni umuman taniy olmaydi, shuning uchun farq ishonchli.
 *
 * @param {Record<"latin"|"cyrillic", {letters: number, weighted: number}>} scores
 * @returns {"latin"|"cyrillic"|null} - namunada matn bo'lmasa `null`
 */
function pickScript(scores) {
  let best = null;
  let bestConfidence = -1;
  for (const script of Object.keys(OCR_SCRIPTS)) {
    const score = scores?.[script];
    if (!score || score.letters < MIN_SAMPLE_LETTERS) continue;
    const confidence = score.weighted / score.letters;
    if (confidence > bestConfidence) {
      best = script;
      bestConfidence = confidence;
    }
  }
  return best;
}

/** Matndagi shu tilning yordamchi so'zlari soni. */
function countFunctionWords(text, language) {
  const words = FUNCTION_WORDS[language];
  if (!words) return 0;
  let hits = 0;
  for (const token of normalizeForMatch(text).split(" ")) {
    if (words.has(token)) hits += 1;
  }
  return hits;
}

/**
 * 2-BOSQICH: YOZUV ICHIDA TIL — yordamchi so'zlar ko'pi bo'yicha.
 *
 * ⚠️ TENG BO'LSA (yoki ikkalasi ham 0 — so'z ro'yxati, formulalar) —
 * yozuvning sinovchi modeli. Ikki tilli darslikda (inglizcha matn, o'zbekcha
 * topshiriq) ko'p uchragani yutadi.
 *
 * @param {"latin"|"cyrillic"} script
 * @param {string} text - sinovchi model o'qigan namuna matn
 * @returns {string} - model kodi
 */
function pickLanguageInScript(script, text) {
  const languages = OCR_SCRIPTS[script] || OCR_SCRIPTS.latin;
  let best = languages[0];
  let bestHits = countFunctionWords(text, best);
  for (const language of languages.slice(1)) {
    const hits = countFunctionWords(text, language);
    if (hits > bestHits) {
      best = language;
      bestHits = hits;
    }
  }
  return best;
}

/** Tanish natijasining xom matni (filtrsiz — til aniqlash uchun). */
function recognitionText(data) {
  const words = [];
  for (const { line } of eachLine(data)) {
    for (const word of line?.words || []) {
      if (word?.text) words.push(String(word.text));
    }
  }
  return words.join(" ");
}

/**
 * TANISH NATIJASINI KITOB BLOKLARIGA AYLANTIRADI (`{page, heading, text}` —
 * PDF matn qatlami bilan AYNI shakl, ya'ni bo'laklash va qidiruv farqni
 * bilmaydi).
 *
 * ⚠️ SARLAVHA FAQAT KALIT SO'Z VA RAQAMDAN ("Unit 4", "3-bob", "Глава 2" —
 * `HEADING_KEYWORD`), QATOR BALANDLIGIDAN EMAS. Matn qatlamida shrift
 * o'lchami aniq, skanerda esa "balandlik" — qator ramkasi va u yolg'on
 * gapiradi. O'lchangan (Headway, 15 bet): oddiy matn qatorlari odatiy
 * qatordan 1.3–3 marta baland chiqdi — tanish ikki ustunni bitta qatorga
 * qo'shadi ("Grammar reference Wordlist"), komiks pufakchasi va rasm
 * yorlig'i ("Hernandez Blanco") katta. Balandlik qoidasi bilan 657 bo'lakdan
 * 593 tasi "sarlavhali" bo'lib chiqdi: soxta sarlavha matnni mayda
 * bo'laklarga parchalaydi (bo'lak sarlavha chegarasida uziladi) va
 * qidiruvdagi eng kuchli belgini shovqinga aylantiradi.
 *
 * ⚠️ MASHQ RAQAMI ("4 Listen and complete") ham sarlavha EMAS — darslikda
 * har topshiriq shunday boshlanadi.
 *
 * @param {object} data - tesseract natijasi (`blocks: true`)
 * @param {{page: number}} options
 * @returns {{blocks: Array<{page: number, heading: string|null, text: string}>,
 *            letters: number, weighted: number}}
 */
function recognitionToBlocks(data, { page }) {
  const lines = [];
  let letters = 0;
  let weighted = 0;

  for (const { paragraph, line } of eachLine(data)) {
    const kept = (line?.words || []).filter(
      (word) =>
        (Number(word?.confidence) || 0) >= MIN_WORD_CONFIDENCE &&
        /[\p{L}\p{N}]/u.test(String(word?.text || "")),
    );
    const text = kept
      .map((word) => String(word.text).trim())
      .filter(Boolean)
      .join(" ");
    const symbols = (text.match(/[\p{L}\p{N}]/gu) || []).length;
    if (symbols < MIN_LINE_SYMBOLS) continue;

    let lineWeighted = 0;
    let lineLetters = 0;
    for (const word of kept) {
      const count = letterCount(word.text);
      lineLetters += count;
      lineWeighted += (Number(word.confidence) || 0) * count;
    }
    letters += lineLetters;
    weighted += lineWeighted;

    lines.push({
      paragraph,
      text,
      words: kept.length,
      letters: lineLetters,
      confidence: lineLetters ? lineWeighted / lineLetters : 0,
    });
  }

  const blocks = [];
  let heading = null;
  let buffer = "";
  let lastParagraph = null;

  const flush = () => {
    const value = buffer.trim();
    buffer = "";
    if (value) blocks.push({ page, heading, text: value });
  };

  for (const line of lines) {
    const isHeading =
      line.text.length <= HEADING_MAX_CHARS &&
      line.words <= HEADING_MAX_WORDS &&
      line.letters >= 3 &&
      line.confidence >= HEADING_MIN_CONFIDENCE &&
      HEADING_KEYWORD.test(line.text);

    if (isHeading) {
      flush();
      heading = line.text;
      // Sarlavhaning o'zi ham matnga kiradi (PDF yo'li bilan AYNI sabab).
      buffer = line.text;
      lastParagraph = line.paragraph;
      continue;
    }

    /**
     * ⚠️ ABZAS ICHIDAGI QATORLAR BO'SH JOY BILAN QO'SHILADI: ular bitta
     * gapning bet kengligida uzilgan davomi ("Practise the / conversations.").
     * Yangi qator bilan qo'shilsa, bo'laklash (`splitIntoPieces`) har birini
     * alohida abzas deb oladi va ikki qatorga bo'lingan mavzu nomi ibora
     * bo'yicha moslikda topilmay qolardi.
     */
    const separator = !buffer ? "" : line.paragraph !== lastParagraph ? "\n" : " ";
    buffer += `${separator}${line.text}`;
    lastParagraph = line.paragraph;
  }
  flush();

  return { blocks, letters, weighted };
}

module.exports = {
  OCR_LANGUAGES,
  OCR_SCRIPTS,
  FUNCTION_WORDS,
  OCR_LANGUAGE_LABELS,
  OCR_MIN_PAGE_LETTERS,
  MIN_WORD_CONFIDENCE,
  MIN_LINE_SYMBOLS,
  HEADING_MIN_CONFIDENCE,
  RENDER_LONG_SIDE_PX,
  MAX_RENDER_SCALE,
  SAMPLE_PAGES,
  MIN_SAMPLE_LETTERS,
  DEFAULT_MAX_OCR_PAGES,
  DEFAULT_OCR_BUDGET_MS,
  renderScale,
  ocrConcurrency,
  pickSamplePages,
  scoreRecognition,
  pickScript,
  countFunctionWords,
  pickLanguageInScript,
  recognitionText,
  recognitionToBlocks,
};
