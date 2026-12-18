/**
 * DIAGNOSTIKA — MOSLASHTIRISH (`match`) VA TARTIBLASH (`order`).
 *
 * Qo'riqlanadigan narsalar:
 *   · muhr javob kalitini mijozga ochmaydi (`order` aralashgan, `match`
 *     o'ng tomoni o'z qatorida qolishga majbur emas);
 *   · baholash tartibga sezgir va "hammasi yoki hech narsa";
 *   · `match` javobidagi bo'sh joy elementlarni siljitmaydi;
 *   · natija matni bitta formuladan.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

function fakeModule(request, exports) {
  const path = require.resolve(request);
  require.cache[path] = { id: path, filename: path, loaded: true, exports };
}
fakeModule("../src/config/prisma", {});
fakeModule("../src/config/platformPrisma", {});

const {
  sealSequenceOptions,
  isSequenceCorrect,
  sequenceAnswerText,
  sequenceCorrectText,
} = require("../src/helpers/diagnostic.helpers");
const { _evaluateAnswer } = require("../src/services/diagnosticAttempt.service");

const bank = (texts, rights) =>
  texts.map((text, i) => ({
    id: `b${i}`,
    text,
    image: null,
    position: i,
    matchText: rights ? rights[i] : null,
  }));

/** Muhr qatorlariga mijoz ko'radigan id beradi. */
const seal = (type, options, shuffleOptions = true) =>
  sealSequenceOptions(type, options, { shuffleOptions }).map((row, i) => ({
    ...row,
    id: `r${i}`,
  }));

/** Muhrdan to'g'ri javobni yig'adi (testning o'zi kalitni biladi). */
const correctOrder = (rows) =>
  rows
    .slice()
    .sort((a, b) => a.correctPosition - b.correctPosition)
    .map((r) => r.id);
const correctMatch = (rows) =>
  rows.map((left) => rows.find((r) => r.position === left.correctPosition).id);

test("order: ko'rsatish tartibi HECH QACHON to'g'ri tartib bilan bir xil emas", () => {
  for (let i = 0; i < 50; i += 1) {
    const rows = seal("order", bank(["bir", "ikki"]));
    assert.notDeepEqual(
      rows.map((r) => r.text),
      ["bir", "ikki"],
    );
    assert.deepEqual(
      rows
        .slice()
        .sort((a, b) => a.correctPosition - b.correctPosition)
        .map((r) => r.text),
      ["bir", "ikki"],
    );
  }
});

test("order: faqat aynan to'g'ri ketma-ketlik to'g'ri", () => {
  const rows = seal("order", bank(["a", "b", "c", "d"]));
  const right = correctOrder(rows);
  assert.equal(isSequenceCorrect("order", rows, right), true);
  assert.equal(isSequenceCorrect("order", rows, [...right].reverse()), false);
  assert.equal(isSequenceCorrect("order", rows, right.slice(0, 3)), false);
  assert.equal(sequenceAnswerText("order", rows, right), "a → b → c → d");
  assert.equal(sequenceCorrectText("order", rows), "a → b → c → d");
});

test("match: har chap o'z jufti bilan, o'ng tomonlar qatorlarga tarqatilgan", () => {
  const rights = ["Toshkent", "Moskva", "Parij"];
  let carriedElsewhere = false;
  for (let i = 0; i < 30; i += 1) {
    const rows = seal("match", bank(["O'zbekiston", "Rossiya", "Fransiya"], rights));
    // Har chapning to'g'ri o'ng tomoni — `correctPosition` qatoridagi matn.
    for (const left of rows) {
      const pair = rows.find((r) => r.position === left.correctPosition).matchText;
      assert.equal(pair, rights[["O'zbekiston", "Rossiya", "Fransiya"].indexOf(left.text)]);
    }
    if (rows.some((r) => r.correctPosition !== r.position)) carriedElsewhere = true;
    assert.equal(isSequenceCorrect("match", rows, correctMatch(rows)), true);
  }
  assert.ok(carriedElsewhere, "o'ng tomon hech qachon aralashmadi");
});

test("match: natija matni juftlar bilan", () => {
  const rows = seal("match", bank(["a", "b"], ["1", "2"]), false);
  const answer = correctMatch(rows);
  assert.equal(sequenceAnswerText("match", rows, answer), "a — 1; b — 2");
  assert.equal(sequenceCorrectText("match", rows), "a — 1; b — 2");
});

const question = (type, rows) => ({ type, points: 2, estimatedTime: 60, options: rows });

test("baholash: to'g'ri, xato, bo'sh va to'liq bo'lmagan javob", () => {
  const rows = seal("match", bank(["a", "b", "c"], ["1", "2", "3"]));
  const right = correctMatch(rows);
  const q = question("match", rows);

  const ok = _evaluateAnswer(q, { selectedOptionIds: right });
  assert.equal(ok.isCorrect, true);
  assert.equal(ok.pointsEarned, 2);
  assert.deepEqual(ok.selectedOptionIds, right);

  // Bo'sh joy siljitmaydi: 2-chap tanlanmagan, qolganlari o'z o'rnida.
  const partial = _evaluateAnswer(q, { selectedOptionIds: [right[0], "", right[2]] });
  assert.deepEqual(partial.selectedOptionIds, [right[0], "", right[2]]);
  assert.equal(partial.isCorrect, false);
  assert.equal(partial.isSkipped, false);

  const skipped = _evaluateAnswer(q, { selectedOptionIds: ["", "", ""] });
  assert.equal(skipped.isSkipped, true);

  // Bitta o'ng element ikki joyga qo'yilgan — to'g'ri emas.
  const dup = _evaluateAnswer(q, { selectedOptionIds: [right[0], right[0], right[2]] });
  assert.equal(dup.isCorrect, false);

  assert.throws(
    () => _evaluateAnswer(q, { selectedOptionIds: ["begona", "", ""] }),
    /noma'lum variant/,
  );
});

test("baholash: tartiblash tartibga sezgir", () => {
  const rows = seal("order", bank(["a", "b", "c"]));
  const q = question("order", rows);
  const right = correctOrder(rows);
  assert.equal(_evaluateAnswer(q, { selectedOptionIds: right }).isCorrect, true);
  assert.equal(
    _evaluateAnswer(q, { selectedOptionIds: [right[1], right[0], right[2]] }).isCorrect,
    false,
  );
});
