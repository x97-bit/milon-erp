import { useEffect, type RefObject } from "react";
import { usePathname } from "wouter/use-browser-location";

// Registration, login, legal fragments and blog return focus remain page-owned.
const destinations = new Set(["/", "/landing", "/about"]);
type Transition = { pathname: string };
type Observer = { pathname: string; pending: Transition | null; listeners: Set<() => void> };
const observers = new WeakMap<Window, Observer>();

function observe(win: Window): Observer {
  const existing = observers.get(win);
  if (existing) return existing;
  const observer: Observer = { pathname: win.location.pathname, pending: null, listeners: new Set() };
  observers.set(win, observer);
  const changed = () => {
    const pathname = win.location.pathname;
    if (pathname === observer.pathname) return;
    const publicNavigation = !!observer.pending || !!win.document.querySelector(".public-shell");
    observer.pathname = pathname;
    observer.pending = publicNavigation && destinations.has(pathname) ? { pathname } : null;
    // Native event listeners can run React commits between capture listeners.
    // Notify an already-committed destination as well as retaining lazy intent.
    observer.listeners.forEach(listener => listener());
  };
  win.addEventListener("pushState", changed, true);
  win.addEventListener("popstate", changed, true);
  win.addEventListener("replaceState", () => {
    observer.pathname = win.location.pathname;
    observer.pending = null;
  }, true);
  return observer;
}

export function usePublicRouteFocus(shell: RefObject<HTMLDivElement | null>, page: string) {
  const pathname = usePathname();
  const observer = typeof window === "undefined" ? null : observe(window);
  useEffect(() => {
    if (!observer) return;
    let frame = 0;
    let target: HTMLElement | null = null;
    let addedTabIndex = false;
    const schedule = () => {
      const transition = observer.pending;
      const ownsDestination = page === "landing" ? transition?.pathname === "/" || transition?.pathname === "/landing" : page === "about" && transition?.pathname === "/about";
      if (!transition || !ownsDestination) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (observer.pending !== transition || window.location.pathname !== transition.pathname) return;
        target = shell.current?.querySelector<HTMLElement>("main h1") ?? null;
        if (!shell.current?.isConnected || !target?.isConnected) return;
        observer.pending = null;
        // Never reinterpret, strip or override a fragment, even an unknown one.
        if (window.location.hash) return;
        const active = document.activeElement;
        if (active && active !== document.body && active !== document.documentElement && active.isConnected) return;
        addedTabIndex = !target.hasAttribute("tabindex");
        if (addedTabIndex) target.setAttribute("tabindex", "-1");
        target.focus({ preventScroll: true });
      });
    };
    observer.listeners.add(schedule);
    schedule();
    return () => {
      observer.listeners.delete(schedule);
      cancelAnimationFrame(frame);
      if (addedTabIndex) target?.removeAttribute("tabindex");
    };
  }, [observer, pathname, shell, page]);
}
