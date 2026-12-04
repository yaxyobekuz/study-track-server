const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * SKANER QILINGAN BETNI TANISH — SOF QARORLAR (`bookOcr.helpers.js`).
 *
 * Model yuklanmaydi: tanish natijasi qo'lda yasaladi. Haqiqiy model bilan
 * uchidan-uchigacha tekshiruv — `subjectBookOcr.test.js`.
 *
 * ⚠️ SHU FAYLDA QOTIRILGAN QOIDALAR:
 *   1. Rasm ustidagi "axlat" SO'Z bo'yicha tashlanadi, qator bo'yicha emas.
 *   2. Sarlavha — faqat kalit so'z + raqam ("Unit 4", "3-bob"); qator
 *      balandligi va "1 Complete…" kabi mashq raqami sarlavha EMAS.
 *   3. Abzas ichidagi qatorlar bitta gap bo'lib qo'shiladi.
 *   4. YOZUV ishonch bilan, yozuv ICHIDAGI TIL yordamchi so'zlar bilan
 *      tanlanadi. Headway betida o'zbek modeli ingliz modelidan yuqori
 *      ishonch bergan (82.8 / 81.1) — ishonch bilan tanlansa xato bo'lardi.
 */

const ocr = require("../src/helpers/bookOcr.helpers");

/** Tanish natijasi: `[[qator, ...], ...]` — tashqi massiv abzaslar. */
function recognition(paragraphs) {
  let y = 100;
  return {
    blocks: [
      {
        paragraphs: paragraphs.map((lines) => ({
          lines: lines.map(({ words, height = 30 }) => {
            const line = { bbox: { y0: y, y1: y + height }, words };
            y += height + 10;
            return line;
          }),
        })),
      },
    ],
  };
}

const word = (text, confidence = 90) => ({ text, confidence });
const line = (text, { confidence = 90, height } = {}) => ({
  words: text.split(" ").map((part) => word(part, confidence)),
  height,
});

/* ────────────────────────── SO'Z FILTRI ────────────────────────── */

test("past ishonchli so'z tashlanadi, qatorning qolgani saqlanadi", () => {
  const data = recognition([
    [
      {
        words: [
          word("B"), word("Good"), word("morning!"), word("What"), word("a"),
          word("lovely"), word("day!"), word("Lg", 28), word("r=", 12),
        ],
      },
    ],
  ]);
  const { blocks } = ocr.recognitionToBlocks(data, { page: 7 });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].page, 7);
  assert.equal(blocks[0].text, "B Good morning! What a lovely day!");
});

test("harf/raqamsiz va juda qisqa qator tashlanadi (\"4 3\", \"|\")", () => {
  const data = recognition([
    [line("Sleep well and dream about the sea."), { words: [word("4"), word("3")] }, { words: [word("|")] }],
  ]);
  const { blocks } = ocr.recognitionToBlocks(data, { page: 1 });
  assert.equal(blocks[0].text, "Sleep well and dream about the sea.");
});

test("faqat saqlangan so'zlar sanaladi (harf va ishonch)", () => {
  const data = recognition([[{ words: [word("Hello", 80), word("xq", 10)] }, line("abc def")]]);
  const result = ocr.recognitionToBlocks(data, { page: 1 });
  assert.equal(result.letters, 5 + 6);
  assert.equal(result.weighted, 5 * 80 + 6 * 90);
});

/* ────────────────────────── SARLAVHA ────────────────────────── */

test("baland qator O'ZI sarlavha EMAS — skanerda balandlik ishonchsiz (o'lchangan)", () => {
  // Headway: "Hernandez Blanco" (rasm yorlig'i) odatiy qatordan 2.4× baland.
  const data = recognition([
    [line("Hernandez Blanco", { height: 90 })],
    [line("Is he a taxi driver? Is he a police officer?")],
  ]);
  const { blocks } = ocr.recognitionToBlocks(data, { page: 28 });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].heading, null);
});

test("kalit so'z + raqam — sarlavha va bo'lim matnining boshida (lotin va kirill)", () => {
  for (const title of ["Unit 4 Family and friends", "Unit4 Family", "3-bob. Kasr sonlar", "Глава 3 Дроби"]) {
    const data = recognition([[line(title)], [line("Look at the photos and talk about the people.")]]);
    const { blocks } = ocr.recognitionToBlocks(data, { page: 1 });
    assert.equal(blocks.length, 1, title);
    assert.equal(blocks[0].heading, title);
    assert.ok(blocks[0].text.startsWith(`${title}\n`), title);
  }
});

test("matn qatlami naqshi ham kirillcha kalitni taniydi (`\\b` faqat ASCII ni biladi)", () => {
  const { HEADING_PREFIX } = require("../src/helpers/bookText.helpers");
  for (const title of ["Глава 3. Дроби", "Тема 5", "Урок 2"]) {
    assert.ok(HEADING_PREFIX.test(title), title);
  }
  assert.equal(HEADING_PREFIX.test("Units of measurement"), false);
});

test("bet havolalari sanaladi, oddiy raqamlar (matematika) SANALMAYDI", () => {
  const { countPageRefs } = require("../src/helpers/bookText.helpers");
  assert.equal(countPageRefs("Hello! p8 Everyday objects p12 my/your p8 Plurals p13"), 4);
  assert.equal(countPageRefs("Kasr sonlar ......... 23\nTenglamalar ........ 31"), 2);
  assert.equal(countPageRefs("12-bet, 14-sahifa, стр. 5, стр.12, pp. 40"), 5);
  assert.equal(countPageRefs("3/4 + 1/2 = 5/4, 12 x 7 = 84, 1999 yil, 25-mashq"), 0);
  assert.equal(countPageRefs("Look at the Grammar reference p14."), 1);
});

test("raqamsiz kalit ism bo'lishi mumkin — sarlavha EMAS (\"Bob and Sue\")", () => {
  const data = recognition([[line("Bob and Sue are friends")], [line("They live in London.")]]);
  assert.equal(ocr.recognitionToBlocks(data, { page: 1 }).blocks[0].heading, null);
});

test("mashq raqami (\"1 Complete…\") sarlavha EMAS", () => {
  const data = recognition([
    [line("1 Complete the conversations.")],
    [line("2 Put the words in the correct order.")],
    [line("Good morning! How are you today?")],
  ]);
  const { blocks } = ocr.recognitionToBlocks(data, { page: 1 });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].heading, null);
});

test("kalit so'zli qatorning ishonchi past bo'lsa sarlavha bo'lmaydi", () => {
  const data = recognition([
    [line("Unit 4 Fmly nd frnds", { confidence: 66 })],
    [line("Listen and check the answers."), line("Practise with your partner.")],
  ]);
  const { blocks } = ocr.recognitionToBlocks(data, { page: 1 });
  assert.equal(blocks[0].heading, null);
});

/* ────────────────────────── QATORLARNI QO'SHISH ────────────────────────── */

test("abzas ichidagi qatorlar bo'sh joy bilan, abzaslar yangi qator bilan", () => {
  const data = recognition([
    [line("Listen and check. Practise the"), line("conversations with a partner.")],
    [line("Go online for more speaking practice.")],
  ]);
  const { blocks } = ocr.recognitionToBlocks(data, { page: 1 });
  assert.equal(
    blocks[0].text,
    "Listen and check. Practise the conversations with a partner.\nGo online for more speaking practice.",
  );
});

test("bo'sh natija xato bermaydi", () => {
  assert.deepEqual(ocr.recognitionToBlocks({}, { page: 1 }), { blocks: [], letters: 0, weighted: 0 });
  assert.deepEqual(ocr.recognitionToBlocks(null, { page: 1 }).blocks, []);
});

/* ────────────────────────── YOZUV VA TIL ────────────────────────── */

test("yozuv — ishonch bo'yicha; namunada matn bo'lmasa null", () => {
  assert.equal(
    ocr.pickScript({ latin: { letters: 1000, weighted: 80000 }, cyrillic: { letters: 300, weighted: 10800 } }),
    "latin",
  );
  assert.equal(
    ocr.pickScript({ latin: { letters: 40, weighted: 1680 }, cyrillic: { letters: 120, weighted: 11400 } }),
    "cyrillic",
  );
  assert.equal(ocr.pickScript({ latin: { letters: 5, weighted: 450 }, cyrillic: { letters: 3, weighted: 90 } }), null);
});

test("lotin ichida: ingliz darsligi — eng (dialog va topshiriqlar)", () => {
  const sample =
    "A Good morning! B Good morning! What a lovely day! Listen and check. " +
    "Practise the conversations with your partner. Where do you live? Ask and answer.";
  assert.equal(ocr.pickLanguageInScript("latin", sample), "eng");
});

test("lotin ichida: o'zbekcha — uzb, ingliz modeli `q` ni `g` o'qigan bo'lsa ham", () => {
  const readByEnglishModel =
    "3-bob. Kasr sonlar va ularning xossalari Kasr deb birning bir yoki bir nechta teng " +
    "gismidan iborat songa aytiladi. Masalan, uch gism bu misol uchun kerak bo'ladi.";
  assert.equal(ocr.pickLanguageInScript("latin", readByEnglishModel), "uzb");
});

test("kirill ichida: ruscha — rus, o'zbekcha (rus modeli o'qigan shakl) — uzb_cyrl", () => {
  assert.equal(
    ocr.pickLanguageInScript("cyrillic", "Дробью называется число, которое состоит из одной или нескольких частей. Это нужно знать."),
    "rus",
  );
  assert.equal(
    ocr.pickLanguageInScript("cyrillic", "Каср деб бирнинг бир ёки бир нечта тенг кисмидан иборат сонга айтилади ва хам улар учун керак."),
    "uzb_cyrl",
  );
});

test("yordamchi so'z yo'q (formulalar, so'z ro'yxati) — yozuvning sinovchi modeli", () => {
  assert.equal(ocr.pickLanguageInScript("latin", "3/4 = 0,75 12 x 7 84"), "eng");
  assert.equal(ocr.pickLanguageInScript("cyrillic", ""), "rus");
});

test("apostrof yordamchi so'zni buzmaydi (\"bo'ladi\" → \"boladi\"), bir harf sanalmaydi", () => {
  assert.equal(ocr.countFunctionWords("Bu to'g'ri bo'ladi", "uzb"), 2);
  assert.equal(ocr.countFunctionWords("A B C a", "eng"), 0);
});

test("har yozuvning birinchi modeli sinovchi va hamma model ro'yxatda", () => {
  assert.equal(ocr.OCR_SCRIPTS.latin[0], "eng");
  assert.equal(ocr.OCR_SCRIPTS.cyrillic[0], "rus");
  const all = [...ocr.OCR_SCRIPTS.latin, ...ocr.OCR_SCRIPTS.cyrillic].sort();
  assert.deepEqual(all, [...ocr.OCR_LANGUAGES].sort());
  for (const language of ocr.OCR_LANGUAGES) {
    assert.ok(ocr.OCR_LANGUAGE_LABELS[language], `${language} yorlig'i bor`);
    assert.ok(ocr.FUNCTION_WORDS[language]?.size > 10, `${language} yordamchi so'zlari bor`);
  }
});

/* ────────────────────────── NAMUNA, MASSHTAB, OQIMLAR ────────────────────────── */

test("namuna betlar — kitobning 1/3 va 2/3 qismidan (muqova va mundarija emas)", () => {
  const pages = Array.from({ length: 147 }, (_, i) => i + 1);
  assert.deepEqual(ocr.pickSamplePages(pages), [50, 99]);
  assert.deepEqual(ocr.pickSamplePages([4]), [4]);
  assert.deepEqual(ocr.pickSamplePages([]), []);
});

test("chizish masshtabi: uzun tomon 2200 px, mayda bet ~300 DPI dan oshmaydi", () => {
  assert.equal(Math.round(842 * ocr.renderScale(595, 842)), ocr.RENDER_LONG_SIDE_PX);
  assert.equal(Math.round(1936 * ocr.renderScale(1536, 1936)), ocr.RENDER_LONG_SIDE_PX);
  assert.equal(ocr.renderScale(100, 140), ocr.MAX_RENDER_SCALE);
  assert.equal(ocr.renderScale(0, 0), 1);
});

test("tanish oqimlari: ko'pi bilan 2, bitta yadro API uchun bo'sh", () => {
  assert.equal(ocr.ocrConcurrency(1), 1);
  assert.equal(ocr.ocrConcurrency(2), 1);
  assert.equal(ocr.ocrConcurrency(4), 2);
  assert.equal(ocr.ocrConcurrency(16), 2);
  assert.equal(ocr.ocrConcurrency(undefined), 1);
});

test("model mosligi harflar bo'yicha o'lchanadi (raqam va belgi sanalmaydi)", () => {
  const data = recognition([[{ words: [word("Hello", 80), word("42", 10), word("ab", 50)] }]]);
  assert.deepEqual(ocr.scoreRecognition(data), { letters: 7, weighted: 5 * 80 + 2 * 50 });
});
