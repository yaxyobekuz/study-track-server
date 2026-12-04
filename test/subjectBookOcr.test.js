const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Worker } = require("worker_threads");
const { createCanvas } = require("@napi-rs/canvas");

/**
 * SKANER QILINGAN KITOB — UCHIDAN-UCHIGACHA (haqiqiy oqim, haqiqiy model).
 *
 * Qoida: `.claude/rules/education.md` §16 ("Skaner qilingan kitob").
 *
 * ⚠️ NIMA UCHUN. Headway kabi darsliklar skaner qilingan PDF bo'lib keladi:
 * har bet bitta JPEG, matn qatlami UMUMAN yo'q. Ilgari ular "matn
 * topilmadi" bilan rad etilardi (2026-12-04). Bu yerda xuddi shunday PDF
 * bayt darajasida yasaladi va oqim uni o'qiy olishi tekshiriladi.
 *
 * ⚠️ SHU FAYLDA QOTIRILGAN QOIDALAR:
 *   1. Matn qatlami yo'q bet RASMDAN tanilib, oddiy bo'lak bo'ladi.
 *   2. Til O'LCHANADI: ingliz, o'zbek (lotin) va rus matni o'z modeli bilan
 *      o'qiladi — kitob qatoridagi guruh tili ishlatilmaydi.
 *   3. Aralash kitobda faqat matnsiz bet tanishga beriladi va bet tartibi
 *      saqlanadi.
 *   4. Matnsiz rasm (bo'sh bet) — bo'sh natija, xato emas: sababni servis
 *      aytadi (`_emptyReason`).
 */

const WORKER = path.join(__dirname, "../src/helpers/subjectBook.worker.js");
const LIMITS = { maxPages: 1200, maxChars: 1800000, maxChunks: 6000 };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "mbsi-ocr-test-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** Faylni alohida oqimda o'qiydi; oraliq xabarlarni ham yig'adi. */
function readInWorker(filePath) {
  return new Promise((resolve, reject) => {
    const progress = [];
    const worker = new Worker(WORKER, {
      workerData: { filePath, format: "pdf", limits: LIMITS },
    });
    worker.on("message", (message) => {
      if (message?.type === "progress") {
        progress.push(message);
        return;
      }
      worker.terminate().catch(() => {});
      if (message?.ok) return resolve({ ...message.result, progress });
      return reject(new Error(message?.message || "o'qilmadi"));
    });
    worker.once("error", reject);
  });
}

/* ────────────────────────── FAYLLARNI YASASH ────────────────────────── */

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;

/**
 * Skaner qilingan betga o'xshash JPEG: oq fon, qora matn.
 *
 * @param {Array<{text: string, size?: number}>} lines
 */
function scannedJpeg(lines) {
  const width = 1240;
  const height = 1754;
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#111111";
  let y = 160;
  for (const line of lines) {
    const size = line.size || 34;
    context.font = `${size}px serif`;
    context.fillText(line.text, 110, y);
    y += Math.round(size * 1.9);
  }
  return { data: canvas.toBuffer("image/jpeg", 92), width, height };
}

/**
 * PDF yasaydi: har bet yo RASM (skaner), yo MATN qatlami.
 *
 * ⚠️ BAYT DARAJASIDA: JPEG ikkilik ma'lumot, ya'ni `xref` siljishlari
 * `Buffer` uzunligidan hisoblanadi (satr uzunligidan emas).
 *
 * @param {string} target
 * @param {Array<{image?: {data: Buffer, width: number, height: number}, lines?: string[]}>} pages
 */
function writePdf(target, pages) {
  const objects = [null, null, null];
  const kids = [];
  const fontRef = 3;
  objects[fontRef] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";

  for (const page of pages) {
    const pageRef = objects.length;
    const contentRef = pageRef + 1;
    kids.push(`${pageRef} 0 R`);

    if (page.image) {
      const imageRef = pageRef + 2;
      const content = `q ${PAGE_WIDTH} 0 0 ${PAGE_HEIGHT} 0 0 cm /Im0 Do Q`;
      objects[pageRef] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}]` +
        ` /Resources << /XObject << /Im0 ${imageRef} 0 R >> >> /Contents ${contentRef} 0 R >>`;
      objects[contentRef] = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`;
      objects[imageRef] = Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width ${page.image.width} /Height ${page.image.height}` +
            ` /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.image.data.length} >>\nstream\n`,
          "latin1",
        ),
        page.image.data,
        Buffer.from("\nendstream", "latin1"),
      ]);
    } else {
      const esc = (value) => value.replace(/([\\()])/g, "\\$1");
      const content = (page.lines || [])
        .map((line, i) => `BT /F1 12 Tf 72 ${760 - i * 18} Td (${esc(line)}) Tj ET`)
        .join("\n");
      objects[pageRef] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}]` +
        ` /Resources << /Font << /F1 ${fontRef} 0 R >> >> /Contents ${contentRef} 0 R >>`;
      objects[contentRef] = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`;
    }
  }

  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;

  const parts = [Buffer.from("%PDF-1.4\n", "latin1")];
  let size = parts[0].length;
  const offsets = [];
  for (let i = 1; i < objects.length; i += 1) {
    offsets[i] = size;
    const body = Buffer.isBuffer(objects[i]) ? objects[i] : Buffer.from(objects[i], "latin1");
    const chunk = Buffer.concat([
      Buffer.from(`${i} 0 obj\n`, "latin1"),
      body,
      Buffer.from("\nendobj\n", "latin1"),
    ]);
    parts.push(chunk);
    size += chunk.length;
  }
  let tail = `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i += 1) {
    tail += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  tail += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`;
  parts.push(Buffer.from(tail, "latin1"));

  fs.writeFileSync(target, Buffer.concat(parts));
  return target;
}

const allText = (result) => result.chunks.map((chunk) => chunk.text).join("\n");

/* ────────────────────────── TESTLAR ────────────────────────── */

test("SKANER: matn qatlami yo'q bet rasmdan tanilib bo'lak bo'ladi (ingliz)", async () => {
  const file = writePdf(path.join(TMP, "english.pdf"), [
    {
      image: scannedJpeg([
        { text: "Unit 3 Plants and light", size: 58 },
        { text: "Plants make their food from the light of the sun." },
        { text: "This process is called photosynthesis and it happens" },
        { text: "in the green leaves. What do you know about it?" },
      ]),
    },
    {
      image: scannedJpeg([
        { text: "Water moves from the roots to the leaves of the plant." },
        { text: "Where does the plant get its water? Ask your partner" },
        { text: "and write the answer in your notebook." },
      ]),
    },
  ]);

  const result = await readInWorker(file);
  const text = allText(result).toLowerCase();

  assert.equal(result.ocr.total, 2, "ikkala bet ham tanishga berilgan");
  assert.equal(result.ocr.pages, 2);
  assert.equal(result.ocr.language, "eng");
  assert.ok(result.ocr.confidence >= 70, `ishonch past: ${result.ocr.confidence}`);
  assert.ok(text.includes("photosynthesis"), "asosiy so'z tanilgan");
  assert.ok(text.includes("roots"), "ikkinchi bet ham bor");
  assert.ok(
    result.chunks.some((chunk) => /unit 3/i.test(chunk.heading || "")),
    "katta qator sarlavha bo'ldi",
  );
  assert.ok(
    result.progress.some((message) => message.phase === "ocr"),
    "oqim tanish paytida holat xabarlarini yuboradi",
  );
});

test("SKANER: o'zbekcha (lotin) matn o'zbek modeli bilan o'qiladi — `q` `g` bo'lmaydi", async () => {
  const file = writePdf(path.join(TMP, "uzbek.pdf"), [
    {
      image: scannedJpeg([
        { text: "3-bob. Kasr sonlar va ularning xossalari", size: 44 },
        { text: "Kasr deb birning bir yoki bir nechta teng" },
        { text: "qismidan iborat songa aytiladi. Masalan, to'rtdan" },
        { text: "uch qism quyidagicha yoziladi va bu misol uchun kerak." },
      ]),
    },
  ]);

  const result = await readInWorker(file);
  assert.equal(result.ocr.language, "uzb");
  assert.ok(allText(result).includes("qismidan"), allText(result));
});

test("SKANER: ruscha matn rus modeli bilan o'qiladi", async () => {
  const file = writePdf(path.join(TMP, "russian.pdf"), [
    {
      image: scannedJpeg([
        { text: "Глава 3. Дроби и их свойства", size: 44 },
        { text: "Дробью называется число, которое состоит" },
        { text: "из одной или нескольких равных частей единицы." },
        { text: "Это правило нужно знать, когда мы решаем задачи." },
      ]),
    },
  ]);

  const result = await readInWorker(file);
  assert.equal(result.ocr.language, "rus");
  assert.ok(allText(result).includes("свойства"), allText(result));
});

test("ARALASH: faqat matnsiz bet tanishga beriladi, bet tartibi saqlanadi", async () => {
  const file = writePdf(path.join(TMP, "mixed.pdf"), [
    {
      lines: [
        "1-mavzu. Butun sonlar",
        "Butun sonlar musbat, manfiy sonlar va noldan iborat bo'ladi.",
        "Qo'shish amali o'rin almashtirish xossasiga ega.",
      ],
    },
    {
      image: scannedJpeg([
        { text: "Plants make their food from the light of the sun." },
        { text: "This process is called photosynthesis and it happens" },
        { text: "in the green leaves of the plant." },
      ]),
    },
  ]);

  const result = await readInWorker(file);
  assert.equal(result.ocr.total, 1, "matnli bet tanishga berilmadi");

  const text = allText(result);
  const first = text.indexOf("Butun sonlar");
  const second = text.toLowerCase().indexOf("photosynthesis");
  assert.ok(first >= 0 && second >= 0, text);
  assert.ok(first < second, "1-bet matni 2-betdan oldin turadi");
});

test("BO'SH RASM: matn yo'q — bo'sh natija, xato emas (sababini servis aytadi)", async () => {
  const file = writePdf(path.join(TMP, "blank.pdf"), [{ image: scannedJpeg([]) }]);

  const result = await readInWorker(file);
  assert.equal(result.chunks.length, 0);
  assert.equal(result.ocr.total, 1);
  assert.equal(result.ocr.unavailable, null);
});
