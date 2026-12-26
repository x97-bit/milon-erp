/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });
const state = vi.hoisted(() => ({
  allowed: new Set<string>(), confirm: vi.fn(() => true), mark: vi.fn(),
  rows: [] as any[], hrRows: [] as any[],
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: (permission: string) => state.allowed.has(permission), isAdmin: false, isLoading: false }) }));
vi.mock("@/lib/navigationLeaveGuard", () => ({ confirmWorkspaceLeave: state.confirm }));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: vi.fn() }));
vi.mock("@/components/TrialBanner", () => ({ TrialBanner: () => null }));
vi.mock("@/components/launcher/WorkspaceStatusStrip", () => ({ WorkspaceStatusStrip: () => null }));
vi.mock("@/components/HRNotificationDetailDialog", () => ({ HRNotificationDetailDialog: ({ notification, onOpenChange }: any) => notification ? h("div", { role: "dialog", "aria-label": "Synthetic HR detail" }, h("button", { onClick: () => onOpenChange(false) }, "Close detail")) : null }));
vi.mock("framer-motion", () => ({
  useIsPresent: () => true, // Passthrough AnimatePresence has no retained exit frame.
  useReducedMotion: () => true,
  AnimatePresence: ({ children }: any) => children,
  motion: { div: React.forwardRef<HTMLDivElement, any>(({ initial, animate, exit, transition, ...props }, ref) => h("div", { ...props, ref })) },
}));
vi.mock("@/lib/trpc", () => {
  const query = (data: unknown) => ({ data, isLoading: false, error: null, refetch: vi.fn() });
  const invalidators = { unreadCount: { invalidate: vi.fn() }, list: { invalidate: vi.fn() } };
  const mutation = { useMutation: () => ({ mutate: state.mark, isPending: false }) };
  const notices = (hr: boolean) => ({
    unreadCount: { useQuery: () => query({ count: 0 }) },
    list: { useQuery: () => query(hr ? state.hrRows : state.rows) },
    markRead: mutation, markAllRead: mutation,
  });
  return { trpc: { useUtils: () => ({ storeNotifications: invalidators, hr: { notifications: invalidators } }), storeNotifications: notices(false), hr: { notifications: notices(true) } } };
});
import { NotificationBell } from "@/components/NotificationBell";
import StoreAppLauncher from "@/pages/StoreAppLauncher";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { useLocation } from "wouter";

let root: Root;
let container: HTMLDivElement;
function Surface() {
  const [route] = useLocation();
  return h(React.Fragment, null, h(NotificationBell, { position: "header" }), h("main", { id: "milon-workspace-content", tabIndex: -1 }, route === "/dashboard" ? h(StoreAppLauncher) : h("h1", null, route)));
}
async function render() { await act(async () => root.render(h(ThemeProvider, { switchable: true }, h(WorkspaceLocaleProvider, null, h(Surface))))); }
const query = <T extends Element = HTMLElement>(selector: string): T => { const node = document.querySelector<T>(selector); expect(node, selector).not.toBeNull(); return node!; };
const bell = () => query<HTMLButtonElement>("[data-notification-trigger]");
async function click(node: Element) { await act(async () => node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }))); }
async function escape(node: Element) { const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }); await act(async () => node.dispatchEvent(event)); return event; }
async function visit(path: string) { await act(async () => history.pushState(null, "", path)); }
async function back() { const done = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true })); await act(async () => { history.back(); await done; }); }
const row = (actionUrl: string | null, isRead = true) => ({ id: "notice-1", type: "low_stock", category: "inventory", title: "Synthetic stock notice", message: "Synthetic only", isRead, actionUrl, priority: "normal", createdAt: "2026-12-01T00:00:00Z" });
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
  sessionStorage.clear(); localStorage.clear(); localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
  state.allowed = new Set(["inventory"]); state.rows = [row("/inventory")]; state.hrRows = [];
  state.mark.mockReset(); state.confirm.mockReset().mockReturnValue(true); history.replaceState(null, "", "/dashboard");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); document.body.innerHTML = ""; localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("shell notification layer navigation", () => {
  it("lets only the top notification layer own Escape and preserves launcher query/bell focus", async () => {
    await render(); const input = query<HTMLInputElement>("#app-launcher-search");
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "inventory"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(bell()); const filter = query<HTMLButtonElement>('.xm-notice-filter[aria-pressed="true"]'); await act(async () => filter.focus());
    const event = await escape(filter);
    expect(event.defaultPrevented).toBe(true); expect(document.querySelector("#milon-notification-panel")).toBeNull();
    expect(input.value).toBe("inventory"); expect(document.activeElement).toBe(bell());
  });

  it("closes on native Back/Forward and query/hash-only destinations without stealing outside focus", async () => {
    await render(); await visit("/inventory?tab=stock#first"); await visit("/inventory?tab=history#second");
    await click(bell()); const filter = query<HTMLButtonElement>('.xm-notice-filter[aria-pressed="true"]'); await act(async () => filter.focus());
    await back(); expect(location.search).toBe("?tab=stock"); expect(document.querySelector("#milon-notification-panel")).toBeNull();
    expect(document.activeElement).toBe(query("#milon-workspace-content")); expect(document.activeElement).not.toBe(bell());
    await click(bell()); const outside = document.createElement("button"); document.body.appendChild(outside); await act(async () => outside.focus());
    await visit("/inventory?tab=stock#third"); expect(document.querySelector("#milon-notification-panel")).toBeNull(); expect(document.activeElement).toBe(outside);
  });

  it("closes a same-full-href notice back to the bell without pushing a duplicate history entry", async () => {
    state.rows = [row("/dashboard?view=apps#start")]; history.replaceState(null, "", "/dashboard?view=apps#start");
    await render(); await click(bell()); const push = vi.spyOn(history, "pushState"); const notice = query<HTMLButtonElement>("button.xm-notice-row");
    await act(async () => notice.focus()); await click(notice);
    expect(push).not.toHaveBeenCalled(); expect(document.querySelector("#milon-notification-panel")).toBeNull(); expect(document.activeElement).toBe(bell());
    expect(state.confirm).toHaveBeenCalledTimes(1); expect(state.confirm).toHaveBeenCalledWith("/dashboard?view=apps#start", "/dashboard?view=apps#start"); expect(state.mark).not.toHaveBeenCalled();
  });

  it("checks a button destination once and leaves the notice unread/panel open on denied navigation", async () => {
    state.rows = [row("/inventory?filter=low#stock", false)]; state.confirm.mockReturnValue(false);
    await render(); await click(bell()); await click(query("button.xm-notice-row"));
    expect(location.pathname).toBe("/dashboard"); expect(document.querySelector("#milon-notification-panel")).not.toBeNull(); expect(state.mark).not.toHaveBeenCalled();
    expect(state.confirm).toHaveBeenCalledTimes(1); expect(state.confirm).toHaveBeenCalledWith("/dashboard", "/inventory?filter=low#stock");
    state.confirm.mockReturnValue(true); await click(query("button.xm-notice-row"));
    expect(location.pathname + location.search + location.hash).toBe("/inventory?filter=low#stock"); expect(document.querySelector("#milon-notification-panel")).toBeNull(); expect(state.mark).toHaveBeenCalledTimes(1);
  });

  it("clears old HR detail on history navigation and does not dismiss a panel beneath another dialog", async () => {
    state.allowed.add("hrEmployees"); state.hrRows = [{ id: "hr-1", type: "advance_approved", title: "Synthetic HR notice", message: "Synthetic", isRead: true, createdAt: "2026-12-02T00:00:00Z" }];
    await render(); await visit("/inventory?tab=one"); await click(bell());
    const hr = [...document.querySelectorAll<HTMLButtonElement>("button.xm-notice-row")].find(node => node.textContent?.includes("Synthetic HR notice"))!;
    await click(hr); expect(document.querySelector('[aria-label="Synthetic HR detail"]')).not.toBeNull();
    await back(); expect(document.querySelector('[aria-label="Synthetic HR detail"]')).toBeNull(); expect(document.activeElement).not.toBe(bell());
    await click(bell()); const top = document.createElement("div"); top.setAttribute("role", "dialog"); top.tabIndex = -1; document.body.appendChild(top); await act(async () => top.focus());
    await escape(top); expect(document.querySelector("#milon-notification-panel")).not.toBeNull(); expect(document.activeElement).toBe(top);
  });

  it("keeps a notice with no destination as a read action and no navigation guard", async () => {
    state.rows = [row(null, false)]; await render(); await click(bell()); await click(query("button.xm-notice-row"));
    expect(state.mark).toHaveBeenCalledWith({ id: "notice-1" }); expect(state.confirm).not.toHaveBeenCalled(); expect(location.pathname).toBe("/dashboard");
  });
});
