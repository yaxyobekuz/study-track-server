-- READING VA WRITING TESTLARI — QAYSI FANGA OCHIQ.
--
-- Biznes qarori (2026-12-03): reading/writing tanlovi FAQAT INGLIZ TILI
-- qatorida ko'rinadi. "Dasturlash va AI", "Matematika" va boshqa fanlarda
-- (shu jumladan boshqa til fanlarida ham) u KO'RINMAYDI: o'qib tushunish
-- matni va yozma ish topshirig'i ularning o'quv rejasida yo'q, ya'ni
-- tanlov u yerda ma'nosiz bo'lib, ekranni chalkashtirardi.
-- To'liq qoida: `.claude/rules/education.md` §17.
--
-- ⚠️ `classes.language` BILAN CHALKASHMASIN: u guruh QAYSI TILDA
-- o'qishini bildiradi (o'zbek guruhi, rus guruhi), bu ustun esa FANGA
-- tegishli. Ingliz tili o'zbek guruhlariga ham o'qitiladi — aynan shu
-- farq bir marta chalkashtirilib, tanlov "Ingliz tili" tanlangan qatorda
-- ham ko'rinmay qolgan edi.

-- AlterTable
ALTER TABLE "subjects" ADD COLUMN "skill_tests" BOOLEAN NOT NULL DEFAULT false;

-- ⚠️ BIR MARTALIK TO'LDIRISH, ishlash paytidagi TAXMIN EMAS.
--
-- Belgini odam qo'yadi (Fanlar sahifasidagi tugma) va kod HECH QACHON fan
-- nomiga qaramaydi (§10 "moslash taxmin qilmaydi"). Lekin modul ishga
-- tushgan kuni ro'yxat butunlay bo'sh bo'lsa, admin "yana ko'rinmayapti"
-- degan holatga tushardi — shuning uchun AYNAN TENG va shubhasiz ingliz
-- tili nomlari bir marta yoqiladi. Boshqa fanlar (ona tili, rus tili ham)
-- O'CHIQ qoladi: ularga reading/writing qo'shish ALOHIDA qaror va uni
-- admin ongli ravishda qabul qiladi.
--
-- ⚠️ `lower(trim())` bilan: katta-kichik harf va ortiqcha bo'shliq farqi
-- hisobga olinmaydi. Qisman moslik (`LIKE '%ingliz%'`) ATAYLAB yo'q —
-- u "Ingliz tili tarixi" kabi fanni ham tutib olardi.
UPDATE "subjects"
SET "skill_tests" = true
WHERE lower(trim("name")) IN (
  'ingliz tili',
  'ingliz tili fani',
  'inglizcha',
  'english',
  'english language'
);
