> **أرشيف RC1.** الأرقام والبصمات وقرار الجاهزية أدناه تخص النسخة السابقة. راجع [نتائج RC2 وملفاتها](RC2_AR.md) لمتابعة الحالات الست. لا تعتمد نتائج RC1 لتوصيف الحالة الحالية لهذه الاختبارات.

# مقارنة الاختبارات | X-Milon 7f15435

الأرقام مبنية على تقارير Vitest المنفذة محلياً. لكل تشغيل حدوده؛ لا تُجمع أرقامه مع المجموعات المتداخلة. الحالة في الجدول التفصيلي تخص الاختبار المذكور، ولا تعني أن كل مسار في الوحدة اعتمد للنشر.

| التشغيل | نجح | أخفق | معلّق | الكل |
|---|---:|---:|---:|---:|
| الأساس المستعاد | 7,824 | 92 | 418 | 8,334 |
| النسخة المعدلة | 8,495 | 6 | 418 | 8,919 |
| اختبارات R المخصصة، ضمن الاختبارات العادية | 457 | 0 | 0 | 457 |
| MySQL، أول جولة بعد استكمال المخطط | 299 | 29 | 39 | 367 |
| MySQL، الجولة الوسيطة | 326 | 2 | 39 | 367 |
| MySQL، الجولة الأخيرة | 329 | 0 | 39 | 368 |

أبلغ التكليف عن 7,811 ناجحاً و99 فاشلاً و424 متخطى و16 فحصاً إضافياً فاشلاً. غابت ملفات الفحوص الإضافية وتقريرها التفصيلي، لذلك تعذر تعيين هذه الأرقام واحداً لواحد. أُعيد الإنتاج من المصدر المثبت، وسُجل فشل تحميل ملف تاريخي منفصل عن الاختبارات المعدودة.

## الإخفاقات التي ما زالت تظهر في الجولة الأخيرة

| الملف | الاختبار | السبب | الحالة |
|---|---|---|---|
| `internalUxPerformanceContract.test.ts` | uses one shell-owned page Return below the header without a persistent sidebar or page-local duplicates | يتوقع العقد زر رجوع أسفل الرأس وWorkspaceDock؛ النسخة المعتمدة تضعه في الرأس وتستخدم WorkspaceShortcuts. | UNRESOLVED |
| `internalUxPerformanceContract.test.ts` | keeps permission-scoped section destinations without a duplicated work-group row, leaving history and logout intact | يتوقع العقد زر رجوع أسفل الرأس وWorkspaceDock؛ النسخة المعتمدة تضعه في الرأس وتستخدم WorkspaceShortcuts. | UNRESOLVED |
| `launcherIosArtworkContract.test.ts` | preserves protected UI source byte-for-byte against the approved baseline | تختلف ست بصمات مصدر عن التجميد التاريخي للمشغل. لم تُعتمد بصمات بديلة. | UNRESOLVED |
| `publicHeaderMinimalUnderlineContract.test.ts` | appends one isolated block without changing any inherited identity CSS | لا تتطابق بصمتا CSS الموروث ورأس الصفحة مع الاعتماد التاريخي. لا مرجع مطابق يكفي للتصديق. | UNRESOLVED |
| `publicHeaderMinimalUnderlineContract.test.ts` | does not revive obsolete hidden-label hacks, change resources, or replace native navigation | لا تتطابق بصمتا CSS الموروث ورأس الصفحة مع الاعتماد التاريخي. لا مرجع مطابق يكفي للتصديق. | UNRESOLVED |
| `workspaceV8-integration-contracts.test.ts` | keeps all v7 endpoints, inputs, financial payloads, permission calls and storage keys with exact documented UI adapters | تجميد v7 للواجهات والصلاحيات والحمولات لا يطابق المصدر. يلزم تدقيق الفروق واعتمادها قبل تغيير مرجع المقارنة. | UNRESOLVED |

## كل ملف فشل في الأساس

الترتيب العددي في كل خلية: ناجح / فاشل / معلّق. أرقام الملف تشمل الاختبارات المضافة، فلا يُستدل من فرق المجموع وحده على عدد الإصلاحات.

| الملف | قبل | بعد | سبب الفشل والإجراء |
|---|---|---|---|
| `auditLogGroupedSql.test.ts` | 0 / 1 / 1 | 7 / 0 / 1 | تغيّر عقد تجميع سجل التدقيق إلى نقل mysql2 ومعاملة وصفحات. تحاكي البيانات الاستجابة الفعلية والتراجع. |
| `brandLogoContract.test.ts` | 9 / 3 / 0 | 16 / 0 / 0 | تبدلت المكونات والتسميات والثيم. اختبارات تركيب فعلية مع مرجع الشعار المشترك. |
| `cssPerformanceContract.test.ts` | 3 / 1 / 0 | 4 / 0 / 0 | تغيّر تركيب الصفحة أو قواعد CSS. فُحصت السلوكيات والحد الأصلي لحجم CSS. |
| `designPass4Contract.test.ts` | 16 / 2 / 0 | 23 / 0 / 0 | تغيّر تركيب الفواتير والكشوف. فُحصت الإجراءات والقيم لا أسماء الأصناف وحدها. |
| `employeeManagementUiContract.test.ts` | 1 / 1 / 0 | 2 / 0 / 0 | تغيّرت محددات الموظفين وصيغة عرض الصلاحيات وانتظار الحفظ. تحقق من الحمولة والاستدعاءات. |
| `employeePermissionsDialog.browser.test.ts` | 0 / 1 / 0 | 1 / 0 / 0 | تغيّرت محددات الموظفين وصيغة عرض الصلاحيات وانتظار الحفظ. تحقق من الحمولة والاستدعاءات. |
| `internalUxPerformanceContract.test.ts` | 5 / 5 / 0 | 8 / 2 / 0 | تغيّر تركيب الصفحة أو قواعد CSS. فُحصت السلوكيات والحد الأصلي لحجم CSS. |
| `landingBrandThemeContract.test.ts` | 3 / 2 / 0 | 9 / 0 / 0 | تبدلت المكونات والتسميات والثيم. اختبارات تركيب فعلية مع مرجع الشعار المشترك. |
| `landingCtaAndHero.test.ts` | 4 / 1 / 0 | 5 / 0 / 0 | تغيّرت عناصر اختيار اللغة ومحاكيات الترجمة والتسجيل والمحتوى العام. |
| `launcherIosArtworkContract.test.ts` | 4 / 1 / 0 | 4 / 1 / 0 | تباين إصدار المشغّل عن افتراضات العرض والقياس والترجمة في العقود القديمة. |
| `loginPerformanceContract.test.ts` | 4 / 1 / 0 | 5 / 0 / 0 | تغيّر تركيب الصفحة أو قواعد CSS. فُحصت السلوكيات والحد الأصلي لحجم CSS. |
| `logoHoverTrialBannerContract.test.ts` | 5 / 1 / 0 | 9 / 0 / 0 | تبدلت المكونات والتسميات والثيم. اختبارات تركيب فعلية مع مرجع الشعار المشترك. |
| `nav20261210-public.test.ts` | 32 / 2 / 0 | 36 / 0 / 0 | تغيّرت عناصر اختيار اللغة ومحاكيات الترجمة والتسجيل والمحتوى العام. |
| `nav20261210-sale.test.ts` | 7 / 1 / 0 | 9 / 0 / 0 | تغيّرت تسمية الولاء وموضع الدفع واستعلامات الاسترداد وحقول طلب البيع. |
| `operationsHealth.test.ts` | 8 / 1 / 0 | 9 / 0 / 0 | تغيّر رصد الحالة وأسماء الوصول وتركيز الفلتر في الإدارة. |
| `pearl-01-workspace.test.ts` | 13 / 3 / 0 | 16 / 0 / 0 | تباين إصدار المشغّل عن افتراضات العرض والقياس والترجمة في العقود القديمة. |
| `pearl-02-sales.test.ts` | 7 / 1 / 0 | 14 / 0 / 0 | تغيّر تركيب الفواتير والكشوف. فُحصت الإجراءات والقيم لا أسماء الأصناف وحدها. |
| `pearl-09-statements.test.ts` | 11 / 1 / 0 | 21 / 0 / 0 | تغيّر تركيب الفواتير والكشوف. فُحصت الإجراءات والقيم لا أسماء الأصناف وحدها. |
| `pearl-10-hr.test.ts` | 17 / 5 / 0 | 29 / 0 / 0 | تغيّرت محددات الموظفين وصيغة عرض الصلاحيات وانتظار الحفظ. تحقق من الحمولة والاستدعاءات. |
| `pearl-11-branch.test.ts` | 12 / 1 / 0 | 13 / 0 / 0 | تغيّرت محددات الموظفين وصيغة عرض الصلاحيات وانتظار الحفظ. تحقق من الحمولة والاستدعاءات. |
| `pearlFoundation.test.ts` | 10 / 1 / 0 | 11 / 0 / 0 | تباين إصدار المشغّل عن افتراضات العرض والقياس والترجمة في العقود القديمة. |
| `permissionFix-editor.browser.test.ts` | 6 / 2 / 0 | 8 / 0 / 0 | تغيّرت محددات الموظفين وصيغة عرض الصلاحيات وانتظار الحفظ. تحقق من الحمولة والاستدعاءات. |
| `publicBrandRefreshContract.test.ts` | 10 / 1 / 0 | 20 / 0 / 0 | تبدلت المكونات والتسميات والثيم. اختبارات تركيب فعلية مع مرجع الشعار المشترك. |
| `publicHeaderMinimalUnderlineContract.test.ts` | 5 / 2 / 0 | 9 / 2 / 0 | تبدلت المكونات والتسميات والثيم. اختبارات تركيب فعلية مع مرجع الشعار المشترك. |
| `publicPricingRetirement.test.ts` | 28 / 1 / 0 | 42 / 0 / 0 | نسخة بلا Git: أضيفت عينات تاريخية متحقّق منها بدل الاعتماد على git show وقت الاختبار. |
| `publicSubscriptionContentRemoval.test.ts` | تعذر التحميل | 12 / 0 / 0 | نسخة بلا Git: أضيفت عينات تاريخية متحقّق منها بدل الاعتماد على git show وقت الاختبار. |
| `publicTrialCopy.test.ts` | 9 / 1 / 0 | 10 / 0 / 0 | نسخة بلا Git: أضيفت عينات تاريخية متحقّق منها بدل الاعتماد على git show وقت الاختبار. |
| `review18_10.test.ts` | 0 / 10 / 0 | 20 / 0 / 0 | انتقل دفتر الديون إلى بحث مرقّم بدل debts.list، وتغيّرت دورة فتح الحوار. |
| `schemaCompleteness.test.ts` | 6 / 1 / 0 | 7 / 0 / 0 | كشف الفاحص غياب جداول ومفاتيح المخطط وشروط تفعيلها. عولج في R0. |
| `securityLogInsightUi.test.ts` | 7 / 1 / 0 | 9 / 0 / 0 | تغيّر رصد الحالة وأسماء الوصول وتركيز الفلتر في الإدارة. |
| `sessionExpiry.test.ts` | 11 / 2 / 0 | 13 / 0 / 0 | تغيّرت علامة انتهاء الجلسة ونصوص الخطأ المترجمة. |
| `superAdminPanelContract.test.ts` | 14 / 1 / 0 | 15 / 0 / 0 | تغيّر رصد الحالة وأسماء الوصول وتركيز الفلتر في الإدارة. |
| `workspaceQuiet.browser.test.ts` | 6 / 4 / 0 | 10 / 0 / 0 | تغيّر التنقل واللغة والثيم وحالات التحميل وحقول الملخص. |
| `workspaceV10-launcher-design.test.ts` | 7 / 1 / 0 | 8 / 0 / 0 | تباين إصدار المشغّل عن افتراضات العرض والقياس والترجمة في العقود القديمة. |
| `workspaceV11-responsive.test.ts` | 9 / 1 / 0 | 10 / 0 / 0 | تباين إصدار المشغّل عن افتراضات العرض والقياس والترجمة في العقود القديمة. |
| `workspaceV12-launcher-alignment.test.ts` | 10 / 3 / 0 | 13 / 0 / 0 | تباين إصدار المشغّل عن افتراضات العرض والقياس والترجمة في العقود القديمة. |
| `workspaceV13-launcher-compact-css.test.ts` | 15 / 1 / 3 | 16 / 0 / 3 | تباين إصدار المشغّل عن افتراضات العرض والقياس والترجمة في العقود القديمة. |
| `workspaceV15-theme-persistence.test.ts` | 15 / 1 / 0 | 17 / 0 / 0 | تغيّر التنقل واللغة والثيم وحالات التحميل وحقول الملخص. |
| `workspaceV7.browser.test.ts` | 6 / 1 / 0 | 8 / 0 / 0 | تغيّر التنقل واللغة والثيم وحالات التحميل وحقول الملخص. |
| `workspaceV8-About.test.ts` | 3 / 2 / 0 | 5 / 0 / 0 | تغيّرت عناصر اختيار اللغة ومحاكيات الترجمة والتسجيل والمحتوى العام. |
| `workspaceV8-AgentDashboard.test.ts` | 1 / 9 / 0 | 10 / 0 / 0 | بدل محاكي لغة متقادم، يركب الاختبار مزوّد اللغة الحقيقي ويتحقق من الاتجاه والحالة. |
| `workspaceV8-HRManagement.test.ts` | 7 / 1 / 0 | 8 / 0 / 0 | تغيّرت محددات الموظفين وصيغة عرض الصلاحيات وانتظار الحفظ. تحقق من الحمولة والاستدعاءات. |
| `workspaceV8-Loyalty.test.ts` | 8 / 3 / 0 | 11 / 0 / 0 | تغيّرت تسمية الولاء وموضع الدفع واستعلامات الاسترداد وحقول طلب البيع. |
| `workspaceV8-NewSale.test.ts` | 5 / 2 / 0 | 7 / 0 / 0 | تغيّرت تسمية الولاء وموضع الدفع واستعلامات الاسترداد وحقول طلب البيع. |
| `workspaceV8-Privacy.test.ts` | 2 / 1 / 1 | 5 / 0 / 0 | تغيّرت عناصر اختيار اللغة ومحاكيات الترجمة والتسجيل والمحتوى العام. |
| `workspaceV8-SharedSystem.test.ts` | 8 / 2 / 0 | 12 / 0 / 0 | تغيّر التنقل واللغة والثيم وحالات التحميل وحقول الملخص. |
| `workspaceV8-integration-contracts.test.ts` | 14 / 2 / 0 | 26 / 1 / 0 | تغيّرت تسمية الولاء وموضع الدفع واستعلامات الاسترداد وحقول طلب البيع. |

## سجل الحالات الأصلية

عند تغيّر عنوان الاختبار كما في عقود العرض، تُقرأ النتيجة مع ملفه أعلاه. يُترك أي عقد غير مطابق داخل ملف ما زال فاشلاً دون اعتماد.

| الملف | عنوان الحالة قبل التعديل | الحالة |
|---|---|---|
| `auditLogGroupedSql.test.ts` | emits one aliased CASE and groups by its identifier through the real mysql2 driver | FIXED AND VERIFIED |
| `brandLogoContract.test.ts` | keeps the official file paths inside the single brand source | FIXED AND VERIFIED |
| `brandLogoContract.test.ts` | uses the approved signature in brand lockups and the X mark in small slots | FIXED AND VERIFIED |
| `brandLogoContract.test.ts` | switches to the light-lifted artwork on dark surfaces only | FIXED AND VERIFIED |
| `cssPerformanceContract.test.ts` | limits the critical Tailwind scan to entry routes and keeps a strict source budget | FIXED AND VERIFIED |
| `designPass4Contract.test.ts` | builds the statements customer directory on the server instead of a capped invoice fetch | FIXED AND VERIFIED |
| `designPass4Contract.test.ts` | keeps HR employee row actions reachable without hover | FIXED AND VERIFIED |
| `employeeManagementUiContract.test.ts` | shows attendance only from the smart punch: a read-only daily log with no manual entry | FIXED AND VERIFIED |
| `employeePermissionsDialog.browser.test.ts` | loads all keys, reviews an HR grant, and sends only its delegable delta after both confirmations | FIXED AND VERIFIED |
| `internalUxPerformanceContract.test.ts` | loads only the active accounting section and renders a retryable error state | FIXED AND VERIFIED |
| `internalUxPerformanceContract.test.ts` | uses one shell-owned page Return below the header without a persistent sidebar or page-local duplicates | UNRESOLVED |
| `internalUxPerformanceContract.test.ts` | keeps permission-scoped section destinations without a duplicated work-group row, leaving history and logout intact | UNRESOLVED |
| `internalUxPerformanceContract.test.ts` | never presents a failed inventory summary as a real zero, and preserves every original row action | FIXED AND VERIFIED |
| `internalUxPerformanceContract.test.ts` | shows page-scoped sales and supplier purchases, not cached finance data on failed or pending requests | FIXED AND VERIFIED |
| `landingBrandThemeContract.test.ts` | uses the approved X-Milon signature once in the accessible header and retains the textual identity without the image | FIXED AND VERIFIED |
| `landingBrandThemeContract.test.ts` | applies the warm public palette only below the public scope and keeps public AR/EN state independent | FIXED AND VERIFIED |
| `landingCtaAndHero.test.ts` | routes every prominent free-trial action to the dedicated guided registration page | FIXED AND VERIFIED |
| `launcherIosArtworkContract.test.ts` | preserves protected UI source byte-for-byte against the approved baseline | UNRESOLVED |
| `loginPerformanceContract.test.ts` | uses one accessible loading language and online-only operational requests | FIXED AND VERIFIED |
| `logoHoverTrialBannerContract.test.ts` | keeps the shared header/footer lockup interactive without restoring a redundant launcher logo | FIXED AND VERIFIED |
| `nav20261210-public.test.ts` | ADM07 ar exposes only public secondary login destinations and follows the native agent entry without submitting credentials | FIXED AND VERIFIED |
| `nav20261210-public.test.ts` | ADM07 en exposes only public secondary login destinations and follows the native agent entry without submitting credentials | FIXED AND VERIFIED |
| `nav20261210-sale.test.ts` | settings draft and customer search survive section switches and refreshed settings | FIXED AND VERIFIED |
| `operationsHealth.test.ts` | keeps the monitoring endpoint degraded until backup integrity and a recent restore pass both succeed | FIXED AND VERIFIED |
| `pearl-01-workspace.test.ts` | renders all 21 active catalog images and exact hue-styled vector fallbacks across owner and employee boundaries | FIXED AND VERIFIED |
| `pearl-01-workspace.test.ts` | uses the shared saved locale, actual store labels and no grant recalculation for a language switch | FIXED AND VERIFIED |
| `pearl-01-workspace.test.ts` | keeps theme toggling and trial visibility semantics independent of language | FIXED AND VERIFIED |
| `pearl-02-sales.test.ts` | pins reviewed merchant-identity generator/actions and unchanged page calculations and exports | FIXED AND VERIFIED |
| `pearl-09-statements.test.ts` | preserves financial expressions, lock permissions, independent exports and local mobile CSS | FIXED AND VERIFIED |
| `pearl-10-hr.test.ts` | does not change original server queries, mutation payloads or invalidations in client/src/components/hr/workspace/HREntitlementsWorkspace.tsx | FIXED AND VERIFIED |
| `pearl-10-hr.test.ts` | does not change original server queries, mutation payloads or invalidations in client/src/components/hr/workspace/HRPayrollWorkspace.tsx | FIXED AND VERIFIED |
| `pearl-10-hr.test.ts` | does not change original server queries, mutation payloads or invalidations in client/src/components/hr/workspace/HRPeopleWorkspace.tsx | FIXED AND VERIFIED |
| `pearl-10-hr.test.ts` | does not change original server queries, mutation payloads or invalidations in client/src/components/hr/workspace/HRTimeOffWorkspace.tsx | FIXED AND VERIFIED |
| `pearl-10-hr.test.ts` | rejects endpoint, payload, callback and picker-grant counterexamples after reviewed normalization | FIXED AND VERIFIED |
| `pearl-11-branch.test.ts` | workspace locale changes all editor copy/direction without changing any grants | FIXED AND VERIFIED |
| `pearlFoundation.test.ts` | makes dialogs scrollable without hiding content and keeps print separate | FIXED AND VERIFIED |
| `permissionFix-editor.browser.test.ts` | switches the shared workspace language and direction without changing the permission draft or saving | FIXED AND VERIFIED |
| `permissionFix-editor.browser.test.ts` | keeps the two-step create flow and uses shared English workspace copy without including owner-only keys | FIXED AND VERIFIED |
| `publicBrandRefreshContract.test.ts` | applies the shared brand chrome and palette to the blog listing and article surfaces | FIXED AND VERIFIED |
| `publicHeaderMinimalUnderlineContract.test.ts` | appends one isolated block without changing any inherited identity CSS | UNRESOLVED |
| `publicHeaderMinimalUnderlineContract.test.ts` | does not revive obsolete hidden-label hacks, change resources, or replace native navigation | UNRESOLVED |
| `publicPricingRetirement.test.ts` | changes only the retired public SEO branch and middleware registration in the original server | FIXED AND VERIFIED |
| `publicSubscriptionContentRemoval.test.ts` | فشل استيراد نسخة Git التاريخية قبل جمع الحالات | FIXED AND VERIFIED |
| `publicTrialCopy.test.ts` | keeps all existing HTML schemas and non-trial FAQ fields unchanged against the production snapshot | FIXED AND VERIFIED |
| `review18_10.test.ts` | persists clearing phone and description and reopens with empty fields | FIXED AND VERIFIED |
| `review18_10.test.ts` | retains normal nonempty contact and description edits | FIXED AND VERIFIED |
| `review18_10.test.ts` | includes explicit clearing alongside a validated amount correction | FIXED AND VERIFIED |
| `review18_10.test.ts` | keeps linked-profile identity locked while clearing description (phone null) | FIXED AND VERIFIED |
| `review18_10.test.ts` | keeps linked-profile identity locked while clearing description (phone 07700000001) | FIXED AND VERIFIED |
| `review18_10.test.ts` | persists clearing phone and description and reopens with empty fields | FIXED AND VERIFIED |
| `review18_10.test.ts` | retains normal nonempty contact and description edits | FIXED AND VERIFIED |
| `review18_10.test.ts` | includes explicit clearing alongside a validated amount correction | FIXED AND VERIFIED |
| `review18_10.test.ts` | keeps linked-profile identity locked while clearing description (phone null) | FIXED AND VERIFIED |
| `review18_10.test.ts` | keeps linked-profile identity locked while clearing description (phone 07700000001) | FIXED AND VERIFIED |
| `schemaCompleteness.test.ts` | every declared table is created by the journal or by the pinned completion stage (no test-only DDL) | FIXED AND VERIFIED |
| `securityLogInsightUi.test.ts` | filters to one saved user from the dialog and describes a possibly shared network address | FIXED AND VERIFIED |
| `sessionExpiry.test.ts` | server marks anonymous tRPC requests from the cookie alone, for every path | FIXED AND VERIFIED |
| `sessionExpiry.test.ts` | till and stock errors on the cashier screen show the real reason with the old text as fallback | FIXED AND VERIFIED |
| `superAdminPanelContract.test.ts` | names the selection checkboxes on the store management page | FIXED AND VERIFIED |
| `workspaceQuiet.browser.test.ts` | keeps loading isolated to a skeleton, with no app cards, filters, or counts | FIXED AND VERIFIED |
| `workspaceQuiet.browser.test.ts` | applies the measured flex rowColumns contract to the four owner service cards and rebalances after ResizeObserver | FIXED AND VERIFIED |
| `workspaceQuiet.browser.test.ts` | keeps six daily cards balanced with real links only as the measured width grows | FIXED AND VERIFIED |
| `workspaceQuiet.browser.test.ts` | does not commit another React render when resizing inside the same capacity bucket | FIXED AND VERIFIED |
| `workspaceV10-launcher-design.test.ts` | places the existing theme control in the scoped shell header with only search and category in the toolbar | FIXED AND VERIFIED |
| `workspaceV11-responsive.test.ts` | retains measured-grid resizing instead of adding a viewport scaling runtime | FIXED AND VERIFIED |
| `workspaceV12-launcher-alignment.test.ts` | defines the exact four shared bilingual group orders and keeps toolbar controls in logical DOM order | FIXED AND VERIFIED |
| `workspaceV12-launcher-alignment.test.ts` | keeps all 20 owner links and exact artwork in four labelled groups across desktop/tablet/mobile resize | FIXED AND VERIFIED |
| `workspaceV12-launcher-alignment.test.ts` | needs no grid resize observer or JS fallback and cleans up the status-footer fallback listener exactly | FIXED AND VERIFIED |
| `workspaceV13-launcher-compact-css.test.ts` | preserves theme-variable styling, full bilingual labels and the native theme control moved into the launcher-only header | FIXED AND VERIFIED |
| `workspaceV15-theme-persistence.test.ts` | uses the existing global dark palette for operational surfaces, controls and portals, without a new palette or print changes | FIXED AND VERIFIED |
| `workspaceV7.browser.test.ts` | success follows awaited update, review hides stale values, and new tokens are screen-local | FIXED AND VERIFIED |
| `workspaceV8-About.test.ts` | switches the existing locale through the real header and localizes the complete article without a new storage key | FIXED AND VERIFIED |
| `workspaceV8-About.test.ts` | does not rewrite the protected SEO metadata or Organization schema when language changes | FIXED AND VERIFIED |
| `workspaceV8-AgentDashboard.test.ts` | awaits clipboard confirmation and does not announce success for a rejected copy | FIXED AND VERIFIED |
| `workspaceV8-AgentDashboard.test.ts` | announces copy success only after the write resolves | FIXED AND VERIFIED |
| `workspaceV8-AgentDashboard.test.ts` | keeps the store draft and original payload on rejection; password is masked | FIXED AND VERIFIED |
| `workspaceV8-AgentDashboard.test.ts` | uses a native notification button and awaits confirmation without changing its payload | FIXED AND VERIFIED |
| `workspaceV8-AgentDashboard.test.ts` | preserves the session when sign out is pending or rejected | FIXED AND VERIFIED |
| `workspaceV8-AgentDashboard.test.ts` | preserves the password draft and original two-field payload after rejection | FIXED AND VERIFIED |
| `workspaceV8-AgentDashboard.test.ts` | shows a read error rather than a zero balance and retries only the read | FIXED AND VERIFIED |
| `workspaceV8-AgentDashboard.test.ts` | keeps commission filters present during initial loading and labels the selected scope | FIXED AND VERIFIED |
| `workspaceV8-AgentDashboard.test.ts` | uses the existing locale for English text and direction without changing auth storage | FIXED AND VERIFIED |
| `workspaceV8-HRManagement.test.ts` | preserves query, mutation payload and invalidation AST from 83f6de65 | FIXED AND VERIFIED |
| `workspaceV8-Loyalty.test.ts` | denies unresolved or absent loyalty view grants and keeps an explicit viewer read-only in every section | FIXED AND VERIFIED |
| `workspaceV8-Loyalty.test.ts` | distinguishes unresolved overview, settings rejection and a search mismatch | FIXED AND VERIFIED |
| `workspaceV8-Loyalty.test.ts` | uses the existing English locale and direction for page and customer UI | FIXED AND VERIFIED |
| `workspaceV8-NewSale.test.ts` | links local field errors and labels unit price/line total in en without submitting invalid input | FIXED AND VERIFIED |
| `workspaceV8-NewSale.test.ts` | links local field errors and labels unit price/line total in ar without submitting invalid input | FIXED AND VERIFIED |
| `workspaceV8-Privacy.test.ts` | announces Arabic-only legal content in English without inventing locale state or translating the policy | FIXED AND VERIFIED |
| `workspaceV8-SharedSystem.test.ts` | localizes admin shell and body Portal using the existing workspace preference and unchanged navigation | FIXED AND VERIFIED |
| `workspaceV8-SharedSystem.test.ts` | defines every CSS API/token only for screen and preserves protected App routing, loader and Back contracts | FIXED AND VERIFIED |
| `workspaceV8-integration-contracts.test.ts` | keeps all v7 endpoints, inputs, financial payloads, permission calls and storage keys with exact documented UI adapters | UNRESOLVED |
| `workspaceV8-integration-contracts.test.ts` | permits only the exact partial-sale payload extension with all historical money fields intact | FIXED AND VERIFIED |

## حالات R0–R14 المنفذة منفصلة

| ملف الاختبار | ناجح / فاشل / معلّق |
|---|---:|
| `R0.rc.test.ts` | 27 / 0 / 0 |
| `R1.rc.test.ts` | 30 / 0 / 0 |
| `R1.ui.rc.test.ts` | 7 / 0 / 0 |
| `R10.rc.test.ts` | 62 / 0 / 0 |
| `R11.rc.test.ts` | 16 / 0 / 0 |
| `R11.timezoneQueries.rc.test.ts` | 3 / 0 / 0 |
| `R12.rc.test.ts` | 24 / 0 / 0 |
| `R13.rc.test.ts` | 10 / 0 / 0 |
| `R13.ui.rc.test.ts` | 4 / 0 / 0 |
| `R14.rc.test.ts` | 16 / 0 / 0 |
| `R2.rc.test.ts` | 18 / 0 / 0 |
| `R3.rc.test.ts` | 32 / 0 / 0 |
| `R4.rc.test.ts` | 85 / 0 / 0 |
| `R5.rc.test.ts` | 18 / 0 / 0 |
| `R6.client.rc.test.ts` | 6 / 0 / 0 |
| `R6.rc.test.ts` | 8 / 0 / 0 |
| `R7.rc.test.ts` | 23 / 0 / 0 |
| `R7.statements.rc.test.ts` | 1 / 0 / 0 |
| `R7.ui.rc.test.ts` | 11 / 0 / 0 |
| `R8.rc.test.ts` | 24 / 0 / 0 |
| `R9.rc.test.ts` | 32 / 0 / 0 |

## MySQL والأسباب التي تمنع اكتمال البوابة

جميع الحالات المنفذة نجحت في الجولة الأخيرة. يعيد المشغّل الحالة 1 إذا لم يعمل ملف كامل. لم يتم تجاوز هذا الشرط. أول جولتين كانتا بعد التعديل، لا قياساً لنسخة الأساس غير المكتملة. اختبارات حارس الاستيراد تتأكد من منع المسح عند وجود الدليل، وتحاكي نتيجة اكتشاف المخطط القديم في فرعيه فقط. اختبار المورّد يحافظ على قيد نوفمبر ويسجّل العكس في ديسمبر.

| ملف SQL | ناجح / فاشل / معلّق | الحالة |
|---|---:|---|
| `auditB4.mysql.test.ts` | 0 / 0 / 5 | BLOCKED |
| `b4Support.mysql.test.ts` | 0 / 0 / 5 | BLOCKED |
| `backupClearGuard.mysql.test.ts` | 3 / 0 / 0 | FIXED AND VERIFIED |
| `cashBatch3.mysql.test.ts` | 27 / 0 / 0 | FIXED AND VERIFIED |
| `customerPurchaseRouter.mysql.test.ts` | 11 / 0 / 0 | FIXED AND VERIFIED |
| `debtAmountCorrection.mysql.test.ts` | 46 / 0 / 0 | FIXED AND VERIFIED |
| `existingStock.mysql.test.ts` | 17 / 0 / 0 | FIXED AND VERIFIED |
| `identityPrevention.mysql.test.ts` | 0 / 0 / 19 | BLOCKED |
| `inventoryListAvailable.mysql.test.ts` | 2 / 0 / 0 | FIXED AND VERIFIED |
| `inventoryPurchaseDeletion.mysql.test.ts` | 23 / 0 / 0 | FIXED AND VERIFIED |
| `partialSales.mysql.test.ts` | 64 / 0 / 0 | FIXED AND VERIFIED |
| `partialSalesReports.mysql.test.ts` | 12 / 0 / 0 | FIXED AND VERIFIED |
| `performanceIndexes.mysql.test.ts` | 6 / 0 / 0 | FIXED AND VERIFIED |
| `profileReceivable.mysql.test.ts` | 9 / 0 / 0 | FIXED AND VERIFIED |
| `purchasePaymentTerms.mysql.test.ts` | 12 / 0 / 0 | FIXED AND VERIFIED |
| `repairContinuity.mysql.test.ts` | 0 / 0 / 9 | BLOCKED |
| `reportsPurchasePayment.review.mysql.test.ts` | 4 / 0 / 0 | FIXED AND VERIFIED |
| `reportsRouter.mysql.test.ts` | 8 / 0 / 0 | FIXED AND VERIFIED |
| `returnsBatch2.mysql.test.ts` | 42 / 0 / 0 | FIXED AND VERIFIED |
| `returnsVoidedSale.mysql.test.ts` | 5 / 0 / 0 | FIXED AND VERIFIED |
| `schemaCompleteness.mysql.test.ts` | 2 / 0 / 0 | FIXED AND VERIFIED |
| `superAdminHome.mysql.test.ts` | 0 / 0 / 1 | BLOCKED |
| `trialExpiryAccess.mysql.test.ts` | 13 / 0 / 0 | FIXED AND VERIFIED |
| `voidReturnReversal.mysql.test.ts` | 23 / 0 / 0 | FIXED AND VERIFIED |

اختبارات `auditB4` و`b4Support` و`superAdminHome` تتطلب مختبرات خاصة بمقبس Unix ومسارات بيانات وإشارات جاهزية وفصل الشبكة. يتطلب `identityPrevention` و`repairContinuity` اسم قاعدة محدداً ومساراً ومنفذاً 3356، مع تنظيف جداول وتجارب مشغلات SQL. تشغيلها على قاعدة الترقية أو تخفيف تحقق العزل ليس بديلاً مقبولاً.

## جميع الملفات ذات حالات معلقة في التشغيل العادي

يشمل هذا الجدول ملفات MySQL التي جرى تشغيلها مجدداً في مختبرها المنفصل. وجود حالة هنا لا يعني تنفيذها بنجاح.

| الملف | قبل | بعد |
|---|---:|---:|
| `appLogoConfig.test.ts` | 2 | 2 |
| `auditB4.mysql.test.ts` | 5 | 5 |
| `auditLogGroupedSql.test.ts` | 1 | 1 |
| `b4-monitor.benchmark.test.ts` | 1 | 1 |
| `b4Support.mysql.test.ts` | 5 | 5 |
| `backupClearGuard.mysql.test.ts` | 2 | 3 |
| `cashBatch3.mysql.test.ts` | 27 | 27 |
| `customerDirectory.test.ts` | 10 | 10 |
| `customerPurchaseRouter.mysql.test.ts` | 11 | 11 |
| `debtAmountCorrection.mysql.test.ts` | 46 | 46 |
| `deletionRetention.socket.test.ts` | 15 | 15 |
| `existingStock.mysql.test.ts` | 17 | 17 |
| `identityPrevention.mysql.test.ts` | 19 | 19 |
| `inventoryListAvailable.mysql.test.ts` | 2 | 2 |
| `inventoryPurchaseDeletion.mysql.test.ts` | 23 | 23 |
| `partialSales.mysql.test.ts` | 64 | 64 |
| `partialSalesReports.mysql.test.ts` | 12 | 12 |
| `performanceIndexes.mysql.test.ts` | 6 | 6 |
| `platformDelegation.preview.test.ts` | 1 | 1 |
| `platformDelegation.socket.test.ts` | 10 | 10 |
| `platformFinance.ui.test.ts` | 1 | 1 |
| `profileReceivable.mysql.test.ts` | 9 | 9 |
| `purchasePaymentTerms.mysql.test.ts` | 12 | 12 |
| `repairContinuity.mysql.test.ts` | 9 | 9 |
| `reportsPurchasePayment.review.mysql.test.ts` | 4 | 4 |
| `reportsRouter.mysql.test.ts` | 8 | 8 |
| `returnsBatch2.mysql.test.ts` | 42 | 42 |
| `returnsVoidedSale.mysql.test.ts` | 5 | 5 |
| `schemaCompleteness.mysql.test.ts` | 2 | 2 |
| `superAdminHome.mysql.test.ts` | 1 | 1 |
| `trialExpiryAccess.mysql.test.ts` | 13 | 13 |
| `voidReturnReversal.mysql.test.ts` | 23 | 23 |
| `workspaceV13-launcher-compact-css.test.ts` | 3 | 3 |
| `workspaceV14-launcher-balanced.test.ts` | 3 | 3 |
| `workspaceV8-InternalMaintenanceTab.test.ts` | 1 | 1 |
| `workspaceV8-Maintenance.test.ts` | 1 | 1 |
| `workspaceV8-Privacy.test.ts` | 1 | 0 |
| `workspaceV8-SuperAdminManagement.test.ts` | 1 | 1 |

المعلّق العادي يشمل 368 حالة MySQL و50 حالة أخرى. ترتبط البقية بإعداد الشعار ومختبر الزبائن والتدقيق والاحتفاظ والتفويض والقياس والمعاينات الخاصة وبمراجع Git غير المضمنة. لا تُحتسب هذه الحالات ناجحة. أُضيفت حالة SQL لحماية الاستيراد، وأصبح اختبار خصوصية كان معلّقاً قابلاً للتشغيل. تساوي مجموع المعلّق قبل وبعد لا يعني تطابق أسمائه. اختبار المحتوى الحالي لا يثبت التطابق الحرفي مع كل نسخة خصوصية تاريخية.

## تفاصيل العقود غير المحسومة

فشل تجميد المشغّل في ست بصمات. طُوبقت الملفات التالية بايتاً ببايت مع الأساس `7f15435` وظلت كما هي في هذه الحزمة. لا تمثل بصماتها بصمات الموافقة الأقدم:

`client/src/pages/StoreAppLauncher.tsx`, `client/src/config/storeNavigation.ts`, `client/src/App.tsx`, `client/src/components/AppLayout.tsx`, `client/src/components/ProtectedRoute.tsx`, `client/src/pages/NewSale.tsx`.

في `workspaceV8-integration-contracts` نجح اختبار التوسعة المحددة لطلب البيع مع الحفاظ على الحقول المالية. يفحص العقد الأوسع الاستدعاءات والحمولات والصلاحيات والتخزين من إصدار آخر. رصد الفحص 28 مدخلاً مختلفاً. بعض التغييرات سابقة لهذه النسخة وبعضها يتقاطع مع نطاق الإصلاح. لا تعني الفروق 28 خطأ مالياً. الملاحظات التقنية أدناه تحدد نطاق المراجعة ولا تعتمد الاستثناءات.

| المسار بالنسبة إلى `client/src` | موضع المراجعة التقنية |
|---|---|
| `pages/AccountStatements.tsx` | Profile identity selectors, inactive delivery visibility, moved supplier reads and added permission checks. |
| `pages/Accounting.tsx` | Explicit report `asOf` date and extra navigation permission checks. |
| `pages/Debts.tsx` | Saved-profile fields, paginated searches, workflow/account lookup, explicit metadata clearing and creator reads. The historical create adapter no longer matches. |
| `components/debts/DebtAccountAdditionDialog.tsx` | Customer profile identity appended to the account addition. |
| `pages/Delivery.tsx` | Inactive companies included and outgoing settlement mutation added. |
| `components/hr/workspace/HREntitlementsWorkspace.tsx` | Additional HR employee permission checks. |
| `components/ReturnExchangeModal.tsx` | Refund eligibility quote and server-filtered replacement inventory replace the legacy full-list read. The owned UI suite now proves return gating, but not complete exchange equivalence. |
| `pages/Installments.tsx` | Saved-profile workflow and replay-key payment payload. |
| `pages/Inventory.tsx` | Validated quantity, expected quantity and operation in stock-count payload. |
| `pages/Loyalty.tsx` | Explicit view gate plus identity-specific history and manual point mutations. |
| `components/SalesForm.tsx` | Saved-profile balance query. |
| `pages/SuperAdminAgents.tsx` | Finance feature flags and captured opening-agent target. |
| `pages/SuperAdminAuditLog.tsx` | Per-row action eligibility query replaces the adapter's blocked-IP list query. |
| `pages/SuperAdminManagement.tsx` | Store pagination, picker and target detail queries replace old subscription-list behavior. |
| `pages/SuperAdminOverview.tsx` | Explicit undefined inputs replace omitted arguments. |
| `pages/SuperAdminSubscriptionPlans.tsx` | Catalog, decision queue/history and finance flag reads replace the old plan-list endpoint. |
| `pages/SuperAdminSupport.tsx` | Pagination, captured target and reply replay key. |
| `pages/SuperAdminUsage.tsx` | Server-side search and pagination. |
| `pages/SupplierPurchases.tsx` | Legacy session identity read removed. Existing exact payment/deletion adapters still pass their focused tests. |
| `pages/Support.tsx` | Empty detail fallback and captured ticket targets. |
| `pages/Warranties.tsx` | Targeted detail query and explicit undefined list inputs. |
| `pages/ExternalMaintenanceTab.tsx` | Profile-aware workflow, detail lookup and guarded delivery linkage. |
| `components/maintenance/MaintenanceCustomerAccountWorkspace.tsx` | Captured active context and prebuilt execution input replace direct payload construction. |
| `pages/LegacyExternalMaintenanceTab.tsx` | Targeted repair detail query. |
| `pages/SubscriptionBlocked.tsx` | Its historical adapter expects a storage role read that is absent; current scope is server-confirmed. |
| `components/AppLayout.tsx` | History-storage and permission implementation moved out of the frozen source surface. |
| `components/SuperAdminLayout.tsx` | Session actor key added for presentation state. |
| `components/public/PublicLocale.tsx` | Language persistence delegated to `usePresentationLocale`. |
