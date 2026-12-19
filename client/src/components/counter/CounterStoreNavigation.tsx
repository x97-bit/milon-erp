import { Search, X } from "lucide-react";
import { normalizeAppSearch, suggestApps } from "@/lib/launcherDiscovery";
import type { ReactNode, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import type { NavItem } from "@/config/storeNavigation";
import { BrandLogo } from "@/components/branding/BrandLogo";
import { useTheme } from "@/contexts/ThemeContext";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { getMilonAppHue } from "@/lib/milonAppHues";
import { CounterIcon } from "./CounterIcon";
import { isPlainWorkspaceClick } from "@/lib/workspaceNavigation";
import { prefetchRoute } from "@/lib/lazyRoute";
import { useSearchPrediction } from "@/lib/workspacePrediction";
import styles from "./CounterStoreNavigation.module.css";

export function isCounterNavActive(location: string, href: string) {
  return location === href || location.startsWith(`${href}/`);
}

/** One vertical list, reused by desktop and the accessible phone drawer. */
export function CounterStoreNavigation({
  items,
  utilityItems = [],
  searchRef,
  location,
  onNavigate,
  onIntent,
  closeButton,
  footer,
  loading = false,
}: {
  items: NavItem[];
  utilityItems?: NavItem[];
  searchRef?: RefObject<HTMLInputElement | null>;
  location: string;
  onNavigate?: () => void;
  /** Decoration only; the original Wouter Link remains the sole route owner. */
  onIntent?: (href: string) => void;
  closeButton?: ReactNode;
  footer?: ReactNode;
  loading?: boolean;
}) {
  const { theme } = useTheme();
  const { locale, isRtl, text } = useWorkspaceLanguage();
  const navRef = useRef<HTMLElement>(null);
  const [hasMoreApps, setHasMoreApps] = useState(false);
  const [query,setQuery] = useState('');
  const searching = !!normalizeAppSearch(query);
  const matches = loading ? [] : searching ? suggestApps([...items,...utilityItems],query,items.length+utilityItems.length) : items;
  useSearchPrediction(searching && matches.length === 1 ? matches[0].href : undefined);
  const drawerLinks = () => [...(navRef.current?.querySelectorAll<HTMLAnchorElement>('a.counter-nav-item') || [])];
  const clearQuery = () => {setQuery('');searchRef?.current?.focus();};
  useEffect(()=>{ if (navRef.current) navRef.current.scrollTop = 0; },[query]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => setHasMoreApps(nav.scrollHeight - nav.clientHeight - nav.scrollTop > 2);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(nav);
    for (const child of nav.children) observer?.observe(child);
    nav.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure, { passive: true });
    measure();
    return () => {
      observer?.disconnect();
      nav.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [items, loading, locale, query]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const nav = navRef.current;
      const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!nav || !current) return;
      const currentRect = current.getBoundingClientRect();
      const navRect = nav.getBoundingClientRect();
      if (currentRect.top < navRect.top + 8) nav.scrollTop -= navRect.top + 8 - currentRect.top;
      else if (currentRect.bottom > navRect.bottom - 8) nav.scrollTop += currentRect.bottom - navRect.bottom + 8;
    });
    return () => cancelAnimationFrame(frame);
  }, [location, items, locale]);

  return (
    <div className={styles.frame}>
      <div className="counter-sidebar-brand">
        <Link href="/dashboard" data-xm-brand="platform" onClick={event => { if (isPlainWorkspaceClick(event)) onNavigate?.(); }} aria-label={text("X-Milon — الرئيسية", "X-Milon — home")} className="counter-brand-link">
          <BrandLogo variant="full" tone={theme === "dark" ? "dark" : "light"} alt="X-Milon" className="counter-sidebar-logo" />
        </Link>
        {closeButton}
      </div>
      {searchRef && <div className="studio-drawer-search" role="search">
        <Search size={18} aria-hidden="true"/>
        <input type="search" autoComplete="off" ref={searchRef} value={query} aria-label={text('بحث في التطبيقات','Search apps')} placeholder={text('ابحث عن تطبيق...','Search applications...')} onChange={event=>setQuery(event.target.value)}
          onKeyDown={event=>{
            if(event.nativeEvent.isComposing || event.keyCode===229 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
            if(event.key==='ArrowDown' || event.key==='ArrowUp') {
              event.preventDefault(); const links=drawerLinks();links[event.key==='ArrowDown'?0:links.length-1]?.focus();
            } else if(event.key==='Enter' && searching && matches.length===1 && !event.repeat) {
              event.preventDefault();drawerLinks()[0]?.click();
            }
          }}/>
        {query ? <button type="button" onClick={clearQuery} aria-label={text('مسح البحث','Clear search')}><X size={17} aria-hidden="true"/></button> : <kbd dir="ltr">Ctrl K</kbd>}
      </div>}
      <div className={styles.destinations}>
      <nav ref={navRef} onKeyDown={event=>{
        if(!searchRef || !['ArrowUp','ArrowDown'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const links=drawerLinks();const i=links.indexOf(event.target as HTMLAnchorElement);
        if(i<0) return;
        event.preventDefault();(links[i+(event.key==='ArrowDown'?1:-1)] ?? searchRef.current)?.focus();
      }} className={`counter-sidebar-nav ${styles.apps}`} lang={locale} aria-label={text("أقسام المتجر", "Store sections")}>
        {loading ? <p className="counter-nav-loading" role="status">{text("جاري التحقق من الصلاحيات…", "Checking permissions…")}</p> : null}
        {searching && !loading && <div role="status" className="studio-result-count">{matches.length ? `${text('نتائج البحث','Search results')} · ${matches.length}` : text('لا توجد تطبيقات مطابقة','No matching applications')}</div>}
        {matches.map((item) => {
          const Icon = item.icon;
          const active = isCounterNavActive(location, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onPointerEnter={event => { if (event.pointerType !== "touch") prefetchRoute(item.href); }}
              onFocus={() => prefetchRoute(item.href)}
              onTouchStart={() => prefetchRoute(item.href)}
              onClick={event => {
                if (!isPlainWorkspaceClick(event)) return;
                onNavigate?.();
                onIntent?.(item.href);
              }}
              aria-current={active ? "page" : undefined}
              className={`counter-nav-item${active ? " is-active" : ""}`}
            >
              <span className="counter-nav-icon-frame" style={{ color: getMilonAppHue(item.href) }} aria-hidden="true"><CounterIcon icon={Icon} kind="navigation" className="counter-nav-icon" /></span>
              <span className="counter-nav-label">
                <span>{text(item.label, item.labelEn || item.label)}</span>
                {item.labelEn ? <span className="counter-nav-english" lang={isRtl ? "en" : "ar"} dir={isRtl ? "ltr" : "rtl"}>{isRtl ? item.labelEn : item.label}</span> : null}
              </span>
            </Link>
          );
        })}
      </nav>
      <p className={styles.hint} data-more={hasMoreApps} aria-hidden="true">{text("مرّر لعرض المزيد من التطبيقات", "Scroll for more apps")}</p>
      </div>
      <div className={styles.account}>
      {!loading && !searching && utilityItems.length > 0 ? <nav className={`counter-sidebar-nav ${styles.utilities}`} lang={locale} aria-label={text("الحساب وأدوات المتجر", "Account and store tools")}>
        {utilityItems.map(item => <Link key={item.href} href={item.href} className="counter-nav-item"
          aria-current={isCounterNavActive(location, item.href) ? "page" : undefined}
          onClick={event => { if (!isPlainWorkspaceClick(event)) return; onNavigate?.(); onIntent?.(item.href); }}>
          <span className="counter-nav-icon-frame" aria-hidden="true"><CounterIcon icon={item.icon} kind="navigation" className="counter-nav-icon" /></span>
          <span className="counter-nav-label">{text(item.label, item.labelEn || item.label)}</span>
        </Link>)}
      </nav> : null}
      {footer ? <div className="counter-sidebar-footer">{footer}</div> : null}
      </div>
    </div>
  );
}
