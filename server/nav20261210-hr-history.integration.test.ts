// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocation } from "wouter";

const state = vi.hoisted(() => ({
  pending: false, fieldOnly: false, mutate: vi.fn(), network: vi.fn(() => { throw new Error("No network in synthetic HR integration"); }),
  principal: { openId: "synthetic-owner", role: "store_admin", storeId: "synthetic-store" },
  account: { openId: "synthetic-account", username: "synthetic-user", displayName: "Synthetic employee", employeeId: "synthetic-employee", role: "user", storeId: "synthetic-store", isActive: true, lastLogin: null },
  events: [] as Array<{ href: string; cause: string }>,
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: (key: string) => ["hrEmployees", "hrAttendance", "hrShifts", "hrPayroll"].includes(key), canManage: (key: string) => ["hrEmployees", "hrShifts", "hrPayroll"].includes(key), isLoading: false, isError: false, refetch: vi.fn() }) }));
vi.mock("@/lib/trpc", () => {
  const invalidation = { invalidate: vi.fn() };
  const client = { users: { me: { query: async () => state.principal } } };
  const utils = { client, users: { list: invalidation, availableEmployeeProfiles: invalidation }, hr: { employees: { list: invalidation } }, permissions: { get: invalidation } };
  const mutation = { useMutation: () => ({ mutate: state.mutate, isPending: false }) };
  const pendingMutation = { useMutation: () => ({ mutate: state.mutate, mutateAsync: state.mutate, isPending: state.pending }) };
  const emptyQuery = { useQuery: () => ({ data: [], isLoading: false, isError: false, isFetching: false, refetch: vi.fn() }) };
  return { trpc: {
    useUtils: () => utils,
    hr: {
      payroll: { list: emptyQuery, employeeStatement: emptyQuery, generate: pendingMutation, confirm: mutation, markPaid: mutation, voidPayment: mutation },
      shifts: { list: emptyQuery, roster: emptyQuery, create: pendingMutation, update: mutation, delete: mutation, bulkAssign: mutation, assignToEmployee: mutation },
    },
    users: {
      list: { useQuery: () => ({ data: [state.account], isLoading: false, isError: false, isFetching: false, isFetchedAfterMount: true, refetch: vi.fn() }) },
      availableEmployeeProfiles: { useQuery: () => ({ data: [{ id: "synthetic-employee", name: "Synthetic employee", linkedAccountId: "synthetic-account" }], isLoading: false, isError: false, isFetching: false, isFetchedAfterMount: true, refetch: vi.fn() }) },
      create: mutation, update: { useMutation: () => ({ mutate: state.mutate, isPending: state.pending }) }, delete: mutation, toggleActive: mutation, changePassword: mutation,
    },
  } };
});
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, language: "en", isRtl: false }) }));
vi.mock("@/components/EmployeePermissionsDialog", () => ({ EmployeePermissionsDialog: () => null, EmployeePermissionsEditor: () => null }));
vi.mock("@/components/ui/dialog", () => {
  const part = ({ children }: any) => React.createElement("div", null, children);
  return { Dialog: ({ open, children }: any) => open ? React.createElement("div", { role: "dialog" }, children) : null, DialogContent: part, DialogFooter: part, DialogHeader: part, DialogTitle: part, DialogDescription: part, useDialogComposition: () => ({ isComposing: () => false, setComposing: vi.fn(), justEndedComposing: () => false, markCompositionEnd: vi.fn() }) };
});
vi.mock("@/components/hr/workspace/HRPeopleWorkspace", async () => {
  const { default: Accounts } = await import("@/components/hr/workspace/HRStaffAccountsPanel");
  const { useHRWorkspaceLeaveGuard } = await import("@/components/hr/workspace/useHRWorkspaceLeaveGuard");
  function EmployeeForm() {
    const [draft, setDraft] = React.useState("");
    useHRWorkspaceLeaveGuard(Boolean(draft), "Synthetic employee draft", state.pending);
    return React.createElement("input", { id: "synthetic-employee-draft", value: draft, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value) });
  }
  return { default: () => state.fieldOnly ? React.createElement(EmployeeForm) : React.createElement(Accounts) };
});
vi.mock("@/components/hr/workspace/HRAttendanceWorkspace", () => ({ default: () => React.createElement("div", { "data-attendance": true }, "Synthetic attendance") }));
vi.mock("@/components/hr/workspace/HRScheduleWorkspace", async () => {
  const { HRShifts } = await import("@/components/hr/HRShifts");
  return { default: () => React.createElement(HRShifts, { embedded: true }) };
});
vi.mock("@/components/hr/workspace/HRTimeOffWorkspace", () => ({ default: () => null }));
vi.mock("@/components/hr/workspace/HREntitlementsWorkspace", () => ({ default: () => null }));

import HRManagement from "@/pages/HRManagement";
import { clearWorkspaceLeaveGuards, confirmWorkspaceLeave, installWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
function App() {
  const [path] = useLocation();
  return path === "/hr" ? React.createElement(HRManagement) : React.createElement("div", { "data-other-page": true }, path);
}
let host: HTMLDivElement;
let root: Root;
let uninstall: () => void;
const accountsHref = "/hr?tab=people&task=accounts";
const attendanceHref = "/hr?tab=attendance";
const record = (event: Event) => state.events.push({ ...(event as CustomEvent).detail });
const input = () => host.querySelector<HTMLInputElement>(state.fieldOnly ? "#synthetic-employee-draft" : "#edit-account-display-name")!;
async function render() {
  await import("@/components/hr/workspace/HRPeopleWorkspace");
  await import("@/components/hr/workspace/HRAttendanceWorkspace");
  await import("@/components/hr/workspace/HRScheduleWorkspace");
  await import("@/components/hr/workspace/HRPayrollWorkspace");
  await act(async () => { root.render(React.createElement(App)); await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function editDraft(value = "Keep this synthetic draft") {
  if (!state.fieldOnly) {
    const button = host.querySelector<HTMLButtonElement>('button[aria-label^="Edit account"]');
    expect(button, host.innerHTML).toBeTruthy(); await act(async () => button!.click());
  }
  const field = input(); expect(field, host.innerHTML).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return field;
}
async function traverse(direction: "back" | "forward", href: string, observedPops = 1) {
  let pops = 0;
  const observe = () => { pops += 1; };
  window.addEventListener("popstate", observe, true);
  try {
    await act(async () => {
      window.history[direction]();
      await vi.waitFor(() => {
        expect(pops).toBeGreaterThanOrEqual(observedPops);
        expect(`${window.location.pathname}${window.location.search}`).toBe(href);
      }, { timeout: 2000, interval: 10 });
    });
  } finally { window.removeEventListener("popstate", observe, true); }
}
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", state.network);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.pending = false; state.fieldOnly = false; state.events = []; state.mutate.mockClear(); state.network.mockClear();
  clearWorkspaceLeaveGuards(); localStorage.clear(); sessionStorage.clear();
  window.history.replaceState({ synthetic: "inventory" }, "", "/inventory");
  uninstall = installWorkspaceLeaveGuard();
  window.history.pushState({ synthetic: "attendance" }, "", attendanceHref);
  window.history.pushState({ synthetic: "accounts" }, "", accountsHref);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  window.addEventListener("milon:hr-before-navigation", record);
  vi.spyOn(window, "confirm").mockReturnValue(false);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); uninstall(); clearWorkspaceLeaveGuards();
  window.removeEventListener("milon:hr-before-navigation", record);
  expect(state.network).not.toHaveBeenCalled(); expect(state.mutate).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("INT-01/02 assembled HR native history", () => {
  it("restores the pointer on canceled account Back without replacing either entry, then preserves subsequent Back and Forward", async () => {
    await render(); const draft = await editDraft(); const length = window.history.length;
    const replacement = vi.spyOn(window.history, "replaceState");
    await traverse("back", accountsHref);
    expect(input()).toBe(draft); expect(draft.value).toBe("Keep this synthetic draft");
    expect(window.history.state.synthetic).toBe("accounts"); expect(window.history.length).toBe(length);
    expect(replacement).not.toHaveBeenCalled(); expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(state.events).toEqual([{ href: attendanceHref, cause: "history" }]);
    expect(document.body.textContent).not.toContain("Discard draft and continue");
    vi.mocked(window.confirm).mockReturnValue(true); state.events = [];
    await traverse("back", attendanceHref);
    expect(host.querySelector("[data-attendance]")).toBeTruthy(); expect(window.history.state.synthetic).toBe("attendance");
    expect(window.confirm).toHaveBeenCalledTimes(2); expect(state.events).toEqual([{ href: attendanceHref, cause: "history" }]);
    await traverse("forward", accountsHref);
    expect(window.history.state.synthetic).toBe("accounts");
    await traverse("back", attendanceHref); await traverse("back", "/inventory");
    expect(host.querySelector("[data-other-page]")).toBeTruthy(); expect(window.history.state.synthetic).toBe("inventory");
    await traverse("forward", attendanceHref); await traverse("forward", accountsHref);
    expect(window.history.state.synthetic).toBe("accounts"); expect(window.history.length).toBe(length);
    expect(replacement).not.toHaveBeenCalled(); expect(window.confirm).toHaveBeenCalledTimes(2);
  });

  it.each(["account", "employee"])("hard-vetoes pending %s intra-HR and cross-page native Back and programmatic exits until settlement", async kind => {
    state.fieldOnly = kind === "employee"; await render(); const draft = await editDraft();
    state.pending = true; await render(); vi.mocked(window.confirm).mockReturnValue(true);
    const length = window.history.length;
    await traverse("back", accountsHref);
    expect(input()).toBe(draft); expect(state.events).toEqual([{ href: attendanceHref, cause: "history" }]);
    expect(window.confirm).not.toHaveBeenCalled(); expect(confirmWorkspaceLeave(accountsHref, "/inventory")).toBe(false);
    // Remove only the witnessed attendance entry by returning to inventory and
    // branching before mounting a new pending HR workspace. No synthetic pop events.
    state.pending = false; await render(); await traverse("back", attendanceHref); await traverse("back", "/inventory");
    await act(async () => window.history.pushState({ synthetic: "direct-accounts" }, "", accountsHref));
    await render(); const crossDraft = await editDraft("Cross-page pending draft"); state.pending = true; await render();
    vi.mocked(window.confirm).mockClear(); state.events = [];
    await traverse("back", accountsHref);
    expect(input()).toBe(crossDraft); expect(crossDraft.value).toBe("Cross-page pending draft");
    expect(window.history.state.synthetic).toBe("direct-accounts"); expect(state.events).toEqual([]);
    expect(window.confirm).not.toHaveBeenCalled(); expect(confirmWorkspaceLeave(accountsHref, "/inventory")).toBe(false);
    state.pending = false; await render(); await traverse("back", "/inventory");
    expect(host.querySelector("[data-other-page]")).toBeTruthy(); expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(window.history.length).toBeLessThanOrEqual(length);
  });

  it("keeps the local HR destination click decision single and does not route it through native history veto", async () => {
    await render(); const draft = await editDraft();
    const link = host.querySelector<HTMLAnchorElement>(`[data-hr-support-navigation] a[href="${attendanceHref}"]`)!;
    await act(async () => link.click());
    expect(input()).toBe(draft); expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(state.events).toEqual([{ href: attendanceHref, cause: "destination" }]);
    vi.mocked(window.confirm).mockReturnValue(true); state.events = [];
    await act(async () => link.click());
    expect(host.querySelector("[data-attendance]")).toBeTruthy(); expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(state.events).toEqual([{ href: attendanceHref, cause: "destination" }]);
  });

  it.each(["schedule", "payroll"])("blocks actual pending %s operations for both HR and cross-page native exits without an override", async destination => {
    const href = `/hr?tab=${destination}`;
    window.history.replaceState({ synthetic: destination }, "", href);
    state.pending = true; await render();
    const surface = host.querySelector(`[data-hr-workspace-destination="${destination}"]`);
    expect(surface).toBeTruthy();
    vi.mocked(window.confirm).mockReturnValue(true);
    await traverse("back", href);
    expect(host.querySelector(`[data-hr-workspace-destination="${destination}"]`)).toBe(surface);
    expect(state.events).toEqual([{ href: attendanceHref, cause: "history" }]);
    expect(confirmWorkspaceLeave(href, "/inventory")).toBe(false); expect(window.confirm).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("Discard draft and continue");
    state.pending = false; await render(); await traverse("back", attendanceHref); await traverse("back", "/inventory");
    await act(async () => window.history.pushState({ synthetic: destination }, "", href));
    state.pending = true; await render(); state.events = [];
    await traverse("back", href);
    expect(window.history.state.synthetic).toBe(destination); expect(state.events).toEqual([]);
    expect(window.confirm).not.toHaveBeenCalled();
    state.pending = false; await render(); await traverse("back", "/inventory");
    expect(host.querySelector("[data-other-page]")).toBeTruthy(); expect(window.confirm).not.toHaveBeenCalled();
  });
});
