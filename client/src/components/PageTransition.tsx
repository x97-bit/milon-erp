import { useLayoutEffect, useRef } from "react";
import { useLocation } from "wouter";

interface PageTransitionProps {
  children: React.ReactNode;
  disabled?: boolean;
}

const PENDING = '[data-launcher-route-pending], [data-launcher-page-pending], [aria-busy="true"], [aria-label="جاري تحميل Milon"]';
const BLOCKED = '.milon-login, [data-launcher-route-blocked], [data-milon-page="SubscriptionBlocked"], input[type="password"]';
const MODAL = '[role="dialog"]:not([data-state="closed"]):not([hidden]):not([aria-hidden="true"]), [role="alertdialog"]:not([data-state="closed"]):not([hidden]):not([aria-hidden="true"]), dialog[open]';
const START_BUDGET = 1_000; // Await a content commit, never hold navigation or late data.

export function PageTransition({ children, disabled = false }: PageTransitionProps) {
  const [location] = useLocation();
  const prevLocation = useRef(location);
  const container = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const changed = location !== prevLocation.current;
    prevLocation.current = location;
    const element = container.current;
    // Public/auth stay static; the store's content-only controller owns its
    // separate forward/Back intent, pause and strict action-time budget.
    if (!changed || disabled || !element ||
        !/^\/(?:super-admin(?:\/|$)|agent\/dashboard(?:\/|$))/.test(location) ||
        /\/(?:login|register|auth)(?:\/|$)/.test(location) ||
        typeof element.animate !== "function") return;
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!motion || motion.matches) return;

    const at = performance.now();
    let stopped = false;
    let observer: MutationObserver | undefined;
    let timer: number | undefined;
    let animation: Animation | undefined;
    const changedPreference = () => { if (motion.matches) stop(); };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      observer?.disconnect();
      window.clearTimeout(timer);
      document.removeEventListener("click", stop, true);
      document.removeEventListener("keydown", stop, true);
      if (motion.removeEventListener) motion.removeEventListener("change", changedPreference);
      else motion.removeListener?.(changedPreference);
      if (animation) {
        animation.onfinish = null;
        animation.oncancel = null;
        animation.cancel();
      }
    };
    const start = () => {
      if (stopped || animation) return;
      if (motion.matches || performance.now() - at >= START_BUDGET ||
          element.querySelector(BLOCKED) || document.querySelector(MODAL)) { stop(); return; }
      // Suspense can retain the previous tree hidden alongside its new fallback.
      if (element.querySelector('[data-launcher-route-pending], [aria-label="جاري تحميل Milon"]')) return;
      // Live verification can replace the whole shell, followed by a lazy
      // fallback. Neither is the destination. Agent chrome lives in CounterPage,
      // so only its main body is eligible. Never fade a persistent shell.
      const surface = element.querySelector<HTMLElement>(location.startsWith("/super-admin")
        ? '.xm-admin-content [data-counter-page]'
        : '[data-counter-page="agent-dashboard"] > main');
      if (!surface || surface.closest('[aria-busy="true"], [data-launcher-page-pending]') ||
          surface.matches(PENDING) || surface.querySelector(PENDING)) return;
      if (surface.querySelector('.fixed, header.sticky')) { stop(); return; }
      observer?.disconnect();
      window.clearTimeout(timer);
      try {
        animation = surface.animate([{ opacity: 0.96 }, { opacity: 1 }], {
          duration: 80, easing: "ease-out", fill: "none",
        });
        animation.onfinish = stop;
        animation.oncancel = stop;
      } catch { stop(); }
    };
    document.addEventListener("click", stop, true);
    document.addEventListener("keydown", stop, true);
    if (motion.addEventListener) motion.addEventListener("change", changedPreference);
    else motion.addListener?.(changedPreference);
    start();
    if (!stopped && !animation) {
      if (typeof MutationObserver === "undefined") { stop(); return; }
      observer = new MutationObserver(start);
      observer.observe(element, { childList: true, subtree: true, attributes: true,
        attributeFilter: ["aria-busy", "data-launcher-page-pending", "data-launcher-route-pending", "data-launcher-route-blocked"] });
      timer = window.setTimeout(stop, Math.max(0, START_BUDGET - (performance.now() - at)));
    }
    return stop;
  }, [location, disabled]);

  return <div ref={container}>{children}</div>;
}
