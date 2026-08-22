# خطة عمل تحسين أداء النظام
## Milon ERP - Performance Improvement Action Plan

تاريخ الإعداد: 2026-07-06

---

## الملخص التنفيذي

هذه الخطة تتضمن 4 مراحل متتابعة لتحسين أداء النظام، مرتبة حسب الأولوية والتأثير. كل مرحلة مستقلة ويمكن تنفيذها بشكل منفصل مع ضمان استقرار النظام بين المراحل.

---

## المرحلة الأولى: إصلاحات حرجة (يوم واحد)

هذه المرحلة تعالج المشاكل التي تؤثر مباشرة على الأداء والأمان ودقة البيانات.

### 1.1 إضافة Database Indexes

الجداول الرئيسية تفتقر لأي فهارس مخصصة، مما يعني أن كل استعلام يقوم بـ full table scan. مع نمو البيانات إلى آلاف السجلات، سيصبح النظام بطيئاً بشكل ملحوظ.

| الجدول | العمود/الأعمدة | نوع الـ Index | السبب |
|--------|---------------|---------------|-------|
| sales | storeId, saleDate | Composite | أكثر استعلام تكراراً في التقارير |
| sales | storeId, invoiceNumber | Composite | البحث بالفاتورة |
| saleItems | saleId | Single | JOIN مع sales |
| saleItems | storeId, productType | Composite | فلترة حسب النوع |
| inventory | storeId, status | Composite | عرض المتاح |
| inventory | storeId, productType | Composite | فلترة المخزون |
| externalMaintenance | storeId, status | Composite | فلترة حسب الحالة |
| externalMaintenance | storeId, completedDate | Composite | التقارير الشهرية |
| externalMaintenance | storeId, customerPhone | Composite | العرض المجمّع |
| expenses | storeId, expenseDate | Composite | التقارير المالية |
| expenses | storeId, category | Composite | التجميع حسب الفئة |
| supplierPurchases | storeId, supplierId | Composite | كشف حساب المورد |
| supplierPurchases | storeId, purchaseDate | Composite | التقارير |
| debts | storeId, status | Composite | الديون النشطة |
| loyaltyCustomers | storeId, phone | Composite | البحث بالهاتف |
| warranties | storeId, status | Composite | الضمانات النشطة |
| maintenance | storeId, status | Composite | الصيانة الداخلية |

**التأثير المتوقع:** تحسين سرعة الاستعلامات بنسبة 80-95% على الجداول الكبيرة (أكثر من 1000 سجل).

**طريقة التنفيذ:** إضافة الفهارس في `drizzle/schema.ts` ثم تشغيل `pnpm db:push`.

---

### 1.2 إصلاح ثغرة storeId في تحديث رصيد المورد

جميع عمليات UPDATE على رصيد المورد تستخدم `WHERE id = ?` فقط بدون التحقق من `store_id`. هذا يعني نظرياً أن مستخدماً يعرف ID مورد تابع لمتجر آخر يمكنه التأثير على رصيده.

**المواقع المتأثرة (10 مواقع):**

| الملف | السطر | العملية |
|-------|-------|---------|
| routers.ts | 1697 | إضافة رصيد عند الشراء (USD) |
| routers.ts | 1699 | إضافة رصيد عند الشراء (IQD) |
| routers.ts | 1812 | خصم رصيد عند حذف شراء (USD) |
| routers.ts | 1814 | خصم رصيد عند حذف شراء (IQD) |
| routers.ts | 1890 | خصم رصيد عند الدفع (USD) |
| routers.ts | 1892 | خصم رصيد عند الدفع (IQD) |
| routers.ts | 1904 | إعادة رصيد عند حذف دفعة (USD) |
| routers.ts | 1906 | إعادة رصيد عند حذف دفعة (IQD) |
| routers.ts | 3119 | إعادة رصيد عند الاستعادة من المهملات (USD) |
| routers.ts | 3121 | إعادة رصيد عند الاستعادة من المهملات (IQD) |

**الإصلاح:** إضافة `AND store_id = ${ctx.user.storeId}` لكل عملية UPDATE.

---

### 1.3 خصم المرتجعات من حسابات الإيرادات

حالياً `accountingRouter` يحسب الإيرادات من المبيعات بدون خصم المرتجعات المكتملة. هذا يعني أن الأرقام في "نظرة عامة" و"التقرير اليومي" مبالغ فيها.

**الإصلاح:**
- إضافة استعلام المرتجعات المكتملة في `overview` procedure
- خصم `refundAmountDinar` من إجمالي إيرادات المبيعات
- إضافة حقل `returns` في الاستجابة لعرضه في الواجهة

---

## المرحلة الثانية: تحسين الأداء (2-3 أيام)

### 2.1 إضافة Pagination للقوائم الكبيرة

القوائم التالية تجلب كل البيانات دفعة واحدة بدون حد:

| القائمة | الحل |
|---------|------|
| sales.list | cursor-based pagination (50 سجل/صفحة) |
| inventory.list | offset pagination (100 سجل/صفحة) |
| externalMaintenance.list | cursor-based pagination (50 سجل/صفحة) |
| supplierPurchases.list | offset pagination (50 سجل/صفحة) |

**التأثير:** تقليل حجم البيانات المنقولة بنسبة 90%+ وتسريع أول تحميل.

### 2.2 تحسين استعلامات التقارير

التقارير الحالية تنفذ استعلامات متعددة منفصلة يمكن دمجها:

**المشكلة:** `accountingRouter.overview` ينفذ 6+ استعلامات منفصلة لحساب الإيرادات والتكاليف.

**الحل:** دمج الاستعلامات في CTE (Common Table Expression) واحد أو استخدام UNION ALL لتقليل round-trips لقاعدة البيانات.

### 2.3 إضافة Server-side Caching للتقارير

التقارير المالية لا تتغير كل ثانية، لذا يمكن تخزينها مؤقتاً:

| التقرير | مدة التخزين | شرط الإبطال |
|---------|-------------|-------------|
| overview (الشهر الحالي) | 5 دقائق | عند إضافة/تعديل بيع أو مصروف |
| profitStats | 5 دقائق | عند تغيير حالة صيانة |
| dailyReport | 10 دقائق | عند أي عملية في نفس اليوم |

**التنفيذ:** استخدام Redis المتاح أصلاً في النظام (`REDIS_URL` موجود).

---

## المرحلة الثالثة: إعادة هيكلة الكود (أسبوع واحد)

### 3.1 تقسيم routers.ts (3,965 سطر)

تقسيم الملف إلى modules حسب الوظيفة:

```
server/
├── modules/
│   ├── sales/router.ts        (موجود جزئياً)
│   ├── inventory/router.ts    (جديد)
│   ├── suppliers/router.ts    (جديد)
│   ├── maintenance/router.ts  (جديد)
│   ├── users/router.ts        (جديد)
│   └── trash/router.ts        (جديد)
├── routers.ts                 (يبقى كـ aggregator فقط)
```

**الفائدة:** كل ملف أقل من 500 سطر، سهولة الصيانة، سرعة IDE.

### 3.2 تقسيم Maintenance.tsx (3,983 سطر)

```
client/src/pages/
├── Maintenance.tsx                    (shell + tabs فقط)
├── maintenance/
│   ├── InternalMaintenanceTab.tsx     (~800 سطر)
│   ├── ExternalMaintenanceTab.tsx     (~1200 سطر)
│   ├── ExternalGroupedView.tsx        (~600 سطر)
│   ├── MaintenanceStats.tsx           (~400 سطر)
│   └── MaintenanceDialogs.tsx         (~500 سطر)
```

### 3.3 توحيد مصادر بيانات الإكسسوارات

حالياً يوجد نظامان للإكسسوارات:
- **القديم (deprecated):** `accessoriesInventory` + `accessoriesSales` + `accessoriesCategories`
- **الجديد:** `inventory` + `saleItems` مع `productType = 'accessory'`

**الخطة:** ترحيل البيانات من الجداول القديمة للجديدة ثم حذف الجداول القديمة. هذا يزيل التكرار ويضمن تناسق الأرقام في كل مكان.

---

## المرحلة الرابعة: تحسينات متقدمة (أسبوعان)

### 4.1 Rate Limiting شامل

إضافة middleware عام يطبق rate limiting على كل الـ procedures:

| النوع | الحد | النافذة |
|-------|------|---------|
| قراءة (query) | 100 طلب | دقيقة |
| كتابة (mutation) | 30 طلب | دقيقة |
| تصدير (export) | 5 طلبات | دقيقة |
| عمليات جماعية (bulk) | 10 طلبات | دقيقة |

### 4.2 Optimistic Updates للعمليات المتكررة

العمليات التالية يجب أن تحدّث الواجهة فوراً قبل انتظار الرد:

| العملية | الحالة الحالية | التحسين |
|---------|---------------|---------|
| تغيير حالة صيانة | ينتظر الرد | تحديث فوري + rollback عند الخطأ |
| حذف سجل | ينتظر الرد | إخفاء فوري + rollback عند الخطأ |
| إضافة مصروف | ينتظر الرد | إضافة فورية + rollback عند الخطأ |

### 4.3 Virtual Scrolling للجداول الكبيرة

الجداول التي تعرض أكثر من 100 سجل يجب أن تستخدم virtual scrolling (مثل `@tanstack/react-virtual`) لتقليل عدد DOM nodes.

### 4.4 Query Prefetching

عند تحميل صفحة التقارير، يمكن prefetch البيانات التي سيحتاجها المستخدم:

```typescript
// عند hover على تبويب "الصيانة"، نبدأ بجلب البيانات
onMouseEnter={() => utils.externalMaintenance.monthlyProfitReport.prefetch({ month: currentMonth })}
```

---

## جدول التنفيذ المقترح

| الأسبوع | المرحلة | المهام |
|---------|---------|--------|
| 1 (يوم 1-2) | المرحلة 1 | Indexes + ثغرة المورد + المرتجعات |
| 1 (يوم 3-5) | المرحلة 2 | Pagination + تحسين استعلامات + Caching |
| 2 | المرحلة 3 | تقسيم الملفات + توحيد الإكسسوارات |
| 3-4 | المرحلة 4 | Rate limiting + Optimistic + Virtual scroll |

---

## مقاييس النجاح

| المقياس | الحالي (تقديري) | الهدف |
|---------|----------------|-------|
| زمن تحميل صفحة التقارير | 2-4 ثوانٍ | أقل من 800ms |
| زمن تحميل قائمة المبيعات | 1-3 ثوانٍ | أقل من 500ms |
| حجم البيانات المنقولة (قائمة) | كل البيانات | 50 سجل/طلب |
| زمن استجابة API (p95) | 500-2000ms | أقل من 200ms |
| عدد استعلامات/صفحة تقارير | 6-10 | 2-3 |

---

## ملاحظات مهمة

1. **كل مرحلة مستقلة** - يمكن تنفيذ أي مرحلة بدون الحاجة لإكمال المراحل السابقة (باستثناء المرحلة 1 التي يجب أن تكون أولاً).

2. **الاختبار إلزامي** - كل تغيير يجب أن يُختبر على بيئة منفصلة قبل التطبيق على الإنتاج.

3. **النسخ الاحتياطي** - يجب أخذ نسخة احتياطية من قاعدة البيانات قبل إضافة الـ indexes أو ترحيل بيانات الإكسسوارات.

4. **المراقبة** - بعد كل مرحلة، يجب مراقبة أداء النظام لمدة 24 ساعة للتأكد من عدم وجود تأثيرات جانبية.
