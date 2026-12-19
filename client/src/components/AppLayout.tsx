/* Pearl Precision: new visual frame, existing permission and business contracts. */
import { Spinner } from "@/components/ui/spinner";
import "@/styles/workspace.css";
import "@/styles/workspace-palette.css";
import "@/styles/counter-system.css";
import "@/styles/pearl-system.css";
import "@/styles/dark-contrast.css";
import "@/styles/workspace-navigation.css";
import "@/styles/workspace-launcher-header.css";
import "@/styles/torino-navigation.css";
import "@/styles/pure-rail.css";
import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { WorkspaceBackMotion, useBackMotionController } from "@/contexts/WorkspaceBackMotion";
import { LauncherEntryIntent, type WorkspaceMotionIntent } from "@/contexts/LauncherEntryIntent";
import { Link, useLocation } from "wouter";
import { House, LogOut, Moon, Sun, X } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { DirectionProvider } from "@radix-ui/react-direction";
import { allNavItems } from "@/config/storeNavigation";
import { prefetchRoute, prefetchRoutesWhenIdle } from "@/lib/lazyRoute";
import { predictWorkspaceTabs } from "@/lib/workspacePrediction";
import { usePermissions } from "@/hooks/usePermissions";
import { useSessionLogout } from "@/hooks/useSessionLogout";
import { WorkspaceLocaleProvider, useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { LanguageChoice } from "@/components/LanguageChoice";
import { useTheme } from "@/contexts/ThemeContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CounterStoreNavigation } from "@/components/counter/CounterStoreNavigation";
import { WorkspaceShortcuts } from "@/components/WorkspaceShortcuts";
import { BrandLogo } from "@/components/branding/BrandLogo";
import { pearlNavigationGroups } from "@/lib/pearlNavigation";
import { PageReturnButton, PageReturnContext } from "@/contexts/WorkspacePageReturn";

import { trackWorkspaceHistory, useWorkspaceHref, workspaceHref } from "@/lib/workspaceHistory";
import { confirmWorkspaceLeave, approveNextWorkspacePop } from "@/lib/navigationLeaveGuard";
import { WorkspacePins } from "./WorkspacePins";
import { isPlainWorkspaceClick, launcherShortcutAllowed } from "@/lib/workspaceNavigation";
import { WorkspaceLauncherState, emptyLauncherSnapshot } from "@/contexts/WorkspaceLauncherState";
import { workspaceUtilityItems } from "@/config/storeNavigation";
import styles from "./AppLayout.module.css";

const NotificationBell = lazy(() => import("./NotificationBell").then(module => ({ default: module.NotificationBell })));
interface AppLayoutProps { children: React.ReactNode; }
export const WORKSPACE_BODY_CLASS = "milon-workspace-active";
export const WORKSPACE_SCALE_CLASS = "milon-workspace-scale";
export const COUNTER_BODY_CLASS = "milon-counter-active";

function LogoutFooter({ isLoggingOut, onLogout }: { isLoggingOut: boolean; onLogout: () => void; }) {
  const { text } = useWorkspaceLanguage();
  return <footer className="counter-logout-footer print:hidden" data-logout-placement="bottom">
    <button type="button" onClick={onLogout} disabled={isLoggingOut} className="counter-logout-button"
      aria-label={isLoggingOut ? text("جاري تسجيل الخروج", "Signing out") : text("تسجيل الخروج من X-Milon", "Sign out of X-Milon")}>
      {isLoggingOut ? <Spinner className="h-5 w-5" aria-hidden="true" /> : <LogOut className="h-5 w-5" aria-hidden="true" />}
      <span>{isLoggingOut ? text("جاري الخروج", "Signing out") : text("تسجيل الخروج", "Sign out")}</span>
    </button>
  </footer>;
}

function WorkspaceFrame({ children }: AppLayoutProps) {
  const [location, setLocation] = useLocation();
  const currentHref = useWorkspaceHref();
  const historyRef = useRef<ReturnType<typeof trackWorkspaceHistory> | null>(null);
  const launcherState = useRef(emptyLauncherSnapshot());
  const { logout, isPending: isLoggingOut } = useSessionLogout();
  const { canView, isAdmin, isLoading: permissionsLoading, isError: permissionError } = usePermissions();
  const { locale, isRtl, setLanguage, text } = useWorkspaceLanguage();
  const { theme, setTheme } = useTheme();
  const isLauncher = location === "/dashboard";
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerSearch = useRef<HTMLInputElement>(null);
  const openedByKeys = useRef(false);
  const menuOpeningHref = useRef(currentHref);
  const menuDestination = useRef<string | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const launcherDestinationRef = useRef<WorkspaceMotionIntent | null>(null);
  const backMotion = useBackMotionController(contentRef, location, launcherDestinationRef);
  const [showDeferredChrome, setShowDeferredChrome] = useState(false);
  const navigationItems = useMemo(() => permissionsLoading ? [] : allNavItems
    .filter(item => (!item.adminOnly || isAdmin) && (!item.employeeOnly || !isAdmin) && (!item.permission || canView(item.permission)))
    .sort((first, second) => Number(second.href === "/new-sale") - Number(first.href === "/new-sale")), [canView, isAdmin, permissionsLoading]);
  const utilityItems = useMemo(() => permissionsLoading ? [] : workspaceUtilityItems.filter(item => !item.adminOnly || isAdmin), [permissionsLoading, isAdmin]);
  const currentSection = navigationItems.filter(item => item.href !== "/dashboard" && (location === item.href || location.startsWith(`${item.href}/`)))
    .sort((first, second) => second.href.length - first.href.length)[0];
  const groups = useMemo(() => pearlNavigationGroups(navigationItems), [navigationItems]);
  // The full-screen cashier owns its own exit and unsaved-cart confirmation. Do not put an alternate link above or behind it.
  const showPageReturn = !isLauncher && location !== "/new-sale";
  const shortcuts = <WorkspaceShortcuts groups={groups} current={currentSection?.href ?? location}
    onIntent={href => {launcherDestinationRef.current = href !== location && backMotion.preference.current ? {href, direction: "enter", at: performance.now()} : null;}} />;
  // All workspace routes inherit the user's saved ThemeProvider preference.
  // Navigation and unmounting must never override the selected light/dark mode.
  useEffect(() => {
    document.body.classList.add("milon-pearl-active");
    document.documentElement.classList.add("milon-pearl-scale");
    return () => {
      document.body.classList.remove("milon-pearl-active");
      document.documentElement.classList.remove("milon-pearl-scale");
    };
  }, []);
  useEffect(() => {
    if (isLauncher) return;
    document.body.classList.add(WORKSPACE_BODY_CLASS);
    document.documentElement.classList.add(WORKSPACE_SCALE_CLASS);
    return () => {
      document.body.classList.remove(WORKSPACE_BODY_CLASS);
      document.documentElement.classList.remove(WORKSPACE_SCALE_CLASS);
    };
  }, [isLauncher]);
  useEffect(() => { setMenuOpen(false); }, [currentHref]);
  useEffect(() => {
    if (!showPageReturn || menuOpen || permissionsLoading) return;
    const handleKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.code !== 'KeyK' || !launcherShortcutAllowed(event,null)) return;
      if (document.activeElement?.shadowRoot?.querySelector('dialog[open]')) return;
      event.preventDefault();
      openedByKeys.current = true;
      menuOpeningHref.current = currentHref;
      menuDestination.current = null;
      setMenuOpen(true);
    };
    window.addEventListener('keydown',handleKey);
    return () => window.removeEventListener('keydown',handleKey);
  }, [currentHref,showPageReturn,menuOpen,permissionsLoading]);
  useLayoutEffect(() => {
    const tracker = trackWorkspaceHistory();
    historyRef.current = tracker;
    return () => { tracker.dispose(); historyRef.current = null; };
  }, []);
  useEffect(() => {
    const idleWindow = window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void; };
    const usesIdleCallback = typeof idleWindow.requestIdleCallback === "function";
    const id = usesIdleCallback ? idleWindow.requestIdleCallback!(() => setShowDeferredChrome(true), { timeout: 1_200 }) : window.setTimeout(() => setShowDeferredChrome(true), 500);
    return () => {
      if (usesIdleCallback && idleWindow.cancelIdleCallback) idleWindow.cancelIdleCallback(id); else window.clearTimeout(id);
    };
  }, []);
  const allowedKey = permissionError || isLoggingOut ? "" : navigationItems.map(item => item.href).join("|");
  const previousTab = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!showDeferredChrome || !allowedKey) return;
    const warmRoutesKey = predictWorkspaceTabs(location, allowedKey.split("|"), previousTab.current).join("|");
    previousTab.current = location;
    if (!warmRoutesKey) return;
    return prefetchRoutesWhenIdle(warmRoutesKey.split("|"));
  }, [location, showDeferredChrome, allowedKey]);
  const handleLogout = () => { if (isLoggingOut) return; void logout().catch(() => undefined); };
  const handleBack = () => {
    // A stale retained DOM reference must not bypass the full-screen till's exit.
    if (!showPageReturn) return;
    const previous = historyRef.current?.previousHref() ?? null;
    const destination = previous ?? "/dashboard";
    // Native anchors use the parent's document capture. This button is a
    // programmatic exit, so check once before touching native history.
    backMotion.leave(() => {
      if (!confirmWorkspaceLeave(workspaceHref(), destination)) return;
      if (previous) { approveNextWorkspacePop(workspaceHref(), destination); window.history.back(); }
      else setLocation(destination, { replace: true });
    }, destination);
  };
  const navigationProps = { items: navigationItems, utilityItems, location, loading: permissionsLoading, footer: <LogoutFooter isLoggingOut={isLoggingOut} onLogout={handleLogout} /> };
  // The same semantic controls serve both shells. Only the launcher's grouping
  // follows locale direction; operational pages retain their original LTR row.
  const headerBell = <div className="counter-notification-button" dir={isRtl ? "rtl" : "ltr"}>{showDeferredChrome ? <Suspense fallback={<div className="h-11 w-11" aria-hidden="true" />}><NotificationBell position="header" /></Suspense> : <div className="h-11 w-11" aria-hidden="true" />}</div>;
  const headerBrand = <Link href="/dashboard" onClick={event => {
    // Same exact document only; leave new tabs and query/hash resets to the real link.
    if (isPlainWorkspaceClick(event) && isLauncher && !window.location.search && !window.location.hash) event.preventDefault();
  }} data-xm-brand="platform" aria-label={text("X-Milon — مساحة العمل", "X-Milon — workspace")} className="pearl-brand pure-header-brand" dir="ltr"><BrandLogo variant="full" tone="dark" alt="" width={104} height={28} /></Link>;
  const headerApps = (
    <div className="xm-app-switcher">
      {location !== "/new-sale" && (
        <Link
          href="/dashboard"
          className="xm-home-link"
          aria-label={text("الرئيسية", "Home")}
          title={text("الرئيسية", "Home")}
          aria-current={isLauncher ? "page" : undefined}
          onPointerEnter={event => { if (event.pointerType !== "touch") prefetchRoute("/dashboard"); }}
          onFocus={() => prefetchRoute("/dashboard")}
          onTouchStart={() => prefetchRoute("/dashboard")}
          onClick={event => {
            // Native anchor capture owns draft protection; don't push a duplicate home entry.
            if (isPlainWorkspaceClick(event) && isLauncher && !window.location.search && !window.location.hash) event.preventDefault();
          }}
        >
          <House size={19} strokeWidth={1.8} aria-hidden="true" />
        </Link>
      )}
      <button
        ref={menuTriggerRef}
        type="button"
        aria-keyshortcuts={showPageReturn ? "Control+k Meta+k" : undefined}
        onClick={() => { openedByKeys.current = false; menuOpeningHref.current = currentHref; menuDestination.current = null; setMenuOpen(true); }}
        aria-label={text("فتح كل التطبيقات", "Open all apps")}
        title={text("كل التطبيقات", "All apps") + (showPageReturn ? " · Ctrl K" : "")}
        aria-controls="counter-store-nav-dialog"
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        className="pearl-apps-trigger xm-all-apps"
        dir={isRtl ? "rtl" : "ltr"}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
          {[3, 9, 15].map(y => [3, 9, 15].map(x => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.65" />))}
        </svg>
        <span className="sr-only">{text("كل التطبيقات", "All apps")}</span>
      </button>
    </div>
  );
  const headerLocale = <LanguageChoice locale={locale} onChange={setLanguage} className="pearl-locale-trigger" label={text("لغة مساحة العمل", "Workspace language")} />;

  return <DirectionProvider dir={isRtl ? "rtl" : "ltr"}><TooltipProvider>
    <WorkspacePins items={navigationItems}><div className={`counter-system counter-shell pearl-scope pure-store-shell ${isLauncher ? "launcher-shell" : "store-workspace"}`} data-pure-pos={location === "/new-sale"} data-milon-page="SharedSystem" data-xm-dock-present="false" dir={isRtl ? "rtl" : "ltr"} lang={locale}>
      <a className="pearl-skip-link" href="#milon-workspace-content">{text("تجاوز التنقل إلى مساحة العمل", "Skip to workspace")}</a>
      <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="counter-drawer-overlay pearl-apps-overlay" />
          <DialogPrimitive.Content id="counter-store-nav-dialog" dir={isRtl ? "rtl" : "ltr"} lang={locale} className={`counter-store-drawer pearl-apps-drawer ${styles.appsDrawer}`} onOpenAutoFocus={event => {
            if (drawerSearch.current && (openedByKeys.current || (!navigator.maxTouchPoints || window.matchMedia?.('(pointer:fine)')?.matches))) {
              event.preventDefault(); drawerSearch.current.focus({preventScroll:true});
            }
          }} onCloseAutoFocus={event => {
            event.preventDefault();
            if (workspaceHref() === menuOpeningHref.current && (!menuDestination.current || menuDestination.current === workspaceHref())) menuTriggerRef.current?.focus({ preventScroll: true });
            else if (document.activeElement === document.body) contentRef.current?.focus({ preventScroll: true });
          }}>
            <DialogPrimitive.Title className="sr-only">{text("تطبيقات المتجر", "Store apps")}</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">{text("وجهات العمل المتاحة حسب صلاحيات حسابك", "Work destinations available within your account permissions")}</DialogPrimitive.Description>
            <CounterStoreNavigation searchRef={drawerSearch} {...navigationProps} onNavigate={() => setMenuOpen(false)} onIntent={href => {
              // Accepted link intent only: closing the drawer and Wouter own the action.
              // No history inference, delayed navigation, or global click interception.
              menuDestination.current = href;
              launcherDestinationRef.current = href !== location && backMotion.preference.current
                ? { href, direction: "enter", at: performance.now() } : null;
            }} closeButton={
              <DialogPrimitive.Close className="counter-icon-button" aria-label={text("إغلاق قائمة المتجر", "Close store apps")}><X className="h-5 w-5" aria-hidden="true" /></DialogPrimitive.Close>
            } />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      <div className="counter-workspace-column">
        <header inert={location === "/new-sale"} className="pearl-topbar pure-topbar print:hidden">
          <div className="pearl-topbar-row pure-topbar-row" dir={isRtl ? "rtl" : "ltr"}>
            {showPageReturn && <PageReturnContext.Provider value={handleBack}><PageReturnButton /></PageReturnContext.Provider>}
            {headerBrand}{headerApps}
            {location !== "/new-sale" && shortcuts}
            <div className="pure-topbar-utilities">
              {headerLocale}<button type="button" className="pure-theme-toggle launcher-theme-toggle" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-pressed={theme === "dark"} aria-label={theme === "dark" ? text("تفعيل الوضع النهاري", "Enable light mode") : text("تفعيل الوضع الليلي", "Enable dark mode")}>
                {theme === "dark" ? <Sun size={19} aria-hidden="true" /> : <Moon size={19} aria-hidden="true" />}
              </button>{headerBell}
            </div>
          </div>
        </header>
        <main ref={contentRef} id="milon-workspace-content" tabIndex={-1} className={`counter-workspace-main ${styles.workspaceMain}${isLauncher ? " counter-launcher-main" : ""}`}>
          <WorkspaceLauncherState.Provider value={launcherState}><WorkspaceBackMotion.Provider value={backMotion}><LauncherEntryIntent.Provider value={launcherDestinationRef}>{children}</LauncherEntryIntent.Provider></WorkspaceBackMotion.Provider></WorkspaceLauncherState.Provider>
        </main>
      </div>
    </div></WorkspacePins>
  </TooltipProvider></DirectionProvider>;
}

export function AppLayout({ children }: AppLayoutProps) {
  return <WorkspaceLocaleProvider><WorkspaceFrame>{children}</WorkspaceFrame></WorkspaceLocaleProvider>;
}
