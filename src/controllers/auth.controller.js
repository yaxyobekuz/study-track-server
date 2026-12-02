const { parentalPinSatisfied } = require("../middleware/parental.middleware");
const asyncHandler = require("../middleware/async.middleware");
const authService = require("../services/auth.service");
const userSessionService = require("../services/userSession.service");
const { clientInfo } = require("../helpers/request.helpers");

// Login
//
// ⚠️ `clientInfo(req)` SERVICE'GA UZATILADI, `req` emas: service HTTP
// qatlamini bilmasligi kerak. Aks holda uni cron'dan yoki skriptdan
// chaqirib bo'lmasdi va test yozish uchun soxta `req` qurish kerak bo'lardi.
const login = asyncHandler(async (req, res) => {
  const { username, password, branchSelect } = req.body;
  const data = await authService.login(username, password, clientInfo(req), {
    branchSelect: branchSelect === true,
  });

  res.json({
    success: true,
    data,
  });
});

// Filialni tanlash — login'ning IKKINCHI qadami.
//
// ⚠️ `protect` YO'Q va bo'lishi ham mumkin emas: bu yo'l aynan access
// token BERILMAGAN holat uchun. O'rniga tanlov tokeni (`selectionToken`)
// tekshiriladi — u 5 daqiqa yashaydi, boshqa kalit bilan imzolangan va
// faqat shu bitta amalni ochadi.
const selectLoginBranch = asyncHandler(async (req, res) => {
  const { selectionToken, branchId } = req.body;
  const data = await authService.selectLoginBranch({
    selectionToken,
    branchId,
    client: clientInfo(req),
  });

  res.json({
    success: true,
    message: `"${data.branch.name}" filialiga kirildi`,
    data,
  });
});

// Get current user data
const getMe = asyncHandler(async (req, res) => {
  // ⚠️ `req.isAggregate` — umumiy ko'rinish bayrog'i (`auth.middleware`).
  // Usiz javobda uy filiali JORIY filial bo'lib ko'rinardi va panel
  // "Umumiy" ni tanlagan bo'lsa ham o'sha filialni ko'rsatardi.
  const user = await authService.getMe(req.user.id, req.branch, {
    aggregate: Boolean(req.isAggregate),
  });

  res.json({
    success: true,
    data: user,
  });
});

// Filial almashtirish — yangi token qaytaradi. Xodim faqat O'ZI
// BIRIKTIRILGAN filiallarga o'ta oladi (owner esa hammasiga).
//
// ⚠️ `req.tokenJti` — `auth.middleware` qo'yadi. Eski seans shu qiymat
// bilan yopiladi, aks holda bir odamning bitta brauzerdagi ishi "ikkita
// bir vaqtdagi seans" bo'lib ko'rinardi.
//
// ⚠️ KANAL ESKI SEANSDAN MEROS (`req.sessionChannel`), so'rovdagi `X-Client`
// dan EMAS: aks holda filial almashtirish parolsiz "kanal almashtirish"
// yo'liga aylanardi — bola telefonidagi o'quvchi seansi `X-Client: parent`
// bilan ota-ona seansiga o'tib, push'lari ham o'sha yoqqa ko'chardi.
// `jti` siz eski tokenda kanal noma'lum — sarlavhaga tushadi.
const switchBranch = asyncHandler(async (req, res) => {
  const { branchId } = req.body;
  const client = clientInfo(req);
  const data = await authService.switchBranch(req.user, branchId, {
    client: { ...client, channel: req.sessionChannel ?? client.channel },
    currentJti: req.tokenJti,
  });

  res.json({
    success: true,
    message: data.branch.isAggregate
      ? "Umumiy ko'rinishga o'tildi"
      : `"${data.branch.name}" filialiga o'tildi`,
    data,
  });
});

// Chiqish — seansni yopadi. Token o'zi bekor qilinmaydi (JWT stateless),
// lekin yopilgan seans `auth.middleware` dan o'tmaydi.
const logout = asyncHandler(async (req, res) => {
  await authService.logout(req.tokenJti);

  res.json({
    success: true,
    message: "Tizimdan chiqildi",
  });
});

// ── O'Z SEANSLARIM ("Qurilmalar") ──────────────────────────────────
// ⚠️ `req.tokenJti` — joriy seans. U ro'yxatda `isCurrent` bo'ladi va
// "boshqalarini yakunlash" uni yopmaydi.

const listMySessions = asyncHandler(async (req, res) => {
  const data = await userSessionService.listMine(req.user, req.tokenJti);
  res.json({ success: true, data });
});

const terminateMySession = asyncHandler(async (req, res) => {
  const data = await userSessionService.terminateMine(
    req.user,
    req.params.id,
    req.tokenJti,
    { parentalPinOk: () => parentalPinSatisfied(req), branchId: req.branch?.id ?? null },
  );
  res.json({ success: true, message: "Seans yakunlandi", data });
});

const terminateOtherSessions = asyncHandler(async (req, res) => {
  const data = await userSessionService.terminateOthers(req.user, req.tokenJti, {
    parentalPinOk: () => parentalPinSatisfied(req),
    branchId: req.branch?.id ?? null,
  });
  res.json({
    success: true,
    message:
      data.closed > 0
        ? `${data.closed} ta seans yakunlandi`
        : "Boshqa ochiq seans yo'q",
    data,
  });
});

module.exports = {
  login,
  selectLoginBranch,
  getMe,
  switchBranch,
  logout,
  listMySessions,
  terminateMySession,
  terminateOtherSessions,
};
