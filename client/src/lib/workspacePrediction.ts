import { useEffect } from "react";
import { prefetchRoute } from "./lazyRoute";

// Code only. No usage tracking, query values, persisted history or store data.
// Pick one neighbour on operational pages; the launcher can afford two.
const nextTabs: ReadonlyMap<string, readonly string[]> = new Map([
  ["/dashboard", ["/new-sale", "/sales", "/inventory", "/account-statements", "/debts", "/maintenance", "/purchases", "/suppliers", "/installments", "/accounting", "/cash-register", "/reports"]],
  ["/sales", ["/new-sale", "/inventory", "/account-statements"]],
  ["/inventory", ["/new-sale", "/purchases", "/sales"]],
  ["/purchases", ["/suppliers", "/inventory"]],
  ["/suppliers", ["/purchases", "/account-statements"]],
  ["/maintenance", ["/account-statements", "/inventory"]],
  ["/debts", ["/account-statements", "/installments"]],
  ["/account-statements", ["/debts", "/installments", "/accounting"]],
  ["/installments", ["/account-statements", "/debts"]],
  ["/cash-register", ["/accounting", "/sales"]],
  ["/accounting", ["/account-statements", "/cash-register"]],
  ["/reports", ["/sales", "/accounting"]],
]);

export function predictWorkspaceTabs(current: string, allowed: readonly string[], recent?: string): string[] {
  const candidates = nextTabs.get(current);
  if (!candidates || !allowed.includes(current)) return [];
  // When returning home, favour the next step of the app just used.
  const related = current === "/dashboard" && recent && allowed.includes(recent)
    ? nextTabs.get(recent) ?? [] : [];
  return [...new Set([...related, ...candidates])]
    .filter(path => path !== current && path !== recent && allowed.includes(path))
    .slice(0, current === "/dashboard" ? 2 : 1);
}

/** Debounce typing/arrowing. Never hold an actual click or key activation. */
export function useSearchPrediction(href: string | undefined) {
  useEffect(() => {
    if (!href || !nextTabs.has(href) && href !== "/new-sale") return;
    const timer = window.setTimeout(() => prefetchRoute(href), 120);
    return () => window.clearTimeout(timer);
  }, [href]);
}
