import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useEffect } from "react";
import { Link } from "wouter";
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  Heart,
  Mail,
  MapPin,
  Shield,
  Target,
  Users,
  Zap,
} from "lucide-react";
import { BRAND_LOGO_ABSOLUTE_URL } from "@shared/brand";
import {
  PublicFooter,
  PublicHeader,
  PublicShell,
} from "@/components/public/PublicShell";
import {
  PublicLocaleProvider,
  usePublicLocale,
} from "@/components/public/PublicLocale";
import "@/styles/public-secondary.css";

function useAboutMeta() {
  useEffect(() => {
    document.title = "من نحن - Milon | نظام إدارة شركات الموبايل";
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute(
        "content",
        "تعرّف على فريق Milon ورؤيتنا في تطوير أفضل نظام إدارة لشركات الموبايل. خبرة عملية في قطاع الاتصالات والتكنولوجيا."
      );
    }
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle)
      ogTitle.setAttribute(
        "content",
        "من نحن - Milon | نظام إدارة شركات الموبايل"
      );
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc)
      ogDesc.setAttribute(
        "content",
        "تعرّف على فريق Milon ورؤيتنا في تطوير أفضل نظام إدارة لشركات الموبايل."
      );
    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute("content", "https://x-milon.com/about");

    return () => {
      document.title = "X-Milon - نظام إدارة شركات الموبايل";
    };
  }, []);
}

function useOrganizationSchema() {
  const uiCopy = useDisplayCopy();
  useEffect(() => {
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.id = "about-jsonld";
    script.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Milon",
      alternateName: "ميلون",
      url: "https://x-milon.com",
      logo: BRAND_LOGO_ABSOLUTE_URL,
      description: uiCopy("نظام إدارة متكامل لشركات ومحلات الموبايل"),
      foundingDate: "2026",
      areaServed: { "@type": "Country", name: "Iraq" },
      knowsLanguage: ["ar", "en"],
      sameAs: [],
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "customer support",
        availableLanguage: ["Arabic", "English"],
      },
    });
    document.head.appendChild(script);
    return () => document.getElementById("about-jsonld")?.remove();
  }, []);
}

const values = [
  {
    icon: Shield,
    title: "الأمان والموثوقية",
    titleEn: "Security and reliability",
    description:
      "نحمي بيانات عملائنا بأعلى معايير الأمان. نسخ احتياطية يومية وتشفير كامل للبيانات.",
    descriptionEn:
      "We protect our customers’ data with the highest security standards. Daily backups and full data encryption.",
  },
  {
    icon: Zap,
    title: "السرعة والكفاءة",
    titleEn: "Speed and efficiency",
    description:
      "نظام سريع وسلس يوفر وقتك ويزيد إنتاجيتك. واجهة بسيطة بدون تعقيد.",
    descriptionEn:
      "A fast, smooth system that saves you time and increases productivity. A simple interface without complexity.",
  },
  {
    icon: Heart,
    title: "الدعم المستمر",
    titleEn: "Ongoing support",
    description:
      "فريق دعم متاح دائماً لمساعدتك. نستمع لملاحظاتك ونطوّر النظام بناءً على احتياجاتك.",
    descriptionEn:
      "A support team always available to help. We listen to your feedback and develop the system around your needs.",
  },
  {
    icon: Globe,
    title: "مصمم للعراق",
    titleEn: "Designed for Iraq",
    description:
      "مبني خصيصاً لسوق الموبايل العراقي. يدعم الدينار العراقي والدولار، ومصمم بالعربية أولاً.",
    descriptionEn:
      "Built specifically for Iraq’s mobile retail market. Supports Iraqi dinars and US dollars, with an Arabic-first design.",
  },
];

const milestones = [
  {
    year: "2026",
    event: "تأسيس Milon وإطلاق النسخة الأولى",
    eventEn: "Milon founded and the first version launched",
    upcoming: false,
  },
  {
    year: "2026",
    event: "إضافة نظام الصيانة والموردين",
    eventEn: "Maintenance and supplier management added",
    upcoming: false,
  },
  {
    year: "2026",
    event: "إطلاق نظام الأقساط والإشعارات الذكية",
    eventEn: "Installments and smart notifications launched",
    upcoming: false,
  },
  {
    year: "قريباً",
    event: "تطبيق الموبايل وتوسع إقليمي",
    eventEn: "Mobile app and regional expansion",
    upcoming: true,
  },
];

const differentiators = [
  {
    title: "مبني للعراق",
    titleEn: "Built for Iraq",
    desc: "ليس نظام مترجم من لغة أخرى. مصمم من الصفر لسوق الموبايل العراقي بكل تفاصيله.",
    descEn:
      "Not a system translated from another language. Designed from the ground up for Iraq’s mobile retail market and all its details.",
    icon: MapPin,
  },
  {
    title: "فريق محلي",
    titleEn: "A local team",
    desc: "فريق عراقي يفهم تحدياتك اليومية ويتحدث لغتك. دعم سريع ومباشر.",
    descEn:
      "An Iraqi team that understands your daily challenges and speaks your language. Fast, direct support.",
    icon: Users,
  },
  {
    title: "تطوير مستمر",
    titleEn: "Continuous development",
    desc: "نضيف ميزات جديدة كل أسبوع بناءً على ملاحظات عملائنا الفعلية.",
    descEn:
      "We add new features every week based on feedback from our actual customers.",
    icon: Zap,
  },
];

function SectionHeading({
  title,
  subtitle,
}: {
  title: string;
  subtitle: string;
}) {
  return (
    <div className="secondary-section-heading">
      <h2 className="milon-v8-section-title">{title}</h2>
      <p className="milon-v8-muted">{subtitle}</p>
    </div>
  );
}

function AboutContent() {
  const displayLocale = useDisplayLocale();
  const { language, text } = usePublicLocale();
  const BreadcrumbArrow = language === "ar" ? ArrowLeft : ArrowRight;

  return (
    <PublicShell page="about" className="secondary-site">
      <PublicHeader mode="secondary" activePath="/about" />
      <main
        className="secondary-main milon-v8-page"
        data-milon-page="About"
        dir={language === "ar" ? "rtl" : "ltr"}
        lang={displayLocale ?? language}
        style={{
          paddingLeft: "env(safe-area-inset-left, 0px)",
          paddingRight: "env(safe-area-inset-right, 0px)",
        }}
      >
        <section className="secondary-hero">
          <div className="secondary-container">
            <nav
              className="secondary-breadcrumb flex-wrap"
              aria-label={text("مسار الصفحة", "Breadcrumb")}
            >
              <Link
                href="/"
                className="inline-flex min-h-11 items-center rounded-lg px-2"
              >
                {text("الرئيسية", "Home")}
              </Link>
              <BreadcrumbArrow aria-hidden="true" />
              <span aria-current="page">{text("من نحن", "About")}</span>
            </nav>
            <p className="secondary-kicker">
              <Target aria-hidden="true" />
              {text("عن Milon", "About Milon")}
            </p>
            <h1 className="milon-v8-title">
              {text("نبني مستقبل إدارة", "Building the future of")}{" "}
              <span>{text("شركات الموبايل", "mobile retail management")}</span>
            </h1>
            <p className="secondary-hero-copy milon-v8-muted">
              {text(
                "فريق عراقي متخصص يفهم تحديات سوق الموبايل المحلي. نطوّر أدوات ذكية تساعد أصحاب المحلات على النمو والنجاح.",
                "A specialist Iraqi team that understands the challenges of the local mobile retail market. We develop smart tools to help store owners grow and succeed."
              )}
            </p>
          </div>
        </section>

        <section className="secondary-section">
          <div className="secondary-container secondary-split-copy">
            <article>
              <h2 className="milon-v8-section-title">
                {text("رؤيتنا", "Our vision")}
              </h2>
              <p>
                {text(
                  "أن يكون Milon المنصة الأولى لإدارة شركات الموبايل. نسعى لتحويل كل محل موبايل من الإدارة الورقية إلى الإدارة الرقمية الذكية.",
                  "For Milon to be the leading platform for mobile retail management. We aim to help every mobile store move from paper-based management to smart digital management."
                )}
              </p>
              <p>
                {text(
                  "نؤمن أن التكنولوجيا يجب أن تكون سهلة ومتاحة للجميع. لذلك نصمم نظامنا ليكون بسيطاً وقوياً في نفس الوقت.",
                  "We believe technology should be easy and accessible to everyone. That is why we design our system to be simple and powerful at the same time."
                )}
              </p>
            </article>
            <article>
              <h2 className="milon-v8-section-title">
                {text("مهمتنا", "Our mission")}
              </h2>
              <p>
                {text(
                  "تمكين أصحاب محلات الموبايل من إدارة أعمالهم بكفاءة عالية من خلال أدوات رقمية متكاملة مصممة خصيصاً لاحتياجاتهم.",
                  "To empower mobile store owners to manage their businesses efficiently through integrated digital tools designed specifically for their needs."
                )}
              </p>
              <p>
                {text(
                  "من المبيعات والمخزون إلى الصيانة والأقساط والموردين - كل شيء في مكان واحد، بلغتك، وبالعملة التي تتعامل بها.",
                  "From sales and inventory to maintenance, installments and suppliers — everything in one place, in your language and the currency you use."
                )}
              </p>
            </article>
          </div>
        </section>

        <section className="secondary-section secondary-section-muted">
          <div className="secondary-container">
            <SectionHeading
              title={text("قيمنا", "Our values")}
              subtitle={text(
                "المبادئ التي نبني عليها كل ميزة وكل قرار",
                "The principles behind every feature and every decision"
              )}
            />
            <div className="secondary-feature-grid">
              {values.map(value => {
                const Icon = value.icon;
                return (
                  <article key={value.title} className="secondary-feature">
                    <Icon aria-hidden="true" />
                    <h3>{text(value.title, value.titleEn)}</h3>
                    <p style={{ fontSize: "16px" }}>
                      {text(value.description, value.descriptionEn)}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className="secondary-section">
          <div className="secondary-container secondary-story-layout">
            <div>
              <SectionHeading
                title={text("رحلتنا", "Our journey")}
                subtitle={text(
                  "من الفكرة إلى المنصة المتكاملة",
                  "From an idea to an integrated platform"
                )}
              />
            </div>
            <ol className="secondary-timeline">
              {milestones.map((milestone, index) => (
                <li key={`${milestone.year}-${index}`}>
                  <span
                    className={
                      milestone.upcoming
                        ? "secondary-year milon-v8-state milon-v8-status--neutral"
                        : "secondary-year"
                    }
                  >
                    {milestone.upcoming ? (
                      text(milestone.year, "Coming soon")
                    ) : (
                      <bdi dir="ltr">{milestone.year}</bdi>
                    )}
                  </span>
                  <p>{text(milestone.event, milestone.eventEn)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="secondary-section secondary-section-muted">
          <div className="secondary-container">
            <SectionHeading
              title={text("لماذا Milon؟", "Why Milon?")}
              subtitle={text(
                "ما يميزنا عن الحلول الأخرى",
                "What sets us apart from other solutions"
              )}
            />
            <div className="secondary-feature-grid secondary-feature-grid-three">
              {differentiators.map(item => {
                const Icon = item.icon;
                return (
                  <article key={item.title} className="secondary-feature">
                    <Icon aria-hidden="true" />
                    <h3>{text(item.title, item.titleEn)}</h3>
                    <p style={{ fontSize: "16px" }}>
                      {text(item.desc, item.descEn)}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className="secondary-section">
          <div className="secondary-container">
            <div className="secondary-contact">
              <div className="min-w-0">
                <SectionHeading
                  title={text("تواصل معنا", "Contact us")}
                  subtitle={text(
                    "لديك سؤال أو اقتراح؟ نحن هنا لمساعدتك. تواصل معنا في أي وقت.",
                    "Have a question or suggestion? We are here to help. Contact us at any time."
                  )}
                />
                <div className="secondary-contact-details">
                  <span className="min-w-0">
                    <Mail aria-hidden="true" />
                    <a
                      href="mailto:support@x-milon.com"
                      className="inline-flex min-h-11 min-w-0 items-center rounded-lg px-2 underline underline-offset-4"
                      aria-label={text(
                        "راسلنا على support@x-milon.com",
                        "Email us at support@x-milon.com"
                      )}
                    >
                      <b className="break-words" dir="ltr">
                        support@x-milon.com
                      </b>
                    </a>
                  </span>
                  <span>
                    <MapPin aria-hidden="true" />
                    <b>{text("العراق - السليمانية", "Iraq — Sulaymaniyah")}</b>
                  </span>
                </div>
              </div>
              <div className="min-w-0">
                <Link href="/register" className="public-button secondary-cta">
                  {text("ابدأ التجربة المجانية", "Start your free trial")}
                </Link>
                <p className="milon-v8-muted mt-3">
                  {text("تجربة مجانية لمدة 3 أيام (72 ساعة)", "Free trial for 3 days (72 hours)")}
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>
      <PublicFooter />
    </PublicShell>
  );
}

export default function About() {
  useAboutMeta();
  useOrganizationSchema();

  return (
    <PublicLocaleProvider>
      <AboutContent />
    </PublicLocaleProvider>
  );
}
