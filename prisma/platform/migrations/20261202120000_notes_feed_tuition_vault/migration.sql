-- PLATFORMA: shaxsiy eslatmalar, ta'lim videolari lentasi, to'lov
-- kuzatuvi va ota-ona PIN'larini ko'ruvchi.
--
-- ⚠️ `user_id` / `student_id` / `tutor_id` FOREIGN KEY EMAS: `users`
-- har filial schema'sida (`social_stories_chat` migratsiyasi bilan AYNI).
--
-- ⚠️ TO'LOV KUZATUVI MOLIYA EMAS: bu jadvallar `monthly_invoices`,
-- `payments` va kassaga TEGMAYDI — faqat tyutorning kuzatuv yozuvi.

-- CreateEnum
CREATE TYPE "FeedAudience" AS ENUM ('staff', 'students');

-- CreateEnum
CREATE TYPE "FeedSource" AS ENUM ('youtube', 'upload');

-- CreateEnum
CREATE TYPE "CallOutcome" AS ENUM ('reached', 'not_reached');

-- CreateEnum
CREATE TYPE "PaymentState" AS ENUM ('unpaid', 'promised', 'paid', 'left');

-- CreateTable
CREATE TABLE "personal_note" (
    "id" CHAR(24) NOT NULL,
    "user_id" CHAR(24) NOT NULL,
    "client_id" VARCHAR(64),
    "title" VARCHAR(200),
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "personal_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feed_editor" (
    "user_id" CHAR(24) NOT NULL,
    "is_owner" BOOLEAN NOT NULL DEFAULT false,
    "can_post" BOOLEAN NOT NULL DEFAULT false,
    "can_delete" BOOLEAN NOT NULL DEFAULT false,
    "added_by" CHAR(24),
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feed_editor_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "feed_category" (
    "id" CHAR(24) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" CHAR(24) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feed_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feed_post" (
    "id" CHAR(24) NOT NULL,
    "category_id" CHAR(24) NOT NULL,
    "audience" "FeedAudience" NOT NULL,
    "source" "FeedSource" NOT NULL DEFAULT 'youtube',
    "url" VARCHAR(300),
    "video_id" VARCHAR(11),
    "media_id" CHAR(24),
    "cover_media_id" CHAR(24),
    "title" VARCHAR(200) NOT NULL,
    "thumbnail_url" VARCHAR(300),
    "duration_ms" INTEGER,
    "active_key" VARCHAR(40),
    "created_by" CHAR(24) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" CHAR(24),

    CONSTRAINT "feed_post_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tuition_call" (
    "id" CHAR(24) NOT NULL,
    "branch_id" CHAR(24) NOT NULL,
    "class_id" CHAR(24) NOT NULL,
    "student_id" CHAR(24) NOT NULL,
    "tutor_id" CHAR(24) NOT NULL,
    "client_id" VARCHAR(36) NOT NULL,
    "outcome" "CallOutcome",
    "planned_date" DATE,
    "note" VARCHAR(300),
    "parent_phone" VARCHAR(20),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tuition_call_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tuition_status" (
    "student_id" CHAR(24) NOT NULL,
    "branch_id" CHAR(24) NOT NULL,
    "class_id" CHAR(24) NOT NULL,
    "state" "PaymentState" NOT NULL DEFAULT 'unpaid',
    "planned_date" DATE,
    "paid_at" TIMESTAMP(3),
    "left_at" TIMESTAMP(3),
    "last_outcome" "CallOutcome",
    "last_note" VARCHAR(300),
    "last_call_at" TIMESTAMP(3),
    "updated_by" CHAR(24) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tuition_status_pkey" PRIMARY KEY ("student_id")
);

-- CreateTable
CREATE TABLE "tuition_receipt" (
    "id" CHAR(24) NOT NULL,
    "branch_id" CHAR(24) NOT NULL,
    "class_id" CHAR(24) NOT NULL,
    "student_id" CHAR(24) NOT NULL,
    "media_id" CHAR(24) NOT NULL,
    "uploaded_by" CHAR(24) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tuition_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parental_vault_viewer" (
    "username" VARCHAR(100) NOT NULL,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMP(3),
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parental_vault_viewer_pkey" PRIMARY KEY ("username")
);

-- CreateIndex
CREATE INDEX "personal_note_user_id_created_at_idx" ON "personal_note"("user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "personal_note_user_id_client_id_key" ON "personal_note"("user_id", "client_id");

-- CreateIndex
CREATE INDEX "feed_category_is_active_order_idx" ON "feed_category"("is_active", "order");

-- CreateIndex
CREATE UNIQUE INDEX "feed_post_media_id_key" ON "feed_post"("media_id");

-- CreateIndex
CREATE UNIQUE INDEX "feed_post_cover_media_id_key" ON "feed_post"("cover_media_id");

-- CreateIndex
CREATE UNIQUE INDEX "feed_post_active_key_key" ON "feed_post"("active_key");

-- CreateIndex
CREATE INDEX "feed_post_audience_deleted_at_created_at_idx" ON "feed_post"("audience", "deleted_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "feed_post_category_id_audience_deleted_at_idx" ON "feed_post"("category_id", "audience", "deleted_at");

-- CreateIndex
CREATE INDEX "tuition_call_student_id_created_at_idx" ON "tuition_call"("student_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "tuition_call_branch_id_created_at_idx" ON "tuition_call"("branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "tuition_call_tutor_id_client_id_key" ON "tuition_call"("tutor_id", "client_id");

-- CreateIndex
CREATE INDEX "tuition_status_branch_id_state_planned_date_idx" ON "tuition_status"("branch_id", "state", "planned_date");

-- CreateIndex
CREATE INDEX "tuition_status_class_id_updated_at_idx" ON "tuition_status"("class_id", "updated_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "tuition_receipt_media_id_key" ON "tuition_receipt"("media_id");

-- CreateIndex
CREATE INDEX "tuition_receipt_student_id_created_at_idx" ON "tuition_receipt"("student_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "tuition_receipt_branch_id_created_at_idx" ON "tuition_receipt"("branch_id", "created_at");

-- AddForeignKey
ALTER TABLE "feed_post" ADD CONSTRAINT "feed_post_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "feed_category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

