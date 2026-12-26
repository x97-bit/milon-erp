/* @vitest-environment jsdom */
/**
 * RC2 offline behavioral evidence, complementary to (not a replacement for)
 * launcherIosArtworkContract.test.ts's historical exact-byte approvals.
 *
 * Executed production paths: App -> StoreAccessBoundary -> AppLayout ->
 * StoreAppLauncher/usePermissions -> real Wouter links -> ProtectedRoute.
 * NewSale and SalesForm also execute for POS launch/confirmed exit. Only the
 * transport responses, unrelated destination bodies, and remote data adapters
 * are synthetic. No guard, permission hook, selection code, or router is mocked.
 * JSDOM is not browser/paint acceptance and this does not authorize repinning.
 */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  permissions: {} as Record<string, unknown> | undefined,
  loading: false,
  error: false,
  audience: "employee" as "employee" | "owner",
  actor: "rc2-employee-a",
  store: "rc2-store-a",
  subscriptionRead: undefined as undefined | (() => Promise<unknown>),
  permissionsRead: undefined as undefined | (() => Promise<unknown>),
  fetch: vi.fn(() => { throw new Error("RC2 lab forbids network"); }),
  logout: vi.fn(),
  write: vi.fn(() => { throw new Error("RC2 launch lab must not write business data"); }),
  retry: vi.fn(async () => undefined),
  subscriptionCalls: vi.fn(),
  permissionCalls: vi.fn(),
}));

vi.mock("@/lib/trpc", () => ({ trpc: {
  permissions: { get: { useQuery: () => ({ data: fixture.permissions, isLoading: fixture.loading, isError: fixture.error, refetch: fixture.retry }) } },
  useUtils: () => transport,
  inventory: { listAvailable: { useQuery: () => ({ data: [stock], isLoading: false, isFetching: false, isError: false, refetch: fixture.retry }) } },
  cashRegister: { salesGate: { useQuery: () => ({ data: { state: "open", openedBy: "RC2 fixture", openedAt: "2026-12-01T08:00:00Z" }, isLoading: false, isError: false, refetch: fixture.retry }) } },
  debts: { accountOptions: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false }) } },
  delivery: {
    listCompanies: { useQuery: () => ({ data: [], refetch: fixture.retry }) },
    createCompany: { useMutation: () => ({ mutate: fixture.write, isPending: false }) },
  },
} }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: fixture.logout, isPending: false }) }));
vi.mock("@/hooks/useSalesStore", () => ({ useSalesStore: () => ({ addEntryAsync: fixture.write }) }));
vi.mock("@/hooks/useBusinessSettings", () => ({ useBusinessSettings: () => ({ settings: { storeNumber: "RC2-000" } }) }));
vi.mock("@/components/TrialBanner", () => ({ TrialBanner: () => null }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/GlobalPrefetcher", () => ({ GlobalPrefetcher: () => null }));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/lib/scanSounds", () => ({ playSuccessSound: () => {}, playErrorSound: () => {}, playInfoSound: () => {} }));
// Distinct inert bodies make actual route/guard outcomes observable. POS is real.
vi.mock("@/pages/Home", () => ({ default: () => h("section", { "data-rc2-destination": "sales", "data-counter-page": "sales" }, "Synthetic sales body") }));
vi.mock("@/pages/Inventory", () => ({ default: () => h("section", { "data-rc2-destination": "inventory", "data-counter-page": "inventory" }, "Synthetic inventory body") }));
vi.mock("@/pages/CashRegister", () => ({ default: () => h("section", { "data-rc2-destination": "cash-register", "data-counter-page": "cash-register" }, "Synthetic till body") }));
vi.mock("@/pages/Accounting", () => ({ default: () => h("section", { "data-rc2-destination": "accounting", "data-counter-page": "accounting" }, "Synthetic accounting body") }));
vi.mock("@/pages/AccountStatements", () => ({ default: () => h("section", { "data-rc2-destination": "account-statements", "data-counter-page": "account-statements" }, "Synthetic statements body") }));
vi.mock("@/pages/MigrateData", () => ({ default: () => h("section", { "data-rc2-destination": "migrate", "data-counter-page": "migrate" }, "Synthetic owner tool") }));
vi.mock("@/pages/AuditLogViewer", () => ({ default: () => h("section", { "data-rc2-destination": "audit-log", "data-counter-page": "audit-log" }, "Synthetic owner log") }));
vi.mock("@/pages/Profile", () => ({ default: () => h("section", { "data-rc2-destination": "profile", "data-counter-page": "profile" }, "Synthetic profile body") }));

import App from "@/App";
import { clearWorkspaceLeaveGuards, installWorkspaceLeaveGuard, registerWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { isStoreAccessInterrupted, storeAccessTicket } from "@/lib/storeAccessGate";
import { publishSessionChange } from "@/lib/sessionEvents";
import { workspacePinKey } from "@/components/WorkspacePins";

const stock = { id: "RC2-SYNTHETIC-STOCK", name: "RC2 synthetic charger", productType: "accessory", imei: null, color: null, storage: null, quantity: 5, reservedQuantity: 1, salePriceDinar: 25000, purchasePriceDinar: 15000, totalCostDinar: 18000, barcode: "RC2-6900001", model: null };
const subscription = () => ({ status: "active", reason: null, endDate: null, storeName: "RC2 synthetic store", actorId: fixture.actor, storeId: fixture.store, audience: fixture.audience, expiryOrigin: "unknown" });
const transport = {
  client: {
    users: { me: { query: async () => ({ openId: fixture.actor, storeId: fixture.store }) }, checkSubscription: { query: async () => { fixture.subscriptionCalls(); return fixture.subscriptionRead ? fixture.subscriptionRead() : subscription(); } } },
    permissions: { get: { query: async () => { fixture.permissionCalls(); return fixture.permissionsRead ? fixture.permissionsRead() : fixture.permissions; } } },
  },
  users: { checkSubscription: { setData: vi.fn() } },
  permissions: { get: { setData: vi.fn() } },
};
let root: Root | undefined;
let host: HTMLDivElement;
let client: QueryClient;
let uninstallLeave: () => void;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function settle() {
  // AppLayout and destination chunks are independently local-lazy. No clock or
  // network is advanced to make an authorization/navigation assertion pass.
  for (let depth = 0; depth < 3; depth++) await act(async () => { await vi.dynamicImportSettled(); });
}
async function render() {
  if (!root) {
    host = document.createElement("div"); document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => { root!.render(h(QueryClientProvider, { client }, h(App))); });
  await settle();
}
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
function node<T extends HTMLElement = HTMLElement>(selector: string): T {
  const value = q<T>(selector);
  expect(value, `Missing real DOM: ${selector}`).not.toBeNull();
  return value!;
}
const tilePaths = () => [...document.querySelectorAll<HTMLAnchorElement>("a.launcher-tile")].map(a => a.getAttribute("href"));
const tile = (href: string) => node<HTMLAnchorElement>(`a.launcher-tile[href="${href}"]`);
const search = () => node<HTMLInputElement>("#app-launcher-search");
async function click(target: HTMLElement, options: MouseEventInit = {}) {
  await act(async () => { target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...options })); });
  await settle();
}
async function key(target: EventTarget, value: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...options });
  await act(async () => { target.dispatchEvent(event); });
  await settle();
  return event;
}
async function change(selector: string, value: string) {
  const input = node<HTMLInputElement | HTMLSelectElement>(selector);
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
  await settle();
}
async function navigate(href: string) {
  await act(async () => { history.pushState(null, "", href); });
  await settle();
}
function button(prefix: string, scope: ParentNode = document) {
  const value = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim().startsWith(prefix));
  expect(value, `Missing button ${prefix}`).toBeTruthy();
  return value!;
}
function assertInterrupted(work: () => unknown) {
  let thrown: unknown;
  try { work(); } catch (error) { thrown = error; }
  expect(isStoreAccessInterrupted(thrown)).toBe(true);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fixture.fetch);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(window, "confirm").mockReturnValue(false);
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" || query === "(pointer:fine)", media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // Prevent background route-code warming, not explicit user navigation. All
  // route modules used by this file are local; fetch remains an audited trap.
  Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  fixture.permissions = {}; fixture.loading = false; fixture.error = false;
  fixture.audience = "employee"; fixture.actor = "rc2-employee-a"; fixture.store = "rc2-store-a";
  fixture.subscriptionRead = undefined; fixture.permissionsRead = undefined;
  sessionStorage.clear(); localStorage.clear(); clearWorkspaceLeaveGuards();
  localStorage.setItem("milon-workspace-locale", "en");
  localStorage.setItem("theme", "light");
  sessionStorage.setItem("authOpenId", fixture.actor);
  sessionStorage.setItem("authRole", "user");
  sessionStorage.setItem("currentStoreId", fixture.store);
  sessionStorage.setItem("authDisplayName", "RC2 synthetic operator");
  history.replaceState(null, "", "/dashboard");
  uninstallLeave = installWorkspaceLeaveGuard();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(async () => {
  try {
    await act(async () => { root?.unmount(); });
    expect(fixture.fetch).not.toHaveBeenCalled();
    expect(fixture.write).not.toHaveBeenCalled();
    expect(fixture.logout).not.toHaveBeenCalled();
  } finally {
    root = undefined; host?.remove(); client.clear(); uninstallLeave(); clearWorkspaceLeaveGuards();
    sessionStorage.clear(); localStorage.clear();
    document.body.className = ""; document.documentElement.className = "";
    delete (navigator as Navigator & { connection?: unknown }).connection;
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
});

describe("RC2 launcher behavioral lab — real authorization, scope and launchability", () => {
  it("does not mount the launcher or trust forged owner hints before subscription identity and grants are verified", async () => {
    const held = deferred<unknown>();
    fixture.subscriptionRead = () => held.promise;
    fixture.permissions = { salesView: true };
    sessionStorage.setItem("authRole", "store_admin");
    sessionStorage.setItem("authOpenId", "forged-owner");
    await render();
    expect(q(".launcher-container")).toBeNull();
    expect(q(".pearl-topbar")).toBeNull();
    expect(q("[data-launcher-route-pending]")).not.toBeNull();
    assertInterrupted(() => storeAccessTicket("inventory.listAvailable"));
    expect(fixture.permissionCalls).not.toHaveBeenCalled();
    await act(async () => { held.resolve(subscription()); }); await settle();
    expect(tilePaths()).toEqual(["/sales", "/delivery", "/attendance", "/support"]);
    expect(sessionStorage.getItem("authRole")).toBe("user");
    expect(sessionStorage.getItem("authOpenId")).toBe("rc2-employee-a");
    expect(fixture.permissionCalls).toHaveBeenCalledTimes(1);
    expect(() => storeAccessTicket("inventory.listAvailable")()).not.toThrow();
  });

  it("keeps employee discovery closed while direct grant verification is pending or fails", async () => {
    const held = deferred<unknown>();
    fixture.permissions = { salesView: true, salesAdd: true }; // tempting stale observer data
    fixture.permissionsRead = () => held.promise;
    await render();
    expect(q(".launcher-container")).toBeNull();
    assertInterrupted(() => storeAccessTicket("sales.list"));
    await act(async () => { held.reject(new Error("Synthetic permission verification failure")); }); await settle();
    expect(q("[data-launcher-route-blocked] [role=alert]")?.textContent).toContain("verify your permissions");
    expect(q(".pearl-topbar")).toBeNull();
    assertInterrupted(() => storeAccessTicket("sales.list"));
    fixture.permissionsRead = undefined;
    await click(button("Try again"));
    expect(tilePaths()).toEqual(["/new-sale", "/sales", "/delivery", "/attendance", "/support"]);
  });

  it.each([
    ["no grant", {}, ["/attendance", "/support"]],
    ["sale creation only", { salesAdd: true }, ["/new-sale", "/attendance", "/support"]],
    ["sales read only", { salesView: true }, ["/sales", "/delivery", "/attendance", "/support"]],
    ["till operator only", { cashRegisterOperate: true }, ["/cash-register", "/attendance", "/support"]],
    ["accounting reader", { accountingView: true }, ["/cash-register", "/accounting", "/account-statements", "/attendance", "/support"]],
    ["maintenance reader", { maintenanceView: true }, ["/maintenance", "/warranties", "/attendance", "/support"]],
    ["unrelated users grant", { usersView: true }, ["/attendance", "/support"]],
  ] as const)("renders real permission-filtered tiles and customization for %s", async (_name, grants, expected) => {
    fixture.permissions = { ...grants };
    await render();
    expect(tilePaths()).toEqual(expected);
    expect(new Set(tilePaths()).size).toBe(tilePaths().length);
    expect(q('a.launcher-tile[href="/dashboard"]')).toBeNull();
    await click(button("Customize"));
    expect([...document.querySelectorAll("[data-pin]")].map(item => item.getAttribute("data-pin"))).toEqual(expected);
    expect(q('[data-pin="/migrate"]')).toBeNull();
    await click(node<HTMLButtonElement>('.studio-editor button[aria-label="Close"]'));
  });

  it("confirmed owner scope, not stored role or employee query success, enables owner utilities", async () => {
    fixture.audience = "owner";
    fixture.permissions = undefined; fixture.error = true;
    await render();
    expect(tilePaths()).toEqual(["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery", "/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal", "/maintenance", "/warranties", "/hr", "/loyalty", "/reports", "/settings", "/trash", "/support"]);
    expect(fixture.permissionCalls).not.toHaveBeenCalled();
    await change("#app-launcher-search", "Migrate data");
    expect(tilePaths()).toEqual(["/migrate"]);
    await key(search(), "Enter");
    expect(location.pathname).toBe("/migrate");
    expect(q('[data-rc2-destination="migrate"]')).not.toBeNull();
  });

  it.each(["/migrate", "/admin/audit-log", "/new-sale", "/accounting"])("rejects employee direct URL %s with no matching grant and no destination mount", async path => {
    fixture.permissions = { salesView: true };
    history.replaceState(null, "", path);
    await render();
    expect(location.pathname).toBe("/dashboard");
    expect(q("[data-rc2-destination]")).toBeNull();
    expect(q('[data-testid="pos-screen"]')).toBeNull();
    expect(tilePaths()).toEqual(["/sales", "/delivery", "/attendance", "/support"]);
  });

  it("launches a till operator but does not thereby grant accounting or statements", async () => {
    fixture.permissions = { cashRegisterOperate: true };
    await render(); await click(tile("/cash-register"));
    expect(location.pathname).toBe("/cash-register");
    expect(q('[data-rc2-destination="cash-register"]')).not.toBeNull();
    expect(q('.tp-shortcuts a[href="/accounting"]')).toBeNull();
    await navigate("/account-statements");
    expect(location.pathname).toBe("/dashboard");
    expect(q('[data-rc2-destination="account-statements"]')).toBeNull();
  });

  it("search and suggestions stay category-scoped, including a no-match Enter and revoked-category fallback", async () => {
    fixture.permissions = { accountingView: true, salesView: true, suppliersView: true };
    await render();
    await change("#launcher-category", "finance");
    expect(tilePaths()).toEqual(["/cash-register", "/accounting", "/account-statements"]);
    await change("#app-launcher-search", "Suppliers");
    expect(tilePaths()).toEqual([]);
    expect(q('[role="option"][aria-label="Suppliers"]')).toBeNull();
    expect((await key(search(), "Enter")).defaultPrevented).toBe(false);
    expect(location.pathname).toBe("/dashboard");
    fixture.permissions = { salesView: true, suppliersView: true };
    await render();
    expect(node<HTMLSelectElement>("#launcher-category").value).toBe("all");
    expect(search().value).toBe("Suppliers");
    expect(tilePaths()).toEqual(["/suppliers"]);
    expect(q('#launcher-category option[value="finance"]')).toBeNull();
  });

  it("local search arrow selection opens the selected real route rather than an alias or first match", async () => {
    fixture.permissions = { salesView: true, salesAdd: true };
    await render(); await change("#app-launcher-search", "sale");
    expect(tilePaths()).toEqual(["/new-sale", "/sales"]);
    await key(search(), "ArrowDown");
    expect(search().getAttribute("aria-activedescendant")).toBe("launcher-option-sales");
    // Exact starts-with Sales outranks the word-prefix New sale.
    expect(q('[role="option"][aria-selected="true"]')?.getAttribute("aria-label")).toBe("Sales");
    await key(search(), "Enter");
    expect(location.pathname).toBe("/sales");
    expect(q('[data-rc2-destination="sales"]')).not.toBeNull();
  });

  it("favorites cannot revive revoked, duplicate, owner-only, or other-account paths", async () => {
    fixture.permissions = { salesView: true, inventoryView: true };
    const keyA = workspacePinKey()!;
    sessionStorage.setItem(keyA, JSON.stringify(["/settings", "/inventory", "/sales", "/sales", "/migrate"]));
    sessionStorage.setItem('xm-workspace-pins-v1:["rc2-store-b","rc2-employee-b"]', JSON.stringify(["/support"]));
    await render();
    expect([...node('[data-launcher-group="favorites"]').querySelectorAll("a")].map(a => a.getAttribute("href"))).toEqual(["/inventory", "/sales"]);
    expect(tilePaths()).toEqual(["/inventory", "/sales", "/delivery", "/attendance", "/support"]);
    fixture.permissions = { salesView: true };
    await render();
    expect(tilePaths()).toEqual(["/sales", "/delivery", "/attendance", "/support"]);
    await change("#app-launcher-search", "Inventory");
    expect(tilePaths()).toEqual([]);
    expect(q("#launcher-suggestions")).toBeNull();
    await key(search(), "Enter");
    expect(location.pathname).toBe("/dashboard");
    fixture.actor = "rc2-employee-b"; fixture.store = "rc2-store-b";
    await act(async () => { publishSessionChange(); }); await settle();
    expect(sessionStorage.getItem("authOpenId")).toBe("rc2-employee-b");
    expect(search().value).toBe("");
    expect([...node('[data-launcher-group="favorites"]').querySelectorAll("a")].map(a => a.getAttribute("href"))).toEqual(["/support"]);
    expect(sessionStorage.getItem(keyA)).toContain("/inventory"); // preference not rewritten as authority
  });

  it("real shortcut guards refuse editors, modal overlays, composition, repeats and cancelled keys", async () => {
    fixture.permissions = { inventoryView: true };
    await render();
    const editor = document.createElement("textarea"); document.body.append(editor);
    await key(editor, "3", { ctrlKey: true });
    const overlay = document.createElement("div"); overlay.setAttribute("role", "dialog"); document.body.append(overlay);
    await key(search(), "3", { ctrlKey: true }); overlay.remove();
    for (const options of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }, { altKey: true }, { shiftKey: true }]) {
      const event = await key(search(), "3", { ctrlKey: true, ...options });
      expect(event.defaultPrevented).toBe(false);
    }
    search().addEventListener("keydown", e => e.preventDefault(), { once: true });
    await key(search(), "3", { ctrlKey: true });
    expect(location.pathname).toBe("/dashboard");
    const event = await key(search(), "3", { ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(location.pathname).toBe("/inventory");
    expect(q('[data-rc2-destination="inventory"]')).not.toBeNull(); editor.remove();
  });

  it("real leave guards veto tile clicks and unique-match Enter before history changes, then allow consent", async () => {
    fixture.permissions = { inventoryView: true };
    await render();
    const remove = registerWorkspaceLeaveGuard("RC2 synthetic dirty draft");
    const push = vi.spyOn(history, "pushState");
    await click(tile("/inventory"));
    expect(location.pathname).toBe("/dashboard"); expect(push).not.toHaveBeenCalled();
    await change("#app-launcher-search", "warehouse");
    expect(tilePaths()).toEqual(["/inventory"]);
    await key(search(), "Enter");
    expect(location.pathname).toBe("/dashboard"); expect(push).not.toHaveBeenCalled();
    expect(window.confirm).toHaveBeenCalledTimes(2);
    vi.mocked(window.confirm).mockReturnValue(true);
    await key(search(), "Enter");
    expect(location.pathname).toBe("/inventory"); expect(push).toHaveBeenCalledTimes(1);
    expect(q('[data-rc2-destination="inventory"]')).not.toBeNull(); remove();
  });

  it("a rendered but newly revoked tile cannot bypass the real destination guard", async () => {
    fixture.permissions = { salesView: true, inventoryView: true };
    await render(); const stale = tile("/sales");
    fixture.permissions = { inventoryView: true }; // revoke before the next render
    await click(stale);
    expect(location.pathname).toBe("/dashboard");
    expect(q('[data-rc2-destination="sales"]')).toBeNull();
    expect(tilePaths()).toEqual(["/inventory", "/attendance", "/support"]);
  });

  it("permission loading/error after launch never mounts a destination, and successful retry reopens only the allowed body", async () => {
    fixture.permissions = { salesView: true };
    await render(); fixture.loading = true;
    await click(tile("/sales"));
    expect(location.pathname).toBe("/sales");
    expect(q("#milon-workspace-content [data-launcher-route-pending]")).not.toBeNull();
    expect(q('[data-rc2-destination="sales"]')).toBeNull();
    fixture.loading = false; fixture.error = true;
    await render();
    expect(q("#milon-workspace-content [data-launcher-route-blocked]")).not.toBeNull();
    expect(q('[data-rc2-destination="sales"]')).toBeNull();
    await click(button("Try again")); expect(fixture.retry).toHaveBeenCalledTimes(1);
    fixture.error = false; await render();
    expect(q('[data-rc2-destination="sales"]')).not.toBeNull();
  });

  it("disconnect closes request scope and detaches private launcher DOM; revalidation drops revoked pins and invalidates old tickets", async () => {
    fixture.permissions = { salesView: true, inventoryView: true };
    sessionStorage.setItem(workspacePinKey()!, JSON.stringify(["/inventory"]));
    await render(); const oldTile = tile("/inventory");
    const oldTicket = storeAccessTicket("inventory.listAvailable");
    await act(async () => { window.dispatchEvent(new Event("offline")); }); await settle();
    expect(oldTile.isConnected).toBe(false);
    expect(q(".launcher-container")).toBeNull();
    assertInterrupted(oldTicket);
    assertInterrupted(() => storeAccessTicket("inventory.listAvailable"));
    fixture.permissions = { salesView: true };
    await act(async () => { window.dispatchEvent(new Event("online")); }); await settle();
    expect(tilePaths()).toEqual(["/sales", "/delivery", "/attendance", "/support"]);
    expect(q('[data-launcher-group="favorites"]')).toBeNull();
    expect(oldTile.isConnected).toBe(false);
    assertInterrupted(oldTicket);
    expect(() => storeAccessTicket("sales.list")()).not.toThrow();
  });

  it("a late previous-account subscription cannot overwrite a newer session's identity or pins", async () => {
    const old = deferred<unknown>(); const firstAccount = subscription();
    fixture.subscriptionRead = () => old.promise;
    await render();
    fixture.actor = "rc2-employee-b"; fixture.store = "rc2-store-b";
    fixture.permissions = { inventoryView: true };
    fixture.subscriptionRead = undefined;
    await act(async () => { publishSessionChange(); }); await settle();
    expect(tilePaths()).toEqual(["/inventory", "/attendance", "/support"]);
    expect(sessionStorage.getItem("authOpenId")).toBe("rc2-employee-b");
    await act(async () => { old.resolve({ ...firstAccount, audience: "owner" }); }); await settle();
    expect(sessionStorage.getItem("authOpenId")).toBe("rc2-employee-b");
    expect(sessionStorage.getItem("authRole")).toBe("user");
    expect(tilePaths()).toEqual(["/inventory", "/attendance", "/support"]);
    expect(fixture.permissionCalls).toHaveBeenCalledTimes(1);
  });

  it("launches real NewSale with salesAdd only, keeps unsaved POS behind its own confirmation, and restores launcher selection", async () => {
    fixture.permissions = { salesAdd: true };
    await render();
    await change("#launcher-category", "daily");
    await change("#app-launcher-search", "POS");
    expect(tilePaths()).toEqual(["/new-sale"]);
    await key(search(), "Enter");
    expect(location.pathname).toBe("/new-sale");
    expect(q('[data-testid="pos-screen"]')).not.toBeNull();
    expect(q('[data-testid="pos-store-number"]')?.textContent).toContain("RC2-000");
    expect(q(".xm-page-return")).toBeNull();
    expect(node(".pearl-topbar").hasAttribute("inert")).toBe(true);
    await change("#pos-q", stock.barcode);
    await key(node("#pos-q"), "Enter");
    expect(document.querySelectorAll("tr[data-pos-line]")).toHaveLength(1);
    await click(node(".bb-exit"));
    const prompt = node('[data-testid="pos-confirm-dialog"]');
    expect(location.pathname).toBe("/new-sale");
    await click(button("No", prompt));
    expect(location.pathname).toBe("/new-sale");
    expect(document.querySelectorAll("tr[data-pos-line]")).toHaveLength(1);
    await click(node(".bb-exit"));
    await click(button("Yes, leave", node('[data-testid="pos-confirm-dialog"]')));
    expect(location.pathname).toBe("/dashboard");
    expect(q('[data-testid="pos-screen"]')).toBeNull();
    expect(search().value).toBe("POS");
    expect(node<HTMLSelectElement>("#launcher-category").value).toBe("daily");
    expect(tilePaths()).toEqual(["/new-sale"]);
    expect(document.activeElement).toBe(tile("/new-sale"));
    expect(window.confirm).not.toHaveBeenCalled();
  });
});
