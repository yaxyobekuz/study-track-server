-- SKANER QILINGAN KITOB — BETLAR RASMDAN TANILADI (OCR).
--
-- To'liq qoida: `.claude/rules/education.md` §16 ("Skaner qilingan kitob").
--
-- ⚠️ NIMA UCHUN. Ko'p darsliklar skaner qilingan PDF bo'lib keladi: har bet
-- bitta rasm, matn qatlami UMUMAN yo'q. Ilgari ular "matn topilmadi" bilan
-- rad etilardi. Endi matnsiz betlar rasmga chizilib tanishga beriladi.
--
-- ⚠️ USTUNLAR IKKI ISHNI QILADI:
--   1. JONLI HOLAT — tanish 150 betlik kitobga 6–10 daqiqa oladi va panel
--      "Rasmdan o'qilmoqda: 45 / 147 bet" ni ko'rsatadi (`ocr_pages` /
--      `ocr_total`). Har yozuv `updated_at` ni ham yangilaydi — tiklash
--      passi ishlayotgan kitobni "osilib qolgan" deb QAYTA navbatga qo'ymaydi.
--   2. NATIJA FAKTI — matn rasmdan tanilgani, qaysi til modeli bilan va
--      qanday ishonch bilan. Tanilgan matnda xato bo'lishi mumkin va bu
--      JIM qolmasligi kerak: admin sifat pastligini ko'rib, matnli nusxa
--      qidirishi mumkin.
--
-- ⚠️ `ocr_language` — KITOB MATNINING tili (o'lchangan), `language` emas:
-- `language` guruh qaysi tilda o'qishini bildiradi.
--
-- Mavjud qatorlarga tegilmaydi: `ocr_pages` 0, qolganlari NULL.
ALTER TABLE "subject_books"
    ADD COLUMN "ocr_pages" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "ocr_total" INTEGER,
    ADD COLUMN "ocr_language" VARCHAR(16),
    ADD COLUMN "ocr_confidence" INTEGER;
