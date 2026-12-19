// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";
import { employeeEditableKeys, ownerOnlyPermissionKeys, snapshotEmployeePermissions } from "../client/src/config/employeePermissionCatalog";
import { employeePermissionPresets } from "../client/src/lib/employeePermissionsUi";

const calls = vi.hoisted(() => ({ client: { users: { me: { query: vi.fn() } } }, confirm: vi.fn(), query: vi.fn(), list: vi.fn(), save: vi.fn(), create: vi.fn(), update: vi.fn(), retry: vi.fn(), invalidate: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ client: calls.client, users: { list: { invalidate: calls.invalidate }, availableEmployeeProfiles: { invalidate: calls.invalidate } }, hr: { employees: { list: { invalidate: calls.invalidate } } }, permissions: { get: { invalidate: calls.invalidate } } }),
  permissions: { get: { useQuery: calls.query }, save: { useMutation: () => ({ mutateAsync: calls.save, isPending: false }) } },
  users: {
    list: { useQuery: calls.list },
    availableEmployeeProfiles: { useQuery: () => ({ data: [{ id: "test-employee", name: "Fixture employee", linkedAccountId: null, jobTitle: "Sales", departmentName: null }], isLoading: false, isFetchedAfterMount: true }) },
    create: { useMutation: () => ({ mutate: calls.create, isPending: false }) },
    update: { useMutation: () => ({ mutate: calls.update, isPending: false }) },
    delete: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    toggleActive: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    changePassword: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
  },
} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn() }) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children, ...props }: any) => React.createElement("header", props, children),
  DialogFooter: ({ children, ...props }: any) => React.createElement("footer", props, children),
  DialogTitle: ({ children, ...props }: any) => React.createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) => React.createElement("p", props, children),
}));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant, size, ...props }: any) => React.createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));
vi.mock("@/components/ui/checkbox", () => ({ Checkbox: ({ checked, onCheckedChange, ...props }: any) => React.createElement("button", { ...props, type: "button", role: "checkbox", "aria-checked": checked, onClick: () => onCheckedChange?.(checked !== true) }) }));
vi.mock("@/components/ui/select", () => {
  const Context = React.createContext<(id: string) => void>(() => undefined);
  return {
    Select: ({ onValueChange, children }: any) => React.createElement(Context.Provider, { value: onValueChange }, children),
    SelectTrigger: ({ children, ...props }: any) => React.createElement("div", props, children),
    SelectValue: () => null,
    SelectContent: ({ children }: any) => React.createElement("div", null, children),
    SelectItem: ({ value, disabled, children }: any) => { const select = React.useContext(Context); return React.createElement("button", { role: "option", "data-value": value, disabled, onClick: () => select(value) }, children); },
  };
});

import { WorkspaceLocaleProvider } from "../client/src/contexts/WorkspaceLocale";
import { EmployeePermissionsDialog, EmployeePermissionsEditor, applyEmployeePermissionTemplate, employeePermissionPresentationKind, getEmployeePermissionDiff } from "../client/src/components/EmployeePermissionsDialog";
import { RoleSelector } from "../client/src/components/RoleSelector";
import HRStaffAccountsPanel from "../client/src/components/hr/workspace/HRStaffAccountsPanel";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).React ??= React;
const account = { openId: "test-staff", storeId: "fixture-store", role: "user", username: "fixture-staff" };
const button = (node: ParentNode, label: string) => Array.from(node.querySelectorAll("button")).find(el => el.textContent?.replace(/\s+/g, " ").includes(label)) as HTMLButtonElement;
const checkbox = (node: ParentNode, label: string) => node.querySelector(`[role="checkbox"][aria-label="${label}"]`) as HTMLButtonElement;
const type = (input: HTMLInputElement, value: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); };
function DraftHarness() { const [value, setValue] = React.useState(() => snapshotEmployeePermissions(RESTRICTED_EMPLOYEE_PERMISSIONS)); return React.createElement(EmployeePermissionsEditor, { value, onChange: setValue }); }

describe("Pearl staff/grants — presentation preserves real contracts", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    calls.client.users.me.query.mockResolvedValue({ openId: "owner-1", storeId: "fixture-store", role: "store_admin", username: "fixture-owner" });
    calls.confirm.mockReturnValue(true); vi.stubGlobal("confirm", calls.confirm);
    calls.query.mockReturnValue({ data: { userId: account.openId, ...RESTRICTED_EMPLOYEE_PERMISSIONS }, isLoading: false, isFetching: false, isError: false, refetch: calls.retry });
    calls.list.mockReturnValue({ data: [], isLoading: false, isError: false, isFetchedAfterMount: true, refetch: calls.retry });
    calls.save.mockResolvedValue({ success: true });
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks(); vi.unstubAllGlobals(); });
  const render = async (child: React.ReactElement) => act(async () => root.render(React.createElement(WorkspaceLocaleProvider, null, child)));

  it("renders exactly all 57 delegable leaves once in explicit view/manage/operate lanes", async () => {
    await render(React.createElement(DraftHarness));
    const leaves = Array.from(container.querySelectorAll("[data-permission-leaf]"));
    expect(leaves).toHaveLength(57);
    expect(new Set(leaves.map(el => el.getAttribute("data-permission-id")))).toEqual(new Set(employeeEditableKeys));
    leaves.forEach(el => expect(el.closest("[data-permission-kind]")?.getAttribute("data-permission-kind")).toBe(employeePermissionPresentationKind(el.getAttribute("data-permission-id") as any)));
    for (const key of ownerOnlyPermissionKeys) expect(container.querySelector(`[data-permission-id="${key}"]`)).toBeNull();
    expect(employeePermissionPresentationKind("accountingView")).toBe("view");
    expect(employeePermissionPresentationKind("accountingManage")).toBe("manage");
    expect(employeePermissionPresentationKind("cashRegisterOperate")).toBe("operate");
    expect(container.querySelector('[data-permission-id="cashRegisterOperate"]')?.textContent).toContain("أي منح محاسبية إضافية تُراجع مستقلة");
  });

  it("branch manager previews only, then applies the unchanged template to the draft, never saving automatically", async () => {
    await render(React.createElement(DraftHarness));
    const before = checkbox(container, "تعديل البيع").getAttribute("aria-checked");
    await act(async () => button(container, "مدير فرع").click());
    expect(container.querySelector("[data-template-preview]")).toBeTruthy();
    expect(checkbox(container, "تعديل البيع").getAttribute("aria-checked")).toBe(before);
    expect(calls.save).not.toHaveBeenCalled();
    await act(async () => button(container, "تأكيد تطبيق القالب").click());
    const selected = Array.from(container.querySelectorAll('[data-permission-leaf][data-selected="true"]')).map(el => el.getAttribute("data-permission-id"));
    expect(new Set(selected)).toEqual(new Set(employeePermissionPresets.branchManager));
    for (const key of ["journalView", "hrPayrollView", "hrPayrollManage", "settingsAccess", "trashAccess"]) expect(selected).not.toContain(key);
    expect(container.querySelector("[data-branch-template-scope]")?.textContent).toContain("ليس ترقية إلى مالك أو مدير نظام");
    expect(calls.create).not.toHaveBeenCalled(); expect(calls.save).not.toHaveBeenCalled();
  });

  it("explicit manage controls do not infer view dependencies or save from a checkbox", async () => {
    await render(React.createElement(DraftHarness));
    expect(checkbox(container, "عرض المصروفات والإقفال").getAttribute("aria-checked")).toBe("false");
    await act(async () => checkbox(container, "إدارة المصروفات والمحاسبة").click());
    expect(checkbox(container, "إدارة المصروفات والمحاسبة").getAttribute("aria-checked")).toBe("true");
    expect(checkbox(container, "عرض المصروفات والإقفال").getAttribute("aria-checked")).toBe("false");
    expect(calls.save).not.toHaveBeenCalled();
  });

  it("template keeps legacy owner-only values unchanged but excludes them from the diff", () => {
    const baseline = snapshotEmployeePermissions({ ...RESTRICTED_EMPLOYEE_PERMISSIONS, usersManage: true, backupAccess: true });
    const draft = applyEmployeePermissionTemplate(baseline, employeePermissionPresets.branchManager);
    expect(draft.usersManage).toBe(true); expect(draft.backupAccess).toBe(true);
    expect(getEmployeePermissionDiff(baseline, draft).map(x => x.id)).not.toContain("usersManage");
    expect(getEmployeePermissionDiff(baseline, draft).map(x => x.id)).not.toContain("backupAccess");
  });

  it("workspace locale changes all editor copy/direction without changing any grants", async () => {
    await render(React.createElement(DraftHarness));
    const grants = () => Array.from(container.querySelectorAll('[data-permission-leaf]'), leaf => ({
      id: leaf.getAttribute("data-permission-id"), selected: leaf.getAttribute("data-selected"),
    }));
    const before = grants();
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="لغة مساحة العمل"]');
    expect(select).not.toBeNull();
    expect(select!.value).toBe("ar");
    expect(select!.disabled).toBe(false);
    expect(Array.from(select!.options, option => option.value)).toEqual(["ar", "en", "ckb"]);
    await act(async () => { select!.value = "en"; select!.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(select!.value).toBe("en");
    expect(select!.getAttribute("aria-label")).toBe("Workspace language");
    expect(document.documentElement.lang).toBe("en"); expect(document.documentElement.dir).toBe("ltr");
    expect(container.querySelector("[data-permission-editor]")?.getAttribute("dir")).toBe("ltr");
    expect(container.textContent).toContain("Workspace language");
    expect(container.textContent).toContain("A title is not a grant");
    expect(checkbox(container, "View payroll")).toBeTruthy();
    expect(grants()).toEqual(before);
    expect(calls.save).not.toHaveBeenCalled();
    expect(calls.create).not.toHaveBeenCalled();
    expect(calls.update).not.toHaveBeenCalled();
  });

  it("review requires sensitive-grant confirmation and saves only the changed scoped key", async () => {
    await render(React.createElement(EmployeePermissionsDialog, { account, onClose: vi.fn() }));
    await act(async () => checkbox(container, "عرض البصمة").click());
    expect(calls.save).not.toHaveBeenCalled();
    await act(async () => button(container, "مراجعة وحفظ الصلاحيات").click());
    expect(button(container, "تأكيد الحفظ").disabled).toBe(true);
    await act(async () => checkbox(container, "تأكيد منح صلاحيات المال أو الموارد البشرية").click());
    await act(async () => button(container, "تأكيد الحفظ").click());
    expect(calls.save).toHaveBeenCalledOnce();
    expect(calls.save).toHaveBeenCalledWith({ userId: account.openId, permissions: { hrAttendanceView: true } });
    expect(calls.invalidate).toHaveBeenCalledWith({ userId: account.openId });
  });

  it("waits for the target snapshot and keeps failed saves unapplied for retry", async () => {
    calls.query.mockReturnValue({ data: { userId: "different-account", ...RESTRICTED_EMPLOYEE_PERMISSIONS }, isLoading: false, isFetching: false, isError: false, refetch: calls.retry });
    await render(React.createElement(EmployeePermissionsDialog, { account, onClose: vi.fn() }));
    expect(container.querySelector("[data-permission-leaf]")).toBeNull(); expect(container.textContent).toContain("جارٍ تحميل الصلاحيات");
    calls.query.mockReturnValue({ data: { userId: account.openId, ...RESTRICTED_EMPLOYEE_PERMISSIONS }, isLoading: false, isFetching: false, isError: false, refetch: calls.retry });
    const close = vi.fn(); await render(React.createElement(EmployeePermissionsDialog, { account, onClose: close }));
    await act(async () => checkbox(container, "تعديل البيع").click());
    await act(async () => button(container, "مراجعة وحفظ الصلاحيات").click());
    calls.save.mockRejectedValueOnce(new Error("Fixture failure"));
    await act(async () => button(container, "تأكيد الحفظ").click());
    expect(close).not.toHaveBeenCalled(); expect(container.textContent).toContain("Fixture failure");
    expect(checkbox(container, "تعديل البيع").getAttribute("aria-checked")).toBe("true");
    await act(async () => button(container, "تأكيد الحفظ").click()); expect(close).toHaveBeenCalledOnce();
  });

  it("role choices retain exactly user/store_admin and expose accessible selection", async () => {
    const change = vi.fn(); await render(React.createElement(RoleSelector, { value: "user", onValueChange: change }));
    const options = container.querySelectorAll("button[aria-pressed]"); expect(options).toHaveLength(2);
    expect(options[1].getAttribute("aria-pressed")).toBe("true");
    await act(async () => button(container, "صاحب متجر").click()); expect(change).toHaveBeenCalledWith("store_admin");
    await act(async () => (options[1] as HTMLButtonElement).click()); expect(change).toHaveBeenLastCalledWith("user");
    expect(container.textContent).toContain("لا يحوّل الموظف إلى صاحب متجر");
  });

  it("denies account-management presentation to a regular employee without inventing branch manager as a role", async () => {
    sessionStorage.setItem("authRole", "store_admin");
    calls.client.users.me.query.mockResolvedValue({ openId: "test-staff", storeId: "fixture-store", role: "user" });
    await render(React.createElement(HRStaffAccountsPanel));
    expect(container.querySelector('[role="alert"]')).not.toBeNull(); expect(button(container, "إنشاء حساب لموظف")).toBeUndefined();
    expect(calls.list).not.toHaveBeenCalled();
    expect(calls.create).not.toHaveBeenCalled();
  });

  it("English creation keeps two steps and the exact employee payload with no owner flags", async () => {
    localStorage.setItem("milon-workspace-locale", "en"); sessionStorage.setItem("authRole", "store_admin");
    await render(React.createElement(HRStaffAccountsPanel)); await act(async () => button(container, "Create an employee account").click());
    const dialog = container.querySelector('[role="dialog"]')!;
    await act(async () => (dialog.querySelector('[role="option"][data-value="test-employee"]') as HTMLButtonElement).click());
    await act(async () => type(dialog.querySelector("#new-account-username")!, "Fixture_1"));
    await act(async () => type(dialog.querySelector("#new-account-password")!, "secret12"));
    await act(async () => button(dialog, "Next: permissions").click());
    expect(dialog.getAttribute("data-create-account-step")).toBe("permissions"); expect(dialog.getAttribute("dir")).toBe("ltr");
    expect(dialog.textContent).toContain("Workspace language");
    await act(async () => button(dialog, "Create account (").click());
    expect(calls.create).toHaveBeenCalledOnce();
    const payload = calls.create.mock.calls[0][0];
    expect(payload).toMatchObject({ username: "fixture_1", password: "secret12", displayName: "Fixture employee", role: "user", employeeId: "test-employee" });
    expect(Object.keys(payload.permissions).sort()).toEqual([...employeeEditableKeys].sort());
    ownerOnlyPermissionKeys.forEach(key => expect(payload.permissions).not.toHaveProperty(key));
    expect(payload.permissions).toEqual(Object.fromEntries(employeeEditableKeys.map(key => [key, RESTRICTED_EMPLOYEE_PERMISSIONS[key] === true])));
  });

  it("account editing sends only changed data with the same scoped openId and no role promotion", async () => {
    sessionStorage.setItem("authRole", "store_admin");
    const staff = { ...account, displayName: "Fixture employee", isActive: true, employeeId: "test-employee", employeeProfile: { name: "Fixture employee", jobTitle: "Sales", departmentName: null }, attendance: null, lastLogin: null };
    calls.list.mockReturnValue({ data: [staff], isLoading: false, isError: false, isFetchedAfterMount: true, refetch: calls.retry });
    await render(React.createElement(HRStaffAccountsPanel));
    await act(async () => (container.querySelector('[aria-label="تعديل حساب Fixture employee"]') as HTMLButtonElement).click());
    await act(async () => type(container.querySelector("#edit-account-display-name")!, "Updated fixture"));
    await act(async () => button(container, "حفظ التغييرات").click());
    expect(calls.confirm).toHaveBeenCalledWith(expect.stringContaining("@fixture-staff"));
    expect(calls.update).toHaveBeenCalledWith({ openId: account.openId, data: { displayName: "Updated fixture" } });
    expect(calls.update.mock.calls[0][0].data).not.toHaveProperty("role");
    expect(calls.update.mock.calls[0][0].data).not.toHaveProperty("storeId");
  });

  it("staff listing filters admin rows and gives distinct search/retry states", async () => {
    const staff = { ...account, displayName: "Fixture employee", isActive: true, employeeProfile: null, attendance: null };
    calls.list.mockReturnValue({ data: [staff, { openId: "admin", storeId: "fixture-store", role: "admin", username: "must-not-display" }, { ...staff, openId: "other-store-staff", storeId: "other-store", username: "other-store-only", displayName: "Other store only" }], isLoading: false, isError: false, isFetchedAfterMount: true, refetch: calls.retry });
    await render(React.createElement(HRStaffAccountsPanel)); expect(container.textContent).not.toContain("must-not-display");
    expect(container.textContent).not.toContain("other-store-only");
    await act(async () => type(container.querySelector("#employee-accounts-search")!, "no match"));
    expect(container.textContent).toContain("لا يوجد حساب يطابق البحث");
    await act(async () => button(container, "مسح البحث").click()); expect(container.textContent).toContain("Fixture employee");
    calls.list.mockReturnValue({ data: [staff], isLoading: false, isError: true, isFetchedAfterMount: true, refetch: calls.retry });
    await render(React.createElement(HRStaffAccountsPanel)); expect(container.querySelector("[data-table-actions]")).toBeNull();
    expect(container.textContent).not.toContain("Fixture employee");
    await act(async () => button(container, "إعادة المحاولة").click()); expect(calls.retry).toHaveBeenCalledOnce();
  });

  it("owned stylesheet has only Pearl colors, logical layout and mobile/safe-area/focus rules", () => {
    const css = readFileSync("client/src/styles/pearl-11-branch.css", "utf8");
    const colors = new Set(css.match(/#[0-9a-f]{6}/gi)?.map(color => color.toUpperCase()));
    expect(colors).toEqual(new Set(["#F5F6F8", "#FFFFFF", "#DCE1E7", "#18283E", "#5D6A7A", "#25634A", "#815800", "#9C3542"]));
    expect(css).toContain("safe-area-inset-bottom"); expect(css).toContain("prefers-reduced-motion"); expect(css).toContain("max-width: 700px");
    expect(css).toContain("focus-visible"); expect(css).toContain("min-block-size: 44px");
    expect(css).not.toMatch(/(?:padding|margin|border)-(?:left|right)\s*:|\b(?:left|right)\s*:/);
  });
});
