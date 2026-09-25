# Milon ERP — a product and engineering walkthrough

[Overview](../README.md) · [العربية](../README.ar.md) · [Architecture](ARCHITECTURE.md) · [Validation evidence](VALIDATION.md)

## The problem behind the screens

A mobile retailer does not only sell quantities. An individual phone has an IMEI, a supplier, a purchase currency and sometimes a repair cost before resale. Accessories and spare parts behave differently: they are quantity-based stock. At checkout, the same invoice may create cash income, an unpaid debt, an installment obligation or a delivery-company balance.

Milon brings those related workflows into an Arabic RTL application. Its portfolio value is the **connection between inventory, customer balances and store operations**, not a claim about user counts, commercial impact, flawless accounting or production scale. None of those outcomes was measured in this review.

## Review the product in one connected journey

Use the following as a **source walkthrough now**, or as a future demonstration plan after an authorized disposable environment exists. These are not claims that a browser demonstration was executed.

For a future demo, create wholly synthetic fixtures: a store named “Demo Store,” a fictional supplier/customer, a phone with a clearly synthetic test identifier and a small accessory stock. Do not reuse tracked invoice/reference data, real IMEIs, contact details, customer exports or a live administrator session. Have the maintainer prepare the environment; this guide deliberately contains no database-seeding instructions.

| Step                                | What to explain                                                                                       | Source trail                                                                                                                                                            | What to verify in a future local demo                                                                                   |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1. Enter a store context            | Platform admin, store admin and employee are different scopes                                         | [Login page](../client/src/pages/Login.tsx), [authentication](../server/auth.ts), [guards](../server/trpc.ts), [permissions](../server/permissionMiddleware.ts)         | The synthetic employee can only perform assigned operations; a second synthetic store's records are rejected by the API |
| 2. Receive stock                    | Link supplier purchase, currency/cost and an individual phone; contrast accessory quantities          | [Purchases page](../client/src/pages/SupplierPurchases.tsx), [supplier API](../server/supplierRouter.ts), [schema](../drizzle/schema.ts)                                | Purchase and inventory references agree; a phone is not treated as an arbitrary bulk quantity                           |
| 3. Explain readiness to sell        | A device in unfinished maintenance is excluded from available stock; costs have separate fields       | [Inventory page](../client/src/pages/Inventory.tsx), [availability queries](../server/inventoryRouter.ts), [maintenance API](../server/maintenanceRouter.ts)            | A repaired device's status/cost is consistent before it becomes available                                               |
| 4. Create an invoice                | Combine items, choose payment and sale type, apply a discount                                         | [New-sale page](../client/src/pages/NewSale.tsx), [input schemas](../server/schemas.ts), [sales.create](../server/salesRouter.ts)                                       | Invoice, item rows and stock transition correspond; errors do not leave a partial core transaction                      |
| 5. Compare how payment is collected | Cash, credit, installment and delivery are different obligations, not four labels for the same action | [Sales API](../server/salesRouter.ts), [debts](../server/debtRouter.ts), [installments](../server/installmentsInlineRouter.ts), [delivery](../server/deliveryRouter.ts) | The linked obligation exists and subsequent collection updates the appropriate balance                                  |
| 6. Close the operational loop       | Review a return, expense, cash movement, journal and report                                           | [Returns API](../server/returnsRouter.ts), [cash register](../server/cashRegisterRouter.ts), [accounting](../server/accountingRouter.ts)                                | A hand-calculated synthetic scenario reconciles across source records and reports, including partial failures           |

The real page paths are defined in [App.tsx](../client/src/App.tsx), including `/inventory`, `/purchases`, `/maintenance`, `/new-sale`, `/debts`, `/installments`, `/cash-register`, `/journal` and `/accounting`. These are local application routes, not public demo links.

## Three implementation decisions worth discussing

### 1. A typed client/server boundary

The frontend's [tRPC client type](../client/src/lib/trpc.ts) derives from `AppRouter`. TanStack Query manages request state; SuperJSON transports richer values; Zod validates inputs on the server. This gives a reviewer a concrete path from a form to an API procedure instead of disconnected frontend and backend examples.

**Tradeoff:** static typing does not prove that a submitted inventory ID belongs to the current store, that a business total is correct, or that runtime data matches every assumption. Those require explicit validation and behavioral tests.

### 2. Domain-specific inventory rather than a generic product counter

[Inventory](../server/inventoryRouter.ts) distinguishes phones from other product types, supports IMEI search and in-stock duplicate checks, and filters unfinished maintenance. [The schema](../drizzle/schema.ts) retains purchase currency, exchange-rate context, and maintenance/parts/labor cost fields.

**Tradeoff:** application-level checks and read-then-write patterns need concurrency testing. IMEI duplicate checks are not a database uniqueness guarantee, and retained legacy accessory tables add reconciliation complexity.

### 3. A transactional core with explicit side effects

[Sale creation](../server/salesRouter.ts) wraps the invoice, item rows, inventory updates and linked debt/installment/delivery changes in a database transaction. Warranty, loyalty, notification and cash/journal work occurs afterward with separate error handling.

**Tradeoff:** this limits the scope of the core transaction, but a successful sale response does not establish that every downstream record was created. A future improvement should be based on real reconciliation and failure-injection tests, not on silently changing financial behavior to make a test green.

## What the repository demonstrates — and what it does not

| Evidence available                                              | Do not infer                                                                                    |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Connected Arabic RTL pages and domain-specific API routes       | A completed browser acceptance test, accessibility audit or fully localized English UI          |
| Store-aware queries, role guards and operation permissions      | Proven isolation on every route or database-enforced row-level security                         |
| Financial reports, journal and cash-register code               | Accounting-standard compliance, independently audited figures or complete double-entry coverage |
| Redis cache and infrastructure helpers                          | Proven high-load capacity, an active cluster or a deployed queue worker                         |
| A successful typecheck/build and 254 passing service-free tests | A passing full integration suite or production readiness                                        |
| Electron and Windows packaging configuration                    | A distributed desktop release or offline business-operation support                             |

The existing tests include genuine middleware/schema checks, mocks, simulated business logic and source-text assertions. Their value and limitations are recorded in [Validation](VALIDATION.md). The four service-dependent files were intentionally not run, not quietly counted as passing.

## A focused interview narrative

1. **Problem:** explain why a phone's identity, cost and collection method must stay connected.
2. **Product:** walk through purchase → availability → invoice → collection → reporting using source links.
3. **Architecture:** trace one typed request, its permission boundary and database changes.
4. **Evidence:** show the recorded typecheck/build and clearly bounded test selection.
5. **Judgment:** discuss one unresolved boundary, such as cross-store references or post-commit journal reconciliation, and propose the test that would establish correctness.

Present the work you can explain and verify. This case study does not assign authorship percentages, claim a sole-author history, or invent customer outcomes. Respect the repository's private access and [existing license](../LICENSE) when sharing materials.

## جولة عربية للمقابلة التقنية

### الفكرة الأساسية

«ميلون يربط دورة الجهاز داخل متجر الموبايل: من المورّد وتكلفة الشراء والصيانة، إلى الفاتورة وطريقة التحصيل، ثم حركة الصندوق والتقارير. الهاتف يُتتبَّع بالـ IMEI، بينما الإكسسوارات وقطع الغيار تُدار بالكميات.»

هذا وصف للوظائف الموجودة في الشفرة، وليس ادعاءً بعدد مستخدمين أو أثر تجاري مقاس.

### تسلسل شرح عملي

1. **المتجر والصلاحيات:** وضّح الفرق بين مدير المنصة ومدير المتجر والموظف، ثم اعرض موضع التحقق في الخادم، لا إخفاء الأزرار في الواجهة فقط.
2. **الشراء والمخزون:** تتبع ربط المورّد والمشتراة والجهاز، وبيّن الفرق بين تكلفة الشراء وتكاليف القطع والعمل والصيانة.
3. **الفاتورة:** اعرض انتقال الطلب من صفحة البيع إلى مخطط Zod ثم إجراء `sales.create`، ووضح السجلات التي تشملها المعاملة.
4. **التحصيل:** قارن النقدي بالآجل والتقسيط والتوصيل؛ لكل مسار سجل أو رصيد مرتبط يحتاج متابعة.
5. **إغلاق الحلقة:** اربط المصروفات والمرتجعات والتحصيل بالصندوق واليومية والتقارير، مع توضيح أن المطابقة الفعلية لم تُختبر على قاعدة حية.
6. **حدود التحقق:** اذكر نجاح فحص الأنواع والبناء و254 اختبارًا لا يحتاج خدمات، وعدم تشغيل ملفات التكامل الأربعة أو تجربة المتصفح أو سطح المكتب.

### نقطة هندسية تستحق النقاش

ليست كل الآثار داخل معاملة واحدة: قد ينجح البيع ثم يفشل إنشاء قيد اليومية أو الضمان. اشرح كيف ستبني اختبارًا محليًا ببيانات اصطناعية لإظهار هذا الاحتمال ومطابقة الأرصدة قبل اختيار معالجة مناسبة. وبالمثل، ناقش اختبار مرجع مخزون تابع لمتجر آخر دون الادعاء بأن اسم اختبار «عزل المتاجر» يثبت تغطية جميع المسارات.

**قاعدة العرض:** استخدم نسخة محلية مصرحًا بها أو مراجعة للشفرة فقط، ولا تعرض بيانات المتاجر أو العملاء أو مفاتيح الاتصال. لا تُقدَّم هذه الجولة بوصفها عرضًا حيًا تم تنفيذه بالفعل.
