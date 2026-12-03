// ─────────────────────────────────────────────
// RUXSATLAR (bo'lim + amal darajasi)
// ─────────────────────────────────────────────
// Har bir bo'lim amallarga bo'lingan. Ruxsat kaliti — `<bo'lim>.<amal>`
// (masalan "users.create"). Owner'dan tashqari xodimlarga shu kalitlar
// beriladi/olib qo'yiladi. Owner doim hammasiga ega.
//
// `view` amali — bo'limga kirishning asosi. Boshqa amal berilganda u avtomatik
// qo'shiladi (`normalizePermissions`).
//
// DIQQAT: bu katalog admin frontend'dagi
// `admin/src/features/permissions/data/permissions.data.js` bilan bir xil
// bo'lishi shart (ikki alohida repo — qo'lda sinxron saqlanadi).

// Bo'lim kalitlari — route fayllarida `authorizeSection` uchun.
const SECTIONS = {
  BRANCHES: "branches",
  TRANSFERS: "transfers",
  USERS: "users",
  ENROLLMENT: "enrollment",
  STATISTICS: "statistics",
  ATTENDANCE: "attendance",
  DORM_ATTENDANCE: "dormAttendance",
  GRADES: "grades",
  GRADE_GRANTS: "gradeGrants",
  LESSON_CREDITS: "lessonCredits",
  EDUCATION: "education",
  GRADE_ANALYSIS: "gradeAnalysis",
  ACHIEVEMENTS: "achievements",
  CLUBS: "clubs",
  SCHEDULES: "schedules",
  SCHEDULE_SYNC: "scheduleSync",
  PLANNER: "planner",
  SUBSTITUTIONS: "substitutions",
  TUTORS: "tutors",
  CLASS_LEADERS: "classLeaders",
  TOPICS: "topics",
  CERTIFICATES: "certificates",
  CLASSES: "classes",
  STUDENT_SYSTEMS: "studentSystems",
  SUBJECTS: "subjects",
  TESTS: "tests",
  DIAGNOSTICS: "diagnostics",
  MARKET: "market",
  TASKS: "tasks",
  PENALTIES: "penalties",
  PREMIUM: "premium",
  COINS: "coins",
  TARIFFS: "tariffs",
  DISCOUNTS: "discounts",
  SERVICES: "services",
  FINANCE: "finance",
  DEBTORS: "debtors",
  REPORTS: "reports",
  INCOME: "income",
  PAYROLL: "payroll",
  PAYROLL_REQUESTS: "payrollRequests",
  EXPENSES: "expenses",
  INVENTORY: "inventory",
  MONITORING: "monitoring",
  DAMAGES: "damages",
  HOLIDAYS: "holidays",
  MONITORS: "monitors",
  CHANGELOG: "changelog",
  MESSAGES: "messages",
  SOCIAL: "social",
  STORIES: "stories",
  CHAT: "chat",
  LEADS: "leads",
  ACTIVITY: "activity",
  ISSUES: "issues",
  SECURITY: "security",
  DEVICES: "devices",
  FACE_ID: "faceId",
};

// Tez-tez takrorlanadigan amal nomlari (qisqartma uchun).
const A = {
  view: { key: "view", label: "Ko'rish" },
  create: { key: "create", label: "Qo'shish" },
  update: { key: "update", label: "Tahrirlash" },
  delete: { key: "delete", label: "O'chirish" },
  export: { key: "export", label: "Eksport qilish" },
  settings: { key: "settings", label: "Sozlamalar" },
};

// Katalog — bo'lim → amallar. Admin UI shu ro'yxatdan chiziladi.
const PERMISSION_SECTIONS = [
  {
    // Filiallar — `branches.create` PostgreSQL schema'si yaratadi va
    // migratsiya yugurtiradi, `branches.assign` esa odamni butun BOSHQA
    // bazaga kiritadi. Ikkalasi ham amalda owner darajasidagi huquq, lekin
    // katalogda turishi kerak — aks holda ularni hech kimga berib bo'lmasdi.
    //
    // ⚠️ "Filial almashtirish" ruxsat EMAS: xodim o'zi biriktirilgan
    // filiallar orasida erkin harakatlanadi. Ro'yxatning o'zi — grant
    // (`platform.user_branch_access`), shuning uchun alohida kalit ortiqcha
    // bo'lardi va ikkita haqiqat manbai paydo bo'lardi.
    key: SECTIONS.BRANCHES,
    label: "Filiallar",
    group: "Asosiy",
    actions: [
      A.view,
      A.create,
      A.update,
      { key: "archive", label: "Arxivlash" },
      { key: "assign", label: "Xodimni filialga biriktirish" },
    ],
  },
  {
    // FILIALLARARO KO'CHIRISH — o'quvchi, xodim va sinf (`branchTransfer.service.js`).
    //
    // Amallar ATAYLAB mayda: o'quvchini ko'chirish uning moliyasini (o'qish
    // davri, tarif, hisob-faktura) ikki filialda o'zgartiradi, xodimni
    // ko'chirish esa oylik egasini — ular boshqa-boshqa qaror.
    //
    // ⚠️ RUXSAT IKKALA FILIALDA tekshiriladi: odam MAQSAD filialga ham
    // kiritiladi, ruxsatlar esa har filialda alohida (`User.permissions`).
    // Faqat manba filialdagi kalit yetsa, Chilonzorda huquqi bor xodim
    // Yunusobod bazasiga odam kiritib qo'ya olardi. Owner — istisno.
    key: SECTIONS.TRANSFERS,
    label: "Filiallararo ko'chirish",
    group: "Asosiy",
    actions: [
      A.view,
      { key: "students", label: "O'quvchilarni ko'chirish" },
      { key: "staff", label: "Xodimlarni ko'chirish" },
      { key: "classes", label: "Sinflarni ko'chirish" },
    ],
  },
  {
    key: SECTIONS.USERS,
    label: "Foydalanuvchilar",
    group: "Asosiy",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "archive", label: "Arxivlash" },
      { key: "restore", label: "Arxivdan qaytarish" },
      { key: "password", label: "Parolni ko'rish / tiklash" },
      // TELEFON — `update` DAN ALOHIDA. Raqam maktabdan TASHQARIGA
      // qo'ng'iroq qilish yo'li (davomatdagi "Qo'ng'iroq" tugmasi shu
      // raqamga boradi), shuning uchun uni kim tahrirlashini owner o'zi
      // hal qiladi. Boshida faqat owner'da bo'ladi. O'quvchi o'z raqamini
      // o'zgartira olmaydi.
      { key: "phone", label: "Telefon raqamini tahrirlash" },
      // Hisobotlar — ro'yxatning KESIMI emas, butun shtat manzarasi: tarkib,
      // xodimlar oqimi, jarima va topshiriq intizomi bitta ekranda. Shuning
      // uchun `users.view` bilan birga berilmaydi (davomat bo'limidagi
      // `attendance.reports` bilan bir xil mantiq).
      { key: "reports", label: "Hisobotlar" },
      A.export,
    ],
  },
  {
    // O'qish davri PULNI harakatlantiradi (proratsiya va hisob-fakturaning
    // bor-yo'qligi), lekin uni qabulxona kiritadi — moliyachi emas. Shuning
    // uchun tariflardan ham, hisob-fakturalardan ham ALOHIDA bo'lim.
    key: SECTIONS.ENROLLMENT,
    label: "O'qish davrlari",
    group: "Asosiy",
    actions: [A.view, A.create, A.update, A.delete],
  },
  {
    key: SECTIONS.STATISTICS,
    label: "Statistika",
    group: "Asosiy",
    actions: [A.view, A.export],
  },
  {
    key: SECTIONS.ATTENDANCE,
    label: "Davomat",
    group: "Ta'lim",
    // ⚠️ `cancel` — `mark` DAN ALOHIDA. Belgilash bitta kunning holatini
    // yozadi, bekor qilish esa KUNNI O'CHIRADI: ish vaqti yo'qoladi,
    // kelmagan kun ayirmasi qaytadi va o'sha kungi davomat jarimasi ham
    // bekor bo'ladi. Bir kalitga qo'shilsa, davomat belgilash huquqi
    // jimgina jarimani o'chirish huquqiga aylanardi (`payroll.deduct`
    // `assign` dan ajratilgani bilan AYNI sabab).
    actions: [
      A.view,
      { key: "mark", label: "Davomat belgilash" },
      { key: "cancel", label: "Davomatni bekor qilish" },
      A.update,
      { key: "review", label: "Sababnoma va ketish so'rovlarini ko'rib chiqish" },
      { key: "reasons", label: "Sabab turlarini boshqarish" },
      { key: "reports", label: "Hisobotlar" },
      A.settings,
    ],
  },
  {
    // YOTOQXONA DAVOMATI — kechqurun yotoqxonada kim qoldi
    // (`dormAttendance.service.js`). Belgilashni TARBIYACHI qiladi.
    //
    // ⚠️ ALOHIDA BO'LIM, `attendance` ichidagi amal EMAS. Ikki sabab:
    //   · eski yozuvlardagi bare "attendance" kaliti bo'limning HAMMA
    //     amalini beradi (`hasPermission`, `expandLegacyKeys`) — ya'ni
    //     dars davomatiga umumiy huquqi bor har kim yotoqxona registrini
    //     ham ochib olardi (`gradeGrants`, `scheduleSync` bilan AYNI sabab);
    //   · teskarisi ham to'g'ri: tarbiyachiga `attendance.mark` berilsa, u
    //     butun maktabning DARS davomatini belgilay olardi — holbuki uning
    //     ishi faqat yotoqxona.
    //
    // Amallar ataylab mayda:
    //   `mark`     — bugungi kunni belgilash (vaqt darvozasi ichida)
    //   `update`   — O'TGAN kunni to'g'rilash va boshlanish vaqtidan OLDIN
    //                belgilash. Bu ma'muriyat qarori: orqa sana bilan
    //                yozish kechagi registrni qayta yozadi.
    //   `export`   — Excel (ro'yxat tashqariga chiqadi)
    //   `settings` — boshlanish vaqti (butun maktabning tartibi)
    key: SECTIONS.DORM_ATTENDANCE,
    label: "Yotoqxona davomati",
    group: "Ta'lim",
    actions: [
      A.view,
      { key: "mark", label: "Davomat belgilash" },
      { key: "update", label: "O'tgan kunni to'g'rilash" },
      A.export,
      A.settings,
    ],
  },
  {
    key: SECTIONS.GRADES,
    label: "Baholar jurnali",
    group: "Ta'lim",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      A.export,
      // O'TGAN KUN DARSIGA BAHO QO'YISHNI OCHISH — oylikka ta'sir qiladi:
      // sababli kun baho bilan to'lanadi (`gradingUnlock.service.js`)
      { key: "unlock", label: "O'tgan kunlarga baho qo'yishni ochish" },
    ],
  },
  {
    // FANGA BAHO RUXSATI — o'qituvchiga O'ZINIKI BO'LMAGAN sinf+fanga baho
    // qo'yishni ochish (`gradingGrant.service.js`).
    //
    // ⚠️ ALOHIDA BO'LIM, `grades` ichidagi amal EMAS. Eski yozuvlardagi bare
    // "grades" kaliti bo'limning HAMMA amalini beradi (`hasPermission`,
    // `expandLegacyKeys`): bu amal o'sha yerda bo'lsa, baholar jurnaliga eski
    // umumiy huquqi bor har kim boshqalarga jurnal ochib bera olardi — owner
    // hech kimga bermagan bo'lsa ham (`scheduleSync` bilan AYNI sabab).
    //
    // `manage` — ruxsat berish va yopish; `view` — faqat registr.
    key: SECTIONS.GRADE_GRANTS,
    label: "Fanga baho ruxsati",
    group: "Ta'lim",
    actions: [A.view, { key: "manage", label: "Ruxsat berish va yopish" }],
  },
  {
    // O'TILMAGAN DARSNI "O'TILDI" DEB BELGILASH — rahbariyat qarori
    // (`lessonCredit.service.js`). Belgilangan darsning soati oylikka
    // QAYTADI, ya'ni bu PULGA tegadi.
    //
    // ⚠️ ALOHIDA BO'LIM, `grades` yoki `payroll` ichidagi amal EMAS: eski
    // bare "grades"/"payroll" kalitlari bo'limning HAMMA amalini beradi
    // (`hasPermission`, `expandLegacyKeys`) va o'qituvchiga pul qaytarish
    // huquqi owner bermagan odamga jimgina tarqalardi (`gradeGrants` bilan
    // AYNI sabab). Owner'da doim bor.
    //
    // `view` — kunning o'tilmagan darslari va belgilar registri;
    // `manage` — belgilash va bekor qilish (ikkalasi ham pul qarori).
    key: SECTIONS.LESSON_CREDITS,
    label: "Darsni o'tildi deb belgilash",
    group: "Ta'lim",
    actions: [A.view, { key: "manage", label: "Belgilash va bekor qilish" }],
  },
  {
    // TA'LIM DASHBOARDI — bitta ekranda butun maktabning o'quv manzarasi.
    //
    // ⚠️ `grades.view` DAN ALOHIDA: baholar jurnalini ko'rish huquqi bitta
    // sinfning kunlik ishi, dashboard esa butun maktabning kesimi
    // (o'qituvchilar KPI si, sinflar reytingi). Moliya tomonida ham
    // `reports.view` shu sababdan `finance.view` dan ajratilgan.
    //
    // `plan` — reja belgilash. Amaldagi qiymat DOIM hisoblanadi, reja esa
    // "bajarildi" ko'rinishini o'zgartiradi, shuning uchun alohida amal.
    key: SECTIONS.EDUCATION,
    label: "Ta'lim dashboardi",
    group: "Ta'lim",
    actions: [A.view, { key: "plan", label: "Reja belgilash" }],
  },
  {
    // BAHOLAR TAHLILI — har bir o'quvchi bo'yicha fan/mavzu kesimidagi
    // o'zlashtirish, sabablar va tavsiyalar (`gradeAnalysis.service.js`).
    //
    // ⚠️ `education.view` DAN ALOHIDA: bu yerda HAR BIR O'QUVCHINING
    // shaxsiy xulosasi va xavf balli turadi, dashboardda esa faqat yig'ma.
    //
    // Amallar ataylab mayda:
    //   `run`     — tahlilni ishga tushirish (AI limitini sarflaydi)
    //   `publish` — hisobotni o'quvchi va ota-onaga ochish + push. Ishga
    //               tushirish huquqi buni o'zi bermaydi: yuborilgan matnni
    //               ota-ona o'qiydi, qaytarib bo'lmaydi.
    key: SECTIONS.GRADE_ANALYSIS,
    label: "Baholar tahlili",
    group: "Ta'lim",
    actions: [
      A.view,
      { key: "run", label: "Tahlilni ishga tushirish" },
      { key: "publish", label: "O'quvchi va ota-onaga yuborish" },
      A.delete,
      A.settings,
    ],
  },
  {
    // Olimpiada va musobaqa yutuqlari — tashqi hodisa qaydi.
    key: SECTIONS.ACHIEVEMENTS,
    label: "Olimpiada yutuqlari",
    group: "Ta'lim",
    actions: [A.view, A.create, A.update, A.delete],
  },
  {
    // To'garaklar va ularning a'zolari.
    //
    // `members` ALOHIDA amal: to'garak ochish — ma'muriy qaror, a'zo
    // biriktirish esa kunlik ish va uni to'garak rahbariga berish mumkin.
    key: SECTIONS.CLUBS,
    label: "To'garaklar",
    group: "Ta'lim",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "members", label: "A'zolarni boshqarish" },
    ],
  },
  {
    key: SECTIONS.SCHEDULES,
    label: "Dars jadvali",
    group: "Ta'lim",
    actions: [A.view, A.create, A.update, A.delete, A.export, A.settings],
  },
  {
    // Dars jadvalini Google Sheets orqali boshqarish.
    //
    // ⚠️ ALOHIDA BO'LIM, `schedules` ichidagi amal EMAS. Eski yozuvlardagi
    // bare "schedules" kaliti bo'limning HAMMA amalini beradi
    // (`hasPermission`, `expandLegacyKeys`). Bu amallar o'sha yerda bo'lsa,
    // "Dars jadvali" ga eski umumiy ruxsati bor har kim butun maktab
    // jadvalini almashtira olardi — owner hech kimga bermagan bo'lsa ham.
    //
    // `review` — sheet'dan kelgan o'zgarishni ko'rib chiqish, nomlarni
    // moslash, "Qo'llash"/"Rad etish". Kunlik ish (jadval tuzuvchi).
    // `source` — manbani almashtirish (Platforma ↔ Google Sheets), sheet
    // havolasini sozlash, arxiv versiyani tiklash. Butun maktab jadvalini
    // bir bosishda almashtiradi — alohida qaror, odatda faqat rahbarda.
    key: SECTIONS.SCHEDULE_SYNC,
    label: "Google Sheets jadvali",
    group: "Ta'lim",
    actions: [
      A.view,
      { key: "review", label: "O'zgarishlarni ko'rib chiqish va qo'llash" },
      { key: "source", label: "Manbani almashtirish va versiyani tiklash" },
    ],
  },
  {
    // REJALASHTIRISH — amaldagi jadvaldan ALOHIDA bo'lim.
    //
    // Reja tuzadigan odam (o'quv bo'limi) amaldagi jadvalni o'zgartira
    // olmasligi, jadvalni ko'radigan odam esa butun yuklama registrini
    // (kim necha soat ishlaydi) ochib yubormasligi kerak.
    //
    // Amallar ATAYLAB mayda: soat belgilash (kim qancha dars beradi) va
    // bandlik belgilash (kim qachon bo'sh) — ikki xil mas'uliyat, ikkalasi
    // ham shakllantirishdan alohida.
    key: SECTIONS.PLANNER,
    label: "Dars jadvali rejasi",
    group: "Ta'lim",
    actions: [
      A.view,
      { key: "loads", label: "Dars soatlarini belgilash" },
      { key: "availability", label: "Bandlikni belgilash" },
      { key: "generate", label: "Jadval shakllantirish" },
      { key: "distribution", label: "Dars taqsimoti varag'i" },
      A.export,
      A.settings,
    ],
  },
  {
    // DARS MAVZULARI — katalog (fayldan yuklanadi) va uni JADVALGA biriktirish.
    //
    // ⚠️ `assign` — ALOHIDA AMAL va bu `devices.policies` / `devices.assign`
    // bilan AYNI mulohaza: mavzular ro'yxatini yuklash — texnik ish, o'sha
    // mavzuni aniq bir darsga biriktirish esa O'QUV JARAYONINING QARORI.
    // Biriktirish butun sinfning keyingi darslariga ham ta'sir qiladi
    // (mavzular o'sha nuqtadan sanaladi) va baholar tahlilidagi mavzu
    // kesimini ham o'zgartiradi, shuning uchun uni "fayl yuklash" huquqi
    // bilan birga berib bo'lmaydi.
    key: SECTIONS.TOPICS,
    label: "Dars mavzulari",
    group: "Ta'lim",
    actions: [
      A.view,
      { key: "import", label: "Fayldan yuklash" },
      { key: "assign", label: "Darsga mavzu biriktirish" },
      A.delete,
    ],
  },
  {
    // SERTIFIKAT REJALARI — "kim qaysi sertifikatni qachon topshirmoqchi".
    //
    // ⚠️ ALOHIDA BO'LIM, `topics` yoki `statistics` ichidagi amal EMAS: eski
    // bare "topics"/"statistics" kalitlari bo'limning HAMMA amalini beradi
    // (`hasPermission`, `expandLegacyKeys`) va butun maktabning sertifikat
    // rejasini ommaviy yuklash huquqi jimgina tarqalib ketardi
    // (`gradeGrants` va `scheduleSync` bilan AYNI sabab).
    //
    // Amallar ataylab mayda:
    //   `view`   — ro'yxat, statistika va yo'nalishlar katalogi
    //   `manage` — reja qo'shish/tahrirlash/bekor qilish va katalog
    //   `import` — fayldan OMMAVIY yuklash. `manage` dan ALOHIDA, chunki
    //              bitta fayl bir necha yuz rejani almashtiradi: bitta
    //              o'quvchining muddatini to'g'rilash bilan butun maktab
    //              ro'yxatini qayta yozish — boshqa-boshqa qaror
    //              (`topics.import` / `topics.assign` bilan AYNI mulohaza).
    key: SECTIONS.CERTIFICATES,
    label: "Sertifikat rejalari",
    group: "Ta'lim",
    actions: [
      A.view,
      { key: "manage", label: "Reja va yo'nalishlarni boshqarish" },
      { key: "import", label: "Fayldan ommaviy yuklash" },
    ],
  },
  {
    key: SECTIONS.CLASSES,
    label: "Sinflar",
    group: "Ta'lim",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "students", label: "O'quvchi qo'shish / chiqarish" },
      { key: "transfer", label: "O'quvchilarni ko'chirish" },
      // Chiqarish / ko'chirish SABABLARI registri — alohida: sinf
      // ro'yxatini ko'rish huquqi "nega chiqarildi" izohlarini ochmasin
      { key: "history", label: "Sinf o'zgarishlari tarixi (sabablari bilan)" },
      A.export,
    ],
  },
  {
    // ERP VA KUNDALIK.COM — o'quvchi shu ikki tashqi tizimga kiritilganmi.
    //
    // ⚠️ `classes` / `users` DAN ALOHIDA bo'lim: belgini tashqi tizimga
    // kirituvchi mas'ul xodim qo'yadi va unga o'quvchi profilini tahrirlash
    // yoki sinf tarkibini o'zgartirish huquqi kerak emas.
    //
    // `mark` — "bor / yo'q" belgisini qo'yish va olish; `view` bilan
    // berilmaydi: ro'yxatni ko'radigan har kim belgini o'zgartirsa,
    // "kiritildi" degan belgiga ishonib bo'lmay qolardi.
    key: SECTIONS.STUDENT_SYSTEMS,
    label: "ERP va Kundalik.com",
    group: "Ta'lim",
    actions: [
      A.view,
      { key: "mark", label: "Bor / yo'q belgilash" },
      A.export,
    ],
  },
  {
    key: SECTIONS.SUBJECTS,
    label: "Fanlar",
    group: "Ta'lim",
    actions: [A.view, A.create, A.update, A.delete, A.export],
  },
  {
    key: SECTIONS.TESTS,
    label: "Testlar",
    group: "Ta'lim",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "announce", label: "E'lon qilish" },
      { key: "distribute", label: "Tanga taqsimlash" },
      { key: "finalize", label: "Mavsumni yakunlash" },
      A.settings,
    ],
  },
  {
    // DIAGNOSTIKA — mavjud "Testlar" bo'limidan ALOHIDA.
    //
    // ⚠️ Ikkalasi bir xil ko'rinsa ham, boshqa savolga javob beradi:
    // "Testlar" — MAVSUM bo'yicha baho qo'yish (natija jurnalga tushadi,
    // tanga taqsimlanadi), "Diagnostika" — o'quvchi QAYERDA turganini
    // o'lchash (baho qo'yilmaydi, kamchilik va reja chiqadi). Bitta
    // bo'limga qo'shilsa, test mavsumini boshqaradigan odam avtomatik
    // ravishda har bir o'quvchining zaif tomonlari ro'yxatini ham olardi.
    //
    // ⚠️ AMALLAR ATAYLAB MAYDA:
    //   `questions` — savollar bankini TAHRIRLASH (o'qituvchi oladi),
    //   `moderate`  — savolni TASDIQLASH (bank sifati uchun javobgar
    //                 odam oladi; o'z savolini o'zi tasdiqlash huquqi
    //                 alohida qaror),
    //   `attempts`  — BOSHQA o'quvchilarning natijalari (shaxsiy natija —
    //                 o'quvchining o'zi baribir ko'radi),
    //   `analytics` — sinf/fan kesimidagi manzara,
    //   `ai`        — AI tahlilini ISHGA TUSHIRISH (pullik chaqiruv),
    //   `publish`   — testni TASDIQLASH va chiqarish (filial egasining
    //                 qarori; test tuzish huquqidan ALOHIDA).
    key: SECTIONS.DIAGNOSTICS,
    label: "Diagnostika",
    group: "Ta'lim",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "questions", label: "Savollar bazasi" },
      { key: "moderate", label: "Savolni tasdiqlash" },
      // KITOB VA TEST MANBALARI — `questions` DAN ALOHIDA (`education.md`
      // §16). Sabab: yuklangan kitob AI yozadigan HAR BIR savolning
      // manbasiga aylanadi, ya'ni bu bankni tahrirlashdan BOSHQA qaror —
      // bitta fayl butun fanning savollarini o'zgartiradi
      // (`payroll.generate` / `payroll.assign` bilan AYNI mulohaza).
      // Ro'yxatni ko'rish `view` bilan (sarlavha va holat hech narsani
      // ochib bermaydi), faylning O'ZI esa faqat shu kalit bilan beriladi:
      // kitob — mualliflik huquqi bilan himoyalangan material.
      { key: "books", label: "Kitob va test manbalari" },
      // ⚠️ TESTNI CHIQARISH — `create` DAN ALOHIDA (biznes qarori,
      // 2026-11-12): "filial egasi ko'rib chiqadi, tasdiqlasa keyin
      // chiqariladi". Test TUZISH huquqi uni CHIQARISH huquqiga
      // aylanmasligi kerak — `payroll.generate` / `payroll.assign`
      // bilan AYNI mulohaza. Tasdiqsiz test `draft` dan chiqa olmaydi
      // (`diagnosticTest.service.js` → `updateTestStatus`).
      { key: "publish", label: "Testni tasdiqlash va chiqarish" },
      { key: "attempts", label: "O'quvchilar natijalari" },
      { key: "analytics", label: "Tahlil" },
      { key: "ai", label: "AI tahlilini ishga tushirish" },
      A.settings,
      A.export,
    ],
  },
  {
    key: SECTIONS.MARKET,
    label: "Do'kon",
    group: "Do'kon",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "orders", label: "Buyurtmalarni ko'rish" },
      { key: "fulfill", label: "Buyurtma holatini o'zgartirish" },
    ],
  },
  {
    key: SECTIONS.TASKS,
    label: "Lavozimlar markazi",
    group: "Lavozimlar markazi",
    actions: [
      A.view,
      A.create,
      // RAHBAR DOIRASI — `view`/`create` dan ALOHIDA va ulardan TOR:
      // o'z BO'LIMI (lavozim → bo'lim) xodimlariga topshiriq berish va
      // o'sha kesimni boshqarish. `taskScope.service.js` har amalda
      // qayta tekshiradi.
      //
      // ⚠️ Qo'shimcha daraja, kuchsizlantirish EMAS: `tasks.view` egalari
      // avvalgidek butun filialni ko'radi — aks holda bugun hammasini
      // ko'rib turgan admin ertaga faqat o'z bo'limini ko'rib qolardi.
      { key: "team", label: "O'z bo'limiga topshiriq berish" },
      // Tahrirlash — sarlavha/tavsif/ijrochi/fayllar va yakunlangan
      // topshiriqni qayta ochish
      A.update,
      A.delete,
      { key: "review", label: "Tasdiqlash / rad etish" },
      { key: "stop", label: "To'xtatish" },
      { key: "extend", label: "Muddatni uzaytirish" },
      // XODIMLAR O'ZIGA BELGILAGAN TOPSHIRIQLAR — ALOHIDA kalit va u
      // `view` ichidagi amal EMAS.
      //
      // ⚠️ Sabab: topshiriq registrini ko'rish huquqi xodimlarning o'zlariga
      // yozgan SHAXSIY rejasini ochib bermasligi kerak — bu boshqa qaror
      // (`tasks.reports` va `scheduleSync` bilan AYNI mulohaza).
      //
      // ⚠️ Kalitning O'ZI butun filialni beradi; `tasks.team` bilan birga
      // berilsa kesim o'z bo'limiga torayadi (`resolveSelfViewScope`).
      //
      // ⚠️ Xodimning O'Z shaxsiy topshiriqlari uchun kalit KERAK EMAS —
      // id tokendan olinadi (`/payroll/my`, `/devices/me/*` doktrinasi).
      { key: "self", label: "Xodimlar o'ziga belgilagan topshiriqlari" },
      // Hisobotlar — butun jamoaning intizomi (kim orqada qolyapti),
      // ro'yxatni ko'rish huquqidan kengroq kesim
      { key: "reports", label: "Hisobotlar" },
      A.settings,
    ],
  },
  {
    key: SECTIONS.PENALTIES,
    label: "Jarimalar",
    group: "Jarimalar",
    actions: [
      A.view,
      A.create,
      { key: "review", label: "Ko'rib chiqish" },
      A.delete,
      { key: "reduce", label: "Jarimani kamaytirish" },
      { key: "categories", label: "Kategoriyalarni boshqarish" },
      { key: "packages", label: "Kamaytirish paketlari" },
      A.settings,
    ],
  },
  {
    key: SECTIONS.PREMIUM,
    label: "MBSI Premium",
    group: "Premium",
    actions: [
      A.view,
      { key: "grant", label: "Premium berish" },
      { key: "revoke", label: "Premiumni bekor qilish" },
      { key: "emojis", label: "Emojilarni boshqarish" },
      A.export,
      A.settings,
    ],
  },
  {
    key: SECTIONS.COINS,
    label: "Tangalar",
    group: "Tangalar",
    actions: [
      A.view,
      { key: "distribute", label: "Tanga taqsimlash" },
      // TANGA CHEKLOVI — qarzdor o'quvchiga tanga berishni to'xtatish va
      // qaytarib ochish (`coinBlock.service.js`).
      //
      // ⚠️ `distribute` DAN ALOHIDA va bu ataylab: tanga taqsimlash —
      // rag'batlantirish ishi, cheklov esa MOLIYAVIY qaror (ro'yxat
      // "kim qarzdor" degan ma'lumotni ham ochib beradi). Bitta kalitga
      // qo'shilsa, tanga beradigan har kim bolani tangadan mahrum qila
      // olardi (`payroll.assign` / `payroll.deduct` bilan AYNI sabab).
      //
      // ⚠️ Cheklash ham, OCHISH ham shu kalit bilan: ikkalasi ham ayni
      // qarorni qabul qilish va orqaga qaytarish (`devices.unlock` va
      // `lessonCredits.manage` bilan AYNI mulohaza).
      { key: "block", label: "Tanga cheklovi" },
      A.settings,
    ],
  },
  {
    key: SECTIONS.TARIFFS,
    label: "Tariflar va narxlar",
    group: "Moliya",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "versions", label: "Narx versiyalari" },
      { key: "assign", label: "O'quvchiga biriktirish" },
      { key: "adjust", label: "Amaldagi yozuvni to'g'rilash" },
      A.export,
    ],
  },
  {
    // Chegirmalar tariflardan alohida: narx katalogini boshqaradigan xodim
    // "kimga qancha chegirma" degan qarorni ham qabul qila olmasligi kerak.
    key: SECTIONS.DISCOUNTS,
    label: "Chegirmalar",
    group: "Moliya",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "assign", label: "O'quvchiga biriktirish" },
    ],
  },
  {
    // Qo'shimcha xizmatlar (yotoqxona, ovqat, ...) — chegirmalar uslubida
    // alohida bo'lim: xizmat katalogini boshqaradigan xodim tarif/chegirma
    // qarorlarini ham qabul qila olmasligi kerak.
    key: SECTIONS.SERVICES,
    label: "Qo'shimcha xizmatlar",
    group: "Moliya",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "assign", label: "O'quvchiga biriktirish" },
    ],
  },
  {
    // Tariflardan ALOHIDA bo'lim: narxlarni ko'rish huquqi butun qarzdorlik
    // registrini ochib bermasligi, kassir esa tarif katalogini boshqarish
    // huquqini olmasligi kerak.
    //
    // Amallar ATAYLAB mayda: kassir `pay` oladi, lekin `void`/`refund`/
    // `transfer`/`accounts` OLMAYDI — bularning har biri pulni ota-onasiz
    // harakatlantiradi.
    key: SECTIONS.FINANCE,
    label: "Hisob-fakturalar va to'lovlar",
    group: "Moliya",
    actions: [
      A.view,
      { key: "generate", label: "Hisob-faktura shakllantirish" },
      { key: "pay", label: "To'lov qabul qilish" },
      { key: "void", label: "To'lovni bekor qilish" },
      { key: "refund", label: "Depozitni qaytarish" },
      { key: "status", label: "O'quvchi moliyaviy holati" },
      { key: "cancel", label: "Hisob-fakturani bekor qilish" },
      { key: "adjust", label: "Amaldagi yozuvni to'g'rilash" },
      { key: "accounts", label: "To'lov turlarini boshqarish" },
      { key: "transfer", label: "To'lov turlari orasida o'tkazma" },
      A.export,
      A.settings,
    ],
  },
  {
    // Qarzdorlar registri — moliyaning eng nozik KESIMI: bitta ekranda butun
    // maktabning qarzi va har bir o'quvchining necha oydan beri to'lamagani
    // ko'rinadi. Shuning uchun u `finance.view` dan ALOHIDA: undiruv bilan
    // shug'ullanadigan odamga ro'yxatni ochish uchun hisob-faktura registrini
    // va to'lov cheklarini ham berish shart emas.
    //
    // Bitta amal — bu ATAYLAB. To'lov qabul qilish `finance.pay` da qoladi:
    // ro'yxatni ko'rish va pulni harakatlantirish boshqa-boshqa mas'uliyat.
    key: SECTIONS.DEBTORS,
    label: "Qarzdorlar",
    group: "Moliya",
    actions: [
      A.view,
      // Eslatma maktabdan TASHQARIGA chiqadi — ota-onaning telefoniga.
      // Ro'yxatni ko'rish ichki ish, xabar yuborish esa maktab nomidan
      // gapirish: shuning uchun alohida amal.
      { key: "remind", label: "Eslatma yuborish" },
    ],
  },
  {
    // Hisobotlar — moliyaning eng KENG kesimi: bitta ekranda butun maktabning
    // tushumi, qarzi, sinf va tarif bo'yicha taqsimoti ko'rinadi. Registrni
    // ko'rish huquqi (`finance.view`) bilan birga berilmaydi: kassirga kunlik
    // ish uchun registr kerak, butun maktabning moliyaviy manzarasi emas.
    key: SECTIONS.REPORTS,
    label: "Moliya hisobotlari",
    group: "Moliya",
    actions: [
      A.view,
      // REJA (byudjet) — ko'rishdan ALOHIDA. Rejani o'zgartirish
      // "bajarilish 78%" ni "bajarilish 100%" ga aylantiradigan yagona
      // tugma, ya'ni hisobotni chiroyli qilib qo'yish yo'li.
      { key: "plan", label: "Reja (byudjet) belgilash" },
    ],
  },
  {
    // Tashqi kirim — o'quvchi to'lovi BO'LMAGAN pul (ijara, sotuv, homiylik).
    // Amallar ATAYLAB mayda: kirim qo'sha oladigan xodim uni BEKOR QILA
    // olmasligi kerak — bekor qilish kassa qoldig'ini kamaytiradi va
    // to'lovni bekor qilish bilan bir xil og'irlikdagi amal.
    key: SECTIONS.INCOME,
    label: "Tashqi kirimlar",
    group: "Moliya",
    actions: [
      A.view,
      A.create,
      { key: "void", label: "Bekor qilish" },
      { key: "categories", label: "Kategoriyalarni boshqarish" },
    ],
  },
  {
    // DARS O'RINBOSARLIGI — "kim kimning o'rniga dars o'tadi".
    //
    // ⚠️ ATAMA: "almashtirish" EMAS. Bu so'z tizimda FILIAL almashtirishni
    // bildiradi (yuqoridagi `branches` izohiga qarang), shuning uchun bu
    // yerdagi yorliqlarda "o'rinbosar" ishlatiladi.
    //
    // Amallar ATAYLAB mayda: o'rinbosarlik BIR VAQTDA uch narsani
    // harakatlantiradi — jurnal huquqini, jarima mas'uliyatini va OYLIKNI.
    // Shuning uchun uni yaratish "jadvalni tahrirlash" bilan bir xil
    // og'irlikdagi amal emas, alohida qaror.
    //
    // ⚠️ `cancel` IKKI AMALNI qamraydi va ikkalasi ham "qarorni orqaga
    // qaytarish": BEKOR QILISH (yozuv amalda bo'lgan — sababi bilan
    // yopiladi, tarixda qoladi) va O'CHIRISH (yozuv hali boshlanmagan —
    // hech qachon kuchga kirmagan, tarixda qolishi shart emas).
    // Alohida kalit qo'shilmadi: o'chirish xavfliroq amal EMAS, u faqat
    // hech narsa bo'lmagan holatda ochiq.
    //
    // ⚠️ TAHRIRLASH esa `create` bilan: bu "kim kimning o'rniga chiqadi"
    // degan AYNI qarorni qayta qabul qilish.
    key: SECTIONS.SUBSTITUTIONS,
    label: "Dars o'rinbosarligi",
    group: "Ta'lim",
    actions: [
      A.view,
      { key: "create", label: "O'rinbosar biriktirish" },
      { key: "cancel", label: "Bekor qilish / o'chirish" },
    ],
  },
  {
    // TYUTOR GURUHLARI — tyutorga sinf biriktirish va shu biriktirish uchun
    // qo'shimcha oylik (o'quvchiga / guruhga summa).
    //
    // ⚠️ `assign` PULNI belgilaydi: summa oylik dvigatelida ustama bo'lib
    // majburiyatga muhrlanadi. Shuning uchun guruhni ko'rish (`view`) va
    // biriktirish ALOHIDA amal — o'quv bo'limi guruh manzarasini ko'radi,
    // lekin qo'shimcha oylikni o'zi yoza olmasligi kerak.
    //
    // Tyutorning O'Z guruhlari (`/tutor-groups/my`) kalitsiz — id tokendan.
    key: SECTIONS.TUTORS,
    label: "Tyutor guruhlari",
    group: "Ta'lim",
    actions: [
      { key: "view", label: "Ko'rish (guruh, davomat, baho, qo'shimcha oylik)" },
      { key: "assign", label: "Guruh biriktirish va qo'shimcha oylik belgilash" },
    ],
  },
  {
    // SINF RAHBARI — xodimga sinf biriktirish. Biriktirishdan keladigan
    // yagona huquq: shu sinfning KUNLIK davomatini belgilash.
    //
    // ⚠️ `tutors` DAN ALOHIDA BO'LIM va bu ataylab: tyutor biriktirishi
    // PULNI belgilaydi (qo'shimcha oylik ustamasi), sinf rahbarligi esa
    // faqat huquq beradi. Bitta bo'limga qo'shilsa, "davomat uchun sinf
    // biriktirish" huquqi jimgina qo'shimcha oylik yozish huquqiga
    // aylanardi (`gradeGrants` va `scheduleSync` bilan AYNI sabab).
    //
    // ⚠️ Xodimning O'Z sinflari (`/class-leaders/my`) va davomat belgilash
    // yo'li KALITSIZ — huquq biriktirishdan keladi, ruxsat kalitidan emas.
    key: SECTIONS.CLASS_LEADERS,
    label: "Sinf rahbarlari",
    group: "Ta'lim",
    actions: [
      { key: "view", label: "Ko'rish (kim qaysi sinfga rahbar)" },
      { key: "assign", label: "Sinf biriktirish va olib tashlash" },
    ],
  },
  {
    // XODIMLAR OYLIGI — chiqim tomonining o'quvchi registriga o'xshashi.
    // Amallar ATAYLAB mayda: qoida biriktirish (kimga qancha oylik) va
    // to'lash (pulni kassadan chiqarish) — ikki xil mas'uliyat. Buxgalter
    // to'laydi, lekin oylik miqdorini o'zi belgilay olmasligi kerak.
    key: SECTIONS.PAYROLL,
    label: "Xodimlar oyligi",
    group: "Moliya",
    actions: [
      A.view,
      { key: "assign", label: "Oylik belgilash" },
      // DARS SOATI HISOBOTI — `view` DAN ALOHIDA. `payroll.view` qarzdorlik
      // registri: "kimga qancha qarzdormiz". Bu esa BUTUN SHTATNING dars
      // yuklamasi va jonli maosh prognozi — boshqa savol, boshqa qaror.
      { key: "hours", label: "Dars soatlari hisoboti" },
      { key: "generate", label: "Oylik shakllantirish" },
      { key: "pay", label: "To'lash" },
      { key: "void", label: "To'lovni bekor qilish" },
      { key: "cancel", label: "Majburiyatni bekor qilish" },
      // USHLAB QOLISH — `assign` DAN ALOHIDA: oylik belgilash va oylikni
      // kamaytirish boshqa-boshqa qaror. U to'lanmagan muhrlangan oylikni
      // ham qayta yozadi (`payrollDeduction.service.js`).
      { key: "deduct", label: "Oylikdan ushlab qolish" },
      // OYLIKNI TO'XTATISH — `deduct` DAN ALOHIDA: oylikning butunini yoki
      // qismini hisobdan chiqaradi, "barcha xodimlar" uchun ham
      // (`payrollSuspension.service.js`).
      { key: "suspend", label: "Oylikni to'xtatish" },
    ],
  },
  {
    // OYLIK ZAYAVKALARI — o'qituvchi/xodim o'zi uchun TOIFA o'zgartirish yoki
    // USTAMA haq so'raydi (hujjat biriktirib). Ko'rib chiqish oylik miqdoriga
    // TA'SIR QILADI (toifani biriktiradi yoki ustama yaratadi), shuning uchun
    // `review` amali PAYROLL_ASSIGN darajasidagi mas'uliyat — lekin alohida
    // bo'lim: zayavkalarni ko'radigan xodim butun oylik registrini boshqarish
    // huquqini olmasligi kerak.
    key: SECTIONS.PAYROLL_REQUESTS,
    label: "Oylik zayavkalari",
    group: "Moliya",
    actions: [
      A.view,
      { key: "review", label: "Ko'rib chiqish (tasdiqlash / rad etish)" },
    ],
  },
  {
    // XARAJATLAR — kommunal, ta'mirlash, jihoz. Oylik BU YERDA EMAS.
    key: SECTIONS.EXPENSES,
    label: "Xarajatlar",
    group: "Moliya",
    actions: [
      A.view,
      A.create,
      { key: "void", label: "Bekor qilish" },
      { key: "categories", label: "Kategoriyalarni boshqarish" },
      // Limit oshirish so'rovini ko'rib chiqish (tasdiqlash -> limit oshadi)
      { key: "limitReview", label: "Limit so'rovini ko'rib chiqish" },
    ],
  },
  {
    // MODDIY-TEXNIK BAZA — xatlov: qaysi xonada nima va nechta bor.
    //
    // Moliyadan ALOHIDA guruh: xo'jalik mudiri partani sanaydi, lekin
    // maktabning qarzdorlik registrini ko'rmasligi kerak. Teskarisi ham
    // to'g'ri — kassirga jihoz katalogi kerak emas.
    //
    // Amallar ATAYLAB mayda: xatlovga jihoz KIRITISH (`stock`) va uni
    // HISOBDAN CHIQARISH (`writeoff`) — ikki xil og'irlikdagi amal.
    // Birinchisi ma'lumot to'ldirish, ikkinchisi esa maktab mulkini
    // hujjatdan o'chirish.
    key: SECTIONS.INVENTORY,
    label: "Moddiy-texnik baza",
    group: "Inventar",
    actions: [
      A.view,
      // ⚠️ DASHBOARD — `view` DAN ALOHIDA va bu ta'lim tomonidagi
      // `education.view` ning `grades.view` dan ajratilgani bilan aynan
      // bir xil mulohaza. `inventory.view` — xatlov ekrani: "shu xonada
      // nechta parta bor" degan kundalik ish. Dashboard esa BUTUN
      // BO'LIMNING kesimi va uning ichida PUL bor: bazaning qiymati,
      // zarar summasi, qarzdorlik qoldig'i, undiruv darajasi. Xo'jalik
      // mudiri partani sanaydi, lekin maktabning moddiy zarar
      // registrini rahbar ko'radi — ikkalasi bitta kalitda bo'lsa,
      // xatlovga kirish huquqi butun moliyaviy manzarani ochib berardi.
      { key: "dashboard", label: "Dashboard (umumiy tahlil)" },
      { key: "catalog", label: "Jihoz katalogini boshqarish" },
      { key: "locations", label: "Xonalarni boshqarish" },
      { key: "stock", label: "Xatlovga jihoz kiritish" },
      { key: "transfer", label: "Xonalar orasida ko'chirish" },
      { key: "repair", label: "Ta'mirlanganini belgilash" },
      { key: "writeoff", label: "Hisobdan chiqarish" },
      { key: "adjust", label: "Qo'lda to'g'rilash" },
      // ⚠️ O'CHIRISH — `writeoff` EMAS va u bilan almashtirilmaydi.
      // Hisobdan chiqarish HODISANI qayd etadi: jihoz bor edi, endi yo'q —
      // daftarga qator yoziladi va tarix saqlanadi ("qachon, kim, nechta").
      // O'chirish esa yozuvning O'ZI bo'lmasligi kerakligini bildiradi
      // (KIRITISH XATOSI: noto'g'ri xonaga kiritilgan qator, ikki marta
      // kiritilgan jihoz) — u daftar qatorlarini ham olib tashlaydi.
      // Shuning uchun alohida kalit: hisobdan chiqara oladigan xo'jalik
      // mudiri tarixni o'chira olmasligi kerak.
      A.delete,
      A.export,
      A.settings,
    ],
  },
  {
    // KUNLIK MONITORING — hisobotni SINF RAHBARI yoki OSHXONA MUDIRI
    // yuboradi, xo'jalik mudiri emas. Shuning uchun `inventory` dan
    // alohida: hisobot berish huquqi butun katalogni va hisobdan chiqarish
    // tugmasini ochib bermasligi kerak (o'qish davri `enrollment` ning
    // tariflardan ajratilgani bilan bir xil mulohaza).
    key: SECTIONS.MONITORING,
    label: "Kunlik monitoring",
    group: "Inventar",
    actions: [
      A.view,
      { key: "submit", label: "Hisobot yuborish" },
      A.delete,
      { key: "reports", label: "Hisobotlar" },
    ],
  },
  {
    // MODDIY ZARAR VA UNDIRUV — pulga tegadigan qism.
    //
    // Amallar ATAYLAB mayda va bu `finance` bilan bir xil mulohaza:
    // zararni QAYD ETADIGAN odam (mas'ul shaxs) uni aybdorga YOZA
    // olmasligi, aybdorga yozadigan odam esa undiruvni BEKOR QILA
    // olmasligi kerak — bularning har biri pulni ota-onasiz
    // harakatlantiradi.
    key: SECTIONS.DAMAGES,
    label: "Moddiy zarar",
    group: "Inventar",
    actions: [
      A.view,
      { key: "create", label: "Zarar qayd etish" },
      { key: "charge", label: "Aybdorga yozish" },
      { key: "waive", label: "Maktab hisobidan deb belgilash" },
      { key: "cancel", label: "Zarar / qarzni bekor qilish" },
      { key: "pay", label: "Undiruvni qabul qilish" },
      { key: "void", label: "Undiruvni bekor qilish" },
      { key: "reports", label: "Hisobotlar" },
      A.export,
    ],
  },
  {
    key: SECTIONS.HOLIDAYS,
    label: "Dam olish kunlari",
    group: "Boshqaruv",
    actions: [A.view, A.create, A.update, A.delete],
  },
  {
    key: SECTIONS.MONITORS,
    label: "Monitorlar",
    group: "Boshqaruv",
    actions: [A.view, A.update],
  },
  {
    key: SECTIONS.CHANGELOG,
    label: "O'zgarishlar tarixi",
    group: "Boshqaruv",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "send", label: "Qo'lda yuborish" },
      A.settings,
    ],
  },
  {
    key: SECTIONS.MESSAGES,
    label: "Xabarlar",
    group: "Ijtimoiy",
    actions: [
      A.view,
      { key: "create", label: "Xabar yuborish" },
      { key: "cancel", label: "Yuborishni bekor qilish" },
    ],
  },
  {
    key: SECTIONS.SOCIAL,
    label: "Ijtimoiy tarmoqlar",
    group: "Ijtimoiy",
    actions: [A.view, A.create, A.update, A.delete],
  },
  {
    // ISTORIYALAR — xodimlarning kunlik 3 ta rasm/video lentasi.
    //
    // ⚠️ "KO'RISH" VA "QO'YISH" UCHUN RUXSAT KALITI YO'Q va bu ataylab:
    // istoriya — xodimlar ichki muhiti, huquq XODIM BO'LISHDAN keladi
    // (`/tutor-groups/my` va `/class-leaders/my` bilan AYNI qoida).
    // Kalit qo'yilsa, yangi o'qituvchi uni kimdir qo'lda bergunicha
    // lentani umuman ko'rmasdi.
    //
    // ⚠️ `moderate` — BOSHQA ODAMNING istoriyasini/izohini o'chirish va
    // shikoyatlarni ko'rish. O'z istoriyasini muallif har doim o'chiradi,
    // ya'ni bu kalit faqat begona kontentga tegadi.
    key: SECTIONS.STORIES,
    label: "Istoriyalar",
    group: "Ijtimoiy",
    actions: [
      { key: "moderate", label: "Shikoyatlar va begona istoriyani o'chirish" },
    ],
  },
  {
    // CHAT — xodimlar yozishmasi va sinf guruhlari.
    //
    // Amallar ATAYLAB mayda va uchalasi BOSHQA-BOSHQA qaror:
    //   `groupCreate`       — xodimlar guruhini yaratish (spamni cheklash)
    //   `moderate`          — shikoyat qilingan (hatto o'chirilgan) xabarni
    //                         ko'rish va o'chirish. ⚠️ Bu SHAXSIY
    //                         yozishmalarni ham ochib beradi, shuning uchun
    //                         `security.sessions` / `devices.reports` bilan
    //                         AYNI mulohaza: guruh yaratish huquqi bilan
    //                         birga berilmaydi.
    //   `classGroupsManage` — sinf guruhlarini qo'lda qayta sinxronlash va
    //                         e'lon/sekin rejim sozlamalari.
    //
    // ⚠️ YOZISH VA O'QISH UCHUN KALIT YO'Q: a'zolik — huquqning o'zi
    // (`chatAccess.service.js`). Kalit qo'yilsa, sinf guruhidagi o'quvchi
    // uni hech qachon olmasdi.
    key: SECTIONS.CHAT,
    label: "Chat",
    group: "Ijtimoiy",
    actions: [
      { key: "groupCreate", label: "Xodimlar guruhini yaratish" },
      { key: "moderate", label: "Shikoyat qilingan xabarni ko'rish / o'chirish" },
      { key: "classGroupsManage", label: "Sinf guruhlarini boshqarish" },
    ],
  },
  {
    key: SECTIONS.LEADS,
    label: "Sotuvlar",
    group: "Sotuvlar",
    actions: [
      A.view,
      A.create,
      A.update,
      A.delete,
      { key: "status", label: "Holatni o'zgartirish" },
      { key: "activities", label: "Faoliyatlar" },
      { key: "analytics", label: "Analitika" },
      { key: "taxonomy", label: "Manba / yo'nalish / kategoriya" },
    ],
  },
  {
    // FAOLLIK — "tizimdan KIM foydalanyapti?".
    //
    // ⚠️ `statistics.view` DAN ALOHIDA: statistika NATIJANI o'lchaydi
    // (baho, davomat, tushum), faollik esa JALB QILINGANLIKNI — ota-ona
    // botni ochdimi, o'qituvchi panelga kirdimi. Ikkinchisi kadrlar
    // qarori: "bu o'qituvchi bir oydan beri tizimga kirmagan".
    //
    // ⚠️ `roster` ALOHIDA AMAL. Umumiy foizni ko'rish huquqi FOYDALANMA-
    // YOTGANLARNING ISM-ROʻYXATINI ochmasligi kerak: birinchisi hisobot,
    // ikkinchisi esa aniq odamlar haqidagi ma'lumot va u bilan
    // ota-onaga qo'ng'iroq qilinadi.
    key: SECTIONS.ACTIVITY,
    label: "Faollik",
    group: "Nazorat",
    actions: [
      A.view,
      { key: "roster", label: "Foydalanmayotganlar ro'yxati" },
      { key: "sessions", label: "Foydalanuvchi tafsiloti" },
      A.export,
    ],
  },
  {
    // MUAMMOLAR — "foydalanuvchi NIMADAN shikoyat qilyapti?".
    //
    // Xodim yoki ota-ona botdan muammo yuboradi (kategoriya + matn),
    // ma'muriyat panelda ko'rib chiqadi va javob yozadi.
    //
    // ⚠️ `view` — RO'YXAT, `review` — HOLAT VA JAVOB. Ajratilgani
    // `penalties.review` bilan ayni mulohaza: javob botga ketadi va
    // maktab nomidan yoziladi, ya'ni uni kim yozishini owner alohida hal
    // qiladi. Ro'yxatni ko'rish esa shunchaki "nima bo'lyapti" degan savol.
    //
    // ⚠️ `categories` ALOHIDA: botdagi klaviatura aynan shu ro'yxatdan
    // chiziladi, ya'ni kategoriyani o'chirish FOYDALANUVCHI KO'RADIGAN
    // narsani o'zgartiradi — bitta muammoga javob yozish huquqi bilan
    // bir xil og'irlikda emas.
    //
    // ⚠️ `reports` — `tasks.reports` bilan ayni mulohaza: kesim butun
    // jamoaning shikoyat manzarasini ochadi ("eng ko'p qaysi kategoriya",
    // "qancha javobsiz qoldi") va u ro'yxatni ko'rishdan kengroq.
    key: SECTIONS.ISSUES,
    label: "Muammolar",
    group: "Nazorat",
    actions: [
      A.view,
      { key: "review", label: "Holatni o'zgartirish / javob yozish" },
      // TOPSHIRIQ BIRIKTIRISH — `review` DAN ALOHIDA va bu ataylab.
      // Javob yozish bitta murojaatni yopadi, topshiriq berish esa
      // BOSHQA ODAMNING ISHINI belgilaydi va muddati o'tsa unga jarima
      // yoziladi (`tasks.create` bilan ayni og'irlikdagi qaror).
      { key: "assign", label: "Topshiriq biriktirish" },
      A.delete,
      { key: "categories", label: "Kategoriyalarni boshqarish" },
      { key: "reports", label: "Hisobotlar" },
      // BOT SOZLAMALARI — botning guruhlari va "rasmiy guruh" belgisi.
      //
      // ⚠️ `categories` DAN ALOHIDA: kategoriya — botdagi TUGMA matni,
      // bu esa botning TASHQI ko'rinishi (maktab nomidan tanilgan guruh).
      // Ayni paytda belgi faqat belgi, lekin unga xabar yuborish
      // qo'shilsa, bu kalit allaqachon kimda borligi muhim bo'ladi —
      // keyinroq ajratish esa ruxsatni jimgina KENGAYTIRARDI.
      { key: "botSettings", label: "Bot sozlamalari" },
      // GURUH SIGNALLARI — AI rasmiy guruhlarda topgan shikoyat/taklif.
      //
      // ⚠️ `view` DAN ALOHIDA va `botSettings` DAN HAM ALOHIDA. Sabab:
      // bu yerda guruhdagi ODAMLARNING GAPLARI iqtibos bilan turadi —
      // muammolar ro'yxatidan ham, guruhlar reyestridan ham nozikroq
      // ma'lumot. Kim shikoyat qilganini ko'rish alohida qaror bo'lishi
      // kerak; bitta kalitga qo'shilsa, ruxsat jimgina kengayardi.
      { key: "signals", label: "Guruh signallari" },
    ],
  },
  {
    // XAVFSIZLIK — "hisobga KIM kirdi?".
    //
    // ⚠️ AMALLAR ATAYLAB MAYDA (moliyadagi bilan bir xil mantiq):
    // `view` — manzara, `sessions` — ochiq seanslar ro'yxati (IP va
    // qurilma bilan), `revoke` — birovni tizimdan CHIQARIB YUBORISH,
    // `alerts` — ogohlantirishlarni yopish. `revoke` alohida turadi,
    // chunki u boshqa odamning ishini uzadi.
    //
    // ⚠️ Bu bo'lim shaxsiy ma'lumot (IP, qurilma, kirish vaqti) bilan
    // ishlaydi — uni "hamma ko'rsin" degan bo'limga qo'shib bo'lmaydi.
    key: SECTIONS.SECURITY,
    label: "Xavfsizlik",
    group: "Nazorat",
    actions: [
      A.view,
      { key: "sessions", label: "Seanslar ro'yxati" },
      { key: "revoke", label: "Seansni tugatish" },
      { key: "alerts", label: "Ogohlantirishlarni boshqarish" },
      A.export,
    ],
  },
  {
    // QURILMA NAZORATI — "o'quvchi telefonida nima ochiladi va qancha vaqt".
    //
    // ⚠️ Bu bo'lim BOLANING SHAXSIY QURILMASINI cheklaydi, shuning uchun
    // amallari eng mayda bo'linganlaridan: har biri boshqa og'irlikdagi
    // qaror va ularni bitta kalitga yig'ish "ro'yxatni ko'rsin" degan
    // ruxsatni "butun maktabni qulflasin" ga aylantirardi.
    //
    //   `policies` — qoida YOZISH. Hali hech kimga tegmaydi: siyosat
    //                biriktirilgunicha bir o'quvchining ham telefoniga
    //                ta'sir qilmaydi.
    //   `assign`   — o'sha qoidani YOQISH (maktab / sinf / o'quvchi).
    //                ⚠️ `policies` DAN ALOHIDA — `payroll.assign` va
    //                `payroll.deduct` ajratilgani bilan AYNI mulohaza:
    //                qoida yozish va uni butun maktabga yoqish boshqa-boshqa
    //                qaror. "Barcha o'quvchilar" uchun server alohida
    //                tasdiq ham talab qiladi (`confirmAll`).
    //   `enroll`   — qurilma biriktirish / olib tashlash.
    //   `unlock`   — vaqtinchalik ochish. Cheklovni YUMSHATADI, shuning
    //                uchun qoida yozishdan alohida: "bugun kechqurun ochib
    //                ber" degan qaror boshqa odamda bo'lishi mumkin.
    //   `reports`  — foydalanish hisoboti. ⚠️ `view` DAN ALOHIDA va bu
    //                `security.sessions` bilan bir xil mulohaza:
    //                qurilmalar ro'yxati texnik ish, bolaning qaysi
    //                ilovada qancha o'tirgani esa SHAXSIY MA'LUMOT.
    key: SECTIONS.DEVICES,
    label: "Qurilma nazorati",
    group: "Nazorat",
    actions: [
      A.view,
      { key: "policies", label: "Siyosat yaratish / tahrirlash" },
      { key: "assign", label: "Siyosatni biriktirish (yoqish)" },
      { key: "enroll", label: "Qurilma biriktirish / olib tashlash" },
      { key: "unlock", label: "Vaqtinchalik ochish" },
      { key: "apps", label: "Ilovalar katalogi" },
      { key: "reports", label: "Foydalanish hisoboti" },
      A.settings,
    ],
  },
  {
    // FACE ID — kiosk orqali yuz bilan davomatdan o'tish
    // (`.claude/rules/face-id.md`).
    //
    // ⚠️ `attendance` ICHIDAGI AMAL EMAS, ALOHIDA BO'LIM. Davomat
    // ruxsati "kim keldi" ni ko'rish va belgilash huquqini beradi; bu
    // bo'lim esa BIOMETRIKA bilan ishlaydi — yuz namunasini olish,
    // o'chirish va kirish eshigidagi kameraning yozuvini ko'rish.
    // Ikkalasini bitta bo'limga yig'ish "davomat belgilasin" degan
    // ruxsatni "maktabning butun biometrik bazasini boshqarsin" ga
    // aylantirardi.
    //
    // Amallar ATAYLAB mayda:
    //   `kiosks`    — qurilma yaratish, tahrirlash, PIN almashtirish.
    //                 Hali hech kimning yuzini ko'rmaydi.
    //   `pair`      — biriktirish kodi berish va tokenni bekor qilish.
    //                 ⚠️ `kiosks` DAN ALOHIDA: kod — YANGI KOMPYUTERNI
    //                 maktab davomatiga ulash huquqi, `devices.policies`
    //                 va `devices.assign` ajratilgani bilan ayni mulohaza.
    //   `enroll`    — yuz namunasini OLISH.
    //   `unenroll`  — namunani/profilni O'CHIRISH. ⚠️ `enroll` dan
    //                 alohida: biometrikani olib tashlash odamni davomat
    //                 tizimidan chiqarish degani va u ertasiga kiosk
    //                 oldida "tanilmadi" bo'lib qoladi.
    //   `events`    — urinishlar jurnali. ⚠️ `view` DAN ALOHIDA va bu
    //                 `security.sessions` / `devices.reports` bilan ayni
    //                 mulohaza: jurnal kirish eshigidagi kamera
    //                 KADRLARINI ko'rsatadi, ya'ni shaxsiy ma'lumot.
    key: SECTIONS.FACE_ID,
    label: "Face ID (kiosk davomati)",
    group: "Nazorat",
    actions: [
      A.view,
      { key: "kiosks", label: "Kiosklarni boshqarish" },
      { key: "pair", label: "Qurilmani biriktirish / bekor qilish" },
      { key: "enroll", label: "Yuzni ro'yxatga olish" },
      { key: "unenroll", label: "Yuz namunasini o'chirish" },
      { key: "events", label: "Urinishlar jurnali (kadrlar bilan)" },
      A.settings,
    ],
  },
];

const SECTION_KEYS = PERMISSION_SECTIONS.map((s) => s.key);

// Barcha ruxsat kalitlari: ["users.view", "users.create", ...]
const PERMISSION_KEYS = PERMISSION_SECTIONS.flatMap((s) =>
  s.actions.map((a) => `${s.key}.${a.key}`),
);

// Bo'lim kaliti → o'sha bo'limning barcha kalitlari (tez qidiruv uchun).
const KEYS_BY_SECTION = PERMISSION_SECTIONS.reduce((acc, s) => {
  acc[s.key] = s.actions.map((a) => `${s.key}.${a.key}`);
  return acc;
}, {});

// Katalogdan avtomatik generatsiya: PERMISSIONS.USERS_ARCHIVE === "users.archive".
// Qo'lda yozilmaydi — katalog bilan hech qachon farq qilmaydi.
const PERMISSIONS = PERMISSION_SECTIONS.reduce((acc, s) => {
  for (const a of s.actions) {
    acc[`${s.key}_${a.key}`.toUpperCase()] = `${s.key}.${a.key}`;
  }
  return acc;
}, {});

/**
 * KO'P ROLLILIK — "bu odam shu rolda ishlaydimi?" degan YAGONA javob.
 *
 * ⚠️ `user.role === "teacher"` DEB YOZMANG. Bir odam bir vaqtning o'zida
 * o'qituvchi ham, ma'muriyat ham bo'lishi mumkin (`User.extraRoles`).
 * To'g'ridan-to'g'ri taqqoslash uning ikkinchi rolini KO'RMAYDI va
 * xodim o'zi ega bo'lgan huquqdan mahrum bo'lardi.
 *
 * ⚠️ FAQAT QO'SHADI. `role` — ASOSIY rol va uning ma'nosi o'zgarmagan:
 * profil, ro'yxatdagi yorliq, hisobotlardagi kesim hammasi o'shanga
 * qarab qoladi. `extraRoles` esa faqat "yana nima qila oladi" degan
 * savolga javob beradi.
 *
 * @param {{ role?: string, extraRoles?: string[] }} user
 * @param {...string} roles - qidirilayotgan rollar (bittasi yetarli)
 * @returns {boolean}
 */
function hasRole(user, ...roles) {
  if (!user || roles.length === 0) return false;
  const wanted = roles.flat();
  if (wanted.includes(user.role)) return true;
  const extra = Array.isArray(user.extraRoles) ? user.extraRoles : [];
  return extra.some((r) => wanted.includes(r));
}

/**
 * Odamning BARCHA rollari — asosiy birinchi, keyin qo'shimchalari.
 * Javoblarda va frontend yorliqlarida shu ro'yxat ishlatiladi.
 *
 * @param {{ role?: string, extraRoles?: string[] }} user
 * @returns {string[]}
 */
function allRoles(user) {
  if (!user) return [];
  const extra = Array.isArray(user.extraRoles) ? user.extraRoles : [];
  return [...new Set([user.role, ...extra].filter(Boolean))];
}

/**
 * Foydalanuvchida berilgan ruxsat bormi?
 * Yagona manba — middleware ham, service ham shu funksiyani ishlatadi.
 *
 * Eski (amal darajasiga migratsiya qilinmagan) yozuvlar uchun bare bo'lim
 * kaliti ham qabul qilinadi: `["users"]` → `users.*` ning hammasi.
 *
 * @param {string[]} userPermissions - foydalanuvchining ruxsat kalitlari
 * @param {string} key - talab qilinadigan kalit ("users.create")
 * @returns {boolean}
 */
function hasPermission(userPermissions = [], key) {
  if (!key) return true;
  if (userPermissions.includes(key)) return true;
  return userPermissions.includes(key.split(".")[0]);
}

/**
 * Bo'limda hech bo'lmasa bitta amali bormi?
 * @param {string[]} userPermissions
 * @param {string} section - bo'lim kaliti ("users")
 * @returns {boolean}
 */
function hasSection(userPermissions = [], section) {
  if (!section) return true;
  if (userPermissions.includes(section)) return true;
  const prefix = `${section}.`;
  return userPermissions.some((p) => p.startsWith(prefix));
}

/**
 * Eski bare bo'lim kalitlarini o'sha bo'limning barcha amallariga yoyadi.
 * Nuqtali kalitlar o'zgarishsiz qoladi, noma'lumlari ham saqlanadi
 * (validatsiya alohida bosqichda).
 *
 * @param {string[]} keys
 * @returns {string[]}
 */
function expandLegacyKeys(keys = []) {
  const out = [];
  for (const key of keys) {
    if (KEYS_BY_SECTION[key]) out.push(...KEYS_BY_SECTION[key]);
    else out.push(key);
  }
  return [...new Set(out)];
}

/**
 * Dedupe + har bir bo'lim uchun `.view` ni avtomatik qo'shadi (bo'limda biror
 * amal bo'lsa, uni ko'ra olishi ham kerak). Natija katalog tartibida qaytadi.
 *
 * @param {string[]} keys
 * @returns {string[]}
 */
function normalizePermissions(keys = []) {
  const set = new Set(keys);

  for (const section of SECTION_KEYS) {
    const prefix = `${section}.`;
    const hasAny = [...set].some((k) => k.startsWith(prefix));
    if (hasAny) set.add(`${section}.view`);
  }

  // Katalog tartibi — javob va DB yozuvi barqaror bo'lishi uchun
  return PERMISSION_KEYS.filter((k) => set.has(k));
}

module.exports = {
  SECTIONS,
  SECTION_KEYS,
  PERMISSIONS,
  PERMISSION_SECTIONS,
  PERMISSION_KEYS,
  KEYS_BY_SECTION,
  hasPermission,
  hasSection,
  hasRole,
  allRoles,
  expandLegacyKeys,
  normalizePermissions,
};
