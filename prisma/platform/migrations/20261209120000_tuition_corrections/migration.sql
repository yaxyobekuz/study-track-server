-- TO'LOV KUZATUVI — BELGINI QAYTARISH VA TAHRIRLASH.
--
-- ⚠️ MOLIYAGA TEGMAYDI: bu jadvallar `monthly_invoices`, `payments` va
-- kassaga yozmaydi (`tuition.service.js` doktrinasi o'zgarmaydi).
--
-- ⚠️ O'CHIRISH YUMSHOQ: chek qatori va qo'ng'iroq yozuvi qoladi, faqat
-- `deleted_at` qo'yiladi. Chek FAYLI 30 kundan keyin tozalanadi
-- (`socialSweep` → `purgeDeletedReceipts`) — shikoyatni tekshirish oynasi.

-- AlterTable: qo'ng'iroq yozuvi tahrirlanadi va yumshoq o'chiriladi
ALTER TABLE "tuition_call" ADD COLUMN "edited_at" TIMESTAMP(3);
ALTER TABLE "tuition_call" ADD COLUMN "edited_by" CHAR(24);
ALTER TABLE "tuition_call" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "tuition_call" ADD COLUMN "deleted_by" CHAR(24);

-- AlterTable: chek yumshoq o'chiriladi
ALTER TABLE "tuition_receipt" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "tuition_receipt" ADD COLUMN "deleted_by" CHAR(24);

-- CreateIndex
CREATE INDEX "tuition_receipt_deleted_at_idx" ON "tuition_receipt"("deleted_at");

-- CreateTable: tuzatishlar jurnali (append-only)
CREATE TABLE "tuition_event" (
    "id" CHAR(24) NOT NULL,
    "branch_id" CHAR(24) NOT NULL,
    "class_id" CHAR(24),
    "student_id" CHAR(24) NOT NULL,
    "actor_id" CHAR(24) NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "summary" VARCHAR(300) NOT NULL,
    "reason" VARCHAR(300),
    "meta" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tuition_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tuition_event_student_id_created_at_idx" ON "tuition_event"("student_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "tuition_event_branch_id_created_at_idx" ON "tuition_event"("branch_id", "created_at");
