/**
 * SHAXSIY ESLATMALAR — controller (yupqa). Qoidalar `note.service.js` da.
 *
 * ⚠️ `userId` FAQAT TOKENDAN — so'rov tanasidan yoki yo'ldan olinmaydi.
 */

const asyncHandler = require("../middleware/async.middleware");
const noteService = require("../services/note.service");
const { formatPaginationResponse } = require("../utils/pagination");

const me = (req) => String(req.user.id);

const list = asyncHandler(async (req, res) => {
  const { total, items, page, limit } = await noteService.list({
    userId: me(req),
    page: parseInt(req.query.page, 10) || 1,
    limit: parseInt(req.query.limit, 10) || 50,
    search: req.query.search,
  });
  res.json(formatPaginationResponse(items, total, page, limit));
});

const getOne = asyncHandler(async (req, res) => {
  const data = await noteService.getOne({ userId: me(req), id: req.params.id });
  res.json({ success: true, data });
});

const create = asyncHandler(async (req, res) => {
  const { note, created } = await noteService.create({ userId: me(req), body: req.body });
  // ⚠️ 200, 201 EMAS — shu `clientId` bilan allaqachon bor (qayta yuborish).
  res.status(created ? 201 : 200).json({ success: true, data: note });
});

const update = asyncHandler(async (req, res) => {
  const data = await noteService.update({ userId: me(req), id: req.params.id, body: req.body });
  res.json({ success: true, data });
});

const remove = asyncHandler(async (req, res) => {
  await noteService.remove({ userId: me(req), id: req.params.id });
  res.json({ success: true });
});

const importNotes = asyncHandler(async (req, res) => {
  const data = await noteService.importNotes({ userId: me(req), notes: req.body?.notes });
  res.json({ success: true, data });
});

module.exports = { list, getOne, create, update, remove, importNotes };
