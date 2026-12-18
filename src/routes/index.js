// Express
const express = require("express");
const router = express.Router();

// Routes imports
const authRoutes = require("./auth.routes");
const branchRoutes = require("./branch.routes");
const branchTransferRoutes = require("./branchTransfer.routes");
const userRoutes = require("./user.routes");
const subjectRoutes = require("./subject.routes");
const classRoutes = require("./class.routes");
const studentSystemRoutes = require("./studentSystem.routes");
const scheduleRoutes = require("./schedule.routes");
const plannerRoutes = require("./planner.routes");
const scheduleSyncRoutes = require("./scheduleSync.routes");
const gradeRoutes = require("./grade.routes");
const holidayRoutes = require("./holiday.routes");
const messageRoutes = require("./message.routes");
const statisticsRoutes = require("./statistics.routes");
const topicRoutes = require("./topic.routes");
const studentTopicPlanRoutes = require("./studentTopicPlan.routes");
const certificateRoutes = require("./certificate.routes");
const coinRoutes = require("./coin.routes");
const marketRoutes = require("./market.routes");
const penaltyRoutes = require("./penalty.routes");
const taskRoutes = require("./task.routes");
const taskScheduleRoutes = require("./taskSchedule.routes");
// XODIM O'ZIGA O'ZI BELGILAGAN TOPSHIRIQLAR — Lavozimlar markazining AYNI
// dvigateli, jarimasiz va tasdiqlashsiz oqim (`selfTask.service.js`)
const selfTaskRoutes = require("./selfTask.routes");
const roleRoutes = require("./role.routes");
const permissionRoutes = require("./permission.routes");
const socialNetworkRoutes = require("./socialNetwork.routes");
const monitorRoutes = require("./monitor.routes");
const attendanceRoutes = require("./attendance.routes");
const studentAttendanceRoutes = require("./studentAttendance.routes");
const dormAttendanceRoutes = require("./dormAttendance.routes");
const absenceReasonRoutes = require("./absenceReason.routes");
const issueRoutes = require("./issue.routes");
const telegramGroupRoutes = require("./telegramGroup.routes");
const groupSignalRoutes = require("./groupSignal.routes");
const attendanceReportRoutes = require("./attendanceReport.routes");
const leadRoutes = require("./lead.routes");
const premiumRoutes = require("./premium.routes");
const testSeasonRoutes = require("./testSeason.routes");
const teacherAssignmentRoutes = require("./teacherAssignment.routes");
const questionRoutes = require("./question.routes");
const testRoutes = require("./test.routes");
const testBindingRoutes = require("./testBinding.routes");
const testSessionRoutes = require("./testSession.routes");
const testResultRoutes = require("./testResult.routes");
const testSettingsRoutes = require("./testSettings.routes");
// DIAGNOSTIKA — mavjud test tizimidan ALOHIDA modul (`.claude` qoidalari
// va `utils/permissions.js` dagi izohga qarang).
const diagnosticRoutes = require("./diagnostic.routes");
const diagnosticQuestionRoutes = require("./diagnosticQuestion.routes");
const diagnosticTestRoutes = require("./diagnosticTest.routes");
const diagnosticAttemptRoutes = require("./diagnosticAttempt.routes");
const diagnosticBookRoutes = require("./diagnosticBook.routes");
const scheduleSettingsRoutes = require("./scheduleSettings.routes");
const tariffRoutes = require("./tariff.routes");
const studentTariffRoutes = require("./studentTariff.routes");
const studentMonthOverrideRoutes = require("./studentMonthOverride.routes");
const financeSettingsRoutes = require("./financeSettings.routes");
const financeReportRoutes = require("./financeReport.routes");
const academicDashboardRoutes = require("./academicDashboard.routes");
const gradeAnalysisRoutes = require("./gradeAnalysis.routes");
const incomeCategoryRoutes = require("./incomeCategory.routes");
const externalIncomeRoutes = require("./externalIncome.routes");
const payrollRoutes = require("./payroll.routes");
const lessonHoursRoutes = require("./lessonHours.routes");
const payrollRequestRoutes = require("./payrollRequest.routes");
const tutorGroupRoutes = require("./tutorGroup.routes");
const birthdayRoutes = require("./birthday.routes");
const classLeaderRoutes = require("./classLeader.routes");
const expenseCategoryRoutes = require("./expenseCategory.routes");
const expenseRoutes = require("./expense.routes");
const studentFinanceStatusRoutes = require("./studentFinanceStatus.routes");
const invoiceRoutes = require("./invoice.routes");
const studentEnrollmentRoutes = require("./studentEnrollment.routes");
const paymentRoutes = require("./payment.routes");
const paymentAccountRoutes = require("./paymentAccount.routes");
const studentAccountRoutes = require("./studentAccount.routes");
const discountRoutes = require("./discount.routes");
const serviceRoutes = require("./service.routes");
const expenseLimitRequestRoutes = require("./expenseLimitRequest.routes");
const vacationMonthRoutes = require("./vacationMonth.routes");
const inventoryRoutes = require("./inventory.routes");
const inventoryCheckRoutes = require("./inventoryCheck.routes");
const damageRoutes = require("./damage.routes");
const changelogRoutes = require("./changelog.routes");
const changelogSettingsRoutes = require("./changelogSettings.routes");
const activityRoutes = require("./activity.routes");
const securityRoutes = require("./security.routes");
const aiAssistantRoutes = require("./aiAssistant.routes");
const aiUsageRoutes = require("./aiUsage.routes");
const pushRoutes = require("./push.routes");
const deviceRoutes = require("./device.routes");
const parentalRoutes = require("./parental.routes");
const globalSearchRoutes = require("./globalSearch.routes");
// FACE ID — kiosk orqali yuz bilan davomatdan o'tish. IKKI ROUTER:
// `faceIdRoutes` panel uchun (odam tokeni), `kioskRoutes` qurilma uchun
// (`X-Kiosk-Token`). Ajratilgani — `.claude/rules/face-id.md` §8.
const faceIdRoutes = require("./faceId.routes");
const kioskRoutes = require("./kiosk.routes");
// ISTORIYALAR VA CHAT — xodimlarning ichki muhiti + sinf guruhlari.
// ⚠️ Ma'lumot PLATFORMADA (`platform.story`, `platform.conversation`):
// xodim bir nechta filialda ishlaydi va istoriya butun tarmoqqa ko'rinadi.
const socialRoutes = require("./social.routes");
const chatRoutes = require("./chat.routes");
const profileRoutes = require("./profile.routes");
const noteRoutes = require("./note.routes");
const feedRoutes = require("./feed.routes");
const tuitionRoutes = require("./tuition.routes");
const parentalVaultRoutes = require("./parentalVault.routes");

// Routes
router.use("/auth", authRoutes);
router.use("/branches", branchRoutes);
router.use("/branch-transfers", branchTransferRoutes);
// Sidebar qidiruvi — butun platforma bo'yicha (platformadagi katalogdan)
router.use("/search", globalSearchRoutes);
router.use("/users", userRoutes);
router.use("/subjects", subjectRoutes);
router.use("/classes", classRoutes);
// ERP va Kundalik.com — o'quvchi tashqi tizimlarda bormi (belgi + Excel)
router.use("/student-systems", studentSystemRoutes);
router.use("/schedules", scheduleRoutes);
router.use("/planner", plannerRoutes);
router.use("/schedule-sync", scheduleSyncRoutes);
router.use("/grades", gradeRoutes);
router.use("/holidays", holidayRoutes);
router.use("/messages", messageRoutes);
router.use("/statistics", statisticsRoutes);
router.use("/topics", topicRoutes);
router.use("/student-topic-plans", studentTopicPlanRoutes);
router.use("/certificates", certificateRoutes);
router.use("/coins", coinRoutes);
router.use("/market", marketRoutes);
router.use("/penalties", penaltyRoutes);
router.use("/tasks", taskRoutes);
// Doimiy (takrorlanuvchi) topshiriq QOIDALARI — topshiriqlarning o'zi emas
router.use("/task-schedules", taskScheduleRoutes);
router.use("/self-tasks", selfTaskRoutes);
router.use("/roles", roleRoutes);
router.use("/permissions", permissionRoutes);
router.use("/social-networks", socialNetworkRoutes);
router.use("/monitor", monitorRoutes);
router.use("/attendance", attendanceRoutes);
router.use("/student-attendance", studentAttendanceRoutes);
// Yotoqxona davomati — kechqurun yotoqxonada kim qoldi (tarbiyachi belgilaydi)
router.use("/dorm-attendance", dormAttendanceRoutes);
router.use("/absence-reasons", absenceReasonRoutes);
router.use("/issues", issueRoutes);
// Bot guruhlari — "Muammolar → Bot sozlamalari" tabi. ALOHIDA prefiks:
// reyestr PLATFORMADA yashaydi (`telegramGroup.service.js`), muammolar esa
// filialda — bitta router ichida ikki xil Prisma client aralashardi.
router.use("/telegram-groups", telegramGroupRoutes);
// Guruh signallari — "Muammolar → Guruh signallari" tabi. Signallar ham
// PLATFORMADA (guruh filialga tegishli emas), biriktirilgan muammo esa
// filialda — service ikkalasiga ham yozadi.
router.use("/group-signals", groupSignalRoutes);
router.use("/attendance-reports", attendanceReportRoutes);
router.use("/leads", leadRoutes);
router.use("/premium", premiumRoutes);
router.use("/test-seasons", testSeasonRoutes);
router.use("/teacher-assignments", teacherAssignmentRoutes);
router.use("/questions", questionRoutes);
router.use("/tests", testRoutes);
router.use("/bindings", testBindingRoutes);
router.use("/test-sessions", testSessionRoutes);
router.use("/test-results", testResultRoutes);
router.use("/test-settings", testSettingsRoutes);
// DIAGNOSTIKA
router.use("/diagnostics", diagnosticRoutes);
router.use("/diagnostic-questions", diagnosticQuestionRoutes);
router.use("/diagnostic-tests", diagnosticTestRoutes);
router.use("/diagnostic-attempts", diagnosticAttemptRoutes);
// KITOB VA TEST MANBALARI — AI savol yozganda birinchi manba (`education.md` §16)
router.use("/diagnostic-books", diagnosticBookRoutes);
router.use("/schedule-settings", scheduleSettingsRoutes);
router.use("/tariffs", tariffRoutes);
router.use("/student-tariffs", studentTariffRoutes);
router.use("/student-month-overrides", studentMonthOverrideRoutes);
router.use("/finance-settings", financeSettingsRoutes);
router.use("/finance-reports", financeReportRoutes);
// TA'LIM DASHBOARDI — moliya dashboardining akademik ko'zgusi.
router.use("/education", academicDashboardRoutes);
// BAHOLAR TAHLILI — admin dashboardi va mobil (o'quvchi / ota-ona) hisobotlari
router.use("/grade-analysis", gradeAnalysisRoutes);
router.use("/income-categories", incomeCategoryRoutes);
router.use("/external-incomes", externalIncomeRoutes);
router.use("/payroll", payrollRoutes);
// Dars soatlari va o'rinbosarlik — oylikning soatbay tomoni
router.use("/lesson-hours", lessonHoursRoutes);
// O'qituvchi/xodim oylik so'rovlari (zayavka) — paneldan tasdiqlash
router.use("/payroll-requests", payrollRequestRoutes);
// Tyutor guruhlari — sinf biriktirish va o'quvchilar soniga qarab qo'shimcha oylik
router.use("/tutor-groups", tutorGroupRoutes);
// TUG'ILGAN KUN — odamning o'z tabrigi (bosh sahifa banneri), id tokendan
router.use("/birthdays", birthdayRoutes);
// Sinf rahbarlari — xodimga sinf biriktirish (PULSIZ): biriktirishdan
// keladigan yagona huquq — shu sinfning kunlik davomatini belgilash
router.use("/class-leaders", classLeaderRoutes);
router.use("/expense-categories", expenseCategoryRoutes);
router.use("/expenses", expenseRoutes);
router.use("/student-finance-statuses", studentFinanceStatusRoutes);
router.use("/invoices", invoiceRoutes);
router.use("/student-enrollments", studentEnrollmentRoutes);
router.use("/payments", paymentRoutes);
router.use("/payment-accounts", paymentAccountRoutes);
router.use("/student-accounts", studentAccountRoutes);
router.use("/discounts", discountRoutes);
router.use("/services", serviceRoutes);
router.use("/expense-limit-requests", expenseLimitRequestRoutes);
router.use("/vacation-months", vacationMonthRoutes);
router.use("/inventory", inventoryRoutes);
router.use("/inventory-checks", inventoryCheckRoutes);
router.use("/damages", damageRoutes);
router.use("/changelogs", changelogRoutes);
router.use("/changelog-settings", changelogSettingsRoutes);
// FAOLLIK — "tizimdan kim foydalanyapti", XAVFSIZLIK — "hisobga kim kirdi".
// Ikkalasi alohida bo'lim: birinchisi kadrlar savoli, ikkinchisi shaxsiy
// ma'lumot bilan ishlaydi (IP, qurilma, kirish vaqti).
router.use("/activity", activityRoutes);
router.use("/security", securityRoutes);
// AI YORDAMCHI — faqat asosiy tizim egasi: jonli ma'lumot tahlili va
// o'zgarishlarni TAKLIF qilish (bajarish faqat ega tasdiqlagandan keyin).
router.use("/ai-assistant", aiAssistantRoutes);
// AI XARAJATI — barcha AI so'rovlari jurnali va taxminiy narxi (faqat ega).
router.use("/ai-usage", aiUsageRoutes);
// MOBIL PUSH — FCM qurilma tokenlari (topshiriq bildirishnomalari)
router.use("/push", pushRoutes);
// QURILMA NAZORATI — o'quvchi telefonidagi ilovalar va ekran vaqti.
// ⚠️ Yashirin kuzatuv EMAS: o'quvchi o'ziga qo'llangan qoidani
// `GET /devices/me/status` orqali to'liq ko'radi (`.claude/rules/devices.md`).
router.use("/devices", deviceRoutes);
// OTA-ONA NAZORATI — ota-ona ilovasi (PIN, blok, statistika) va bolaning
// telefoni (`/parental/device/*`). Maktabning "Qurilma nazorati" dan ALOHIDA:
// u yerda qoidani maktab, bu yerda ota-ona yozadi.
router.use("/parental", parentalRoutes);
// FACE ID — kiosk davomati.
//
// ⚠️ IKKI ALOHIDA YO'L va bu ataylab:
//   `/face-id/*` — PANEL (odam tokeni + `faceId.*` ruxsatlari). Yuz
//                  namunasini olish/o'chirish FAQAT shu yerdan o'tadi.
//   `/kiosk/*`   — QURILMA (`X-Kiosk-Token`), `req.user` qo'yilmaydi.
//                  Biometrika yozadigan amal yo'q: kiosk tokeni
//                  qurilmaning kimligi, odamning emas.
// Bitta prefiksga yig'ilsa, bitta unutilgan middleware kiosk tokeni
// bilan butun bo'limni ochib qo'yardi.
router.use("/face-id", faceIdRoutes);
router.use("/kiosk", kioskRoutes);
// ISTORIYALAR VA MEDIA — faqat xodimlar (`social.routes.js` darvozasi).
router.use("/social", socialRoutes);
// CHAT — xodimlar yozishmasi va SINF GURUHLARI (o'quvchi faqat o'z sinfini
// ko'radi). Ikki alohida prefiks: istoriya butunlay xodimlar bo'limi,
// chatda esa o'quvchi ham bor — bitta routerga yig'ilsa, bitta unutilgan
// middleware o'quvchiga istoriyalarni ham ochib qo'yardi.
router.use("/chat", chatRoutes);
// PROFIL RASMI (avatar) — rasm uy filialida, havolasi platformada.
router.use("/profile", profileRoutes);
// SHAXSIY ESLATMALAR — faqat egasiga (platforma, `note.service.js`).
router.use("/notes", noteRoutes);
// TA'LIM VIDEOLARI LENTASI — huquq `FeedEditor` dan (rol/ruxsat EMAS).
router.use("/feed", feedRoutes);
// TO'LOV KUZATUVI — tyutor, filial rahbari, ta'sischi (moliya EMAS).
router.use("/tuition", tuitionRoutes);
// OTA-ONA PIN'LARINI KO'RISH — faqat skript belgilagan odam + maxsus kod.
router.use("/parental-vault", parentalVaultRoutes);

// Health check
router.get("/health", (req, res) => {
  res.json({
    success: true,
    message: "Server is running",
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
