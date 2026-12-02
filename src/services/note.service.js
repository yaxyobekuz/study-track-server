/**
 * SHAXSIY ESLATMALAR — xodimning o'z yozuvlari (mbsi_staff, mbsi_school).
 *
 * Qoida bitta jumlada:
 *
 * > Eslatma FAQAT EGASIGA ko'rinadi; ta'sischi, admin va moderator ham
 * > ko'rmaydi. Egalik har so'rovda `where: { id, userId }` bilan.
 *
 * ⚠️ BEGONA ESLATMA — 404, 403 EMAS: 403 "bunday eslatma bor" degan
 * ma'lumotni sizdirardi.
 *
 * ⚠️ `clientId` IDEMPOTENTLIK KALITI (`@@unique([userId, clientId])`):
 * tarmoq uzilib ilova qayta yuborsa ham, lokal eslatmalar ikki marta
 * import qilinsa ham nusxa chiqmaydi va mavjudi USTIGA YOZILMAYDI.
 */

const platformPrisma = require("../config/platformPrisma");
const { BadRequestError, NotFoundError, ConflictError } = require("../utils/errors");

const TITLE_MAX = 200;
const TEXT_MAX = 20000;
const CLIENT_ID_MAX = 64;
/** Bir odamga eslatmalar chegarasi. */
const MAX_NOTES = 2000;
/** Bitta importda ko'pi bilan. */
const IMPORT_MAX = 500;
const LIST_LIMIT_MAX = 200;

/** Matnni tozalaydi: NUL olib tashlanadi, bosh-oxiri kesiladi. */
function clean(value, max, label) {
  if (value == null) return null;
  const text = String(value).replace(/\u0000/g, "").trim();
  if (!text) return null;
  if (text.length > max) throw new BadRequestError(`${label} ${max} belgidan oshmasligi kerak`);
  return text;
}

function cleanClientId(value) {
  if (value == null || value === "") return null;
  const id = String(value).trim();
  if (!id || id.length > CLIENT_ID_MAX) {
    throw new BadRequestError(`clientId 1..${CLIENT_ID_MAX} belgi bo'lishi kerak`);
  }
  return id;
}

function present(note) {
  return {
    id: note.id,
    clientId: note.clientId,
    title: note.title,
    text: note.text,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  };
}

/**
 * Ro'yxat — yangisi tepada, qidiruv sarlavha va matn bo'yicha.
 *
 * @param {{userId: string, page: number, limit: number, search?: string}} input
 */
async function list({ userId, page = 1, limit = 50, search }) {
  const take = Math.min(LIST_LIMIT_MAX, Math.max(1, limit));
  const skip = (Math.max(1, page) - 1) * take;
  const q = String(search || "").trim();

  const where = {
    userId: String(userId),
    ...(q
      ? {
          OR: [
            { title: { contains: q, mode: "insensitive" } },
            { text: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    platformPrisma.personalNote.count({ where }),
    platformPrisma.personalNote.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take,
    }),
  ]);
  return { total, items: rows.map(present), page: Math.max(1, page), limit: take };
}

async function loadOwn(userId, id) {
  const note = await platformPrisma.personalNote.findFirst({
    where: { id: String(id), userId: String(userId) },
  });
  if (!note) throw new NotFoundError("Eslatma topilmadi");
  return note;
}

async function getOne({ userId, id }) {
  return present(await loadOwn(userId, id));
}

/**
 * Yangi eslatma. `clientId` bor bo'lsa — mavjudi qaytadi (`created: false`).
 */
async function create({ userId, body = {} }) {
  const text = clean(body.text, TEXT_MAX, "Matn");
  if (!text) throw new BadRequestError("Eslatma matni bo'sh");
  const title = clean(body.title, TITLE_MAX, "Sarlavha");
  const clientId = cleanClientId(body.clientId);
  const owner = String(userId);

  if (clientId) {
    const existing = await platformPrisma.personalNote.findUnique({
      where: { userId_clientId: { userId: owner, clientId } },
    });
    if (existing) return { note: present(existing), created: false };
  }

  const count = await platformPrisma.personalNote.count({ where: { userId: owner } });
  if (count >= MAX_NOTES) {
    throw new ConflictError(`Eslatmalar soni ${MAX_NOTES} tadan oshmaydi — keraksizlarini o'chiring`);
  }

  try {
    const note = await platformPrisma.personalNote.create({
      data: { userId: owner, clientId, title, text },
    });
    return { note: present(note), created: true };
  } catch (error) {
    // Parallel ikki so'rov bir xil `clientId` bilan: ikkinchisi mavjudini oladi.
    if (error?.code === "P2002" && clientId) {
      const existing = await platformPrisma.personalNote.findUnique({
        where: { userId_clientId: { userId: owner, clientId } },
      });
      if (existing) return { note: present(existing), created: false };
    }
    throw error;
  }
}

/** Tahrir — `createdAt` o'zgarmaydi. */
async function update({ userId, id, body = {} }) {
  const note = await loadOwn(userId, id);
  const data = {};
  if (body.title !== undefined) data.title = clean(body.title, TITLE_MAX, "Sarlavha");
  if (body.text !== undefined) {
    const text = clean(body.text, TEXT_MAX, "Matn");
    if (!text) throw new BadRequestError("Eslatma matni bo'sh");
    data.text = text;
  }
  if (Object.keys(data).length === 0) return present(note);

  const updated = await platformPrisma.personalNote.update({ where: { id: note.id }, data });
  return present(updated);
}

async function remove({ userId, id }) {
  const { count } = await platformPrisma.personalNote.deleteMany({
    where: { id: String(id), userId: String(userId) },
  });
  if (count !== 1) throw new NotFoundError("Eslatma topilmadi");
  return { id: String(id), deleted: true };
}

/**
 * LOKAL ESLATMALARNI KO'CHIRISH — ilova birinchi ochilishda bir marta.
 *
 * ⚠️ BOR `clientId` O'TKAZIB YUBORILADI va ustiga yozilmaydi: import ikki
 * marta yuborilsa ham ro'yxat ikkilanmaydi. `createdAt` — asl vaqt.
 *
 * @returns {Promise<{imported: number, skipped: number, total: number}>}
 */
async function importNotes({ userId, notes }) {
  if (!Array.isArray(notes)) throw new BadRequestError("`notes` massiv bo'lishi kerak");
  if (notes.length > IMPORT_MAX) {
    throw new BadRequestError(`Bir martada ko'pi bilan ${IMPORT_MAX} ta eslatma`);
  }
  const owner = String(userId);

  const rows = [];
  let skipped = 0;
  for (const raw of notes) {
    try {
      const clientId = cleanClientId(raw?.clientId);
      const text = clean(raw?.text, TEXT_MAX, "Matn");
      if (!clientId || !text) {
        skipped += 1;
        continue;
      }
      const createdAt = raw?.createdAt ? new Date(raw.createdAt) : new Date();
      rows.push({
        userId: owner,
        clientId,
        title: clean(raw?.title, TITLE_MAX, "Sarlavha"),
        text,
        createdAt: Number.isNaN(createdAt.getTime()) ? new Date() : createdAt,
      });
    } catch {
      skipped += 1;
    }
  }

  const existingCount = await platformPrisma.personalNote.count({ where: { userId: owner } });
  const room = Math.max(0, MAX_NOTES - existingCount);
  const accepted = rows.slice(0, room);
  skipped += rows.length - accepted.length;

  const { count } = accepted.length
    ? await platformPrisma.personalNote.createMany({ data: accepted, skipDuplicates: true })
    : { count: 0 };
  skipped += accepted.length - count;

  return { imported: count, skipped, total: notes.length };
}

module.exports = {
  MAX_NOTES,
  IMPORT_MAX,
  list,
  getOne,
  create,
  update,
  remove,
  importNotes,
};
