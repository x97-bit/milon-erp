import { BRAND_LOGO_DARK_URL } from "@shared/brand";
import { useDisplayCopy } from "@/lib/displayCopy";
/*
 * Production brand shell. SuperAdminRoute remains the sole admin identity boundary;
 * PlatformAccess remains an independent, self-verifying destination. This layout
 * neither interprets names/roles nor requests delegation or disabled feature data.
 */
import "@/styles/workspace.css";
import "@/styles/counter-system.css";
import "@/styles/dark-contrast.css";
import "@/styles/super-admin-b3.css";
import "@/styles/admin-brand-shell.css";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Link, useLocation, useSearch } from "wouter";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { DirectionProvider } from "@radix-ui/react-direction";
import {
  Shield,
  LogOut,
  Sun,
  Moon,
  ArrowLeft,
  ArrowRight,
  Menu,
  X,
  Bell,
} from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { trpc } from "@/lib/trpc";
import { sessionChangeStamp } from "@/lib/sessionEvents";
import { useSessionLogout } from "@/hooks/useSessionLogout";
import { approveNextWorkspacePop } from "@/lib/navigationLeaveGuard";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LanguageChoice } from "@/components/LanguageChoice";
import {
  WorkspaceLocaleProvider,
  useWorkspaceLanguage,
} from "@/contexts/WorkspaceLocale";
import { DecisionFirstContent } from "@/components/super-admin/b3/DecisionFirstContent";
import {
  adminNavigationGroups,
  confirmedRead,
} from "@/components/super-admin/b3/decisionModel";
import { adminNavItems } from "./super-admin/b3/adminNavCatalog";
export { adminNavItems } from "./super-admin/b3/adminNavCatalog";

/** Preserve workspace and portalled operational-control sizing, not store identity. */
export const ADMIN_SCALE_CLASS = "milon-workspace-scale";
export const ADMIN_SIZING_CLASS = "milon-admin-sizing";

export function isAdminNavActive(location: string, href: string) {
  const pathname = location.split(/[?#]/, 1)[0];
  if (href === "/super-admin")
    return pathname === "/super-admin" || pathname === "/super-admin/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

const HOME = "/super-admin";
const HISTORY_KEY = "xmAdminShell";
const MAX_VISITS = 64;
const tabs = [
  { href: HOME, ar: "اليوم", en: "Today", key: "today" },
  { href: `${HOME}#admin-apps`, ar: "التطبيقات", en: "Apps", key: "apps" },
  {
    href: `${HOME}#admin-metrics`,
    ar: "المؤشرات",
    en: "Metrics",
    key: "metrics",
  },
] as const;

type AdminVisit = {
  id: string;
  href: string;
  top: number;
  left: number;
  opener: string | null;
};
type NavigationMode = "initial" | "push" | "replace" | "pop";
type AdminTrail = {
  stamp: string;
  token: string;
  visits: AdminVisit[];
  index: number;
  mode: NavigationMode;
  poppedFrom: string | null;
};
// Only a finite, in-memory navigation trail. It survives the verified boundary's
// route remounts, but not reloads or session changes. It is never identity proof.
let trail: AdminTrail | undefined;
let writingMarker = false;
let visitSerial = 0;

function historyScope() {
  // The boundary refreshes this hint only AFTER server verification. It merely
  // discards another actor's navigation; it never permits queries or access.
  let actor = "";
  try {
    actor = window.sessionStorage.getItem("authOpenId") || "";
  } catch {
    /* Optional hint. */
  }
  return `${sessionChangeStamp()}|${actor}`;
}

function currentHref() {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function safeAdminHref(href: string): string | null {
  try {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin || url.username || url.password)
      return null;
    if (
      !adminNavItems.some(
        (item) =>
          item.path !== "/platform-access" &&
          isAdminNavActive(url.pathname, item.path),
      )
    )
      return null;
    // The home matcher is exact; allow only known operational route prefixes.
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

function markerId() {
  const marker = window.history.state?.[HISTORY_KEY];
  return trail && marker?.token === trail.token
    ? (marker.id as string)
    : undefined;
}

function markVisit(visit: AdminVisit) {
  if (!trail) return;
  writingMarker = true;
  try {
    const state = window.history.state;
    window.history.replaceState(
      {
        ...(state && typeof state === "object" ? state : {}),
        [HISTORY_KEY]: { token: trail.token, id: visit.id },
      },
      "",
      visit.href,
    );
  } catch {
    /* With unavailable History state, Back uses an explicit safe href. */
  } finally {
    writingMarker = false;
  }
}

function newVisit(href: string): AdminVisit {
  return { id: `visit-${++visitSerial}`, href, top: 0, left: 0, opener: null };
}

function initializeTrail() {
  const href = safeAdminHref(currentHref());
  if (!href) {
    trail = undefined;
    return;
  }
  const stamp = historyScope();
  const id = markerId();
  const index =
    trail?.stamp === stamp
      ? trail.visits.findIndex(
          (visit) => visit.id === id && visit.href === href,
        )
      : -1;
  if (trail && index >= 0) {
    // Wouter can unmount the verified shell during its native popstate listener,
    // before our listener runs. An exact owned marker at another index is a pop.
    if (index !== trail.index) {
      trail.poppedFrom = trail.visits[trail.index].href;
      trail.mode = "pop";
    }
    trail.index = index;
    return;
  }
  const visit = newVisit(href);
  trail = {
    stamp,
    token: `${Date.now()}-${++visitSerial}`,
    visits: [visit],
    index: 0,
    mode: "initial",
    poppedFrom: null,
  };
  markVisit(visit);
}

function rememberPosition(scroller: HTMLElement | null, opener?: string) {
  const visit = trail?.visits[trail.index];
  if (!visit || trail?.stamp !== historyScope()) return;
  if (scroller) {
    visit.top = scroller.scrollTop;
    visit.left = scroller.scrollLeft;
  }
  if (opener) visit.opener = opener;
}

function trackNavigation(
  kind: "pushState" | "replaceState" | "popstate" | "hashchange",
  scroller: HTMLElement | null,
) {
  if (writingMarker) return;
  const href = safeAdminHref(currentHref());
  if (!href) {
    trail = undefined;
    return;
  }
  if (!trail || trail.stamp !== historyScope()) {
    initializeTrail();
    return;
  }
  const current = trail.visits[trail.index];
  if (kind === "popstate") {
    const id = markerId();
    const index = trail.visits.findIndex(
      (visit) => visit.id === id && visit.href === href,
    );
    if (index < 0) {
      trail = undefined;
      initializeTrail();
      return;
    }
    rememberPosition(scroller);
    if (index !== trail.index) trail.poppedFrom = current.href;
    trail.index = index;
    trail.mode = "pop";
    return;
  }
  if (kind === "replaceState") {
    current.href = href; // URL-backed filters belong to this same history entry.
    trail.mode = "replace";
    trail.poppedFrom = null;
    markVisit(current);
    return;
  }
  if (kind === "hashchange" && current.href === href) return; // popstate already handled it.
  if (current.href === href) return; // A repeated tab must not add a duplicate visit.
  rememberPosition(scroller);
  trail.visits.splice(trail.index + 1);
  const visit = newVisit(href);
  trail.visits.push(visit);
  trail.index += 1;
  if (trail.visits.length > MAX_VISITS) {
    trail.visits.shift();
    trail.index -= 1;
  }
  trail.mode = "push";
  trail.poppedFrom = null;
  markVisit(visit);
}

function priorAdminHref() {
  if (!trail || trail.stamp !== historyScope() || trail.index < 1) return HOME;
  return safeAdminHref(trail.visits[trail.index - 1].href) || HOME;
}

function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return (
    event.button === 0 &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function scrollAdmin(scroller: HTMLElement, options: ScrollToOptions) {
  if (typeof scroller.scrollTo === "function") {
    scroller.scrollTo(options);
  } else {
    scroller.scrollTop = options.top ?? scroller.scrollTop;
    scroller.scrollLeft = options.left ?? scroller.scrollLeft;
  }
}

function SuperAdminFrame({ children }: { children: ReactNode }) {
  const uiCopy = useDisplayCopy();
  const { language, locale, isRtl, setLanguage, text } = useWorkspaceLanguage();
  const [location, navigate] = useLocation();
  const search = useSearch();
  const { logout, isPending: isLoggingOut } = useSessionLogout();
  const { theme, toggleTheme } = useTheme();
  const [utilitiesOpen, setUtilitiesOpen] = useState(false);
  const [compactUtilities, setCompactUtilities] = useState(
    () => window.matchMedia?.("(max-width: 900px)").matches ?? false,
  );
  const [urlRevision, setUrlRevision] = useState(0);
  const [jumpRevision, setJumpRevision] = useState(0);
  const scrollerRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const backPending = useRef(false);
  const jumpRequested = useRef(false);
  const restoredVisit = useRef<string | null>(null);
  const adminUnread = trpc.support.adminUnreadCount.useQuery(undefined, {
    refetchInterval: 30000,
  });
  const unreadState = confirmedRead(adminUnread);
  const unread =
    unreadState === "ready" ? (adminUnread.data?.count ?? 0) : null;
  const unreadLabel =
    unread === null
      ? unreadState === "loading"
        ? text(
            "التنبيهات؛ جارٍ التحقق من الرسائل غير المقروءة",
            "Alerts; checking unread messages",
          )
        : text(
            "التنبيهات؛ عدد الرسائل غير مؤكد",
            "Alerts; unread count unconfirmed",
          )
      : text(
          uiCopy`التنبيهات؛ ${unread} رسالة غير مقروءة`,
          `Alerts; ${unread} unread messages`,
        );
  const hash = typeof window === "undefined" ? "" : window.location.hash;
  const homeRoute = location === HOME || location === `${HOME}/`;
  const enteredSection =
    !homeRoute || new URLSearchParams(search).has("decision");
  const activeTab = enteredSection
    ? homeRoute
      ? "today"
      : "apps"
    : hash === "#admin-apps"
      ? "apps"
      : hash === "#admin-metrics"
        ? "metrics"
        : "today";
  const backHref = priorAdminHref();
  const BackIcon = isRtl ? ArrowRight : ArrowLeft;

  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 900px)");
    if (!media) return;
    const update = () => setCompactUtilities(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    document.documentElement.classList.add(ADMIN_SCALE_CLASS);
    document.body.classList.add(ADMIN_SIZING_CLASS);
    return () => {
      document.documentElement.classList.remove(ADMIN_SCALE_CLASS);
      document.body.classList.remove(ADMIN_SIZING_CLASS);
    };
  }, []);

  useEffect(() => {
    initializeTrail();
    setUrlRevision((value) => value + 1);
    const listeners = (
      ["pushState", "replaceState", "popstate", "hashchange"] as const
    ).map((kind) => {
      const listener = (event: Event) => {
        if (writingMarker) return;
        // The shared interceptor tags a push with a synchronous, URL-less
        // replaceState. That writes metadata, not the departing visit's URL.
        const args = (event as Event & { arguments?: IArguments }).arguments;
        if (kind === "replaceState" && args && (args.length < 3 || args[2] == null)) return;
        trackNavigation(kind, scrollerRef.current);
        backPending.current = false;
        setUtilitiesOpen(false);
        setUrlRevision((value) => value + 1);
      };
      window.addEventListener(kind, listener);
      return () => window.removeEventListener(kind, listener);
    });
    const onScroll = () => rememberPosition(scrollerRef.current);
    const scroller = scrollerRef.current;
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    // trackNavigation already saved the departing scroller. The guard remounts
    // this tree on a pathname change; cleanup must not overwrite the NEW visit.
    return () => {
      scroller?.removeEventListener("scroll", onScroll);
      listeners.forEach((remove) => remove());
    };
  }, []);

  useEffect(() => {
    setUtilitiesOpen(false);
  }, [location, search]);

  // A hash is navigation within the real scrolling main, not window scroll. Wait
  // for lazy home content; repeated links deliberately run this effect again.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;
    const visit = trail?.visits[trail.index];
    const mode = trail?.mode ?? "initial";
    if (mode === "replace" && !jumpRequested.current) return;
    const restore = mode === "pop" && !jumpRequested.current;
    // The following hashchange is the same return, not a new focus request.
    if (restore && visit?.id === restoredVisit.current) return;
    if (!restore) restoredVisit.current = null;
    const token = trail?.token;
    const poppedFrom = trail?.poppedFrom;
    const anchorId =
      homeRoute && !enteredSection
        ? hash === "#admin-apps" || hash === "#admin-metrics"
          ? hash.slice(1)
          : null
        : null;
    const reduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let frame = 0;
    let focusFrame = 0;
    let done = false;
    const apply = () => {
      if (
        done ||
        !scroller.isConnected ||
        trail?.stamp !== historyScope() ||
        trail?.token !== token ||
        trail?.visits[trail.index]?.id !== visit?.id ||
        currentHref() !== visit?.href
      )
        return;
      const section = anchorId
        ? content.querySelector<HTMLElement>(`#${anchorId}`)
        : content;
      if (!section) return;
      const heading = section.querySelector<HTMLElement>(
        anchorId ? "h2, h1, h3" : "h1, h2",
      );
      if (!heading && anchorId) return;
      // Avoid consuming route focus/scroll while only the lazy loading fallback exists.
      if (
        !heading &&
        content.querySelector(
          '[aria-busy="true"], [aria-label="جاري تحميل Milon"]',
        )
      )
        return;
      // Guard re-verification recreates the home reads. Restoring before their
      // loading rows settle lets native scroll anchoring move the saved position.
      if (restore && content.querySelector('[aria-busy="true"]')) return;
      done = true;
      if (restore && visit) {
        scrollAdmin(scroller, {
          top: visit.top,
          left: visit.left,
          behavior: "auto",
        });
        // Prefer the recorded exact departure link. If a route remount missed
        // capture, only the exact known popped-from app route may identify a tile;
        // never use an arbitrary first tile, a utility duplicate or shell chrome.
        const tiles = Array.from(
          content.querySelectorAll<HTMLAnchorElement>(
            "#admin-apps a.xm-admin-app-tile[href]",
          ),
        );
        const findTile = (href: string | null | undefined) =>
          href &&
          adminNavItems.some((item) => item.path !== HOME && item.path === href)
            ? tiles.find(
                (link) =>
                  safeAdminHref(link.getAttribute("href") || "") === href,
              )
            : undefined;
        const opener =
          poppedFrom &&
          (findTile(visit.opener === poppedFrom ? visit.opener : null) ||
            (anchorId === "admin-apps" ? findTile(poppedFrom) : undefined));
        restoredVisit.current = visit.id;
        if (opener) {
          opener.focus({ preventScroll: true });
          // Let pending child and Radix close effects settle before the final
          // focus return. The owned visit and URL must still be current.
          focusFrame = requestAnimationFrame(() => {
            if (
              opener.isConnected &&
              trail?.stamp === historyScope() &&
              trail?.token === token &&
              trail?.visits[trail.index]?.id === visit.id &&
              currentHref() === visit.href &&
              (document.activeElement === opener ||
                document.activeElement === document.body)
            )
              opener.focus({ preventScroll: true });
          });
        } else if (heading) {
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        }
      } else {
        if (heading && (anchorId || mode === "push" || jumpRequested.current)) {
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        }
        const top = anchorId
          ? Math.max(
              0,
              section.getBoundingClientRect().top -
                scroller.getBoundingClientRect().top +
                scroller.scrollTop -
                16,
            )
          : 0;
        scrollAdmin(scroller, {
          top,
          left: 0,
          behavior:
            anchorId && jumpRequested.current && !reduced ? "smooth" : "auto",
        });
      }
      jumpRequested.current = false;
      observer.disconnect();
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(apply);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(content, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-busy"],
    });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(focusFrame);
      observer.disconnect();
    };
  }, [
    location,
    search,
    hash,
    homeRoute,
    enteredSection,
    urlRevision,
    jumpRevision,
  ]);

  const rememberLink = (event: MouseEvent<HTMLElement>) => {
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>("a[href]")
        : null;
    const href = target && safeAdminHref(target.getAttribute("href") || "");
    // Back is a return, not an opener. Do not erase a visit's original departure
    // link with shell chrome or a repeated same-location link.
    if (
      target &&
      event.button === 0 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.altKey &&
      !target.classList.contains("xm-admin-back") &&
      href !== currentHref()
    )
      rememberPosition(scrollerRef.current, href || undefined);
    if (
      target &&
      event.button === 0 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.altKey &&
      href === currentHref()
    )
      event.preventDefault();
  };

  const jumpHome = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!plainClick(event)) return;
    jumpRequested.current = true;
    if (
      currentHref() === href ||
      (href === HOME && currentHref() === `${HOME}/`)
    ) {
      event.preventDefault();
      setJumpRevision((value) => value + 1);
    }
  };

  const goBack = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!plainClick(event) || event.defaultPrevented) return;
    event.preventDefault();
    if (backPending.current) return;
    rememberPosition(scrollerRef.current);
    const current = trail?.visits[trail.index];
    // Only walk browser history when we own this exact entry and its predecessor.
    // Never use history.length, referrer, a remembered role, or an outside URL.
    if (
      trail &&
      trail.stamp === historyScope() &&
      trail.index > 0 &&
      current?.href === currentHref() &&
      markerId() === current.id &&
      safeAdminHref(trail.visits[trail.index - 1].href)
    ) {
      backPending.current = true;
      // The native anchor was approved once by document capture. Authorize only
      // this exact source/predecessor traversal; do not ask again on popstate.
      approveNextWorkspacePop(currentHref(), trail.visits[trail.index - 1].href);
      window.history.back();
    } else {
      navigate(backHref, { replace: true });
    }
  };

  const handleLogout = () => {
    if (isLoggingOut) return;
    setUtilitiesOpen(false);
    void logout();
  };

  const preferenceControls = (
    <>
      <LanguageChoice
        locale={locale}
        onChange={setLanguage}
        className="xm-admin-tool"
        compact={!compactUtilities}
        label={text("لغة مساحة العمل", "Workspace language")}
      />
      {toggleTheme && (
        <button
          type="button"
          className="xm-admin-tool"
          onClick={toggleTheme}
          aria-label={
            theme === "dark"
              ? text("الوضع الفاتح", "Light mode")
              : text("الوضع الداكن", "Dark mode")
          }
          title={
            theme === "dark"
              ? text("الوضع الفاتح", "Light mode")
              : text("الوضع الداكن", "Dark mode")
          }
        >
          {theme === "dark" ? (
            <Sun aria-hidden="true" />
          ) : (
            <Moon aria-hidden="true" />
          )}
          {compactUtilities && (
            <span>
              {theme === "dark"
                ? text("الوضع الفاتح", "Light mode")
                : text("الوضع الداكن", "Dark mode")}
            </span>
          )}
        </button>
      )}
    </>
  );

  return (
    <DirectionProvider dir={isRtl ? "rtl" : "ltr"}>
      <TooltipProvider>
        <DialogPrimitive.Root
          open={utilitiesOpen}
          onOpenChange={setUtilitiesOpen}
        >
          <div
            className="milon-admin-shell counter-system xm-admin-brand-shell tp-admin-shell"
            data-milon-page="SharedSystem"
            dir={isRtl ? "rtl" : "ltr"}
            lang={locale}
            onClickCapture={rememberLink}
          >
            <a
              className="xm-admin-skip"
              href="#milon-admin-content"
              onClick={(event) => {
                event.preventDefault();
                scrollerRef.current?.focus({ preventScroll: true });
              }}
            >
              {text("تجاوز التنقل إلى المحتوى", "Skip to content")}
            </a>
            <header className="xm-admin-mast">
              <div className="xm-admin-mast-inner">
                <Link
                  href={HOME}
                  className="xm-admin-brand"
                  onClick={(event) => jumpHome(event, HOME)}
                  aria-label={text(
                    "X-Milon · الصفحة الرئيسية للإدارة",
                    "X-Milon · Admin home",
                  )}
                >
                  <img
                    src={BRAND_LOGO_DARK_URL}
                    alt="X-Milon"
                    width={144}
                    height={42}
                    className="xm-admin-logo"
                  />
                  <span className="xm-admin-brand-divider" aria-hidden="true" />
                  <span className="xm-admin-brand-caption">
                    {text("إدارة المنصّة", "Platform admin")}
                  </span>
                </Link>
                <nav
                  className="xm-admin-tabs"
                  aria-label={text(
                    "التنقل الرئيسي للإدارة",
                    "Main administration navigation",
                  )}
                >
                  {tabs.map((tab) => (
                    <Link
                      key={tab.key}
                      href={tab.href}
                      onClick={(event) => jumpHome(event, tab.href)}
                      aria-current={
                        activeTab === tab.key
                          ? enteredSection
                            ? "location"
                            : "page"
                          : undefined
                      }
                    >
                      {text(tab.ar, tab.en)}
                    </Link>
                  ))}
                </nav>
                <div className="xm-admin-tools">
                  {!compactUtilities && preferenceControls}
                  <Link
                    href="/super-admin/support"
                    className="xm-admin-tool xm-admin-alerts"
                    aria-label={unreadLabel}
                    title={unreadLabel}
                  >
                    <Bell aria-hidden="true" />
                    {(unread === null || unread > 0) && (
                      <span
                        className={`xm-admin-unread${unread === null ? " xm-admin-unread-unknown" : ""}`}
                        aria-hidden="true"
                      >
                        {unread === null ? "?" : unread > 9 ? "9+" : unread}
                      </span>
                    )}
                  </Link>
                  <DialogPrimitive.Trigger asChild>
                    <button
                      type="button"
                      className="xm-admin-tool xm-admin-utilities-trigger"
                      aria-label={text(
                        "فتح الأدوات والوصول",
                        "Open utilities and access",
                      )}
                      aria-haspopup="dialog"
                      aria-expanded={utilitiesOpen}
                      title={text("الأدوات والوصول", "Utilities and access")}
                    >
                      <Menu aria-hidden="true" />
                      <span>{text("الأدوات", "Utilities")}</span>
                    </button>
                  </DialogPrimitive.Trigger>
                  <button
                    type="button"
                    className="xm-admin-tool tp-admin-top-logout"
                    onClick={handleLogout}
                    disabled={isLoggingOut}
                    aria-label={isLoggingOut ? text("جاري تسجيل الخروج", "Signing out") : text("تسجيل الخروج", "Sign out")}
                    title={isLoggingOut ? text("جاري تسجيل الخروج", "Signing out") : text("تسجيل الخروج", "Sign out")}
                  >
                    <LogOut aria-hidden="true" />
                    <span>{isLoggingOut ? text("جاري الخروج", "Signing out") : text("تسجيل الخروج", "Sign out")}</span>
                  </button>
                </div>
              </div>
              <nav
                className="tp-admin-topnav"
                aria-label={text("أقسام الإدارة", "Administration sections")}
              >
                {adminNavigationGroups.map((group) => (
                  <Fragment key={group.en}>
                    {group.paths
                      .map((path) => adminNavItems.find((item) => item.path === path))
                      .map((item) => {
                        if (!item) return null;
                        return (
                          <Link
                            key={item.path}
                            href={item.path}
                            className="tp-admin-topnav-link"
                            onClick={item.path === HOME ? (event) => jumpHome(event, HOME) : undefined}
                            aria-current={isAdminNavActive(location, item.path) ? "page" : undefined}
                          >
                            <span>{text(item.label, item.labelEn)}</span>
                            {item.path === "/super-admin/support" && (unread === null || unread > 0) && (
                              <span className="tp-admin-topnav-count" aria-hidden="true">
                                {unread === null ? "?" : unread > 9 ? "9+" : unread}
                              </span>
                            )}
                          </Link>
                        );
                      })}
                  </Fragment>
                ))}
              </nav>
            </header>
            <main
              id="milon-admin-content"
              ref={scrollerRef}
              tabIndex={-1}
              className="xm-admin-scroller"
              aria-label={text("محتوى الإدارة", "Administration content")}
            >
              <div ref={contentRef} className="xm-admin-content">
                {enteredSection && (
                  <div className="xm-admin-backline">
                    <Link
                      href={backHref}
                      className="xm-admin-back"
                      dir={isRtl ? "rtl" : "ltr"}
                      onClick={goBack}
                    >
                      <BackIcon aria-hidden="true" />
                      <span>{text("رجوع", "Back")}</span>
                    </Link>
                  </div>
                )}
                <DecisionFirstContent>{children}</DecisionFirstContent>
              </div>
            </main>
          </div>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="xm-admin-utilities-overlay tp-admin-overlay" />
            <DialogPrimitive.Content
              className="xm-admin-utilities tp-admin-utilities"
              dir={isRtl ? "rtl" : "ltr"}
              lang={locale}
              onClickCapture={rememberLink}
            >
              <div className="xm-admin-utilities-heading">
                <div>
                  <DialogPrimitive.Title>
                    {text("الأدوات والوصول", "Utilities and access")}
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description>
                    {text(
                      "أقسام الإدارة وإعدادات مساحة العمل",
                      "Administration sections and workspace settings",
                    )}
                  </DialogPrimitive.Description>
                </div>
                <DialogPrimitive.Close
                  className="xm-admin-tool"
                  aria-label={text("إغلاق القائمة", "Close menu")}
                >
                  <X aria-hidden="true" />
                </DialogPrimitive.Close>
              </div>
              <nav
                className="xm-admin-secondary-nav"
                aria-label={text(
                  "أقسام لوحة الإدارة",
                  "Administration sections",
                )}
              >
                {adminNavigationGroups.map((group) => (
                  <Fragment key={group.en}>
                    <h2>{text(group.ar, group.en)}</h2>
                    {group.paths
                      .map((path) =>
                        adminNavItems.find((item) => item.path === path),
                      )
                      .map((item) => {
                        if (!item) return null;
                        const Icon = item.icon;
                        return (
                          <Link
                            key={item.path}
                            href={item.path}
                            onClick={() => setUtilitiesOpen(false)}
                            aria-current={
                              isAdminNavActive(location, item.path)
                                ? "page"
                                : undefined
                            }
                          >
                            <Icon aria-hidden="true" />
                            <span>{text(item.label, item.labelEn)}</span>
                            {item.path === "/super-admin/support" &&
                              (unread === null || unread > 0) && (
                                <span className="xm-admin-secondary-count">
                                  {unread === null
                                    ? text("غير مؤكد", "Unconfirmed")
                                    : unread > 9
                                      ? "9+"
                                      : unread}
                                </span>
                              )}
                          </Link>
                        );
                      })}
                  </Fragment>
                ))}
              </nav>
              <div className="xm-admin-utilities-actions">
                <Link
                  href="/platform-access"
                  onClick={() => setUtilitiesOpen(false)}
                  className="xm-admin-access-link"
                >
                  <Shield aria-hidden="true" />
                  <span>{text("من لديه وصول؟", "Who has access?")}</span>
                </Link>
                {compactUtilities && (
                  <div className="xm-admin-preferences">
                    {preferenceControls}
                  </div>
                )}
                <button
                  type="button"
                  className="xm-admin-logout"
                  onClick={handleLogout}
                  disabled={isLoggingOut}
                  aria-label={
                    isLoggingOut
                      ? text("جاري تسجيل الخروج", "Signing out")
                      : text("تسجيل الخروج", "Sign out")
                  }
                >
                  <LogOut aria-hidden="true" />
                  <span>
                    {isLoggingOut
                      ? text("جاري الخروج", "Signing out")
                      : text("تسجيل الخروج", "Sign out")}
                  </span>
                </button>
                {unread === null && (
                  <p
                    className="xm-admin-unread-status"
                    role="status"
                    aria-live="polite"
                  >
                    {unreadState === "loading"
                      ? text("جارٍ التحقق من الرسائل…", "Verifying messages…")
                      : text(
                          "تعذر التحقق من الرسائل؛ العدد غير مؤكد.",
                          "Could not verify messages; the count is unconfirmed.",
                        )}
                  </p>
                )}
              </div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      </TooltipProvider>
    </DirectionProvider>
  );
}

/** Existing locale preference only; no new authentication or preference storage. */
export function SuperAdminLayout({ children }: { children: ReactNode }) {
  return (
    <WorkspaceLocaleProvider>
      <SuperAdminFrame>{children}</SuperAdminFrame>
    </WorkspaceLocaleProvider>
  );
}
