const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * KITOB MATNI — BO'LAKLASH VA MAVZUNI TOPISH.
 *
 * ⚠️ SHU FAYLDA QOTIRILGAN QOIDALAR:
 *
 *   1. APOSTROF SOLISHTIRISHGA TA'SIR QILMAYDI. Fayllarda `o'` yetti xil
 *      belgi bilan yoziladi; ikki tomonda ham tashlab yuborilmasa, mavzu
 *      nomi kitob matni bilan hech qachon mos kelmasdi.
 *
 *   2. QO'SHIMCHA FARQI MOSLIKNI BUZMAYDI ("son" → "sonlar" →
 *      "sonlarning"), lekin 4 belgidan qisqa so'zlar faqat AYNAN teng
 *      bo'lganda mos keladi: "bir" prefiksi "birikma", "birinchi" ni ham
 *      tutib, ballni ma'nosiz qilardi.
 *
 *   3. SO'Z O'RTASIDAN KESILMAYDI: kesilgan so'z ham qidiruvda, ham
 *      promptda zarar qiladi.
 *
 *   4. SARLAVHA — ENG KUCHLI SIGNAL: darslikda mavzu nomi aynan sarlavha
 *      bo'lib turadi va undan keyin mavzuning mazmuni keladi.
 */

const bt = require("../src/helpers/bookText.helpers");

// ═══════════════════════════════════════════════
// NORMALLASHTIRISH VA SO'ZLARGA AJRATISH
// ═══════════════════════════════════════════════

test("normallashtirish: apostrofning HAR XIL belgilari bitta kalitga tushadi", () => {
  const forms = ["o'rin", "oʻrin", "o’rin", "o‘rin", "oʼrin", "orin"];
  const keys = new Set(forms.map((value) => bt.normalizeForMatch(value)));
  assert.equal(keys.size, 1, `turli yozilish turli kalit berdi: ${[...keys]}`);
  assert.equal([...keys][0], "orin");
});

test("normallashtirish: tinish belgisi va registr ajratgichga aylanadi", () => {
  assert.equal(
    bt.normalizeForMatch("  1-MAVZU.  Butun   sonlar!!! "),
    "1 mavzu butun sonlar",
  );
});

test("normallashtirish: kirill harflari saqlanadi", () => {
  assert.equal(bt.normalizeForMatch("Целые числа."), "целые числа");
});

test("so'zlar: struktura so'zlari (mavzu, dars, bob) tashlanadi", () => {
  // ⚠️ Ular mavzu nomida ham, kitobning har betida ham uchraydi — ya'ni
  // hech narsani ajratmaydi, lekin ballni ko'tarib boshqa bo'lakni "mos"
  // qilib qo'yardi.
  assert.deepEqual(bt.tokenize("1-mavzu. Butun sonlar"), ["butun", "sonlar"]);
  assert.deepEqual(bt.tokenize("Глава 3. Целые числа"), ["целые", "числа"]);
});

test("so'zlar: bir harfli bo'laklar hisobga olinmaydi", () => {
  assert.deepEqual(bt.tokenize("a b sonlar c"), ["sonlar"]);
});

// ═══════════════════════════════════════════════
// BO'LAKLARGA AJRATISH
// ═══════════════════════════════════════════════

const longText = (sentence, times) =>
  Array.from({ length: times }, () => sentence).join(" ");

test("bo'laklash: so'z O'RTASIDAN kesilmaydi", () => {
  // Tinish belgisi yo'q, juda uzun matn — eng qattiq holat.
  const words = Array.from({ length: 900 }, (_, i) => `so'z${i}`);
  const { chunks } = bt.buildChunks([{ text: words.join(" ") }]);

  assert.ok(chunks.length > 1, "uzun matn bo'linishi kerak");
  for (const chunk of chunks) {
    for (const word of chunk.text.split(/\s+/).filter(Boolean)) {
      assert.ok(
        /^so'z\d+$/.test(word),
        `kesilgan so'z topildi: ${JSON.stringify(word)}`,
      );
    }
  }
});

test("bo'laklash: har bo'lak chegaradan oshmaydi", () => {
  const { chunks } = bt.buildChunks([
    { text: longText("Butun sonlar musbat va manfiy bo'lishi mumkin.", 300) },
  ]);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(
      chunk.text.length <= bt.CHUNK_MAX_CHARS,
      `bo'lak uzunligi ${chunk.text.length} > ${bt.CHUNK_MAX_CHARS}`,
    );
  }
});

test("bo'laklash: sarlavha va bet har bo'lakka ERGASHADI", () => {
  const { chunks } = bt.buildChunks([
    { page: 7, heading: "1-mavzu", text: longText("Matn bo'lagi.", 200) },
  ]);
  assert.ok(chunks.length >= 1);
  for (const chunk of chunks) {
    assert.equal(chunk.heading, "1-mavzu");
    assert.equal(chunk.page, 7);
  }
});

test("bo'laklash: qisqa bo'lak TASHLANMAYDI, keyingisiga qo'shiladi", () => {
  // PDF'da sarlavha ko'pincha o'z abzasida yolg'iz turadi — uni tashlab
  // yuborish aynan eng qimmatli signalni yo'qotardi.
  const { chunks } = bt.buildChunks([
    {
      heading: "2-mavzu. Kasr sonlar",
      text: `2-mavzu. Kasr sonlar\n${longText("Kasr son ulushni bildiradi.", 20)}`,
    },
  ]);
  assert.equal(chunks.length, 1);
  assert.match(chunks[0].text, /^2-mavzu\. Kasr sonlar/);
});

test("bo'laklash: harfi kam bo'lak (bet raqamlari) yozilmaydi", () => {
  const { chunks } = bt.buildChunks([{ text: "12\n13\n14\n15\n16" }]);
  assert.equal(chunks.length, 0);
});

test("bo'laklash: chegaraga yetilsa `truncated` bayrog'i qaytadi", () => {
  const { chunks, truncated } = bt.buildChunks(
    [{ text: longText("Uzun matn bo'lagi shu yerda.", 500) }],
    { maxChunks: 2 },
  );
  assert.equal(chunks.length, 2);
  assert.equal(truncated, true, "jim kesish TAQIQLANADI — bayroq qaytishi kerak");
});

test("bo'laklash: bo'sh kirish bo'sh natija beradi", () => {
  assert.deepEqual(bt.buildChunks([]).chunks, []);
  assert.deepEqual(bt.buildChunks(null).chunks, []);
  assert.deepEqual(bt.buildChunks([{ text: "" }]).chunks, []);
});

// ═══════════════════════════════════════════════
// MAVZUNI TOPISH
// ═══════════════════════════════════════════════

const corpusOf = (chunks) => bt.buildCorpusIndex(chunks);

test("qidiruv: QO'SHIMCHA farqi moslikni buzmaydi", () => {
  const index = corpusOf([
    { heading: null, text: "Butun sonlarning xossalari va ularning qo'shilishi." },
  ]);
  const entry = index.entries[0];
  assert.equal(bt.lookup(entry, "son"), 0, "3 harfli so'z faqat AYNAN teng bo'lsa");
  assert.ok(bt.lookup(entry, "sonlar") > 0, "qo'shimchali shakl topilishi kerak");
  assert.ok(bt.lookup(entry, "xossa") > 0, "prefiks bo'yicha topilishi kerak");
});

test("qidiruv: 4 belgidan qisqa so'z prefiks bilan MOS KELMAYDI", () => {
  const index = corpusOf([{ heading: null, text: "Birikmalar va birinchi qoida." }]);
  assert.equal(bt.lookup(index.entries[0], "bir"), 0);
});

test("qidiruv: sarlavhada mos kelgan bo'lak ANCHA yuqori ball oladi", () => {
  const chunks = [
    {
      heading: "Kasr sonlar",
      text: "Kasr son ulushni bildiradi. Maxraj nolga teng bo'lmaydi.",
    },
    {
      heading: "Butun sonlar",
      text: "Butun sonlar haqida gap ketganda kasr sonlar ham eslatiladi.",
    },
  ];
  const index = corpusOf(chunks);
  const query = bt.buildTopicQuery({ name: "Kasr sonlar" });

  const first = bt.scoreChunk(index.entries[0], query, index);
  const second = bt.scoreChunk(index.entries[1], query, index);

  assert.equal(first.viaHeading, true);
  assert.equal(second.viaHeading, false);
  assert.ok(first.score > second.score, "sarlavha mosligi yutishi kerak");
});

test("qidiruv: qamrov (`coverage`) mavzu nomining qancha qismi topilganini beradi", () => {
  const index = corpusOf([
    { heading: null, text: "Pifagor teoremasi to'g'ri burchakli uchburchak uchun." },
    { heading: null, text: "Vektorlar ustida amallar bajarish qoidalari mavjud." },
  ]);
  const query = bt.buildTopicQuery({ name: "Pifagor teoremasi" });

  assert.equal(bt.scoreChunk(index.entries[0], query, index).coverage, 1);
  assert.equal(bt.scoreChunk(index.entries[1], query, index).coverage, 0);
});

test("qidiruv: mavzu nomi IBORA bo'lib topilsa alohida belgilanadi", () => {
  const index = corpusOf([
    { heading: null, text: "Mexanikada nyuton qonunlari asosiy o'rin tutadi." },
  ]);
  const query = bt.buildTopicQuery({ name: "Nyuton qonunlari" });
  assert.equal(bt.scoreChunk(index.entries[0], query, index).viaPhrase, true);
});

test("qidiruv: mazmun so'zlari nomdan KAM vazn oladi", () => {
  // Teng vazn berilsa, "nimalar o'rgatiladi" ustunidagi umumiy so'zlar
  // butun kitobga mos kelib, mavzuni topishni buzardi.
  const index = corpusOf([
    { heading: null, text: "Kasr sonlar ulush tushunchasiga asoslanadi." },
    { heading: null, text: "O'quvchi tushunadi va mustahkamlaydi, ko'nikma hosil qiladi." },
  ]);
  const query = bt.buildTopicQuery({
    name: "Kasr sonlar",
    description: "O'quvchi tushunadi va mustahkamlaydi, ko'nikma hosil qiladi",
  });

  const byName = bt.scoreChunk(index.entries[0], query, index);
  const byDescription = bt.scoreChunk(index.entries[1], query, index);
  assert.ok(byName.score > byDescription.score);
});

test("qidiruv: bitta so'zli nom uchun IBORA qidiruvi yozilmaydi", () => {
  // Aks holda bitta so'z ikki marta (so'z + ibora) ball berardi.
  assert.equal(bt.buildTopicQuery({ name: "Vektorlar" }).phrase, null);
  assert.equal(bt.buildTopicQuery({ name: "Kasr sonlar" }).phrase, "kasr sonlar");
});

test("qidiruv: kam uchraydigan so'z ko'proq vazn oladi (idf)", () => {
  const chunks = Array.from({ length: 10 }, () => ({
    heading: null,
    text: "Sonlar haqida umumiy ma'lumot beriladi.",
  }));
  chunks.push({ heading: null, text: "Pifagor teoremasi va sonlar." });
  const index = corpusOf(chunks);

  assert.ok(
    bt.idf(index, "pifagor") > bt.idf(index, "sonlar"),
    "noyob so'z ko'proq vazn olishi kerak",
  );
});
