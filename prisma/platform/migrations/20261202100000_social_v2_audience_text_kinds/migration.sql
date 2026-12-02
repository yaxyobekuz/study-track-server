-- ISTORIYA VA CHAT — 2026-11-27 qarorlari.
--
-- 1. Istoriyani o'quvchi va ota-ona ham KO'RADI va LAYK bosadi (izoh yo'q).
--    Har istoriyada auditoriya: `everyone` (sukut) yoki `staff`.
-- 2. Matnli istoriya (rangli fon, <= 300 belgi) — `media_id` bo'sh bo'ladi.
-- 3. Ko'rish va layk kaliti `viewer_kind` ga ega: bola va ota-ona BITTA
--    `user_id` bilan kiradi, ularni faqat seans kanali ajratadi.
-- 4. Izoh tahrirlanadi (`edited_at`).
-- 5. Chat: dumaloq video xabar (`video_note`), xodimlarning umumiy va
--    rahbarlar guruhlari, 1:1 suhbatni "o'zimdan o'chirish" (`hidden_at`).

-- CreateEnum
CREATE TYPE "StoryType" AS ENUM ('media', 'text');
CREATE TYPE "StoryAudience" AS ENUM ('everyone', 'staff');
CREATE TYPE "ViewerKind" AS ENUM ('staff', 'student', 'parent');

-- AlterEnum
ALTER TYPE "MediaKind" ADD VALUE 'video_note';
ALTER TYPE "ConvType" ADD VALUE 'staff';
ALTER TYPE "ConvType" ADD VALUE 'leaders';
ALTER TYPE "MessageType" ADD VALUE 'video_note';

-- AlterTable
ALTER TABLE "media_upload" ADD COLUMN "file_name" VARCHAR(200),
ADD COLUMN "purpose" VARCHAR(20);

-- AlterTable
ALTER TABLE "story" ADD COLUMN "audience" "StoryAudience" NOT NULL DEFAULT 'everyone',
ADD COLUMN "background" VARCHAR(8),
ADD COLUMN "text" VARCHAR(300),
ADD COLUMN "type" "StoryType" NOT NULL DEFAULT 'media',
ALTER COLUMN "media_id" DROP NOT NULL;

-- ⚠️ MAVJUD ISTORIYALAR `staff` BO'LADI: ular "faqat xodimlar ko'radi"
-- degan qoida bilan qo'yilgan. Sukut `everyone` faqat YANGI istoriyaga
-- tegishli — aks holda xodim kechagi istoriyasi o'quvchi va ota-onaga
-- ochilib qolganini bilmay qolardi.
UPDATE "story" SET "audience" = 'staff';

-- AlterTable
ALTER TABLE "story_view" DROP CONSTRAINT "story_view_pkey",
ADD COLUMN "viewer_kind" "ViewerKind" NOT NULL DEFAULT 'staff',
ADD CONSTRAINT "story_view_pkey" PRIMARY KEY ("story_id", "viewer_id", "viewer_kind");

-- AlterTable
ALTER TABLE "story_like" DROP CONSTRAINT "story_like_pkey",
ADD COLUMN "user_kind" "ViewerKind" NOT NULL DEFAULT 'staff',
ADD CONSTRAINT "story_like_pkey" PRIMARY KEY ("story_id", "user_id", "user_kind");

-- AlterTable
ALTER TABLE "story_comment" ADD COLUMN "edited_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "conversation_member" ADD COLUMN "hidden_at" TIMESTAMP(3);
