# لغة واجهة X-Milon

تُضاف الكردية السورانية (کوردی، `ckb`) إلى خياري العربية والإنجليزية. يختار المستخدم اللغة من القائمة الموجودة في الموقع ومساحة العمل. تستخدم السورانية اتجاهاً من اليمين إلى اليسار وخطاً يغطي أحرفها. يُحفظ اختيار السورانية عبر تسجيل الدخول وإعادة فتح الصفحة، دون إلغاء تفضيلات العربية والإنجليزية السابقة للموقع ومساحة العمل. عند تعذّر التخزين، يعمل الاختيار في الصفحة الحالية.

تتغير عناوين العرض ونصوص الإجراءات دون إعادة تركيب النماذج أو تغيير المبالغ والهوية والمعرّفات والصلاحيات أو أسماء الزبائن والمنتجات والمتاجر وملاحظاتها. يعمل بحث التطبيقات ضمن الوجهات المسموحة فقط. تبقى المقالات والوثائق القانونية الأصلية بلغتها، مع ترجمة عناصر التنقل وإشعار اللغة. يُحمّل القاموس محلياً عند الحاجة فقط، ولا تعتمد الترجمة على إرسال أي بيانات إلى خدمة خارجية أثناء الاستخدام.

## مسار الزبائن والكاشير

# X-Milon implementation prompt: customer identity and cashier workflow

Act as the senior engineer responsible for X-Milon’s point of sale, financial integrity and user experience. Implement the changes below in an isolated development workspace. Deliver working code, automated tests and an internal preview for owner review. Do not deploy.

**Goal:** Let a cashier complete an ordinary walk-in sale without entering customer details, confidently select the right person for a financed sale, and inspect that person’s verified history without losing the invoice in progress. Each business operation must still have one authoritative implementation.

## 1. Verify the starting point

The last audited production commit was `945564cf0c024ac8614965880145dcac2707b524`. The audited checkout was `/home/ubuntu/xm-ckb-1215/source`. Treat these as reference points, not proof of the current release. Verify the authorized release metadata, commit, tree and working state before editing. Use an isolated working copy based on the verified release. Preserve all newer authorized changes, including Sorani support. Do not substitute the older managed `sales-tracker` checkout. If the baseline cannot be verified, report the blocker before editing.

Trace the mounted routes and actual write paths. Start with `client/src/components/SalesForm.tsx`, `client/src/components/sales/pos/PosCustomerPicker.tsx`, `shared/customerDirectory.ts`, `server/customerDirectoryRouter.ts`, `server/customerDirectoryService.ts`, `server/customerSaleIdentity.ts` and `server/customerStatementDirectory.ts`. Check each affected module’s router, permission middleware and cache invalidation. Record what exists, what can be reused and what is missing. Continue with implementation once the baseline is verified.

Use synthetic fixtures and a separate, isolated test database. Never read or modify live store records, run production SQL, change infrastructure, export source, push, merge or publish. If an additive schema change is necessary, prepare and test it only in isolation. Document compatibility and rollback. Keep schema-dependent features disabled until separately approved. Do not repeat the existing customer-directory migration.

## 2. Keep each operation in its existing module

| Existing owner | Responsibility | What the customer experience may do |
|---|---|---|
| Store customer directory | Identity, public code, contact details and profile note | Reuse search and creation. Add controlled editing. |
| New sale `/new-sale` | Current basket, checkout and payment selection | Select a profile or use guest mode. Show a compact summary. |
| Sales `/sales` | Invoices, printing, returns and exchanges | Preview verified invoices and open the original review action. |
| Account statements `/account-statements` | Customer financial history and consolidated reporting | Reuse calculation rules. Open the selected customer’s statement. |
| Debts `/debts` | Receivables, payables, movements and debt payments | Open the exact account and its existing payment action. |
| Installments `/installments` | Contracts, schedules and installment payments | Open the exact contract and its existing payment action. |
| Warranties and maintenance | Coverage, claims, repairs and service history | Display verified links and open the original records. |
| Loyalty `/loyalty` | Membership, points and rewards | Show authorized points and link to the original membership. |
| Purchases `/purchases` | Goods the store buys, including devices bought from a customer | Never treat these purchases as items the customer bought from the store. |

For every store, inventory links to the exact purchase rather than removing linked stock independently. A purchases manager can correct a mistaken, untouched supplier receipt with a reason after reviewing the full quantity and original-currency amount. The original inbound movement alone is not later use. Archive the complete receipt, inventory, and any terms together in trash for up to 30 days; restore the same records together. Apply the original IQD or USD principal exactly once in either direction. Do not manufacture a supplier credit or refund, erase payment evidence, bypass a closed period, or cancel sold, reserved, used or otherwise linked stock. Manual stock and customer purchases retain their dedicated cancellation flows.

Do not add a Customers launcher icon, a second customer directory, a new ledger, a parallel payment form or a second returns workflow. Keep the existing navigation order. Clarify ambiguous nested labels in all supported languages: “Customer accounts” in Statements, “Loyalty members” in Loyalty and “Service accounts” in Maintenance. Change labels only where the underlying meaning matches.

## 3. Close identity gaps before showing balances

Use the authenticated store and `customerProfileId` as the ownership key. Resolve the store on the server. Reject foreign-store identifiers, stale selections, mismatched account ownership and ambiguous links. Names, phone numbers, public codes and IMEIs are lookup or display values, never proof of ownership.

- Manual entry must not create another receivable for the same saved profile, store and currency, even after settlement. Reuse the original account through an explicit movement. Keep legacy accounts, payables and independent stores separate.
- Include positive active and overdue receivables in collection. Use Baghdad business dates and compare amounts only within their currency. Sort supplier movements by business date and recorded time, with deterministic ties.
- Reuse the same picker for new manual customer receivables and standalone customer installment contracts. Support users authorized for those workflows without granting them `salesAdd` or unrelated financial access. Do not force unrelated payables into customer profiles.
- For existing installment contracts, preserve the verified same-store sale link. Never create a fictitious sale to attach a standalone contract. If a direct link is needed, design one explicit ownership rule and reject conflicting evidence.
- Keep historical name-based statements and phone-based loyalty or repair records separate. No automatic merging, bulk backfill or reassignment. Show service records only through a verified ownership path, such as a linked warranty claim or an explicit same-store profile at intake. Keep other records in Maintenance.
- Edit only permitted profile fields: name, phone and note. Preserve the public code and posted invoice, debt and contract snapshots. Require explicit server-side edit authorization, concurrency protection and an audit event consistent with existing conventions. Test future sales and payments after a profile rename.
- Keep the directory’s availability and degraded-mode safeguards. A lookup failure must never be interpreted as “no customer found.” Never silently downgrade a financed sale to guest mode.

## 4. Simplify the cashier screen

### One searchable customer control

Replace the separate name/search controls and permanent count with one accessible combobox. Search by name, phone or public code using the indexed, store-scoped directory. Reuse the existing normalization, approximately 200 ms debounce, pagination and exact-name count. Ignore stale responses and clear the previous profile’s summary immediately when selection changes.

Show the name and last four phone digits when available. Display the full public code for disambiguation. Show the exact-name count only when multiple profiles share that name. Never infer this count from the visible page. Require explicit selection even when there is only one match. Do not return financial balances or private notes in ordinary search suggestions.

Offer **Add new customer** after a confirmed no-match result and as a secondary choice when matches exist. Prefill a typed name into the name field or a phone number into the phone field. Never convert an apparent public code into a person’s name.

### Quick create and edit

Use one responsive side panel for both actions. Require a name and allow an optional phone. Place the existing profile note under collapsed “Additional details.” Do not collect national ID or add address fields in this release.

Normalize Iraqi mobile formats, including `07XXXXXXXXX`, `+9647XXXXXXXXX`, `009647XXXXXXXXX` and Arabic-script digits. Validate new Iraqi mobile input without silently changing historical values. Check exact normalized phone matches across the store, not just the first suggestion page. For a shared number, offer **Select existing profile** or **Create a separate profile**. Never overwrite or merge automatically.

Preserve idempotent creation across double-clicks, timeouts and retries. On confirmed success, select the returned profile, close the panel and restore focus. On failure, retain the draft and show a recoverable error.

### Checkout policy

| Sale type | Required behavior |
|---|---|
| Fully paid cash or electronic sale | Default to “Walk-in guest.” Allow an optional saved profile. Do not require typing a customer name. |
| Credit or partial sale | Require explicit selection of a saved profile. Post only the unpaid portion as a receivable. |
| Installment sale | Require a saved profile for new contracts. Retain months, down payment and existing schedule calculations. |
| Delivery | Preserve carrier, recipient and settlement requirements. Do not assume immediate collection. |

A guest is a transaction state, never a shared customer record. Exclude guest sales from identifiable customer histories, personal loyalty and customer debt. Preserve invoice display and reporting compatibility without grouping unrelated guests into one person. Retain any genuine service-specific contact requirements. Enforce the approved policy on the server as well as the UI. Document compatibility with older clients before activation.

Place **Customer → Sale type → Payment method** in the primary row. Move seller and warranty to a compact secondary row. Keep the store number and existing scanner flow visible. Show the transfer reference only when `saleNeedsPaymentReference` requires it. Clear stale payment values when the sale type changes. Do not alter posting, rounding, settlement or stock rules.

Preserve F2 for a new invoice, F4 for item search and F9 for checkout review. Add F3 for customer search, F6 for quick create and F7 for the selected profile only after checking browser and host conflicts. Scope shortcuts to the active POS, provide visible alternatives and respect dialogs, scanners, input composition and submission locks. Enter selects the highlighted suggestion; it must never accidentally submit a sale.

## 5. Build a compact card and a two-tab drawer

Show the card only for a selected saved profile. Include name, phone, a meaningful status, last verified sale date and authorized outstanding amounts. Provide **View profile**, **Edit** and **Change customer**. Derive “New” or “Returning” from verified posted sales, not profile age. Show outstanding debt as a separate indicator. Never present missing, unauthorized or failed data as zero.

For a new credit or partial sale, show the previous receivable, the amount being added and the projected balance for the same account, direction and currency. For example, IQD 250,000 outstanding plus IQD 150,000 newly financed gives IQD 400,000. Exclude installments and payables. Refresh before confirmation; if the relevant balance changes, present the revised values before posting. Preserve server-side validation and the existing atomic, retry-safe sale path.

The drawer retains its two core tabs and adds a permission-gated Repairs tab for explicitly linked devices:

1. **Overview:** verified invoice count, last sale, receivables, open installments, loyalty points, profile note and authorized links. Display IQD and USD separately. Never add a statement total to its underlying debts or installments. Distinguish what the customer owes from what the store owes.
2. **Invoices & devices:** paginated posted invoices, products, authorized IMEIs, warranty status and expiry from actual records. Reflect cancellations, returns and exchanges. Show original and replacement records accurately. Open the existing invoice, warranty or verified repair view for details. Do not infer coverage from a sale alone.

Use a bounded, permission-filtered summary for one profile. Reuse existing statement calculations without loading the entire store directory. Fetch invoice history only when requested. Avoid per-row queries. Refresh all affected views after payments, sales, returns, exchanges and edits, including installment payments.

Open the correct record, not just its parent tab. If a payment target is ambiguous, require explicit account or contract selection. Reuse the owning module’s action and permissions. Protect invoice header fields as well as basket lines. Returning from a linked module must restore the draft, customer, payment state and focus without reposting anything. Revalidate price, stock and financial state before saving. Clear transient data on logout or store change. Never put contact details or invoice drafts in URLs.

## 6. Match the existing X-Milon interface

Use the existing theme, typography, icons and design tokens. Follow the Lacework Trellis approach to spacing, focus and transitions. Preserve top navigation and the established top-right Back action. Support Arabic and Sorani Kurdish in RTL, and English in LTR. Isolate phone numbers, currencies, codes and IMEIs for readability. Never translate customer-entered content.

Use a side panel on desktop and a full-screen sheet on narrow devices. Keep actions reachable with the software keyboard open. Support keyboard navigation, focus restoration, accessible labels, visible focus, reduced motion, light and dark themes, and touch targets of at least 44 px. Avoid layout shifts, blocking animation and horizontal page overflow.

## 7. Prove the workflow before handoff

Run focused unit, isolated integration and browser tests. Include these acceptance cases:

| Scenario | Required result |
|---|---|
| Same name, shared phone, identical data in another store | Correct exact count, explicit selection, no cross-store results or merged history. |
| Late search response, failed lookup, retry after timeout | No stale selection, false no-match or duplicate profile. |
| Guest switches to credit, partial or installment | Checkout requires a verified profile. No guest debt or shared account. |
| Manual debt and standalone installment for the same profile | Both appear once under the correct category. Legacy records stay separate. |
| Payment on another terminal during checkout | Updated warning and correct final balance. No duplicate receipt or posting. |
| IQD debt, USD installment and store payable | Distinct currencies, directions and obligations. No double counting. |
| Same phone on an unrelated repair; returned or exchanged device | No unrelated service history or incorrect device ownership. |
| Restricted cashier or revoked access | No hidden financial data in responses, caches or links. Unauthorized writes fail on the server. |
| Open a statement, settle a payment, then return | The original draft survives and balances refresh. Header-only drafts also survive. |
| Profile rename and phone change | Historical snapshots remain intact. Future transactions use the same verified identity. |
| Scanner, shortcuts, touch and keyboard | No accidental new invoice or submission. Existing F2, F4 and F9 behavior remains intact. |

Run the repository’s lint, TypeScript checks, production build and relevant regression suites. Compare failures against the same clean baseline without weakening tests. Measure search requests, summary query count and interaction latency with synthetic data. Report actual measurements and test conditions, not estimated production capacity.

Provide an internal preview with synthetic records at phone, tablet and desktop widths. Demonstrate all three languages and both themes. Include a shared-phone selection, quick creation, partial-sale warning, device history and a return to an unsaved invoice. Report what was tested, what remains blocked, the base SHA, changed files, permission and schema impact, compatibility risks and rollback plan.

**Stop after delivering the preview and evidence.** Do not deploy or migrate production without separate, explicit owner approval. Leave invoice copying, credit limits, customer segmentation, bulk imports and unrelated redesigns outside this release.

## منع تكرار الهوية عند الحفظ

ملف الزبون الحالي هو المرجع داخل المتجر. لا يُطلب ملف لبيع نقدي عابر. عند إضافة ملف أو تغيير اسمه أو هاتفه في مسار الدليل المفعّل، يوقف الخادم التطابق المحتمل بالاسم أو الهاتف ويعرض رموز الملفات وآخر أربعة أرقام من الهاتف. يختار المستخدم ملفاً موجوداً عند الإنشاء، أو يؤكد صراحةً أن الشخص مختلف. تعديل الملف لا يستبدل صاحبه بملف آخر. إذا تغيّرت النتائج لزم قرار جديد. لا دمج آلي ولا تحويل أرصدة ولا صلاحية دمج لمدير المتجر.

في الإنشاء والتعديل المعتادين للمورّد، يُرفض تكرار الاسم والهاتف معاً بعد توحيد الصيغة، بما فيه تكرار الاسم عند غياب الرقم عن الطرفين. تشابه الاسم مع اختلاف الهاتف لا يكفي للرفض. الذمة المرتبطة بملف تبقى منفصلة عن ذمم الصيانة التاريخية. لا يُختار حساب بلا ملف بالاسم وحده؛ تتوقف الصيانة الآجلة عند الغموض لحين اختيار حساب صحيح أو تصحيح الهوية، ولا يجمع إيصال آجل أشخاصاً مختلفي الأسماء على رقم مشترك.

إنشاء متجر من الإدارة يتطلب حساب مالك جديداً مطابقاً لعضوية المالك في عملية واحدة. لا يجوز نقله أو إسقاط دوره بتعديل حساب عادي؛ يظل إيقاف الدخول ممكناً. لا تصحيح بأثر رجعي، ولا تغيير لحسابات المتاجر الحالية أو إعدادات الاسم والشعار. الاستيراد الجماعي والفروع المسجلة كمتاجر مستقلة ليست ضمن ضمان المطابقة بين سجلات المتجر الواحد.

## هوية الصيانة

يختار موظف الاستلام ملفاً من المتجر نفسه أو يسجل جهازاً بلا ملف. لا يتغير صاحب الصيانة المرتبطة ولا تُنسب المستندات القديمة بالاسم أو الهاتف. تظهر الأجهزة في الملف بإذن القراءة، ولا يضاف سعرها إلى رصيد الدين مرة أخرى. التسليم الآجل الفردي والجماعي يثبت مصدر الزيادة في حساب الملف بالدينار فقط، حتى لو كان مسدداً سابقاً. الاستلام النقدي لا يتطلب فتح حساب، وتبقى الذمم غير المربوطة مميزة بوضوح.

## شريط تطبيقات المتجر

يرجع زر البيت إلى شاشة التطبيقات مباشرة، بينما يفتح زر النقاط التسع قائمة التطبيقات المسموح بها دون مغادرة الصفحة. يبقى الرجوع للصفحة السابقة مستقلاً، وتبقى حماية المسودات واختصار البحث الحالي وخروج الكاشير كما هي. للزرين تسميات محلية، ومؤشر تركيز، ومساحة لمس لا تقل عن 44 بكسل لكل منهما.

## عنوان المنصة ووصفها

العنوان الافتراضي «X-Milon - نظام إدارة شركات الموبايل». يظهر وصف النظام من دون عبارة «في العراق» أو مقابلها في اللغات الأخرى، بما يشمل التعريف العام وبيانات المشاركة ووصف التطبيق عند تثبيته. تبقى الإشارات المحلية في المقالات المتخصصة والعملة والعنوان والأحكام القانونية.

## مؤشرات الانتظار

في شاشة الانتظار الكاملة يظهر حرف X الأحمر بقياس 80 بكسل مع شريطين متقابلين ونبضة ولمعة بدورة 1.6 ثانية، على خلفية فاتحة ‎`#fafafb`‎ أو داكنة ‎`#1b1c1e`‎. يتقلّص المؤشر داخل المحتوى ويلائم لون نص الزر عند انتظار إجراء. يُعرض ثابتاً عند تفضيل تقليل الحركة. لا نؤخر عرض المحتوى لإكمال دورة، ولا نضيف شاشة انتظار بين تبويبات المتجر، ولا نبدّل أيقونات إعادة المحاولة أو التحديث اليدوي.

## سلامة المتجر والكشوف — 21 كانون الأول 2026

تفتح مبيعات العابرين من الكشف المباشر نفسه على الضيف المثبت فقط. لا يكفي غياب ملف الزبون لإدراج فاتورة، ولا ينتج عن الفلتر إنشاء حساب أو قيد. يبقى عرض جميع المبيعات المباشرة متاحاً. لا يسدد السند المستقل ديناً، وتظهر جهة أثر القاصة قبل الحفظ. يعرض كشف التوصيل صافي الحركات المتاحة لا رصيد إقفال مستنتجاً من مصدر ناقص. يختلف نوع البيع عن المقبوض عند البيع وعن التحصيل اللاحق. للدين بلا موعد وسم مستقل، ويُحدّد اليوم بحسب بغداد.

لا يكرر نموذج إنشاء الدين أو تحصيله الإرسال تلقائياً. عند غياب التأكيد تبقى المسودة مقفلة في الصفحة، ويجب التحقق من السجل والكشف قبل أي طلب جديد. يعامل فشل تحديث القراءة بعد الحفظ على أنه مشكلة عرض لا فشل كتابة. ويُفصل كذلك حفظ تصحيح الانصراف عن انتظار المزامنة.

لا يغير تعديل وصف الملحق كميته. للإضافة والجرد مساران منفصلان، والجرد يرفض الكمية المرجعية القديمة عند اختلافها عن المخزون. لا يعيد التمديد ضماناً غير ساري إلى النشاط. يعرض الإيصال الفردي المعرّف الكامل للتتبع، ويفتح إشعار الدعم التذكرة بعد التحقق من حق المستخدم. لا يُعرض تعذر قراءة تقرير مالي كرصيد صفر، ويُنبّه المستخدم إلى النقص المعروف في مصادر التكلفة.

## الهوية التجارية والكشوف في المختبر المحلي

ملف الزبون التشغيلي جزء من هوية الشخص أو الشركة داخل المتجر. اختيار الطرف في البيع أو الصيانة أو الدين يمرر ملف الزبون، وفي الشراء يمرر المورد، وفي التوصيل يمرر شركة التوصيل. لا يصنع البحث ملفاً أو رصيداً. تراجع الأسماء والهواتف المتشابهة قبل الحفظ، ولا تعد قرينة ملكية. إن كانا شخصين مختلفين يلزم تأكيد صريح على نتائج حديثة. لا دمج. لا حساب إجباري للضيف. إضافة صفة موظف تعني ربط ملف مصرح به ولا تمنح وظيفة أو صلاحيات جديدة.

يعرض مركز الكشوف إجمالي الذمم الموثقة الحالي لكل عملة. تظل الفاتورة والأمر مراجع إذا أثبت الدين أو العقد المتبقي. لا يُجمع السند مع الدين أو القاصة مرتين. يميّز المستخدم «لنا» من «علينا»، ويختار المتأخر أو غير المؤرخ أو الدفعات والتسويات أو العكوس أو الأدلة الناقصة. تبقى الحركة بلا تاريخ خارج النطاق المؤرخ. لا يُعتبر صافي الفرق تسوية ولا إقفالاً لفترة. تظهر حالة نقص الأدلة، تتاح طباعة الصفحة أو تصديرها، أو تصدير كامل المرشّح حتى 5000 سطر متطابق في لقطة واحدة. لا يُقتطع تصدير كبير بصمت. يظل غير المثبت في المسار السابق للمراجعة، وتبقى صلاحيات التشغيل والروابط القديمة مرجعاً.

يتطلب الإصدار المتوافق مع الدليل الحالي تفعيل القراءة من مسؤول الخادم. تتاح مراجعة التشابه والملفات غير المرتبطة للمخوّل عند الطلب. يُحتسب افتتاح الدين وختامه عند مطابقة كامل السجل المؤرخ. لا ترحيل تلقائي ولا تفعيل إنشاء الصفات الموسعة أو حقول الاتصال الجديدة في الإنتاج. تصميم الخدمات والتخصيص والمقاصة والخزينة ومزودي الدفع وضمان الطلب المالي الدائم والأستاذ العام منفصل عن المسارات العاملة.

## الحسابات والكشوفات — الدليل المشترك

يشمل البحث الافتراضي البطاقات غير المرتبطة التي يحق للمستخدم قراءتها، مع تمييز مصدرها. لا يعني تطابق الاسم أو الهاتف تطابق الهوية. يرجع المستخدم من الكشف إلى بحثه ومرشحه وصفحته دون تسجيل عبارة البحث في الرابط. يُفتح المباشر مرة واحدة ويُختار العابر الموثّق من مرشح الجمهور. لا يساوي عدد البطاقات عدد حركات الدين، ولا يساوي المتبقي الحالي بالضرورة إقفال فترة سابقة. الإزالة تخص الحساب المستقل الفارغ فقط؛ لا يعفي الحذف ديناً ولا يفصل علاقة ولا يحذف مستنداً. الاستعادة تستخدم الهوية المؤرشفة ذاتها.

يبدأ عرض السندات من السجل لا من نموذج إنشاء. يصل المستخدم للديون والعقود المصرح بها من دون ربط بالاسم أو قبض مكرر. يظهر فحص أي طلب معلّق خارج نموذج الإنشاء. في تسديد الدين الأصلي تظهر معاينة أثر الوسيلة والاتجاه والمتبقي المتوقع عند صلاحية الأرقام، ولا يعدّ ذلك تأكيداً للدفع. يفرّق البحث بين عدم وجود نتيجة في نوع محدد وعدم وجود سجل عموماً. يحتفظ الموظف ببحثه عند الرجوع للكل. يميز الكشف والتصدير الذمم الحالية من حركات الفترة ولا يجريان مقاصة.

يستخدم البيع والصيانة والتقسيط والدين لنا حقل زبون واحداً. يظهر الحساب الجديد قبل أي دين، ويُفصل أول دين عن الزيادة المؤكدة على سجل موجود بالعملة نفسها. يجوز للمخوّل تجهيز بطاقة شخص كزبون بعد التأكيد فقط. تنبّه شاشة الإنشاء إلى الحسابات المشابهة المسموح برؤيتها، ولا تربطها تلقائياً. يبقى الدين علينا والضيف والسجلات التاريخية دون ملف منفصلة.
