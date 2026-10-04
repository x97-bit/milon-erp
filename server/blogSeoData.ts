/**
 * Blog article metadata for server-side SEO injection.
 * This data is used to inject proper meta tags into the initial HTML
 * for blog routes so crawlers see article-specific metadata without JS.
 */
import { BRAND_LOGO_URL } from "../shared/brand";

export interface BlogSeoEntry {
  slug: string;
  title: string;
  description: string;
  date: string;
  tags: string[];
}

export const blogArticles: BlogSeoEntry[] = [
  {
    slug: "best-mobile-shop-management-software-iraq",
    title: "أفضل برنامج إدارة محل موبايلات في العراق 2026",
    description: "دليل شامل لاختيار أفضل برنامج إدارة محل موبايلات في العراق 2026. معايير الاختيار، المقارنة، وأهم الميزات المطلوبة.",
    date: "2026-07-15",
    tags: ["برنامج محاسبة", "إدارة محل موبايلات", "العراق"],
  },
  {
    slug: "how-to-manage-mobile-store-inventory",
    title: "كيف تدير مخزون متجر الموبايل باحترافية",
    description: "أفضل الممارسات لإدارة مخزون متجر الموبايل. تصنيف المنتجات، تتبع IMEI، تنبيهات النفاد، والجرد الدوري.",
    date: "2026-07-10",
    tags: ["إدارة المخزون", "تتبع IMEI", "متجر موبايل"],
  },
  {
    slug: "imei-tracking-system-why-every-mobile-shop-needs-it",
    title: "نظام تتبع IMEI - لماذا يحتاجه كل محل موبايلات",
    description: "أهمية نظام تتبع IMEI لمحلات الموبايل. حماية من السرقة، إدارة الضمان، منع الاحتيال، وتتبع سلسلة التوريد.",
    date: "2026-07-05",
    tags: ["تتبع IMEI", "حماية المتجر", "الضمان"],
  },
  {
    slug: "mobile-installment-management-system",
    title: "برنامج إدارة الأقساط لمحلات الموبايل - دليل شامل",
    description: "دليل شامل لإدارة أقساط محلات الموبايل. تتبع الدفعات، تنبيهات التأخر، حساب الأرباح، وتقليل المخاطر.",
    date: "2026-07-12",
    tags: ["إدارة الأقساط", "بيع بالتقسيط", "محل موبايل"],
  },
  {
    slug: "mobile-repair-center-management-software",
    title: "برنامج إدارة مركز صيانة الموبايل - من الاستلام للتسليم",
    description: "دليل عملي لإدارة مركز صيانة الموبايل. استلام الأجهزة، تتبع الحالة، إشعار الزبائن، وحساب تكاليف الإصلاح.",
    date: "2026-07-08",
    tags: ["صيانة الموبايل", "مركز صيانة", "إدارة ورشة"],
  },
  {
    slug: "mobile-shop-profit-calculation",
    title: "كيف تحسب أرباح محل الموبايل بدقة",
    description: "طريقة حساب أرباح محل الموبايل بدقة. التكاليف الخفية، هامش الربح، تقارير الأرباح، وتحليل الأداء المالي.",
    date: "2026-07-03",
    tags: ["حساب الأرباح", "محاسبة", "تقارير مالية"],
  },
  {
    slug: "mobile-shop-supplier-management",
    title: "إدارة الموردين لمحلات الموبايل - بناء علاقات ناجحة",
    description: "دليل إدارة الموردين لمحلات الموبايل. اختيار الموردين، تتبع الشحنات، كشف حساب المورد، وتقييم الأداء.",
    date: "2026-06-28",
    tags: ["إدارة الموردين", "المشتريات", "سلسلة التوريد"],
  },
  {
    slug: "how-to-open-mobile-shop-iraq",
    title: "كيف تفتح محل موبايلات ناجح في العراق - دليل المبتدئين",
    description: "دليل شامل لفتح محل موبايلات ناجح في العراق. رأس المال المطلوب، اختيار الموقع، الموردين، والنصائح العملية للمبتدئين.",
    date: "2026-07-16",
    tags: ["فتح محل موبايلات", "مشروع تجاري", "العراق"],
  },
  {
    slug: "protect-mobile-shop-theft-fraud",
    title: "حماية محل الموبايل من السرقة والاحتيال - 10 نصائح عملية",
    description: "10 نصائح عملية لحماية محل الموبايل من السرقة والاحتيال. تأمين المخزون، كاميرات المراقبة، تتبع IMEI، وصلاحيات الموظفين.",
    date: "2026-07-14",
    tags: ["حماية المتجر", "منع السرقة", "أمان المحل"],
  },
  {
    slug: "mobile-shop-warranty-management-guide",
    title: "إدارة ضمان الأجهزة في محلات الموبايل - الدليل الكامل",
    description: "الدليل الكامل لإدارة ضمان الأجهزة في محلات الموبايل. تسجيل الضمان، تتبع المدة، حالات الإرجاع، وبناء ثقة الزبائن.",
    date: "2026-07-11",
    tags: ["إدارة الضمان", "خدمة العملاء", "محل موبايل"],
  },
];

/**
 * Find article by slug
 */
export function findArticleBySlug(slug: string): BlogSeoEntry | undefined {
  return blogArticles.find(a => a.slug === slug);
}

/**
 * Generate HTML head content for a blog article
 */
export function generateArticleHead(article: BlogSeoEntry, baseUrl: string): string {
  const fullUrl = `${baseUrl}/blog/${article.slug}`;
  const ogImage = "https://d2xsxph8kpxj0f.cloudfront.net/310419663030520609/2d3vTWbiU2todNM636L3Xf/milon-og-image-eWVFdLMsKfAnTzVP6Rj5jj.png";
  
  return `
    <title>${article.title} | Milon</title>
    <meta name="title" content="${article.title} | Milon" />
    <meta name="description" content="${article.description}" />
    <meta name="keywords" content="${article.tags.join(', ')}" />
    <link rel="canonical" href="${fullUrl}" />
    <meta property="og:type" content="article" />
    <meta property="og:url" content="${fullUrl}" />
    <meta property="og:title" content="${article.title}" />
    <meta property="og:description" content="${article.description}" />
    <meta property="og:image" content="${ogImage}" />
    <meta property="og:locale" content="ar_IQ" />
    <meta property="og:site_name" content="Milon ERP" />
    <meta property="article:published_time" content="${article.date}T00:00:00+03:00" />
    <meta property="article:tag" content="${article.tags.join(', ')}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${article.title}" />
    <meta name="twitter:description" content="${article.description}" />
    <meta name="twitter:image" content="${ogImage}" />`;
}

/**
 * Generate JSON-LD structured data for a blog article
 */
export function generateArticleJsonLd(article: BlogSeoEntry, baseUrl: string): string {
  const fullUrl = `${baseUrl}/blog/${article.slug}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    "headline": article.title,
    "description": article.description,
    "datePublished": `${article.date}T00:00:00+03:00`,
    "dateModified": `${article.date}T00:00:00+03:00`,
    "author": {
      "@type": "Organization",
      "name": "Milon",
      "url": baseUrl
    },
    "publisher": {
      "@type": "Organization",
      "name": "Milon",
      "logo": {
        "@type": "ImageObject",
        "url": `${baseUrl}${BRAND_LOGO_URL}`
      }
    },
    "mainEntityOfPage": {
      "@type": "WebPage",
      "@id": fullUrl
    },
    "keywords": article.tags.join(", "),
    "inLanguage": "ar",
    "url": fullUrl
  };
  return `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`;
}
