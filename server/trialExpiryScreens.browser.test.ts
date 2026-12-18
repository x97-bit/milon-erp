/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * TRIAL-X UI: which screen an expired-trial store sees. Server answers are the real
 * shapes proven in trialExpiryAccess.mysql.test.ts (checkSubscription -> expired,
 * permissions.get -> FORBIDDEN SUBSCRIPTION_EXPIRED). Characterises CURRENT behaviour.
 */
const state = vi.hoisted(() => ({
  perms: { data: undefined as any, isLoading: false, isError: false, refetch: vi.fn() },
  sub: { data: { status: "active" } as any, isLoading: false },
  navigations: [] as string[],
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    permissions: { get: { useQuery: () => state.perms } },
    users: { checkSubscription: { useQuery: () => state.sub } },
    useUtils: () => liveUtils,
  },
}));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn(), isPending: false }) }));
vi.mock("@/hooks/usePermissionLanguage", () => ({ usePermissionLanguage: () => ({ language: "ar", setLanguage: vi.fn(), text: (a: string) => a, isRtl: true }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/sales", (n: string) => state.navigations.push(n)] }));
vi.mock("@/pages/SubscriptionBlocked", () => ({
  default: (p: { status: string }) => React.createElement("div", { "data-testid": "subscription-blocked", "data-status": p.status }, "انتهى الاشتراك"),
}));
import { ProtectedRoute } from "@/components/ProtectedRoute";
const liveUtils = { client: { users: { checkSubscription: { query: async () => {
  if (state.sub.isLoading) return new Promise(() => {});
  return { reason: null, endDate: null, storeName: "Synthetic", actorId: "live-fixture", storeId: "store-fixture", audience: sessionStorage.getItem("authRole") === "admin" ? "platform" : sessionStorage.getItem("authRole") === "store_admin" ? "owner" : "employee", expiryOrigin: "trial", ...state.sub.data };
} } }, permissions: { get: { query: async () => state.perms.data || {} } } }, users: { checkSubscription: { setData: vi.fn() } }, permissions: { get: { setData: vi.fn() } } };
let queryClient: QueryClient;

let root: Root | undefined; let container: HTMLDivElement | undefined;
const expired = { status: "expired", reason: null, endDate: new Date(Date.now() - 86_400_000).toISOString(), storeName: "Synthetic" };
const forbidden = Object.assign(new Error("SUBSCRIPTION_EXPIRED"), { data: { code: "FORBIDDEN" } });
function as(role: string) { sessionStorage.clear(); sessionStorage.setItem("isAuthenticated", "true"); sessionStorage.setItem("authOpenId", `${role}-1`); sessionStorage.setItem("authRole", role); }
async function render(props: Record<string, unknown> = { requiredPermission: "sales" }) {
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root!.render(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(ProtectedRoute as any, props, React.createElement("div", { "data-testid": "child" }, "store data")))); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
beforeEach(() => { vi.stubGlobal("React", React); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); root = undefined; queryClient?.clear(); state.navigations = []; });

describe("TRIAL-X screens after the trial ends", () => {
  it("store owner: store pages are replaced by the 'subscription expired' screen", async () => {
    as("store_admin"); state.sub = { data: expired, isLoading: false };
    await render();
    expect(container!.querySelector('[data-testid="child"]')).toBeNull();
    expect(container!.querySelector('[data-testid="subscription-blocked"]')?.getAttribute("data-status")).toBe("expired");
  });

  it("employee (permissions seeded at login): sees the same 'subscription expired' screen", async () => {
    as("user"); state.sub = { data: expired, isLoading: false };
    state.perms = { data: { salesView: true }, isLoading: false, isError: false, refetch: vi.fn() };
    await render();
    expect(container!.querySelector('[data-testid="subscription-blocked"]')).not.toBeNull();
  });

  it("D1 fixed: employee after reload (permissions call FORBIDDEN) sees the subscription-expired screen, not a network error", async () => {
    as("user"); state.sub = { data: expired, isLoading: false };
    state.perms = { data: undefined, isLoading: false, isError: true, refetch: vi.fn(), error: forbidden } as any;
    await render();
    expect(container!.querySelector('[data-testid="child"]')).toBeNull();
    expect(container!.querySelector('[data-testid="subscription-blocked"]')?.getAttribute("data-status")).toBe("expired");
    expect(container!.textContent).not.toContain("تحقق من الاتصال");
  });

  it("D1: frozen and cancelled stores give employees the same blocked screen", async () => {
    for (const status of ["suspended", "cancelled"]) {
      as("user"); state.sub = { data: { ...expired, status }, isLoading: false };
      state.perms = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };
      await render();
      expect(container!.querySelector('[data-testid="subscription-blocked"]')?.getAttribute("data-status")).toBe(status);
      await act(async () => root?.unmount()); container?.remove();
    }
  });

  it("D1: while the subscription answer is still loading, a failed permissions call shows the loader, not a misleading error", async () => {
    as("user"); state.sub = { data: undefined, isLoading: true };
    state.perms = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };
    await render();
    expect(container!.querySelector('[data-testid="child"]')).toBeNull();
    expect(container!.textContent).not.toContain("تعذر التحقق من صلاحياتك");
    expect(container!.querySelector('[role="status"]')).not.toBeNull();
  });

  it("unchanged protection: active store + failed permissions still fails closed with the retry screen", async () => {
    as("user"); state.sub = { data: { status: "active" }, isLoading: false };
    state.perms = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };
    await render();
    expect(container!.querySelector('[data-testid="child"]')).toBeNull();
    expect(container!.querySelector('[data-testid="subscription-blocked"]')).toBeNull();
    expect(container!.textContent).toContain("تعذر التحقق من صلاحياتك");
  });

  it("unchanged: employee of an active store with the permission sees the page", async () => {
    as("user"); state.sub = { data: { status: "active" }, isLoading: false };
    state.perms = { data: { salesView: true }, isLoading: false, isError: false, refetch: vi.fn() };
    await render();
    expect(container!.querySelector('[data-testid="child"]')).not.toBeNull();
  });

  it("super admin is never sent to the blocked screen", async () => {
    as("admin"); state.sub = { data: expired, isLoading: false };
    await render({});
    expect(container!.querySelector('[data-testid="subscription-blocked"]')).toBeNull();
  });
});
