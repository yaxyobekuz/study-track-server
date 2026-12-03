-- DIAGNOSTIKA — READING VA WRITING KO'NIKMALARI.
--
-- Biznes qarori (2026-12-03): ingliz tili tanlanganda AI nafaqat bilim
-- savollarini, balki READING (matn + unga savollar) va WRITING (yozma
-- topshiriq) testlarini ham tuzadi. To'liq qoida —
-- `.claude/rules/education.md` §17.
--
-- ⚠️ MAVJUD BIRORTA QATOR O'ZGARMAYDI: `skill` sukut bo'yicha `general`,
-- ya'ni bugungacha yozilgan hamma savol avvalgidek bilim savoli bo'lib
-- qoladi va mavjud testlar o'zgarmaydi.

-- AlterTable
-- KO'NIKMA — savol NIMANI o'lchaydi.
--
-- ⚠️ Prisma enum EMAS, MATN (`subject_books.kind` bilan AYNI qaror): yangi
-- ko'nikma ("listening") qo'shilsa, har filial schema'siga alohida
-- migratsiya kerak bo'lardi.
--
-- ⚠️ `type` BILAN CHALKASHMASIN: `type` — savolning SHAKLI (bitta variant,
-- insho), `skill` esa NIMA O'LCHANAYOTGANI. Reading savoli ham `single`
-- shaklida bo'ladi, farqi — u matnga bog'langan.
ALTER TABLE "diagnostic_questions" ADD COLUMN "skill" VARCHAR(16) NOT NULL DEFAULT 'general';
ALTER TABLE "diagnostic_questions" ADD COLUMN "passage_id" CHAR(24);

-- CreateTable
-- READING MATNI — bitta matn, bir nechta savol.
--
-- ⚠️ MATN SAVOLGA NUSXALANMAYDI: har savolga nusxalansa, o'quvchi ekranida
-- bir xil matn besh marta ko'rinardi. Bitta joyda turganda savollar matnni
-- BIRGA ulashadi va ekranda u bir marta chiqadi.
--
-- ⚠️ ALOHIDA MODERATSIYA HOLATI YO'Q: matn o'z savollari bilan birga ko'rib
-- chiqiladi va testga faqat `approved` savol tushadi, ya'ni hamma savoli rad
-- etilgan matn testga hech qachon tushmaydi.
CREATE TABLE "diagnostic_passages" (
    "id" CHAR(24) NOT NULL,
    "subject_id" CHAR(24) NOT NULL,
    "language" VARCHAR(4) NOT NULL DEFAULT 'en',
    "grade" INTEGER,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    -- So'zlar soni hisoblab yoziladi, kiritilmaydi.
    "word_count" INTEGER NOT NULL DEFAULT 0,
    -- Matn qaysi manbadan olingani (savoldagi `source_book_id` bilan AYNI
    -- mulohaza: va'dani tekshirish mumkin bo'lishi kerak).
    "source_book_id" CHAR(24),
    "author_id" CHAR(24) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "diagnostic_passages_pkey" PRIMARY KEY ("id")
);

-- AlterTable
-- URINISH SURATI — reading matni ham MUHRLANADI, ishora bilan olinmaydi:
-- bank keyin tahrirlansa yoki matn o'chirilsa, o'quvchining o'tgan urinishi
-- matnsiz qolib, natija sahifasi ma'nosiz bo'lardi (`question_id` ham shu
-- sababdan FK emas).
ALTER TABLE "diagnostic_attempt_questions" ADD COLUMN "skill" VARCHAR(16) NOT NULL DEFAULT 'general';
ALTER TABLE "diagnostic_attempt_questions" ADD COLUMN "passage_id" CHAR(24);
ALTER TABLE "diagnostic_attempt_questions" ADD COLUMN "passage_title" TEXT;
ALTER TABLE "diagnostic_attempt_questions" ADD COLUMN "passage_text" TEXT;

-- CreateIndex
CREATE INDEX "diagnostic_passages_subject_id_language_idx" ON "diagnostic_passages"("subject_id", "language");

-- CreateIndex
CREATE INDEX "diagnostic_passages_source_book_id_idx" ON "diagnostic_passages"("source_book_id");

-- CreateIndex
-- Ko'nikma kesimi: "shu fanda nechta reading savoli bor".
CREATE INDEX "diagnostic_questions_subject_id_skill_status_idx" ON "diagnostic_questions"("subject_id", "skill", "status");

-- CreateIndex
CREATE INDEX "diagnostic_questions_passage_id_idx" ON "diagnostic_questions"("passage_id");

-- AddForeignKey
ALTER TABLE "diagnostic_passages" ADD CONSTRAINT "diagnostic_passages_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- ⚠️ `SET NULL`: manba o'chirilsa matn QOLADI (undan savollar yozilgan
-- bo'lishi mumkin) — faqat "qaysi kitobdan" izi yo'qoladi.
ALTER TABLE "diagnostic_passages" ADD CONSTRAINT "diagnostic_passages_source_book_id_fkey" FOREIGN KEY ("source_book_id") REFERENCES "subject_books"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
-- ⚠️ `SET NULL`: matn o'chirilsa savol QOLADI, lekin matnsiz reading
-- savolini testda ko'rsatib bo'lmaydi — shuning uchun u yangi testga
-- OLINMAYDI (`diagnosticTest.service.js` → `_rowFilter`).
ALTER TABLE "diagnostic_questions" ADD CONSTRAINT "diagnostic_questions_passage_id_fkey" FOREIGN KEY ("passage_id") REFERENCES "diagnostic_passages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
