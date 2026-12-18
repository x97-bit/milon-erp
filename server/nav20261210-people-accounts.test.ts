// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

const state = vi.hoisted(() => ({
  principal: { openId: "owner-a", username: "owner", role: "store_admin", storeId: "store-a" },
  me: vi.fn(), list: vi.fn(), profiles: vi.fn(), permissions: vi.fn(),
  create: vi.fn(), update: vi.fn(), remove: vi.fn(), toggle: vi.fn(), ownPassword: vi.fn(), logout: vi.fn(),
  permissionSave: vi.fn(), permissionSaveAsync: vi.fn().mockResolvedValue(undefined),
  refetchList: vi.fn().mockResolvedValue(undefined), refetchProfiles: vi.fn().mockResolvedValue(undefined),
  invalidateList: vi.fn().mockResolvedValue(undefined), invalidateProfiles: vi.fn().mockResolvedValue(undefined),
  invalidateHR: vi.fn().mockResolvedValue(undefined), invalidatePermissions: vi.fn().mockResolvedValue(undefined),
  options: {} as Record<string, any>,
  pending: {} as Record<string, boolean>,
  fresh: true, listError: false, profileError: false, listFetching: false, profileFetching: false,
  accounts: [] as any[], employees: [] as any[],
  fetch: vi.fn(() => { throw new Error("Synthetic tests forbid network"); }),
}));
const rpc = vi.hoisted(() => ({ users: { me: { query: state.me } } }));
const utils = vi.hoisted(() => ({ client: rpc,
  users: { list: { invalidate: state.invalidateList }, availableEmployeeProfiles: { invalidate: state.invalidateProfiles } },
  hr: { employees: { list: { invalidate: state.invalidateHR } } }, permissions: { get: { invalidate: state.invalidatePermissions } },
}));
vi.mock("@/lib/trpc", () => {
  const mutation = (name: string, mutate: any) => ({ useMutation: (options: any) => { state.options[name] = options; return { mutate, isPending: Boolean(state.pending[name]), variables: mutate.mock.calls.at(-1)?.[0], ...(name === "permissionSave" ? { mutateAsync: state.permissionSaveAsync } : {}) }; } });
  return { trpc: { useUtils: () => utils,
    users: {
      list: { useQuery: (...args: any[]) => { state.list(...args); return { data: state.accounts, isLoading: false, isError: state.listError, isFetching: state.listFetching, isFetchedAfterMount: state.fresh, refetch: state.refetchList }; } },
      availableEmployeeProfiles: { useQuery: (...args: any[]) => { state.profiles(...args); return { data: state.employees, isLoading: false, isError: state.profileError, isFetching: state.profileFetching, isFetchedAfterMount: state.fresh, refetch: state.refetchProfiles }; } },
      create: mutation("create", state.create), update: mutation("update", state.update), delete: mutation("remove", state.remove),
      toggleActive: mutation("toggle", state.toggle), changePassword: mutation("ownPassword", state.ownPassword),
    }, permissions: { get: { useQuery: state.permissions }, save: mutation("permissionSave", state.permissionSave) },
  } };
});
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: state.logout }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/EmployeePermissionsDialog", async importOriginal => ({
  ...await importOriginal<typeof import("../client/src/components/EmployeePermissionsDialog")>(),
  EmployeePermissionsEditor: ({ value, onChange }: any) => React.createElement("button", { "data-create-permissions": true, onClick: () => onChange({ ...value, hrAttendanceView: true }) }, "Grant attendance"),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children, ...props }: any) => React.createElement("div", { ...props, role: "dialog" }, children),
  DialogHeader: ({ children, ...props }: any) => React.createElement("header", props, children),
  DialogFooter: ({ children, ...props }: any) => React.createElement("footer", props, children),
  DialogTitle: ({ children, ...props }: any) => React.createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) => React.createElement("p", props, children),
  useDialogComposition: () => ({ isComposing: () => false, setComposing: () => {}, justEndedComposing: () => false, markCompositionEnd: () => {} }),
}));
vi.mock("@/components/ui/select", () => {
  const Context = React.createContext<(id: string) => void>(() => {});
  return {
    Select: ({ children, onValueChange }: any) => React.createElement(Context.Provider, { value: onValueChange }, children),
    SelectTrigger: ({ children, ...props }: any) => React.createElement("div", props, children),
    SelectValue: () => null, SelectContent: ({ children }: any) => React.createElement("div", null, children),
    SelectItem: ({ children, value, disabled }: any) => { const select = React.useContext(Context); return React.createElement("button", { role: "option", "data-value": value, disabled, onClick: () => select(value) }, children); },
  };
});

import HRStaffAccountsPanel from "../client/src/components/hr/workspace/HRStaffAccountsPanel";
import { canManageStaffAccounts } from "../client/src/components/hr/workspace/hrStaffAccountsAccess";
import { publishSessionChange } from "../client/src/lib/sessionEvents";
import { WorkspaceLocaleProvider } from "../client/src/contexts/WorkspaceLocale";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
const byText = (text: string) => Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent?.includes(text))!;
const byLabel = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]')!;
async function render(employeeId?: string) { await act(async () => root.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(HRStaffAccountsPanel, { employeeId })))); }
async function click(button: HTMLButtonElement) { await act(async () => button.click()); }
async function type(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  await act(async () => input.dispatchEvent(new Event("input", { bubbles: true })));
}
const account = (openId: string, employeeId: string | null, username: string, storeId = "store-a") => ({ openId, employeeId, username, displayName: "Same Name", role: "user", storeId, isActive: true, lastLogin: null, employeeProfile: employeeId ? { id: employeeId, name: "Same Name", jobTitle: "Sales", departmentName: null } : null });
const row = (openId: string) => container.querySelector<HTMLElement>(`tr[data-account-id="${openId}"]`)!;
const rowAction = (openId: string, action: string) => row(openId).querySelector<HTMLButtonElement>(`button[aria-label^="${action}"]`)!;
async function leave() {
  const event = new Event("milon:hr-before-account-leave", { cancelable: true });
  await act(async () => { window.dispatchEvent(event); });
  return event;
}
const profile = (id: string, linkedAccountId: string | null = null) => ({ id, name: "Same Name", jobTitle: "Sales", departmentName: null, linkedAccountId });
const expectLinkInvalidations = () => {
  expect(state.invalidateList).toHaveBeenCalled(); expect(state.invalidateProfiles).toHaveBeenCalled();
  expect(state.invalidateHR).toHaveBeenCalled(); expect(state.invalidatePermissions).toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("React", React); vi.stubGlobal("fetch", state.fetch);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  localStorage.clear(); sessionStorage.clear(); localStorage.setItem("milon-workspace-locale", "en");
  state.principal = { openId: "owner-a", username: "owner", role: "store_admin", storeId: "store-a" };
  state.me.mockImplementation(async () => state.principal);
  state.permissions.mockImplementation(({ userId }: { userId: string }) => ({ data: { userId, ...RESTRICTED_EMPLOYEE_PERMISSIONS }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }));
  state.permissionSaveAsync.mockResolvedValue(undefined); state.invalidatePermissions.mockResolvedValue(undefined);
  state.fresh = true; state.listError = false; state.profileError = false; state.listFetching = false; state.profileFetching = false; state.options = {}; state.pending = {};
  state.accounts = [account("account-a", "employee-a", "linked-a"), account("account-b", "employee-b", "linked-b"), account("legacy-unlinked", null, "unlinked-same-name"), account("foreign-account", "employee-a", "foreign-store", "store-b")];
  state.employees = [profile("employee-a", "account-a"), profile("employee-b", "account-b"), profile("employee-new")];
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); expect(state.fetch).not.toHaveBeenCalled();
  localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

import { confirmWorkspaceLeave, installWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
describe("PPL-02 account exits and PPL-06 empty link", () => {
  it.each(["edit", "password", "permissions"])("uses one native decision for the %s account draft", async kind => {
    window.history.replaceState({}, "", "/hr?tab=people&task=accounts");
    const uninstall = installWorkspaceLeaveGuard();
    try {
      await render();
      if (kind === "edit") { await click(rowAction("account-a", "Edit account")); await type("edit-account-display-name", "Draft name"); }
      if (kind === "password") { await click(byText("Change password")); await type("own-new-password", "synthetic12"); }
      if (kind === "permissions") { await click(rowAction("account-a", "Permissions")); await click(container.querySelector<HTMLButtonElement>('[data-permission-id="hrAttendanceView"] [role="checkbox"]')!); }
      const a = document.createElement("a"); a.href = "/inventory"; a.textContent = "Attendance"; container.append(a);
      vi.mocked(window.confirm).mockClear().mockReturnValue(false);
      const event = new MouseEvent("click", { button: 0, bubbles: true, cancelable: true });
      await act(async () => a.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true); expect(window.confirm).toHaveBeenCalledTimes(1);
      expect(dialog()).not.toBeNull(); expect(state.update).not.toHaveBeenCalled(); expect(state.ownPassword).not.toHaveBeenCalled(); expect(state.permissionSave).not.toHaveBeenCalled();
      a.target = "_blank";
      const modified = new MouseEvent("click", { button: 0, ctrlKey: true, bubbles: true, cancelable: true });
      await act(async () => a.dispatchEvent(modified)); expect(modified.defaultPrevented).toBe(false); expect(window.confirm).toHaveBeenCalledTimes(1);
    } finally { uninstall(); }
  });
  it.each(["history", "destination"])("checks dirty intra-HR %s once and never opens a bypass decision", async cause => {
    await render(); await click(rowAction("account-a", "Edit account")); await type("edit-account-display-name", "History draft");
    vi.mocked(window.confirm).mockClear().mockReturnValue(false);
    const event = new CustomEvent("milon:hr-before-navigation", { cancelable: true, detail: { href: "/hr?tab=attendance", cause } });
    await act(async () => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true); expect(event.detail.handled).toBe(true); expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(container.querySelector<HTMLInputElement>("#edit-account-display-name")?.value).toBe("History draft");
    vi.mocked(window.confirm).mockReturnValue(true);
    const accepted = new CustomEvent("milon:hr-before-navigation", { cancelable: true, detail: { href: "/hr?tab=attendance", cause } });
    await act(async () => window.dispatchEvent(accepted)); expect(accepted.defaultPrevented).toBe(false); expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(state.update).not.toHaveBeenCalled();
  });
  it("hard-vetoes a running account operation for history without an overridable second dialog", async () => {
    state.pending.update = true; await render();
    const event = new CustomEvent("milon:hr-before-navigation", { cancelable: true, detail: { href: "/hr?tab=attendance", cause: "history" } });
    await act(async () => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true); expect(event.detail.handled).toBe(true); expect(window.confirm).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
  });
  it.each(["create", "update", "remove", "toggle", "ownPassword"])("hard-vetoes programmatic departure for pending %s without offering discard", async kind => {
    state.pending[kind] = true; await render();
    expect(confirmWorkspaceLeave("/hr?tab=people&task=accounts", "/inventory")).toBe(false);
    expect(window.confirm).not.toHaveBeenCalled();
    state.pending[kind] = false; await render();
    expect(confirmWorkspaceLeave("/hr?tab=people&task=accounts", "/inventory")).toBe(true);
    expect(window.confirm).not.toHaveBeenCalled();
  });
  it("does not ask again after an earlier HR handler has canceled the same event", async () => {
    await render(); await click(rowAction("account-a", "Edit account")); await type("edit-account-display-name", "Keep draft");
    const event = new CustomEvent("milon:hr-before-navigation", { cancelable: true, detail: { href: "/hr?tab=attendance", cause: "history", handled: true } });
    event.preventDefault(); await act(async () => { window.dispatchEvent(event); });
    expect(window.confirm).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLInputElement>("#edit-account-display-name")?.value).toBe("Keep draft");
  });
  it("renders the empty-state employee action as one named native link", async () => {
    state.accounts = []; state.employees = []; await render();
    const link = [...container.querySelectorAll<HTMLAnchorElement>("a")].find(a => a.textContent?.includes("Add an employee in HR first"))!;
    expect(link).toBeTruthy(); expect(link.getAttribute("href")).toBe("/hr");
    expect(link.querySelector("button,a,input")).toBeNull(); expect(link.closest("button")).toBeNull();
    link.focus(); expect(document.activeElement).toBe(link); expect(link.tabIndex).toBe(0);
    expect(window.confirm).not.toHaveBeenCalled();
  });
});
