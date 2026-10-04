import { useEffect } from "react";
import { Link, useParams, useLocation } from "wouter";
import { motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Calendar, Clock, Tag, ChevronLeft, Share2, MessageCircle, Send } from "lucide-react";
import { BRAND_LOGO_ABSOLUTE_URL } from "@shared/brand";

/* ═══════════ BLOG DATA ═══════════ */
interface BlogArticle {
  id: string;
  title: string;
  excerpt: string;
  description: string; // SEO meta description
  content: string[];
  date: string;
  readTime: string;
  tags: string[];
  slug: string;
  relatedSlugs: string[];
}

const articles: BlogArticle[] = [
  {
    id: "1",
    title: "أفضل برنامج إدارة محل موبايلات في العراق 2026",
    excerpt: "دليل شامل لاختيار نظام إدارة متجر الموبايل المناسب. تعرّف على المعايير الأساسية والميزات التي يجب أن يوفرها أي برنامج محاسبة لمحلات الموبايل.",
    description: "دليل شامل لاختيار أفضل برنامج إدارة محل موبايلات في العراق 2026. معايير الاختيار، المقارنة، وأهم الميزات المطلوبة.",
    content: [
      "إدارة محل موبايلات في العراق تتطلب نظاماً متكاملاً يغطي جميع جوانب العمل اليومي. من تسجيل المبيعات وتتبع المخزون إلى إدارة الأقساط والصيانة، كل هذه العمليات تحتاج إلى حل تقني موحد.",
      "عند اختيار برنامج إدارة محل موبايلات، هناك عدة معايير أساسية يجب مراعاتها:",
      "أولاً: تتبع IMEI - كل جهاز موبايل له رقم IMEI فريد. النظام الجيد يجب أن يتتبع كل جهاز من لحظة شرائه من المورد حتى بيعه للزبون. هذا يحمي المتجر من السرقة ويسهّل عمليات الضمان.",
      "ثانياً: إدارة الأقساط - كثير من الزبائن في العراق يفضلون الشراء بالأقساط. النظام يجب أن يتتبع الدفعات، يرسل تنبيهات عند التأخر، ويحسب الأرباح بدقة.",
      "ثالثاً: إدارة الصيانة - معظم محلات الموبايل تقدم خدمات صيانة. تتبع حالة كل جهاز، قطع الغيار المستخدمة، وتكاليف الإصلاح أمر ضروري.",
      "رابعاً: التقارير والإحصائيات - معرفة أكثر الأجهزة مبيعاً، أفضل البائعين أداءً، وتحليل الأرباح الشهرية يساعد في اتخاذ قرارات أفضل.",
      "خامساً: سهولة الاستخدام - النظام يجب أن يكون بسيطاً وسريعاً. لا أحد يريد قضاء ساعات في تعلم برنامج معقد.",
      "Milon يوفر كل هذه الميزات وأكثر في منصة واحدة مصممة خصيصاً لسوق الموبايل العراقي. جرّب المنصة مجاناً واكتشف الفرق."
    ],
    date: "2026-07-15",
    readTime: "5 دقائق",
    tags: ["برنامج محاسبة", "إدارة محل موبايلات", "العراق"],
    slug: "best-mobile-shop-management-software-iraq",
    relatedSlugs: ["how-to-manage-mobile-store-inventory", "imei-tracking-system-why-every-mobile-shop-needs-it"]
  },
  {
    id: "2",
    title: "كيف تدير مخزون متجر الموبايل باحترافية",
    excerpt: "تعلّم أفضل الممارسات لإدارة مخزون الأجهزة والإكسسوارات. من تصنيف المنتجات إلى تتبع الكميات وتنبيهات النفاد.",
    description: "أفضل الممارسات لإدارة مخزون متجر الموبايل. تصنيف المنتجات، تتبع IMEI، تنبيهات النفاد، والجرد الدوري.",
    content: [
      "إدارة المخزون هي العمود الفقري لأي متجر موبايل ناجح. المخزون غير المنظم يعني خسائر مالية، زبائن غير راضين، وفرص مبيعات ضائعة.",
      "الخطوة الأولى: تصنيف المنتجات - قسّم مخزونك إلى فئات واضحة: أجهزة جديدة، أجهزة مستعملة، إكسسوارات، قطع غيار. كل فئة لها طريقة تتبع مختلفة.",
      "الخطوة الثانية: تسجيل IMEI لكل جهاز - عند استلام شحنة جديدة من المورد، سجّل رقم IMEI لكل جهاز فوراً. هذا يحميك قانونياً ويسهّل تتبع الضمان.",
      "الخطوة الثالثة: تحديد حد أدنى للمخزون - حدد لكل منتج الحد الأدنى الذي يجب أن لا ينخفض عنه. عندما يصل المخزون لهذا الحد، يجب أن يصلك تنبيه لإعادة الطلب.",
      "الخطوة الرابعة: جرد دوري - حتى مع أفضل الأنظمة، الجرد الدوري ضروري. قارن المخزون الفعلي مع المسجّل في النظام شهرياً على الأقل.",
      "الخطوة الخامسة: تحليل حركة المخزون - تعرّف على المنتجات الأكثر مبيعاً والأقل حركة. هذا يساعدك في اتخاذ قرارات شراء أفضل وتجنب تجميد رأس المال.",
      "مع نظام Milon، كل هذه العمليات تتم تلقائياً. من تنبيهات النفاد إلى تقارير حركة المخزون، كل شيء في متناول يدك."
    ],
    date: "2026-07-10",
    readTime: "4 دقائق",
    tags: ["إدارة المخزون", "تتبع IMEI", "متجر موبايل"],
    slug: "how-to-manage-mobile-store-inventory",
    relatedSlugs: ["imei-tracking-system-why-every-mobile-shop-needs-it", "best-mobile-shop-management-software-iraq"]
  },
  {
    id: "3",
    title: "نظام تتبع IMEI - لماذا يحتاجه كل محل موبايلات",
    excerpt: "اكتشف أهمية تتبع أرقام IMEI في حماية متجرك من السرقة، تسهيل الضمان، وبناء ثقة الزبائن.",
    description: "أهمية نظام تتبع IMEI لمحلات الموبايل. حماية من السرقة، إدارة الضمان، منع الاحتيال، وتتبع سلسلة التوريد.",
    content: [
      "رقم IMEI (International Mobile Equipment Identity) هو الرقم التسلسلي الفريد لكل جهاز موبايل في العالم. تتبع هذا الرقم ليس رفاهية، بل ضرورة لكل محل موبايلات.",
      "الحماية من السرقة: عندما يكون لديك سجل كامل بأرقام IMEI لجميع الأجهزة في متجرك، يمكنك بسهولة إثبات ملكيتك لأي جهاز. في حالة السرقة، يمكنك تقديم هذه السجلات للشرطة.",
      "إدارة الضمان: عندما يعود زبون بجهاز يحتاج صيانة تحت الضمان، يمكنك التحقق فوراً من تاريخ الشراء ومدة الضمان المتبقية عبر رقم IMEI.",
      "منع الاحتيال: بعض الزبائن قد يحاولون إرجاع أجهزة لم يشتروها من متجرك. تتبع IMEI يحميك من هذا النوع من الاحتيال.",
      "تتبع سلسلة التوريد: اعرف من أي مورد جاء كل جهاز، متى وصل، ومتى بيع. هذا يساعدك في تقييم الموردين واختيار الأفضل.",
      "التقارير الذكية: مع تتبع IMEI، يمكنك معرفة أي الماركات والموديلات الأكثر مبيعاً، ومتوسط مدة بقاء كل جهاز في المخزون.",
      "في Milon، تتبع IMEI مدمج في كل عملية - من استلام البضاعة من المورد، مروراً بالمخزون، وحتى البيع والضمان. كل جهاز له سجل كامل يمكنك الوصول إليه بنقرة واحدة."
    ],
    date: "2026-07-05",
    readTime: "4 دقائق",
    tags: ["تتبع IMEI", "حماية المتجر", "الضمان"],
    slug: "imei-tracking-system-why-every-mobile-shop-needs-it",
    relatedSlugs: ["how-to-manage-mobile-store-inventory", "mobile-installment-management-system"]
  },
  {
    id: "4",
    title: "برنامج إدارة الأقساط لمحلات الموبايل - دليل شامل",
    excerpt: "كيف تدير أقساط الزبائن بدون خسائر؟ تعرّف على أفضل الطرق لتتبع الدفعات، إرسال التنبيهات، وحساب الأرباح من البيع بالتقسيط.",
    description: "دليل شامل لإدارة أقساط محلات الموبايل. تتبع الدفعات، تنبيهات التأخر، حساب الأرباح، وتقليل المخاطر.",
    content: [
      "البيع بالتقسيط هو أحد أهم مصادر الدخل لمحلات الموبايل في العراق. لكن بدون نظام إدارة محكم، يمكن أن يتحول من فرصة ربح إلى مصدر خسارة كبيرة.",
      "المشكلة الشائعة: كثير من أصحاب المحلات يعتمدون على دفاتر ورقية أو ملفات إكسل لتتبع الأقساط. هذا يؤدي إلى نسيان مواعيد الدفع، صعوبة حساب المتأخرات، وعدم معرفة الربح الحقيقي.",
      "الحل: نظام إدارة أقساط رقمي يتتبع كل عقد تقسيط من البداية للنهاية. يسجّل المبلغ الكلي، عدد الأقساط، مواعيد الدفع، والمبالغ المدفوعة والمتبقية.",
      "التنبيهات التلقائية: النظام يرسل تنبيهات قبل موعد القسط بيوم أو يومين، وتنبيهات أخرى عند التأخر. هذا يقلل نسبة التأخر بشكل كبير.",
      "حساب الأرباح: عندما تبيع جهاز بـ 500 ألف دينار نقداً أو 600 ألف بالتقسيط، النظام يحسب لك الربح الفعلي من كل طريقة بيع، مع احتساب تكلفة رأس المال المجمّد.",
      "تقييم المخاطر: النظام يعطيك نظرة شاملة على إجمالي المبالغ المستحقة، نسبة التأخر، والزبائن الأكثر التزاماً. هذا يساعدك في اتخاذ قرارات أفضل حول من تقسّط له ومن لا.",
      "الضمانات: سجّل ضمانات كل عقد (هوية الزبون، كفيل، شيكات) في النظام. عند الحاجة، كل المعلومات متاحة فوراً.",
      "في Milon، نظام الأقساط مدمج مع المبيعات والمخزون. عند بيع جهاز بالتقسيط، يتم تحديث المخزون تلقائياً وإنشاء جدول أقساط مع تنبيهات آلية."
    ],
    date: "2026-07-12",
    readTime: "5 دقائق",
    tags: ["إدارة الأقساط", "بيع بالتقسيط", "محل موبايل"],
    slug: "mobile-installment-management-system",
    relatedSlugs: ["best-mobile-shop-management-software-iraq", "mobile-shop-profit-calculation"]
  },
  {
    id: "5",
    title: "برنامج إدارة مركز صيانة الموبايل - من الاستلام للتسليم",
    excerpt: "كيف تنظّم ورشة صيانة الموبايل؟ من استلام الجهاز وتشخيص العطل إلى إشعار الزبون وتسليم الجهاز. دليل عملي لأصحاب مراكز الصيانة.",
    description: "دليل عملي لإدارة مركز صيانة الموبايل. استلام الأجهزة، تتبع الحالة، إشعار الزبائن، وحساب تكاليف الإصلاح.",
    content: [
      "إدارة مركز صيانة الموبايل تختلف عن إدارة المبيعات. هنا تتعامل مع أجهزة الزبائن، ولكل جهاز قصة مختلفة وعطل مختلف. التنظيم هو مفتاح النجاح.",
      "مرحلة الاستلام: عند استلام جهاز من الزبون، سجّل كل التفاصيل - نوع الجهاز، العطل المبلّغ عنه، حالة الجهاز الخارجية (خدوش، كسور)، ورقم IMEI. أعطِ الزبون إيصال استلام.",
      "التشخيص والتسعير: بعد فحص الجهاز، حدد العطل الفعلي وتكلفة الإصلاح. أبلغ الزبون بالتكلفة واحصل على موافقته قبل البدء. سجّل كل هذا في النظام.",
      "تتبع الحالة: كل جهاز يمر بمراحل: مستلم → قيد الفحص → بانتظار الموافقة → قيد الإصلاح → جاهز للتسليم → مسلّم. النظام يتتبع كل مرحلة بتاريخها.",
      "إشعار الزبون: عندما يصبح الجهاز جاهزاً، أرسل إشعاراً للزبون تلقائياً. هذا يوفر وقتك ويحسّن تجربة الزبون. لا أحد يحب الاتصال كل يوم للسؤال عن جهازه.",
      "قطع الغيار: تتبع قطع الغيار المستخدمة في كل إصلاح. هذا يساعدك في حساب التكلفة الفعلية وتحديد هامش الربح. كما يساعد في معرفة القطع الأكثر استخداماً لطلبها مسبقاً.",
      "الضمان على الصيانة: قدّم ضمان على إصلاحاتك (مثلاً 30 يوم). النظام يتتبع فترة الضمان ويسهّل التعامل مع الحالات التي تعود.",
      "Milon يوفر نظام صيانة متكامل مع إشعارات تلقائية، تتبع حالة كل جهاز، وربط مباشر مع المخزون وقطع الغيار."
    ],
    date: "2026-07-08",
    readTime: "5 دقائق",
    tags: ["صيانة الموبايل", "مركز صيانة", "إدارة ورشة"],
    slug: "mobile-repair-center-management-software",
    relatedSlugs: ["imei-tracking-system-why-every-mobile-shop-needs-it", "best-mobile-shop-management-software-iraq"]
  },
  {
    id: "6",
    title: "كيف تحسب أرباح محل الموبايل بدقة",
    excerpt: "هل تعرف ربحك الحقيقي؟ تعلّم كيف تحسب الأرباح بشكل صحيح مع احتساب جميع التكاليف الخفية التي يغفل عنها معظم أصحاب المحلات.",
    description: "طريقة حساب أرباح محل الموبايل بدقة. التكاليف الخفية، هامش الربح، تقارير الأرباح، وتحليل الأداء المالي.",
    content: [
      "كثير من أصحاب محلات الموبايل يعتقدون أنهم يربحون، لكن عند حساب جميع التكاليف يكتشفون أن الربح الفعلي أقل بكثير مما توقعوا. المشكلة ليست في المبيعات، بل في طريقة حساب الأرباح.",
      "التكاليف الظاهرة: سعر شراء الجهاز من المورد واضح ومعروف. لكن هل تحتسب تكلفة الشحن والنقل؟ هل تحتسب الأجهزة التالفة أو المرتجعة؟",
      "التكاليف الخفية: إيجار المحل، رواتب الموظفين، فواتير الكهرباء والإنترنت، تكلفة رأس المال المجمّد في المخزون، خسائر الأقساط المتأخرة أو المعدومة. كل هذه تكاليف يجب احتسابها.",
      "هامش الربح الصحيح: الربح = سعر البيع - (سعر الشراء + نصيب الجهاز من المصاريف الثابتة). إذا مصاريفك الشهرية 2 مليون دينار وتبيع 100 جهاز، فكل جهاز يتحمل 20 ألف دينار مصاريف إضافية.",
      "ربح الأقساط: عند البيع بالتقسيط، احسب تكلفة رأس المال المجمّد. إذا بعت جهاز بـ 600 ألف على 6 أشهر بدلاً من 500 ألف نقداً، الربح الإضافي 100 ألف. لكن هل يغطي تكلفة الانتظار ومخاطر عدم السداد؟",
      "تقارير الأرباح: النظام الجيد يعطيك تقرير ربح يومي/أسبوعي/شهري يحتسب جميع التكاليف. يوضح لك أي المنتجات الأكثر ربحية وأي البائعين الأفضل أداءً.",
      "في Milon، تقارير الأرباح تحتسب كل شيء تلقائياً - من تكلفة الشراء إلى المصاريف التشغيلية. تعرف ربحك الحقيقي بنقرة واحدة."
    ],
    date: "2026-07-03",
    readTime: "4 دقائق",
    tags: ["حساب الأرباح", "محاسبة", "تقارير مالية"],
    slug: "mobile-shop-profit-calculation",
    relatedSlugs: ["mobile-installment-management-system", "best-mobile-shop-management-software-iraq"]
  },
  {
    id: "7",
    title: "إدارة الموردين لمحلات الموبايل - بناء علاقات ناجحة",
    excerpt: "كيف تختار الموردين المناسبين وتبني علاقات طويلة الأمد؟ تعلّم إدارة المشتريات، تتبع الشحنات، وتقييم أداء الموردين.",
    description: "دليل إدارة الموردين لمحلات الموبايل. اختيار الموردين، تتبع الشحنات، كشف حساب المورد، وتقييم الأداء.",
    content: [
      "العلاقة مع الموردين هي أساس نجاح أي محل موبايل. المورد الجيد يعني أسعار أفضل، توفر دائم، وضمان موثوق. لكن إدارة هذه العلاقة تحتاج نظاماً واضحاً.",
      "اختيار المورد: لا تعتمد على مورد واحد. تعامل مع 3-5 موردين على الأقل. قارن الأسعار، سرعة التوصيل، جودة الأجهزة، وسياسة الاستبدال. سجّل كل هذه المعلومات.",
      "كشف حساب المورد: لكل مورد كشف حساب واضح - كم اشتريت منه، كم دفعت، وكم المتبقي عليك. هذا يمنع الخلافات ويبني الثقة.",
      "تتبع الشحنات: عند طلب بضاعة، سجّل تفاصيل الطلب (الكمية، الأنواع، السعر المتفق عليه). عند الاستلام، تحقق من المطابقة وسجّل أي نقص أو اختلاف.",
      "تقييم الأداء: بعد فترة، قيّم كل مورد: هل يلتزم بالمواعيد؟ هل الأسعار تنافسية؟ هل جودة الأجهزة ثابتة؟ هل يتعاون في حالات الضمان؟ هذا التقييم يساعدك في تركيز تعاملك مع الأفضل.",
      "المفاوضة: كلما زادت مشترياتك من مورد معين، تحسّن موقفك التفاوضي. استخدم بيانات مشترياتك السابقة للتفاوض على أسعار أفضل أو شروط دفع مرنة.",
      "في Milon، نظام الموردين يتتبع كل شيء - من الطلبات والشحنات إلى كشوف الحسابات وتقييم الأداء. كل مورد له ملف كامل يساعدك في اتخاذ قرارات شراء أفضل."
    ],
    date: "2026-06-28",
    readTime: "4 دقائق",
    tags: ["إدارة الموردين", "المشتريات", "سلسلة التوريد"],
    slug: "mobile-shop-supplier-management",
    relatedSlugs: ["how-to-manage-mobile-store-inventory", "mobile-shop-profit-calculation"]
  },
  {
    id: "8",
    title: "كيف تفتح محل موبايلات ناجح في العراق - دليل المبتدئين",
    excerpt: "دليل شامل لكل من يريد فتح محل موبايلات جديد. من اختيار الموقع ورأس المال المطلوب إلى اختيار الموردين وبناء قاعدة زبائن.",
    description: "دليل شامل لفتح محل موبايلات ناجح في العراق. رأس المال المطلوب، اختيار الموقع، الموردين، والنصائح العملية للمبتدئين.",
    content: [
      "فتح محل موبايلات في العراق يمكن أن يكون مشروعاً مربحاً جداً إذا تم التخطيط له بشكل صحيح. سوق الموبايل العراقي في نمو مستمر، والطلب على الأجهزة والخدمات يزداد يومياً.",
      "رأس المال المطلوب: لفتح محل موبايلات متوسط الحجم، تحتاج بين 15-30 مليون دينار عراقي كحد أدنى. هذا يشمل: إيجار المحل (3-6 أشهر مقدماً)، تجهيزات المحل (واجهات عرض، كاميرات، كاونتر)، والبضاعة الأولية.",
      "اختيار الموقع: الموقع هو أهم عامل نجاح. ابحث عن مكان في سوق تجاري نشط أو شارع رئيسي. قرب المحل من محلات موبايل أخرى ليس سيئاً - فالزبائن يأتون للمنطقة للمقارنة.",
      "اختيار الموردين: ابدأ بـ 2-3 موردين موثوقين. تعامل مع الوكلاء الرسميين للماركات الشائعة (Samsung, Xiaomi, iPhone). تفاوض على شروط دفع مريحة - بعض الموردين يقبلون الدفع الآجل.",
      "التنوع في المنتجات: لا تعتمد على بيع الأجهزة فقط. أضف إكسسوارات (كفرات، شواحن، سماعات)، خدمات صيانة، وبيع بالأقساط. التنوع يزيد مصادر الدخل ويجذب شرائح مختلفة.",
      "بناء قاعدة زبائن: قدّم خدمة ممتازة من اليوم الأول. الزبون الراضي يجلب 5 زبائن جدد. أنشئ مجموعة واتساب لعروضك، واحتفظ ببيانات زبائنك لإعلامهم بالعروض الجديدة.",
      "استخدام التكنولوجيا: من اليوم الأول، استخدم نظام إدارة رقمي مثل Milon. لا تعتمد على الدفاتر الورقية. النظام الرقمي يوفر وقتك، يقلل الأخطاء، ويعطيك صورة واضحة عن أداء محلك.",
      "نصيحة أخيرة: ابدأ صغيراً وتوسّع تدريجياً. لا تستثمر كل رأس مالك في البضاعة. احتفظ بسيولة كافية لتغطية المصاريف التشغيلية لأول 3-6 أشهر."
    ],
    date: "2026-07-16",
    readTime: "6 دقائق",
    tags: ["فتح محل موبايلات", "مشروع تجاري", "العراق"],
    slug: "how-to-open-mobile-shop-iraq",
    relatedSlugs: ["best-mobile-shop-management-software-iraq", "mobile-shop-supplier-management"]
  },
  {
    id: "9",
    title: "حماية محل الموبايل من السرقة والاحتيال - 10 نصائح عملية",
    excerpt: "كيف تحمي متجرك من السرقة الداخلية والخارجية؟ نصائح عملية مجرّبة لتأمين المخزون، منع الاحتيال، وحماية أموالك.",
    description: "10 نصائح عملية لحماية محل الموبايل من السرقة والاحتيال. تأمين المخزون، كاميرات المراقبة، تتبع IMEI، وصلاحيات الموظفين.",
    content: [
      "السرقة والاحتيال من أكبر المخاطر التي تواجه محلات الموبايل. جهاز واحد مسروق قد يساوي ربح أسبوع كامل. الحماية ليست رفاهية، بل استثمار ضروري.",
      "1. كاميرات مراقبة عالية الجودة: ركّب كاميرات تغطي كل زاوية في المحل - الواجهة، الكاونتر، المخزن، والمدخل. تأكد أن التسجيل يعمل 24/7 وأن الكاميرات واضحة بما يكفي لتمييز الوجوه.",
      "2. تتبع IMEI لكل جهاز: سجّل رقم IMEI لكل جهاز فور استلامه. إذا سُرق جهاز، يمكنك تقديم رقم IMEI للشرطة. بعض الشبكات يمكنها حظر الجهاز المسروق.",
      "3. صلاحيات الموظفين: لا تعطِ كل الموظفين نفس الصلاحيات. البائع لا يحتاج الوصول للمخزن بدون إذن. المحاسب لا يحتاج تعديل الأسعار. نظام الصلاحيات يقلل فرص السرقة الداخلية.",
      "4. جرد يومي مفاجئ: اختر يوماً عشوائياً كل أسبوع لعمل جرد سريع. قارن عدد الأجهزة الفعلي مع المسجّل في النظام. أي فرق يجب التحقيق فيه فوراً.",
      "5. نظام نقاط البيع: كل عملية بيع يجب أن تمر عبر النظام. لا تسمح ببيع 'خارج النظام'. هذا يمنع الموظف من بيع جهاز وأخذ المبلغ.",
      "6. التحقق من هوية الزبون: عند البيع بالأقساط أو قبول أجهزة مستعملة، تحقق من هوية الزبون وسجّل بياناته. هذا يحميك من شراء أجهزة مسروقة.",
      "7. تأمين المحل: اشترِ تأمين تجاري يغطي السرقة والحريق. التكلفة بسيطة مقارنة بالخسارة المحتملة.",
      "8. إغلاق محكم: باب حديدي + قفل إلكتروني + إنذار. لا تترك أجهزة ثمينة في الواجهة ليلاً. انقلها للخزنة أو المخزن المؤمّن.",
      "9. مراجعة الحسابات: راجع المبيعات والمصروفات يومياً. أي تناقض بين المبيعات المسجّلة والنقد الفعلي يجب التحقيق فيه.",
      "10. استخدام نظام رقمي: النظام الرقمي مثل Milon يسجّل كل عملية بتاريخها ووقتها واسم الموظف. لا يمكن حذف أو تعديل السجلات. هذا يخلق رقابة تلقائية على كل شيء."
    ],
    date: "2026-07-14",
    readTime: "5 دقائق",
    tags: ["حماية المتجر", "منع السرقة", "أمان المحل"],
    slug: "protect-mobile-shop-theft-fraud",
    relatedSlugs: ["imei-tracking-system-why-every-mobile-shop-needs-it", "how-to-manage-mobile-store-inventory"]
  },
  {
    id: "10",
    title: "إدارة ضمان الأجهزة في محلات الموبايل - الدليل الكامل",
    excerpt: "كيف تدير ضمانات الأجهزة بشكل احترافي؟ من تسجيل الضمان وتتبع المدة إلى التعامل مع حالات الإرجاع والاستبدال.",
    description: "الدليل الكامل لإدارة ضمان الأجهزة في محلات الموبايل. تسجيل الضمان، تتبع المدة، حالات الإرجاع، وبناء ثقة الزبائن.",
    content: [
      "الضمان هو أحد أهم عوامل بناء الثقة مع الزبائن. المحل الذي يقدّم ضمان واضح ويلتزم به يكسب سمعة ممتازة وزبائن دائمين.",
      "أنواع الضمان: ضمان الشركة المصنّعة (عادة سنة كاملة)، ضمان المحل (يحدده صاحب المحل، عادة 3-6 أشهر)، وضمان الصيانة (7-30 يوم على الإصلاح).",
      "تسجيل الضمان: عند بيع كل جهاز، سجّل في النظام: رقم IMEI، تاريخ البيع، مدة الضمان، ونوع الضمان (شامل أو محدود). أعطِ الزبون كرت ضمان مطبوع.",
      "شروط الضمان: حدد بوضوح ما يشمله الضمان وما لا يشمله. عادةً: الضمان لا يشمل الكسر، دخول الماء، أو العبث بالجهاز. اكتب الشروط على كرت الضمان.",
      "تتبع المدة: النظام يحسب تلقائياً المدة المتبقية من الضمان. عندما يأتي زبون بجهاز، تحقق فوراً هل لا يزال تحت الضمان أم لا.",
      "التعامل مع حالات الضمان: عندما يعود زبون بجهاز تحت الضمان: 1) تحقق من رقم IMEI في النظام، 2) تأكد أن العطل مشمول بالضمان، 3) قرر: إصلاح أم استبدال، 4) سجّل الحالة في النظام.",
      "الضمان كأداة تسويق: '6 أشهر ضمان شامل' عبارة تجذب الزبائن. الضمان الجيد يميّزك عن المنافسين ويبرر سعراً أعلى قليلاً.",
      "في Milon، نظام الضمان مدمج مع المبيعات والصيانة. عند بيع جهاز، يُنشأ سجل ضمان تلقائياً. عند استلام جهاز للصيانة، النظام يتحقق تلقائياً من حالة الضمان ويعلمك إذا كان مشمولاً أم لا."
    ],
    date: "2026-07-11",
    readTime: "5 دقائق",
    tags: ["إدارة الضمان", "خدمة العملاء", "محل موبايل"],
    slug: "mobile-shop-warranty-management-guide",
    relatedSlugs: ["mobile-repair-center-management-software", "imei-tracking-system-why-every-mobile-shop-needs-it"]
  }
];

/* ═══════════ JSON-LD STRUCTURED DATA ═══════════ */
function useArticleStructuredData(article: BlogArticle | null) {
  useEffect(() => {
    const existingScript = document.getElementById("article-jsonld");
    if (existingScript) existingScript.remove();

    if (!article) return;

    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "Article",
      "headline": article.title,
      "description": article.description,
      "datePublished": article.date,
      "dateModified": article.date,
      "author": {
        "@type": "Organization",
        "name": "Milon",
        "url": "https://x-milon.com"
      },
      "publisher": {
        "@type": "Organization",
        "name": "Milon",
        "url": "https://x-milon.com",
        "logo": {
          "@type": "ImageObject",
          "url": BRAND_LOGO_ABSOLUTE_URL
        }
      },
      "mainEntityOfPage": {
        "@type": "WebPage",
        "@id": `https://x-milon.com/blog/${article.slug}`
      },
      "keywords": article.tags.join(", "),
      "inLanguage": "ar",
      "wordCount": article.content.join(" ").split(" ").length
    };

    const script = document.createElement("script");
    script.id = "article-jsonld";
    script.type = "application/ld+json";
    script.textContent = JSON.stringify(jsonLd);
    document.head.appendChild(script);

    return () => { script.remove(); };
  }, [article]);
}

/* ═══════════ META TAGS ═══════════ */
function useArticleMeta(article: BlogArticle | null) {
  useEffect(() => {
    if (article) {
      document.title = `${article.title} | مدونة Milon`;
      updateMeta("description", article.description);
      updateMeta("og:title", article.title);
      updateMeta("og:description", article.description);
      updateMeta("og:url", `https://x-milon.com/blog/${article.slug}`);
      updateMeta("og:type", "article");
      updateMeta("article:published_time", article.date);
      updateMeta("twitter:title", article.title);
      updateMeta("twitter:description", article.description);
    } else {
      document.title = "مدونة Milon - نصائح إدارة متاجر الموبايل في العراق";
      updateMeta("description", "مقالات ونصائح عملية لإدارة محلات الموبايل. برامج المحاسبة، تتبع IMEI، إدارة الأقساط، الصيانة، والمخزون.");
      updateMeta("og:title", "مدونة Milon - نصائح إدارة متاجر الموبايل");
      updateMeta("og:description", "مقالات ونصائح عملية لإدارة محلات الموبايل في العراق");
      updateMeta("og:url", "https://x-milon.com/blog");
      updateMeta("og:type", "website");
    }
    return () => {
      document.title = "Milon - نظام إدارة شركات الموبايل في العراق";
    };
  }, [article]);
}

function updateMeta(name: string, content: string) {
  const isOg = name.startsWith("og:") || name.startsWith("article:") || name.startsWith("twitter:");
  const selector = isOg
    ? `meta[property="${name}"], meta[name="${name}"]`
    : `meta[name="${name}"]`;
  let el = document.querySelector(selector) as HTMLMetaElement | null;
  if (el) {
    el.content = content;
  } else {
    el = document.createElement("meta");
    if (isOg) el.setAttribute("property", name);
    else el.setAttribute("name", name);
    el.content = content;
    document.head.appendChild(el);
  }
}

/* ═══════════ SOCIAL SHARING ═══════════ */
function SocialShare({ article }: { article: BlogArticle }) {
  const url = `https://x-milon.com/blog/${article.slug}`;
  const text = article.title;

  return (
    <div className="flex items-center gap-3 mt-8 pt-6 border-t border-black/[0.06]">
      <span className="text-sm text-[#0f3d2c]/60 flex items-center gap-1.5">
        <Share2 className="w-4 h-4" />
        شارك المقال:
      </span>
      <a
        href={`https://wa.me/?text=${encodeURIComponent(text + "\n" + url)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="w-9 h-9 flex items-center justify-center rounded-full bg-[#25D366]/10 text-[#25D366] hover:bg-[#25D366]/20 transition-colors"
        aria-label="مشاركة عبر واتساب"
      >
        <MessageCircle className="w-4 h-4" />
      </a>
      <a
        href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="w-9 h-9 flex items-center justify-center rounded-full bg-[#0088cc]/10 text-[#0088cc] hover:bg-[#0088cc]/20 transition-colors"
        aria-label="مشاركة عبر تيليجرام"
      >
        <Send className="w-4 h-4" />
      </a>
      <a
        href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="w-9 h-9 flex items-center justify-center rounded-full bg-[#1877F2]/10 text-[#1877F2] hover:bg-[#1877F2]/20 transition-colors"
        aria-label="مشاركة عبر فيسبوك"
      >
        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M18 2h-3a5 5 0 00-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 011-1h3z"/></svg>
      </a>
    </div>
  );
}

/* ═══════════ BREADCRUMB ═══════════ */
function Breadcrumb({ article }: { article?: BlogArticle }) {
  return (
    <nav aria-label="breadcrumb" className="mb-6">
      <ol className="flex items-center gap-2 text-sm text-[#0f3d2c]/50">
        <li>
          <Link href="/">
            <span className="hover:text-[#ffffff] transition-colors cursor-pointer">الرئيسية</span>
          </Link>
        </li>
        <li className="text-[#0f3d2c]/30">/</li>
        <li>
          {article ? (
            <Link href="/blog">
              <span className="hover:text-[#ffffff] transition-colors cursor-pointer">المدونة</span>
            </Link>
          ) : (
            <span className="text-[#0f3d2c]/80">المدونة</span>
          )}
        </li>
        {article && (
          <>
            <li className="text-[#0f3d2c]/30">/</li>
            <li className="text-[#0f3d2c]/80 truncate max-w-[200px]">{article.title}</li>
          </>
        )}
      </ol>
    </nav>
  );
}

/* ═══════════ RELATED ARTICLES ═══════════ */
function RelatedArticles({ currentSlug, relatedSlugs }: { currentSlug: string; relatedSlugs: string[] }) {
  const related = articles.filter((a) => relatedSlugs.includes(a.slug) && a.slug !== currentSlug);
  if (related.length === 0) return null;

  return (
    <div className="mt-12">
      <h3 className="text-xl font-bold text-[#111111] mb-6">مقالات ذات صلة</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        {related.map((article) => (
          <Link key={article.id} href={`/blog/${article.slug}`}>
            <div className="p-5 rounded-xl bg-white border border-black/[0.04] hover:shadow-md transition-all cursor-pointer group">
              <h4 className="font-semibold text-[#111111] mb-2 group-hover:text-[#ffffff] transition-colors text-sm leading-tight">
                {article.title}
              </h4>
              <p className="text-xs text-[#0f3d2c]/60 line-clamp-2">{article.excerpt}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

/* ═══════════ ARTICLE VIEW ═══════════ */
function ArticleView({ article, onBack }: { article: BlogArticle; onBack: () => void }) {
  useArticleStructuredData(article);
  useArticleMeta(article);

  return (
    <motion.article
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="max-w-3xl mx-auto"
    >
      <Breadcrumb article={article} />

      <button
        onClick={onBack}
        className="flex items-center gap-2 text-[#ffffff] hover:text-[#e0e0e0] mb-8 transition-colors font-medium"
      >
        <ChevronLeft className="w-4 h-4" />
        العودة للمدونة
      </button>

      <header className="mb-10">
        <h1 className="text-3xl sm:text-4xl font-bold text-[#111111] leading-tight mb-4">
          {article.title}
        </h1>
        <div className="flex flex-wrap items-center gap-4 text-sm text-[#0f3d2c]/60">
          <span className="flex items-center gap-1.5">
            <Calendar className="w-4 h-4" />
            {new Date(article.date).toLocaleDateString("ar-IQ")}
          </span>
          <span className="flex items-center gap-1.5">
            <Clock className="w-4 h-4" />
            {article.readTime}
          </span>
        </div>
        <div className="flex flex-wrap gap-2 mt-4">
          {article.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#ffffff]/8 text-[#ffffff] text-xs font-medium"
            >
              <Tag className="w-3 h-3" />
              {tag}
            </span>
          ))}
        </div>
      </header>

      <div className="prose prose-lg max-w-none">
        {article.content.map((paragraph, i) => (
          <p key={i} className="text-[#0f3d2c]/85 leading-[1.9] mb-5 text-base">
            {paragraph}
          </p>
        ))}
      </div>

      {/* Social Sharing */}
      <SocialShare article={article} />

      {/* Related Articles */}
      <RelatedArticles currentSlug={article.slug} relatedSlugs={article.relatedSlugs} />

      {/* CTA */}
      <div className="mt-12 p-8 rounded-2xl bg-gradient-to-br from-[#111111] to-[#ffffff] text-white text-center">
        <h3 className="text-xl font-bold mb-3">جرّب Milon مجاناً الآن</h3>
        <p className="text-white/80 mb-6 text-sm">ابدأ بإدارة متجرك باحترافية - بدون بطاقة ائتمان</p>
        <Link href="/">
          <button className="px-6 py-3 bg-white text-[#ffffff] font-semibold rounded-full hover:bg-white/90 transition-colors">
            ابدأ التجربة المجانية
          </button>
        </Link>
      </div>
    </motion.article>
  );
}

/* ═══════════ BLOG PAGE ═══════════ */
export default function Blog() {
  const params = useParams<{ slug?: string }>();
  const [, navigate] = useLocation();

  // Find article by slug from URL
  const selectedArticle = params.slug
    ? articles.find((a) => a.slug === params.slug) || null
    : null;

  // Use hooks for non-article listing page
  useArticleMeta(selectedArticle);
  useArticleStructuredData(selectedArticle);

  if (selectedArticle) {
    return (
      <div className="min-h-screen bg-[#f5f0e0] py-12 px-6" dir="rtl">
        <ArticleView article={selectedArticle} onBack={() => navigate("/blog")} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f5f0e0]" dir="rtl">
      {/* Header */}
      <header className="bg-gradient-to-br from-[#111111] to-[#ffffff] text-white py-16 px-6">
        <div className="max-w-4xl mx-auto text-center">
          <Breadcrumb />
          <h1 className="text-3xl sm:text-4xl font-bold mb-4">مدونة Milon</h1>
          <p className="text-white/80 text-lg max-w-2xl mx-auto">
            نصائح وأدلة عملية لإدارة متجر الموبايل باحترافية
          </p>
        </div>
      </header>

      {/* Articles Grid */}
      <main className="max-w-5xl mx-auto px-6 py-12">
        <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-3">
          {articles.map((article, index) => (
            <motion.article
              key={article.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: index * 0.08 }}
              onClick={() => navigate(`/blog/${article.slug}`)}
              className="group bg-white rounded-2xl overflow-hidden shadow-[0_2px_12px_rgba(0,0,0,0.06)] hover:shadow-[0_8px_30px_rgba(0,0,0,0.1)] transition-all duration-300 cursor-pointer hover:-translate-y-1"
            >
              {/* Color bar */}
              <div className="h-1.5 bg-gradient-to-r from-[#ffffff] to-[#cccccc]" />

              <div className="p-6">
                <div className="flex items-center gap-3 text-xs text-[#0f3d2c]/50 mb-3">
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    {new Date(article.date).toLocaleDateString("ar-IQ")}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    {article.readTime}
                  </span>
                </div>

                <h2 className="text-lg font-bold text-[#111111] mb-3 leading-tight group-hover:text-[#ffffff] transition-colors">
                  {article.title}
                </h2>

                <p className="text-sm text-[#0f3d2c]/70 leading-relaxed mb-4 line-clamp-3">
                  {article.excerpt}
                </p>

                <div className="flex flex-wrap gap-1.5 mb-4">
                  {article.tags.slice(0, 2).map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded-full bg-[#f5f5f5] text-[#ffffff] text-[11px] font-medium"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                <span className="inline-flex items-center gap-1.5 text-[#ffffff] text-sm font-medium group-hover:gap-2.5 transition-all">
                  اقرأ المقال
                  <ArrowLeft className="w-4 h-4" />
                </span>
              </div>
            </motion.article>
          ))}
        </div>

        {/* SEO Content Section */}
        <section className="mt-16 p-8 bg-white/60 rounded-2xl border border-black/[0.04]">
          <h2 className="text-2xl font-bold text-[#111111] mb-4">لماذا تحتاج نظام إدارة لمتجر الموبايل؟</h2>
          <p className="text-[#0f3d2c]/80 leading-[1.9] mb-4">
            في سوق الموبايل العراقي المتنامي، أصبح الاعتماد على الدفاتر الورقية والجداول اليدوية غير كافٍ. المنافسة تزداد، والزبائن يتوقعون خدمة أسرع وأدق. نظام إدارة متكامل مثل Milon يساعدك على مواكبة هذا التطور.
          </p>
          <p className="text-[#0f3d2c]/80 leading-[1.9] mb-6">
            سواء كنت تدير محلاً صغيراً أو سلسلة متاجر، الأتمتة توفر وقتك، تقلل الأخطاء، وتزيد أرباحك. ابدأ اليوم واكتشف كيف يمكن لـ Milon أن يحوّل طريقة إدارتك لمتجرك.
          </p>

          {/* FAQ for SEO */}
          <h3 className="text-xl font-bold text-[#111111] mb-4 mt-8">الأسئلة الشائعة</h3>
          <div className="space-y-4">
            {[
              { q: "ما هو أفضل برنامج إدارة محل موبايلات في العراق؟", a: "Milon هو نظام ERP متكامل مصمم خصيصاً لمحلات الموبايل في العراق. يوفر إدارة المبيعات، المخزون، الأقساط، الصيانة، والموردين في منصة واحدة سهلة الاستخدام." },
              { q: "هل يدعم البرنامج تتبع أرقام IMEI؟", a: "نعم، Milon يتتبع رقم IMEI لكل جهاز من لحظة استلامه من المورد حتى بيعه للزبون. هذا يحمي متجرك من السرقة ويسهّل إدارة الضمان." },
              { q: "هل يمكنني إدارة الأقساط والديون؟", a: "نعم، النظام يوفر إدارة كاملة للأقساط مع تنبيهات تلقائية عند اقتراب موعد الدفع أو التأخر، وتقارير مفصلة عن المبالغ المستحقة." },
              { q: "هل البرنامج مجاني؟", a: "يمكنك تجربة Milon مجاناً. سجّل الآن وابدأ بإدارة متجرك باحترافية بدون بطاقة ائتمان." },
              { q: "هل يعمل على الموبايل والكمبيوتر؟", a: "نعم، Milon يعمل على جميع الأجهزة - كمبيوتر، تابلت، وموبايل. واجهة متجاوبة تتكيف مع حجم الشاشة تلقائياً." },
            ].map((faq, i) => (
              <details key={i} className="group bg-white rounded-xl border border-black/[0.04] overflow-hidden">
                <summary className="flex items-center justify-between p-4 cursor-pointer font-medium text-[#111111] text-sm hover:bg-[#f5f5f5]/50 transition-colors">
                  {faq.q}
                  <ChevronLeft className="w-4 h-4 text-[#ffffff] group-open:rotate-[-90deg] transition-transform" />
                </summary>
                <p className="px-4 pb-4 text-sm text-[#0f3d2c]/75 leading-relaxed">{faq.a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-[#111111] text-white/60 py-8 px-6 text-center text-sm">
        <p>© 2026 Milon - جميع الحقوق محفوظة</p>
      </footer>
    </div>
  );
}
