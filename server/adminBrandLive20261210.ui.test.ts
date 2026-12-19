/* @vitest-environment jsdom */
/** Localized QA only: real route guard, layout, locale, launcher, React Query and tRPC;
 * only terminal transport and layout-less jsdom chart rendering are substituted.
 * No database imports, credentials, HTTP backend, or production actions. */
import * as React from "react";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { TRPCClientError } from "@trpc/client";
import { Router, useLocation } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trpc } from "@/lib/trpc";
import { SuperAdminRoute } from "@/components/SuperAdminRoute";
import { SuperAdminLayout, adminNavItems, isAdminNavActive } from "@/components/SuperAdminLayout";
import { AdminApps } from "@/components/super-admin/b3/AdminApps";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { publishSessionChange } from "@/lib/sessionEvents";
vi.mock("recharts", async () => {
  const r = await import("react");
  const wrapper = ({ children }: { children: React.ReactNode }) => r.createElement("div", null, children);
  return { ResponsiveContainer: wrapper, AreaChart: wrapper, BarChart: wrapper, Area: () => null, Bar: () => null, XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null };
});
import SuperAdminOverview from "@/pages/SuperAdminOverview";
const destinations = ["management", "agents", "subscription-plans", "usage", "audit-log", "monitoring", "backups", "support"].map(s => `/super-admin/${s}`);
const admin = { openId: "qa-only-admin", username: "synthetic-admin", displayName: "Synthetic fixture", role: "admin", storeId: "qa-only-platform", storeName: null, logoUrl: null };
const metrics = { totalStores: 13, activeStores: 11, totalUsers: 37, totalSales: 9, totalRevenueDinar: 1234, totalRevenueUSD: 2, activeSubscriptions: 10, totalInventory: 29, recentSalesWeek: 8, lastSuccessAt: "2026-12-10T00:01:00Z" };
const data: Record<string, unknown> = {
  "support.adminUnreadCount": { count: 2 },
  "superAdmin.waitingTicketDecision": { total: 1, first: { id: "qa-ticket", subject: "Synthetic waiting ticket", waitingSince: "2026-12-09T23:00:00Z" } },
  "superAdmin.pendingPriceDecision": { total: 0, first: null, v2Enabled: false },
  "superAdmin.backupMonitoring": { restoreDrill: { ok: true, status: "fresh" }, lastRestoreDrill: { restoreDrillAt: "2026-12-09T23:00:00Z" } },
  "superAdmin.overview": metrics,
  "superAdmin.salesTrend": { dailySales: [{ date: "2026-12-09", count: 1, totalDinar: 10, totalUSD: 0 }], newStores: [{ date: "2026-12-09", count: 1 }], lastSuccessAt: "2026-12-10T00:02:00Z" },
  "renewals.enabled": false,
};
type IdentityRequest = { ok: (data: unknown) => void; fail: (code: "UNAUTHORIZED" | "INTERNAL_SERVER_ERROR") => void };
let root: Root, container: HTMLDivElement, queryClient: QueryClient;
let calls: string[], pending: IdentityRequest[], mountedLeaf: number;
let blockedFetch: ReturnType<typeof vi.fn>;
let route: ReturnType<typeof memoryLocation>;
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
function RouteFixture() {
  const [location] = useLocation();
  useEffect(() => { mountedLeaf += 1; }, []);
  return location === "/super-admin" || location === "/super-admin/"
    ? createElement(SuperAdminOverview)
    : createElement("section", { "data-qa-destination": location }, createElement("h1", { tabIndex: -1 }, "Synthetic destination leaf; actual shell/navigation"));
}
async function flush() { await act(async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0)); }); }
async function mount() {
  const client = trpc.createClient({ links: [() => ({ op }) => observable(observer => {
    calls.push(op.path);
    if (op.type !== "query") throw new Error(`Mutation forbidden: ${op.path}`);
    if (op.path === "users.me") {
      pending.push({ ok(value) { observer.next({ result: { data: value } }); observer.complete(); }, fail(code) { observer.error(TRPCClientError.from({ error: { code: code === "UNAUTHORIZED" ? -32001 : -32603, message: "Synthetic identity refusal", data: { code, httpStatus: code === "UNAUTHORIZED" ? 401 : 500 } } })); } });
    } else {
      if (!(op.path in data)) throw new Error(`Unexpected query in isolated fixture: ${op.path}`);
      observer.next({ result: { data: data[op.path] } }); observer.complete();
    }
    return () => {};
  })] });
  await act(async () => root.render(createElement(trpc.Provider, { client, queryClient }, createElement(QueryClientProvider, { client: queryClient }, createElement(Router, { hook: route.hook }, createElement(ThemeProvider, { switchable: true }, createElement(SuperAdminRoute, null, createElement(SuperAdminLayout, null, createElement(RouteFixture)))))))));
  await flush();
}
async function confirm(identity: unknown = admin) { expect(pending.length).toBeGreaterThan(0); await act(async () => pending.shift()!.ok(identity)); await flush(); }
async function refuse(code: "UNAUTHORIZED" | "INTERNAL_SERVER_ERROR" = "UNAUTHORIZED") { expect(pending.length).toBeGreaterThan(0); await act(async () => pending.shift()!.fail(code)); await flush(); }
function apps() { return container.querySelector<HTMLElement>("#admin-apps"); }
function shell() { return container.querySelector(".milon-admin-shell"); }
function assertPrivateHidden() { expect(shell()).toBeNull(); expect(apps()).toBeNull(); expect(container.querySelector("#admin-metrics")).toBeNull(); expect(container.querySelector('[data-testid="b3-needs-action"]')).toBeNull(); expect(container.textContent).not.toContain("1,234"); }
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  blockedFetch = vi.fn(() => { throw new Error("All HTTP forbidden in hermetic UI tests"); }); vi.stubGlobal("fetch", blockedFetch);
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  localStorage.clear(); sessionStorage.clear(); calls = []; pending = []; mountedLeaf = 0;
  route = memoryLocation({ path: "/super-admin", record: true });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); queryClient.clear(); expect(blockedFetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, "scrollTo", originalScrollTo); else delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo; });
describe("new admin brand UI: mounted localized integration", () => {
  it("hides whole shell and all private reads until real guard transport confirms admin", async () => {
    sessionStorage.setItem("authRole", "admin"); sessionStorage.setItem("isAuthenticated", "true");
    await mount(); assertPrivateHidden(); expect(calls).toEqual(["users.me"]); expect(mountedLeaf).toBe(0);
    await confirm(); expect(shell()).not.toBeNull(); expect(apps()).not.toBeNull(); expect(container.textContent).toContain("1,234");
  });
  it("keeps unauthenticated stale admin hints from mounting navigation, needs-action, apps or metrics", async () => {
    sessionStorage.setItem("authRole", "admin"); await mount(); await refuse(); assertPrivateHidden(); expect(calls).toEqual(["users.me"]); expect(mountedLeaf).toBe(0);
  });
  it.each(["user", "store_admin"])("keeps non-full role %s outside full admin launcher", async role => {
    await mount(); await confirm({ ...admin, role }); assertPrivateHidden(); expect(calls).toEqual(["users.me"]); expect(mountedLeaf).toBe(0);
  });
  it("keeps NeedsAction before apps before metric target in actual mounted home", async () => {
    await mount(); await confirm();
    const needs = container.querySelector('[data-testid="b3-needs-action"]')!;
    const launch = apps()!; const metricsTarget = container.querySelector("#admin-metrics")!;
    expect(needs).not.toBeNull(); expect(launch).not.toBeNull(); expect(metricsTarget).not.toBeNull();
    expect(needs.compareDocumentPosition(launch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(launch.compareDocumentPosition(metricsTarget) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(metricsTarget.querySelector('[data-milon-page="SuperAdminOverview"]')).not.toBeNull();
    expect(metricsTarget.querySelector("h1,h2,h3")).not.toBeNull();
    expect(container.querySelectorAll("#admin-metrics")).toHaveLength(1);
  });
  it.each(["ar", "en"])("mounts exactly eight native artwork links with actual %s locale and no fallback", async language => {
    localStorage.setItem(WORKSPACE_LOCALE_KEY, language); await mount(); await confirm();
    const links = [...apps()!.querySelectorAll<HTMLAnchorElement>("a")];
    expect(links.map(a => a.getAttribute("href"))).toEqual(destinations); expect(links).toHaveLength(8);
    for (const link of links) { const img = link.querySelector("img")!; expect(img).not.toBeNull(); expect(img.getAttribute("src")).toBeTruthy(); expect(img.alt).toBe(""); expect(link.querySelector("svg,.launcher-icon-fallback")).toBeNull(); const item = adminNavItems.find(i => i.path === link.getAttribute("href"))!; expect(link.textContent).toBe(language === "ar" ? item.label : item.labelEn); }
    expect(new Set(links.map(a => a.querySelector("img")!.getAttribute("src"))).size).toBe(8);
    expect(shell()!.getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr"); expect(apps()!.querySelector("h2")!.textContent).toBe(language === "ar" ? "التطبيقات" : "Apps");
  });
  it("uses mounted real links, keeps same-route home, re-verifies destination and return, and clears launcher off home", async () => {
    await mount(); await confirm();
    const home = container.querySelector<HTMLAnchorElement>('.xm-admin-tabs a[href="/super-admin"]')!;
    const callsBefore = calls.length; await act(async () => home.click()); await flush(); expect(route.history?.at(-1) ?? "/super-admin").toBe("/super-admin"); expect(apps()).not.toBeNull(); expect(calls.length).toBe(callsBefore);
    const link = apps()!.querySelector<HTMLAnchorElement>('a[href="/super-admin/management"]')!;
    await act(async () => link.click()); await flush(); assertPrivateHidden(); expect(calls.at(-1)).toBe("users.me");
    await confirm(); expect(container.querySelector('[data-qa-destination="/super-admin/management"]')).not.toBeNull(); expect(apps()).toBeNull(); expect(container.querySelector('.xm-admin-tabs a[aria-current="location"]')?.getAttribute("href")).toBe("/super-admin#admin-apps");
    await act(async () => route.navigate("/super-admin")); await flush(); assertPrivateHidden(); await confirm(); expect(apps()).not.toBeNull();
    const focusLink = apps()!.querySelector<HTMLAnchorElement>("a")!; focusLink.focus(); expect(document.activeElement).toBe(focusLink);
  });
  it("removes the whole mounted new UI on real account handoff and ignores restricted identity", async () => {
    await mount(); await confirm(); expect(apps()).not.toBeNull(); await act(async () => publishSessionChange()); await flush(); assertPrivateHidden();
    await confirm({ ...admin, role: "user" }); assertPrivateHidden();
  });
  it("mounts Apps as read-free presentation only without a transport or query provider", async () => {
    await act(async () => root.render(createElement(Router, { hook: route.hook }, createElement(WorkspaceLocaleProvider, null, createElement(AdminApps)))));
    expect(apps()!.querySelectorAll("a")).toHaveLength(8); expect(calls).toEqual([]);
  });
  it("uses exact or child route activation, not substring prefix matches", () => {
    expect(isAdminNavActive("/super-admin", "/super-admin")).toBe(true); expect(isAdminNavActive("/super-admin/", "/super-admin")).toBe(true);
    expect(isAdminNavActive("/super-admin/management", "/super-admin")).toBe(false); expect(isAdminNavActive("/super-admin/management/detail", "/super-admin/management")).toBe(true);
    expect(isAdminNavActive("/super-admin/management-other", "/super-admin/management")).toBe(false);
  });
});
