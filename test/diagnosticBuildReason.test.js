const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * DIAGNOSTIKA — "SAVOL TOPILMADI" XATOSI SABABINI AYTADI.
 *
 * ⚠️ SHU FAYLDA QOTIRILGAN QOIDALAR:
 *
 *   1. SABAB XABARNING O'ZIDA. Server sababni allaqachon hisoblardi
 *      (`warnings`), lekin u faqat `details` da ketar va paneldagi
 *      `onError` faqat `message` ni ko'rsatardi: ekranda "mavzu
 *      oralig'ini kengaytiring" turar, haqiqiy sabab (AI provayderi
 *      javob bermagani, takror, tashlangan javoblar) esa faqat server
 *      logida qolardi — tuzatish shu sababli noto'g'ri tomonga ketardi.
 *
 *   2. PROVAYDER XATOSI JIM QOLMAYDI. `_ask` xatoni logga yozib `null`
 *      qaytarardi; yuqorida u "savol topilmadi" bo'lib ko'rinardi.
 *
 *   3. AYNI XATO TAKRORLANMAYDI: bitta qatorda 6 tagacha chaqiruv bor,
 *      provayder yiqilganda hammasi AYNI matnni qaytaradi va ro'yxat
 *      o'sha matnning nusxalari bilan to'lib ketardi.
 *
 *   4. BO'SH PAKET HAM SABAB AYTADI: qamrovda mavzu bo'lmasa
 *      `planBatches` bo'sh qaytaradi va funksiya hech narsa demasdan
 *      tugardi.
 */

const {
  noQuestionsMessage,
} = require("../src/helpers/diagnostic.helpers");
const ai = require("../src/services/diagnosticAiQuestion.service");

// ═══════════════════════════════════════════════
// XABAR
// ═══════════════════════════════════════════════

test("xabar: sabab bo'lmasa ham maslahat qoladi (eski xatti-harakat)", () => {
  const message = noQuestionsMessage();
  assert.match(message, /Birorta savol topilmadi/);
  assert.match(message, /Mavzu oralig'ini kengaytiring/);
});

test("xabar: AI sanoqchilari xabarga tushadi", () => {
  const message = noQuestionsMessage(
    { requested: 24, written: 0, duplicates: 24, requests: 6 },
    [],
  );
  assert.match(message, /24 ta savol so'radi, 0 tasi yozildi/);
  assert.match(message, /6 ta chaqiruv/);
  assert.match(message, /24 tasi takror/);
});

test("xabar: faqat bank qatori bo'lsa AI jumlasi YOZILMAYDI", () => {
  // AI chaqirilmagan testda "AI 0 ta savol so'radi" degan jumla
  // foydalanuvchini noto'g'ri tomonga burib yuborardi.
  const message = noQuestionsMessage({ requested: 0, written: 0 }, []);
  assert.ok(!message.includes("AI"), message);
});

test("xabar: sabablar qo'shiladi, lekin UCHTADAN ko'pi emas", () => {
  const message = noQuestionsMessage({ requested: 10 }, [
    "birinchi",
    "ikkinchi",
    "uchinchi",
    "to'rtinchi",
  ]);
  assert.match(message, /Sabab: birinchi; ikkinchi; uchinchi\./);
  assert.ok(!message.includes("to'rtinchi"), message);
});

test("xabar: bo'sh va yaroqsiz sabablar tashlanadi", () => {
  const message = noQuestionsMessage({ requested: 10 }, ["", null, "  ", "haqiqiy"]);
  assert.match(message, /Sabab: haqiqiy\./);
});

// ═══════════════════════════════════════════════
// PROVAYDER XATOSI
// ═══════════════════════════════════════════════

test("provayder: xato bo'lmasa ogohlantirish ham yo'q", () => {
  assert.equal(ai._providerWarning("Ingliz tili", []), null);
  assert.equal(ai._providerWarning("Ingliz tili", null), null);
});

test("provayder: xato matni fan nomi bilan qaytadi", () => {
  const warning = ai._providerWarning("Ingliz tili", ["401 Incorrect API key"]);
  assert.match(warning, /Ingliz tili/);
  assert.match(warning, /AI provayderi javob bermadi/);
  assert.match(warning, /401 Incorrect API key/);
});

test("provayder: AYNI xato bir marta yoziladi", () => {
  const warning = ai._providerWarning("Ingliz tili", [
    "Connection error.",
    "Connection error.",
    "Connection error.",
  ]);
  assert.equal(warning.match(/Connection error\./g).length, 1);
});

test("provayder: uchinchi va keyingi xatolar SANALADI, ro'yxatga kirmaydi", () => {
  const warning = ai._providerWarning("Ingliz tili", ["bir", "ikki", "uch", "to'rt"]);
  assert.match(warning, /bir; ikki/);
  assert.match(warning, /\+2 ta boshqa xato/);
  assert.ok(!warning.includes("uch;"), warning);
});

// ═══════════════════════════════════════════════
// BO'SH QAMROV
// ═══════════════════════════════════════════════

test("paket: mavzusiz qamrovda birorta paket tuzilmaydi", () => {
  // `generateForRow` shu holatda model chaqirmaydi va hech narsa
  // qaytarmaydi — sabab aytilmasa, yuqorida u "savol topilmadi" bo'lib
  // ko'rinardi.
  assert.deepEqual(ai.planBatches({ topics: [], counts: { medium: 5 } }), []);
});
