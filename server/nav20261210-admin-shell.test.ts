// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { useLocation } from "wouter";
import * as leave from "@/lib/navigationLeaveGuard";
import { SuperAdminRoute } from "@/components/SuperAdminRoute";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import SuperAdminManagement from "@/pages/SuperAdminManagement";
import { publishSessionChange } from "@/lib/sessionEvents";

const fake = vi.hoisted(() => ({ pending: {} as Record<string, boolean>, dirty: false, writes: vi.fn(), identities: vi.fn(), createStore: vi.fn() }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn(), isPending: false }) }));
vi.mock("@/components/branding/BrandLogo", () => ({ BrandLogo: () => null }));
// Decision reads are unrelated to history ownership; keep the real shell and identity boundary.
vi.mock("@/components/super-admin/b3/DecisionFirstContent", () => ({ DecisionFirstContent: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/trpc", () => {
  const client = { users: { me: { query: (...args: unknown[]) => fake.identities(...args) } }, superAdmin: { createStore: { mutate: (...args: unknown[]) => fake.createStore(...args) } } };
  const read = (name: string) => ({
    useQuery: () => ({ data: name === "support.adminUnreadCount" ? { count: 0 } : name === "superAdmin.listStores" ? { stores: [], total: 0 } : name === "superAdmin.listSubscriptionPlans" ? { plans: [] } : undefined, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }),
    useMutation: () => ({ isPending: !!fake.pending[name], mutate: fake.writes }),
  });
  const invalidation = { invalidate: vi.fn().mockResolvedValue(undefined) };
  const tree = (prefix = ""): any => new Proxy({}, { get: (_target, key: string) => key === "Provider" && !prefix ? ({ children }: { children: React.ReactNode }) => children : key === "useUtils" ? () => ({ client, superAdmin: { listStores: invalidation, listStorePicker: invalidation, getStoreDetails: invalidation } }) : ["useQuery", "useMutation"].includes(key) ? read(prefix)[key as "useQuery" | "useMutation"] : tree(prefix ? `${prefix}.${key}` : key) });
  return { trpc: tree() };
});

let host: HTMLDivElement, root: Root, queryClient: QueryClient;
let dispose: (() => void) | undefined;
let blockedFetch: ReturnType<typeof vi.fn>;
function Leaf() {
  const [path] = useLocation();
  leave.useWorkspaceLeaveGuard(fake.dirty, "Synthetic unsaved admin form");
  return React.createElement("section", null, React.createElement("h1", { tabIndex: -1 }, path));
}
function tree(management = false) {
  return React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(SuperAdminRoute, null, React.createElement(SuperAdminLayout, null, React.createElement(management ? SuperAdminManagement : Leaf))));
}
async function render(management = false) { await act(async () => root.render(tree(management))); await flush(); }
async function flush() { await act(async () => { for (let i = 0; i < 3; i++) await new Promise(resolve => setTimeout(resolve, 0)); }); }
async function push(href: string, state: unknown = {}) { await act(async () => window.history.pushState(state, "", href)); await flush(); }
function backLink() { const link = host.querySelector<HTMLAnchorElement>(".xm-admin-back"); expect(link).not.toBeNull(); return link!; }
async function traversal(action: () => void, expectedHref: string) {
  await act(async () => {
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== expectedHref) return;
        clearTimeout(timeout); window.removeEventListener("popstate", done, true); resolve();
      };
      const timeout = setTimeout(() => { window.removeEventListener("popstate", done, true); reject(new Error(`Traversal did not reach ${expectedHref}`)); }, 2000);
      window.addEventListener("popstate", done, true); action();
    });
  });
  await flush();
}
beforeEach(async () => {
  vi.stubGlobal("React", React);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  blockedFetch = vi.fn(() => { throw new Error("External transport forbidden"); }); vi.stubGlobal("fetch", blockedFetch);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  vi.stubGlobal("navigation", undefined);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  fake.pending = {}; fake.dirty = false; fake.writes.mockClear();
  fake.createStore.mockReset();
  fake.identities.mockReset().mockResolvedValue({ openId: "synthetic-admin", role: "admin", storeId: "synthetic-platform" });
  localStorage.clear(); sessionStorage.clear(); localStorage.setItem("milon-workspace-locale", "en");
  leave.clearWorkspaceLeaveGuards(); await act(async () => publishSessionChange());
  window.history.replaceState({ preserved: "opaque" }, "", "/super-admin");
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  dispose = leave.installWorkspaceLeaveGuard(window);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); dispose?.(); leave.clearWorkspaceLeaveGuards(); queryClient.clear();
  expect(fake.writes).not.toHaveBeenCalled(); expect(blockedFetch).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("INT-03/04 assembled admin shell history", () => {
  it("ignores nested URL-less tags, retains query predecessors, and still observes real URL replacements", async () => {
    await render();
    const homeMarker = window.history.state.xmAdminShell;
    await push("/super-admin?decision=renewals", { preserved: "incoming" });
    const firstMarker = window.history.state.xmAdminShell;
    expect(firstMarker.id).not.toBe(homeMarker.id);
    expect(window.history.state.preserved).toBe("incoming");
    expect(backLink().getAttribute("href")).toBe("/super-admin");
    await push("/super-admin?decision=renewals&request=B");
    await act(async () => window.history.replaceState(window.history.state, "", "/super-admin?decision=renewals&request=C"));
    await act(async () => window.history.replaceState({ ...window.history.state, opaqueTag: true }, ""));
    expect(backLink().getAttribute("href")).toBe("/super-admin?decision=renewals");
    await traversal(() => backLink().click(), "/super-admin?decision=renewals");
    expect(window.history.state.xmAdminShell).toEqual(firstMarker);
    await traversal(() => backLink().click(), "/super-admin");
    expect(window.history.state.xmAdminShell).toEqual(homeMarker);
    await traversal(() => window.history.forward(), "/super-admin?decision=renewals");
    await traversal(() => window.history.forward(), "/super-admin?decision=renewals&request=C");
    expect(window.history.state.opaqueTag).toBe(true);
  });

  it("captures shell Back once, approves its exact traversal, and cannot reuse approval for a later native Forward", async () => {
    // Navigation API fixture isolates approval consumption from fallback tagging.
    dispose?.(); window.history.replaceState({ fixtureIndex: 0 }, "", "/super-admin");
    vi.stubGlobal("navigation", { get currentEntry() { return { index: window.history.state?.fixtureIndex ?? 0 }; } });
    dispose = leave.installWorkspaceLeaveGuard(window);
    await render(); await push("/super-admin/management?scope=chosen#form", { fixtureIndex: 1 });
    fake.dirty = true; await render();
    const approval = vi.spyOn(leave, "approveNextWorkspacePop");
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true).mockReturnValue(false);
    await traversal(() => backLink().click(), "/super-admin");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(approval).toHaveBeenCalledTimes(1);
    expect(approval).toHaveBeenCalledWith("/super-admin/management?scope=chosen#form", "/super-admin");
    expect(approval.mock.invocationCallOrder[0]).toBeGreaterThan(confirm.mock.invocationCallOrder[0]);
    // The fixture remains dirty at home; an unrelated traversal needs its own decision.
    await traversal(() => window.history.forward(), "/super-admin");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(window.location.pathname).toBe("/super-admin");
    confirm.mockReturnValue(true);
    await traversal(() => window.history.forward(), "/super-admin/management?scope=chosen#form");
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(approval).toHaveBeenCalledTimes(1);
  });

  it("rejects a dirty shell Back without approving or moving history", async () => {
    await render(); await push("/super-admin/management"); fake.dirty = true; await render();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const approval = vi.spyOn(leave, "approveNextWorkspacePop");
    const back = vi.spyOn(window.history, "back"); const state = window.history.state;
    await act(async () => backLink().click()); await flush();
    expect(confirm).toHaveBeenCalledTimes(1); expect(back).not.toHaveBeenCalled(); expect(approval).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/super-admin/management"); expect(window.history.state).toEqual(state);
    confirm.mockReturnValue(true); await traversal(() => backLink().click(), "/super-admin");
  });

  it("confirms a direct-entry fallback once and replaces home without any traversal approval", async () => {
    window.history.replaceState({}, "", "/super-admin/management");
    await render(); fake.dirty = true; await render();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const approval = vi.spyOn(leave, "approveNextWorkspacePop");
    const back = vi.spyOn(window.history, "back"); const length = window.history.length;
    await act(async () => backLink().click()); await flush();
    expect(confirm).toHaveBeenCalledTimes(1); expect(back).not.toHaveBeenCalled(); expect(approval).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/super-admin"); expect(window.history.length).toBe(length);
  });

  it.each(["updateStore", "deleteStore", "bulkDeleteStores", "updateStoreStatus", "createUser", "updateUser", "resetPassword", "deactivateUser", "deleteUser", "toggleUserStatus", "createSubscription", "freezeSubscription", "unfreezeSubscription", "deleteSubscription", "adjustSubscriptionDuration", "setSubscriptionEndDate"])("hard-vetoes shell and native Back during pending %s without a discard prompt", async mutation => {
    await render(); await push("/super-admin/management");
    fake.pending[`superAdmin.${mutation}`] = true; await render(true);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const approval = vi.spyOn(leave, "approveNextWorkspacePop"); const back = vi.spyOn(window.history, "back");
    await act(async () => backLink().click());
    expect(back).not.toHaveBeenCalled(); expect(approval).not.toHaveBeenCalled();
    await traversal(() => window.history.back(), "/super-admin/management");
    expect(confirm).not.toHaveBeenCalled(); expect(host.querySelector('[data-milon-page="SuperAdminManagement"]')).not.toBeNull();
    fake.pending[`superAdmin.${mutation}`] = false; await render(true);
    await traversal(() => backLink().click(), "/super-admin");
  });

  it("hard-vetoes shell and native Back while a real management create dialog is pending, then allows idle Back", async () => {
    await render(); await push("/super-admin/management");
    let finish!: (value: unknown) => void;
    fake.createStore.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await render(true);
    const newStore = Array.from(host.querySelectorAll("button")).find(button => button.textContent?.trim() === "New store")!;
    await act(async () => newStore.click());
    async function input(id: string, value: string) {
      const field = document.querySelector<HTMLInputElement>(`#${id}`)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await input("milon-management-field-1", "Synthetic store");
    await input("milon-management-field-2", "synthetic-store");
    await input("milon-management-field-3", "Synthetic_Owner");
    await input("milon-management-owner-password", "SyntheticPass123");
    const submit = Array.from(document.querySelectorAll("button")).find(button => button.textContent?.trim() === "Create store")!;
    await act(async () => submit.click());
    expect(fake.createStore).toHaveBeenCalledTimes(1);
    expect(fake.createStore.mock.calls[0][0]).toMatchObject({ ownerUsername: "synthetic_owner", ownerPassword: "SyntheticPass123" });
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
    const dialog = document.querySelector('[role="dialog"]'); expect(dialog).not.toBeNull();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const approval = vi.spyOn(leave, "approveNextWorkspacePop"); const back = vi.spyOn(window.history, "back");
    await act(async () => backLink().click());
    expect(back).not.toHaveBeenCalled(); expect(approval).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
    await traversal(() => window.history.back(), "/super-admin/management");
    expect(document.querySelector('[role="dialog"]')).toBe(dialog); expect(confirm).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/super-admin/management");
    await act(async () => finish({ id: "synthetic-new-store" }));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
    await traversal(() => backLink().click(), "/super-admin");
    expect(approval).toHaveBeenCalledTimes(1);
    expect(approval).toHaveBeenCalledWith("/super-admin/management", "/super-admin");
  });
});
