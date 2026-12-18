-- DIAGNOSTIKA — TAKRORLASH NAVBATI VA KUNLIK REJA.
-- Faqat yangi jadvallar; mavjud jadvallarga tegmaydi.

CREATE TABLE "diagnostic_review_items" (
    "id" CHAR(24) NOT NULL,
    "student_id" CHAR(24) NOT NULL,
    "question_id" CHAR(24) NOT NULL,
    "subject_id" CHAR(24),
    "topic_id" CHAR(24),
    "due_at" TIMESTAMP(3) NOT NULL,
    "interval_days" INTEGER NOT NULL DEFAULT 1,
    "reps" INTEGER NOT NULL DEFAULT 0,
    "lapses" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "diagnostic_review_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "diagnostic_review_items_student_id_question_id_key" ON "diagnostic_review_items"("student_id", "question_id");
CREATE INDEX "diagnostic_review_items_student_id_due_at_idx" ON "diagnostic_review_items"("student_id", "due_at");

CREATE TABLE "diagnostic_daily_plans" (
    "id" CHAR(24) NOT NULL,
    "student_id" CHAR(24) NOT NULL,
    "date" DATE NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "diagnostic_daily_plans_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "diagnostic_daily_plans_student_id_date_key" ON "diagnostic_daily_plans"("student_id", "date");

CREATE TABLE "diagnostic_daily_plan_items" (
    "id" CHAR(24) NOT NULL,
    "plan_id" CHAR(24) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "subject_id" CHAR(24),
    "topic_id" CHAR(24),
    "title" TEXT NOT NULL,
    "reason" TEXT,
    "question_count" INTEGER NOT NULL DEFAULT 8,
    "status" VARCHAR(12) NOT NULL DEFAULT 'pending',
    "attempt_id" CHAR(24),
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "diagnostic_daily_plan_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "diagnostic_daily_plan_items_attempt_id_key" ON "diagnostic_daily_plan_items"("attempt_id");
CREATE INDEX "diagnostic_daily_plan_items_plan_id_idx" ON "diagnostic_daily_plan_items"("plan_id");

ALTER TABLE "diagnostic_daily_plan_items" ADD CONSTRAINT "diagnostic_daily_plan_items_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "diagnostic_daily_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;
