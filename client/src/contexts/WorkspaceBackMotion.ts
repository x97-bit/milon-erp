import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import type { WorkspaceMotionIntent } from "./LauncherEntryIntent";

export const WorkspaceBackMotion = createContext<{
  leave: (navigate: () => void, destination?: string) => void;
  preference: { current: boolean } | null;
}>({ leave: navigate => navigate(), preference: null });
export const useWorkspaceBack = () => useContext(WorkspaceBackMotion);

const PENDING = '[data-launcher-route-pending], [data-launcher-page-pending], .launcher-main[aria-busy="true"]';
const BLOCKED = '[data-launcher-route-blocked], [data-milon-page="SubscriptionBlocked"], .milon-login, input[type="password"]';
// Radix may retain a dismissed portal until its Presence cleanup. A closed or
// hidden drawer must not suppress incoming motion; a real open modal still does.
const MODAL = '[role="dialog"]:not([data-state="closed"]):not([hidden]):not([aria-hidden="true"]), [role="alertdialog"]:not([data-state="closed"]):not([hidden]):not([aria-hidden="true"]), dialog[open]';
const START_BUDGET = 80; // Strict action-time cutoff for an already-ready tree.
const PENDING_BUDGET = 450; // First ready commit only; motion also ends by this action-time ceiling.
const RECENT_SCROLL = 150;
const REPEAT_WINDOW = 250;
const WORK_INPUT = 'input, textarea, select, [contenteditable="true"], [role="textbox"]';
const INTERRUPTIONS = ["click", "keydown", "pointerdown", "wheel", "touchmove", "scroll"] as const;

export function useBackMotionController(contentRef: RefObject<HTMLElement | null>, route: string,
    intent: RefObject<WorkspaceMotionIntent | null>) {
  const preference = useRef(true);
  const last = useRef<{ from: string; to: string; at: number } | null>(null);
  const activity = useRef({ interaction: -Infinity, scroll: -Infinity });
  // Remember activity even between the accepted action and a delayed route
  // commit. The initiating click/keydown is captured BEFORE its intent is armed.
  useLayoutEffect(() => {
    const record = (event: Event) => {
      const now = performance.now();
      if (intent.current) intent.current = null; // A later event, even in the same clock tick, revokes an uncommitted action.
      activity.current.interaction = now;
      if (event.type === "scroll" || event.type === "wheel" || event.type === "touchmove") activity.current.scroll = now;
    };
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const changed = () => { if (motion?.matches) intent.current = null; };
    const focused = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && contentRef.current?.contains(target) && target.matches(WORK_INPUT) &&
          !target.closest('[hidden], [inert], [aria-hidden="true"], [style*="display: none"]')) record(event);
    };
    for (const type of INTERRUPTIONS) document.addEventListener(type, record, { capture: true, passive: true });
    document.addEventListener("focusin", focused, true);
    if (motion?.addEventListener) motion.addEventListener("change", changed); else motion?.addListener?.(changed);
    return () => {
      for (const type of INTERRUPTIONS) document.removeEventListener(type, record, true);
      document.removeEventListener("focusin", focused, true);
      if (motion?.removeEventListener) motion.removeEventListener("change", changed); else motion?.removeListener?.(changed);
    };
  }, [contentRef, intent]);
  const leave = useCallback((navigate: () => void, to = "/dashboard") => {
    const now = performance.now();
    // The same header button survives across sections. Debounce repeated Back only;
    // never delay the first activation or block links, shortcuts or forms.
    const previous = last.current;
    if (previous && now - previous.at < REPEAT_WINDOW && (previous.from === route || previous.to === route)) return;
    last.current = { from: route, to, at: now };
    const content = contentRef.current;
    intent.current = preference.current && content && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches &&
      !content.querySelector(`${BLOCKED}, ${PENDING}`) && !document.querySelector(MODAL)
      ? { href: to, direction: "back", at: now } : null;
    navigate(); // No animation, timer or frame callback is ever responsible for routing.
  }, [contentRef, route, intent]);

  useLayoutEffect(() => {
    const action = intent.current;
    intent.current = null;
    if (last.current?.to !== route || action?.direction === "enter") last.current = null;
    const content = contentRef.current;
    if (!action || action.href !== route || !content || !preference.current || typeof content.animate !== "function") return;
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    // Only an observed missing/pending destination earns the longer budget.
    // A late effect on already-painted content cannot pretend data was pending.
    let sawPending = !content.childElementCount || !!content.querySelector(PENDING);
    if (motion?.matches || performance.now() - action.at >= (sawPending ? PENDING_BUDGET : START_BUDGET)) return;
    let active = true, timer: number | undefined, observer: MutationObserver | undefined, animation: Animation | undefined;
    let surface: HTMLElement | null = null;
    const focusedInput = () => {
      const focused = document.activeElement;
      // Suspense can retain the outgoing launcher's focused search under a
      // display:none tree. It is not a focused input on the arriving page.
      return !!focused && !!content?.contains(focused) && focused.matches(WORK_INPUT) &&
        !focused.closest('[hidden], [inert], [aria-hidden="true"], [style*="display: none"]');
    };
    function stop() {
      if (!active) return;
      active = false;
      window.clearTimeout(timer);
      observer?.disconnect();
      if (animation) { animation.onfinish = null; animation.oncancel = null; animation.cancel(); }
      for (const type of INTERRUPTIONS) document.removeEventListener(type, stop, true);
      document.removeEventListener("focusin", focused, true);
      if (motion?.removeEventListener) motion.removeEventListener("change", changed); else motion?.removeListener?.(changed);
    }
    function changed() { if (motion?.matches) stop(); }
    function focused() { if (focusedInput()) stop(); }
    function start() {
      if (!active || !content || !action) return;
      const elapsed = performance.now() - action.at;
      // A busy thread can deliver a mutation before its delayed timeout. The
      // same checks protect both waiting content and an in-flight animation.
      if (!preference.current || motion?.matches || focusedInput() ||
          activity.current.interaction > action.at || action.at - activity.current.scroll < RECENT_SCROLL ||
          content.querySelector(BLOCKED) || document.querySelector(MODAL) ||
          (animation && (!surface?.isConnected || surface.querySelector(".fixed, header.sticky")))) { stop(); return; }
      if (animation) { if (sawPending && elapsed >= PENDING_BUDGET) stop(); return; }
      if (elapsed >= (sawPending ? PENDING_BUDGET : START_BUDGET)) { stop(); return; }
      if (!content.childElementCount || content.querySelector(PENDING)) { sawPending = true; return; }
      const launcher = content.querySelector('[data-milon-page="StoreAppLauncher"]');
      if (launcher && (action.direction !== "back" || route !== "/dashboard")) { stop(); return; }
      const pos = content.querySelector(".milon-pos");
      surface = launcher ? launcher.querySelector<HTMLElement>(".launcher-main") : pos ? pos.querySelector<HTMLElement>(":scope > .pos-main") : content.querySelector<HTMLElement>("[data-counter-page]");
      if (!surface || surface.matches(".fixed") || surface.querySelector(".fixed, header.sticky")) { stop(); return; }
      const back = action.direction === "back";
      const transformOrigin = "50% min(22vh, 180px)";
      const remaining = PENDING_BUDGET - elapsed;
      const strength = sawPending && elapsed > 200 ? Math.max(0.25, remaining / 250) : 1;
      const scale = Number((1 + (back ? 0.035 : -0.04) * strength).toFixed(4));
      try {
        // All accepted forward links zoom in; only explicit Back zooms out.
        // Start on the first ready commit, before its paint. Never hold the old
        // page, fade chrome, or clone/remount a business form. Late pending
        // arrivals get less geometry and only the remaining action-time budget.
        animation = surface.animate([
          { transform: `scale(${scale})`, transformOrigin },
          { transform: "scale(1)", transformOrigin },
        ], { duration: sawPending ? Math.min(back ? 120 : 150, remaining) : back ? 120 : 150, easing: "cubic-bezier(0.22, 0.72, 0.24, 1)" });
        animation.onfinish = stop; animation.oncancel = stop;
        if (!sawPending) window.clearTimeout(timer);
      } catch { stop(); }
    }
    for (const type of INTERRUPTIONS) document.addEventListener(type, stop, { capture: true, passive: true });
    document.addEventListener("focusin", focused, true);
    if (motion?.addEventListener) motion.addEventListener("change", changed); else motion?.addListener?.(changed);
    start();
    if (active) {
      // Keep observing open overlays/focus safety during motion too. Observing
      // the body also sees portals without polling or any animation frame loop.
      if (typeof MutationObserver !== "undefined") {
        observer = new MutationObserver(start);
        observer.observe(document.body, { childList: true, subtree: true, attributes: true,
          attributeFilter: ["data-launcher-route-pending", "data-launcher-page-pending", "data-launcher-route-blocked", "aria-busy", "role", "data-state", "open", "hidden", "aria-hidden", "class"] });
      } else if (!animation) { stop(); return; }
      if (!animation || sawPending) timer = window.setTimeout(stop, Math.max(0, (sawPending ? PENDING_BUDGET : START_BUDGET) - (performance.now() - action.at)));
    }
    return stop;
  }, [contentRef, route, intent]);
  return useMemo(() => ({ leave, preference }), [leave]);
}
