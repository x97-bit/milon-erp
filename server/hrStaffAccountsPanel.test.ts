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

describe("bounded HR staff accounts panel (synthetic, no network/database)", () => {
  it("denies an employee despite forged browser owner hints before any sensitive hooks mount", async () => {
    sessionStorage.setItem("authRole", "store_admin"); localStorage.setItem("authRole", "admin");
    state.principal.role = "user";
    await render("employee-a");
    expect(container.textContent).toContain("only available to the store owner");
    expect(state.list).not.toHaveBeenCalled(); expect(state.profiles).not.toHaveBeenCalled(); expect(state.permissions).not.toHaveBeenCalled();
    expect(state.options).toEqual({});
  });
  it("fails closed while the server session is unresolved or rejected", async () => {
    let resolve!: (value: any) => void;
    state.me.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await render("employee-a"); expect(container.textContent).toContain("Verifying");
    expect(state.list).not.toHaveBeenCalled(); expect(state.profiles).not.toHaveBeenCalled();
    await act(async () => resolve({ ...state.principal, role: "user" }));
    expect(state.list).not.toHaveBeenCalled();
    state.me.mockRejectedValueOnce(new Error("unavailable"));
    await act(async () => publishSessionChange());
    expect(container.textContent).toContain("Could not verify"); expect(state.list).not.toHaveBeenCalled();
  });
  it("only accepts a complete verified store owner, not platform or employee roles", () => {
    expect(canManageStaffAccounts({ ...state.principal, role: "store_admin" })).toBe(true);
    for (const role of ["admin", "root", "user", "agent", "owner", ""]) expect(canManageStaffAccounts({ ...state.principal, role })).toBe(false);
    expect(canManageStaffAccounts({ ...state.principal, storeId: "" })).toBe(false);
  });
  it.each(["admin", "root"])("denies a verified %s before mounting sensitive account or permission hooks", async role => {
    state.principal.role = role;
    await render();
    expect(container.textContent).toContain("only available to the store owner");
    expect(state.list).not.toHaveBeenCalled(); expect(state.profiles).not.toHaveBeenCalled(); expect(state.permissions).not.toHaveBeenCalled();
    expect(state.options).toEqual({});
  });
  it("shows only the exact employee's compact linked account, never the same-name roster, metrics, or own session actions", async () => {
    await render("employee-a");
    expect(container.textContent).toContain("@linked-a");
    for (const name of ["@linked-b", "@unlinked-same-name", "@foreign-store", "Total accounts", "Change password", "Sign out"]) expect(container.textContent).not.toContain(name);
    expect(container.querySelector("table")).toBeNull(); expect(container.querySelector("h1")).toBeNull();
    await click(byLabel("Permissions for Same Name")); expect(state.permissions).toHaveBeenCalledWith({ userId: "account-a" }, expect.objectContaining({ enabled: true }));
  });
  it("never auto-links a same-name unlinked account; an empty profile draft fixes the exact employee ID", async () => {
    await render("employee-new"); expect(container.textContent).toContain("No sign-in account is linked");
    expect(container.textContent).not.toContain("unlinked-same-name"); await click(byText("Create an employee account"));
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(container.querySelector<HTMLInputElement>("#new-employee-profile")!.readOnly).toBe(true);
    expect(container.querySelector<HTMLInputElement>("#new-employee-profile")!.value).toContain("employee-new");
    expect(container.querySelector<HTMLInputElement>("#new-account-username")!.value).toBe("");
    expect(container.querySelector<HTMLInputElement>("#new-account-password")!.value).toBe("");
    expect(container.querySelector<HTMLInputElement>("#new-account-display-name")!.value).toBe("Same Name");
    await type("new-account-username", "New_Employee"); await type("new-account-password", "synthetic12");
    await click(byText("Next: permissions")); await click(byText("Grant attendance")); await click(byText("Create account ("));
    expect(state.create).toHaveBeenCalledWith(expect.objectContaining({ username: "new_employee", role: "user", employeeId: "employee-new", permissions: expect.objectContaining({ hrAttendanceView: true }) }));
    expect(state.update).not.toHaveBeenCalled();
    await act(async () => state.options.create.onSuccess({ success: true }, state.create.mock.calls[0][0]));
    expectLinkInvalidations(); expect(dialog()).toBeNull();
  });
  it("does not offer a foreign, inactive, missing, or empty stable employee ID for creation", async () => {
    for (const employeeId of ["missing", "", "foreign-employee"]) {
      await render(employeeId); expect(byText("Create an employee account").disabled).toBe(true);
    }
    expect(state.create).not.toHaveBeenCalled();
  });
  it("keeps a visible unlinked-only filter in owner-wide management, without assigning by name", async () => {
    await render(); expect(container.textContent).toContain("@linked-a"); expect(container.textContent).not.toContain("foreign-store");
    await act(async () => container.querySelector<HTMLInputElement>('.hr-staff-account-filter input')!.click());
    expect(container.textContent).toContain("unlinked-same-name"); expect(container.textContent).not.toContain("@linked-a"); expect(container.textContent).not.toContain("@linked-b");
    await click(byLabel("Edit account for Same Name")); expect(container.querySelector('[role="option"][data-value="employee-new"]')).not.toBeNull();
    await click(container.querySelector<HTMLButtonElement>('[role="option"][data-value="employee-new"]')!);
    await click(byText("Save changes")); expect(state.update).toHaveBeenCalledWith({ openId: "legacy-unlinked", data: expect.objectContaining({ employeeId: "employee-new" }) });
  });
  it("binds disable/delete to the displayed stable account ID and requires target-named confirmations", async () => {
    await render("employee-b"); await click(byLabel("Disable account for Same Name"));
    expect(window.confirm).toHaveBeenCalledWith("Disable account @linked-b?"); expect(state.toggle).toHaveBeenCalledWith("account-b");
    await act(async () => state.options.toggle.onSuccess({ success: true, isActive: false })); expectLinkInvalidations();
    vi.mocked(window.confirm).mockReturnValueOnce(false); await click(byLabel("Delete account for Same Name")); expect(state.remove).not.toHaveBeenCalled();
    await click(byLabel("Delete account for Same Name")); expect(state.remove).toHaveBeenCalledWith("account-b");
    expect(window.confirm).toHaveBeenCalledWith("Delete account @linked-b? The employee file will not be deleted.");
    await act(async () => state.options.remove.onSuccess({ success: true })); expectLinkInvalidations();
  });
  it("edits only the scoped account with a non-editable employee binding and refreshes both link sides", async () => {
    await render("employee-a"); await click(byLabel("Edit account for Same Name"));
    expect(container.querySelector<HTMLInputElement>("#edit-employee-profile")!.readOnly).toBe(true); expect(container.querySelector('[role="option"]')).toBeNull();
    await type("edit-account-display-name", "Renamed account"); await click(byText("Save changes"));
    expect(state.update).toHaveBeenCalledWith({ openId: "account-a", data: { displayName: "Renamed account" } });
    await act(async () => state.options.update.onSuccess()); expectLinkInvalidations();
  });
  it("synchronously discards account/permission targets and drafts when changing the exact employee ID", async () => {
    await render("employee-a"); await click(byLabel("Permissions for Same Name"));
    await render("employee-b"); expect(dialog()).toBeNull(); expect(container.textContent).toContain("@linked-b"); expect(container.textContent).not.toContain("@linked-a");
    await click(byLabel("Edit account for Same Name")); await type("edit-account-display-name", "old draft");
    await render("employee-new"); expect(dialog()).toBeNull(); await click(byText("Create an employee account"));
    expect(container.querySelector<HTMLInputElement>("#new-account-display-name")!.value).toBe("Same Name");
    expect(state.update).not.toHaveBeenCalled();
  });
  it("discards old-store cached profiles, credentials and late mutation callbacks on a session switch", async () => {
    await render("employee-new"); await click(byText("Create an employee account")); await type("new-account-username", "old-credential");
    const oldSuccess = state.options.create.onSuccess;
    let resolve!: (value: any) => void; state.me.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await act(async () => publishSessionChange()); expect(dialog()).toBeNull(); expect(container.textContent).not.toContain("old-credential");
    state.fresh = false; state.principal = { ...state.principal, openId: "owner-b", storeId: "store-b" };
    await act(async () => resolve(state.principal));
    expect(container.textContent).toContain("Loading account"); expect(container.textContent).not.toContain("Same Name");
    expect(container.querySelector('button[aria-label="Delete account for Same Name"]')).toBeNull();
    await act(async () => oldSuccess({ success: true }, {})); expect(state.invalidateProfiles).not.toHaveBeenCalled();
    state.fresh = true; state.accounts = [account("new-store-account", "employee-new", "new-store", "store-b")]; state.employees = [];
    await render("employee-new"); expect(container.textContent).toContain("@new-store"); expect(container.textContent).not.toContain("linked-a");
  });
  it("does not display cached data until fetched after mount, or on error", async () => {
    state.fresh = false; await render("employee-a"); expect(container.textContent).toContain("Loading account"); expect(container.textContent).not.toContain("@linked-a");
    expect(state.list).toHaveBeenCalledWith(undefined, expect.objectContaining({ refetchOnMount: "always", staleTime: 0 }));
    state.fresh = true; state.listError = true; await render("employee-a");
    expect(container.textContent).toContain("Cached data is not displayed"); expect(container.textContent).not.toContain("@linked-a");
  });
  it("preserves credentials and permission drafts through ordinary focus/visibility changes", async () => {
    await render("employee-new"); await click(byText("Create an employee account")); await type("new-account-username", "keep_draft"); await type("new-account-password", "synthetic12");
    await act(async () => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    expect(container.querySelector<HTMLInputElement>("#new-account-username")!.value).toBe("keep_draft");
    await click(byText("Next: permissions")); await click(byText("Grant attendance"));
    await act(async () => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    expect(container.querySelector('[data-create-permissions]')).not.toBeNull(); expect(state.me).toHaveBeenCalledTimes(1);
    await click(byText("Create account (")); expect(state.create.mock.calls[0][0].permissions.hrAttendanceView).toBe(true);
  });
  it("removes all account queries/actions on a verified role downgrade", async () => {
    await render("employee-a"); await click(byLabel("Edit account for Same Name")); state.principal.role = "user";
    const listCalls = state.list.mock.calls.length; await act(async () => publishSessionChange());
    expect(dialog()).toBeNull(); expect(container.textContent).toContain("only available to the store owner");
    expect(state.list.mock.calls).toHaveLength(listCalls); expect(state.update).not.toHaveBeenCalled();
  });
  it("links each real employee label to its encoded verified bound ID, not a same-name employee", async () => {
    const id = "employee /?&=ع";
    state.accounts[0] = { ...account("account-a", id, "linked-a"), employeeProfile: { id, name: "Real HR label", jobTitle: "Sales", departmentName: null } };
    await render();
    const link = row("account-a").querySelector<HTMLAnchorElement>("a")!;
    expect(link.textContent).toBe("Real HR label");
    expect(link.getAttribute("href")).toBe(`/hr?tab=people&task=profile&employeeId=${encodeURIComponent(id)}`);
    expect(row("account-b").querySelector("a")?.getAttribute("href")).toBe("/hr?tab=people&task=profile&employeeId=employee-b");
    expect(row("legacy-unlinked").textContent).toContain("@unlinked-same-name");
    expect(row("legacy-unlinked").textContent).toContain("Unlinked");
    expect(row("legacy-unlinked").querySelector("a")).toBeNull();
    expect(window.confirm).not.toHaveBeenCalled();
  });
  it("does not render mismatched or missing profiles as verified links or wrongly call a linked row unlinked", async () => {
    state.accounts[0].employeeProfile.id = "employee-b";
    state.accounts[1].employeeProfile = null;
    await render();
    for (const id of ["account-a", "account-b"]) {
      expect(row(id).querySelector("a")).toBeNull();
      expect(row(id).textContent).toContain("Linked file unavailable");
    }
    expect(row("legacy-unlinked").textContent).toContain("Unlinked");
  });
  it.each(["name", "password"])("allows an explicit legacy unlinked %s-only edit even when the HR directory fails", async field => {
    state.profileError = true;
    state.accounts[2].displayName = "Real legacy label";
    await render(); await click(rowAction("legacy-unlinked", "Edit account"));
    expect(dialog().textContent).toContain("Real legacy label");
    expect(dialog().textContent).toContain("@unlinked-same-name");
    expect(dialog().textContent).toContain("This legacy account is unlinked");
    expect(dialog().textContent).toContain("Could not load HR files");
    await type(field === "name" ? "edit-account-display-name" : "edit-account-password", field === "name" ? "Explicit legacy name" : "synthetic12");
    await click(byText("Save changes"));
    expect(state.update).toHaveBeenCalledWith({ openId: "legacy-unlinked", data: field === "name" ? { displayName: "Explicit legacy name" } : { password: "synthetic12" } });
    expect(state.update.mock.calls[0][0].data).not.toHaveProperty("employeeId");
    expect(state.create).not.toHaveBeenCalled();
    expect(state.accounts[2].employeeId).toBeNull();
  });
  it("does not mutate an unchanged legacy account, infer its link from a name, or replace its label when explicitly linking", async () => {
    state.accounts[2].displayName = "";
    await render(); await click(rowAction("legacy-unlinked", "Edit account"));
    await click(byText("Save changes"));
    expect(state.update).not.toHaveBeenCalled(); expect(window.confirm).not.toHaveBeenCalled();
    await click(container.querySelector<HTMLButtonElement>('[role="option"][data-value="employee-new"]')!);
    expect(container.querySelector<HTMLInputElement>("#edit-account-display-name")!.value).toBe("");
    await click(byText("Save changes"));
    expect(state.update).toHaveBeenCalledWith({ openId: "legacy-unlinked", data: { employeeId: "employee-new" } });
  });
  it("retains a linked ID for ordinary edits even if the original profile is inactive or unavailable", async () => {
    state.employees = [profile("employee-new")];
    state.accounts[0].employeeProfile = null;
    await render(); await click(rowAction("account-a", "Edit account"));
    await type("edit-account-password", "synthetic12"); await click(byText("Save changes"));
    expect(state.update).toHaveBeenCalledWith({ openId: "account-a", data: { password: "synthetic12" } });
    expect(state.update.mock.calls[0][0].data).not.toHaveProperty("employeeId");
  });
  it.each(["account-a", "legacy-unlinked"])("does not send an automatic binding replacement or unlink after %s is updated by a refetch", async openId => {
    await render(); await click(rowAction(openId, "Edit account")); await type("edit-account-display-name", "Explicit draft");
    const index = state.accounts.findIndex(item => item.openId === openId);
    state.accounts[index] = account(openId, "employee-new", state.accounts[index].username);
    state.employees = [profile("employee-a"), profile("employee-new", openId)]; await render();
    await click(byText("Save changes"));
    expect(state.update).toHaveBeenCalledWith({ openId, data: { displayName: "Explicit draft" } });
    expect(state.update.mock.calls[0][0].data).not.toHaveProperty("employeeId");
  });
  it("refuses removal of a linked ID or a replacement that is no longer an available unlinked file", async () => {
    state.employees.push(profile(""));
    await render(); await click(rowAction("account-a", "Edit account"));
    await click(container.querySelector<HTMLButtonElement>('[role="option"][data-value=""]')!);
    await type("edit-account-display-name", "Explicit edit"); await click(byText("Save changes"));
    expect(state.update).not.toHaveBeenCalled();
    await click(container.querySelector<HTMLButtonElement>('[role="option"][data-value="employee-new"]')!);
    state.employees = [profile("employee-a", "account-a"), profile("employee-new", "another-account")];
    await render(); await click(byText("Save changes")); expect(state.update).not.toHaveBeenCalled();
    state.employees = [profile("employee-a", "account-a")];
    await render(); await click(byText("Save changes")); expect(state.update).not.toHaveBeenCalled();
    state.employees.push(profile("employee-new")); await render(); await click(byText("Save changes"));
    expect(state.update).toHaveBeenCalledWith({ openId: "account-a", data: { displayName: "Explicit edit", employeeId: "employee-new" } });
  });
  it("still requires an explicitly selected active unlinked employee ID for store-wide creation", async () => {
    await render(); await click(byText("Create an employee account"));
    await type("new-account-username", "synthetic_user"); await type("new-account-password", "synthetic12");
    await click(byText("Next: permissions"));
    expect(container.querySelector('[data-create-account-step="account"]')).not.toBeNull();
    expect(state.create).not.toHaveBeenCalled();
    await click(container.querySelector<HTMLButtonElement>('[role="option"][data-value="employee-new"]')!);
    await click(byText("Next: permissions")); await click(byText("Create account ("));
    expect(state.create).toHaveBeenCalledWith(expect.objectContaining({ employeeId: "employee-new" }));
  });
  it.each(["roster", "create", "edit", "password", "permissions"])("does not confirm routine clean navigation from %s", async surface => {
    await render(surface === "create" ? "employee-new" : undefined);
    if (surface === "create") await click(byText("Create an employee account"));
    if (surface === "edit") await click(rowAction("account-a", "Edit account"));
    if (surface === "password") await click(byText("Change password"));
    if (surface === "permissions") await click(rowAction("account-a", "Permissions for"));
    if (surface === "roster") {
      await type("employee-accounts-search", "linked");
      await act(async () => container.querySelector<HTMLInputElement>('.hr-staff-account-filter input')!.click());
    }
    expect((await leave()).defaultPrevented).toBe(false);
    expect(window.confirm).not.toHaveBeenCalled();
  });
  it.each(["create", "edit", "password", "permissions"])("confirms dirty %s navigation and preserves the draft when declined", async surface => {
    const scope = surface === "create" ? "employee-new" : undefined;
    await render(scope);
    if (surface === "create") { await click(byText("Create an employee account")); await type("new-account-username", "keep_draft"); }
    if (surface === "edit") { await click(rowAction("account-a", "Edit account")); await type("edit-account-display-name", "keep draft"); }
    if (surface === "password") { await click(byText("Change password")); await type("own-current-password", "keep secret"); }
    if (surface === "permissions") {
      await click(rowAction("account-a", "Permissions for"));
      await click(container.querySelector<HTMLButtonElement>('[data-permission-id="hrAttendanceView"] [role="checkbox"]')!);
    }
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    expect((await leave()).defaultPrevented).toBe(true); expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(dialog()).not.toBeNull();
    await render(scope); // ordinary query observer rerender does not redefine the baseline
    expect((await leave()).defaultPrevented).toBe(false); expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(state.create).not.toHaveBeenCalled(); expect(state.update).not.toHaveBeenCalled(); expect(state.ownPassword).not.toHaveBeenCalled();
  });
  it("guards create-permission drafts and clears dirty state after changes are reverted", async () => {
    await render("employee-new"); await click(byText("Create an employee account"));
    await type("new-account-username", "draft"); await type("new-account-password", "synthetic12");
    await click(byText("Next: permissions")); await click(byText("Grant attendance"));
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    expect((await leave()).defaultPrevented).toBe(true); expect(container.querySelector('[data-create-permissions]')).not.toBeNull();
    await click(byText("Back")); await type("new-account-username", ""); await type("new-account-password", "");
    // The permission delta alone remains dirty after reverting credentials.
    vi.mocked(window.confirm).mockReturnValueOnce(false); expect((await leave()).defaultPrevented).toBe(true);
    await click(byText("Cancel")); expect(dialog()).toBeNull();
    vi.mocked(window.confirm).mockClear();
    expect((await leave()).defaultPrevented).toBe(false); expect(window.confirm).not.toHaveBeenCalled();
  });
  it.each(["create", "update", "remove", "toggle", "ownPassword", "permissionSave"])("refuses navigation during pending %s without a discard prompt", async operation => {
    await render();
    if (operation === "permissionSave") await click(rowAction("account-a", "Permissions for"));
    state.pending[operation] = true; await render();
    expect((await leave()).defaultPrevented).toBe(true); expect(window.confirm).not.toHaveBeenCalled();
    state.pending[operation] = false; await render();
    expect((await leave()).defaultPrevented).toBe(false); expect(window.confirm).not.toHaveBeenCalled();
  });
  it.each(["create", "edit", "password", "permissions"])("does not prompt after %s draft fields are restored to the opening snapshot", async surface => {
    await render(surface === "create" ? "employee-new" : undefined);
    if (surface === "create") { await click(byText("Create an employee account")); await type("new-account-username", "draft"); await type("new-account-username", ""); }
    if (surface === "edit") { await click(rowAction("account-a", "Edit account")); await type("edit-account-display-name", "draft"); await type("edit-account-display-name", "Same Name"); }
    if (surface === "password") { await click(byText("Change password")); await type("own-new-password", "secret"); await type("own-new-password", ""); }
    if (surface === "permissions") {
      await click(rowAction("account-a", "Permissions for"));
      const toggle = () => container.querySelector<HTMLButtonElement>('[data-permission-id="hrAttendanceView"] [role="checkbox"]')!;
      await click(toggle()); await click(toggle());
    }
    expect((await leave()).defaultPrevented).toBe(false); expect(window.confirm).not.toHaveBeenCalled();
  });
  it.each(["create", "edit", "password", "permissions"])("guards dirty %s dialog cancellation and allows confirmed discard", async surface => {
    await render(surface === "create" ? "employee-new" : undefined);
    if (surface === "create") { await click(byText("Create an employee account")); await type("new-account-username", "keep draft"); }
    if (surface === "edit") { await click(rowAction("account-a", "Edit account")); await type("edit-account-display-name", "keep draft"); }
    if (surface === "password") { await click(byText("Change password")); await type("own-current-password", "keep secret"); }
    if (surface === "permissions") {
      await click(rowAction("account-a", "Permissions for"));
      await click(container.querySelector<HTMLButtonElement>('[data-permission-id="hrAttendanceView"] [role="checkbox"]')!);
    }
    vi.mocked(window.confirm).mockReturnValueOnce(false); await click(byText("Cancel")); expect(dialog()).not.toBeNull();
    await click(byText("Cancel")); expect(dialog()).toBeNull();
    vi.mocked(window.confirm).mockClear(); expect((await leave()).defaultPrevented).toBe(false); expect(window.confirm).not.toHaveBeenCalled();
  });
  it("keeps permission changes after a failed save and still requires a dirty-navigation confirmation", async () => {
    state.permissionSaveAsync.mockRejectedValueOnce(new Error("Synthetic permission save failed"));
    await render(); await click(rowAction("account-a", "Permissions for"));
    await click(container.querySelector<HTMLButtonElement>('[data-permission-id="hrAttendanceView"] [role="checkbox"]')!);
    await click(byText("Review & save permissions"));
    await click(container.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="Confirm financial or HR permission grants"]')!);
    await click(byText("Confirm save"));
    expect(dialog().textContent).toContain("Synthetic permission save failed");
    expect(container.querySelector('[data-permission-id="hrAttendanceView"] [role="checkbox"]')!.getAttribute("aria-checked")).toBe("true");
    vi.mocked(window.confirm).mockReturnValueOnce(false); expect((await leave()).defaultPrevented).toBe(true); expect(window.confirm).toHaveBeenCalledTimes(1);
  });
  it("keeps permissions navigation locked through awaited invalidation after the mutation resolves", async () => {
    let resolveSave!: (value?: unknown) => void, resolveInvalidate!: (value?: unknown) => void;
    state.permissionSaveAsync.mockImplementationOnce(() => new Promise(resolve => { resolveSave = resolve; }));
    state.invalidatePermissions.mockImplementationOnce(() => new Promise(resolve => { resolveInvalidate = resolve; }));
    await render(); await click(rowAction("account-a", "Permissions for"));
    await click(container.querySelector<HTMLButtonElement>('[data-permission-id="hrAttendanceView"] [role="checkbox"]')!);
    await click(byText("Review & save permissions"));
    await click(container.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="Confirm financial or HR permission grants"]')!);
    await click(byText("Confirm save"));
    expect((await leave()).defaultPrevented).toBe(true); expect(window.confirm).not.toHaveBeenCalled();
    await act(async () => resolveSave());
    expect((await leave()).defaultPrevented).toBe(true); expect(window.confirm).not.toHaveBeenCalled();
    await act(async () => resolveInvalidate());
    expect(dialog()).toBeNull(); expect((await leave()).defaultPrevented).toBe(false);
    expect(state.invalidateList).not.toHaveBeenCalled(); expect(state.invalidateProfiles).not.toHaveBeenCalled();
  });
  it("guards employee-name clicks and sign-out using the same cancelable leave event", async () => {
    await render(); await click(rowAction("account-a", "Edit account")); await type("edit-account-display-name", "keep draft");
    vi.mocked(window.confirm).mockReturnValue(false);
    const linkClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => row("account-b").querySelector("a")!.dispatchEvent(linkClick));
    expect(linkClick.defaultPrevented).toBe(true); expect(dialog()).not.toBeNull();
    await click(byText("Sign out")); expect(state.logout).not.toHaveBeenCalled();
    vi.mocked(window.confirm).mockReturnValue(true); await click(byText("Sign out")); expect(state.logout).toHaveBeenCalledTimes(1);
  });
  it("preserves an edit draft during refetch/retry and failed mutation, without unused refetch promises clearing it", async () => {
    await render(); await click(rowAction("account-a", "Edit account")); await type("edit-account-display-name", "keep through retry"); await type("edit-account-password", "synthetic12");
    state.listFetching = true; state.profileFetching = true; await render();
    await click(byLabel("Refresh staff accounts")); expect(state.refetchList).toHaveBeenCalledTimes(1);
    state.listFetching = false; state.profileFetching = false; state.profileError = true; await render();
    await click(byText("Retry employee files")); expect(state.refetchProfiles).toHaveBeenCalledTimes(1);
    state.profileError = false; await render();
    await click(byText("Save changes")); await act(async () => state.options.update.onError(new Error("synthetic failure")));
    expect(container.querySelector<HTMLInputElement>("#edit-account-display-name")!.value).toBe("keep through retry");
    expect(container.querySelector<HTMLInputElement>("#edit-account-password")!.value).toBe("synthetic12");
    vi.mocked(window.confirm).mockReturnValueOnce(false); expect((await leave()).defaultPrevented).toBe(true);
  });
  it("does not refresh links on clean permissions dismissal or prompt after a successful saved edit", async () => {
    await render(); await click(rowAction("account-a", "Permissions for")); await click(byText("Cancel"));
    expect(state.invalidateList).not.toHaveBeenCalled(); expect(state.invalidateProfiles).not.toHaveBeenCalled(); expect(window.confirm).not.toHaveBeenCalled();
    await click(rowAction("account-a", "Edit account")); await type("edit-account-display-name", "saved name"); await click(byText("Save changes"));
    await act(async () => state.options.update.onSuccess()); vi.mocked(window.confirm).mockClear();
    expect((await leave()).defaultPrevented).toBe(false); expect(window.confirm).not.toHaveBeenCalled();
  });
  it("retains existing attendance latest-history labels and does not introduce a separate audit UI", async () => {
    state.accounts[0].attendance = { today: null, latest: { date: "2026-12-02", status: "present" } };
    state.accounts[1].attendance = { today: { date: "2026-12-08", status: "late" }, latest: { date: "2026-12-08", status: "late" } };
    await render();
    expect(row("account-a").textContent).toContain("No record today"); expect(row("account-a").textContent).toContain("Last record: 2026-12-02");
    expect(row("account-b").textContent).toContain("Late"); expect(row("account-b").textContent).toContain("2026-12-08");
    expect(container.textContent).not.toMatch(/audit|سجل التدقيق/i);
  });
  it("removes the leave listener when authorization unmounts the sensitive panel", async () => {
    await render("employee-a"); await click(byLabel("Edit account for Same Name")); await type("edit-account-display-name", "old session draft");
    state.principal.role = "root"; await act(async () => publishSessionChange());
    expect((await leave()).defaultPrevented).toBe(false); expect(window.confirm).not.toHaveBeenCalled();
  });
  it("has no admin URL or duplicate full-page layout and overrides global icon widths by scoped specificity", () => {
    const panel = readFileSync("client/src/components/hr/workspace/HRStaffAccountsPanel.tsx", "utf8");
    const css = readFileSync("client/src/components/hr/workspace/hrStaffAccountsPanel.css", "utf8");
    expect(panel).not.toMatch(/href=["']\/admin|<CounterPage\b|<CounterPageHeader\b/);
    expect(css).toContain('.hr-staff-accounts-panel.pearl-branch-admin .hr-staff-account-actions[data-table-actions] button.hr-staff-permissions-action[data-counter-button]');
    expect(css).toContain("min-width: 132px"); expect(css).toContain("flex-wrap: wrap"); expect(css).toContain("@media (max-width: 640px)");
  });
});
