/**
 * TA'LIM VIDEOLARI LENTASI — YouTube havolasi yoki o'z video fayli.
 *
 * Qoida bitta jumlada:
 *
 * > «Xodimlar uchun» video faqat xodimlarga, «O'quvchilar uchun» video
 * > faqat o'quvchi va ota-onaga ko'rinadi; kim qo'yishi va o'chirishini
 * > FAQAT lenta boshqaruvchisi hal qiladi.
 *
 * ⚠️ HUQUQ ROL VA RUXSATLARDAN EMAS (biznes qarori, 2026-11-27): tekshiruv
 * faqat `FeedEditor` jadvalidan. Ta'sischi uchun "owner hamma narsaga"
 * qoidasi bu yerda ISHLAMAYDI — u ham boshqaruvchi qo'shmaguncha faqat
 * ko'radi. Boshqaruvchi faqat server skripti bilan tayinlanadi.
 *
 * ⚠️ LENTALAR QAT'IY AJRATILGAN: o'quvchi xodimlar videosini id bilan
 * so'rasa ham 404 (403 EMAS — "bunday video bor" ma'lumoti sizmasin).
 * Boshqaruvchi va muharrirlar boshqarish uchun ikkalasini ko'radi.
 */

const platformPrisma = require("../config/platformPrisma");
const mediaService = require("./mediaUpload.service");
const socialAccess = require("./socialAccess.service");
const logger = require("../utils/logger");
const {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} = require("../utils/errors");

const AUDIENCES = Object.freeze(["staff", "students"]);
const LIST_LIMIT = 20;
const LIST_LIMIT_MAX = 50;
const CATEGORY_NAME_MAX = 80;
const TITLE_MAX = 200;
const OEMBED_TIMEOUT_MS = 5000;

/* ═══════════════════════════ KIM KIM ═══════════════════════════ */

/**
 * Lentani kim ko'ryapti: auditoriya TOKENDAN (seans kanali + rol).
 *
 * @param {import("express").Request} req
 */
function viewerOf(req) {
  const kind = socialAccess.viewerKindOf(req.user, req.sessionChannel);
  return {
    id: String(req.user.id),
    kind,
    audience: kind === "staff" ? "staff" : "students",
  };
}

/** Muharrir qatori (yo'q bo'lsa — hech qanday huquq). */
async function loadRights(userId) {
  const row = await platformPrisma.feedEditor.findUnique({ where: { userId: String(userId) } });
  return {
    isOwner: Boolean(row?.isOwner),
    canPost: Boolean(row?.isOwner || row?.canPost),
    canDelete: Boolean(row?.isOwner || row?.canDelete),
  };
}

/**
 * `GET /feed/me` — ilova tugmalarni shunga qarab ko'rsatadi.
 * ⚠️ O'quvchi va ota-onada HAR DOIM hammasi `false` (ular faqat ko'radi).
 */
async function getMyRights(viewer) {
  if (viewer.kind !== "staff") return { isOwner: false, canPost: false, canDelete: false };
  return loadRights(viewer.id);
}

async function assertOwner(viewer) {
  const rights = await getMyRights(viewer);
  if (!rights.isOwner) throw new ForbiddenError("Bu amal faqat lenta boshqaruvchisiga ochiq");
  return rights;
}

/**
 * Qaysi auditoriyaning lentasi beriladi.
 * Boshqaruvchi va muharrirlar `?audience=students` bilan o'quvchi
 * lentasini ham ko'radi (boshqarish uchun) — boshqalarga so'rov e'tiborsiz.
 */
async function resolveAudience(viewer, requested) {
  if (viewer.kind !== "staff") return "students";
  if (requested && AUDIENCES.includes(requested) && requested !== "staff") {
    const rights = await loadRights(viewer.id);
    if (rights.isOwner || rights.canPost || rights.canDelete) return requested;
  }
  return "staff";
}

/* ═══════════════════════════ LENTA ═══════════════════════════ */

/**
 * Lenta — yangisi tepada, kursor bilan, ixtiyoriy kategoriya filtri.
 */
async function list({ viewer, categoryId, cursor, limit, audience }) {
  const aud = await resolveAudience(viewer, audience);
  const take = clamp(limit);

  const rows = await platformPrisma.feedPost.findMany({
    where: {
      audience: aud,
      deletedAt: null,
      category: { isActive: true },
      ...(categoryId ? { categoryId: String(categoryId) } : {}),
    },
    include: { category: { select: { id: true, name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  return {
    audience: aud,
    items: await presentMany(page),
    pagination: { nextCursor: hasMore ? page[page.length - 1].id : null, hasMore },
  };
}

/**
 * Faol kategoriyalar (tartib bo'yicha) va har birida SHU auditoriyadagi
 * videolar soni — ilova bo'sh kategoriyani ko'rsatmaydi.
 * Boshqaruvchiga yashirilganlari ham (`?all=true`) — boshqarish ekrani uchun.
 */
async function listCategories({ viewer, audience, all = false }) {
  const aud = await resolveAudience(viewer, audience);
  const showHidden = all && (await getMyRights(viewer)).isOwner;

  const [categories, counts] = await Promise.all([
    platformPrisma.feedCategory.findMany({
      where: showHidden ? {} : { isActive: true },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
    platformPrisma.feedPost.groupBy({
      by: ["categoryId"],
      where: { audience: aud, deletedAt: null },
      _count: { _all: true },
    }),
  ]);
  const countMap = new Map(counts.map((c) => [c.categoryId, c._count._all]));

  return categories.map((c) => ({
    id: c.id,
    name: c.name,
    order: c.order,
    isActive: c.isActive,
    videosCount: countMap.get(c.id) || 0,
  }));
}

/* ═══════════════════════════ QO'YISH ═══════════════════════════ */

/**
 * YouTube havolasidan video id (11 belgi).
 *
 * ⚠️ FAQAT `youtube.com` va `youtu.be`: boshqa domen qabul qilinmaydi —
 * aks holda lenta ixtiyoriy saytga havola tarqatadigan kanal bo'lardi.
 *
 * @param {string} raw
 * @returns {string|null}
 */
function parseYoutubeId(raw) {
  let url;
  try {
    url = new URL(String(raw || "").trim());
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol)) return null;

  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, "");
  let id = null;
  if (host === "youtu.be") {
    id = url.pathname.split("/")[1];
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else {
      const match = url.pathname.match(/^\/(shorts|embed|live|v)\/([^/?#]+)/);
      if (match) id = match[2];
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/**
 * Video nomi — YouTube oEmbed'dan (API kalitsiz).
 * ⚠️ XATOSI YIQITMAYDI: nom — qulaylik; YouTube javob bermasa muharrir
 * yozgan nom yoki "YouTube video" qoladi.
 */
async function fetchYoutubeTitle(videoId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OEMBED_TIMEOUT_MS);
  try {
    const target = `https://www.youtube.com/watch?v=${videoId}`;
    const response = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(target)}`,
      { signal: controller.signal },
    );
    if (!response.ok) return null;
    const json = await response.json();
    return typeof json?.title === "string" ? json.title.slice(0, TITLE_MAX) : null;
  } catch (error) {
    logger.warn(`[feed] oEmbed javob bermadi (${videoId}): ${error.message}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function assertAudience(value) {
  const audience = String(value || "");
  if (!AUDIENCES.includes(audience)) {
    throw new BadRequestError("Auditoriya majburiy — staff (xodimlar) yoki students (o'quvchilar)");
  }
  return audience;
}

async function assertCategory(categoryId) {
  const category = categoryId
    ? await platformPrisma.feedCategory.findUnique({ where: { id: String(categoryId) } })
    : null;
  if (!category || !category.isActive) throw new BadRequestError("Kategoriya tanlanmagan yoki yashirilgan");
  return category;
}

const cleanTitle = (value) => {
  const text = String(value ?? "").replace(/\u0000/g, "").trim();
  return text ? text.slice(0, TITLE_MAX) : null;
};

/**
 * Video qo'yish — YouTube havolasi (`source: youtube`, sukut) yoki
 * yuklangan fayl (`source: upload`, `mediaId`).
 */
async function create({ viewer, body = {} }) {
  const rights = await getMyRights(viewer);
  if (!rights.canPost) throw new ForbiddenError("Lentaga video qo'yish huquqi sizda yo'q");

  const audience = assertAudience(body.audience);
  const category = await assertCategory(body.categoryId);
  const source = body.source === "upload" ? "upload" : "youtube";

  if (source === "youtube") {
    const videoId = parseYoutubeId(body.url);
    if (!videoId) throw new BadRequestError("Faqat youtube.com yoki youtu.be havolasi qabul qilinadi");

    const title =
      cleanTitle(body.title) || (await fetchYoutubeTitle(videoId)) || "YouTube video";
    try {
      const post = await platformPrisma.feedPost.create({
        data: {
          categoryId: category.id,
          audience,
          source,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          videoId,
          title,
          thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          activeKey: `yt:${audience}:${videoId}`,
          createdBy: viewer.id,
        },
        include: { category: { select: { id: true, name: true } } },
      });
      return present(post);
    } catch (error) {
      if (error?.code === "P2002") throw new ConflictError("Bu video lentada allaqachon bor");
      throw error;
    }
  }

  // ── O'z video fayli ──
  const title = cleanTitle(body.title);
  if (!title) throw new BadRequestError("Video nomi kiritilmagan");
  const mediaId = String(body.mediaId || "").trim();
  if (!mediaId) throw new BadRequestError("Video fayli tanlanmagan");
  const coverMediaId = body.coverMediaId ? String(body.coverMediaId) : null;

  const post = await platformPrisma.$transaction(async (tx) => {
    const media = await mediaService.attachUploadInTx(tx, {
      uploadId: mediaId,
      ownerId: viewer.id,
      kind: "video",
    });
    if (media.purpose !== "feed") throw new BadRequestError("Fayl lenta uchun yuklanmagan");
    let cover = null;
    if (coverMediaId) {
      cover = await mediaService.attachUploadInTx(tx, {
        uploadId: coverMediaId,
        ownerId: viewer.id,
        kind: "image",
      });
      if (cover.purpose !== "feed") throw new BadRequestError("Muqova lenta uchun yuklanmagan");
    }
    return tx.feedPost.create({
      data: {
        categoryId: category.id,
        audience,
        source,
        mediaId: media.id,
        coverMediaId: cover?.id || null,
        title,
        durationMs: media.durationMs,
        createdBy: viewer.id,
      },
      include: { category: { select: { id: true, name: true } } },
    });
  });
  return present(post);
}

/**
 * O'chirish — o'z posti (`canPost`) yoki istalgani (`canDelete` / boshqaruvchi).
 * ⚠️ SOFT DELETE: kim o'chirgani saqlanadi; `activeKey` bo'shaydi.
 */
async function remove({ viewer, id }) {
  const post = await platformPrisma.feedPost.findUnique({ where: { id: String(id) } });
  if (!post || post.deletedAt) throw new NotFoundError("Video topilmadi");

  const rights = await getMyRights(viewer);
  const own = post.createdBy === viewer.id && rights.canPost;
  if (!own && !rights.canDelete) throw new ForbiddenError("Bu videoni o'chirish huquqi sizda yo'q");

  await platformPrisma.feedPost.update({
    where: { id: post.id },
    data: { deletedAt: new Date(), deletedBy: viewer.id, activeKey: null },
  });
  return { id: post.id, deleted: true };
}

/* ═══════════════════════ MUHARRIRLAR (boshqaruvchi) ═══════════════════════ */

async function listEditors({ viewer }) {
  await assertOwner(viewer);
  const rows = await platformPrisma.feedEditor.findMany({ orderBy: { addedAt: "asc" } });
  const cards = await socialAccess.loadUserCards(rows.map((r) => r.userId));
  return rows.map((r) => ({
    user: cards.get(r.userId) || null,
    userId: r.userId,
    isOwner: r.isOwner,
    canPost: r.isOwner || r.canPost,
    canDelete: r.isOwner || r.canDelete,
    addedAt: r.addedAt.toISOString(),
  }));
}

/**
 * Muharrir qo'shish yoki huquqlarini o'zgartirish.
 * ⚠️ BOSHQARUVCHI API ORQALI TAYINLANMAYDI va o'zgartirilmaydi — faqat
 * skript (`npm run feed:set-owner`).
 */
async function upsertEditor({ viewer, userId, body = {} }) {
  await assertOwner(viewer);
  const target = String(userId || body.userId || "").trim();
  if (!target) throw new BadRequestError("Xodim tanlanmagan");
  await socialAccess.assertDirectoryStaff(target);

  const existing = await platformPrisma.feedEditor.findUnique({ where: { userId: target } });
  if (existing?.isOwner) throw new ForbiddenError("Boshqaruvchining huquqi skript bilan o'zgaradi");

  const canPost = Boolean(body.canPost ?? existing?.canPost ?? false);
  const canDelete = Boolean(body.canDelete ?? existing?.canDelete ?? false);
  const row = await platformPrisma.feedEditor.upsert({
    where: { userId: target },
    create: { userId: target, canPost, canDelete, addedBy: viewer.id },
    update: { canPost, canDelete },
  });
  return { userId: row.userId, isOwner: row.isOwner, canPost: row.canPost, canDelete: row.canDelete };
}

async function removeEditor({ viewer, userId }) {
  await assertOwner(viewer);
  const row = await platformPrisma.feedEditor.findUnique({ where: { userId: String(userId) } });
  if (!row) throw new NotFoundError("Muharrir topilmadi");
  if (row.isOwner) throw new ForbiddenError("Boshqaruvchi skript bilan olib tashlanadi");
  await platformPrisma.feedEditor.delete({ where: { userId: row.userId } });
  return { userId: row.userId, removed: true };
}

/* ═══════════════════════ KATEGORIYALAR (boshqaruvchi) ═══════════════════════ */

function cleanCategoryName(value) {
  const name = String(value ?? "").replace(/\u0000/g, "").trim();
  if (!name) throw new BadRequestError("Kategoriya nomi kiritilmagan");
  if (name.length > CATEGORY_NAME_MAX) {
    throw new BadRequestError(`Kategoriya nomi ${CATEGORY_NAME_MAX} belgidan oshmasin`);
  }
  return name;
}

async function createCategory({ viewer, body = {} }) {
  await assertOwner(viewer);
  const name = cleanCategoryName(body.name);
  const last = await platformPrisma.feedCategory.findFirst({ orderBy: { order: "desc" } });
  const row = await platformPrisma.feedCategory.create({
    data: { name, order: (last?.order ?? -1) + 1, createdBy: viewer.id },
  });
  return { id: row.id, name: row.name, order: row.order, isActive: row.isActive };
}

async function updateCategory({ viewer, id, body = {} }) {
  await assertOwner(viewer);
  const data = {};
  if (body.name !== undefined) data.name = cleanCategoryName(body.name);
  if (body.isActive !== undefined) data.isActive = Boolean(body.isActive);
  if (body.order !== undefined) {
    const order = parseInt(body.order, 10);
    if (!Number.isFinite(order) || order < 0) throw new BadRequestError("Tartib raqami noto'g'ri");
    data.order = order;
  }
  const row = await platformPrisma.feedCategory.update({ where: { id: String(id) }, data }).catch(() => {
    throw new NotFoundError("Kategoriya topilmadi");
  });
  return { id: row.id, name: row.name, order: row.order, isActive: row.isActive };
}

/** Sudrab tartiblash — `ids` yangi tartibda. Bitta tranzaksiya. */
async function reorderCategories({ viewer, ids = [] }) {
  await assertOwner(viewer);
  const list = [...new Set((ids || []).map(String))];
  if (list.length === 0) throw new BadRequestError("Tartib bo'sh");
  await platformPrisma.$transaction(
    list.map((id, index) =>
      platformPrisma.feedCategory.updateMany({ where: { id }, data: { order: index } }),
    ),
  );
  return { reordered: list.length };
}

/**
 * O'chirish. ⚠️ ICHIDA POST BOR KATEGORIYA O'CHIRILMAYDI — yashiriladi
 * (`hidden: true` bilan qaytadi): o'chirilgan postlar ham unga ishora qiladi.
 */
async function deleteCategory({ viewer, id }) {
  await assertOwner(viewer);
  const category = await platformPrisma.feedCategory.findUnique({ where: { id: String(id) } });
  if (!category) throw new NotFoundError("Kategoriya topilmadi");

  const used = await platformPrisma.feedPost.count({ where: { categoryId: category.id } });
  if (used > 0) {
    await platformPrisma.feedCategory.update({ where: { id: category.id }, data: { isActive: false } });
    return { id: category.id, deleted: false, hidden: true };
  }
  await platformPrisma.feedCategory.delete({ where: { id: category.id } });
  return { id: category.id, deleted: true, hidden: false };
}

/* ═══════════════════════════ MEDIA RUXSATI ═══════════════════════════ */

/**
 * Lenta faylini kim ochadi (`GET /social/media/:id`, lokal dev yo'li).
 * ⚠️ Auditoriya qoidasi lenta bilan AYNI.
 */
async function assertMediaVisible(mediaId, req) {
  const post = await platformPrisma.feedPost.findFirst({
    where: { OR: [{ mediaId: String(mediaId) }, { coverMediaId: String(mediaId) }], deletedAt: null },
    select: { audience: true },
  });
  if (!post) throw new NotFoundError("Fayl topilmadi");
  const viewer = viewerOf(req);
  if (viewer.audience === post.audience) return;
  const rights = await getMyRights(viewer);
  if (rights.isOwner || rights.canPost || rights.canDelete) return;
  throw new NotFoundError("Fayl topilmadi");
}

/* ═══════════════════════════ JAVOB SHAKLI ═══════════════════════════ */

async function present(post) {
  const [media, cover] = await Promise.all([
    post.mediaId
      ? platformPrisma.mediaUpload.findUnique({ where: { id: post.mediaId } }).then(mediaService.present)
      : null,
    post.coverMediaId
      ? platformPrisma.mediaUpload.findUnique({ where: { id: post.coverMediaId } }).then(mediaService.present)
      : null,
  ]);

  return {
    id: post.id,
    source: post.source,
    audience: post.audience,
    category: post.category ? { id: post.category.id, name: post.category.name } : null,
    title: post.title,
    url: post.url,
    videoId: post.videoId,
    // YouTube — i.ytimg.com; o'z fayli — muqova, bo'lmasa ilova yuklagan kadr.
    thumbnailUrl: post.thumbnailUrl || cover?.url || media?.thumbUrl || null,
    media,
    durationMs: post.durationMs,
    createdBy: post.createdBy,
    createdAt: post.createdAt.toISOString(),
  };
}

async function presentMany(rows) {
  return Promise.all(rows.map(present));
}

function clamp(limit) {
  const n = parseInt(limit, 10);
  if (!Number.isFinite(n) || n <= 0) return LIST_LIMIT;
  return Math.min(LIST_LIMIT_MAX, n);
}

module.exports = {
  AUDIENCES,
  viewerOf,
  parseYoutubeId,
  getMyRights,
  list,
  listCategories,
  create,
  remove,
  listEditors,
  upsertEditor,
  removeEditor,
  createCategory,
  updateCategory,
  reorderCategories,
  deleteCategory,
  assertMediaVisible,
};
