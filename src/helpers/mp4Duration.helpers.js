/**
 * MP4 / MOV DAVOMIYLIGI — ffmpeg'siz, faylning `mvhd` qutisidan.
 *
 * Nima uchun kerak: lenta videosi 10 daqiqadan oshmasligi kerak (biznes
 * qarori, 2026-11-27) va MIJOZNING SONIGA ISHONILMAYDI — ilova "59 s" deb
 * aytib 40 daqiqalik video yuklashi mumkin.
 *
 * ⚠️ FFMPEG/FFPROBE KIRITILMAYDI (`.claude/rules/social.md` §2): serverda
 * video qayta ishlanmaydi. Davomiylik esa MP4 va QuickTime (MOV)
 * konteynerining `moov → mvhd` qutisida ochiq yozilgan — uni o'qish uchun
 * dekoder kerak emas, bir necha baytni o'qish yetadi.
 *
 * ⚠️ `moov` FAYL BOSHIDA YOKI OXIRIDA bo'ladi (kamera yozgan fayl —
 * oxirida, "faststart" qilingani — boshida). Shuning uchun chaqiruvchi
 * avval boshini, topilmasa oxirini o'qiydi (`mediaUpload.service.js`).
 */

const MVHD = Buffer.from("mvhd", "ascii");

/**
 * Buferdan `mvhd` ni topib, davomiylikni millisekundda qaytaradi.
 *
 * @param {Buffer} buffer - faylning bir qismi (boshi yoki oxiri)
 * @returns {number|null} topilmasa yoki buzuq bo'lsa `null`
 */
function readMvhdDurationMs(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 32) return null;

  let from = 0;
  while (from < buffer.length) {
    const at = buffer.indexOf(MVHD, from);
    if (at === -1) return null;
    if (at < 4) {
      from = at + 4;
      continue;
    }

    const body = at + 4; // version (1) + flags (3) shu yerdan
    const version = buffer[body];
    let timescale;
    let duration;

    if (version === 0 && body + 20 <= buffer.length) {
      timescale = buffer.readUInt32BE(body + 12);
      duration = buffer.readUInt32BE(body + 16);
    } else if (version === 1 && body + 32 <= buffer.length) {
      timescale = buffer.readUInt32BE(body + 20);
      duration = Number(buffer.readBigUInt64BE(body + 24));
    }

    // ⚠️ "mvhd" baytlari tasodifan video oqimi ichida ham uchrashi mumkin:
    // aqlga sig'maydigan qiymat bo'lsa keyingi uchrashuv izlanadi.
    if (timescale > 0 && Number.isFinite(duration) && duration >= 0) {
      const ms = Math.round((duration / timescale) * 1000);
      if (ms <= 24 * 3600 * 1000) return ms;
    }
    from = at + 4;
  }

  return null;
}

module.exports = { readMvhdDurationMs };
