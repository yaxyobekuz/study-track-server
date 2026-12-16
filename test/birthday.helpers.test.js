const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * TUG'ILGAN KUN — QOIDALAR VA TABRIK MATNI.
 *
 * Qabul mezonlari:
 *   - tug'ilgan kun oy + kun bo'yicha topiladi, yil hisobga olinmaydi
 *   - 29-fevralda tug'ilgan kabisa bo'lmagan yilda 28-FEVRALDA tabriklanadi,
 *     kabisa yilida esa faqat 29-fevralda
 *   - yosh tug'ilgan kuni to'ladi (bir kun oldin hali bitta kam)
 *   - kelajak sana va mavjud bo'lmagan kun rad etiladi
 *   - yosh faqat o'quvchida ko'rsatiladi
 *   - bot xabarida ism HTML sifatida qochiriladi
 */

process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/db?schema=public";

const {
  isBirthdayOn,
  ageOn,
  parseBirthDate,
  buildGreeting,
  buildTelegramGreeting,
} = require("../src/helpers/birthday.helpers");

const day = (iso) => new Date(`${iso}T00:00:00.000Z`);

test("tug'ilgan kun — oy va kun mos kelsa, yildan qat'i nazar", () => {
  assert.equal(isBirthdayOn(day("2010-05-21"), day("2026-05-21")), true);
  assert.equal(isBirthdayOn(day("2010-05-21"), day("2026-05-20")), false);
  assert.equal(isBirthdayOn(day("2010-05-21"), day("2026-06-21")), false);
  assert.equal(isBirthdayOn(null, day("2026-05-21")), false);
});

test("29-fevral — kabisa bo'lmagan yilda 28-fevralda", () => {
  const leapling = day("2012-02-29");
  assert.equal(isBirthdayOn(leapling, day("2026-02-28")), true);
  assert.equal(isBirthdayOn(leapling, day("2026-03-01")), false);
  // Kabisa yilida — faqat o'z kunida, 28-fevralda emas
  assert.equal(isBirthdayOn(leapling, day("2028-02-28")), false);
  assert.equal(isBirthdayOn(leapling, day("2028-02-29")), true);
  // Oddiy 28-fevral tug'ilgani 28-fevralda (ikkalasi ham shu kuni)
  assert.equal(isBirthdayOn(day("2011-02-28"), day("2026-02-28")), true);
});

test("yosh — tug'ilgan kuni to'ladi", () => {
  assert.equal(ageOn(day("2010-05-21"), day("2026-05-21")), 16);
  assert.equal(ageOn(day("2010-05-21"), day("2026-05-20")), 15);
  assert.equal(ageOn(day("2010-05-21"), day("2026-12-16")), 16);
  assert.equal(ageOn(day("2012-02-29"), day("2026-02-28")), 14);
});

test("tug'ilgan sanani o'qish — bo'sh, noto'g'ri va kelajak", () => {
  const today = day("2026-12-16");
  assert.equal(parseBirthDate(undefined, today), undefined);
  assert.equal(parseBirthDate(null, today), null);
  assert.equal(parseBirthDate("", today), null);
  assert.deepEqual(parseBirthDate("2010-05-21", today), day("2010-05-21"));
  // Bugun tug'ilgan chaqaloq — ruxsat
  assert.deepEqual(parseBirthDate("2026-12-16", today), today);

  assert.throws(() => parseBirthDate("2026-12-17", today), /kelajakda/);
  assert.throws(() => parseBirthDate("2010-02-30", today), /mavjud emas/);
  assert.throws(() => parseBirthDate("21.05.2010", today), /format/);
  assert.throws(() => parseBirthDate("1850-01-01", today), /eski/);
});

test("tabrik — yosh faqat o'quvchida, tilak rolga mos", () => {
  const student = buildGreeting({ firstName: "Ali", lastName: "Valiyev", isStudent: true, age: 15 });
  assert.equal(student.title, "Tug'ilgan kuningiz muborak, Ali!");
  assert.equal(student.age, 15);
  assert.ok(student.wishes.some((w) => /Bilim/.test(w.text)));
  assert.ok(student.wishes.some((w) => /sog'-salomatlik/i.test(w.text)));

  const staff = buildGreeting({ firstName: "Dilnoza", isStudent: false, age: 34 });
  assert.equal(staff.age, null);
  assert.ok(staff.wishes.some((w) => /Ishingizda/.test(w.text)));
});

test("bot xabari — ism HTML qochiriladi, murojaat rolga qarab", () => {
  const forParent = buildTelegramGreeting({
    firstName: "Ali<b>",
    lastName: "Valiyev",
    isStudent: true,
    age: 15,
  });
  assert.ok(forParent.includes("Ali&lt;b&gt; Valiyev"));
  assert.ok(!forParent.includes("Ali<b>"));
  assert.ok(forParent.includes("15 yoshga"));
  assert.ok(forParent.includes("Unga tilaymiz"));

  const forStaff = buildTelegramGreeting({ firstName: "Dilnoza", isStudent: false, age: 34 });
  assert.ok(forStaff.includes("Sizga tilaymiz"));
  assert.ok(!forStaff.includes("34"));
});
