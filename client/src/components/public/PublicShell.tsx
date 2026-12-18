import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { ArrowLeft, ArrowRight, Menu, X } from "lucide-react";
import { MilonBrand } from "@/components/branding/MilonBrand";
import { CounterPage } from "@/components/counter/CounterPage";
import { LanguageChoice } from "@/components/LanguageChoice";
import { usePublicLocale } from "./PublicLocale";
import { usePublicRouteFocus } from "./usePublicRouteFocus";
import "@/styles/public-unified.css";

export function PublicShell({ page, className = "", children }: { page: "landing" | "login" | "about" | "blog" | "blog-article" | "terms" | "privacy" | "register"; className?: string; children: ReactNode }) {
  const { locale, isRtl } = usePublicLocale();
  const shellRef = useRef<HTMLDivElement>(null);
  usePublicRouteFocus(shellRef, page);
  return <CounterPage page={page} className={`milon-public ${className}`}><div ref={shellRef} className="public-shell" dir={isRtl ? "rtl" : "ltr"} lang={locale}>{children}</div></CounterPage>;
}

export function scrollToPublicSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const headerHeight = document.querySelector(".public-header")?.getBoundingClientRect().height ?? 64;
  const reducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  (document.getElementById(`${id}-title`) ?? target).focus({ preventScroll: true });
  window.scrollTo({ top: Math.max(0, window.scrollY + target.getBoundingClientRect().top - headerHeight - 8), behavior: reducedMotion ? "auto" : "smooth" });
}

export function PublicHeader({ mode, activePath }: { mode: "marketing" | "auth" | "secondary"; activePath?: string }) {
  const { language, locale, setLanguage, text } = usePublicLocale();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const listener = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); menuRef.current?.focus(); }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [open]);
  const go = (id: string) => { setOpen(false); requestAnimationFrame(() => scrollToPublicSection(id)); };
  useEffect(() => {
    if (!open || typeof window.matchMedia !== "function") return;
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => {
      if (!desktop.matches) return;
      const focusedInMenu = document.getElementById("landing-mobile-menu")?.contains(document.activeElement);
      setOpen(false);
      if (focusedInMenu) document.querySelector<HTMLElement>(".public-header .public-brand")?.focus();
    };
    closeOnDesktop();
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [open]);
  const BackArrow = language === "ar" ? ArrowRight : ArrowLeft;
  const secondaryLinks = [
    { href: "/", label: text("الرئيسية", "Home") },
    { href: "/blog", label: text("المدونة", "Blog") },
    { href: "/about", label: text("من نحن", "About") },
  ];
  return (
    <header className="public-header landing-header" aria-label={text("ترويسة موقع X-Milon", "X-Milon site header")}>
      <div className="public-container public-header-row landing-header-row">
        <Link href="/" className="public-brand" data-xm-brand="platform" aria-label={text("X-Milon — العودة إلى الصفحة الرئيسية", "X-Milon — home")}><MilonBrand compact /></Link>
        {mode === "marketing" ? <nav className="public-desktop-nav" aria-label={text("التنقل الرئيسي", "Main navigation")}>
          <button type="button" onClick={() => go("features")}>{text("المميزات", "Features")}</button>
          <button type="button" onClick={() => go("highlights")}>{text("لماذا Milon", "Why Milon")}</button>
        </nav> : mode === "secondary" ? <nav className="public-desktop-nav" aria-label={text("التنقل العام", "Site navigation")}>{secondaryLinks.map(link => <Link key={link.href} href={link.href} aria-current={activePath === link.href ? "page" : undefined}>{link.label}</Link>)}</nav> : <span className="public-header-spacer" />}
        <div className="public-header-actions">
          <LanguageChoice locale={locale} onChange={setLanguage} className="public-language" label={text("لغة الموقع", "Site language")} compact />
          {mode === "auth" ? <Link href="/" className="public-back"><span>{text("العودة للموقع", "Back to home")}</span><BackArrow size={17} aria-hidden="true" /></Link> : <>
            <Link href="/login" className="public-button public-button-small public-header-login" aria-label={text("تسجيل الدخول", "Sign in")}>
              {mode === "marketing" && language === "ar" ? <><span className="public-signin-full">{text("تسجيل الدخول", "Sign in")}</span><span className="public-signin-short">{text("دخول", "Sign in")}</span></> : text("تسجيل الدخول", "Sign in")}
            </Link>
            <button ref={menuRef} type="button" className="public-menu-toggle" aria-label={open ? text("إغلاق القائمة", "Close menu") : text("فتح القائمة", "Open menu")} aria-expanded={open} aria-controls="landing-mobile-menu" onClick={() => setOpen(!open)}>{open ? <X size={21} /> : <Menu size={21} />}</button>
          </>}
        </div>
      </div>
      {mode !== "auth" && open ? <nav id="landing-mobile-menu" className="public-mobile-menu landing-mobile-menu" aria-label={text("القائمة الرئيسية", "Main menu")}>
        {mode === "marketing" ? <><button type="button" onClick={() => go("features")}>{text("المميزات", "Features")}</button><button type="button" onClick={() => go("highlights")}>{text("لماذا Milon", "Why Milon")}</button></> : secondaryLinks.map(link => <Link key={link.href} href={link.href} aria-current={activePath === link.href ? "page" : undefined} onClick={() => setOpen(false)}>{link.label}</Link>)}
        <Link href="/login" onClick={() => setOpen(false)}>{text("تسجيل الدخول", "Sign in")}</Link>
        <Link href="/register" className="public-button" onClick={() => setOpen(false)}>{text("جرّب مجاناً لمدة 3 أيام (72 ساعة)", "Try free for 3 days (72 hours)")}</Link>
      </nav> : null}
    </header>
  );
}

export function PublicFooter({ compact = false }: { compact?: boolean }) {
  const { text } = usePublicLocale();
  if (compact) return <footer className="public-auth-footer login-footer">© 2026 Milon ERP</footer>;
  return <footer className="public-footer">
    <div className="public-container public-footer-row">
      <div><MilonBrand compact /><p>{text("نظام إدارة متاجر الموبايل", "Store management for mobile retailers")}</p></div>
      <nav aria-label={text("روابط الموقع", "Site links")}>
        <Link href="/blog">{text("المدونة", "Blog")}</Link>
        <Link href="/terms">{text("الشروط", "Terms")}</Link>
        <Link href="/privacy">{text("الخصوصية", "Privacy")}</Link>
        <Link href="/about">{text("من نحن", "About")}</Link>
        <a href="https://wa.me/9647818853753" target="_blank" rel="noopener noreferrer">{text("تواصل معنا", "Contact us")}</a>
      </nav>
    </div>
    <p className="public-copyright">© 2026 Milon. {text("جميع الحقوق محفوظة.", "All rights reserved.")}</p>
  </footer>;
}
