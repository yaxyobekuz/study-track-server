/**
 * TO'LOV KUZATUVIDA KIM NIMA QILA OLADI — darvozalar BITTA joyda.
 *
 *   tyutor            — faqat O'Z sinflari (joriy oyning tyutor guruhi,
 *                       `tutorGroup.getMyGroupClassIds` — YAGONA manba);
 *   filial rahbari    — roli (asosiy yoki qo'shimcha) `Role.isLeader`,
 *                       faqat O'Z filiali (`req.user` filialdan o'qiladi);
 *   ta'sischi (owner) — barcha filiallar.
 *
 * ⚠️ RUXSAT KALITI YO'Q: huquq guruh biriktirilganidan va rol BELGISIDAN
 * keladi (`isTutor` / `isClassLeader` doktrinasi — rollar dinamik, kalit
 * kodga qotirilmaydi).
 *
 * ⚠️ HAR SO'ROVDA QAYTA TEKSHIRILADI: guruh oraliqda olib qo'yilgan bo'lsa
 * eskirgan ekran begona o'quvchiga tegmaydi.
 */

const platformPrisma = require("../config/platformPrisma");
const tutorGroupService = require("./tutorGroup.service");
const socialAccess = require("./socialAccess.service");
const { ROLES } = require("../utils/constants");
const { hasRole } = require("../utils/permissions");
const { ForbiddenError } = require("../utils/errors");

/** Odamning rollari ichida `isLeader` belgilisi bormi. */
async function isLeaderUser(user) {
  const values = [user?.role, ...(user?.extraRoles || [])].filter(Boolean);
  if (values.length === 0) return false;
  const count = await platformPrisma.role.count({ where: { value: { in: values }, isLeader: true } });
  return count > 0;
}

/**
 * Kim ekanim: `{ isOwner, isLeader, isTutor, tutorClassIds }`.
 *
 * @param {object} user - `req.user` (JORIY filialdagi qator)
 * @param {string|null} [sessionChannel]
 */
async function resolveActor(user, sessionChannel = null) {
  socialAccess.assertStaff(user, sessionChannel);
  const isOwner = hasRole(user, ROLES.OWNER);
  const [isLeader, tutorClassIds] = await Promise.all([
    isOwner ? Promise.resolve(false) : isLeaderUser(user),
    tutorGroupService.getMyGroupClassIds(String(user.id)),
  ]);
  return {
    id: String(user.id),
    isOwner,
    isLeader,
    isTutor: tutorClassIds.length > 0,
    tutorClassIds,
    /** Rahbar yoki ta'sischi — filialning hamma sinfini ko'radi. */
    isManager: isOwner || isLeader,
  };
}

/** Sinfni ko'ra oladimi: rahbar/ta'sischi — filial, tyutor — o'z sinfi. */
function assertClass(actor, classId) {
  if (actor.isManager) return;
  if (!actor.isTutor) throw new ForbiddenError("Sizga tyutor guruhi biriktirilmagan");
  if (!actor.tutorClassIds.includes(String(classId))) {
    throw new ForbiddenError("Bu sinf sizga tyutor guruhi sifatida biriktirilmagan");
  }
}

/** Faqat tyutor (qo'ng'iroq natijasi, «Chiqib ketdi»). */
function assertTutor(actor, classId) {
  if (!actor.isTutor) throw new ForbiddenError("Bu amal faqat tyutor uchun");
  if (classId && !actor.tutorClassIds.includes(String(classId))) {
    throw new ForbiddenError("Bu sinf sizga tyutor guruhi sifatida biriktirilmagan");
  }
}

/**
 * Tyutor YOKI rahbar/ta'sischi — TUZATISHLAR uchun (belgini qaytarish,
 * va'da sanasini va izohni o'chirish).
 *
 * ⚠️ Qaysi O'QUVCHIGA tegishi `resolveStudent` da tekshiriladi (tyutor —
 * faqat o'z sinfi), bu yerda esa "umuman shu bo'limning odamimi" sharti:
 * tyutorligi ham, rahbarligi ham yo'q xodim 403 oladi.
 */
function assertTutorOrManager(actor) {
  if (!actor.isTutor && !actor.isManager) {
    throw new ForbiddenError("Bu amal tyutor, filial rahbari yoki ta'sischi uchun");
  }
}

/** Faqat rahbar yoki ta'sischi (kunlik hisobot). */
function assertManager(actor) {
  if (!actor.isManager) throw new ForbiddenError("Bu bo'lim filial rahbari va ta'sischi uchun");
}

/**
 * Chek rasmini yuklash (`POST /social/uploads`, purpose = tuition_receipt):
 * tyutor (guruhi bor), rahbar yoki ta'sischi. Qaysi O'QUVCHI uchunligi
 * holatni o'zgartirishda tekshiriladi.
 */
async function assertCanUploadReceipt(user, sessionChannel) {
  const actor = await resolveActor(user, sessionChannel);
  if (!actor.isTutor && !actor.isManager) {
    throw new ForbiddenError("Chekni faqat tyutor yoki rahbar yuklaydi");
  }
  return actor;
}

module.exports = {
  isLeaderUser,
  resolveActor,
  assertClass,
  assertTutor,
  assertTutorOrManager,
  assertManager,
  assertCanUploadReceipt,
};
