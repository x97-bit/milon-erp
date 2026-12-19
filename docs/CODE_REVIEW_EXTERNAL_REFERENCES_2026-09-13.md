# المراجع الخارجية لمراجعة Milon

## OWASP — Session Management Cheat Sheet

الرابط: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html

النقاط المستخدمة: الجلسة تربط المصادقة بصلاحيات الوصول لكل طلب؛ يجب تجديد معرّف الجلسة بعد تغيّر مستوى الصلاحية، ودعم انتهاء تلقائي ومطلق وتجديد دوري، وتسجيل دورة حياة الجلسة. توصي OWASP باستخدام cookies كآلية الجلسة الأساسية، وخصائص Secure وHttpOnly وSameSite، وتؤكد أن الرمز يصبح مؤقتاً مكافئاً لقوة بيانات المصادقة.

## W3C — Web Content Accessibility Guidelines (WCAG) 2.2

الرابط: https://www.w3.org/TR/WCAG22/

النقاط المستخدمة: WCAG 2.2 هو معيار W3C الموصى به، ويغطي قابلية الإدراك والتشغيل والفهم والمتانة. من معايير المستوى AA ذات الصلة: التباين الأدنى للنص، عدم حجب التركيز، وحجم هدف المؤشر الأدنى؛ كما يتطلب اسماً قابلاً للوصول للعناصر غير النصية التفاعلية.

## web.dev — Code-split JavaScript

الرابط: https://web.dev/learn/performance/code-split-javascript

النقاط المستخدمة: تحميل JavaScript كبير يؤثر في سرعة الصفحة والاستجابة؛ تقسيم الكود وتأجيل ما لا تحتاجه الصفحة يقللان parsing/execution عند البدء. يوضح المصدر أن `React.lazy` يعتمد على dynamic `import()`، ويوصي باستخدام أدوات Coverage وLighthouse لتحديد الكود غير المستخدم والمرشح للتقسيم.
