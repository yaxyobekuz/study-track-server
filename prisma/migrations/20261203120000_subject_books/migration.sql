-- FANNING KITOBI — AI SAVOL YOZGANDA BIRINCHI MANBA.
--
-- To'liq qoida: `.claude/rules/education.md` §16.
--
-- ⚠️ KITOB BOR BO'LSA — SAVOL KITOBDAN. AI diagnostika savolini yozganda
-- avval shu fan + til (+ sinf) uchun yuklangan kitobdan mavzuga tegishli
-- parcha izlanadi va promptga AYNAN o'sha matn beriladi. Kitob yo'q bo'lsa
-- (yoki mavzuga ishonchli parcha topilmasa) — avvalgidek modelning umumiy
-- bilimi ishlatiladi, ya'ni MAVJUD OQIM O'ZGARMAYDI va bu migratsiya
-- birorta mavjud qatorga tegmaydi.
--
-- ⚠️ `topics.book` BILAN CHALKASHMASIN: u mavzular faylidagi "Kitob"
-- ustuni, ya'ni kitob NOMI. Bu yerda kitobning O'ZI (fayl + ajratilgan
-- matn) yotadi.
--
-- ⚠️ MATN BO'LAKLARGA AJRATIB SAQLANADI (`subject_book_chunks`), faylning
-- o'zi esa MAXFIY omborda qoladi: kitob mualliflik huquqi bilan
-- himoyalangan material, ochiq havola berilmaydi.

-- CreateEnum
CREATE TYPE "SubjectBookFormat" AS ENUM ('pdf', 'docx', 'xlsx');

-- CreateEnum
-- ⚠️ `ready` bo'lmagan kitob savol yozishda UMUMAN ishlatilmaydi:
-- yarim o'qilgan kitob mavzuga tasodifiy parcha berardi.
CREATE TYPE "SubjectBookStatus" AS ENUM ('pending', 'processing', 'ready', 'failed');

-- CreateTable
CREATE TABLE "subject_books" (
    "id" CHAR(24) NOT NULL,
    "subject_id" CHAR(24) NOT NULL,
    "language" "TeachingLanguage" NOT NULL DEFAULT 'uz',
    -- NULL — "hamma sinf uchun": bitta kitob bir necha sinfga xizmat
    -- qilishi odatiy hol.
    "grade" INTEGER,
    "title" TEXT NOT NULL,
    -- MANBANING TURI: `book` (darslik — mavzuni tushuntiradi) yoki `test`
    -- (tayyor savollar to'plami, o'tgan yillar testi).
    --
    -- ⚠️ Prisma enum EMAS, MATN (`tasks.kind` bilan AYNI qaror): enum har
    -- filial schema'sida o'ziniki bo'lardi va yangi tur qo'shish
    -- ("metodika") har bir filialga alohida migratsiya talab qilardi.
    --
    -- ⚠️ TUR SARALASH TARTIBINI BELGILAYDI: mavzuga avval KITOBdan parcha
    -- izlanadi, topilmasa TESTdan. Sabab: darslik mavzuni tushuntiradi,
    -- test esa faqat savollardan iborat — ikkisini teng ko'rish "birinchi
    -- o'rinda kitob" qoidasini buzardi.
    "kind" VARCHAR(16) NOT NULL DEFAULT 'book',
    "file_key" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_format" "SubjectBookFormat" NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    -- SHA-256 (hex): AYNI faylni ikki marta yuklash oldindan ushlanadi.
    "file_hash" VARCHAR(64) NOT NULL,
    "status" "SubjectBookStatus" NOT NULL DEFAULT 'pending',
    "page_count" INTEGER,
    "char_count" INTEGER NOT NULL DEFAULT 0,
    "chunk_count" INTEGER NOT NULL DEFAULT 0,
    -- Fayl chegaradan oshib matni KESILGANI — panel buni ochiq aytadi.
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "fail_reason" TEXT,
    -- O'qish urinishlari: server o'qish o'rtasida qayta ishga tushsa qator
    -- `processing` da qotib qolardi; tiklash passi shu sanoqchi bilan
    -- CHEKLI marta qayta navbatga qo'yadi (buzuq fayl cheksiz aylanmasin).
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "processed_at" TIMESTAMP(3),
    -- Arxivlangani savol yozishda ishlatilmaydi, lekin o'chirilmaydi:
    -- undan yozilgan savollar unga ishora qiladi.
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "uploaded_by" CHAR(24) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subject_books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Kitob matnining bitta bo'lagi (~1200 belgi, abzas chegarasida kesilgan).
-- Butun matn bitta ustunga yozilmaydi: mavzuga mos joyni topish uchun matn
-- baribir bo'laklarga ajratilishi kerak, ajratish esa o'qish paytida BIR
-- MARTA bajariladi — har savol yozishda qaytadan emas.
CREATE TABLE "subject_book_chunks" (
    "id" CHAR(24) NOT NULL,
    "book_id" CHAR(24) NOT NULL,
    "index" INTEGER NOT NULL,
    -- PDF'da bet raqami, Excel'da varaq tartibi, Word'da NULL.
    "page" INTEGER,
    -- Word'dagi "Heading" uslubi, Excel varag'i nomi yoki matnning o'zidan
    -- tanilgan sarlavha — mavzuni topishdagi ENG KUCHLI signal.
    "heading" TEXT,
    "text" TEXT NOT NULL,

    CONSTRAINT "subject_book_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "subject_books_subject_id_idx" ON "subject_books"("subject_id");

-- CreateIndex
-- AI savol yozishda o'qiladigan kesim: "shu fan + til uchun tayyor kitoblar".
CREATE INDEX "subject_books_subject_id_language_status_is_active_idx" ON "subject_books"("subject_id", "language", "status", "is_active");

-- CreateIndex
CREATE INDEX "subject_books_subject_id_file_hash_idx" ON "subject_books"("subject_id", "file_hash");

-- CreateIndex
CREATE UNIQUE INDEX "subject_book_chunks_book_id_index_key" ON "subject_book_chunks"("book_id", "index");

-- CreateIndex
CREATE INDEX "subject_book_chunks_book_id_index_idx" ON "subject_book_chunks"("book_id", "index");

-- AddForeignKey
ALTER TABLE "subject_books" ADD CONSTRAINT "subject_books_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- ⚠️ CASCADE: kitob o'chirilsa bo'laklari ham ketadi — bo'lak kitobdan
-- tashqarida hech qanday ma'noga ega emas.
ALTER TABLE "subject_book_chunks" ADD CONSTRAINT "subject_book_chunks_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "subject_books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
-- AI savol QAYSI KITOBDAN yozilgani. NULL — kitobsiz yozilgan (modelning
-- umumiy bilimi); qo'lda yozilgan va fayldan import qilingan savollarda
-- ham NULL, ya'ni mavjud qatorlar o'zgarmaydi.
--
-- ⚠️ `SET NULL`: kitob o'chirilsa savol QOLADI (u tasdiqlangan va testda
-- ishlatilgan bo'lishi mumkin) — faqat "qaysi kitobdan" izi yo'qoladi.
ALTER TABLE "diagnostic_questions" ADD COLUMN "source_book_id" CHAR(24);

-- AddForeignKey
ALTER TABLE "diagnostic_questions" ADD CONSTRAINT "diagnostic_questions_source_book_id_fkey" FOREIGN KEY ("source_book_id") REFERENCES "subject_books"("id") ON DELETE SET NULL ON UPDATE CASCADE;
