// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";
import { employeeEditableKeys, ownerOnlyPermissionKeys } from "../client/src/config/employeePermissionCatalog";
import { arabicPermissionCount, employeePermissionPresets } from "../client/src/lib/employeePermissionsUi";

const calls = vi.hoisted(() => ({
  client: { users: { me: { query: vi.fn() } } },
  invalidate: vi.fn().mockResolvedValue(undefined),
  create: vi.fn(),
  createOptions: null as null | { onSuccess?: (data: any, variables: any) => void },
  permissionsQuery: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

const fixtures = vi.hoisted(() => {
  const users = [
    { openId: "owner-1", storeId: "fixture-store", username: "owner", displayName: "مالك المتجر", role: "store_admin", isActive: true, storeName: "متجر", lastLogin: null },
    { openId: "staff-1", storeId: "fixture-store", username: "seller-one", displayName: "بائع أول", role: "user", isActive: true, storeName: null, lastLogin: null, employeeId: "emp-old", employeeProfile: { name: "بائع أول", jobTitle: "بائع", departmentName: null } },
  ];
  const profiles = [
    { id: "emp-new", name: "سارة علي", jobTitle: "بائعة", departmentName: "المبيعات", linkedAccountId: null },
    { id: "emp-old", name: "بائع أول", jobTitle: "بائع", departmentName: null, linkedAccountId: "staff-1" },
  ];
  const query = (data: unknown) => () => ({ data, isLoading: false, isFetching: false, isError: false, isFetchedAfterMount: true, refetch: () => Promise.resolve({ data }) });
  const mutation = () => ({ mutate: () => undefined, isPending: false });
  return { users, profiles, query, mutation };
});
const { users, profiles, query, mutation } = fixtures;

vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ client: calls.client, users: { list: { invalidate: calls.invalidate }, availableEmployeeProfiles: { invalidate: calls.invalidate } }, hr: { employees: { list: { invalidate: calls.invalidate } } }, permissions: { get: { invalidate: calls.invalidate } } }),
  users: {
    list: { useQuery: fixtures.query(fixtures.users) },
    availableEmployeeProfiles: { useQuery: fixtures.query(fixtures.profiles) },
    create: { useMutation: (options: any) => { calls.createOptions = options; return { mutate: calls.create, isPending: false }; } },
    update: { useMutation: fixtures.mutation },
    delete: { useMutation: fixtures.mutation },
    toggleActive: { useMutation: fixtures.mutation },
    changePassword: { useMutation: fixtures.mutation },
  },
  backup: {
    stats: { useQuery: fixtures.query(null) },
    import: { useMutation: fixtures.mutation },
    export: { useQuery: fixtures.query(null) },
  },
  auditLog: { list: { useQuery: fixtures.query({ logs: [], total: 0 }) } },
  permissions: {
    get: { useQuery: calls.permissionsQuery },
    save: { useMutation: fixtures.mutation },
  },
} }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { error: calls.toastError, success: calls.toastSuccess, info: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => (open ? React.createElement("div", null, children) : null),
  DialogContent: ({ children, ...props }: any) => React.createElement("div", { role: "dialog", "data-create-account-step": props["data-create-account-step"] }, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
  DialogFooter: ({ children }: any) => React.createElement("div", { "data-dialog-footer": true }, children),
  DialogHeader: ({ children }: any) => React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  useDialogComposition: () => ({ isComposing: () => false, setComposing: () => {}, justEndedComposing: () => false, markCompositionEnd: () => {} }),
}));
vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({ checked, onCheckedChange, ...props }: any) => React.createElement("button", {
    type: "button", role: "checkbox", "aria-checked": checked, "aria-label": props["aria-label"], disabled: props.disabled,
    onClick: () => onCheckedChange?.(!checked),
  }),
}));
// Native stand-in for the Radix select: every item becomes an option button wired to onValueChange.
vi.mock("@/components/ui/select", () => {
  const Ctx = React.createContext<{ onValueChange?: (value: string) => void; label?: string }>({});
  return {
    Select: ({ onValueChange, children }: any) => React.createElement(Ctx.Provider, { value: { onValueChange } }, React.createElement("div", { "data-select": true }, children)),
    SelectTrigger: ({ children, ...props }: any) => React.createElement("div", { "data-trigger": props["aria-label"] }, children),
    SelectValue: () => null,
    SelectContent: ({ children }: any) => React.createElement("div", null, children),
    SelectItem: ({ value, disabled, children }: any) => {
      const ctx = React.useContext(Ctx);
      return React.createElement("button", { type: "button", role: "option", "data-value": value, disabled, onClick: () => ctx.onValueChange?.(value) }, children);
    },
  };
});

import HRStaffAccountsPanel from "../client/src/components/hr/workspace/HRStaffAccountsPanel";
import { WorkspaceLocaleProvider } from "../client/src/contexts/WorkspaceLocale";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
// The page and its shared widgets rely on the app's automatic JSX runtime; vitest compiles them classically.
(globalThis as any).React ??= React;

function buttonByText(root: ParentNode, text: string) {
  return Array.from(root.querySelectorAll("button")).find(el => el.textContent?.replace(/\s+/g, " ").trim().includes(text)) as HTMLButtonElement | undefined;
}
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const checkbox = (label: string) => dialog()!.querySelector(`[role="checkbox"][aria-label="${label}"]`) as HTMLButtonElement;
const permissionCheckboxes = () => dialog()!.querySelectorAll('[data-permission-leaf] [role="checkbox"]');

describe("HR: create an employee account with permission checkboxes", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    localStorage.clear();
    calls.client.users.me.query.mockResolvedValue({ openId: "owner-1", storeId: "fixture-store", role: "store_admin", username: "owner" });
    sessionStorage.setItem("authRole", "store_admin");
    sessionStorage.setItem("authUser", "owner");
    calls.permissionsQuery.mockReturnValue({ data: { userId: "staff-1", ...RESTRICTED_EMPLOYEE_PERMISSIONS }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
    Element.prototype.scrollIntoView ??= () => {};
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    sessionStorage.clear();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("asks for sign-in details first, then shows every delegable permission as a named checkbox", async () => {
    await act(async () => root.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(HRStaffAccountsPanel))));
    await act(async () => buttonByText(container, "إنشاء حساب لموظف")!.click());
    expect(dialog()?.getAttribute("data-create-account-step")).toBe("account");
    expect(dialog()!.querySelector('[aria-label="خطوات إنشاء حساب الموظف"]')?.textContent).toContain("الصلاحيات");

    // Step 1 is validated before the permissions step opens.
    await act(async () => buttonByText(dialog()!, "التالي: الصلاحيات")!.click());
    expect(calls.toastError).toHaveBeenCalled();
    expect(dialog()?.getAttribute("data-create-account-step")).toBe("account");

    const linked = dialog()!.querySelector('[role="option"][data-value="emp-old"]') as HTMLButtonElement;
    expect(linked.disabled).toBe(true);
    await act(async () => (dialog()!.querySelector('[role="option"][data-value="emp-new"]') as HTMLButtonElement).click());
    await act(async () => typeInto(dialog()!.querySelector("#new-account-username") as HTMLInputElement, "Sara_1"));
    await act(async () => typeInto(dialog()!.querySelector("#new-account-password") as HTMLInputElement, "secret12"));
    await act(async () => buttonByText(dialog()!, "التالي: الصلاحيات")!.click());
    expect(dialog()?.getAttribute("data-create-account-step")).toBe("permissions");
    expect(dialog()!.textContent).toContain("سارة علي");

    // Group toggles are controls too, but only permission leaves are grants.
    // Every delegable leaf is named; owner-only grants are never offered.
    const boxes = permissionCheckboxes();
    expect(boxes.length).toBe(employeeEditableKeys.length);
    expect(checkbox("عرض المبيعات").getAttribute("aria-checked")).toBe("true");
    expect(checkbox("عرض البصمة").getAttribute("aria-checked")).toBe("false");
    const offered = new Set(Array.from(boxes).map(box => box.getAttribute("aria-label")));
    expect(offered.has("إدارة المستخدمين")).toBe(false);
    expect(ownerOnlyPermissionKeys.length).toBe(3);
    expect(dialog()!.textContent).toContain(`3 من ${employeeEditableKeys.length} صلاحية مفعّلة`);
    expect(calls.create).not.toHaveBeenCalled();
  });

  it("applies a template, keeps choices when going back, and sends exactly the ticked permissions once", async () => {
    await act(async () => root.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(HRStaffAccountsPanel))));
    await act(async () => buttonByText(container, "إنشاء حساب لموظف")!.click());
    await act(async () => (dialog()!.querySelector('[role="option"][data-value="emp-new"]') as HTMLButtonElement).click());
    await act(async () => typeInto(dialog()!.querySelector("#new-account-username") as HTMLInputElement, "sara"));
    await act(async () => typeInto(dialog()!.querySelector("#new-account-password") as HTMLInputElement, "secret12"));
    await act(async () => buttonByText(dialog()!, "التالي: الصلاحيات")!.click());

    await act(async () => buttonByText(dialog()!, "بائع")!.click());
    expect(dialog()!.querySelector('[data-template-preview]')).not.toBeNull();
    // Selecting the template opens a review; it must not alter the draft yet.
    expect(checkbox("تعديل البيع").getAttribute("aria-checked")).toBe("false");
    await act(async () => buttonByText(dialog()!, "تأكيد تطبيق القالب")!.click());
    expect(dialog()!.querySelector('[data-template-preview]')).toBeNull();
    expect(checkbox("تعديل البيع").getAttribute("aria-checked")).toBe("true");
    await act(async () => checkbox("عرض البصمة").click());
    const expectedCount = employeePermissionPresets.seller.length + 1;
    expect(dialog()!.textContent).toContain(`${expectedCount} من ${employeeEditableKeys.length}`);

    await act(async () => buttonByText(dialog()!, "رجوع")!.click());
    expect(dialog()?.getAttribute("data-create-account-step")).toBe("account");
    expect((dialog()!.querySelector("#new-account-username") as HTMLInputElement).value).toBe("sara");
    await act(async () => buttonByText(dialog()!, "التالي: الصلاحيات")!.click());
    expect(checkbox("عرض البصمة").getAttribute("aria-checked")).toBe("true");

    await act(async () => buttonByText(dialog()!, `إنشاء الحساب (${arabicPermissionCount(expectedCount)})`)!.click());
    expect(calls.create).toHaveBeenCalledTimes(1);
    const payload = calls.create.mock.calls[0][0];
    expect(payload).toMatchObject({ username: "sara", role: "user", employeeId: "emp-new" });
    expect(Object.keys(payload.permissions).sort()).toEqual([...employeeEditableKeys].sort());
    for (const key of ownerOnlyPermissionKeys) expect(payload.permissions).not.toHaveProperty(key);
    expect(payload.permissions).toMatchObject({ salesEdit: true, hrAttendanceView: true, accountingManage: false });
    expect(Object.values(payload.permissions).filter(Boolean)).toHaveLength(expectedCount);

    await act(async () => calls.createOptions?.onSuccess?.({ success: true }, payload));
    expect(calls.toastSuccess).toHaveBeenCalledWith(`تم إنشاء حساب الموظف مع ${expectedCount} من ${employeeEditableKeys.length} صلاحية`);
    expect(dialog()).toBeNull();
  });

  it("returns to the sign-in step when the server says the username is taken", async () => {
    await act(async () => root.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(HRStaffAccountsPanel))));
    await act(async () => buttonByText(container, "إنشاء حساب لموظف")!.click());
    await act(async () => (dialog()!.querySelector('[role="option"][data-value="emp-new"]') as HTMLButtonElement).click());
    await act(async () => typeInto(dialog()!.querySelector("#new-account-username") as HTMLInputElement, "taken"));
    await act(async () => typeInto(dialog()!.querySelector("#new-account-password") as HTMLInputElement, "secret12"));
    await act(async () => buttonByText(dialog()!, "التالي: الصلاحيات")!.click());
    await act(async () => checkbox("عرض البصمة").click());
    await act(async () => calls.createOptions?.onSuccess?.({ success: false, message: "اسم المستخدم موجود مسبقاً" }, {}));
    expect(dialog()?.getAttribute("data-create-account-step")).toBe("account");
    expect(calls.toastError).toHaveBeenCalledWith("اسم المستخدم موجود مسبقاً");
    await act(async () => buttonByText(dialog()!, "التالي: الصلاحيات")!.click());
    expect(checkbox("عرض البصمة").getAttribute("aria-checked")).toBe("true");
  });

  it("shows a visible, labelled permissions button on employee rows only", async () => {
    await act(async () => root.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(HRStaffAccountsPanel))));
    const permissionButtons = Array.from(container.querySelectorAll("button")).filter(el => el.getAttribute("aria-label")?.startsWith("صلاحيات "));
    expect(permissionButtons.map(el => el.getAttribute("aria-label"))).toEqual(["صلاحيات بائع أول"]);
    expect(permissionButtons[0].textContent).toContain("الصلاحيات");
    expect(permissionButtons[0].closest("[data-table-actions]")?.className ?? "").not.toContain("opacity-0");
    await act(async () => permissionButtons[0].click());
    expect(calls.permissionsQuery).toHaveBeenCalledWith({ userId: "staff-1" }, expect.objectContaining({ enabled: true }));
    expect(dialog()?.textContent).toContain("صلاحيات بائع أول");
  });
});

describe("arabicPermissionCount", () => {
  it("uses correct Arabic number agreement", () => {
    expect([0, 1, 2, 3, 10, 11, 15, 56].map(arabicPermissionCount)).toEqual([
      "بلا صلاحيات", "صلاحية واحدة", "صلاحيتان", "3 صلاحيات", "10 صلاحيات", "11 صلاحية", "15 صلاحية", "56 صلاحية",
    ]);
  });
});
