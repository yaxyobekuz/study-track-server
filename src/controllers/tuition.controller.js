/**
 * TO'LOV KUZATUVI — controller (yupqa). Qoidalar `tuition.service.js` va
 * `tuitionAccess.service.js` da.
 *
 * ⚠️ AKTYOR HAR SO'ROVDA QAYTA aniqlanadi (`resolveActor`): tyutor guruhi
 * yoki rahbar roli oraliqda olib qo'yilgan bo'lsa, eskirgan ekran o'tmaydi.
 */

const asyncHandler = require("../middleware/async.middleware");
const tuitionService = require("../services/tuition.service");
const tuitionAccess = require("../services/tuitionAccess.service");

const actorOf = (req) => tuitionAccess.resolveActor(req.user, req.sessionChannel);
const branchOf = (req) => String(req.branch.id);

const me = asyncHandler(async (req, res) => {
  const actor = await actorOf(req);
  res.json({
    success: true,
    data: {
      isTutor: actor.isTutor,
      isLeader: actor.isLeader,
      isOwner: actor.isOwner,
      tutorClassIds: actor.tutorClassIds,
    },
  });
});

const classes = asyncHandler(async (req, res) => {
  const data = await tuitionService.listClasses({ actor: await actorOf(req) });
  res.json({ success: true, data });
});

const students = asyncHandler(async (req, res) => {
  const data = await tuitionService.listStudents({
    actor: await actorOf(req),
    branchId: branchOf(req),
    classId: req.params.classId,
  });
  res.json({ success: true, data });
});

const home = asyncHandler(async (req, res) => {
  const data = await tuitionService.home({ actor: await actorOf(req), branchId: branchOf(req) });
  res.json({ success: true, data });
});

const recordCall = asyncHandler(async (req, res) => {
  const { call, status, created } = await tuitionService.recordCall({
    actor: await actorOf(req),
    branchId: branchOf(req),
    body: req.body,
  });
  // ⚠️ 200, 201 EMAS — shu `clientId` bilan allaqachon yozilgan.
  res.status(created ? 201 : 200).json({ success: true, data: { call, status } });
});

const setState = asyncHandler(async (req, res) => {
  const data = await tuitionService.setState({
    actor: await actorOf(req),
    branchId: branchOf(req),
    studentId: req.params.studentId,
    body: req.body,
  });
  res.json({ success: true, data });
});

const receipts = asyncHandler(async (req, res) => {
  const data = await tuitionService.listReceipts({
    actor: await actorOf(req),
    branchId: branchOf(req),
    studentId: req.params.studentId,
  });
  res.json({ success: true, data });
});

const dailyReport = asyncHandler(async (req, res) => {
  const data = await tuitionService.dailyReport({
    actor: await actorOf(req),
    branchId: branchOf(req),
    date: req.query.date,
    filterBranchId: req.query.branchId,
  });
  res.json({ success: true, data });
});

module.exports = { me, classes, students, home, recordCall, setState, receipts, dailyReport };
