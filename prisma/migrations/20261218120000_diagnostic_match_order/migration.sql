-- DIAGNOSTIKA — MOSLASHTIRISH (`match`) VA TARTIBLASH (`order`) SAVOLLARI.
--
-- Bank: `match_text` — juftning o'ng tomoni. `order` uchun yangi ustun
-- kerak emas: to'g'ri tartib — mavjud `position`.
--
-- Muhr: `match_text` — qatorda ko'rsatiladigan o'ng element (aralashtirilgan),
-- `correct_position` — javob kaliti (mijozga chiqmaydi). Eski qatorlarda NULL.
ALTER TYPE "DiagnosticQuestionType" ADD VALUE IF NOT EXISTS 'match';
ALTER TYPE "DiagnosticQuestionType" ADD VALUE IF NOT EXISTS 'order';

ALTER TABLE "diagnostic_question_options" ADD COLUMN "match_text" TEXT;

ALTER TABLE "diagnostic_attempt_options" ADD COLUMN "match_text" TEXT;
ALTER TABLE "diagnostic_attempt_options" ADD COLUMN "correct_position" INTEGER;
