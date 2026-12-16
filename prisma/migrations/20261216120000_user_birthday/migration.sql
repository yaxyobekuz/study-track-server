-- TUG'ILGAN KUN — sana va yillik tabrik qaydi.
--
-- `birth_date` — kalendar KUNI (`DATE`), instant emas: tug'ilgan kun
-- taymzonaga bog'liq emas va `TIMESTAMP` bo'lsa UTC−5 hostda bir kunga
-- siljib, tabrik kechagi kunga tushardi. Ixtiyoriy — eski qatorlarda NULL.
--
-- `birthday_greetings` — bot tabrigi YILIGA BIR MARTA: kunlik pass qatorni
-- avval egallaydi (`(user_id, year)` yagona), faqat egallasa yuboradi.
-- Server qayta ishga tushganda ham ikkinchi tabrik ketmaydi.
ALTER TABLE "users" ADD COLUMN "birth_date" DATE;

CREATE TABLE "birthday_greetings" (
    "id" CHAR(24) NOT NULL,
    "user_id" CHAR(24) NOT NULL,
    "year" INTEGER NOT NULL,
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "birthday_greetings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "birthday_greetings_user_id_year_key" ON "birthday_greetings"("user_id", "year");
