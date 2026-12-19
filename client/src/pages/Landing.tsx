import { useEffect, useRef } from "react";
import { Link } from "wouter";
import { ArrowLeft, ArrowRight, BarChart3, Check, CreditCard, FileText, Package, Shield, Truck, Users, Wrench } from "lucide-react";
import { PublicLocaleProvider, usePublicLocale } from "@/components/public/PublicLocale";
import { PublicFooter, PublicHeader, PublicShell, scrollToPublicSection } from "@/components/public/PublicShell";
import { RosetteArc } from "@/components/public/RosetteArc";
import "@/styles/landing-palette.css";

const features = [
  { icon: BarChart3, title: ["المبيعات", "Sales"], description: ["تتبع كل عملية بيع مع فواتير احترافية وتقارير فورية", "Track each sale with professional invoices and clear reports."] },
  { icon: Package, title: ["المخزون", "Inventory"], description: ["إدارة الأجهزة والإكسسوارات مع تنبيهات النقص", "Manage devices and accessories with low-stock alerts."] },
  { icon: Wrench, title: ["الصيانة", "Repairs"], description: ["استلام الجهاز ومتابعة الإصلاح حتى التسليم", "Follow every repair from intake to customer handover."] },
  { icon: Users, title: ["الموظفين", "Your team"], description: ["الرواتب والبصمة الذكية والسلف والمكافآت", "Keep salaries, smart attendance, advances and rewards connected."] },
  { icon: CreditCard, title: ["الأقساط والديون", "Debts & installments"], description: ["حسابات متراكمة وحركات تفصيلية للدفعات", "Follow balances, installments and detailed payment movements."] },
  { icon: Shield, title: ["الضمانات", "Warranties"], description: ["تسجيل ضمانات الأجهزة ومتابعة مواعيدها", "Record device warranties and follow their dates."] },
  { icon: Truck, title: ["التوصيل", "Delivery"], description: ["شركات التوصيل وتسوية الحسابات المعلّقة", "Manage delivery partners and outstanding settlements."] },
  { icon: FileText, title: ["التقارير", "Reports"], description: ["صورة واضحة للأرباح والتدفق النقدي والذمم", "See profits, cash movements and receivables clearly."] },
] as const;


function LandingContent() {
  const { language, locale, text } = usePublicLocale();
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const wrapper = stage.current;
    const hero = wrapper?.querySelector<HTMLElement>(".landing-hero");
    if (!wrapper || !hero || !window.matchMedia || !window.ResizeObserver) return;
    if (location.hash || window.scrollY > window.innerHeight) return;
    let active = true;
    let dispose: (() => void) | undefined;
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "/assets/XmCinema-2b7f849a.css";
    const styled = new Promise<void>((resolve, reject) => {
      stylesheet.onload = () => resolve();
      stylesheet.onerror = () => reject(new Error("Tour stylesheet unavailable"));
    });
    document.head.append(stylesheet);
    const entry = "/assets/XmTour-7711cd76.js";
    Promise.all([import(/* @vite-ignore */ entry), styled]).then(([tour]) => {
      if (active && wrapper.isConnected && !location.hash && window.scrollY < window.innerHeight) {
        dispose = tour.mount(hero, wrapper);
      }
    }).catch(() => {
      // Static marketing content, native anchors and account actions stay functional offline.
      stylesheet.remove();
    });
    return () => {
      active = false;
      dispose?.();
      stylesheet.remove();
    };
  }, []);
  const Forward = language === "ar" ? ArrowLeft : ArrowRight;
  return (
    <PublicShell page="landing" className="milon-landing milon-v8-page">
      <PublicHeader mode="marketing" />
      <main data-milon-page="Landing">
        <div ref={stage}><div><div aria-hidden="true" />
        <section className="public-container public-hero landing-hero" aria-labelledby="public-hero-title">
          <div>
            <p className="public-eyebrow"><bdi data-xm-brand="platform" dir="ltr">X-Milon</bdi>{text(" ERP · إدارة أوضح، قرار أسرع", " ERP · Clarity for every working day")}</p>
            <h1 id="public-hero-title" className="public-hero-title">{text("أدِر متجرك", "Run your store.")}<br /><span className="public-accent">{text("باحترافية", "With confidence.")}</span></h1>
            <p className="public-hero-description">{text("نظام متكامل لإدارة المبيعات والمخزون والحسابات لمتاجر الموبايل. كل تفاصيل العمل، في مكان واحد واضح.", "Sales, inventory and accounts for mobile retailers. One clear place for the details that keep your store moving.")}</p>
            <div className="public-hero-actions">
              <Link href="/register" className="public-button">{text("ابدأ مجاناً", "Start free")}<Forward size={18} aria-hidden="true" /></Link>
              <button type="button" onClick={() => scrollToPublicSection("features")} className="public-button public-button-secondary">{text("تعرّف أكثر", "Explore Milon")}</button>
            </div>
            <p className="public-trial-note"><Check size={16} aria-hidden="true" />{text("3 أيام مجاناً (72 ساعة) · بدون بطاقة دفع", "3 days free (72 hours) · No payment card required")}</p>
          </div>
          <div>
            <div className="xm-bloom" dir="ltr">
              <RosetteArc />
              <img
                className="xm-lineup"
                src="/milon-brand/media/1cabb242643af4f1d7238b2d.webp"
                alt={text("تشكيلة أجهزة بألوان متعددة ضمن مخزون Milon", "A range of mobile devices managed in Milon inventory")}
                width={533}
                height={313}
                loading="eager"
                decoding="async"
              />
              <img
                className="xm-fold"
                src="/milon-brand/media/0eb970a16d6054da71008079.webp"
                alt={locale === "ckb"
                  ? "مۆبایلێکی قاتکراوەیی بە ڕەنگی سورێکی تۆخ و شاشەی کراوە"
                  : text("هاتف خمري قابل للطي بشاشة مفتوحة", "Burgundy foldable phone with its screen open")}
                width={711}
                height={615}
                loading="eager"
                fetchPriority="high"
                decoding="async"
              />
            </div>
            <div className="public-product-caption flex-wrap"><span className="min-w-0">{text("أجهزتك متنوّعة. إدارتها موحّدة.", "Different devices. One connected workflow.")}</span><bdi data-xm-brand="platform" dir="ltr" className="shrink-0">X-Milon</bdi></div>
          </div>
        </section>

        <div data-tour-host="" /></div></div>

        <section id="features" className="public-section" aria-labelledby="features-title">
          <div className="public-container">
            <div className="public-section-heading">
              <div><p className="public-eyebrow">{text("أدوات تعمل معاً", "Better together")}</p><h2 id="features-title" tabIndex={-1} className="public-section-title focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--milon-focus)]">{text("كل ما تحتاجه في مكان واحد", "Everything your store needs.")}</h2></div>
              <p className="public-section-description">{text("أدوات مصممة لمتاجر الموبايل، لتبقى حركة العمل واضحة من البداية إلى النهاية.", "Purpose-built tools for mobile retailers, keeping every step of the working day connected.")}</p>
            </div>
            <div className="public-features !grid-cols-1 min-[480px]:!grid-cols-2 lg:!grid-cols-4">
              {features.map(({ icon: Icon, title, description }) => <article key={title[1]} className="public-feature min-w-0"><Icon aria-hidden="true" /><h3>{text(title[0], title[1])}</h3><p className="!text-base">{text(description[0], description[1])}</p></article>)}
            </div>
          </div>
        </section>

        <section id="highlights" className="public-section" aria-labelledby="highlights-title">
          <div className="public-container public-explainer">
            <div className="public-explainer-image"><img src="/manus-storage/milon-erp-hero_58fce3cd.webp" width={1600} height={914} loading="lazy" decoding="async" alt={text("منظومة Milon لإدارة المبيعات والمخزون والصيانة والحسابات", "The connected Milon sales, inventory, repairs and accounts workspace")} /></div>
            <div>
              <p className="public-eyebrow">{text("لماذا Milon", "Why Milon")}</p>
              <h2 id="highlights-title" tabIndex={-1} className="public-section-title focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--milon-focus)]">{text("تفاصيل كثيرة.", "Many moving parts.")}<br />{text("طريقة عمل واحدة.", "One clear workflow.")}</h2>
              <div className="public-benefits">
                <div className="public-benefit"><Check size={18} aria-hidden="true" /><div className="min-w-0"><h3>{text("مصمم لطريقة عمل متجرك", "Built around your store")}</h3><p className="!text-base">{text("المبيعات والمخزون والصيانة والحسابات تعمل ضمن نظام مترابط، لا دفاتر متفرقة.", "Sales, stock, repairs and accounts belong to a connected system, not separate notebooks.")}</p></div></div>
                <div className="public-benefit"><Check size={18} aria-hidden="true" /><div className="min-w-0"><h3>{text("بيانات متجرك مستقلة", "Your store stays independent")}</h3><p className="!text-base">{text("حسابات للموظفين وصلاحيات تحدد ما يمكن لكل شخص عرضه وتنفيذه.", "Staff accounts and permissions define what each person can view and do.")}</p></div></div>
                <div className="public-benefit"><Check size={18} aria-hidden="true" /><div className="min-w-0"><h3>{text("وضوح من أول يوم", "Clarity from day one")}</h3><p className="!text-base">{text("واجهة بالعربية والكردية والإنجليزية بأدوات واضحة، تبدأ معها دون تعقيد في التسجيل.", "Clear Arabic, Kurdish and English public pages, with a straightforward start for your store.")}</p></div></div>
              </div>
            </div>
          </div>
        </section>

        <section id="trial" className="public-section" aria-labelledby="trial-title">
          <div className="public-container public-trial">
            <div className="min-w-0"><span className="public-eyebrow">{text("ابدأ دون انتظار موافقة", "Get started without waiting")}</span><h2 id="trial-title" tabIndex={-1} className="public-section-title focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--milon-focus)]">{text("أنشئ حسابك ومتجرك خلال دقائق", "Your next working day starts here.")}</h2><p>{text("3 خطوات قصيرة: معلوماتك، معلومات المتجر، ثم بيانات الدخول. جرّب Milon لمدة 3 أيام (72 ساعة)، بدون بطاقة دفع.", "Three simple steps: your details, your store and your sign-in information. Try Milon for 3 days (72 hours), without a payment card.")}</p></div>
            <div className="public-trial-action"><Link href="/register" className="public-button">{text("ابدأ إنشاء الحساب", "Create your account")}<Forward size={18} aria-hidden="true" /></Link><p>{text("لديك حساب؟", "Already have an account?")} <Link href="/login">{text("سجّل دخول", "Sign in")}</Link></p></div>
          </div>
        </section>
      </main>
      <PublicFooter />
    </PublicShell>
  );
}

export default function Landing() {
  return <PublicLocaleProvider><LandingContent /></PublicLocaleProvider>;
}
