/**
 * TA'LIM VIDEOLARI LENTASI — controller (yupqa). Qoidalar `feed.service.js` da.
 */

const asyncHandler = require("../middleware/async.middleware");
const feedService = require("../services/feed.service");

const viewer = (req) => feedService.viewerOf(req);

const me = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await feedService.getMyRights(viewer(req)) });
});

const list = asyncHandler(async (req, res) => {
  const data = await feedService.list({
    viewer: viewer(req),
    categoryId: req.query.categoryId,
    cursor: req.query.cursor,
    limit: req.query.limit,
    audience: req.query.audience,
  });
  res.json({ success: true, data: data.items, audience: data.audience, pagination: data.pagination });
});

const categories = asyncHandler(async (req, res) => {
  const data = await feedService.listCategories({
    viewer: viewer(req),
    audience: req.query.audience,
    all: req.query.all === "true",
  });
  res.json({ success: true, data });
});

const create = asyncHandler(async (req, res) => {
  const data = await feedService.create({ viewer: viewer(req), body: req.body });
  res.status(201).json({ success: true, data });
});

const remove = asyncHandler(async (req, res) => {
  await feedService.remove({ viewer: viewer(req), id: req.params.id });
  res.status(204).end();
});

const listEditors = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await feedService.listEditors({ viewer: viewer(req) }) });
});

const upsertEditor = asyncHandler(async (req, res) => {
  const data = await feedService.upsertEditor({
    viewer: viewer(req),
    userId: req.params.userId,
    body: req.body,
  });
  res.json({ success: true, data });
});

const removeEditor = asyncHandler(async (req, res) => {
  const data = await feedService.removeEditor({ viewer: viewer(req), userId: req.params.userId });
  res.json({ success: true, data });
});

const createCategory = asyncHandler(async (req, res) => {
  const data = await feedService.createCategory({ viewer: viewer(req), body: req.body });
  res.status(201).json({ success: true, data });
});

const updateCategory = asyncHandler(async (req, res) => {
  const data = await feedService.updateCategory({
    viewer: viewer(req),
    id: req.params.id,
    body: req.body,
  });
  res.json({ success: true, data });
});

const reorderCategories = asyncHandler(async (req, res) => {
  const data = await feedService.reorderCategories({ viewer: viewer(req), ids: req.body?.ids });
  res.json({ success: true, data });
});

const deleteCategory = asyncHandler(async (req, res) => {
  const data = await feedService.deleteCategory({ viewer: viewer(req), id: req.params.id });
  res.json({ success: true, data });
});

module.exports = {
  me,
  list,
  categories,
  create,
  remove,
  listEditors,
  upsertEditor,
  removeEditor,
  createCategory,
  updateCategory,
  reorderCategories,
  deleteCategory,
};
