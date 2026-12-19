> **أرشيف RC1.** الأرقام والبصمات وقرار الجاهزية أدناه تخص النسخة السابقة. راجع [نتائج RC2 وملفاتها](RC2_AR.md) لمتابعة الحالات الست. لا تعتمد نتائج RC1 لتوصيف الحالة الحالية لهذه الاختبارات.

# جرد ملفات الإصدار

أساس المقارنة: `7f154359c07306d1fe6d5a0279b504bc3d820214`. طُوبقت بصمات Git لكل الملفات الأصلية وعددها 2,169. عُدّل 113 ملفاً وأضيف 59، ولا حذوفات. يحتوي الأرشيف على 2,228 ملفاً. لا تشمل المقارنة نواتج البناء أو التبعيات أو سجلات المختبر.

البصمات SHA-256 للمحتوى. يستثنى هذا الفهرس من بصمة نفسه. تلخّص الأوصاف الغرض الأساسي لكل ملف. راجع `RC_TESTS.md` لتفصيل اختبارات الأساس.

## ملفات معدلة

| المسار | الغرض | بصمة النسخة الجديدة |
|---|---|---|
| `client/src/components/InvoiceModal.tsx` | بيانات الإرجاع في الفاتورة | `3d2c5a024e43b7eda37d09e646ba1527c1128b15eba7ace299858a9ee744bb24` |
| `client/src/components/MobileSaleCard.tsx` | عرض بيانات البيع أو التقارير وملاءمة الواجهة | `58ae8aec39f7e2430a801d7576e8b75ba1f98df443485e217f1b108e1a0707cd` |
| `client/src/components/ReturnExchangeModal.tsx` | الكميات والحد الأقصى ونتائج البدائل | `e35ae1cacd0e08ae30577829cea7993bade5f93e4415d82d7b0d9dab3b6ca0f2` |
| `client/src/components/SalesForm.tsx` | شروط البيع وطلبات الدفع | `02897862e1116ca49b446f1990cc8b3ecc6559f9a335c795cbf81157bd7e723c` |
| `client/src/components/SalesTable.tsx` | عرض بيانات البيع أو التقارير وملاءمة الواجهة | `0e6d4d23868436ced333ee14d69918f344b54f6b609d20c16b4248baa8ea9e36` |
| `client/src/components/SuperAdminLayout.tsx` | مصدر الشعار دون تغيير الأصل | `8ff54357df5cffb1b5dcd2d16f01793cf7ed8fc41b89da5f851d6c4e4ae9cec3` |
| `client/src/components/reports/daily-money/DailyProfitSummary.tsx` | عرض بيانات البيع أو التقارير وملاءمة الواجهة | `a0163f8f21336a6c108f90316e6ca5000108d8c30abb57a73d9d00f1f333c325` |
| `client/src/hooks/useSalesStore.ts` | تحويل بيانات البيع ومفتاح الطلب | `a296b12a19d2ea00cd8dc7a80495b0c531610dc677e86e0b1602b751ff3c6c5f` |
| `client/src/index.css` | ميزانية CSS الحرج | `59641e245b11405eb5b63fda6e98381792b07c8c73c9e60579d825421331a02c` |
| `client/src/lib/sorani.messages.json` | رسائل الإرجاع بالسورانية | `5f7bc30dafdca5456dc57c690f750c94d6132bc7cacabcb9fb441932c44f2119` |
| `client/src/pages/AccountStatements.tsx` | أرصدة التوصيل واقتراح مبلغ القسط | `dd0adaf345adaf03a54d76ff6b78ea204af052dc3dafadcc959baf4a8c31087a` |
| `client/src/pages/AgentDashboard.tsx` | مصدر شعار الوكيل المشترك | `071ac12986fdcedcfa627a41bd78f3e30b1906ec828f19b6bdaea86f38f8483c` |
| `client/src/pages/Dashboard.tsx` | فصل الإيراد عن المقبوضات | `2431fcd9a68afd6046c00f66db5dbf987217ba80770e47a722753d2e3c2a1a14` |
| `client/src/pages/Delivery.tsx` | الشركات غير النشطة والتسوية | `395e9acdb36214d96aa8efc3c86d3ed4d53dc3b7bc799b355ec95ffc06d21896` |
| `client/src/pages/Home.tsx` | عرض بيانات البيع أو التقارير وملاءمة الواجهة | `1a829711a6d798cc02eccc7e432ff0b3296de0dc473c2ff8e05da1f03168be30` |
| `client/src/pages/Installments.tsx` | اقتراح المبلغ وهوية الدفعة | `009760b048ea33bbd0960456fe1e340f076fa3764c5b6cb77575fb844fae3548` |
| `client/src/styles/pure-admin.css` | متغير أصل شعار الإدارة | `6726b8b7413c9ae082b77c2efc09c6d8e28137000ed7cd4b68c79a28009dfca9` |
| `client/src/types/sales.ts` | عرض بيانات البيع أو التقارير وملاءمة الواجهة | `76d98aea6976b17bf702a422b1ca2a37ee6c4e49b1c4758940cba12de57b1478` |
| `client/src/utils/accountingReportExports.ts` | عرض بيانات البيع أو التقارير وملاءمة الواجهة | `7a52b66f5bf87f39c3f51d45f7e88ae3145204f92a0d31871eb68d96ba63bbd9` |
| `client/src/utils/reportExports.ts` | عرض بيانات البيع أو التقارير وملاءمة الواجهة | `774552b7cd7dcf799b0b9d0137e45b5fd35864c77daabeaee5ffa29399892323` |
| `docs/MILON_FRESH_DATABASE_BOOTSTRAP_PLAN_2026-10-02.md` | دليل أو أدلة تحقق وتسليم | `355225097fc72fa574d13b02512bdc6c3d4e9ee0e3235cc1eb66fd5129caf5e0` |
| `package.json` | R14 · توافق البناء والتشغيل | `3475592916479f1f4df524c7caeae93d85567ce630e26fb5fac71d1e876c7de6` |
| `scripts/bootstrap-empty-database.mjs` | R0 · تجهيز أو ترقية أو تحقق من المخطط | `3184c9cb0972d44c632b697da6082e68000166d970057ebe1493d46b641e17ee` |
| `scripts/ci/prepare-test-database.mjs` | R0 · تجهيز أو ترقية أو تحقق من المخطط | `d7094718d0ec97f94d147c883a61ac510c6b164d43a952d3299cad4e08411cbb` |
| `scripts/verify-schema-completeness.mts` | R0 · تجهيز أو ترقية أو تحقق من المخطط | `f740e1acc8bddac35038d5d00bd7dc1e6f748023663c3b3ba584803c5820ef79` |
| `server/accessoriesRouter.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `d0626ef1a6c36cd44094cf546e16f4fea844915761c040f1679fabd5f3ef5c70` |
| `server/accountingAccuracyFixes.contract.test.ts` | توافق عقود الاختبار ومحاكياتها | `4dffe3ac7e869e6f149a982c0d985fe1e9dcd090b23ebbe07241f5e77021083a` |
| `server/accountingIntegrityRepairs.caller.test.ts` | توافق عقود الاختبار ومحاكياتها | `ea65f591cc181bd4505605883610bc2d838328398a0a07fea388701e45b0f688` |
| `server/accountingItemCategoryRouter.test.ts` | توافق عقود الاختبار ومحاكياتها | `bc21d205086c7f6491efff39d4fe6e0d626606b862c4f7365e50226e8747f34d` |
| `server/accountingRouter.ts` | الإغلاق وإعادة الفتح والتقارير | `949f876410536528fd9ee46346d354cfc400095ce9ec42cad30852f8013c9da5` |
| `server/auditLogGroupedSql.test.ts` | توافق عقود الاختبار ومحاكياتها | `86d89bd031833025e368a56dbacccdb534e83488bba2ed7dfc0fa81928172da5` |
| `server/backupClearGuard.mysql.test.ts` | توافق عقود الاختبار ومحاكياتها | `f6149816d9992c597082e5062bb4490ef2300be4644137097e9f96ccd798e164` |
| `server/backupTenantBatch8.caller.test.ts` | توافق عقود الاختبار ومحاكياتها | `a93655ee1815554c291302f59f9ee3fc1d14396ba68b1f29552d736930f4bd94` |
| `server/brandLogoContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `4e911de6f7b68d4f853834cab7df9d79ddeab82b53461a5df37b4ab34dd2f783` |
| `server/cashRegisterRouter.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `a1b2cc5f0659d820fa9efd34dbfc33e7a5baa912581e4757048f41d53fbc9b70` |
| `server/customerPurchaseRouter.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `c9e831c1416fb2651b17b31532c44c23ada39943828d1ce9ebce1f637b4ed561` |
| `server/customerSaleIdentity.caller.test.ts` | توافق عقود الاختبار ومحاكياتها | `feec1178ff35c2c802aa4facd539ebefa34645a049a48d5fd90a9261174a0998` |
| `server/dailyMoneyReport.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `e5e102bb67e03d053fa1050f97b5e88384e755efe4adaba496553c06b2aa2893` |
| `server/db.ts` | توقيت اتصالات قاعدة البيانات | `222e42fd85ea43759b17c89c2ae48bdf38937157ccb5d213942ad8dc7c326b7a` |
| `server/debtRouter.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `1c5892f242cc6c3f543a413a616ff496618643b7546bcc02175c97787528211c` |
| `server/deliveryRouter.ts` | أرصدة الناقل والتسوية باتجاهين | `6339fb8ccf79e01ec72fe75abe7834d290ff03e795e89b528437586508eed38f` |
| `server/deploymentConfig.test.ts` | توافق عقود الاختبار ومحاكياتها | `655d87cea9e73512622f25cb5ae2e486a2cb258d9c7dabaf2fac09882635337d` |
| `server/designPass4Contract.test.ts` | توافق عقود الاختبار ومحاكياتها | `1c848bab99189c3ffe644afcab16011c7565e24e9ec49b0906bf6f9938fca894` |
| `server/employeeManagementUiContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `3ac925c2bffc9cf254c5609c439345d55cdc51f8473788b7860320a51c835425` |
| `server/employeePermissionsDialog.browser.test.ts` | توافق عقود الاختبار ومحاكياتها | `d0a9c80e106f16c742215e27b0b016b30583f945aed4401f9c2ae82afa53c51d` |
| `server/hrRouter.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `ba53029a5b4fef716f23b72a92e621352a646056cca8612ab34118c2d9896765` |
| `server/installmentsFinancialIntegrity.caller.test.ts` | توافق عقود الاختبار ومحاكياتها | `f783a8f9a4297ae22e0e16945de385b6652f7aaea8c186eb80070835dc42f7ff` |
| `server/installmentsInlineRouter.ts` | مدد الأقساط والدفعات والقفل وإنهاء العقد | `e9ee508ac85ccc3ab95ea4f08316c0bc2dc294c7582c5c0c6b007c3c0c8e336d` |
| `server/internalUxPerformanceContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `5bce5868cebbd37c52c2a8e0ea92e1679a3ee5c5b7e67624a2d1e69dd79b4454` |
| `server/inventoryRouter.ts` | ترقيم البدائل والبحث | `b08a3a7ccc294675926a46d0d4fda3e2242ef57ab21e1668dee588aed3ff1ec3` |
| `server/landingBrandThemeContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `4a8707171e26a349e7bd82261bd8d0d1d63cd650ce03e3a3d5a4ce6d74dc90a7` |
| `server/landingCtaAndHero.test.ts` | توافق عقود الاختبار ومحاكياتها | `cd87bde021d336599c5ec132d2d55eaa391bf3d1cb3f30a0635dcaf508bcced5` |
| `server/launcherIosArtworkContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `da4fb0aee3e03d27b4a6fcc4dbd649e2481ba7ac4a52f06ecafc8d09129617fc` |
| `server/loginPerformanceContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `82e14ef5dfdeeb330330a819a3ed82008a0a175cfd0ab498cd7b8ea23aa1ae6c` |
| `server/logoHoverTrialBannerContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `58b25d02c6eeb3814e5e18b248c93ae622db709abd98f8ec140e0934a06d6df1` |
| `server/nav20261210-public.test.ts` | توافق عقود الاختبار ومحاكياتها | `8ade49c0c1f4efe788a29fa10a22b433954b18b2393525ea8256af6478b09ff9` |
| `server/nav20261210-sale.test.ts` | توافق عقود الاختبار ومحاكياتها | `358becf3a4bff58a6772183012c7ede47023dd4ec96c2a90c826fc85de621c1b` |
| `server/operationsHealth.test.ts` | توافق عقود الاختبار ومحاكياتها | `248cf58b6dff100560e480301457810effa0cc5904d62836f926493f44924477` |
| `server/pearl-01-workspace.test.ts` | توافق عقود الاختبار ومحاكياتها | `2c63f99e7b50620a2f82a85dec02c70f00c35954eb3d16562865cd09a1d2b114` |
| `server/pearl-02-sales.test.ts` | توافق عقود الاختبار ومحاكياتها | `d383fbe0c46f09b47aa77dbe22f7a5300efaaf3d64ab668d85f2cd93998ae10d` |
| `server/pearl-08-debts.test.ts` | توافق عقود الاختبار ومحاكياتها | `af576ed42163e15f41a97318c79ff21ea9d082856a0454d02c7d99a73f82d5c6` |
| `server/pearl-09-statements.test.ts` | توافق عقود الاختبار ومحاكياتها | `6363e9456e37a99cff676c7c289592cab348fc2806a7e6b2ee7b845ec60e816d` |
| `server/pearl-10-hr.test.ts` | توافق عقود الاختبار ومحاكياتها | `3a8be5441880638f84e1acde45bb3f2f879bb0c25f8faef0762c513ffc995b48` |
| `server/pearl-11-branch.test.ts` | توافق عقود الاختبار ومحاكياتها | `b3eb5d9bc22e333eaece124651bdd600e5b220b7f53c3827977e47865c71e78f` |
| `server/pearlFoundation.test.ts` | توافق عقود الاختبار ومحاكياتها | `c005189098c2ce7257e463bc5f6a8f84c7f9783da9cb21a809188bd41e74d013` |
| `server/permissionFix-editor.browser.test.ts` | توافق عقود الاختبار ومحاكياتها | `81a9497b8e7cec2f8cd1733cea1c80616192741f30fd1d96863ce96ce67b6dda` |
| `server/publicBrandRefreshContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `15bbc76eceeb61d09db22c92aa85f0ab776e5243b9b6d92280da0bb9eb13c9d1` |
| `server/publicHeaderMinimalUnderlineContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `6721fc736b380af18164dc2247d0aff02136aca573479a4eea50b226cefec505` |
| `server/publicPricingRetirement.test.ts` | توافق عقود الاختبار ومحاكياتها | `1d183d5b61a7ce495d2912c514651f74e1923705b3654b5bb428f8ab0e1c4900` |
| `server/publicSubscriptionContentRemoval.test.ts` | توافق عقود الاختبار ومحاكياتها | `39f44b31044bb00d361a4627ce3741a940a07a1f22504970df1883936d0ec438` |
| `server/publicTrialCopy.test.ts` | توافق عقود الاختبار ومحاكياتها | `2b3f088f03cdd24b69d9c79308e49cf39116a656ded9b79e3ccaf1f11826c37f` |
| `server/receivablePolicy.test.ts` | توافق عقود الاختبار ومحاكياتها | `979dfeef12363ff959628daad4e9510b9a42b1bf89ce87d59b32865ddfe9258a` |
| `server/receivablePolicy.ts` | قراءة التواريخ التاريخية المعيبة دون فقد الرصيد | `08873d4593bc02e8c50766d87e7383a09820bd150d4361984e5bfdb6cc174581` |
| `server/reportsPurchasePayment.review.mysql.test.ts` | توافق عقود الاختبار ومحاكياتها | `260828d13b06e13168edf85af35a8f0f814df02ace16c0194764e94ae4b3a1c7` |
| `server/reportsPurchasePayment.review.test.ts` | توافق عقود الاختبار ومحاكياتها | `e2b6974d7f732ba28d924bb93ea68247e8e395a2a2e77f8bcf21936455fabc4e` |
| `server/reportsRouter.mysql.test.ts` | توافق عقود الاختبار ومحاكياتها | `b317c00da0b4694200796cb58078eb691fc927f16237d666f448c464ee9bb9e2` |
| `server/reportsRouter.ts` | الوقائع التاريخية والتسويات والأرباح | `619cb4ef28c86b1ef8dc60070d942e1ddbc4249e3ff1a9d4f422c8049d1a95ce` |
| `server/returnsAtomic.caller.test.ts` | توافق عقود الاختبار ومحاكياتها | `0267cff45e1a107ff4bad6240512b80a34e881362c7d7fef0ffd80b2e9f93e6c` |
| `server/returnsRouter.ts` | استحقاق الرد والتسويات والمخزون | `f6d751ebb8d22cedf189bccab4494e924e7ade31890039c0a51c4ebee154da58` |
| `server/review18_10.test.ts` | توافق عقود الاختبار ومحاكياتها | `e00756f716cbd8549135ea842d966b011253bbdcebcbaabcc9578fe901dac2d6` |
| `server/saleVoidArchiveContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `d0abb9cc0b007def7f9a1f840fdbc67293e0492c66665e8766cd0a3ed40a61a5` |
| `server/salesIntegration.caller.test.ts` | توافق عقود الاختبار ومحاكياتها | `2761037383c2bf7a2ebb0ef0a4d776bb87d2c5740fd58498729816c2b6aa53d5` |
| `server/salesRegisterQuery1218.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `1b6db2991fde4659a72ca8265f181a8a2efbc470ed89f4a8a0725a3931550fd2` |
| `server/salesRouter.ts` | إلغاء البيع وشروطه وتكراره، ملخص الدفع والذمم | `8e50b6ba66aa43c82be400b3b98fe36ec9be7113142483a81f0238c19cf480cd` |
| `server/scheduledNotificationCheck.ts` | حماية تنبيهات العقود المسددة | `e7b98c228bf6f84b8d1cc44f3afa2e0e90519739eec69d90a291b20a3cccaef6` |
| `server/schemaCompleteness.ts` | R0 · تجهيز أو ترقية أو تحقق من المخطط | `2b93216e42a592dd940f1a9122cbcbd39648e13ddc8f7770a9e8ec090e649661` |
| `server/schemas.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `55c5599f5e4b71222c22c5cb5a59899c73d981728d9d40967edbcbf7c6e0a008` |
| `server/securityLogInsightUi.test.ts` | توافق عقود الاختبار ومحاكياتها | `3409fa46f623a0a0793a90642cf743cc90a50450e7fa5868b8514fd0572c41ac` |
| `server/sessionExpiry.test.ts` | توافق عقود الاختبار ومحاكياتها | `d6b9e7300237f318e559c0119e42d30e657c155580af10429fb28a85cd1096ef` |
| `server/superAdminPanelContract.test.ts` | توافق عقود الاختبار ومحاكياتها | `6b1fe07fde5244852efd4fd1e5b42786439e8f0a914a3d1bb5ea6c93b189f1c6` |
| `server/supplierRouter.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `72d1653efeb11e28a4726ee881d5f67ebb9fe31ce04ade394ebce67ebf1cc8e3` |
| `server/warrantyRouter.ts` | التحقق من المدخلات والتواريخ أو التسويات المالية | `5b22c5a7e79111fb676b0b04dbe440c37d60f21f0d64a60522746def6d12271b` |
| `server/workspaceQuiet.browser.test.ts` | توافق عقود الاختبار ومحاكياتها | `eddf8254f075750ed1ca265fc4a07c71d3fdc7a695c1d6de648cd9acf2f8c0fc` |
| `server/workspaceV10-launcher-design.test.ts` | توافق عقود الاختبار ومحاكياتها | `9a3b7aa14f7b26f61aa43ccaf0b242cc6780f9f5008c27b44ca5be3a1992cb3d` |
| `server/workspaceV11-responsive.test.ts` | توافق عقود الاختبار ومحاكياتها | `75a30ba9345772f76f58650bd05bbbe45ef18b0f0268ae48f788c32093b2ea6c` |
| `server/workspaceV12-launcher-alignment.test.ts` | توافق عقود الاختبار ومحاكياتها | `1b116be387cd70bb4580101fae2b6b01b09b67740a0b2acce97d86dca3eae549` |
| `server/workspaceV13-launcher-compact-css.test.ts` | توافق عقود الاختبار ومحاكياتها | `611746db01828773ef20a8089ffc0f7b0dc7c4849c88409ec124a2549b273a74` |
| `server/workspaceV15-theme-persistence.test.ts` | توافق عقود الاختبار ومحاكياتها | `47386564110b6135193ca471dee6dc923425bb96bc998303461eca221ee14490` |
| `server/workspaceV7.browser.test.ts` | توافق عقود الاختبار ومحاكياتها | `bd082d40480b46172f587f11095718ff013f34fe5cdafad17b29f93cad11b565` |
| `server/workspaceV8-About.test.ts` | توافق عقود الاختبار ومحاكياتها | `8b920c95c2cc99c4d223e61b561fd85d9a6be6a8374dd29c8eb5d99970f11fe5` |
| `server/workspaceV8-AgentDashboard.test.ts` | توافق عقود الاختبار ومحاكياتها | `105a568d50ed64ad1979307791355ffec0eb3bca8247eebd0f057a59fafa298a` |
| `server/workspaceV8-HRManagement.test.ts` | توافق عقود الاختبار ومحاكياتها | `8d04c79cd6f290669623eea36082d4fde8b37dd6f6727df26aeb04f14246d033` |
| `server/workspaceV8-Installments.test.ts` | توافق عقود الاختبار ومحاكياتها | `6fc4a8b467bb400d4de048a9ac290149f76e80bc45e21902017774d5f1bf9c8f` |
| `server/workspaceV8-Loyalty.test.ts` | توافق عقود الاختبار ومحاكياتها | `1e640161c386bb7c2931bc5f9438f723ef88c8a756547aa45f8ccf52c19b10f2` |
| `server/workspaceV8-NewSale.test.ts` | توافق عقود الاختبار ومحاكياتها | `b7925fba637a504f90df2b7a12677f5b5fa04878af8ed93ef1b2e93fed88be63` |
| `server/workspaceV8-Privacy.test.ts` | توافق عقود الاختبار ومحاكياتها | `f06204b8a6e1bff7fadc91392b9db08acb98167aa6fc5d67a7607b25e0c0e416` |
| `server/workspaceV8-SharedSystem.test.ts` | توافق عقود الاختبار ومحاكياتها | `a690f42f8caad0b657f6358807e8dae50f47eaf16f9f0e1aa6b05193f980608b` |
| `server/workspaceV8-integration-contracts.test.ts` | توافق عقود الاختبار ومحاكياتها | `90391d06d1b262d9f8f8ce0fe4f904651ef1e9f7c954d55bba92b279241f76e3` |
| `shared/businessDate.ts` | توقيت بغداد أو حدود التقارير والحسابات المشتركة | `e20404c7607071653e4a5e3202c12538fb7f446ad880ca2aed9ece52d8697337` |
| `shared/dailyMoney.ts` | توقيت بغداد أو حدود التقارير والحسابات المشتركة | `f635948b96ec4c958369b36d530bb80c2d374321d4aa80f4c52d4db74f85e283` |
| `shared/financialRange.ts` | توقيت بغداد أو حدود التقارير والحسابات المشتركة | `f0e1f72752f856e80636247fc7177b0bce79e623422980ca73ac4430838ed556` |
| `shared/financialStatementCalculations.ts` | توقيت بغداد أو حدود التقارير والحسابات المشتركة | `0a35fee8ce6991a38b7274792bcbdaf6c50a3ee67d990b7f3f37c7b41ee40972` |
| `vite.config.ts` | R14 · توافق البناء والتشغيل | `eca319723ff5dfe8844468339ce7bb80b9cc91fbca213e2acbf85798bd164c28` |

## ملفات مضافة

| المسار | الغرض | بصمة النسخة الجديدة |
|---|---|---|
| `CHANGELOG.md` | دليل أو أدلة تحقق وتسليم | `d8bbb65db4edf70527ca6deb2b8f64e79c9fd831ccf034254693f179522aa97a` |
| `client/src/lib/saleReturnQuantity.ts` | الكمية المتاحة للرد | `fdec720b545ef6df45250d605df6650fdd8df3c264de1e4b764eb490d5bcd9fe` |
| `deploy/compatibility/r0_core_profiles_20261218.sql` | R0 · SQL إضافي مثبت بالبصمة | `f6c91a288b51e8dc04e8f6b6a75eb65183491ccd76a792f772d8422cdaa6beb9` |
| `deploy/compatibility/r0_customer_directory_20261218.sql` | R0 · SQL إضافي مثبت بالبصمة | `7f9410dca20b1c83e22f5b8674066d0c94145e6ae1c5b4dae286cc3e90d09c05` |
| `deploy/compatibility/r0_customer_workflow_20261218.sql` | R0 · SQL إضافي مثبت بالبصمة | `10209ecf9ee00cb871285696e58a0d5e7127a2c953930d27c07f45cda3b8d459` |
| `deploy/compatibility/r0_delegation_20261218.sql` | R0 · SQL إضافي مثبت بالبصمة | `e138eaeff283c8b38dd3b74d5db7e3fd1b10a5399cbc32df76d2461e1e2b6523` |
| `deploy/compatibility/r0_plan_approvals_20261218.sql` | R0 · SQL إضافي مثبت بالبصمة | `ab11722a5fe0a2ac8aced432238d821411f7380812a588a761c42867be8f8cff` |
| `deploy/compatibility/r0_renewals_20261218.sql` | R0 · SQL إضافي مثبت بالبصمة | `0b67e84b2434fbb7427b98fc77102b2896a4a2c937ce6bb7cc5473d956e93e07` |
| `deploy/compatibility/r0_settlements_20261218.sql` | R0 · SQL إضافي مثبت بالبصمة | `5d55f49327a490a59e2f89e39ae2b23104480e02be5d2d2b26b348ddc39a69e1` |
| `docs/R0_SCHEMA_UPGRADE_AND_ROLLBACK.md` | دليل أو أدلة تحقق وتسليم | `e4b83b2d14ee36b5b792765049aa2d18a746714b2b20e8fdb26da27622379dc9` |
| `docs/RC_FILES.md` | دليل أو أدلة تحقق وتسليم | `—` |
| `docs/RC_REPORT_AR.md` | دليل أو أدلة تحقق وتسليم | `0decd36fa38e750911f3c0e79c79b9cb501bb9f9c5f1849e097075d9e25a3a53` |
| `docs/RC_RUNBOOK_AR.md` | دليل أو أدلة تحقق وتسليم | `a6755f28173e515cf163b99f3ad80b5785c7a6dc08b15ef20392672c28ee1631` |
| `docs/RC_TESTS.md` | دليل أو أدلة تحقق وتسليم | `494087cba21f58c0315aeffdf2417a41b7508ef5d319ed49d7316a99a3cb047e` |
| `scripts/rc-sales-browser.py` | مختبر مصالحة معزول | `feab5481cca513d9db1859c825047aceeddba10db5207372fc5d8251d9a24f04` |
| `scripts/reference/generate-r0-schema.mts` | R0 · تجهيز أو ترقية أو تحقق من المخطط | `c6b8793300848f3883f6c007fe22297bfd722105520d0dee803a23db79e8907f` |
| `scripts/schema-features.d.mts` | R0 · تجهيز أو ترقية أو تحقق من المخطط | `9b7fcf48512d02d6b79009327556a74b0f55384fcffe339ff1bc2c675e889e90` |
| `scripts/schema-features.mjs` | R0 · تجهيز أو ترقية أو تحقق من المخطط | `970272e3a89a1c292e6b6453048d301a23ef56451faef6531f42ed1995ab8927` |
| `scripts/upgrade-r0-schema.mts` | R0 · تجهيز أو ترقية أو تحقق من المخطط | `5263ce57acafed48554ea83c2466fe76fbfc8dc49657d89ce713a9058f4294b8` |
| `server/R0.rc.test.ts` | اختبارات تصحيح مخصصة | `8fb257f5f9ced28dd7424967e69debfbe12a39c0b82a795b71770bf34ecc3b6d` |
| `server/R1.rc.test.ts` | اختبارات تصحيح مخصصة | `0fb6b9819759fbd8bbbd0c2054161a5cbd8d46e15ed9ff8433aa854cf67ae99b` |
| `server/R1.ui.rc.test.ts` | اختبارات تصحيح مخصصة | `2c050f6548f0143fa1744e9da7a6bdd8f82df55e2e94664ce7c18de31759191f` |
| `server/R10.rc.test.ts` | اختبارات تصحيح مخصصة | `650132374380193711c03040d279174b808c6803c1815c7e1e88df100e979c6c` |
| `server/R11.rc.test.ts` | اختبارات تصحيح مخصصة | `ac951f64b2044b7b94456519df18ec804723989d2125ce415623fd2d7e276bc8` |
| `server/R11.timezoneQueries.rc.test.ts` | اختبارات تصحيح مخصصة | `70188d55b8929bd5b80dec4aa3034fed4b521549d7f2de65de1d5897fd4c5a6d` |
| `server/R12.rc.test.ts` | اختبارات تصحيح مخصصة | `fbec607471b95dd82e494eee3da33fa221a9ee82ced2b3d681e8ef540a942161` |
| `server/R13.rc.test.ts` | اختبارات تصحيح مخصصة | `6d902f0b6ac4572fd28efcacf356408f6e3417ca5f5280b8d4f7308836f2c02d` |
| `server/R13.ui.rc.test.ts` | اختبارات تصحيح مخصصة | `b81a4b5dbcc94757d83b6bc9b70f4392d8a028ba9157765d604722a7f0e9d442` |
| `server/R14.rc.test.ts` | اختبارات تصحيح مخصصة | `43658306e20dc4ed5b0b6c89f872a18f8e11740990f7e40c68b1e6e477fda26b` |
| `server/R2.rc.test.ts` | اختبارات تصحيح مخصصة | `76eba117641d38a8e416ea2dc7e8ec1adadecc0f8ce56d21bc0191d03aa3eac7` |
| `server/R3.rc.test.ts` | اختبارات تصحيح مخصصة | `f46057ac13982e5054e68c297c64da353358ef04e747fe7fd951a542ca14a849` |
| `server/R4.rc.test.ts` | اختبارات تصحيح مخصصة | `81db775ff6a3f43c5ea6fac7de0183524051e8456dfa2a83a47f364af11e8207` |
| `server/R5.rc.test.ts` | اختبارات تصحيح مخصصة | `8e53f940cc781ca425fe850808b85eecdd221248c895b90b9711bd88bf1a7cb0` |
| `server/R6.client.rc.test.ts` | اختبارات تصحيح مخصصة | `ab4cd6bb7a485a67f4793a78f895409e898f584b17bd79da5e0b1be9851ad85a` |
| `server/R6.rc.test.ts` | اختبارات تصحيح مخصصة | `d9519059b0274dddeb0dd20d0ca5afaf3917b24768d4f4190db93212d9108ca7` |
| `server/R7.rc.test.ts` | اختبارات تصحيح مخصصة | `5359d9979d2d7949e7aca9207e66168ef3102810eb837319191a3872beeef189` |
| `server/R7.statements.rc.test.ts` | اختبارات تصحيح مخصصة | `3b3078543f696c742e6df9c4536593775b6559d0d9c54403a37d766dacc7d6e9` |
| `server/R7.ui.rc.test.ts` | اختبارات تصحيح مخصصة | `4e27c45dcc88ab92dd8c61462fce87d145cce3742946851dce5a5f1ec81e2286` |
| `server/R8.rc.test.ts` | اختبارات تصحيح مخصصة | `6c7c71b0838b5c13f9b3e8316f32df186c0329e345733c60734b53c422b32c5b` |
| `server/R9.rc.test.ts` | اختبارات تصحيح مخصصة | `a4e4f2f3ee665c161fe1b32c547cf106af6735ddf97b6619a3445d8410184085` |
| `server/accountingHistoryGuard.ts` | قفل المتجر وإقفال الفترة | `0edb1ef80d38b59b32b52721e3c9e865a7f23852974a260c9f69166f4e396e93` |
| `server/deliveryCount.ts` | سجل الإرجاعات وعدّ الشحنات | `0e6beb05567cf7f10d2db74148147de29b9132dcd8f98060eb664f783a7f92be` |
| `server/fixtures/brand/publicHarness.ts` | بيانات ووسائل اختبار، لا تدخل تشغيل النظام | `e8f88b5016039ccf114281c453f55a839e586190466f01503a7411bc050bea32` |
| `server/fixtures/css/sourceBehavior.ts` | بيانات ووسائل اختبار، لا تدخل تشغيل النظام | `670008f56fb0218524f316c4c7b047379f43c83ca2a10a410ff8a02beb990a4d` |
| `server/fixtures/history/public-retirement-2dd47b5b43944d021f1d02789f69da726e98ffc8/Terms.tsx.txt` | بيانات ووسائل اختبار، لا تدخل تشغيل النظام | `e7bc8e9644ba28fc088650c7be681b4f8e86a288e9fe9da36804d9eb4bcbdbb6` |
| `server/fixtures/history/public-retirement-2dd47b5b43944d021f1d02789f69da726e98ffc8/client-index.html.txt` | بيانات ووسائل اختبار، لا تدخل تشغيل النظام | `cafefc0e9dafca1297a5cac8679deadd71f88b8949b5e737f561a5d35ae6a2b3` |
| `server/fixtures/history/public-retirement-2dd47b5b43944d021f1d02789f69da726e98ffc8/server-index.ts.txt` | بيانات ووسائل اختبار، لا تدخل تشغيل النظام | `00077e2caeb7adc20478204562f1ed13c7c6568a71431b15f13658d7feb0b75b` |
| `server/fixtures/history/public-retirement-2dd47b5b43944d021f1d02789f69da726e98ffc8/sitemap.xml.txt` | بيانات ووسائل اختبار، لا تدخل تشغيل النظام | `4381c1645ef74b70eb1422bdc76d2c9357526ba3874b9c9001ff81e6ccd818ab` |
| `server/fixtures/history/public-trial-7ae19a8dc3ae4a28170dbfa165d4823dc815f8bd/client-index.html.txt` | بيانات ووسائل اختبار، لا تدخل تشغيل النظام | `3d80e85ee29be4e8227ca9b35b14217dfee915ec80051430785ee04fecdc206c` |
| `server/fixtures/hr/reviewedPresentationContracts.ts` | بيانات ووسائل اختبار، لا تدخل تشغيل النظام | `154095ab75ff407aa74de05d0afdf13464f088dc11f0a8a0e1fb1a3ca734c40f` |
| `server/fixtures/public/privacy-reviewed-7f15435.json` | بيانات ووسائل اختبار، لا تدخل تشغيل النظام | `0295ecfe674d13f904da75c2ff7cccec653f9ba52fda0875f39e08602f0fed20` |
| `server/historicalProductReport.ts` | تقارير حركة الأصناف حسب التاريخ | `b79bfcbc8deea799374c1e01ccde60e1ea04ed0365234dd1527adb65fa735bdd` |
| `server/rcFinance.lab.ts` | مختبر مصالحة معزول | `b05d7e7fb9bda1e9893a0388bc6862a26b4baea47d1998f69396c3fda248910f` |
| `server/replacementInventory.ts` | حارس أهلية البديل | `19b2aa937e071fa7ee8f8b2772649e69a5059961d0824b107f6595a7f352aad1` |
| `server/returnFinancialState.ts` | تسويات الدفعات وربطها بالسجل | `2ee807d913c3281a0a7aafff92c1b950987554606671d403d8e8f6933437805b` |
| `shared/databaseTimestamp.ts` | توقيت بغداد أو حدود التقارير والحسابات المشتركة | `2236be41f1a98751afe72b15391c299bb4fde7006a701ee6c42539db9eb24ef1` |
| `shared/installmentPaymentSuggestion.ts` | المبلغ المقترح لكل عملة | `39378e69094e9ea41486014c9f3a4602a603890823eb84c8e29c5dc08ae19027` |
| `shared/returnEligibility.ts` | توزيع خصم IQD وتتبع السلسلة | `916bfcf7cdf6ae76b6e0d72c5ce3449448bac4fd1f53567715da3d372dddbae4` |
| `vitest.rc.config.ts` | مختبر مصالحة معزول | `94599e411f58eb9c7d60e59436253b6f9e5f45512e89c90abeb196fca651f524` |
