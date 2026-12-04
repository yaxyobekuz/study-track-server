const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

/**
 * KITOB FAYLINI O'QISH — PDF / WORD / EXCEL.
 *
 * Fayllar shu testning O'ZIDA yasaladi (fixture papkasi yo'q): shunday
 * qilinganda test faylning ichida nima borligini ham tekshiradi va
 * kutilmagan fixture almashishi bo'lmaydi.
 *
 * ⚠️ SHU FAYLDA QOTIRILGAN QOIDALAR:
 *
 *   1. UCHALA FORMAT ham sarlavha + matn bo'lib o'qiladi. Sarlavha —
 *      mavzuni topishdagi eng kuchli signal (`subjectBookGrounding`), ya'ni
 *      uning yo'qolishi butun modulni ishlamaydigan qiladi.
 *
 *   2. FAYL DISKDAN O'QILADI, bufer uzatilmaydi: 300 MB lik darslik
 *      `workerData` bilan nusxalansa, u asosiy jarayonda ham, oqimda ham
 *      bir vaqtda turardi.
 *
 *   3. ESKI `.doc` VA BUZUQ FAYL tushunarli sabab bilan rad etiladi, jim
 *      "bo'sh kitob" bo'lib qolmaydi.
 */

const WORKER = path.join(__dirname, "../src/helpers/subjectBook.worker.js");
const LIMITS = { maxPages: 1200, maxChars: 1800000, maxChunks: 6000 };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "mbsi-book-test-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** Faylni alohida oqimda o'qiydi (servisdagi chaqiruv bilan AYNI shakl). */
function readInWorker(filePath, format) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, {
      workerData: { filePath, format, limits: LIMITS },
    });
    worker.on("message", (message) => {
      // Oraliq "tirikman" xabarlari natija emas (worker sarlavhasi).
      if (message?.type === "progress") return;
      worker.terminate().catch(() => {});
      if (message?.ok) return resolve(message.result);
      const error = new Error(message?.message || "o'qilmadi");
      error.statusCode = message?.statusCode;
      return reject(error);
    });
    worker.once("error", reject);
  });
}

/* ────────────────────────── FAYLLARNI YASASH ────────────────────────── */

/** Minimal, siqilmagan PDF: ikki bet, har betda sarlavha + matn. */
function writePdf(target) {
  const esc = (value) => value.replace(/([\\()])/g, "\\$1");
  const page = (lines) =>
    lines
      .map((line, i) => `BT /F1 12 Tf 72 ${720 - i * 18} Td (${esc(line)}) Tj ET`)
      .join("\n");

  const first = page([
    "1-mavzu. Butun sonlar",
    "Butun sonlar musbat, manfiy sonlar va noldan iborat.",
    "Qo'shish amali o'rin almashtirish xossasiga ega.",
  ]);
  const second = page([
    "2-mavzu. Kasr sonlar",
    "Kasr son ulushni bildiradi: uchdan tort.",
    "Maxraj nolga teng bo'lishi mumkin emas.",
  ]);

  const objects = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>";
  objects[3] =
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>";
  objects[4] = `<< /Length ${Buffer.byteLength(first)} >>\nstream\n${first}\nendstream`;
  objects[5] =
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>";
  objects[6] = `<< /Length ${Buffer.byteLength(second)} >>\nstream\n${second}\nendstream`;
  objects[7] =
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";

  let out = "%PDF-1.4\n";
  const offsets = [];
  for (let i = 1; i < objects.length; i += 1) {
    offsets[i] = Buffer.byteLength(out);
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefAt = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;

  fs.writeFileSync(target, out, "latin1");
  return target;
}

/** `Heading1` uslubi va jadvali bor minimal .docx (OOXML — ZIP ichida XML). */
async function writeDocx(target) {
  const JSZip = require("jszip");
  const paragraph = (text, style) =>
    `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}` +
    `<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
${paragraph("1-mavzu. Butun sonlar", "Heading1")}
${paragraph("Butun sonlar musbat, manfiy sonlar va noldan iborat.")}
${paragraph("2-mavzu. Kasr sonlar", "Heading1")}
${paragraph("Kasr son ulushni bildiradi va maxraji nolga teng bo'lmaydi.")}
<w:tbl><w:tr><w:tc>${paragraph("Birinchi katak")}</w:tc><w:tc>${paragraph("Ikkinchi katak")}</w:tc></w:tr></w:tbl>
</w:body></w:document>`;

  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  zip
    .folder("_rels")
    .file(
      ".rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    );
  zip.folder("word").file("document.xml", document);

  fs.writeFileSync(target, await zip.generateAsync({ type: "nodebuffer" }));
  return target;
}

/** Ikki varaqli .xlsx: darslik matni va tayyor test jadvali. */
function writeXlsx(target) {
  const XLSX = require("xlsx");
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["1-mavzu. Butun sonlar"],
      ["Butun sonlar musbat, manfiy sonlar va noldan iborat."],
      ["Qo'shish amali o'rin almashtirish xossasiga ega."],
    ]),
    "Matematika",
  );
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["Savol", "A", "B", "C", "D", "To'g'ri javob"],
      ["Ikki va ikki nechaga teng?", "3", "4", "5", "6", "B"],
      ["Kasr sonning maxraji nolga teng bo'ladimi?", "Ha", "Yo'q", "Ba'zan", "Bilmayman", "B"],
    ]),
    "Testlar",
  );
  XLSX.writeFile(book, target);
  return target;
}

/* ═══════════════════════════════════════════════
   PDF
   ═══════════════════════════════════════════════ */

test("PDF: bet raqami, sarlavha va matn o'qiladi", async () => {
  const file = writePdf(path.join(TMP, "kitob.pdf"));
  const result = await readInWorker(file, "pdf");

  assert.equal(result.pageCount, 2);
  assert.equal(result.truncated, false);
  assert.ok(result.chunks.length >= 2, `bo'laklar: ${result.chunks.length}`);

  const first = result.chunks[0];
  assert.equal(first.page, 1);
  assert.match(first.heading, /Butun sonlar/);
  // ⚠️ Sarlavha matnning O'ZIDA ham bo'lishi kerak: mavzu nomi faqat
  // `heading` ustunida qolsa, promptga ketadigan parchada ko'rinmasdi.
  assert.match(first.text, /1-mavzu\. Butun sonlar/);
  assert.match(first.text, /musbat, manfiy sonlar/);

  const second = result.chunks.find((chunk) => chunk.page === 2);
  assert.ok(second, "ikkinchi bet o'qilishi kerak");
  assert.match(second.heading, /Kasr sonlar/);
});

test("PDF: buzuq fayl tushunarli sabab bilan rad etiladi", async () => {
  const file = path.join(TMP, "buzuq.pdf");
  fs.writeFileSync(file, "bu PDF emas, oddiy matn");
  await assert.rejects(() => readInWorker(file, "pdf"), (error) => {
    assert.equal(error.statusCode, 400, "foydalanuvchi xatosi 400 bo'lishi kerak");
    assert.match(error.message, /PDF/);
    return true;
  });
});

/* ═══════════════════════════════════════════════
   WORD
   ═══════════════════════════════════════════════ */

test("WORD: `Heading` uslubi SARLAVHA bo'lib ajraladi", async () => {
  const file = await writeDocx(path.join(TMP, "kitob.docx"));
  const result = await readInWorker(file, "docx");

  assert.equal(result.chunks.length, 2, "ikki bo'lim — ikki bo'lak");
  assert.equal(result.chunks[0].heading, "1-mavzu. Butun sonlar");
  assert.match(result.chunks[0].text, /^1-mavzu\. Butun sonlar/);
  assert.match(result.chunks[0].text, /musbat, manfiy sonlar/);

  assert.equal(result.chunks[1].heading, "2-mavzu. Kasr sonlar");
  // Jadval kataklari ham matnga tushadi (savol tuzish uchun ma'lumot).
  assert.match(result.chunks[1].text, /Birinchi katak/);
});

test("WORD: eski `.doc` (ZIP emas) tushunarli sabab bilan rad etiladi", async () => {
  const file = path.join(TMP, "eski.docx");
  // Eski `.doc` — ZIP emas, OLE binar: mammoth uni ochib bo'lmaydi.
  fs.writeFileSync(file, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  await assert.rejects(() => readInWorker(file, "docx"), (error) => {
    assert.equal(error.statusCode, 400);
    assert.match(error.message, /Word/);
    return true;
  });
});

/* ═══════════════════════════════════════════════
   EXCEL
   ═══════════════════════════════════════════════ */

test("EXCEL: HAR VARAQ alohida bo'lak, varaq nomi sarlavha bo'ladi", async () => {
  const file = writeXlsx(path.join(TMP, "kitob.xlsx"));
  const result = await readInWorker(file, "xlsx");

  assert.equal(result.pageCount, 2, "varaqlar soni");
  assert.equal(result.chunks.length, 2);

  assert.equal(result.chunks[0].heading, "Matematika");
  assert.match(result.chunks[0].text, /Butun sonlar/);

  // Tayyor test varag'i: qatorlar "|" bilan ajratilib o'qiladi, ya'ni
  // savol, variantlar va javob kaliti bitta qatorda ko'rinadi.
  assert.equal(result.chunks[1].heading, "Testlar");
  assert.match(result.chunks[1].text, /Ikki va ikki nechaga teng\? \| 3 \| 4 \| 5 \| 6 \| B/);
});

test("EXCEL: buzuq fayl tushunarli sabab bilan rad etiladi", async () => {
  const file = path.join(TMP, "buzuq.xlsx");
  fs.writeFileSync(file, "bu Excel emas");
  await assert.rejects(() => readInWorker(file, "xlsx"), (error) => {
    assert.equal(error.statusCode, 400);
    return true;
  });
});

/* ═══════════════════════════════════════════════
   UMUMIY
   ═══════════════════════════════════════════════ */

test("noma'lum format rad etiladi", async () => {
  const file = path.join(TMP, "boshqa.bin");
  fs.writeFileSync(file, "matn");
  await assert.rejects(() => readInWorker(file, "txt"), (error) => {
    assert.equal(error.statusCode, 400);
    return true;
  });
});
