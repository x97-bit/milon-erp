import { useEffect } from "react";
import { useHistoryState } from "wouter/use-browser-location";
import { Link, useParams, useLocation } from "wouter";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Clock,
  Tag,
  ChevronLeft,
  ChevronRight,
  Share2,
  MessageCircle,
  Send,
  BookOpen,
} from "lucide-react";
import {
  PublicFooter,
  PublicHeader,
  PublicShell,
} from "@/components/public/PublicShell";
import {
  PublicLocaleProvider,
  usePublicLocale,
  type PublicLanguage,
} from "@/components/public/PublicLocale";
import "@/styles/public-secondary.css";
import { BRAND_LOGO_ABSOLUTE_URL } from "@shared/brand";

// Publication dates are calendar days, not instants in the reader's timezone.
const dateOptions: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "long",
  year: "numeric",
  calendar: "gregory",
  numberingSystem: "latn",
  timeZone: "UTC",
};
const blogLocales = { ar: "ar-IQ", en: "en-GB", ckb: "ckb-IQ" } as const;
const publicationFormats = {
  ar: new Intl.DateTimeFormat(blogLocales.ar, dateOptions),
  en: new Intl.DateTimeFormat(blogLocales.en, dateOptions),
  ckb: new Intl.DateTimeFormat(blogLocales.ckb, dateOptions),
};

function PublicationDate({
  day,
  language,
}: {
  day: string;
  language: PublicLanguage | "ckb";
}) {
  return (
    <time
      dateTime={day}
      lang={blogLocales[language]}
      dir={language === "en" ? "ltr" : "rtl"}
      className="blog-publication-date"
    >
      {publicationFormats[language].format(new Date(`${day}T00:00:00Z`))}
    </time>
  );
}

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
    excerpt:
      "دليل شامل لاختيار نظام إدارة متجر الموبايل المناسب. تعرّف على المعايير الأساسية والميزات التي يجب أن يوفرها أي برنامج محاسبة لمحلات الموبايل.",
    description:
      "دليل شامل لاختيار أفضل برنامج إدارة محل موبايلات في العراق 2026. معايير الاختيار، المقارنة، وأهم الميزات المطلوبة.",
    content: [
      "إدارة محل موبايلات في العراق تتطلب نظاماً متكاملاً يغطي جميع جوانب العمل اليومي. من تسجيل المبيعات وتتبع المخزون إلى إدارة الأقساط والصيانة، كل هذه العمليات تحتاج إلى حل تقني موحد.",
      "عند اختيار برنامج إدارة محل موبايلات، هناك عدة معايير أساسية يجب مراعاتها:",
      "أولاً: تتبع IMEI - كل جهاز موبايل له رقم IMEI فريد. النظام الجيد يجب أن يتتبع كل جهاز من لحظة شرائه من المورد حتى بيعه للزبون. هذا يحمي المتجر من السرقة ويسهّل عمليات الضمان.",
      "ثانياً: إدارة الأقساط - كثير من الزبائن في العراق يفضلون الشراء بالأقساط. النظام يجب أن يتتبع الدفعات، يرسل تنبيهات عند التأخر، ويحسب الأرباح بدقة.",
      "ثالثاً: إدارة الصيانة - معظم محلات الموبايل تقدم خدمات صيانة. تتبع حالة كل جهاز، قطع الغيار المستخدمة، وتكاليف الإصلاح أمر ضروري.",
      "رابعاً: التقارير والإحصائيات - معرفة أكثر الأجهزة مبيعاً، أفضل البائعين أداءً، وتحليل الأرباح الشهرية يساعد في اتخاذ قرارات أفضل.",
      "خامساً: سهولة الاستخدام - النظام يجب أن يكون بسيطاً وسريعاً. لا أحد يريد قضاء ساعات في تعلم برنامج معقد.",
      "Milon يوفر كل هذه الميزات وأكثر في منصة واحدة مصممة خصيصاً لسوق الموبايل العراقي. جرّب المنصة مجاناً لمدة 3 أيام (72 ساعة) واكتشف الفرق.",
    ],
    date: "2026-07-15",
    readTime: "5 دقائق",
    tags: ["برنامج محاسبة", "إدارة محل موبايلات", "العراق"],
    slug: "best-mobile-shop-management-software-iraq",
    relatedSlugs: [
      "how-to-manage-mobile-store-inventory",
      "imei-tracking-system-why-every-mobile-shop-needs-it",
    ],
  },
  {
    id: "2",
    title: "كيف تدير مخزون متجر الموبايل باحترافية",
    excerpt:
      "تعلّم أفضل الممارسات لإدارة مخزون الأجهزة والإكسسوارات. من تصنيف المنتجات إلى تتبع الكميات وتنبيهات النفاد.",
    description:
      "أفضل الممارسات لإدارة مخزون متجر الموبايل. تصنيف المنتجات، تتبع IMEI، تنبيهات النفاد، والجرد الدوري.",
    content: [
      "إدارة المخزون هي العمود الفقري لأي متجر موبايل ناجح. المخزون غير المنظم يعني خسائر مالية، زبائن غير راضين، وفرص مبيعات ضائعة.",
      "الخطوة الأولى: تصنيف المنتجات - قسّم مخزونك إلى فئات واضحة: أجهزة جديدة، أجهزة مستعملة، إكسسوارات، قطع غيار. كل فئة لها طريقة تتبع مختلفة.",
      "الخطوة الثانية: تسجيل IMEI لكل جهاز - عند استلام شحنة جديدة من المورد، سجّل رقم IMEI لكل جهاز فوراً. هذا يحميك قانونياً ويسهّل تتبع الضمان.",
      "الخطوة الثالثة: تحديد حد أدنى للمخزون - حدد لكل منتج الحد الأدنى الذي يجب أن لا ينخفض عنه. عندما يصل المخزون لهذا الحد، يجب أن يصلك تنبيه لإعادة الطلب.",
      "الخطوة الرابعة: جرد دوري - حتى مع أفضل الأنظمة، الجرد الدوري ضروري. قارن المخزون الفعلي مع المسجّل في النظام شهرياً على الأقل.",
      "الخطوة الخامسة: تحليل حركة المخزون - تعرّف على المنتجات الأكثر مبيعاً والأقل حركة. هذا يساعدك في اتخاذ قرارات شراء أفضل وتجنب تجميد رأس المال.",
      "مع نظام Milon، كل هذه العمليات تتم تلقائياً. من تنبيهات النفاد إلى تقارير حركة المخزون، كل شيء في متناول يدك.",
    ],
    date: "2026-07-10",
    readTime: "4 دقائق",
    tags: ["إدارة المخزون", "تتبع IMEI", "متجر موبايل"],
    slug: "how-to-manage-mobile-store-inventory",
    relatedSlugs: [
      "imei-tracking-system-why-every-mobile-shop-needs-it",
      "best-mobile-shop-management-software-iraq",
    ],
  },
  {
    id: "3",
    title: "نظام تتبع IMEI - لماذا يحتاجه كل محل موبايلات",
    excerpt:
      "اكتشف أهمية تتبع أرقام IMEI في حماية متجرك من السرقة، تسهيل الضمان، وبناء ثقة الزبائن.",
    description:
      "أهمية نظام تتبع IMEI لمحلات الموبايل. حماية من السرقة، إدارة الضمان، منع الاحتيال، وتتبع سلسلة التوريد.",
    content: [
      "رقم IMEI (International Mobile Equipment Identity) هو الرقم التسلسلي الفريد لكل جهاز موبايل في العالم. تتبع هذا الرقم ليس رفاهية، بل ضرورة لكل محل موبايلات.",
      "الحماية من السرقة: عندما يكون لديك سجل كامل بأرقام IMEI لجميع الأجهزة في متجرك، يمكنك بسهولة إثبات ملكيتك لأي جهاز. في حالة السرقة، يمكنك تقديم هذه السجلات للشرطة.",
      "إدارة الضمان: عندما يعود زبون بجهاز يحتاج صيانة تحت الضمان، يمكنك التحقق فوراً من تاريخ الشراء ومدة الضمان المتبقية عبر رقم IMEI.",
      "منع الاحتيال: بعض الزبائن قد يحاولون إرجاع أجهزة لم يشتروها من متجرك. تتبع IMEI يحميك من هذا النوع من الاحتيال.",
      "تتبع سلسلة التوريد: اعرف من أي مورد جاء كل جهاز، متى وصل، ومتى بيع. هذا يساعدك في تقييم الموردين واختيار الأفضل.",
      "التقارير الذكية: مع تتبع IMEI، يمكنك معرفة أي الماركات والموديلات الأكثر مبيعاً، ومتوسط مدة بقاء كل جهاز في المخزون.",
      "في Milon، تتبع IMEI مدمج في كل عملية - من استلام البضاعة من المورد، مروراً بالمخزون، وحتى البيع والضمان. كل جهاز له سجل كامل يمكنك الوصول إليه بنقرة واحدة.",
    ],
    date: "2026-07-05",
    readTime: "4 دقائق",
    tags: ["تتبع IMEI", "حماية المتجر", "الضمان"],
    slug: "imei-tracking-system-why-every-mobile-shop-needs-it",
    relatedSlugs: [
      "how-to-manage-mobile-store-inventory",
      "mobile-installment-management-system",
    ],
  },
  {
    id: "4",
    title: "برنامج إدارة الأقساط لمحلات الموبايل - دليل شامل",
    excerpt:
      "كيف تدير أقساط الزبائن بدون خسائر؟ تعرّف على أفضل الطرق لتتبع الدفعات، إرسال التنبيهات، وحساب الأرباح من البيع بالتقسيط.",
    description:
      "دليل شامل لإدارة أقساط محلات الموبايل. تتبع الدفعات، تنبيهات التأخر، حساب الأرباح، وتقليل المخاطر.",
    content: [
      "البيع بالتقسيط هو أحد أهم مصادر الدخل لمحلات الموبايل في العراق. لكن بدون نظام إدارة محكم، يمكن أن يتحول من فرصة ربح إلى مصدر خسارة كبيرة.",
      "المشكلة الشائعة: كثير من أصحاب المحلات يعتمدون على دفاتر ورقية أو ملفات إكسل لتتبع الأقساط. هذا يؤدي إلى نسيان مواعيد الدفع، صعوبة حساب المتأخرات، وعدم معرفة الربح الحقيقي.",
      "الحل: نظام إدارة أقساط رقمي يتتبع كل عقد تقسيط من البداية للنهاية. يسجّل المبلغ الكلي، عدد الأقساط، مواعيد الدفع، والمبالغ المدفوعة والمتبقية.",
      "التنبيهات التلقائية: النظام يرسل تنبيهات قبل موعد القسط بيوم أو يومين، وتنبيهات أخرى عند التأخر. هذا يقلل نسبة التأخر بشكل كبير.",
      "حساب الأرباح: عندما تبيع جهاز بـ 500 ألف دينار نقداً أو 600 ألف بالتقسيط، النظام يحسب لك الربح الفعلي من كل طريقة بيع، مع احتساب تكلفة رأس المال المجمّد.",
      "تقييم المخاطر: النظام يعطيك نظرة شاملة على إجمالي المبالغ المستحقة، نسبة التأخر، والزبائن الأكثر التزاماً. هذا يساعدك في اتخاذ قرارات أفضل حول من تقسّط له ومن لا.",
      "الضمانات: سجّل ضمانات كل عقد (هوية الزبون، كفيل، شيكات) في النظام. عند الحاجة، كل المعلومات متاحة فوراً.",
      "في Milon، نظام الأقساط مدمج مع المبيعات والمخزون. عند بيع جهاز بالتقسيط، يتم تحديث المخزون تلقائياً وإنشاء جدول أقساط مع تنبيهات آلية.",
    ],
    date: "2026-07-12",
    readTime: "5 دقائق",
    tags: ["إدارة الأقساط", "بيع بالتقسيط", "محل موبايل"],
    slug: "mobile-installment-management-system",
    relatedSlugs: [
      "best-mobile-shop-management-software-iraq",
      "mobile-shop-profit-calculation",
    ],
  },
  {
    id: "5",
    title: "برنامج إدارة مركز صيانة الموبايل - من الاستلام للتسليم",
    excerpt:
      "كيف تنظّم ورشة صيانة الموبايل؟ من استلام الجهاز وتشخيص العطل إلى إشعار الزبون وتسليم الجهاز. دليل عملي لأصحاب مراكز الصيانة.",
    description:
      "دليل عملي لإدارة مركز صيانة الموبايل. استلام الأجهزة، تتبع الحالة، إشعار الزبائن، وحساب تكاليف الإصلاح.",
    content: [
      "إدارة مركز صيانة الموبايل تختلف عن إدارة المبيعات. هنا تتعامل مع أجهزة الزبائن، ولكل جهاز قصة مختلفة وعطل مختلف. التنظيم هو مفتاح النجاح.",
      "مرحلة الاستلام: عند استلام جهاز من الزبون، سجّل كل التفاصيل - نوع الجهاز، العطل المبلّغ عنه، حالة الجهاز الخارجية (خدوش، كسور)، ورقم IMEI. أعطِ الزبون إيصال استلام.",
      "التشخيص والتسعير: بعد فحص الجهاز، حدد العطل الفعلي وتكلفة الإصلاح. أبلغ الزبون بالتكلفة واحصل على موافقته قبل البدء. سجّل كل هذا في النظام.",
      "تتبع الحالة: كل جهاز يمر بمراحل: مستلم → قيد الفحص → بانتظار الموافقة → قيد الإصلاح → جاهز للتسليم → مسلّم. النظام يتتبع كل مرحلة بتاريخها.",
      "إشعار الزبون: عندما يصبح الجهاز جاهزاً، أرسل إشعاراً للزبون تلقائياً. هذا يوفر وقتك ويحسّن تجربة الزبون. لا أحد يحب الاتصال كل يوم للسؤال عن جهازه.",
      "قطع الغيار: تتبع قطع الغيار المستخدمة في كل إصلاح. هذا يساعدك في حساب التكلفة الفعلية وتحديد هامش الربح. كما يساعد في معرفة القطع الأكثر استخداماً لطلبها مسبقاً.",
      "الضمان على الصيانة: قدّم ضمان على إصلاحاتك (مثلاً 30 يوم). النظام يتتبع فترة الضمان ويسهّل التعامل مع الحالات التي تعود.",
      "Milon يوفر نظام صيانة متكامل مع إشعارات تلقائية، تتبع حالة كل جهاز، وربط مباشر مع المخزون وقطع الغيار.",
    ],
    date: "2026-07-08",
    readTime: "5 دقائق",
    tags: ["صيانة الموبايل", "مركز صيانة", "إدارة ورشة"],
    slug: "mobile-repair-center-management-software",
    relatedSlugs: [
      "imei-tracking-system-why-every-mobile-shop-needs-it",
      "best-mobile-shop-management-software-iraq",
    ],
  },
  {
    id: "6",
    title: "كيف تحسب أرباح محل الموبايل بدقة",
    excerpt:
      "هل تعرف ربحك الحقيقي؟ تعلّم كيف تحسب الأرباح بشكل صحيح مع احتساب جميع التكاليف الخفية التي يغفل عنها معظم أصحاب المحلات.",
    description:
      "طريقة حساب أرباح محل الموبايل بدقة. التكاليف الخفية، هامش الربح، تقارير الأرباح، وتحليل الأداء المالي.",
    content: [
      "كثير من أصحاب محلات الموبايل يعتقدون أنهم يربحون، لكن عند حساب جميع التكاليف يكتشفون أن الربح الفعلي أقل بكثير مما توقعوا. المشكلة ليست في المبيعات، بل في طريقة حساب الأرباح.",
      "التكاليف الظاهرة: سعر شراء الجهاز من المورد واضح ومعروف. لكن هل تحتسب تكلفة الشحن والنقل؟ هل تحتسب الأجهزة التالفة أو المرتجعة؟",
      "التكاليف الخفية: إيجار المحل، رواتب الموظفين، فواتير الكهرباء والإنترنت، تكلفة رأس المال المجمّد في المخزون، خسائر الأقساط المتأخرة أو المعدومة. كل هذه تكاليف يجب احتسابها.",
      "هامش الربح الصحيح: الربح = سعر البيع - (سعر الشراء + نصيب الجهاز من المصاريف الثابتة). إذا مصاريفك الشهرية 2 مليون دينار وتبيع 100 جهاز، فكل جهاز يتحمل 20 ألف دينار مصاريف إضافية.",
      "ربح الأقساط: عند البيع بالتقسيط، احسب تكلفة رأس المال المجمّد. إذا بعت جهاز بـ 600 ألف على 6 أشهر بدلاً من 500 ألف نقداً، الربح الإضافي 100 ألف. لكن هل يغطي تكلفة الانتظار ومخاطر عدم السداد؟",
      "تقارير الأرباح: النظام الجيد يعطيك تقرير ربح يومي/أسبوعي/شهري يحتسب جميع التكاليف. يوضح لك أي المنتجات الأكثر ربحية وأي البائعين الأفضل أداءً.",
      "في Milon، تقارير الأرباح تحتسب كل شيء تلقائياً - من تكلفة الشراء إلى المصاريف التشغيلية. تعرف ربحك الحقيقي بنقرة واحدة.",
    ],
    date: "2026-07-03",
    readTime: "4 دقائق",
    tags: ["حساب الأرباح", "محاسبة", "تقارير مالية"],
    slug: "mobile-shop-profit-calculation",
    relatedSlugs: [
      "mobile-installment-management-system",
      "best-mobile-shop-management-software-iraq",
    ],
  },
  {
    id: "7",
    title: "إدارة الموردين لمحلات الموبايل - بناء علاقات ناجحة",
    excerpt:
      "كيف تختار الموردين المناسبين وتبني علاقات طويلة الأمد؟ تعلّم إدارة المشتريات، تتبع الشحنات، وتقييم أداء الموردين.",
    description:
      "دليل إدارة الموردين لمحلات الموبايل. اختيار الموردين، تتبع الشحنات، كشف حساب المورد، وتقييم الأداء.",
    content: [
      "العلاقة مع الموردين هي أساس نجاح أي محل موبايل. المورد الجيد يعني أسعار أفضل، توفر دائم، وضمان موثوق. لكن إدارة هذه العلاقة تحتاج نظاماً واضحاً.",
      "اختيار المورد: لا تعتمد على مورد واحد. تعامل مع 3-5 موردين على الأقل. قارن الأسعار، سرعة التوصيل، جودة الأجهزة، وسياسة الاستبدال. سجّل كل هذه المعلومات.",
      "كشف حساب المورد: لكل مورد كشف حساب واضح - كم اشتريت منه، كم دفعت، وكم المتبقي عليك. هذا يمنع الخلافات ويبني الثقة.",
      "تتبع الشحنات: عند طلب بضاعة، سجّل تفاصيل الطلب (الكمية، الأنواع، السعر المتفق عليه). عند الاستلام، تحقق من المطابقة وسجّل أي نقص أو اختلاف.",
      "تقييم الأداء: بعد فترة، قيّم كل مورد: هل يلتزم بالمواعيد؟ هل الأسعار تنافسية؟ هل جودة الأجهزة ثابتة؟ هل يتعاون في حالات الضمان؟ هذا التقييم يساعدك في تركيز تعاملك مع الأفضل.",
      "المفاوضة: كلما زادت مشترياتك من مورد معين، تحسّن موقفك التفاوضي. استخدم بيانات مشترياتك السابقة للتفاوض على أسعار أفضل أو شروط دفع مرنة.",
      "في Milon، نظام الموردين يتتبع كل شيء - من الطلبات والشحنات إلى كشوف الحسابات وتقييم الأداء. كل مورد له ملف كامل يساعدك في اتخاذ قرارات شراء أفضل.",
    ],
    date: "2026-06-28",
    readTime: "4 دقائق",
    tags: ["إدارة الموردين", "المشتريات", "سلسلة التوريد"],
    slug: "mobile-shop-supplier-management",
    relatedSlugs: [
      "how-to-manage-mobile-store-inventory",
      "mobile-shop-profit-calculation",
    ],
  },
  {
    id: "8",
    title: "كيف تفتح محل موبايلات ناجح في العراق - دليل المبتدئين",
    excerpt:
      "دليل شامل لكل من يريد فتح محل موبايلات جديد. من اختيار الموقع ورأس المال المطلوب إلى اختيار الموردين وبناء قاعدة زبائن.",
    description:
      "دليل شامل لفتح محل موبايلات ناجح في العراق. رأس المال المطلوب، اختيار الموقع، الموردين، والنصائح العملية للمبتدئين.",
    content: [
      "فتح محل موبايلات في العراق يمكن أن يكون مشروعاً مربحاً جداً إذا تم التخطيط له بشكل صحيح. سوق الموبايل العراقي في نمو مستمر، والطلب على الأجهزة والخدمات يزداد يومياً.",
      "رأس المال المطلوب: لفتح محل موبايلات متوسط الحجم، تحتاج بين 15-30 مليون دينار عراقي كحد أدنى. هذا يشمل: إيجار المحل (3-6 أشهر مقدماً)، تجهيزات المحل (واجهات عرض، كاميرات، كاونتر)، والبضاعة الأولية.",
      "اختيار الموقع: الموقع هو أهم عامل نجاح. ابحث عن مكان في سوق تجاري نشط أو شارع رئيسي. قرب المحل من محلات موبايل أخرى ليس سيئاً - فالزبائن يأتون للمنطقة للمقارنة.",
      "اختيار الموردين: ابدأ بـ 2-3 موردين موثوقين. تعامل مع الوكلاء الرسميين للماركات الشائعة (Samsung, Xiaomi, iPhone). تفاوض على شروط دفع مريحة - بعض الموردين يقبلون الدفع الآجل.",
      "التنوع في المنتجات: لا تعتمد على بيع الأجهزة فقط. أضف إكسسوارات (كفرات، شواحن، سماعات)، خدمات صيانة، وبيع بالأقساط. التنوع يزيد مصادر الدخل ويجذب شرائح مختلفة.",
      "بناء قاعدة زبائن: قدّم خدمة ممتازة من اليوم الأول. الزبون الراضي يجلب 5 زبائن جدد. أنشئ مجموعة واتساب لعروضك، واحتفظ ببيانات زبائنك لإعلامهم بالعروض الجديدة.",
      "استخدام التكنولوجيا: من اليوم الأول، استخدم نظام إدارة رقمي مثل Milon. لا تعتمد على الدفاتر الورقية. النظام الرقمي يوفر وقتك، يقلل الأخطاء، ويعطيك صورة واضحة عن أداء محلك.",
      "نصيحة أخيرة: ابدأ صغيراً وتوسّع تدريجياً. لا تستثمر كل رأس مالك في البضاعة. احتفظ بسيولة كافية لتغطية المصاريف التشغيلية لأول 3-6 أشهر.",
    ],
    date: "2026-07-16",
    readTime: "6 دقائق",
    tags: ["فتح محل موبايلات", "مشروع تجاري", "العراق"],
    slug: "how-to-open-mobile-shop-iraq",
    relatedSlugs: [
      "best-mobile-shop-management-software-iraq",
      "mobile-shop-supplier-management",
    ],
  },
  {
    id: "9",
    title: "حماية محل الموبايل من السرقة والاحتيال - 10 نصائح عملية",
    excerpt:
      "كيف تحمي متجرك من السرقة الداخلية والخارجية؟ نصائح عملية مجرّبة لتأمين المخزون، منع الاحتيال، وحماية أموالك.",
    description:
      "10 نصائح عملية لحماية محل الموبايل من السرقة والاحتيال. تأمين المخزون، كاميرات المراقبة، تتبع IMEI، وصلاحيات الموظفين.",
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
      "10. استخدام نظام رقمي: النظام الرقمي مثل Milon يسجّل كل عملية بتاريخها ووقتها واسم الموظف. لا يمكن حذف أو تعديل السجلات. هذا يخلق رقابة تلقائية على كل شيء.",
    ],
    date: "2026-07-14",
    readTime: "5 دقائق",
    tags: ["حماية المتجر", "منع السرقة", "أمان المحل"],
    slug: "protect-mobile-shop-theft-fraud",
    relatedSlugs: [
      "imei-tracking-system-why-every-mobile-shop-needs-it",
      "how-to-manage-mobile-store-inventory",
    ],
  },
  {
    id: "10",
    title: "إدارة ضمان الأجهزة في محلات الموبايل - الدليل الكامل",
    excerpt:
      "كيف تدير ضمانات الأجهزة بشكل احترافي؟ من تسجيل الضمان وتتبع المدة إلى التعامل مع حالات الإرجاع والاستبدال.",
    description:
      "الدليل الكامل لإدارة ضمان الأجهزة في محلات الموبايل. تسجيل الضمان، تتبع المدة، حالات الإرجاع، وبناء ثقة الزبائن.",
    content: [
      "الضمان هو أحد أهم عوامل بناء الثقة مع الزبائن. المحل الذي يقدّم ضمان واضح ويلتزم به يكسب سمعة ممتازة وزبائن دائمين.",
      "أنواع الضمان: ضمان الشركة المصنّعة (عادة سنة كاملة)، ضمان المحل (يحدده صاحب المحل، عادة 3-6 أشهر)، وضمان الصيانة (7-30 يوم على الإصلاح).",
      "تسجيل الضمان: عند بيع كل جهاز، سجّل في النظام: رقم IMEI، تاريخ البيع، مدة الضمان، ونوع الضمان (شامل أو محدود). أعطِ الزبون كرت ضمان مطبوع.",
      "شروط الضمان: حدد بوضوح ما يشمله الضمان وما لا يشمله. عادةً: الضمان لا يشمل الكسر، دخول الماء، أو العبث بالجهاز. اكتب الشروط على كرت الضمان.",
      "تتبع المدة: النظام يحسب تلقائياً المدة المتبقية من الضمان. عندما يأتي زبون بجهاز، تحقق فوراً هل لا يزال تحت الضمان أم لا.",
      "التعامل مع حالات الضمان: عندما يعود زبون بجهاز تحت الضمان: 1) تحقق من رقم IMEI في النظام، 2) تأكد أن العطل مشمول بالضمان، 3) قرر: إصلاح أم استبدال، 4) سجّل الحالة في النظام.",
      "الضمان كأداة تسويق: '6 أشهر ضمان شامل' عبارة تجذب الزبائن. الضمان الجيد يميّزك عن المنافسين ويبرر سعراً أعلى قليلاً.",
      "في Milon، نظام الضمان مدمج مع المبيعات والصيانة. عند بيع جهاز، يُنشأ سجل ضمان تلقائياً. عند استلام جهاز للصيانة، النظام يتحقق تلقائياً من حالة الضمان ويعلمك إذا كان مشمولاً أم لا.",
    ],
    date: "2026-07-11",
    readTime: "5 دقائق",
    tags: ["إدارة الضمان", "خدمة العملاء", "محل موبايل"],
    slug: "mobile-shop-warranty-management-guide",
    relatedSlugs: [
      "mobile-repair-center-management-software",
      "imei-tracking-system-why-every-mobile-shop-needs-it",
    ],
  },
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
      headline: article.title,
      description: article.description,
      datePublished: article.date,
      dateModified: article.date,
      author: {
        "@type": "Organization",
        name: "Milon",
        url: "https://x-milon.com",
      },
      publisher: {
        "@type": "Organization",
        name: "Milon",
        url: "https://x-milon.com",
        logo: {
          "@type": "ImageObject",
          url: BRAND_LOGO_ABSOLUTE_URL,
        },
      },
      mainEntityOfPage: {
        "@type": "WebPage",
        "@id": `https://x-milon.com/blog/${article.slug}`,
      },
      keywords: article.tags.join(", "),
      inLanguage: "ar",
      wordCount: article.content.join(" ").split(" ").length,
    };

    const script = document.createElement("script");
    script.id = "article-jsonld";
    script.type = "application/ld+json";
    script.textContent = JSON.stringify(jsonLd);
    document.head.appendChild(script);

    return () => {
      script.remove();
    };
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
      document.title = "مدونة Milon - نصائح إدارة متاجر الموبايل";
      updateMeta(
        "description",
        "مقالات ونصائح عملية لإدارة محلات الموبايل. برامج المحاسبة، تتبع IMEI، إدارة الأقساط، الصيانة، والمخزون."
      );
      updateMeta("og:title", "مدونة Milon - نصائح إدارة متاجر الموبايل");
      updateMeta(
        "og:description",
        "مقالات ونصائح عملية لإدارة محلات الموبايل"
      );
      updateMeta("og:url", "https://x-milon.com/blog");
      updateMeta("og:type", "website");
    }
    return () => {
      document.title = "X-Milon - نظام إدارة شركات الموبايل";
    };
  }, [article]);
}

function updateMeta(name: string, content: string) {
  const isOg =
    name.startsWith("og:") ||
    name.startsWith("article:") ||
    name.startsWith("twitter:");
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
  const { text } = usePublicLocale();
  const url = `https://x-milon.com/blog/${article.slug}`;
  const shareText = article.title;
  return (
    <div className="blog-share">
      <span className="blog-share-title">
        <Share2 aria-hidden="true" />
        {text("شارك المقال:", "Share article:")}
      </span>
      <a
        href={`https://wa.me/?text=${encodeURIComponent(shareText + "\n" + url)}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={text("مشاركة عبر واتساب", "Share on WhatsApp")}
        style={{ minWidth: 44, minHeight: 44 }}
      >
        <MessageCircle aria-hidden="true" />
      </a>
      <a
        href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(shareText)}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={text("مشاركة عبر تيليجرام", "Share on Telegram")}
        style={{ minWidth: 44, minHeight: 44 }}
      >
        <Send aria-hidden="true" />
      </a>
      <a
        href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={text("مشاركة عبر فيسبوك", "Share on Facebook")}
        style={{ minWidth: 44, minHeight: 44 }}
      >
        <svg fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M18 2h-3a5 5 0 00-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 011-1h3z" />
        </svg>
      </a>
    </div>
  );
}

/* ═══════════ BREADCRUMB ═══════════ */
function Breadcrumb({ article }: { article?: BlogArticle }) {
  const { text } = usePublicLocale();
  return (
    <nav
      aria-label={text("مسار التنقل", "Breadcrumb")}
      className="secondary-breadcrumb"
    >
      <Link href="/">{text("الرئيسية", "Home")}</Link>
      <span aria-hidden="true">/</span>
      {article ? (
        <Link href="/blog">{text("المدونة", "Blog")}</Link>
      ) : (
        <span aria-current="page">{text("المدونة", "Blog")}</span>
      )}
      {article ? (
        <>
          <span aria-hidden="true">/</span>
          <span
            className="min-w-0 break-words"
            aria-current="page"
            lang="ar"
            dir="rtl"
          >
            {article.title}
          </span>
        </>
      ) : null}
    </nav>
  );
}

type BlogOrigin = { key: string; slug: string; top: number };
const blogOrigins = new Map<string, BlogOrigin>();
function knownBlogOrigin(state: any): BlogOrigin | undefined {
  const origin = state?.blogOrigin as BlogOrigin | undefined;
  return origin && blogOrigins.get(origin.key) === origin ? origin : origin && blogOrigins.has(origin.key) ? blogOrigins.get(origin.key) : undefined;
}

/* ═══════════ RELATED ARTICLES ═══════════ */
function RelatedArticles({
  currentSlug,
  relatedSlugs,
}: {
  currentSlug: string;
  relatedSlugs: string[];
}) {
  const { text } = usePublicLocale();
  const origin = knownBlogOrigin(useHistoryState());
  const related = articles.filter(
    article =>
      relatedSlugs.includes(article.slug) && article.slug !== currentSlug
  );
  if (related.length === 0) return null;
  return (
    <section className="blog-related" aria-labelledby="related-articles-title">
      <h2 id="related-articles-title" className="milon-v8-section-title">
        {text("مقالات ذات صلة", "Related articles")}
      </h2>
      <div className="blog-related-grid">
        {related.map(article => (
          <Link
            key={article.id}
            href={`/blog/${article.slug}`}
            className="blog-related-card"
            replace={origin ? true : undefined}
            state={origin ? { blogOrigin: origin } : undefined}
          >
            <h3
              lang="ar"
              dir="rtl"
              style={{ fontSize: 16, lineHeight: 1.7, fontWeight: 700 }}
            >
              {article.title}
            </h3>
            <p lang="ar" dir="rtl">
              {article.excerpt}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}

/* ═══════════ ARTICLE VIEW ═══════════ */
function ArticleView({
  article,
  onBack,
}: {
  article: BlogArticle;
  onBack: (event: React.MouseEvent) => void;
}) {
  const { language, locale, text } = usePublicLocale();
  const BackArrow = language === "ar" ? ChevronRight : ChevronLeft;
  useArticleStructuredData(article);
  useArticleMeta(article);
  return (
    <article
      className="blog-article min-w-0 break-words"
      style={{
        width:
          "min(800px, calc(100% - max(16px, env(safe-area-inset-left, 0px)) - max(16px, env(safe-area-inset-right, 0px))))",
      }}
    >
      <Breadcrumb article={article} />
      <Link href="/blog" onClick={onBack} className="blog-back">
        <BackArrow aria-hidden="true" />
        {text("العودة للمدونة", "Back to blog")}
      </Link>
      <header className="blog-article-header">
        <h1 tabIndex={-1} className="blog-article-title milon-v8-title" lang="ar" dir="rtl">
          {article.title}
        </h1>
        <p className="milon-v8-muted mt-4">
          {text("لغة المقال: العربية", "This article is available in Arabic.")}
        </p>
        <div
          className="blog-article-meta"
          aria-label={text("معلومات المقال", "Article information")}
        >
          <span>
            <Calendar aria-hidden="true" />
            <PublicationDate day={article.date} language={locale} />
          </span>
          <span>
            <Clock aria-hidden="true" />
            {language === "ar"
              ? locale === "ckb" ? `${article.readTime.split(" ")[0]} خولەک` : article.readTime
              : `${article.readTime.split(" ")[0]} min read`}
          </span>
        </div>
        <div
          className="blog-tags blog-article-tags"
          aria-label={text("وسوم المقال", "Article tags")}
          lang="ar"
          dir="rtl"
        >
          {article.tags.map(tag => (
            <span key={tag}>
              <Tag aria-hidden="true" />
              {tag}
            </span>
          ))}
        </div>
      </header>
      <div className="blog-copy" lang="ar" dir="rtl">
        {article.content.map((paragraph, index) => {
          // Keep the editorial text intact; expose its existing topic labels as headings.
          const separator = paragraph.indexOf(":");
          if (index > 0 && separator > 0 && separator < 45) {
            const stepSeparator = paragraph.indexOf(" - ");
            const headingEnd =
              /^(أولاً|ثانياً|ثالثاً|رابعاً|خامساً|الخطوة)/.test(paragraph) &&
              stepSeparator > separator &&
              stepSeparator < 90
                ? stepSeparator
                : separator + 1;
            return (
              <section key={index}>
                <h2 className="milon-v8-section-title mb-3">
                  {paragraph.slice(0, headingEnd)}
                </h2>
                <p>{paragraph.slice(headingEnd)}</p>
              </section>
            );
          }
          return <p key={index}>{paragraph}</p>;
        })}
      </div>
      <SocialShare article={article} />
      <RelatedArticles
        currentSlug={article.slug}
        relatedSlugs={article.relatedSlugs}
      />
      <section
        className="blog-cta"
        aria-label={text("التعرّف على تجربة Milon", "Explore the Milon trial")}
      >
        <div lang={locale} dir={language === "en" ? "ltr" : "rtl"}>
          <h3>{text("جرّب Milon مجاناً لمدة 3 أيام (72 ساعة)", "Try Milon free for 3 days (72 hours)")}</h3>
          <p>{text("ابدأ بإدارة متجرك باحترافية - بدون بطاقة ائتمان", "Start managing your store professionally — no credit card required")}</p>
        </div>
        <Link
          href="/"
          className="public-button public-button-small"
          style={{ minHeight: 48 }}
        >
          {text("تعرّف على تجربة Milon", "Explore the Milon trial")}
        </Link>
      </section>
    </article>
  );
}

const frequentlyAskedQuestions = [
  {
    q: "ما هو أفضل برنامج إدارة محل موبايلات في العراق؟",
    a: "Milon هو نظام ERP متكامل مصمم خصيصاً لمحلات الموبايل. يوفر إدارة المبيعات، المخزون، الأقساط، الصيانة، والموردين في منصة واحدة سهلة الاستخدام.",
  },
  {
    q: "هل يدعم البرنامج تتبع أرقام IMEI؟",
    a: "نعم، Milon يتتبع رقم IMEI لكل جهاز من لحظة استلامه من المورد حتى بيعه للزبون. هذا يحمي متجرك من السرقة ويسهّل إدارة الضمان.",
  },
  {
    q: "هل يمكنني إدارة الأقساط والديون؟",
    a: "نعم، النظام يوفر إدارة كاملة للأقساط مع تنبيهات تلقائية عند اقتراب موعد الدفع أو التأخر، وتقارير مفصلة عن المبالغ المستحقة.",
  },
  {
    q: "هل البرنامج مجاني؟",
    qEn: "Is the software free?",
    a: "يمكنك تجربة Milon مجاناً لمدة 3 أيام (72 ساعة). سجّل الآن وابدأ بإدارة متجرك باحترافية بدون بطاقة ائتمان.",
    aEn: "You can try Milon free for 3 days (72 hours). Register now and start managing your store professionally, with no credit card required.",
  },
  {
    q: "هل يعمل على الموبايل والكمبيوتر؟",
    a: "نعم، Milon يعمل على جميع الأجهزة - كمبيوتر، تابلت، وموبايل. واجهة متجاوبة تتكيف مع حجم الشاشة تلقائياً.",
  },
];

/* ═══════════ BLOG PAGE ═══════════ */
export default function Blog() {
  return (
    <PublicLocaleProvider>
      <BlogContent />
    </PublicLocaleProvider>
  );
}

function BlogContent() {
  const { language, locale, text } = usePublicLocale();
  const ReadArrow = language === "ar" ? ArrowLeft : ArrowRight;
  const params = useParams<{ slug?: string }>();
  const [, navigate] = useLocation();
  const historyState = useHistoryState() as any;
  const origin = knownBlogOrigin(historyState);
  useEffect(() => {
    if (params.slug) {
      const frame = requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(".blog-article-title, #blog-missing-title")?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: "auto" });
      });
      return () => cancelAnimationFrame(frame);
    }
    const returning = historyState?.blogReturn as BlogOrigin | undefined;
    if (!returning || !blogOrigins.has(returning.key)) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(`blog-card-${returning.slug}`)?.focus({ preventScroll: true });
      window.scrollTo({ top: returning.top, behavior: "auto" });
    });
    return () => cancelAnimationFrame(frame);
  }, [params.slug, historyState]);
  const returnToBlog = (event: React.MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (origin) window.history.back();
    else navigate("/blog", { replace: true });
  };
  const openArticle = (event: React.MouseEvent, slug: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const next = { key: `${Date.now()}-${Math.random()}`, slug, top: window.scrollY };
    blogOrigins.set(next.key, next);
    // Only non-sensitive public position metadata belongs in history.state.
    window.history.replaceState({ ...window.history.state, blogReturn: next }, "", window.location.href);
    navigate(`/blog/${slug}`, { state: { blogOrigin: next } });
  };
  const selectedArticle = params.slug
    ? articles.find(article => article.slug === params.slug) || null
    : null;
  useArticleMeta(selectedArticle);
  useArticleStructuredData(selectedArticle);

  if (selectedArticle)
    return (
      <PublicShell page="blog-article" className="secondary-site">
        <PublicHeader mode="secondary" activePath="/blog" />
        <main
          className="secondary-main milon-v8-page"
          data-milon-page="Blog"
          dir={language === "en" ? "ltr" : "rtl"}
          lang={locale}
        >
          <ArticleView
            article={selectedArticle}
            onBack={returnToBlog}
          />
        </main>
        <PublicFooter />
      </PublicShell>
    );

  if (params.slug)
    return (
      <PublicShell page="blog-article" className="secondary-site">
        <PublicHeader mode="secondary" activePath="/blog" />
        <main
          className="secondary-main milon-v8-page"
          data-milon-page="Blog"
          dir={language === "en" ? "ltr" : "rtl"}
          lang={locale}
        >
          <div className="secondary-container">
            <section
              className="blog-empty milon-v8-state"
              aria-labelledby="blog-missing-title"
            >
              <BookOpen aria-hidden="true" />
              <h1 tabIndex={-1} id="blog-missing-title" className="milon-v8-title">
                {text("المقال غير موجود", "Article not found")}
              </h1>
              <p>
                {text(
                  "الرابط لا يطابق مقالاً منشوراً. يمكنك العودة إلى فهرس المدونة لاختيار دليل آخر.",
                  "This link does not match a published article. Return to the blog to choose another guide."
                )}
              </p>
              <Link
                href="/blog"
                className="public-button mt-6"
                style={{ minHeight: 48 }}
              >
                {text("العودة للمدونة", "Back to blog")}
              </Link>
            </section>
          </div>
        </main>
        <PublicFooter />
      </PublicShell>
    );

  return (
    <PublicShell page="blog" className="secondary-site">
      <PublicHeader mode="secondary" activePath="/blog" />
      <main
        className="secondary-main milon-v8-page"
        data-milon-page="Blog"
        dir={language === "en" ? "ltr" : "rtl"}
        lang={locale}
      >
        <div className="secondary-container">
          <header className="blog-index-header">
            <div>
              <p className="secondary-kicker">
                <BookOpen aria-hidden="true" />
                {text("مركز المعرفة", "Knowledge centre")}
              </p>
              <h1 className="milon-v8-title">
                {text("مدونة Milon", "Milon blog")}
              </h1>
              <p>
                {text(
                  "مقالات وإرشادات عملية لأصحاب متاجر الموبايل",
                  "Practical articles and guides for mobile store owners"
                )}
              </p>
            </div>
            <p
              className="blog-count"
              aria-label={text("ملخص فهرس المدونة", "Blog index summary")}
            >
              <b className="counter-num">{articles.length}</b>{" "}
              {text("مقالات منشورة", "published articles")}
            </p>
          </header>
          <Breadcrumb />
          <p className="milon-v8-muted mb-6">
            {text(
              "المقالات مرتبة تحريرياً، وليست بحسب الأحدث. المحتوى متاح بالعربية.",
              "Articles are in editorial order, not newest first. Content is available in Arabic."
            )}
          </p>
          {articles.length === 0 ? (
            <section className="blog-empty milon-v8-state" role="status">
              <BookOpen aria-hidden="true" />
              <h2>
                {text(
                  "لا توجد مقالات منشورة حالياً",
                  "No published articles yet"
                )}
              </h2>
              <p>
                {text(
                  "ستظهر الأدلة والنصائح الجديدة هنا عند نشرها.",
                  "New guides and tips will appear here when published."
                )}
              </p>
            </section>
          ) : (
            <section
              className="blog-grid"
              aria-label={text("مقالات المدونة", "Blog articles")}
            >
              {articles.map(article => (
                <article key={article.id} className="blog-card break-words">
                  <Link id={`blog-card-${article.slug}`} href={`/blog/${article.slug}`} onClick={event => openArticle(event, article.slug)}>
                    <div className="blog-meta">
                      <span>
                        <Calendar aria-hidden="true" />
                        <PublicationDate day={article.date} language={locale} />
                      </span>
                      <span>
                        <Clock aria-hidden="true" />
                        {language === "ar"
                          ? locale === "ckb" ? `${article.readTime.split(" ")[0]} خولەک` : article.readTime
                          : `${article.readTime.split(" ")[0]} min read`}
                      </span>
                    </div>
                    <h2 lang="ar" dir="rtl">
                      {article.title}
                    </h2>
                    <p lang="ar" dir="rtl">
                      {article.excerpt}
                    </p>
                    <div className="blog-tags" lang="ar" dir="rtl">
                      {article.tags.slice(0, 2).map(tag => (
                        <span key={tag}>{tag}</span>
                      ))}
                    </div>
                    <span className="blog-read-link">
                      {text("اقرأ المقال", "Read article")}
                      <ReadArrow aria-hidden="true" />
                    </span>
                  </Link>
                </article>
              ))}
            </section>
          )}
          <section
            className="blog-seo"
            lang="ar"
            dir="rtl"
            aria-label="معلومات عن نظام إدارة متجر الموبايل"
          >
            <h2>لماذا تحتاج نظام إدارة لمتجر الموبايل؟</h2>
            <p>
              في سوق الموبايل العراقي المتنامي، أصبح الاعتماد على الدفاتر
              الورقية والجداول اليدوية غير كافٍ. المنافسة تزداد، والزبائن
              يتوقعون خدمة أسرع وأدق. نظام إدارة متكامل مثل Milon يساعدك على
              مواكبة هذا التطور.
            </p>
            <p>
              سواء كنت تدير محلاً صغيراً أو سلسلة متاجر، الأتمتة توفر وقتك، تقلل
              الأخطاء، وتزيد أرباحك. ابدأ اليوم واكتشف كيف يمكن لـ Milon أن
              يحوّل طريقة إدارتك لمتجرك.
            </p>
            <div className="blog-faq">
              <h2>الأسئلة الشائعة</h2>
              {frequentlyAskedQuestions.map(faq => (
                <details key={faq.q} lang={faq.qEn || locale === "ckb" ? locale : "ar"} dir={faq.qEn && language === "en" ? "ltr" : "rtl"}>
                  <summary className="min-h-12">
                    {text(faq.q, faq.qEn ?? faq.q)}
                    <ChevronLeft aria-hidden="true" />
                  </summary>
                  <p>{text(faq.a, faq.aEn ?? faq.a)}</p>
                </details>
              ))}
            </div>
          </section>
        </div>
      </main>
      <PublicFooter />
    </PublicShell>
  );
}
