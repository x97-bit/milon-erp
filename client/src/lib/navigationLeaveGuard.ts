import { useEffect } from "react";

// A dirty draft owns only its message, never its values. Nothing here authenticates a route.
const guards = new Map<symbol, { message: string; hardBlock: boolean }>();
type HistoryVeto = (from: URL, to: URL) => boolean;
const historyVetoes = new Set<HistoryVeto>();
export function registerWorkspaceHistoryVeto(veto: HistoryVeto): () => void {
  historyVetoes.add(veto);
  return () => {
    historyVetoes.delete(veto);
  };
}
const listeners = new Set<() => void>();
function notify() {
  for (const listener of listeners) listener();
}
let approved: { from: string; to: string; until: number } | null = null;
export function clearWorkspaceLeaveGuards(): void {
  guards.clear();
  approved = null;
  notify();
}
/** Shell calls this immediately before the one approved native history.back(). */
export function approveNextWorkspacePop(from: string, to: string): void {
  if (!guards.size || typeof window === "undefined") return;
  approved = {
    from: new URL(from, window.location.href).href,
    to: new URL(to, window.location.href).href,
    until: Date.now() + 1000,
  };
}
export function registerWorkspaceLeaveGuard(
  message: string,
  hardBlock = false,
): () => void {
  const id = Symbol("workspace-draft");
  guards.set(id, { message, hardBlock });
  notify();
  return () => {
    if (guards.delete(id)) notify();
  };
}
export function useWorkspaceLeaveGuard(
  dirty: boolean,
  message: string,
  hardBlock = false,
): void {
  useEffect(
    () =>
      dirty || hardBlock
        ? registerWorkspaceLeaveGuard(message, hardBlock)
        : undefined,
    [dirty, message, hardBlock],
  );
}
export function confirmWorkspaceLeave(
  currentHref: string,
  targetHref: string,
): boolean {
  if (!guards.size || typeof window === "undefined") return true;
  const from = new URL(currentHref, window.location.href);
  const to = new URL(targetHref, from);
  // Same-page anchors do not unmount the workspace. Never trap an account expiry/switch.
  // HR owns dirty checks for in-place hash/query navigation, including native Back.
  if (
    from.origin === to.origin &&
    from.pathname === "/hr" &&
    to.pathname === "/hr"
  )
    return true;
  if (
    (from.origin === to.origin &&
      from.pathname === to.pathname &&
      from.search === to.search) ||
    (from.origin === to.origin &&
      (to.pathname === "/login" || to.pathname === "/agent/login"))
  )
    return true;
  if (Array.from(guards.values()).some((g) => g.hardBlock)) return false;
  // These two surfaces retain draft fields per verified actor through their own section/list URLs.
  const retained =
    from.pathname === "/agent/dashboard"
      ? ["section"]
      : from.pathname === "/super-admin/support"
        ? ["ticket", "status", "search", "offset"]
        : [];
  if (
    retained.length &&
    from.origin === to.origin &&
    from.pathname === to.pathname
  ) {
    const remaining = (url: URL) => {
      const s = new URLSearchParams(url.search);
      for (const key of retained) s.delete(key);
      s.sort();
      return s.toString();
    };
    if (remaining(from) === remaining(to)) return true;
  }
  const message = Array.from(guards.values()).at(-1)?.message;
  return !message || window.confirm(message);
}

type HistoryNav = { currentEntry?: { index: number } };
const ENTRY = "__xmDraftEntry";
/** Install before React subscribes; Wouter's history events are observations, not hooks for auth redirects. */
export function installWorkspaceLeaveGuard(
  win: Window & typeof globalThis = window,
): () => void {
  const doc = win.document;
  const nav = (win as Window & { navigation?: HistoryNav }).navigation;
  let currentHref = win.location.href;
  let index =
    nav?.currentEntry?.index ??
    (Number.isSafeInteger(win.history.state?.[ENTRY])
      ? win.history.state[ENTRY]
      : 0);
  let tagging = false;
  let returning: {
    href: string;
    index: number;
    direction: number;
    unmarked: boolean;
  } | null = null;
  // URL metadata exists only in tab memory. It also covers primitive history states that must not be mutated.
  const witnessed = new Map<number, string>([[index, currentHref]]);
  const getIndex = () => nav?.currentEntry?.index ?? win.history.state?.[ENTRY];
  const tag = () => {
    if (
      nav?.currentEntry ||
      tagging ||
      (win.history.state !== null && typeof win.history.state !== "object") ||
      win.history.state?.[ENTRY] === index
    )
      return;
    tagging = true;
    try {
      win.history.replaceState({ ...win.history.state, [ENTRY]: index }, "");
    } finally {
      tagging = false;
    }
  };
  tag();
  const observed = (e: Event) => {
    if (tagging) return;
    approved = null;
    index =
      nav?.currentEntry?.index ?? (e.type === "pushState" ? index + 1 : index);
    if (e.type === "pushState")
      for (const i of witnessed.keys()) if (i > index) witnessed.delete(i);
    currentHref = win.location.href;
    witnessed.set(index, currentHref);
    tag();
  };
  const click = (e: MouseEvent) => {
    if (
      !guards.size ||
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey
    )
      return;
    const a =
      e.target instanceof win.Element
        ? e.target.closest<HTMLAnchorElement>("a[href]")
        : null;
    if (
      !a ||
      a.hasAttribute("download") ||
      (a.target && a.target.toLowerCase() !== "_self") ||
      a.origin !== win.location.origin
    )
      return;
    if (!confirmWorkspaceLeave(win.location.href, a.href)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  let unknownTimer: number | undefined;
  const stopUnknownTimer = () => {
    if (unknownTimer !== undefined) win.clearTimeout(unknownTimer);
    unknownTimer = undefined;
  };
  const restoreUnknown = () => {
    if (!returning?.unmarked) return;
    const attempt = returning;
    stopUnknownTimer();
    // For legacy history created before bootstrap neither its index nor direction is exposed.
    // Start towards the newest entries. If that boundary is a no-op, search in the other direction.
    if (attempt.direction > 0)
      unknownTimer = win.setTimeout(() => {
        if (returning !== attempt) return;
        attempt.direction = -1;
        win.history.go(-1);
      }, 350);
    win.history.go(attempt.direction);
  };
  const pop = (e: Event) => {
    stopUnknownTimer();
    const dest = win.location.href;
    let next = getIndex();
    if (!Number.isSafeInteger(next)) {
      const matches = [...witnessed].filter(([, href]) => href === dest);
      if (matches.length === 1) next = matches[0][0];
    }
    if (returning && dest === returning.href) {
      index = returning.index;
      currentHref = dest;
      returning = null;
      return;
    }
    if (returning?.unmarked) {
      // A long native Back into pre-bootstrap entries may require several forward hops.
      e.stopImmediatePropagation();
      restoreUnknown();
      return;
    }
    returning = null;
    const accepted =
      approved &&
      approved.from === currentHref &&
      approved.to === dest &&
      approved.until >= Date.now();
    approved = null;
    const from = new URL(currentHref),
      to = new URL(dest);
    const authExit =
      from.origin === to.origin &&
      (to.pathname === "/login" || to.pathname === "/agent/login");
    const allowed =
      authExit ||
      ((accepted || confirmWorkspaceLeave(currentHref, dest)) &&
        [...historyVetoes].every((veto) => veto(from, to)));
    if (!allowed && dest !== currentHref) {
      // Unwitnessed pre-bootstrap predecessors are not permission to lose a draft.
      // For known entries restore exactly; otherwise walk forward to the active tagged entry.
      const known = Number.isSafeInteger(next) && next !== index;
      const direction = known ? index - next : 1;
      e.stopImmediatePropagation();
      returning = { href: currentHref, index, direction, unmarked: !known };
      if (known) win.history.go(direction);
      else restoreUnknown();
      return;
    }
    if (Number.isSafeInteger(next)) index = next;
    else if (dest !== currentHref) {
      index += 1;
      tag();
    }
    currentHref = dest;
    witnessed.set(index, dest);
  };
  const unload = (e: BeforeUnloadEvent) => {
    if (guards.size) {
      e.preventDefault();
      e.returnValue = "";
    }
  };
  doc.addEventListener("click", click, true);
  win.addEventListener("popstate", pop, true);
  win.addEventListener("pushState", observed, true);
  win.addEventListener("replaceState", observed, true);
  // Mount beforeunload only while dirty; clean pages stay eligible for the back-forward cache.
  const sync = () => {
    if (guards.size) win.addEventListener("beforeunload", unload);
    else win.removeEventListener("beforeunload", unload);
  };
  listeners.add(sync);
  sync();
  return () => {
    stopUnknownTimer();
    listeners.delete(sync);
    doc.removeEventListener("click", click, true);
    win.removeEventListener("popstate", pop, true);
    win.removeEventListener("pushState", observed, true);
    win.removeEventListener("replaceState", observed, true);
    win.removeEventListener("beforeunload", unload);
  };
}
