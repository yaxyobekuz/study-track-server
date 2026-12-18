-- AI XARAJATI JURNALI — modelga ketgan har bir so'rov (token, provayder,
-- muvaffaqiyat, davomiylik, filial). Narx saqlanmaydi: u o'qishda
-- tokenlardan hisoblanadi. Faqat qo'shiladi, mavjud jadvallarga tegmaydi.
CREATE TABLE "ai_usage_logs" (
    "id" CHAR(24) NOT NULL,
    "feature" VARCHAR(60) NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "model" VARCHAR(80),
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "error_code" VARCHAR(60),
    "duration_ms" INTEGER,
    "branch_id" CHAR(24),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_usage_logs_created_at_idx" ON "ai_usage_logs"("created_at");
CREATE INDEX "ai_usage_logs_branch_id_created_at_idx" ON "ai_usage_logs"("branch_id", "created_at");
