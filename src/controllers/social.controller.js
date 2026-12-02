/**
 * ISTORIYALAR, MEDIA VA SHIKOYATLAR — controller (yupqa).
 *
 * Hamma qoida servislarda: `story.service.js`, `mediaUpload.service.js`,
 * `contentReport.service.js`. Bu fayl faqat so'rovni ochadi va javobni
 * qaytaradi (loyiha konvensiyasi: "fat services, thin controllers").
 */

const asyncHandler = require("../middleware/async.middleware");
const storyService = require("../services/story.service");
const mediaService = require("../services/mediaUpload.service");
const reportService = require("../services/contentReport.service");
const feedService = require("../services/feed.service");
const tuitionAccess = require("../services/tuitionAccess.service");
const avatarService = require("../services/avatar.service");
const socialAccess = require("../services/socialAccess.service");
const platformPrisma = require("../config/platformPrisma");
const { getPaginationParams, formatPaginationResponse } = require("../utils/pagination");
const { ForbiddenError, NotFoundError } = require("../utils/errors");

/** Har so'rovda ishlatiladigan "aktyor": id + xodimligi. */
const actorOf = (req) => ({ id: String(req.user.id), isStaff: socialAccess.isStaff(req.user) });

/** Istoriya bo'limida "kim ko'ryapti" (xodim / o'quvchi / ota-ona). */
const viewerOf = (req) => socialAccess.viewerOf(req);

/* ─────────────────────────── MEDIA ─────────────────────────── */

const createUpload = asyncHandler(async (req, res) => {
  // ⚠️ TO'LOV CHEKI — faqat tyutor, rahbar yoki ta'sischi (kim nima
  // qilishi `tuitionAccess.service.js` da, bu yerda faqat chaqiriladi).
  if (req.body?.purpose === "tuition_receipt") {
    await tuitionAccess.assertCanUploadReceipt(req.user, req.sessionChannel);
  }
  const data = await mediaService.createUpload({ actor: actorOf(req), body: req.body });
  res.status(201).json({ success: true, data });
});

const putBinary = asyncHandler(async (req, res) => {
  const data = await mediaService.putBinary({
    actor: actorOf(req),
    uploadId: req.params.id,
    file: req.file,
    isThumb: req.query.thumb === "1" || req.query.thumb === "true",
  });
  res.json({ success: true, data });
});

const completeUpload = asyncHandler(async (req, res) => {
  const data = await mediaService.completeUpload({ actor: actorOf(req), uploadId: req.params.id });
  res.json({ success: true, data });
});

/**
 * FAYLNI SERVER ORQALI BERISH.
 *
 * ⚠️ FAQAT ZAXIRA YO'L: produksiyada javobda imzolangan Spaces havolasi
 * keladi. Bu endpoint lokal dev muhiti uchun (imzo yo'q).
 *
 * ⚠️ EGALIK TEKSHIRILADI va u MAQSADGA QARAB shoxlanadi:
 *   egasi                — o'zi;
 *   to'lov cheki         — HECH QACHON bu yerdan (faqat `/tuition/.../receipts`);
 *   istoriya             — istoriyani ko'ra oladigan odam (o'quvchi va
 *                          ota-ona faqat `everyone` + o'z filiali);
 *   lenta videosi        — lentani ko'ra oladigan odam (`feed.service.js`);
 *   xabar                — shu suhbatning A'ZOSI, ota-ona kanali yo'q.
 * Faqat "tokeni bor" deb berilsa, sinf guruhidagi o'quvchi `mediaId` ni
 * almashtirib boshqa suhbatning rasmini ochib olardi.
 */
const getMedia = asyncHandler(async (req, res) => {
  const thumb = req.query.thumb === "1" || req.query.thumb === "true";
  const { row, buffer, contentType } = await mediaService.readRaw(req.params.id, { thumb });

  const me = String(req.user.id);
  const isOwner = row.ownerId === me && req.sessionChannel !== "parent";
  if (!isOwner) await assertMediaAccess(req, row);

  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "private, max-age=600");
  res.send(buffer);
});

async function assertMediaAccess(req, row) {
  if (row.purpose === "tuition_receipt") {
    throw new ForbiddenError("Chek faqat to'lovlar bo'limida ochiladi");
  }

  const story = await platformPrisma.story.findUnique({
    where: { mediaId: row.id },
    select: { id: true, authorId: true, audience: true, deletedAt: true },
  });
  if (story) {
    if (story.deletedAt) throw new NotFoundError("Fayl topilmadi");
    await storyService.assertCanSee(story, socialAccess.viewerOf(req));
    return;
  }

  if (row.purpose === "feed") {
    await feedService.assertMediaVisible(row.id, req);
    return;
  }

  socialAccess.assertNotParentChannel(req.sessionChannel);
  const message = await platformPrisma.message.findFirst({
    where: { mediaId: row.id },
    select: { conversationId: true },
  });
  if (!message) throw new NotFoundError("Fayl topilmadi");

  const member = await platformPrisma.conversationMember.findUnique({
    where: {
      conversationId_userId: { conversationId: message.conversationId, userId: String(req.user.id) },
    },
    select: { leftAt: true },
  });
  if (!member || member.leftAt) throw new ForbiddenError("Bu fayl sizga ko'rinmaydi");
}

/* ─────────────────────────── ISTORIYALAR ─────────────────────────── */

const getFeed = asyncHandler(async (req, res) => {
  const data = await storyService.getFeed({
    viewer: viewerOf(req),
    scope: req.query.scope === "branch" ? "branch" : "all",
  });
  res.json({ success: true, data });
});

const getQuota = asyncHandler(async (req, res) => {
  const data = await storyService.getQuota(actorOf(req));
  res.json({ success: true, data });
});

const createStory = asyncHandler(async (req, res) => {
  const data = await storyService.createStory({
    actor: actorOf(req),
    branchId: req.branch.id,
    body: req.body,
  });
  res.status(201).json({ success: true, data });
});

const getStory = asyncHandler(async (req, res) => {
  const data = await storyService.getStory({ viewer: viewerOf(req), id: req.params.id });
  res.json({ success: true, data });
});

const deleteStory = asyncHandler(async (req, res) => {
  const data = await storyService.deleteStory({ actor: req.user, id: req.params.id });
  res.json({ success: true, data, message: "Istoriya o'chirildi" });
});

const recordViews = asyncHandler(async (req, res) => {
  await storyService.recordViews({ viewer: viewerOf(req), storyIds: req.body?.storyIds });
  // ⚠️ 204: ilova javobni o'qimaydi — bu "yozib qo'y va unut" paketi.
  res.status(204).end();
});

const likeStory = asyncHandler(async (req, res) => {
  const data = await storyService.like({ viewer: viewerOf(req), id: req.params.id });
  res.json({ success: true, data });
});

const unlikeStory = asyncHandler(async (req, res) => {
  const data = await storyService.unlike({ viewer: viewerOf(req), id: req.params.id });
  res.json({ success: true, data });
});

const listViewers = asyncHandler(async (req, res) => {
  const data = await storyService.listViewers({
    viewer: viewerOf(req),
    id: req.params.id,
    cursor: req.query.cursor,
    limit: req.query.limit,
    kind: req.query.kind,
  });
  res.json({ success: true, ...data });
});

const listLikes = asyncHandler(async (req, res) => {
  const data = await storyService.listLikes({
    viewer: viewerOf(req),
    id: req.params.id,
    cursor: req.query.cursor,
    limit: req.query.limit,
    kind: req.query.kind,
  });
  res.json({ success: true, ...data });
});

const listComments = asyncHandler(async (req, res) => {
  const data = await storyService.listComments({
    viewer: viewerOf(req),
    id: req.params.id,
    cursor: req.query.cursor,
    limit: req.query.limit,
  });
  res.json({ success: true, ...data });
});

const addComment = asyncHandler(async (req, res) => {
  const data = await storyService.addComment({
    viewer: viewerOf(req),
    id: req.params.id,
    text: req.body?.text,
  });
  res.status(201).json({ success: true, data });
});

const editComment = asyncHandler(async (req, res) => {
  const data = await storyService.editComment({
    viewer: viewerOf(req),
    id: req.params.id,
    commentId: req.params.commentId,
    text: req.body?.text,
  });
  res.json({ success: true, data });
});

const deleteComment = asyncHandler(async (req, res) => {
  await storyService.deleteComment({
    viewer: viewerOf(req),
    id: req.params.id,
    commentId: req.params.commentId,
  });
  res.status(204).end();
});

/** PROFIL ISTORIYALARI — odamning hamma istoriyalari. */
const getUserStories = asyncHandler(async (req, res) => {
  const data = await storyService.getUserStories({
    viewer: viewerOf(req),
    userId: req.params.userId,
    cursor: req.query.cursor,
    limit: req.query.limit,
  });
  res.json({ success: true, ...data });
});

/* ─────────────────────────── MODERATSIYA ─────────────────────────── */

const createReport = asyncHandler(async (req, res) => {
  const data = await reportService.create({
    actor: req.user,
    viewer: viewerOf(req),
    body: req.body,
  });
  res.status(201).json({ success: true, data, message: "Shikoyat qabul qilindi" });
});

const listReports = asyncHandler(async (req, res) => {
  const pagination = getPaginationParams(req);
  const { total, items } = await reportService.list({
    actor: req.user,
    skip: pagination.skip,
    limit: pagination.limit,
    resolved: req.query.resolved === "true",
  });
  res.json(formatPaginationResponse(items, total, pagination.page, pagination.limit));
});

const resolveReport = asyncHandler(async (req, res) => {
  const data = await reportService.resolve({
    actor: req.user,
    id: req.params.id,
    note: req.body?.note,
  });
  res.json({ success: true, data });
});

/** Nomaqbul profil rasmini moderator olib tashlaydi. */
const removeUserAvatar = asyncHandler(async (req, res) => {
  const data = await avatarService.removeByModerator({
    actor: req.user,
    userId: req.params.userId,
  });
  res.json({ success: true, data, message: "Profil rasmi olib tashlandi" });
});

module.exports = {
  createUpload,
  putBinary,
  completeUpload,
  getMedia,
  getFeed,
  getQuota,
  createStory,
  getStory,
  deleteStory,
  recordViews,
  likeStory,
  unlikeStory,
  listViewers,
  listLikes,
  listComments,
  addComment,
  editComment,
  deleteComment,
  getUserStories,
  createReport,
  listReports,
  resolveReport,
  removeUserAvatar,
};
