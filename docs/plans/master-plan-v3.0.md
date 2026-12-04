# الخطة الشاملة المدمجة — RigLine Pro v3.0.0

> **الحالة:** خطة معتمدة قيد التنفيذ الكامل على 3 مراحل متتابعة حتى إصدار `v3.0.0`.  
> **المشروع:** RigLine Pro

---

## الرؤية المعمارية والترابط بين المراحل
تُبنى المراحل الثلاث على **محركات هندسية نقية ومشتركة داخل `src/engine/`** (تعمل بدون إنترنت على Windows وAndroid وWeb وMCP/CLI، ولا تتطلب أي تغيير في بنية Firestore أو قواعد الأمان):

1. **المرحلة 1 — محرك التدقيق والالتزام (`src/engine/logbookAudit.ts`):** يغذي سجل العمليات (`LogbookPage`) والتقارير الرسمية (`ReportsPage` / `reportTemplate`) ودرجة التزام كل حفارة.
2. **المرحلة 2 — التنبؤ ومراقبة الأسطول (`src/engine/reelAnalytics.ts`):** يجمع درجة الالتزام ومعدل الاستهلاك وتواريخ السحب/القص/النفاد في لوحة التحكم (`DashboardPage`) وشاشة مراقبة الأسطول (`FleetOverviewPage`).
3. **المرحلة 3 — الاستيراد الذكي للتقارير (`SmartImportPage` + `reportFileReader` + `aiExtractor` + `ddrReconciler` + `secretStore`):** يستخلص التقارير (محلي 100% / سحابي مجاني / سحابي مدفوع) ويطابقها بـ `NWD` أو `API RP 9B` مع شاشة مراجعة وتعديل قبل الحفظ والتراجع الفوري.

---

## المرحلة الأولى: الخط الزمني للسحب والقص + تدقيق التزام الطاقم وسلامة الطن-ميل
1. **المحرك النقي (`src/engine/logbookAudit.ts`):**
   - `buildUnifiedLogbookTimeline`: دمج العمليات (`OperationEntry`) مع أحداث السحب والقص (`SlipCutEvent`) زمنياً بنفس قاعدة `recomputeReelStatsFromLogs`.
   - `evaluateSlipCutCompliance`: تقييم كل سحب أو قص وفق البرنامج (`on_time` 85%–105%، `early` <85%، `late` >105% مع `+TM` المتجاوز) + فحص الطول الفعلي مقابل المخطط + فحص تجاوز `slipsBeforeCut`.
   - `auditOperationEntry`: إعادة الحساب بنفس المعيار (`NWD` أو `API RP 9B`) وكشف الفروقات والإدخال اليدوي (`Custom`)، مقارنة `API RP 9B` مقابل `NWD`، رصد تجاوز `100%` من حد السحب/القص، كشف فجوات/تراجع الأعماق والتكرار والانقطاع `> 3` أيام، والمدخلات الهندسية الشاذة.
   - `auditReelLogbook`: حساب درجة الالتزام `%` وتجميع المخالفات مع الوردية واسم المسجّل.
2. **واجهة سجل العمليات (`src/pages/LogbookPage.tsx`):**
   - بطاقة ملخص الالتزام والمراجعة أعلى الجدول + أزرار إظهار/إخفاء صفوف السحب والقص وإظهار المخالفات فقط.
   - خط زمني موحّد + عمود "منذ السحب / القص" + شارة حالة التدقيق + لوحة تفاصيل قابلة للتوسيع عند النقر (المخالفات الدقيقة، مقارنة API vs NWD، اسم المسجّل والوردية، وزر تعديل).
3. **التقارير الرسمية (`src/pages/ReportsPage.tsx` و `src/services/reportTemplate.ts`):**
   - خيار `includeComplianceAudit` + دمج صفوف السحب والقص في جدول العمليات بـ PDF و Excel + قسم/ورقة `Compliance Audit`.
4. **اختبارات المرحلة 1:** `src/engine/__tests__/logbookAudit.test.ts` + `typecheck` + `test` + `build`.

---

## المرحلة الثانية: لوحة التنبؤ الذكي ومراقبة الأسطول (`Fleet & Forecasting`)
1. **محرك التحليلات والتنبؤ المشترك (`src/engine/reelAnalytics.ts`):**
   - تعميم `analyzeReelPerformance` ليعمل في التطبيق والوكيل MCP معاً، وحساب معدل الاستهلاك (`7d`, `30d`, `overall`) والتواريخ المتوقعة للسحب والقص ونفاد البكرة + ربط درجة الالتزام من `auditReelLogbook`.
2. **بطاقة التنبؤ في لوحة التحكم (`src/pages/DashboardPage.tsx`):**
   - عرض معدل الاستهلاك اليومي، التاريخ المتوقع للسحب القادم، التاريخ المتوقع للقص القادم، وتاريخ النفاد المتوقع للبكرة.
3. **شاشة مراقبة الأسطول (`src/pages/FleetOverviewPage.tsx` + `src/components/AppShell.tsx`):**
   - مؤشرات عليا للأسطول + جدول/بطاقات مقارنة لجميع الحفارات في مساحة العمل مع إمكانية النقر للانتقال المباشر لأي حفارة.
4. **اختبارات المرحلة 2:** `src/engine/__tests__/reelAnalytics.test.ts` + `typecheck` + `test` + `build`.

---

## المرحلة الثالثة: الاستيراد الذكي للتقارير (`Smart Report Import`) — محلي / مجاني / مدفوع
1. **قراءة الملفات المتعددة (`src/services/reportFileReader.ts`):** دعم `PDF` (النصي والممسوح عبر Canvas)، `Excel/CSV`، `Word (.docx)`، الصور (`JPG/PNG/WEBP`)، ولصق النص المباشر، مع معالجة الدفعات (`Batch Chunking`).
2. **محركات الاستخلاص بـ 3 مستويات (`src/services/aiExtractor.ts`):**
   - محلي 100% مجاني: محلّل قواعد وجداول (`local_rules`) + `Ollama` / `LM Studio`.
   - سحابي مجاني (BYOK): `Google Gemini API` (مع Vision) + `Groq` / `OpenRouter`.
   - سحابي مدفوع (BYOK): `OpenAI` / `Claude` / `Custom OpenAI-Compatible`.
3. **أمان المفاتيح (`src/services/secretStore.ts` + `electron/main.cjs` + `electron/preload.cjs`):** حفظ محلي مشفّر عبر `safeStorage` ووسيط `rigline:ai-proxy-request` على Windows، و`@capacitor/preferences` على Android (بدون رفع المفاتيح للسحابة أبداً).
4. **محرك المطابقة وإعادة الحساب الموحّد (`src/engine/ddrReconciler.ts`):** نقي (بدون `node:crypto`) يدعم `NWD` و `API RP 9B` ومقارنة المحسوب مقابل المذكور بالتقرير ومنع التكرار.
5. **واجهة الاستيراد الذكي وشاشة المراجعة التفاعلية (`src/pages/SmartImportPage.tsx` + `src/components/StagingReviewModal.tsx`):** صفحة مستقلة + جدول مراجعة قابل للتعديل والحذف والتبديل بين القيمة المحسوبة والمنقولة + معاينة أثر البكرة + التراجع الفوري (`1-Click Rollback`).
6. **اختبارات المرحلة 3:** `localReportParser.test.ts` و `ddrReconciler.test.ts` + `typecheck` + `test` + `build` + `build:agent`.

---

## الإصدار الختامي الموحّد (`v3.0.0`)
تحديث رقم الإصدار إلى `3.0.0` (`versionCode: 30000`)، ورفع الكود والوسم `v3.0.0` إلى GitHub لنشر التحديث التلقائي.
