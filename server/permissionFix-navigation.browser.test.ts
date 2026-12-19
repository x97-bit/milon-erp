/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  location: "/sales",
  navigations: [] as string[],
  permissionQuery: {
    data: undefined as Record<string, unknown> | undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  },
  subscriptionQuery: {
    data: { status: "active" },
    isLoading: false,
  },
  logout: vi.fn(),
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    permissions: { get: { useQuery: () => state.permissionQuery } },
    users: { checkSubscription: { useQuery: () => state.subscriptionQuery } },
    useUtils: () => liveUtils,
  },
}));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: state.logout }) }));
vi.mock("@/hooks/usePermissionLanguage", () => ({
  usePermissionLanguage: () => ({
    language: "ar",
    setLanguage: vi.fn(),
    text: (arabic: string) => arabic,
    isRtl: true,
  }),
}));
vi.mock("wouter", () => ({
  useLocation: () => [state.location, (next: string) => state.navigations.push(next)],
}));

import { ProtectedRoute } from "@/components/ProtectedRoute";
import { usePermissions } from "@/hooks/usePermissions";

const liveUtils = { client: { users: { checkSubscription: { query: async () => ({ reason: null, endDate: null, storeName: "Synthetic", actorId: "live-fixture", storeId: "store-fixture", audience: sessionStorage.getItem("authRole") === "admin" ? "platform" : sessionStorage.getItem("authRole") === "store_admin" ? "owner" : "employee", expiryOrigin: "unknown", ...state.subscriptionQuery.data }) } }, permissions: { get: { query: async () => state.permissionQuery.data || {} } } }, users: { checkSubscription: { setData: vi.fn() } }, permissions: { get: { setData: vi.fn() } } };
let queryClient: QueryClient;
let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render(props: { requiredPermission?: string; storeAdminOnly?: boolean } = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root?.render(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(
      ProtectedRoute,
      props,
      React.createElement("div", { "data-testid": "protected-child" }, "secret store page"),
    )));
  });
}

function PermissionProbe() {
  const { canView } = usePermissions();
  return React.createElement("output", {
    "data-testid": "permission-probe",
    "data-sales": String(canView("sales")),
    "data-new-sale": String(canView("newSale")),
    "data-unknown": String(canView("not-a-real-permission")),
  });
}

async function renderPermissionProbe() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root?.render(React.createElement(PermissionProbe)); });
}

function setEmployee() {
  sessionStorage.setItem("isAuthenticated", "true");
  sessionStorage.setItem("authOpenId", "employee-1");
  sessionStorage.setItem("authRole", "user");
}

function setRole(role: "store_admin" | "admin") {
  sessionStorage.setItem("isAuthenticated", "true");
  sessionStorage.setItem("authOpenId", `${role}-1`);
  sessionStorage.setItem("authRole", role);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.location = "/sales";
  state.navigations = [];
  state.permissionQuery = { data: { salesView: true, salesAdd: true }, isLoading: false, isError: false, refetch: vi.fn() };
  state.subscriptionQuery = { data: { status: "active" }, isLoading: false };
  state.logout = vi.fn();
  sessionStorage.clear();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  sessionStorage.clear();
  queryClient?.clear();
  vi.unstubAllGlobals();
});

describe("permission navigation fail-closed boundary", () => {
  it("keeps children closed during the first employee permission load", async () => {
    setEmployee();
    state.permissionQuery.isLoading = true;

    await render({ requiredPermission: "sales" });

    expect(container?.querySelector('[role="status"]')).not.toBeNull();
    const spinner = container!.querySelector('[role="status"][aria-busy="true"] svg.xm-transit-spinner');
    expect(spinner).not.toBeNull();
    expect(Array.from(spinner!.parentElement!.children, child => child.localName)).toEqual(["svg", "span"]);
    expect(container?.textContent).toContain("جاري تجهيز مساحة العمل");
    expect(container?.querySelector('[data-testid="protected-child"]')).toBeNull();
  });

  it("labels the closed pending surface in the saved workspace language before grants arrive", async () => {
    setEmployee();
    state.permissionQuery.isLoading = true;
    localStorage.setItem("milon-workspace-locale", "en");
    try {
      await render({ requiredPermission: "sales" });
      const status = container!.querySelector('[role="status"]');
      expect(status?.getAttribute("lang")).toBe("en");
      expect(status?.getAttribute("dir")).toBe("ltr");
      expect(status?.getAttribute("aria-label")).toBe("Preparing your workspace");
      expect(status?.textContent).toBe("Preparing your workspace");
      expect(container!.querySelector('[data-testid="protected-child"]')).toBeNull();
    } finally { localStorage.removeItem("milon-workspace-locale"); }
  });

  it("shows a bilingual-hook retry state instead of children after a permission error or missing response", async () => {
    setEmployee();
    state.permissionQuery = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };

    await render({ requiredPermission: "sales" });

    expect(container?.textContent).toContain("تعذر التحقق من صلاحياتك");
    expect(container?.querySelector('[data-testid="protected-child"]')).toBeNull();
    const retry = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.includes("إعادة المحاولة"));
    expect(retry?.getAttribute("aria-label")).toBe("إعادة محاولة التحقق من الصلاحيات");
    await act(async () => retry?.click());
    expect(state.permissionQuery.refetch).toHaveBeenCalledTimes(1);

    await act(async () => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.permissionQuery = { data: undefined, isLoading: false, isError: false, refetch: vi.fn() };
    await render({ requiredPermission: "sales" });
    expect(container?.textContent).toContain("تعذر التحقق من صلاحياتك");
    expect(container?.querySelector('[data-testid="protected-child"]')).toBeNull();
  });

  it("denies partial records and unknown permission keys without a redirect loop", async () => {
    setEmployee();
    state.permissionQuery.data = { salesAdd: true };

    await render({ requiredPermission: "sales" });
    expect(container?.querySelector('[data-testid="protected-child"]')).toBeNull();
    expect(state.navigations).toEqual(["/dashboard"]);

    await act(async () => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.location = "/sales";
    state.navigations = [];
    state.permissionQuery.data = { salesView: true };
    await render({ requiredPermission: "not-a-real-permission" });
    expect(container?.querySelector('[data-testid="protected-child"]')).toBeNull();
    expect(state.navigations).toEqual(["/dashboard"]);
  });

  it("keeps launcher canView closed for missing, partial, and unknown keys", async () => {
    setEmployee();
    state.permissionQuery.data = undefined;

    await renderPermissionProbe();
    expect(container?.querySelector('[data-testid="permission-probe"]')?.getAttribute("data-sales")).toBe("false");
    expect(container?.querySelector('[data-testid="permission-probe"]')?.getAttribute("data-new-sale")).toBe("false");
    expect(container?.querySelector('[data-testid="permission-probe"]')?.getAttribute("data-unknown")).toBe("false");

    await act(async () => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.permissionQuery.data = { salesView: true, salesAdd: false };
    await renderPermissionProbe();
    expect(container?.querySelector('[data-testid="permission-probe"]')?.getAttribute("data-sales")).toBe("true");
    expect(container?.querySelector('[data-testid="permission-probe"]')?.getAttribute("data-new-sale")).toBe("false");
    expect(container?.querySelector('[data-testid="permission-probe"]')?.getAttribute("data-unknown")).toBe("false");

    await act(async () => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.permissionQuery.data = { salesView: false, salesAdd: true };
    await renderPermissionProbe();
    expect(container?.querySelector('[data-testid="permission-probe"]')?.getAttribute("data-new-sale")).toBe("true");
  });

  it("allows the sales-add capability but rejects sales-view-only direct new-sale access", async () => {
    setEmployee();
    state.location = "/new-sale";
    state.permissionQuery.data = { salesView: true, salesAdd: false };

    await render({ requiredPermission: "newSale" });
    expect(container?.querySelector('[data-testid="protected-child"]')).toBeNull();
    expect(state.navigations).toEqual(["/dashboard"]);

    await act(async () => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.navigations = [];
    state.permissionQuery.data = { salesView: false, salesAdd: true };
    await render({ requiredPermission: "newSale" });
    expect(container?.querySelector('[data-testid="protected-child"]')).not.toBeNull();
    expect(state.navigations).toEqual([]);
  });

  it("allows confirmed store owners despite employee permission failure and keeps platform routing separate", async () => {
    setRole("store_admin");
    state.permissionQuery = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };

    await render({ storeAdminOnly: true });
    expect(container?.querySelector('[data-testid="protected-child"]')).not.toBeNull();

    await act(async () => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    sessionStorage.clear();
    setRole("admin");
    state.location = "/super-admin";
    await render();
    expect(container?.querySelector('[data-testid="protected-child"]')).toBeNull();
    expect(state.navigations).toEqual(["/super-admin"]);
  });

  it("binds new-sale to salesAdd and migration to the store-owner guard", () => {
    const app = readFileSync(resolve(process.cwd(), "client/src/App.tsx"), "utf8");
    const navigation = readFileSync(resolve(process.cwd(), "client/src/config/storeNavigation.ts"), "utf8");

    expect(app).toMatch(/<Route path=\{"\/migrate"\}>[\s\S]*?<ProtectedRoute storeAdminOnly>/);
    expect(app).toMatch(/<Route path=\{"\/new-sale"\}>[\s\S]*?<ProtectedRoute requiredPermission="newSale">/);
    expect(navigation).toContain('href: "/new-sale", icon: PlusCircle, iconAsset: "/manus-storage/new-sale_a0366a9e.webp", permission: "newSale"');
  });
});
