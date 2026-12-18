/**
 * DIAGNOSTIKA SINOVI UCHUN MAVZULAR VA ANKORLAR (faqat LOKAL baza).
 *
 *     npm run seed:diagnostic-topics            # yozadi
 *     npm run seed:diagnostic-topics -- --dry-run
 *     npm run seed:diagnostic-topics -- --reset # seed mavzularini qayta yozadi
 *
 * Nima qiladi:
 *   1. Fanlarga (Matematika, Fizika, Ona tili, Ingliz tili, Informatika)
 *      o'zbek tilidagi mavzular rejasini yozadi: 9, 10 va 11-sinf uchun
 *      10 tadan, bitta tartiblangan ro'yxatda (9-sinf → 1–10, 10-sinf →
 *      11–20, 11-sinf → 21–30). `Daraja` ustunida sinf, `Kitob` da darslik.
 *   2. Har sinf × fan uchun O'TMISHDAGI darsga ankor qo'yadi (7–14 kun
 *      oldin, sinf blokining 1-mavzusi). Sanoq ankordan yuradi
 *      (`helpers/lessonTopic.js`), ya'ni bugun har sinf o'z blokida bir
 *      necha mavzuni "o'tgan" bo'ladi — diagnostika testi aynan shu
 *      oraliqdan savol oladi (`diagnosticTopicScope.service.js`).
 *
 * ⚠️ ANKOR `bindLessonTopic` ORQALI yoziladi — admin panel bilan AYNI
 * yo'l: dars jadvalda borligi, o'sha kun dars kuni ekani va mavzu
 * mavjudligi tekshiriladi. To'g'ridan-to'g'ri yozilsa, sanoq jimgina
 * buzilishi mumkin edi.
 *
 * ⚠️ FAQAT LOKAL BAZA: `DATABASE_URL` hosti localhost bo'lmasa skript
 * hech narsaga tegmasdan to'xtaydi.
 */

require("dotenv").config();

const hasFlag = (name) => process.argv.includes(`--${name}`);
const DRY_RUN = hasFlag("dry-run");
const RESET = hasFlag("reset");

function assertLocalOrExit() {
  let host = "";
  try {
    host = new URL(process.env.DATABASE_URL || "").hostname;
  } catch {
    /* pastda xato */
  }
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    console.error(`✖ Bu skript faqat lokal bazada ishlaydi (DATABASE_URL hosti: "${host || "?"}")`);
    process.exit(1);
  }
}

const LANGUAGE = "uz";
const GRADES = [9, 10, 11];
const TOPICS_PER_GRADE = 10;
const SEED_NOTE = "seed:diagnostic-topics";
/** Ankor shu oraliqdagi eng so'nggi dars kuniga qo'yiladi (kun oldin). */
const ANCHOR_WINDOW = { from: 14, to: 7 };

/** Fan → sinf → { book, topics }. */
const PLAN = {
  Matematika: {
    9: {
      book: "Algebra 9-sinf",
      topics: [
        "Kvadrat tenglamalar va ularni yechish usullari",
        "Viyet teoremasi",
        "Kvadrat uchhad va uni ko'paytuvchilarga ajratish",
        "Kvadrat funksiya va uning grafigi",
        "Kvadrat tengsizliklar",
        "Ratsional tenglamalar",
        "Tenglamalar sistemasi",
        "Arifmetik progressiya",
        "Geometrik progressiya",
        "Ehtimollar nazariyasi elementlari",
      ],
    },
    10: {
      book: "Algebra va analiz asoslari 10-sinf",
      topics: [
        "Haqiqiy sonlar va ular ustida amallar",
        "Darajali funksiya",
        "Irratsional tenglamalar",
        "Ko'rsatkichli funksiya",
        "Ko'rsatkichli tenglamalar va tengsizliklar",
        "Logarifm va uning xossalari",
        "Logarifmik tenglamalar",
        "Trigonometrik funksiyalar",
        "Trigonometrik ayniyatlar",
        "Trigonometrik tenglamalar",
      ],
    },
    11: {
      book: "Algebra va analiz asoslari 11-sinf",
      topics: [
        "Funksiya limiti",
        "Hosila va uning geometrik ma'nosi",
        "Differensiallash qoidalari",
        "Murakkab funksiya hosilasi",
        "Hosila yordamida funksiyani tekshirish",
        "Funksiyaning eng katta va eng kichik qiymati",
        "Boshlang'ich funksiya",
        "Aniq integral",
        "Integral yordamida yuza hisoblash",
        "Kombinatorika elementlari",
      ],
    },
  },
  Fizika: {
    9: {
      book: "Fizika 9-sinf",
      topics: [
        "Mexanik harakat va uning turlari",
        "To'g'ri chiziqli tekis o'zgaruvchan harakat",
        "Erkin tushish",
        "Nyuton qonunlari",
        "Butun olam tortishish qonuni",
        "Impuls va impulsning saqlanish qonuni",
        "Mexanik ish va quvvat",
        "Energiyaning saqlanish qonuni",
        "Mexanik tebranishlar",
        "Tovush to'lqinlari",
      ],
    },
    10: {
      book: "Fizika 10-sinf",
      topics: [
        "Molekulyar-kinetik nazariya asoslari",
        "Ideal gaz holat tenglamasi",
        "Termodinamikaning birinchi qonuni",
        "Issiqlik dvigatellari va FIK",
        "Elektr zaryad va Kulon qonuni",
        "Elektr maydon kuchlanganligi",
        "Kondensatorlar",
        "O'zgarmas tok va Om qonuni",
        "Elektr tokining ishi va quvvati",
        "Turli muhitlarda elektr toki",
      ],
    },
    11: {
      book: "Fizika 11-sinf",
      topics: [
        "Magnit maydon va Amper kuchi",
        "Lorens kuchi",
        "Elektromagnit induksiya",
        "O'zgaruvchan tok",
        "Elektromagnit to'lqinlar",
        "Yorug'likning qaytishi va sinishi",
        "Linzalar",
        "Yorug'lik interferensiyasi va difraksiyasi",
        "Fotoeffekt",
        "Atom yadrosi va radioaktivlik",
      ],
    },
  },
  "Ona tili": {
    9: {
      book: "Ona tili 9-sinf",
      topics: [
        "Qo'shma gap haqida umumiy ma'lumot",
        "Bog'langan qo'shma gaplar",
        "Ergash gapli qo'shma gaplar",
        "Ega va kesim ergash gapli qo'shma gaplar",
        "To'ldiruvchi va aniqlovchi ergash gaplar",
        "Hol ergash gapli qo'shma gaplar",
        "Bog'lovchisiz qo'shma gaplar",
        "Ko'chirma va o'zlashtirma gaplar",
        "Qo'shma gaplarda tinish belgilari",
        "Matn va uning turlari",
      ],
    },
    10: {
      book: "Ona tili 10-sinf",
      topics: [
        "Nutq uslublari",
        "So'zlashuv uslubi",
        "Ilmiy uslub",
        "Rasmiy-idoraviy uslub",
        "Publitsistik uslub",
        "Badiiy uslub",
        "Ma'nodosh so'zlar va ularning uslubiy xususiyati",
        "Zid ma'noli so'zlar",
        "Shakldosh va paronim so'zlar",
        "Frazeologizmlar",
      ],
    },
    11: {
      book: "Ona tili 11-sinf",
      topics: [
        "Imlo qoidalari takrori",
        "Qo'shib va ajratib yozish",
        "Bosh harflar imlosi",
        "Tire va vergulning qo'llanishi",
        "Uslubiy xatolar",
        "Matn tahlili",
        "Ilmiy matn bilan ishlash",
        "Badiiy matn tahlili",
        "Mutlaq va muqayyad qofiya",
        "Insho yozish texnikasi",
      ],
    },
  },
  "Ingliz tili": {
    9: {
      book: "English 9",
      topics: [
        "Present Simple and Present Continuous",
        "Past Simple and Past Continuous",
        "Present Perfect",
        "Comparatives and superlatives",
        "Countable and uncountable nouns",
        "Future forms: will and going to",
        "Modal verbs: can, must, should",
        "First conditional",
        "Reading: main idea and details",
        "Writing an informal letter",
      ],
    },
    10: {
      book: "English 10",
      topics: [
        "Present Perfect Continuous",
        "Past Perfect",
        "Second conditional",
        "Passive voice: present and past",
        "Reported speech: statements",
        "Relative clauses",
        "Gerunds and infinitives",
        "Phrasal verbs for daily life",
        "Reading: inference questions",
        "Writing an opinion essay",
      ],
    },
    11: {
      book: "English 11",
      topics: [
        "Third conditional and mixed conditionals",
        "Passive voice: all tenses",
        "Reported speech: questions and commands",
        "Modal verbs of deduction",
        "Wish and if only",
        "Articles: a, an, the",
        "Linking words and discourse markers",
        "Word formation",
        "Reading: academic texts",
        "Writing a formal letter",
      ],
    },
  },
  Informatika: {
    9: {
      book: "Informatika 9-sinf",
      topics: [
        "Axborot va uni o'lchash birliklari",
        "Sanoq sistemalari",
        "Mantiq asoslari",
        "Algoritm va uning xossalari",
        "Algoritmlarning blok-sxemalari",
        "Kompyuter arxitekturasi",
        "Operatsion tizimlar",
        "Matn muharrirlari bilan ishlash",
        "Elektron jadvallar",
        "Kompyuter tarmoqlari asoslari",
      ],
    },
    10: {
      book: "Informatika 10-sinf",
      topics: [
        "Python dasturlash tiliga kirish",
        "O'zgaruvchilar va ma'lumot turlari",
        "Shart operatorlari",
        "Takrorlanish operatorlari",
        "Ro'yxatlar bilan ishlash",
        "Satrlar bilan ishlash",
        "Funksiyalar",
        "Lug'atlar va to'plamlar",
        "Fayllar bilan ishlash",
        "Saralash algoritmlari",
      ],
    },
    11: {
      book: "Informatika 11-sinf",
      topics: [
        "Ma'lumotlar bazasi tushunchasi",
        "Relyatsion ma'lumotlar bazasi",
        "SQL so'rovlari: SELECT",
        "SQL: filtrlash va saralash",
        "Veb-sahifa tuzilishi: HTML",
        "CSS bilan bezash",
        "Internet xavfsizligi",
        "Axborot himoyasi va shifrlash",
        "Sun'iy intellekt asoslari",
        "Loyiha ishi",
      ],
    },
  },
};

/** Sinf nomidan sinf raqami: "10-A" → 10. */
const gradeOf = (className) => {
  const match = /^(\d{1,2})/.exec(String(className || "").trim());
  return match ? Number(match[1]) : null;
};

/** Sinf blokining birinchi mavzusi (9 → 1, 10 → 11, 11 → 21). */
const blockStart = (grade) => GRADES.indexOf(grade) * TOPICS_PER_GRADE + 1;

/** Fan rejasi tartiblangan qatorlar ko'rinishida. */
function topicRows(subjectName) {
  const plan = PLAN[subjectName];
  return GRADES.flatMap((grade) =>
    plan[grade].topics.map((name, index) => ({
      order: blockStart(grade) + index,
      name,
      level: `${grade}-sinf`,
      book: plan[grade].book,
    })),
  );
}

async function seedTopics({ prisma, ownerId, log }) {
  const subjects = await prisma.subject.findMany({
    where: { name: { in: Object.keys(PLAN) } },
    select: { id: true, name: true },
  });

  for (const subject of subjects) {
    const existing = await prisma.topic.count({
      where: { subjectId: subject.id, language: LANGUAGE },
    });
    if (existing && !RESET) {
      log(`• ${subject.name}: ${existing} ta mavzu bor — o'tkazib yuborildi (--reset bilan qayta yoziladi)`);
      continue;
    }
    const rows = topicRows(subject.name);
    if (DRY_RUN) {
      log(`• ${subject.name}: ${rows.length} ta mavzu yoziladi (dry-run)`);
      continue;
    }
    if (existing) {
      await prisma.topic.deleteMany({ where: { subjectId: subject.id, language: LANGUAGE } });
    }
    await prisma.topic.createMany({
      data: rows.map((row) => ({
        ...row,
        subjectId: subject.id,
        language: LANGUAGE,
        createdBy: ownerId,
      })),
    });
    log(`✔ ${subject.name}: ${rows.length} ta mavzu yozildi`);
  }
  return subjects;
}

async function seedAnchors({ prisma, lessonTopic, subjects, ownerId, log }) {
  const { loadClassTemplate, buildCalendar, bindLessonTopic } = lessonTopic;
  const { tashkentToday, shiftDayKey } = require("../helpers/diagnostic.helpers");
  const today = tashkentToday();
  const from = shiftDayKey(today, -ANCHOR_WINDOW.from);
  const to = shiftDayKey(today, -ANCHOR_WINDOW.to);
  const { isTeachingDay } = await buildCalendar(from, to);

  const classes = await prisma.class.findMany({ select: { id: true, name: true } });
  for (const klass of classes) {
    const grade = gradeOf(klass.name);
    if (!GRADES.includes(grade)) {
      log(`• ${klass.name}: ${grade ?? "?"}-sinf uchun reja yo'q — o'tkazib yuborildi`);
      continue;
    }
    const template = await loadClassTemplate(klass.id);

    for (const subject of subjects) {
      const active = await prisma.lessonTopicBinding.count({
        where: { classId: klass.id, subjectId: subject.id, revokedAt: null },
      });
      if (active && !RESET) continue;

      const byWeekday = template.slotsBySubject.get(subject.id);
      if (!byWeekday) continue; // sinf jadvalida bu fan yo'q

      // Oraliqdagi eng so'nggi dars kuni va o'sha kunning birinchi darsi.
      let slot = null;
      for (let day = to; day >= from; day = shiftDayKey(day, -1)) {
        if (!isTeachingDay(day)) continue;
        const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
        const lessons = byWeekday.get(weekday) || [];
        if (lessons.length) {
          slot = { day, order: lessons[0].order };
          break;
        }
      }
      if (!slot) {
        log(`• ${klass.name} / ${subject.name}: oraliqda dars topilmadi`);
        continue;
      }

      const topicOrder = blockStart(grade);
      if (DRY_RUN) {
        log(`• ${klass.name} / ${subject.name}: ${slot.day}, ${slot.order}-dars → ${topicOrder}-mavzu (dry-run)`);
        continue;
      }
      await bindLessonTopic({
        classId: klass.id,
        subjectId: subject.id,
        date: slot.day,
        lessonOrder: slot.order,
        topicOrder,
        note: SEED_NOTE,
        actorId: ownerId,
      });
      log(`✔ ${klass.name} / ${subject.name}: ${slot.day}, ${slot.order}-dars → ${topicOrder}-mavzu`);
    }
  }
}

async function main() {
  assertLocalOrExit();
  const prisma = require("../config/prisma");
  const platformPrisma = require("../config/platformPrisma");
  const { forEachBranch } = require("../helpers/branchIterator");
  const lessonTopic = require("../services/lessonTopic.service");
  const log = (line) => console.log(`  ${line}`);

  try {
    await forEachBranch(async (branch) => {
      console.log(`\n── ${branch.name} (${branch.schemaName}) ──`);
      const owner = await prisma.user.findFirst({ where: { role: "owner" }, select: { id: true } });
      if (!owner) throw new Error("Owner topilmadi");

      const subjects = await seedTopics({ prisma, ownerId: owner.id, log });
      await seedAnchors({ prisma, lessonTopic, subjects, ownerId: owner.id, log });

      if (DRY_RUN) return;
      console.log("\n  Bugungi holat (joriy mavzu = o'tilgan oraliqning oxiri):");
      for (const subject of subjects) {
        const data = await lessonTopic.getSubjectClassTopics({
          subjectId: subject.id,
          actorId: owner.id,
          ensure: false,
        });
        for (const row of data.classes || []) {
          const first = blockStart(gradeOf(row.class?.name));
          log(
            `${subject.name.padEnd(12)} ${String(row.class?.name).padEnd(5)} → ` +
              (row.currentTopicNumber
                ? `o'tilgan: ${first}–${row.currentTopicNumber}, joriy: "${row.currentTopicName}"`
                : `joriy mavzu yo'q (${row.reason || "?"})`),
          );
        }
      }
    }, { label: "[SeedTopics]" });
  } finally {
    // ⚠️ Filial client'i `prisma` Proxy orqali FAQAT filial kontekstida
    // ochiladi — tashqarida `$disconnect` chaqirilsa kontekst xatosi beradi.
    // Ulanishlarni jarayon tugashi yopadi (`main().then(process.exit)`).
    await platformPrisma.$disconnect?.();
  }
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("✖", error.message);
      process.exit(1);
    });
}

module.exports = { PLAN, GRADES, gradeOf, blockStart, topicRows };
