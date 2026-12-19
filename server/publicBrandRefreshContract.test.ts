/* @vitest-environment jsdom */
import { containsCode } from "./fixtures/sourceSyntaxContains";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { Route } from "wouter";
import { describe, expect, it } from "vitest";
import { BRAND_LOGO_ABSOLUTE_URL, BRAND_LOGO_MASTER_URL, LEGACY_LOGO_KEYS } from "../shared/brand";
import Blog from "@/pages/Blog";
import { loadSorani } from "@/lib/sorani";
import { publicHarness } from "./fixtures/brand/publicHarness";

const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("public Milon brand refresh contract", () => {
  const ui = publicHarness("/blog");
  const landing = source("client/src/pages/Landing.tsx");
  const login = source("client/src/pages/Login.tsx");
  const about = source("client/src/pages/About.tsx");
  const indexHtml = source("client/index.html");
  const appLayout = source("client/src/components/AppLayout.tsx");
  const sessionLogout = source("client/src/hooks/useSessionLogout.ts");
  const blog = source("client/src/pages/Blog.tsx");
  const terms = source("client/src/pages/Terms.tsx");
  const privacy = source("client/src/pages/Privacy.tsx");
  const publicChrome = source("client/src/components/landing/PublicSiteChrome.tsx");
  const legalLayout = source("client/src/components/landing/LegalPageLayout.tsx");
  const publicSecondaryStyles = source("client/src/styles/public-secondary.css");
  const blogSeo = source("server/blogSeoData.ts");
  const counterStyles = source("client/src/styles/counter-system.css");
  const publicShell = source("client/src/components/public/PublicShell.tsx");
  const publicStyles = source("client/src/styles/public-unified.css");

  it("loads both approved bloom images eagerly, prioritizes only the fold, and reserves dimensions for the deferred workspace image", () => {
    expect(containsCode(landing, '<div className="xm-bloom" dir="ltr">')).toBe(true);
    const heroImages = (landing.match(/<img\b[\s\S]*?\/>/g) ?? []).filter(image => image.includes('/milon-brand/media/'));
    expect(heroImages).toHaveLength(2);
    const lineup = heroImages.find(image => image.includes('src="/milon-brand/media/1cabb242643af4f1d7238b2d.webp"')) ?? "";
    const fold = heroImages.find(image => image.includes('src="/milon-brand/media/0eb970a16d6054da71008079.webp"')) ?? "";
    expect(containsCode(lineup, 'width={533}')).toBe(true);
    expect(containsCode(lineup, 'height={313}')).toBe(true);
    expect(containsCode(fold, 'width={711}')).toBe(true);
    expect(containsCode(fold, 'height={615}')).toBe(true);
    for (const image of [lineup, fold]) {
      expect(containsCode(image, 'loading="eager"')).toBe(true);
      expect(containsCode(image, 'decoding="async"')).toBe(true);
      expect(image).not.toMatch(/\b(?:sizes|srcSet|srcset)\s*=/);
    }
    expect(containsCode(fold, 'fetchPriority="high"')).toBe(true);
    expect(lineup).not.toMatch(/\bfetchPriority\s*=\s*"high"/);
    expect(landing.match(/\bloading\s*=\s*"eager"/g)).toHaveLength(2);
    expect(landing.match(/\bfetchPriority\s*=\s*"high"/g)).toHaveLength(1);
    expect(landing).not.toContain('milon-hero-phone-colors_5ddcbe6e.webp');
    expect(containsCode(landing, '/manus-storage/milon-erp-hero_58fce3cd.webp'), '/manus-storage/milon-erp-hero_58fce3cd.webp').toBe(true);
    expect(containsCode(landing, 'width={1600}'), 'width={1600}').toBe(true);
    expect(containsCode(landing, 'height={914}'), 'height={914}').toBe(true);
    expect(containsCode(landing, 'loading="lazy"'), 'loading="lazy"').toBe(true);
  });

  it("keeps the opening focused on inventory diversity and uses the ERP image later to explain the connected workflow", () => {
    expect(containsCode(landing, 'className="public-container public-hero landing-hero"'), 'className="public-container public-hero landing-hero"').toBe(true);
    expect(containsCode(landing, 'أجهزتك متنوّعة. إدارتها موحّدة.'), 'أجهزتك متنوّعة. إدارتها موحّدة.').toBe(true);
    expect(containsCode(landing, 'id="highlights"'), 'id="highlights"').toBe(true);
    expect(containsCode(landing, 'منظومة Milon لإدارة المبيعات والمخزون والصيانة والحسابات'), 'منظومة Milon لإدارة المبيعات والمخزون والصيانة والحسابات').toBe(true);
    expect(landing).not.toContain('milon-hero-phones-duo_74f949a1.webp');
  });

  it("preserves login procedure, credential semantics, remember-me state, and role destinations", () => {
    expect(containsCode(login, "trpc.users.login.useMutation"), "trpc.users.login.useMutation").toBe(true);
    expect(containsCode(login, 'id="username"'), 'id="username"').toBe(true);
    expect(containsCode(login, 'autoComplete="username"'), 'autoComplete="username"').toBe(true);
    expect(containsCode(login, 'id="password"'), 'id="password"').toBe(true);
    expect(containsCode(login, 'autoComplete="current-password"'), 'autoComplete="current-password"').toBe(true);
    expect(containsCode(login, 'id="remember-me"'), 'id="remember-me"').toBe(true);
    expect(containsCode(login, 'setLocation("/super-admin")'), 'setLocation("/super-admin")').toBe(true);
    expect(containsCode(login, 'setLocation("/dashboard")'), 'setLocation("/dashboard")').toBe(true);
    expect(login).not.toContain('fetch("/api');
  });

  it("applies the shared public brand lockup, palette, accessibility, and responsive split layout to login", () => {
    expect(containsCode(login, 'from "@/components/public/PublicShell"'), 'from "@/components/public/PublicShell"').toBe(true);
    expect(containsCode(login, '<PublicShell page="login" className="milon-login">'), '<PublicShell page="login" className="milon-login">').toBe(true);
    expect(containsCode(login, '<PublicHeader mode="auth" />'), '<PublicHeader mode="auth" />').toBe(true);
    expect(publicShell.match(/<MilonBrand compact\s*\/>/g)).toHaveLength(2);
    expect(login).toContain("1cabb242643af4f1d7238b2d.webp");
    expect(login).toContain("0eb970a16d6054da71008079.webp");
    expect(login).toContain("تشكيلة أجهزة بألوان متعددة ضمن مخزون Milon");
    expect(login).toContain("هاتف خمري قابل للطي بشاشة مفتوحة");
    expect(login).toMatch(/width=\{533\}\s+height=\{313\}/);
    expect(login).toMatch(/width=\{711\}\s+height=\{615\}/);
    expect(login).toContain("<RosetteArc />");
    expect(landing).toContain("<RosetteArc />");
    const arc = source("client/src/components/public/RosetteArc.tsx");
    expect(arc).toContain("[Wrench, Package, BarChart3, CreditCard, Users]");
    expect(login).not.toContain("milon-erp-hero_58fce3cd.webp");
    expect(login).not.toContain("<CounterPanel");
    expect(login).not.toContain("<CounterToolbar");
    expect(login).not.toContain("<BrandLogo");
    expect(containsCode(login, "public-button login-submit"), "public-button login-submit").toBe(true);
    expect(containsCode(publicStyles, ".milon-public .login-main { flex: 1;"), ".milon-public .login-main { flex: 1;").toBe(true);
    expect(containsCode(publicStyles, "grid-template-columns: 1fr 1fr;"), "grid-template-columns: 1fr 1fr;").toBe(true);
    expect(containsCode(publicStyles, ".milon-public .login-illustration { display: none; }"), ".milon-public .login-illustration { display: none; }").toBe(true);
    expect(containsCode(login, "animate-login-shake"), "animate-login-shake").toBe(true);
    expect(login).not.toContain('from "framer-motion"');
    expect(containsCode(login, 'aria-label={showPassword ? text("إخفاء كلمة المرور", "Hide password") : text("إظهار كلمة المرور", "Show password")}'), 'aria-label={showPassword ? text("إخفاء كلمة المرور", "Hide password") : text("إظهار كلمة المرور", "Show password")}').toBe(true);
  });

  it("keeps About SEO and navigation while applying one responsive brand system across all sections", () => {
    expect(containsCode(about, "useAboutMeta();"), "useAboutMeta();").toBe(true);
    expect(containsCode(about, "useOrganizationSchema();"), "useOrganizationSchema();").toBe(true);
    expect(containsCode(about, '<PublicShell page="about" className="secondary-site">'), '<PublicShell page="about" className="secondary-site">').toBe(true);
    expect(containsCode(about, '<PublicHeader mode="secondary" activePath="/about" />'), '<PublicHeader mode="secondary" activePath="/about" />').toBe(true);
    expect(containsCode(about, "<PublicFooter />"), "<PublicFooter />").toBe(true);
    expect(containsCode(publicShell, 'href: "/blog"'), 'href: "/blog"').toBe(true);
    expect(containsCode(publicShell, 'href="/login"'), 'href="/login"').toBe(true);
    expect(containsCode(about, 'href="/register"'), 'href="/register"').toBe(true);
    expect(containsCode(about, "logo: BRAND_LOGO_ABSOLUTE_URL"), "logo: BRAND_LOGO_ABSOLUTE_URL").toBe(true);
    for (const legacyKey of LEGACY_LOGO_KEYS) expect(about).not.toContain(legacyKey);
  });

  it("uses the refreshed Hero and logo in public structured metadata", () => {
    expect(containsCode(indexHtml, "milon-erp-hero_58fce3cd.webp"), "milon-erp-hero_58fce3cd.webp").toBe(true);
    expect(containsCode(indexHtml, `"logo": "${BRAND_LOGO_ABSOLUTE_URL}"`), `"logo": "${BRAND_LOGO_ABSOLUTE_URL}"`).toBe(true);
    for (const legacyKey of LEGACY_LOGO_KEYS) expect(indexHtml).not.toContain(legacyKey);
  });

  it("exposes a visible double-submit-safe logout action in the shared store shell", () => {
    expect(containsCode(appLayout, "useSessionLogout"), "useSessionLogout").toBe(true);
    expect(containsCode(appLayout, "isLoggingOut"), "isLoggingOut").toBe(true);
    expect(containsCode(appLayout, "disabled={isLoggingOut}"), "disabled={isLoggingOut}").toBe(true);
    expect(containsCode(appLayout, "تسجيل الخروج من X-Milon"), "تسجيل الخروج من X-Milon").toBe(true);
    expect(containsCode(appLayout, 'data-logout-placement="bottom"'), 'data-logout-placement="bottom"').toBe(true);
    expect(containsCode(appLayout, 'className="counter-logout-button"'), 'className="counter-logout-button"').toBe(true);
    expect(containsCode(counterStyles, ".counter-logout-button:hover:not(:disabled)"), ".counter-logout-button:hover:not(:disabled)").toBe(true);
    expect(containsCode(counterStyles, "background: #b42c22"), "background: #b42c22").toBe(true);
    expect(containsCode(counterStyles, "padding-bottom: max(10px, env(safe-area-inset-bottom, 0px))"), "padding-bottom: max(10px, env(safe-area-inset-bottom, 0px))").toBe(true);
    expect(containsCode(appLayout, "print:hidden"), "print:hidden").toBe(true);
    expect(containsCode(appLayout, "void logout().catch(() => undefined)"), "void logout().catch(() => undefined)").toBe(true);
    expect(containsCode(sessionLogout, "trpc.users.logout.useMutation"), "trpc.users.logout.useMutation").toBe(true);
    expect(containsCode(sessionLogout, "await logoutMutation.mutateAsync()"), "await logoutMutation.mutateAsync()").toBe(true);
    expect(containsCode(sessionLogout, 'setLocation("/login")'), 'setLocation("/login")').toBe(true);
    expect(appLayout).not.toContain('fetch("/api');
  });

  it("keeps the approved image roles rather than competing hero cards", () => {
    expect(containsCode(landing, 'src="/milon-brand/media/1cabb242643af4f1d7238b2d.webp"')).toBe(true);
    expect(containsCode(landing, 'src="/milon-brand/media/0eb970a16d6054da71008079.webp"')).toBe(true);
    expect(containsCode(landing, "milon-erp-hero_58fce3cd.webp"), "milon-erp-hero_58fce3cd.webp").toBe(true);
    expect(containsCode(landing, 'width={533}'), 'width={533}').toBe(true);
    expect(containsCode(landing, 'height={313}'), 'height={313}').toBe(true);
    expect(containsCode(landing, 'width={711}'), 'width={711}').toBe(true);
    expect(containsCode(landing, 'height={615}'), 'height={615}').toBe(true);
    expect(containsCode(landing, 'width={1600}'), 'width={1600}').toBe(true);
    expect(containsCode(landing, 'height={914}'), 'height={914}').toBe(true);
    expect(containsCode(landing, '<div className="xm-bloom" dir="ltr">')).toBe(true);
    expect(containsCode(landing, 'className="public-explainer-image"'), 'className="public-explainer-image"').toBe(true);
    expect(landing).not.toContain("milon-hero-phones-duo_74f949a1.webp");
  });

  it("applies the shared brand chrome and palette to the blog listing and article surfaces", () => {
    expect(containsCode(blog, '<PublicShell page="blog" className="secondary-site">'), '<PublicShell page="blog" className="secondary-site">').toBe(true);
    expect(containsCode(blog, '<PublicShell page="blog-article" className="secondary-site">'), '<PublicShell page="blog-article" className="secondary-site">').toBe(true);
    expect(containsCode(blog, '<PublicHeader mode="secondary" activePath="/blog" />'), '<PublicHeader mode="secondary" activePath="/blog" />').toBe(true);
    expect(containsCode(blog, "<PublicFooter />"), "<PublicFooter />").toBe(true);
    // Dictionary base remains binary, but locale must expose Sorani as ckb;
    // English alone is LTR. Check all listing/article/missing-page roots.
    const roots = blog.match(/<main\b[\s\S]*?>/g) ?? [];
    expect(roots).toHaveLength(3);
    for (const main of roots) {
      expect(containsCode(main, 'dir={language === "en" ? "ltr" : "rtl"}')).toBe(true);
      expect(containsCode(main, 'lang={locale}')).toBe(true);
    }
    expect(blog).not.toContain("linear-gradient");
    expect(containsCode(blog, "useArticleMeta(selectedArticle)"), "useArticleMeta(selectedArticle)").toBe(true);
    expect(containsCode(blog, "useArticleStructuredData(selectedArticle)"), "useArticleStructuredData(selectedArticle)").toBe(true);
    expect(containsCode(blog, "/blog/${article.slug}"), "/blog/${article.slug}").toBe(true);
    expect(containsCode(blog, 'role="status"'), 'role="status"').toBe(true);
    expect(containsCode(blog, "لا توجد مقالات منشورة حالياً"), "لا توجد مقالات منشورة حالياً").toBe(true);
    expect(blog).not.toContain("#0f3d2c");
  });

  for (const path of ["/blog", "/blog/best-mobile-shop-management-software-iraq", "/blog/not-a-published-article"]) {
    it.each(["ar", "en", "ckb"] as const)(`${path} renders real shared chrome and locale %s while preserving editorial language`, async locale => {
      await loadSorani();
      localStorage.setItem("milon-public-language", locale);
      ui.route.navigate(path);
      await ui.render(createElement(Route, { path: "/blog/:slug?" }, createElement(Blog)));
      await ui.flush();
      const main = ui.container.querySelector("main[data-milon-page='Blog']")!;
      expect(main).not.toBeNull();
      expect(main.getAttribute("lang")).toBe(locale);
      expect(main.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
      expect(ui.container.querySelectorAll(".public-header")).toHaveLength(1);
      expect(ui.container.querySelectorAll(".public-footer")).toHaveLength(1);
      expect(ui.container.querySelector('.public-header a[aria-current="page"]')?.getAttribute("href")).toBe("/blog");
      expect(ui.container.querySelectorAll('.public-header [role="img"][aria-label="X-Milon"]')).toHaveLength(1);
      expect(ui.container.querySelector('.public-footer a[href="/privacy"]')).not.toBeNull();
      expect(ui.container.querySelector<HTMLSelectElement>(".public-header select")?.value).toBe(locale);
      if (path === "/blog") {
        const articles = main.querySelectorAll(".blog-card");
        expect(articles).toHaveLength(10);
        for (const article of articles) {
          const link = article.querySelector("a")!;
          expect(link.getAttribute("href")).toMatch(/^\/blog\/[a-z-]+$/);
          expect(article.querySelector("h2")?.getAttribute("lang")).toBe("ar");
          expect(article.querySelector("h2")?.getAttribute("dir")).toBe("rtl");
        }
      } else if (path.endsWith("not-a-published-article")) {
        expect(main.querySelector("#blog-missing-title")).not.toBeNull();
        expect(main.querySelector('a[href="/blog"]')).not.toBeNull();
        expect(main.querySelector(".blog-copy")).toBeNull();
      } else {
        const copy = main.querySelector(".blog-copy")!;
        expect(copy.getAttribute("lang")).toBe("ar");
        expect(copy.getAttribute("dir")).toBe("rtl");
        expect(copy.textContent).toContain("إدارة محل موبايلات في العراق تتطلب نظاماً متكاملاً");
        const data = JSON.parse(document.querySelector("#article-jsonld")!.textContent!);
        expect(data.inLanguage).toBe("ar");
        expect(data.publisher.logo.url).toBe(BRAND_LOGO_ABSOLUTE_URL);
      }
    });
  }

  it("uses the current Milon identity in server-rendered blog sharing metadata", () => {
    expect(containsCode(blogSeo, "milon-erp-hero_58fce3cd.webp"), "milon-erp-hero_58fce3cd.webp").toBe(true);
    expect(containsCode(blogSeo, "${baseUrl}${BRAND_LOGO_MASTER_URL}"), "${baseUrl}${BRAND_LOGO_MASTER_URL}").toBe(true);
    for (const legacyKey of LEGACY_LOGO_KEYS) expect(blogSeo).not.toContain(legacyKey);
  });

  it("keeps legal copy and routes inside one responsive branded legal layout", () => {
    expect(containsCode(terms, '<PublicShell page="terms" className="secondary-site">'), '<PublicShell page="terms" className="secondary-site">').toBe(true);
    expect(containsCode(privacy, '<PublicShell page="privacy" className="secondary-site milon-v8-page">'), '<PublicShell page="privacy" className="secondary-site milon-v8-page">').toBe(true);
    expect(containsCode(terms, '<PublicHeader mode="secondary" activePath="/terms" />'), '<PublicHeader mode="secondary" activePath="/terms" />').toBe(true);
    expect(containsCode(privacy, '<PublicHeader mode="secondary" activePath="/privacy" />'), '<PublicHeader mode="secondary" activePath="/privacy" />').toBe(true);
    expect(terms).not.toContain("300,000 دينار عراقي");
    expect(terms).not.toContain("يحق لنا تعديل أسعار الاشتراك");
    expect(containsCode(terms, "فترة تجريبية مجانية مدتها 3 أيام (72 ساعة)")).toBe(true);
    expect(containsCode(terms, "الاشتراك غير قابل للاسترداد بعد 14 يوماً من تاريخ الدفع")).toBe(true);
    expect(containsCode(terms, "بياناتك التجارية تبقى ملكاً لك بالكامل"), "بياناتك التجارية تبقى ملكاً لك بالكامل").toBe(true);
    expect(containsCode(privacy, "لا نبيع بياناتك أبداً"), "لا نبيع بياناتك أبداً").toBe(true);
    expect(containsCode(privacy, "Multi-tenant isolation"), "Multi-tenant isolation").toBe(true);
    expect(containsCode(legalLayout, 'aria-label={`محتويات ${title}`}'), 'aria-label={`محتويات ${title}`}').toBe(true);
    expect(containsCode(legalLayout, 'id={section.id}'), 'id={section.id}').toBe(true);
    expect(containsCode(legalLayout, 'dir="rtl" lang="ar"'), 'dir="rtl" lang="ar"').toBe(true);
    expect(containsCode(publicSecondaryStyles, "scroll-margin-top: 88px"), "scroll-margin-top: 88px").toBe(true);
    expect(containsCode(publicChrome, '<PublicHeader mode="secondary" activePath={activePath} />'), '<PublicHeader mode="secondary" activePath={activePath} />').toBe(true);
    expect(containsCode(publicChrome, "<PublicFooter />"), "<PublicFooter />").toBe(true);
    expect(containsCode(publicShell, 'href="/terms"'), 'href="/terms"').toBe(true);
    expect(containsCode(publicShell, 'href="/privacy"'), 'href="/privacy"').toBe(true);
    expect(publicShell.match(/<MilonBrand compact\s*\/>/g)).toHaveLength(2);
    expect(containsCode(terms, "<PublicFooter />"), "<PublicFooter />").toBe(true);
    expect(containsCode(privacy, "<PublicFooter />"), "<PublicFooter />").toBe(true);
  });
});
