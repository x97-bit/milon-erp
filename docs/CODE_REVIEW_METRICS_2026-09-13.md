# مؤشرات مراجعة كود Milon — 2026-09-13

## المصدر والمعمارية

| المؤشر | القيمة |
|---|---:|
| ملفات TypeScript/TSX ضمن `client/src`, `server`, `drizzle`, `shared` | 426 |
| مجموع أسطر TypeScript/TSX | 104,907 |
| أسطر الواجهة | 62,539 |
| أسطر الخادم | 39,582 |
| أسطر `drizzle/schema.ts` | 2,382 |
| استدعاءات `db.transaction` الصريحة | 100 |
| مواضع `any` أو cast إلى `any` | 1,085 |
| قيم ألوان سداسية فريدة في الواجهة | 127 |
| استخدامات أحجام نص 9–13px في TSX | 723 |

أكبر الوحدات: `ProfitReport.tsx` ‏2,454 سطراً، `schema.ts` ‏2,382، `SupplierPurchases.tsx` ‏2,047، `ExternalMaintenanceTab.tsx` ‏2,012، `Admin.tsx` ‏1,898، `Loyalty.tsx` ‏1,758، `superAdminRouter.ts` ‏1,750، و`hrRouter.ts` ‏1,749.

## قاعدة البيانات المنشورة

| المؤشر | القيمة |
|---|---:|
| الجداول | 97 |
| الجداول التي تحتوي `store_id` | 77 |
| الجداول التي يملك `store_id` فيها فهرساً | 73 |
| قيود Foreign Key الفعلية | 8 |

الجداول متعددة المتاجر التي لا تملك فهرساً على `store_id`: `agent_commissions`, `daily_financial_summary`, `notification_preferences`, `user_permissions`.

## الاختبارات والبناء

| المؤشر | القيمة |
|---|---:|
| ملفات Vitest الناجحة | 105/105 |
| الاختبارات الناجحة | 636/636 |
| مدة Vitest | 13.66 ثانية |
| حجم `dist` | 9.5 MB |
| تدقيق تبعيات الإنتاج | صفر ثغرات معروفة |
| إعداد Coverage/Gate | غير موجود |
| GitHub Actions workflows | غير موجودة؛ الموجود CODEOWNERS وقوالب issue/PR فقط |

أكبر حزم العميل: `exceljs` ‏915.0KB، `Maintenance` ‏644.6KB، `vendor-recharts` ‏425.0KB، `vendor-export` ‏407.4KB، `vendor-react` ‏386.4KB، وCSS الرئيسي ‏328.6KB.

## التشغيل

أربع مهام Heartbeat مفعّلة: نسخة قاعدة يومية، تحقق أسبوعي من الاستعادة، فحص ضمان يومي، وفحص SLA للصيانة يومي. أحدث نسخة إنتاجية مسجلة صدّرت 95 جدولاً و2,317 صفاً بحجم 1.18MB إلى S3 مشفّر. أظهرت سجلات الإنتاج طلبات بطيئة متكررة بين 1.5 و2.5 ثانية في عدادات التنبيهات وقوائم الصيانة والموردين.

## تصنيف المنصة

المشروع تطبيق ويب React 19 + Vite + React DOM + Wouter. لا توجد حزمة `react-native` أو `expo`، ولا مجلدات `ios`/`android`، ولا Metro أو CocoaPods أو Gradle أو Expo Router؛ لذلك مسار ترقية React Native غير قابل للتطبيق على هذا المستودع.
