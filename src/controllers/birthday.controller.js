/**
 * TUG'ILGAN KUN TABRIGI — controller (yupqa). Qoidalar `birthday.service.js`
 * va `helpers/birthday.helpers.js` da.
 *
 * ⚠️ `userId` FAQAT TOKENDAN: odam faqat o'zining tabrigini ko'radi.
 */

const asyncHandler = require("../middleware/async.middleware");
const birthdayService = require("../services/birthday.service");

/** GET /api/birthdays/my — bugun tug'ilgan kunimmi va tabrik matni. */
const getMy = asyncHandler(async (req, res) => {
  const data = await birthdayService.getMyBirthday(String(req.user.id));
  res.json({ success: true, data });
});

module.exports = { getMy };
