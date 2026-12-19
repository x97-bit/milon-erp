/* @vitest-environment jsdom */
/** Real App/Switch/Route, Wouter location hooks, access boundaries and Settings.
 * Business pages are markers; all queries use fixtures and network is forbidden. */
import React, { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router as WouterRouter } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishSessionChange } from "@/lib/sessionEvents";

vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });
const fixture = vi.hoisted(() => ({
  permissions: { data: { hrView: true, settingsAccess: true }, isLoading: false, isError: false, refetch: vi.fn() } as any,
  subscription: { data: { status: "active" }, isLoading: false },
  me: vi.fn(), ownerQuery: vi.fn(() => { throw new Error("Owner query must not run from Settings"); }),
  network: vi.fn(() => { throw new Error("Network is forbidden in navigation fixtures"); }),
}));
const stableUtils = vi.hoisted(() => ({ client: { users: { me: { query: fixture.me }, checkSubscription: { query: async () => {
  const role = sessionStorage.getItem("authRole");
  if (!role) throw Object.assign(new Error("Sign in"), { data: { code: "UNAUTHORIZED" } });
  return { status: "active", reason: null, endDate: null, storeName: "Fixture", actorId: `fixture-${role}`, storeId: "fixture-store", audience: role === "store_admin" ? "owner" : role === "admin" ? "platform" : "employee", expiryOrigin: "unknown" };
} } }, permissions: { get: { query: async () => fixture.permissions.data || {} } } }, users: { checkSubscription: { setData: vi.fn() } }, permissions: { get: { setData: vi.fn() } } }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  permissions: { get: { useQuery: () => fixture.permissions } },
  users: {
    checkSubscription: { useQuery: () => fixture.subscription },
    list: { useQuery: fixture.ownerQuery }, availableEmployeeProfiles: { useQuery: fixture.ownerQuery },
    changePassword: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
  },
  useUtils: () => stableUtils,
} }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn() }) }));
vi.mock("@/components/GlobalPrefetcher", () => ({ GlobalPrefetcher: () => null }));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/components/AppLayout", async () => {
  const { WorkspaceLocaleProvider } = await import("@/contexts/WorkspaceLocale");
  return { AppLayout: ({ children }: any) => h(WorkspaceLocaleProvider, null, h("main", { "data-store-shell": true }, children)) };
});
vi.mock("@/components/SuperAdminLayout", () => ({ SuperAdminLayout: ({ children }: any) => h("main", { "data-admin-shell": true }, children) }));
vi.mock("@/pages/HRManagement", () => ({ default: () => h("div", { "data-route": "hr" }, "HR fixture") }));
vi.mock("@/pages/StoreAppLauncher", () => ({ default: () => h("div", { "data-route": "dashboard" }, "Launcher fixture") }));
vi.mock("@/pages/Login", () => ({ default: () => h("div", { "data-route": "login" }, "Login fixture") }));
vi.mock("@/pages/Admin", () => ({ default: () => { throw new Error("Retired Admin page must never mount"); } }));
vi.mock("@/pages/AuditLogViewer", () => ({ default: () => h("div", { "data-route": "audit" }, "Audit fixture") }));
vi.mock("@/pages/SuperAdminOverview", () => ({ default: () => h("div", { "data-route": "super-admin" }, "Admin overview fixture") }));
vi.mock("@/pages/SuperAdminManagement", () => ({ default: () => h("div", { "data-route": "super-management" }, "Admin management fixture") }));
vi.mock("@/pages/SuperAdminAuditLog", () => ({ default: () => h("div", { "data-route": "super-audit" }, "Admin audit fixture") }));
vi.mock("@/hooks/useBusinessSettings", () => ({ useBusinessSettings: () => ({
  settings: { storeNameArabic: "Fixture", storeNameEnglish: "Fixture", businessName: "", tagline: "", address: "", phone: "", email: "", website: "", logoUrl: "", storeNumber: "" },
  isLoaded: true, isSaving: false, saveSettings: vi.fn(),
}) }));
vi.mock("@/components/NotificationPreferences", () => ({ NotificationPreferences: () => h("div", null, "Personal notification fixture") }));
vi.mock("@/components/ImageCropModal", () => ({ ImageCropModal: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import App from "../client/src/App";
import Settings from "../client/src/pages/Settings";
import { StoreStaffPermissionsPanel } from "../client/src/components/StoreStaffPermissionsPanel";
import { WorkspaceLocaleProvider } from "../client/src/contexts/WorkspaceLocale";
import { allNavItems } from "../client/src/config/storeNavigation";
import { workspaceLauncherGroups } from "../client/src/config/workspaceLauncherGroups";
import { pearlNavigationGroups } from "../client/src/lib/pearlNavigation";
import { suggestApps } from "../client/src/lib/launcherDiscovery";
import { AttendanceSetupGuide } from "../client/src/components/hr/AttendanceSetupGuide";

let root: Root;
let host: HTMLDivElement;
let queryClient: QueryClient;
function role(value: string | null) {
  sessionStorage.clear();
  if (value) {
    sessionStorage.setItem("authRole", value);
    sessionStorage.setItem("authOpenId", `fixture-${value}`);
    sessionStorage.setItem("isAuthenticated", "true");
  }
  publishSessionChange();
}
async function render(node: React.ReactNode, memory?: ReturnType<typeof memoryLocation>) {
  await act(async () => { root.render(h(QueryClientProvider, { client: queryClient },
    h(WouterRouter, memory ? { hook: memory.hook, searchHook: memory.searchHook } : {}, node))); });
}
async function ready(selector: string) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
    if (host.querySelector(selector)) return;
  }
  expect(host.querySelector(selector)).not.toBeNull();
}
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fixture.network);
  vi.stubGlobal("requestAnimationFrame", () => 1); vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  localStorage.clear(); role("store_admin"); history.replaceState(null, "", "/dashboard");
  fixture.permissions = { data: { hrView: true, settingsAccess: true }, isLoading: false, isError: false, refetch: vi.fn() };
  fixture.me.mockResolvedValue({ openId: "fixture-admin", role: "admin", username: "Fixture" });
  fixture.ownerQuery.mockClear(); fixture.network.mockClear(); fixture.me.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); queryClient.clear();
  expect(fixture.network).not.toHaveBeenCalled(); expect(fixture.ownerQuery).not.toHaveBeenCalled();
  localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("unified HR navigation — no retired route or compatibility alias", () => {
  it.each([null, "user", "store_admin", "admin"])("keeps retired URLs as unchanged NotFound for role %s", async value => {
    role(value);
    const memory = memoryLocation({ path: "/admin", record: true });
    await render(h(App), memory); await ready('[data-milon-page="NotFound"]');
    for (const path of ["/admin", "/admin/", "/admin?old=1", "/admin/?tab=users", "/ADMIN", "/admin///", "/admin/unknown", "/admin-example"]) {
      await act(async () => memory.navigate(path)); await ready('[data-milon-page="NotFound"]');
      expect(memory.history?.at(-1)).toBe(path);
      expect(host.querySelector('[data-route], [data-store-shell], [data-admin-shell]')).toBeNull();
    }
    expect(memory.history).toEqual(["/admin", "/admin", "/admin/", "/admin?old=1", "/admin/?tab=users", "/ADMIN", "/admin///", "/admin/unknown", "/admin-example"]);
    expect(fixture.me).not.toHaveBeenCalled();
  });

  it("uses real browser back and forward without rewriting a retired URL", async () => {
    history.replaceState(null, "", "/hr"); await render(h(App)); await ready('[data-route="hr"]');
    await act(async () => { history.pushState(null, "", "/admin/?old=1"); });
    await ready('[data-milon-page="NotFound"]');
    await act(async () => { history.pushState(null, "", "/hr"); }); await ready('[data-route="hr"]');
    await act(async () => { history.back(); await new Promise(resolve => setTimeout(resolve, 30)); });
    await ready('[data-milon-page="NotFound"]');
    expect(location.pathname + location.search).toBe("/admin/?old=1");
    await act(async () => { history.forward(); await new Promise(resolve => setTimeout(resolve, 30)); });
    await ready('[data-route="hr"]'); expect(location.pathname).toBe("/hr");
  });

  it.each(["/hr", "/hr/", "/hr?tab=people"])("opens canonical HR destination %s with hrView", async path => {
    role("user"); const memory = memoryLocation({ path, record: true });
    await render(h(App), memory); await ready('[data-route="hr"]'); expect(memory.history).toEqual([path]);
  });
  it("retains HR login and permission guards", async () => {
    role(null); let memory = memoryLocation({ path: "/hr", record: true });
    await render(h(App), memory); await ready('[data-route="login"]'); expect(memory.history?.at(-1)).toBe("/login");
    role("user"); fixture.permissions.data = { hrView: false, settingsAccess: true };
    memory = memoryLocation({ path: "/hr", record: true });
    await render(h(App), memory); await ready('[data-route="dashboard"]'); expect(memory.history?.at(-1)).toBe("/dashboard");
    expect(host.querySelector('[data-route="hr"]')).toBeNull();
  });
  it.each(["loading", "failure"])("never mounts HR when employee permissions are %s", async status => {
    role("user"); fixture.permissions = { data: undefined, isLoading: status === "loading", isError: status === "failure", refetch: vi.fn() };
    const memory = memoryLocation({ path: "/hr", record: true }); await render(h(App), memory);
    await ready(status === "loading" ? "[data-launcher-route-pending]" : "[data-launcher-route-blocked]");
    expect(host.querySelector('[data-route="hr"]')).toBeNull(); expect(memory.history).toEqual(["/hr"]);
  });
  it("retains the exact owner audit destination and denies employees", async () => {
    const memory = memoryLocation({ path: "/admin/audit-log?range=today", record: true });
    await render(h(App), memory); await ready('[data-route="audit"]');
    expect(memory.history).toEqual(["/admin/audit-log?range=today"]);
    await act(async () => role("user")); const denied = memoryLocation({ path: "/admin/audit-log", record: true });
    await render(h(App), denied); await ready('[data-route="dashboard"]');
    expect(host.querySelector('[data-route="audit"]')).toBeNull();
  });
  it.each([["/super-admin", "super-admin"], ["/super-admin/management", "super-management"], ["/super-admin/audit-log", "super-audit"]])("preserves verified super-admin destination %s", async (path, marker) => {
    role("admin"); const memory = memoryLocation({ path, record: true });
    await render(h(App), memory); await ready(`[data-route="${marker}"]`);
    expect(fixture.me).toHaveBeenCalled(); expect(memory.history).toEqual([path]);
  });
  it("does not trust local admin hints for the super-admin boundary", async () => {
    role("admin"); fixture.me.mockResolvedValue({ openId: "fixture-user", role: "user", username: "Fixture" });
    const memory = memoryLocation({ path: "/super-admin/management", record: true });
    await render(h(App), memory); await ready('[role="alert"]');
    expect(host.querySelector('[data-admin-shell], [data-route="super-management"]')).toBeNull();
    expect(memory.history).toEqual(["/super-admin/management"]);
  });
  it("contains no explicit retired route, layout-prefix or live manifest entry", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    expect(app).not.toMatch(/(?:path=\{?|href=|\[|,\s*)["']\/admin["']/);
    expect(app).not.toMatch(/import\(["']\.\/pages\/Admin["']\)/);
    expect(readFileSync("client/src/lib/boosthis.ts", "utf8")).not.toContain('"/admin",');
    expect(app).toContain('<Route path={"/admin/audit-log"}>');
  });
});

describe("canonical launcher and Settings staff semantics", () => {
  it("has one HR launcher, 20 owner destinations and no retired search/group/nav destination", () => {
    const items = allNavItems.filter(item => item.href !== "/dashboard");
    expect(items.filter(item => !item.employeeOnly)).toHaveLength(20);
    expect(items.filter(item => item.href === "/hr")).toHaveLength(1);
    expect(items.some(item => item.href === "/admin")).toBe(false);
    const grouped = workspaceLauncherGroups.flatMap(group => group.hrefs);
    expect(grouped).toHaveLength(21); expect(new Set(grouped).size).toBe(21);
    expect(grouped).not.toContain("/admin");
    expect(pearlNavigationGroups(items).flatMap(group => group.items).map(item => item.href)).not.toContain("/admin");
    for (const query of ["staff accounts", "admin", "حسابات الموظفين", "employees", "الموظفين"]) {
      expect(suggestApps(items, query).some(item => item.href === "/admin")).toBe(false);
    }
    expect(suggestApps(items, "employees").map(item => item.href)).toContain("/hr");
  });
  it.each(["ar", "en"])("renders an accessible literal /hr owner shortcut from Settings (%s)", async language => {
    localStorage.setItem("milon-workspace-locale", language);
    const memory = memoryLocation({ path: "/settings", record: true });
    await render(h(WorkspaceLocaleProvider, null, h(Settings)), memory);
    const link = host.querySelector<HTMLAnchorElement>('a[href="/hr"]');
    expect(link).not.toBeNull(); expect(host.querySelectorAll('a[href="/hr"]')).toHaveLength(1);
    expect(link?.textContent).toContain(language === "ar" ? "فتح الموظفين والصلاحيات" : "Open staff & permissions");
    expect(host.querySelector('.pearl-branch-staff')?.getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr");
    expect(host.querySelector('a[href="/admin"], [data-permission-editor], .pearl-branch-staff-row')).toBeNull();
    await act(async () => link!.click()); expect(memory.history).toEqual(["/settings", "/hr"]);
  });
  it("ordinary employees see no owner shortcut or owner-only queries", async () => {
    role("user"); await render(h(WorkspaceLocaleProvider, null, h(Settings)));
    expect(host.querySelector('.pearl-branch-staff, a[href="/hr"], a[href="/admin"]')).toBeNull();
    await render(h(WorkspaceLocaleProvider, null, h(StoreStaffPermissionsPanel)));
    expect(host.childElementCount).toBe(0); expect(fixture.ownerQuery).not.toHaveBeenCalled();
  });
  it("attendance account setup opens unified People, never the retired page", async () => {
    await render(h(AttendanceSetupGuide, { locationConfigured: true, enabled: true, verified: true,
      employees: [{ id: "fixture", hasAccount: false, shift: null, device: null, faceEnrolled: false }],
      manage: false, canEditEmployees: false, canEditAccounts: true }));
    expect(host.querySelector('a[href="/hr?tab=people"]')?.textContent).toBe("ربط حساب الموظف");
    expect(host.querySelector('a[href="/admin"]')).toBeNull();
  });
});
