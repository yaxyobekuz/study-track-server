-- OTA-ONA NAZORATI VA OTA-ONADAN BOLAGA XABAR (filial schema'si).
--
-- 1. `parent_messages` — ota-ona kuniga 2 ta xabar yozadi (ertalab darsdan
--    oldin va 19:00–20:30), bola bosh sahifasida ko'radi.
-- 2. `parental_schedules` — dars vaqti va uyqu uchun jadval bo'yicha blok.
-- 3. `parental_settings.pin_secret` — PIN'ning shifrlangan nusxasi (faqat
--    PIN ko'ruvchisi ochadi). Eski PIN'larda bo'sh qoladi.

-- CreateEnum
CREATE TYPE "ParentMessageSlot" AS ENUM ('morning', 'evening');

-- CreateEnum
CREATE TYPE "ParentalScheduleKind" AS ENUM ('lessons', 'sleep');

-- AlterTable
ALTER TABLE "parental_settings" ADD COLUMN     "pin_secret" VARCHAR(200);

-- CreateTable
CREATE TABLE "parent_messages" (
    "id" CHAR(24) NOT NULL,
    "student_id" CHAR(24) NOT NULL,
    "slot" "ParentMessageSlot" NOT NULL,
    "day_key" CHAR(10) NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "deliver_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at" TIMESTAMP(3),
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parent_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parental_schedules" (
    "id" CHAR(24) NOT NULL,
    "student_id" CHAR(24) NOT NULL,
    "kind" "ParentalScheduleKind" NOT NULL,
    "days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "from_time" VARCHAR(5),
    "to_time" VARCHAR(5),
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parental_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "parent_messages_student_id_deliver_at_idx" ON "parent_messages"("student_id", "deliver_at" DESC);

-- CreateIndex
CREATE INDEX "parent_messages_created_at_idx" ON "parent_messages"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "parent_messages_student_id_day_key_slot_key" ON "parent_messages"("student_id", "day_key", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "parental_schedules_student_id_kind_key" ON "parental_schedules"("student_id", "kind");

