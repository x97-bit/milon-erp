/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });
const state = vi.hoisted(() => ({
  admin: true, loading: false, allowed: new Set<string>(),
  confirm: vi.fn(() => true), approve: vi.fn(), warm: vi.fn(), logout: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: state.admin, isLoading: state.loading, canView: (permission: string) => state.allowed.has(permission) }) }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: state.logout, isPending: false }) }));
vi.mock("@/lib/navigationLeaveGuard", () => ({ confirmWorkspaceLeave: state.confirm, approveNextWorkspacePop: state.approve }));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: state.warm, prefetchRoutesWhenIdle: () => () => undefined }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/TrialBanner", () => ({ TrialBanner: () => null }));
vi.mock("@/components/launcher/WorkspaceStatusStrip", () => ({ WorkspaceStatusStrip: () => null }));
import { AppLayout } from "@/components/AppLayout";
import StoreAppLauncher from "@/pages/StoreAppLauncher";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { allNavItems, workspaceUtilityItems } from "@/config/storeNavigation";
import { trackWorkspaceHistory } from "@/lib/workspaceHistory";
import { useLocation } from "wouter";

let root: Root | undefined;
let container: HTMLDivElement;
function Routes() {
  const [route] = useLocation();
  return route === "/dashboard" ? h(StoreAppLauncher) : h("section", { "data-counter-page": route }, h("h1", null, route), route === "/new-sale" ? h("a", { href: "/dashboard" }, "Kiosk workspace exit") : null);
}
async function render() {
  if (!root) { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); }
  await act(async () => root!.render(h(ThemeProvider, { defaultTheme: "light", switchable: true }, h(AppLayout, null, h(Routes)))));
}
const href = () => location.pathname + location.search + location.hash;
const query = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector); expect(element, selector).not.toBeNull(); return element!;
};
async function click(element: Element, modifiers: MouseEventInit = {}) {
  const event = new MouseEvent("click", { button: 0, bubbles: true, cancelable: true, ...modifiers });
  await act(async () => element.dispatchEvent(event)); return event;
}
async function key(element: Element, key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
  await act(async () => element.dispatchEvent(event)); return event;
}
async function visit(path: string, replace = false) { await act(async () => history[replace ? "replaceState" : "pushState"](null, "", path)); }
async function traverse(action: "back" | "forward") {
  const done = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
  await act(async () => { history[action](); await done; });
}
async function typeSearch(value: string) {
  const input = query<HTMLInputElement>("#app-launcher-search");
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function category(value: string) {
  const select = query<HTMLSelectElement>("#launcher-category");
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network is forbidden in shell tests"); }));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  sessionStorage.clear(); localStorage.clear(); localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
  state.admin = true; state.loading = false; state.allowed = new Set(allNavItems.flatMap(item => item.permission ? [item.permission] : []));
  state.confirm.mockReset().mockReturnValue(true); state.approve.mockReset(); state.warm.mockClear();
  history.replaceState(null, "", "/dashboard");
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined; container?.remove(); document.body.innerHTML = "";
  localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("navigation audit shell fixes", () => {
  it("uses one native history for app Back, browser Back and Forward, preserving query/hash", async () => {
    await visit("/reports?tab=stock&source=inventory#totals", true); await render();
    await visit("/inventory?filter=available#list"); await visit("/sales?status=paid#recent");
    const length = history.length; const pushes = vi.spyOn(history, "pushState");
    const done = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    await act(async () => { query<HTMLButtonElement>('button[aria-label="Back to previous page"]').click(); await done; });
    expect(href()).toBe("/inventory?filter=available#list"); expect(history.length).toBe(length); expect(pushes).not.toHaveBeenCalled();
    expect(state.confirm).toHaveBeenCalledTimes(1); expect(state.confirm).toHaveBeenCalledWith("/sales?status=paid#recent", "/inventory?filter=available#list");
    expect(state.approve).toHaveBeenCalledTimes(1); expect(state.approve).toHaveBeenCalledWith("/sales?status=paid#recent", "/inventory?filter=available#list");
    await traverse("back"); expect(href()).toBe("/reports?tab=stock&source=inventory#totals");
    await traverse("forward"); expect(href()).toBe("/inventory?filter=available#list");
    await traverse("forward"); expect(href()).toBe("/sales?status=paid#recent");
  });

  it("falls to a replacing workspace entry only on direct entry, ignoring stale session history", async () => {
    sessionStorage.setItem("milon-store-navigation-history", JSON.stringify(["/admin", "/sales"]));
    await visit("/inventory?tab=stock#direct", true); await render();
    const length = history.length; const back = vi.spyOn(history, "back");
    await click(query('button[aria-label="Back to previous page"]'));
    expect(href()).toBe("/dashboard"); expect(history.length).toBe(length); expect(back).not.toHaveBeenCalled();
    expect(state.confirm).toHaveBeenCalledTimes(1); expect(state.confirm).toHaveBeenCalledWith("/inventory?tab=stock#direct", "/dashboard"); expect(state.approve).not.toHaveBeenCalled();
  });

  it("does not touch history on denied programmatic Back, and respects a replacing legacy redirect", async () => {
    await render(); await visit("/stats?tab=stock"); await visit("/reports?tab=stock#legacy", true); await visit("/inventory");
    state.confirm.mockReturnValue(false); const back = vi.spyOn(history, "back");
    await click(query('button[aria-label="Back to previous page"]'));
    expect(href()).toBe("/inventory"); expect(back).not.toHaveBeenCalled(); expect(state.approve).not.toHaveBeenCalled();
    expect(state.confirm).toHaveBeenCalledWith("/inventory", "/reports?tab=stock#legacy");
  });

  it("records native hash changes and preserves other history-state contracts", async () => {
    history.replaceState({ unrelated: "kept" }, "", "/reports?tab=stock#first");
    const tracker = trackWorkspaceHistory();
    expect(history.state.unrelated).toBe("kept");
    await visit("/inventory?filter=x#one");
    expect(tracker.previousHref()).toBe("/reports?tab=stock#first");
    await traverse("back"); expect(tracker.previousHref()).toBeNull();
    await traverse("forward"); expect(tracker.previousHref()).toBe("/reports?tab=stock#first");
    tracker.dispose();
  });

  it("coexists with the parent's state-only capture tags and truncates Forward after a new branch", async () => {
    const guard = await vi.importActual<typeof import("@/lib/navigationLeaveGuard")>("@/lib/navigationLeaveGuard");
    const uninstall = guard.installWorkspaceLeaveGuard();
    const tracker = trackWorkspaceHistory();
    await visit("/reports?tab=stock#first"); await visit("/inventory#second");
    expect(tracker.previousHref()).toBe("/reports?tab=stock#first");
    await traverse("back"); expect(tracker.previousHref()).toBe("/dashboard");
    await visit("/sales?status=paid#new"); expect(tracker.previousHref()).toBe("/reports?tab=stock#first");
    await traverse("back"); expect(href()).toBe("/reports?tab=stock#first");
    await traverse("forward"); expect(href()).toBe("/sales?status=paid#new");
    tracker.dispose(); uninstall();
  });

  it("keeps native hash-only entries and their exact previous URL", async () => {
    await visit("/reports?tab=stock#first", true);
    const tracker = trackWorkspaceHistory();
    const done = new Promise<void>(resolve => window.addEventListener("hashchange", () => resolve(), { once: true }));
    await act(async () => { location.hash = "second"; await done; });
    expect(tracker.previousHref()).toBe("/reports?tab=stock#first");
    await traverse("back"); expect(href()).toBe("/reports?tab=stock#first"); expect(tracker.previousHref()).toBeNull();
    await traverse("forward"); expect(href()).toBe("/reports?tab=stock#second"); expect(tracker.previousHref()).toBe("/reports?tab=stock#first");
    tracker.dispose();
  });

  it("debounces a repeated Back before issuing confirmation or a second native traversal", async () => {
    await render(); await visit("/inventory"); await visit("/sales");
    const button = query<HTMLButtonElement>('button[aria-label="Back to previous page"]');
    const back = vi.spyOn(history, "back").mockImplementation(() => undefined);
    await act(async () => { button.click(); button.click(); });
    expect(back).toHaveBeenCalledTimes(1); expect(state.confirm).toHaveBeenCalledTimes(1); expect(state.approve).toHaveBeenCalledTimes(1);
  });

  it("keeps search and focus in the open apps dialog; ignores prevented, IME and unrelated editor keys", async () => {
    await render(); await typeSearch("inventory");
    await click(query('button[aria-label="Open all apps"]'));
    const dialog = query('[role="dialog"]'); const focused = document.activeElement;
    await key(dialog, "k", { ctrlKey: true }); await key(dialog, "2", { metaKey: true });
    expect(href()).toBe("/dashboard"); expect(document.activeElement).toBe(focused); expect(query<HTMLInputElement>("#app-launcher-search").value).toBe("inventory");
    await key(dialog, "Escape");
    expect(query<HTMLInputElement>("#app-launcher-search").value).toBe("inventory");
    expect(document.activeElement).toBe(query('button[aria-label="Open all apps"]'));
    const editor = document.createElement("textarea"); document.body.appendChild(editor); await act(async () => editor.focus());
    await key(editor, "2", { ctrlKey: true }); expect(href()).toBe("/dashboard");
    const input = query<HTMLInputElement>("#app-launcher-search"); await act(async () => input.focus());
    await key(input, "2", { ctrlKey: true, isComposing: true }); expect(href()).toBe("/dashboard");
    const prevent = (event: Event) => event.preventDefault(); input.addEventListener("keydown", prevent);
    await key(input, "2", { ctrlKey: true }); expect(href()).toBe("/dashboard"); input.removeEventListener("keydown", prevent);
    expect(state.confirm).not.toHaveBeenCalled();
  });

  it("uses unique advertised shortcuts including zero, with stable permission filtering", async () => {
    const shortcuts = allNavItems.flatMap(item => item.shortcut ? [item.shortcut] : []);
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
    expect(allNavItems.find(item => item.href === "/purchases")?.shortcut).toBeUndefined();
    await render();
    expect(query('a.launcher-tile[href="/settings"]').getAttribute("aria-keyshortcuts")).toBe("Control+0 Meta+0");
    await key(query("#app-launcher-search"), "0", { metaKey: true }); expect(href()).toBe("/settings");
    expect(state.confirm).toHaveBeenCalledTimes(1); expect(state.confirm).toHaveBeenCalledWith("/dashboard", "/settings");
    await traverse("back"); state.admin = false; state.allowed = new Set(["purchases"]); await render(); state.confirm.mockClear();
    await key(query("#app-launcher-search"), "2", { ctrlKey: true }); expect(href()).toBe("/dashboard"); expect(state.confirm).not.toHaveBeenCalled();
  });

  it("matches every declared Ctrl/Cmd shortcut and rejects alt/repeat/composition combinations", async () => {
    await render(); state.confirm.mockReturnValue(false);
    const input = query("#app-launcher-search");
    for (const item of allNavItems.filter(item => item.shortcut)) {
      for (const modifiers of [{ ctrlKey: true }, { metaKey: true }]) {
        state.confirm.mockClear(); const event = await key(input, item.shortcut!, modifiers);
        expect(event.defaultPrevented).toBe(true); expect(state.confirm).toHaveBeenCalledTimes(1);
        expect(state.confirm).toHaveBeenCalledWith("/dashboard", item.href); expect(href()).toBe("/dashboard");
      }
    }
    state.confirm.mockClear();
    for (const modifiers of [{ ctrlKey: true, altKey: true }, { ctrlKey: true, repeat: true }, { metaKey: true, isComposing: true }, { ctrlKey: true, shiftKey: true }]) await key(input, "2", modifiers);
    expect(state.confirm).not.toHaveBeenCalled();
  });

  it("preserves native modifier and cancelled links without synthetic navigation or guard duplication", async () => {
    await render(); await typeSearch("inventory");
    const tile = query('a.launcher-tile[href="/inventory"]');
    const modified = await click(tile, { ctrlKey: true }); expect(modified.defaultPrevented).toBe(false); expect(href()).toBe("/dashboard");
    const brand = query('a.pearl-brand'); const modifiedBrand = await click(brand, { metaKey: true }); expect(modifiedBrand.defaultPrevented).toBe(false);
    await click(query('button[aria-label="Open all apps"]')); const dialog = query('[role="dialog"]');
    const modifiedDrawer = await click(dialog.querySelector('a[href="/inventory"]')!, { shiftKey: true });
    expect(modifiedDrawer.defaultPrevented).toBe(false); expect(query('[role="dialog"]')).toBe(dialog); expect(href()).toBe("/dashboard");
    const prevent = (event: Event) => event.preventDefault(); document.addEventListener("click", prevent, true);
    await click(dialog.querySelector('a[href="/inventory"]')!); document.removeEventListener("click", prevent, true);
    expect(query('[role="dialog"]')).toBe(dialog); expect(href()).toBe("/dashboard"); expect(state.confirm).not.toHaveBeenCalled();
  });

  it("restores the tile, query and category after native Back and kiosk exit, without adding exits behind POS", async () => {
    await render(); await category("daily"); await typeSearch("inventory");
    vi.stubGlobal("scrollX", 0); vi.stubGlobal("scrollY", 240);
    await click(query('a.launcher-tile[href="/inventory"]')); expect(href()).toBe("/inventory"); await traverse("back");
    expect(query<HTMLInputElement>("#app-launcher-search").value).toBe("inventory"); expect(query<HTMLSelectElement>("#launcher-category").value).toBe("daily");
    expect(document.activeElement).toBe(query('a.launcher-tile[href="/inventory"]'));
    expect(window.scrollTo).toHaveBeenCalledWith(0, 240);
    await typeSearch("new sale"); await click(query('a.launcher-tile[href="/new-sale"]'));
    expect(document.querySelector('button[aria-label="Back to previous page"]')).toBeNull(); expect(document.querySelector("nav.xm-dock")).toBeNull();
    await click(query('a[href="/dashboard"][data-xm-brand="platform"]'));
    expect(query<HTMLInputElement>("#app-launcher-search").value).toBe("new sale"); expect(document.activeElement).toBe(query('a.launcher-tile[href="/new-sale"]'));
    await traverse("back"); expect(href()).toBe("/new-sale"); await traverse("forward");
    expect(query<HTMLInputElement>("#app-launcher-search").value).toBe("new sale"); expect(document.activeElement).toBe(query('a.launcher-tile[href="/new-sale"]'));
  });

  it("does not return drawer focus to old chrome after accepted navigation, but preserves dismissal focus", async () => {
    await render(); await typeSearch("inventory"); await click(query('a.launcher-tile[href="/inventory"]'));
    await click(query('button[aria-label="Open all apps"]'));
    await click(query('[role="dialog"] a[href="/sales"]'));
    expect(href()).toBe("/sales"); expect(document.activeElement).not.toBe(query('button[aria-label="Open all apps"]'));
    await click(query('button[aria-label="Open all apps"]')); await key(query('[role="dialog"]'), "Escape");
    expect(document.activeElement).toBe(query('button[aria-label="Open all apps"]'));
  });

  it("falls back to visible search for a revoked opener and exposes utilities only to matching roles", async () => {
    await render(); await typeSearch("inventory"); await click(query('a.launcher-tile[href="/inventory"]'));
    state.admin = false; state.allowed = new Set(["sales"]); await traverse("back");
    expect(query<HTMLInputElement>("#app-launcher-search").value).toBe("inventory"); expect(document.activeElement).toBe(query("#app-launcher-search"));
    await typeSearch("profile"); expect(query('a.launcher-tile[href="/profile"]').getAttribute("aria-label")).toBe("Profile");
    await typeSearch("audit"); expect(document.querySelector('a.launcher-tile[href="/admin/audit-log"]')).toBeNull();
    await click(query('button[aria-label="Open all apps"]'));
    const utilities = query('nav[aria-label="Account and store tools"]');
    expect([...utilities.querySelectorAll("a")].map(a => a.getAttribute("href"))).toEqual(["/profile"]);
    await key(query('[role="dialog"]'), "Escape"); state.admin = true; await render();
    await click(query('button[aria-label="Open all apps"]'));
    expect([...query('nav[aria-label="Account and store tools"]').querySelectorAll("a")].map(a => a.getAttribute("href"))).toEqual(workspaceUtilityItems.map(item => item.href));
    expect(document.querySelector('a[href="/admin"]')).toBeNull();
  });
});
