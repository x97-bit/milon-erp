# فروق مصدر RC2 مقارنةً بمرشح RC1

أُبقيت جميع مسارات RC1 البالغ عددها 2,228. عُدّل 9 وأضيف 15. إجمالي الملفات 2,243. يتغير اسم المجلد الأعلى فقط. البصمات للمحتوى، ويُستثنى الفهرس نفسه من بصمة ذاته.

بصمة SHA-256 لأرشيف RC1: `137884cfa61369b0b1336f2fd38e1bde0fc6182badacb9c73dbcdc69496e71ba`.

للمقارنة مع الأساس 7f15435، راجع `RC_FILES.md` ثم طبّق الفروق الآتية. لا توجد تغييرات RC2 في SQL أو ملفات التبعيات أو شيفرة الخادم التنفيذية.

## الملفات المعدلة

| المسار | الغرض | SHA-256 |
|---|---|---|
| `CHANGELOG.md` | تغييرات RC2 | `1f8274c5b2e14df70450232b1c080012f5bcd7ebd9cb3b4c06e99fa06e68a9b6` |
| `client/src/styles/pure-public.css` | إصلاح طلاء الهيدر والتركيز والتباين في قائمة الهاتف | `d784a4ae2241329ff3cdfed3cf9783701403e972b4c668916d83b7f90ef3a458` |
| `docs/RC_FILES.md` | تعريف التقرير السابق على أنه أرشيف RC1 | `1a95ad24e1f5a0a3d3d956e78cad4ad96af2d13db0252a590df581187d040816` |
| `docs/RC_REPORT_AR.md` | تعريف التقرير السابق على أنه أرشيف RC1 | `e9f32a131febc912117015b48799058c3ce4adc1b11dc23970b65d35aa1678b6` |
| `docs/RC_TESTS.md` | تعريف التقرير السابق على أنه أرشيف RC1 | `d6723f89d60203e3cf5b8c6e8b2f338c8310f8bbb65bdc5bd6b8b7d460ec5195` |
| `server/internalUxPerformanceContract.test.ts` | مقارنة زر الرجوع السابق والحالي واختصارات القسم والصلاحيات | `70509ba995686e4f83d130dc1150cf521193c32c7e32f8401675fb0058d86b8e` |
| `server/launcherIosArtworkContract.test.ts` | مطابقة ملفات المشغّل للإصدارين دون استبدال البصمات | `2e7a1b036315198a05ac0ad1223687feac1383655e9d776f970f13bf872808ea` |
| `server/publicHeaderMinimalUnderlineContract.test.ts` | مقارنة بصمتي الهوية والهيدر والتحقق من الروابط واللغات | `381c50b03a24d51bc3c3bd9ca2893fce6a3be59f4a9762c405e9950fa0651ebb` |
| `server/workspaceV8-integration-contracts.test.ts` | التحقق من جميع استدعاءات v7 ومراحل الاختلاف وضوابط الرفض | `e187fdf5586260ede6cebbdb6a3853689a550f2f3c08a31d584959763fa7f5ec` |

## الملفات المضافة

| المسار | الغرض | SHA-256 |
|---|---|---|
| `docs/RC2_AR.md` | نتيجة المختبرات وعوائق النشر وطريقة التكرار | `b2ad07d21f6a1c1d0fcbb5c66104a23d775cb9db33a33eb40da8c80ca6b9541e` |
| `docs/RC2_EVIDENCE.json` | الأعداد ومطابقة الإخفاقات وبصمات البناء وقياسات المتصفح | `9639976cced44b301b052cc74ca8c6f5bf6e0dacfaede8eeceea27e22a4db35f` |
| `docs/RC2_FILES.md` | جرد الفروق مقابل RC1 | `—` |
| `scripts/rc2-header-browser.py` | اختبار الهيدر المحلي على Chromium | `33f8a965d0a9954ed672af6433f9aba99d6be09bdb11b3f2f34f7207b2bc1af3` |
| `scripts/verify-rc2.mjs` | أمر تشغيل الفحص المركّز | `bd12bcbb80526b6722287d243445e48f1915970d63389a1191eee350d70211ad` |
| `server/fixtures/rc2/calls.json` | فروق الاستدعاءات المحددة، مفصولة بحسب المرحلة | `1e5ae1b50de0aca616e199c8311ff67ba733e16e98878494d6a755322a95fd2b` |
| `server/fixtures/rc2/lineage.json.txt` | أشجار وفروق نصية تاريخية لإعادة إنشاء البايتات في الذاكرة | `4863c6119f71cd07ac23e9daf0442dbd9f795604ee017ce63f9a1e9db52e20ed` |
| `server/fixtures/rc2/releaseProof.ts` | مطابقة المصدر بشجرة Git والتحقق من بيانات المقارنة | `08620c4f78459d50fb19e1e6583a7da6f66b4f55f4976766b48fa91ee52e8d17` |
| `server/rc2-finance.test.ts` | نماذج المحاسبة والتوصيل والأقساط | `d68586dd33242c21f52e1f99ff48d0abc907721f0aab7b9347750bed0fe71cf0` |
| `server/rc2-header.test.ts` | موارد الهيدر وروابط اللغات | `b7000254ef7a0bc8430939331da586f9e83cc068fc8528aaac2339a082904461` |
| `server/rc2-launcher.test.ts` | المشغّل والوجهات والبحث | `176bd74d0ee08ab607bc22b68893ddd354f84bbc8c9b96302785794c9cded7c9` |
| `server/rc2-lineage.test.ts` | رفض تغيير البايتات والحذف والمراجع غير المطابقة | `95a6f5673b7470787bcfcb8a217c1ef5aae6867f29b25fe093c51d64d11ccdaf` |
| `server/rc2-nav.test.ts` | اختصارات الأقسام والتنقل والصلاحيات | `5ad02136163b942d14a20be3a12e5441165065af7674bf39b997755dab26a980` |
| `server/rc2-return.test.ts` | زر الرجوع والسجل والمسودات | `44ce9e25554e5daa1ca9cc7e6ef7664978634e55f1a702b507d20396dd8ab010` |
| `server/rc2-underline.test.ts` | طبقات CSS والتركيز والحركة ومقاسات العرض | `041d3549a5e555b45fe760a9d96b93876d5233ab8bf4b856d857f224144f71f8` |
