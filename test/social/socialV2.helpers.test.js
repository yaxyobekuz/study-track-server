const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * 2026-11-27 QARORLARI — sof qoidalar (bazasiz).
 *
 * Istoriya auditoriyasi va sonlar, o'quvchi yuklashi, dumaloq video xabar,
 * lenta videosi chegarasi, MP4 davomiyligi, ota-ona xabari oynalari, PIN
 * shifrlash, YouTube havolasi va avatar katalogi kodi.
 */

const {
  validateUploadRequest,
  ruleFor,
  MB,
} = require("../../src/helpers/socialMedia.helpers");
const { readMvhdDurationMs } = require("../../src/helpers/mp4Duration.helpers");
const pm = require("../../src/helpers/parentMessage.helpers");
const { encryptPin, decryptPin } = require("../../src/helpers/parentalPinVault.helpers");
const { assertPreset } = require("../../src/helpers/socialAvatar.helpers");
const story = require("../../src/services/story.service");
const { parseYoutubeId } = require("../../src/services/feed.service");

/* ─────────────────────── ISTORIYA ─────────────────────── */

test("matnli istoriya: fon kodi majburiy, noma'lum kod 400, 300 belgidan oshmaydi", () => {
  const ok = story.parseStoryBody({ text: "Salom", background: "bg07" });
  assert.equal(ok.type, "text");
  assert.equal(ok.audience, "everyone");

  assert.throws(() => story.parseStoryBody({ text: "Salom", background: "bg13" }), /Fon kodi/);
  assert.throws(() => story.parseStoryBody({ text: "x".repeat(301), background: "bg01" }), /300/);
  assert.throws(
    () => story.parseStoryBody({ text: "Salom", background: "bg01", uploadId: "a".repeat(24) }),
    /ikkalasi birga emas/,
  );
  assert.throws(() => story.parseStoryBody({ uploadId: "a".repeat(24), audience: "parents" }), /Auditoriya/);
  assert.equal(story.parseStoryBody({ uploadId: "a".repeat(24), audience: "staff" }).audience, "staff");
});

test("sonlar: o'quvchi va ota-onaga HECH NARSA, aktivda xodimga layk/izoh, keyin faqat muallifga", () => {
  const active = { authorId: "A", expiresAt: new Date(Date.now() + 3600e3), viewsCount: 9, likesCount: 4, commentsCount: 2 };
  const expired = { ...active, expiresAt: new Date(Date.now() - 1000) };
  const staff = { id: "S", kind: "staff", isModerator: false };
  const author = { id: "A", kind: "staff", isModerator: false };

  assert.deepEqual(story.visibleCounts(active, { id: "X", kind: "student" }), {});
  assert.deepEqual(story.visibleCounts(active, { id: "X", kind: "parent" }), {});
  assert.deepEqual(story.visibleCounts(active, staff), { likesCount: 4, commentsCount: 2 });
  assert.deepEqual(story.visibleCounts(expired, staff), {});
  assert.deepEqual(story.visibleCounts(expired, author), { viewsCount: 9, likesCount: 4, commentsCount: 2 });
});

/* ─────────────────────── YUKLASH ─────────────────────── */

test("o'quvchi istoriya va avatar uchun yuklay olmaydi (403), chat uchun ovoz va rasm — mumkin", () => {
  const student = { isStaff: false };
  for (const purpose of ["story", "avatar"]) {
    assert.throws(
      () => validateUploadRequest({ purpose, kind: "image", mime: "image/jpeg", size: 1000 }, student),
      (error) => error.statusCode === 403,
    );
  }
  assert.doesNotThrow(() =>
    validateUploadRequest({ purpose: "chat", kind: "image", mime: "image/jpeg", size: 1000 }, student),
  );
});

test("5 daqiqadan uzun yoki 5 MB dan katta ovoz rad etiladi", () => {
  const base = { purpose: "chat", kind: "voice", mime: "audio/m4a" };
  assert.throws(() => validateUploadRequest({ ...base, size: 6 * MB }, { isStaff: false }), /5 MB/);
  assert.throws(
    () => validateUploadRequest({ ...base, size: 1000, durationMs: 301_000 }, { isStaff: false }),
    /300 sekund/,
  );
});

test("dumaloq video xabar: faqat xodim, kvadrat, ≤ 8 MB, ≤ 60 s", () => {
  const base = { purpose: "chat", kind: "video_note", mime: "video/mp4", size: 1000 };
  assert.throws(() => validateUploadRequest(base, { isStaff: false }), (e) => e.statusCode === 403);
  assert.throws(() => validateUploadRequest({ ...base, width: 480, height: 640 }, { isStaff: true }), /kvadrat/);
  assert.throws(() => validateUploadRequest({ ...base, size: 9 * MB }, { isStaff: true }), /8 MB/);
  assert.equal(validateUploadRequest({ ...base, width: 480, height: 480 }, { isStaff: true }).kind, "video_note");
});

test("lenta videosi: ≤ 500 MB va ≤ 10 daqiqa, mov ham; istoriya chegarasi o'zgarmaydi", () => {
  assert.equal(ruleFor("video", "feed").maxBytes, 500 * MB);
  assert.equal(ruleFor("video", "story").maxBytes, 25 * MB);
  assert.doesNotThrow(() =>
    validateUploadRequest(
      { purpose: "feed", kind: "video", mime: "video/quicktime", size: 400 * MB, durationMs: 590_000 },
      { isStaff: true },
    ),
  );
  assert.throws(
    () =>
      validateUploadRequest(
        { purpose: "feed", kind: "video", mime: "video/mp4", size: 1000, durationMs: 601_000 },
        { isStaff: true },
      ),
    /600 sekund/,
  );
});

test("to'lov cheki faqat rasm", () => {
  assert.doesNotThrow(() =>
    validateUploadRequest(
      { purpose: "tuition_receipt", kind: "image", mime: "image/png", size: 1000 },
      { isStaff: true },
    ),
  );
  assert.throws(() =>
    validateUploadRequest(
      { purpose: "tuition_receipt", kind: "file", mime: "application/pdf", size: 1000 },
      { isStaff: true },
    ),
  );
});

/* ─────────────────────── MP4 DAVOMIYLIGI ─────────────────────── */

/** Sintetik `mvhd` qutisi (version 0). */
function mvhd(timescale, duration, version = 0) {
  const body = Buffer.alloc(version === 0 ? 100 : 112);
  body[0] = version;
  if (version === 0) {
    body.writeUInt32BE(timescale, 12);
    body.writeUInt32BE(duration, 16);
  } else {
    body.writeUInt32BE(timescale, 20);
    body.writeBigUInt64BE(BigInt(duration), 24);
  }
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8, 0);
  header.write("mvhd", 4, "ascii");
  return Buffer.concat([Buffer.alloc(40, 7), header, body]);
}

test("MP4 davomiyligi `mvhd` dan o'qiladi (v0 va v1), topilmasa null", () => {
  assert.equal(readMvhdDurationMs(mvhd(1000, 61_500)), 61_500);
  assert.equal(readMvhdDurationMs(mvhd(600, 600 * 650, 1)), 650_000);
  assert.equal(readMvhdDurationMs(Buffer.alloc(500)), null);
});

/* ─────────────────────── OTA-ONA XABARI ─────────────────────── */

test("ota-ona xabari: ertalab 05:00 → 1-dars, dars yo'q bo'lsa 08:30; kechqurun 19:00–20:30", () => {
  const w = pm.dayWindows("2026-12-02", "08:00");
  assert.equal(w.morning.opensAt.toISOString(), "2026-12-02T00:00:00.000Z");
  assert.equal(w.morning.closesAt.toISOString(), "2026-12-02T03:00:00.000Z");
  assert.equal(pm.dayWindows("2026-12-02", null).morning.closesAt.toISOString(), "2026-12-02T03:30:00.000Z");
  assert.equal(pm.currentSlot(w, new Date("2026-12-02T02:59:00Z")), "morning");
  assert.equal(pm.currentSlot(w, new Date("2026-12-02T03:00:00Z")), null);
  assert.equal(pm.currentSlot(w, new Date("2026-12-02T14:00:00Z")), "evening");
  assert.equal(pm.currentSlot(w, new Date("2026-12-02T15:30:00Z")), null);
});

/* ─────────────────────── PIN SHIFRLASH ─────────────────────── */

test("PIN shifrlanadi va faqat o'sha kalit bilan ochiladi; kalitsiz — null", () => {
  const key = "11".repeat(32);
  const secret = encryptPin("4821", key);
  assert.notEqual(secret, null);
  assert.ok(!secret.includes("4821"));
  assert.equal(decryptPin(secret, key), "4821");
  assert.equal(decryptPin(secret, "22".repeat(32)), null);
  assert.equal(encryptPin("4821", ""), null);
});

/* ─────────────────────── LENTA VA AVATAR ─────────────────────── */

test("YouTube: faqat youtube.com va youtu.be, id 11 belgi", () => {
  assert.equal(parseYoutubeId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYoutubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1"), "dQw4w9WgXcQ");
  assert.equal(parseYoutubeId("https://youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYoutubeId("https://vimeo.com/123"), null);
  assert.equal(parseYoutubeId("https://youtube.com.evil.io/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(parseYoutubeId("javascript:alert(1)"), null);
});

test("tayyor avatar: Flutter bilan kelishilgan regex bilan AYNI natija", () => {
  // Flutter jamoasi bergan tekshiruv — server ro'yxati undan chetga chiqmasin.
  const flutter =
    /^(teacher|math|physics|chemistry|biology|geography|history|literature|languages|informatics|art|music|sport|technology|animals|other)-(0[1-9]|10)$/;
  const samples = ["math-03", "teacher-01", "other-10", "math-11", "a07", "cooking-01", "<script>", "art-5"];
  for (const code of samples) {
    let ok = true;
    try {
      assertPreset(code);
    } catch {
      ok = false;
    }
    assert.equal(ok, flutter.test(code), code);
  }
});
