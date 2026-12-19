// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

const calls = vi.hoisted(() => ({
  client: { users: { me: { query: vi.fn() } } },
  save: vi.fn(),
  mutateAsync: vi.fn(),
  query: vi.fn(),
  invalidate: vi.fn().mockResolvedValue(undefined),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ client: calls.client, users: { list: { invalidate: calls.invalidate }, availableEmployeeProfiles: { invalidate: calls.invalidate } }, hr: { employees: { list: { invalidate: calls.invalidate } } }, permissions: { get: { invalidate: calls.invalidate } } }),
  permissions: {
    get: { useQuery: calls.query },
    save: { useMutation: () => ({ mutate: calls.save, mutateAsync: calls.mutateAsync, isPending: false }) },
  },
  users: {
    list: { useQuery: () => ({ data: [], isLoading: false, isFetchedAfterMount: true, refetch: vi.fn() }) },
    availableEmployeeProfiles: { useQuery: () => ({ data: [{ id: "emp-new", name: "Sarah Ali", jobTitle: "Sales", departmentName: null, linkedAccountId: null }], isLoading: false, isFetchedAfterMount: true }) },
    create: { useMutation: () => ({ mutate: calls.create, isPending: false }) },
    update: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    delete: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    toggleActive: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    changePassword: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
  },
} }));
vi.mock("sonner", () => ({ toast: { error: calls.toastError, success: calls.toastSuccess } }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn() }) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
  DialogFooter: ({ children }: any) => React.createElement("div", null, children),
  DialogHeader: ({ children }: any) => React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
}));
vi.mock("@/components/ui/checkbox", () => ({ Checkbox: ({ checked, onCheckedChange, ...props }: any) => React.createElement("button", { type: "button", role: "checkbox", "aria-checked": checked, "aria-label": props["aria-label"], "data-permission-group-toggle": props["data-permission-group-toggle"], "data-indeterminate": props["data-indeterminate"], disabled: props.disabled, onClick: () => onCheckedChange?.(!checked) }) }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, ...props }: any) => React.createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));
vi.mock("@/components/ui/select", () => {
  const Ctx = React.createContext<{ onValueChange?: (value: string) => void }>({});
  return {
    Select: ({ onValueChange, children }: any) => React.createElement(Ctx.Provider, { value: { onValueChange } }, children),
    SelectTrigger: ({ children }: any) => React.createElement("div", null, children),
    SelectValue: () => null,
    SelectContent: ({ children }: any) => React.createElement("div", null, children),
    SelectItem: ({ value, disabled, children }: any) => {
      const context = React.useContext(Ctx);
      return React.createElement("button", { type: "button", role: "option", "data-value": value, disabled, onClick: () => context.onValueChange?.(value) }, children);
    },
  };
});

import { EmployeePermissionsDialog, EmployeePermissionsEditor } from "../client/src/components/EmployeePermissionsDialog";
import { employeeEditableKeys, ownerOnlyPermissionKeys, snapshotEmployeePermissions } from "../client/src/config/employeePermissionCatalog";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "../client/src/contexts/WorkspaceLocale";
import HRStaffAccountsPanel from "../client/src/components/hr/workspace/HRStaffAccountsPanel";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).React ??= React;

let originalDocumentLang: string | null;
let originalDocumentDir: string | null;
beforeEach(() => {
  originalDocumentLang = document.documentElement.getAttribute("lang");
  originalDocumentDir = document.documentElement.getAttribute("dir");
});
const withWorkspaceLocale = (child: React.ReactElement) => React.createElement(WorkspaceLocaleProvider, null, child);
async function cleanupFixture(root: ReturnType<typeof createRoot>, container: HTMLDivElement) {
  try {
    await act(async () => root.unmount());
    expect(document.documentElement.getAttribute("lang")).toBe(originalDocumentLang);
    expect(document.documentElement.getAttribute("dir")).toBe(originalDocumentDir);
  } finally {
    if (originalDocumentLang === null) document.documentElement.removeAttribute("lang");
    else document.documentElement.setAttribute("lang", originalDocumentLang);
    if (originalDocumentDir === null) document.documentElement.removeAttribute("dir");
    else document.documentElement.setAttribute("dir", originalDocumentDir);
    container.remove();
    localStorage.clear();
    vi.clearAllMocks();
  }
}

const account = { openId: "staff-1", role: "user", username: "staff-one" };
const buttonByText = (root: ParentNode, text: string) => Array.from(root.querySelectorAll("button")).find(button => button.textContent?.replace(/\s+/g, " ").includes(text)) as HTMLButtonElement | undefined;
const checkbox = (root: ParentNode, label: string) => root.querySelector(`[role="checkbox"][aria-label="${label}"]`) as HTMLButtonElement;
async function selectEnglish(root: ParentNode) {
  const select = root.querySelector<HTMLSelectElement>('select[aria-label="لغة مساحة العمل"]');
  expect(select).not.toBeNull();
  expect(select!.disabled).toBe(false);
  expect(Array.from(select!.options, option => [option.value, option.text])).toEqual([
    ["ar", "العربية"], ["en", "English"], ["ckb", "کوردی (سۆرانی)"],
  ]);
  await act(async () => {
    select!.value = "en";
    select!.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(select!.value).toBe("en");
  expect(select!.getAttribute("aria-label")).toBe("Workspace language");
}
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function editorHarness() {
  const Harness = () => {
    const [value, setValue] = React.useState(() => snapshotEmployeePermissions(RESTRICTED_EMPLOYEE_PERMISSIONS));
    return React.createElement(EmployeePermissionsEditor, { value, onChange: setValue, sessionKey: "new-staff" });
  };
  return Harness;
}

describe("permission fix editor bulk controls", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    localStorage.clear();
    calls.query.mockReturnValue({ data: { userId: "staff-1", ...RESTRICTED_EMPLOYEE_PERMISSIONS }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
    calls.mutateAsync.mockResolvedValue({ success: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => cleanupFixture(root, container));

  it("shows group indeterminate state and only changes its visible group", async () => {
    await act(async () => root.render(withWorkspaceLocale(React.createElement(editorHarness()))));
    const sales = container.querySelector('section[aria-label="المبيعات"]')!;
    const toggle = sales.querySelector("[data-permission-group-toggle]") as HTMLButtonElement;
    expect(toggle.getAttribute("data-indeterminate")).toBe("true");
    await act(async () => toggle.click());
    expect(checkbox(sales, "تعديل البيع").getAttribute("aria-checked")).toBe("true");
    expect(checkbox(container, "عرض المخزون").getAttribute("aria-checked")).toBe("true");
    expect(buttonByText(container, "تراجع عن آخر إجراء جماعي")).toBeTruthy();
    await act(async () => buttonByText(container, "تراجع عن آخر إجراء جماعي")!.click());
    expect(checkbox(sales, "تعديل البيع").getAttribute("aria-checked")).toBe("false");
  });

  it("selects and clears only search-filtered visible results", async () => {
    await act(async () => root.render(withWorkspaceLocale(React.createElement(editorHarness()))));
    const input = container.querySelector('input[aria-label="ابحث عن صلاحية"]') as HTMLInputElement;
    await act(async () => typeInto(input, "البصمة"));
    expect(container.querySelectorAll("[data-permission-leaf]")).toHaveLength(2);
    await act(async () => buttonByText(container, "تحديد النتائج الظاهرة")!.click());
    expect(checkbox(container, "عرض البصمة").getAttribute("aria-checked")).toBe("true");
    expect(checkbox(container, "إدارة البصمة").getAttribute("aria-checked")).toBe("true");
    await act(async () => buttonByText(container, "مسح النتائج الظاهرة")!.click());
    expect(checkbox(container, "عرض البصمة").getAttribute("aria-checked")).toBe("false");
    expect(checkbox(container, "إدارة البصمة").getAttribute("aria-checked")).toBe("false");
  });

  it("previews a template and changes the draft only after explicit confirmation", async () => {
    await act(async () => root.render(withWorkspaceLocale(React.createElement(editorHarness()))));
    const salesEdit = checkbox(container, "تعديل البيع");
    expect(salesEdit.getAttribute("aria-checked")).toBe("false");
    await act(async () => buttonByText(container, "بائع")!.click());
    expect(container.querySelector("[data-template-preview]")).toBeTruthy();
    expect(salesEdit.getAttribute("aria-checked")).toBe("false");
    await act(async () => buttonByText(container, "تأكيد تطبيق القالب")!.click());
    expect(container.querySelector("[data-template-preview]")).toBeNull();
    expect(salesEdit.getAttribute("aria-checked")).toBe("true");
  });

  it("switches the shared workspace language and direction without changing the permission draft or saving", async () => {
    await act(async () => root.render(withWorkspaceLocale(React.createElement(editorHarness()))));
    const draft = () => Array.from(container.querySelectorAll("[data-permission-leaf]")).map(leaf => ({
      id: leaf.getAttribute("data-permission-id"),
      selected: leaf.getAttribute("data-selected"),
    }));
    const draftBefore = draft();
    expect(container.querySelector("[data-permission-editor]")?.getAttribute("dir")).toBe("rtl");
    expect(document.documentElement.getAttribute("lang")).toBe("ar");
    expect(document.documentElement.getAttribute("dir")).toBe("rtl");
    expect(container.textContent).toContain("لغة مساحة العمل");
    await selectEnglish(container);
    expect(container.querySelector("[data-permission-editor]")?.getAttribute("dir")).toBe("ltr");
    expect(document.documentElement.getAttribute("lang")).toBe("en");
    expect(document.documentElement.getAttribute("dir")).toBe("ltr");
    expect(localStorage.getItem(WORKSPACE_LOCALE_KEY)).toBe("en");
    expect(localStorage.getItem("milon-permission-language")).toBe("en");
    expect(container.textContent).toContain("Workspace language");
    expect(checkbox(container, "View attendance")).toBeTruthy();
    expect(draft()).toEqual(draftBefore);
    expect(calls.save).not.toHaveBeenCalled();
    expect(calls.mutateAsync).not.toHaveBeenCalled();
    expect(calls.create).not.toHaveBeenCalled();
  });
});

describe("permission fix dialog save lifecycle", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    localStorage.clear();
    calls.query.mockReturnValue({ data: { userId: "staff-1", ...RESTRICTED_EMPLOYEE_PERMISSIONS, usersManage: true, backupAccess: true }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
    calls.mutateAsync.mockResolvedValue({ success: true });
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(async () => cleanupFixture(root, container));

  it("does not autosave and sends only the changed delegable key after diff review", async () => {
    await act(async () => root.render(withWorkspaceLocale(React.createElement(EmployeePermissionsDialog, { account, onClose: vi.fn() }))));
    await act(async () => checkbox(container, "عرض البصمة").click());
    expect(calls.mutateAsync).not.toHaveBeenCalled();
    await act(async () => buttonByText(container, "مراجعة وحفظ الصلاحيات")!.click());
    expect(container.querySelector("[data-save-review]")?.textContent).toContain("عرض البصمة");
    expect(calls.mutateAsync).not.toHaveBeenCalled();
    await act(async () => checkbox(container, "تأكيد منح صلاحيات المال أو الموارد البشرية").click());
    await act(async () => buttonByText(container, "تأكيد الحفظ")!.click());
    expect(calls.mutateAsync).toHaveBeenCalledTimes(1);
    expect(calls.mutateAsync).toHaveBeenCalledWith({ userId: "staff-1", permissions: { hrAttendanceView: true } });
    expect(calls.mutateAsync.mock.calls[0][0].permissions).not.toHaveProperty("usersManage");
    expect(calls.mutateAsync.mock.calls[0][0].permissions).not.toHaveProperty("backupAccess");
  });

  it("keeps the review and draft available after a save failure for retry", async () => {
    calls.mutateAsync.mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce({ success: true });
    await act(async () => root.render(withWorkspaceLocale(React.createElement(EmployeePermissionsDialog, { account, onClose: vi.fn() }))));
    await act(async () => checkbox(container, "عرض البصمة").click());
    await act(async () => buttonByText(container, "مراجعة وحفظ الصلاحيات")!.click());
    await act(async () => checkbox(container, "تأكيد منح صلاحيات المال أو الموارد البشرية").click());
    await act(async () => buttonByText(container, "تأكيد الحفظ")!.click());
    expect(container.querySelector("[data-save-review]")).toBeTruthy();
    expect(container.textContent).toContain("network down");
    expect(checkbox(container, "عرض البصمة").getAttribute("aria-checked")).toBe("true");
    await act(async () => buttonByText(container, "تأكيد الحفظ")!.click());
    expect(calls.mutateAsync).toHaveBeenCalledTimes(2);
  });

  it("clears the prior account draft and waits for a matching account snapshot when retargeted", async () => {
    const second = { openId: "staff-2", role: "user", username: "staff-two" };
    await act(async () => root.render(withWorkspaceLocale(React.createElement(EmployeePermissionsDialog, { account, onClose: vi.fn() }))));
    await act(async () => checkbox(container, "عرض البصمة").click());
    calls.query.mockReturnValue({ data: { userId: "staff-1", ...RESTRICTED_EMPLOYEE_PERMISSIONS }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
    await act(async () => root.render(withWorkspaceLocale(React.createElement(EmployeePermissionsDialog, { account: second, onClose: vi.fn() }))));
    expect(container.textContent).toContain("جارٍ تحميل الصلاحيات");
    calls.query.mockReturnValue({ data: { userId: "staff-2", ...RESTRICTED_EMPLOYEE_PERMISSIONS, hrAttendanceView: true }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
    await act(async () => root.render(withWorkspaceLocale(React.createElement(EmployeePermissionsDialog, { account: second, onClose: vi.fn() }))));
    expect(checkbox(container, "عرض البصمة").getAttribute("aria-checked")).toBe("true");
  });
});

describe("permission fix employee creation", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    localStorage.clear();
    calls.client.users.me.query.mockResolvedValue({ openId: "owner-1", storeId: "fixture-store", role: "store_admin", username: "owner" });
    sessionStorage.setItem("authRole", "store_admin");
    sessionStorage.setItem("authUser", "owner");
    calls.query.mockReturnValue({ data: { userId: "staff-1", ...RESTRICTED_EMPLOYEE_PERMISSIONS }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(async () => { try { await cleanupFixture(root, container); } finally { sessionStorage.clear(); } });

  it("keeps the two-step create flow and uses shared English workspace copy without including owner-only keys", async () => {
    await act(async () => root.render(withWorkspaceLocale(React.createElement(HRStaffAccountsPanel))));
    await act(async () => buttonByText(container, "إنشاء حساب لموظف")!.click());
    const dialog = () => container.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog().getAttribute("data-create-account-step")).toBe("account");
    expect(calls.create).not.toHaveBeenCalled();
    await act(async () => (dialog().querySelector('[role="option"][data-value="emp-new"]') as HTMLButtonElement).click());
    await act(async () => typeInto(dialog().querySelector("#new-account-username") as HTMLInputElement, "sarah"));
    await act(async () => typeInto(dialog().querySelector("#new-account-password") as HTMLInputElement, "secret12"));
    await act(async () => buttonByText(dialog(), "التالي: الصلاحيات")!.click());
    expect(dialog().getAttribute("data-create-account-step")).toBe("permissions");
    expect(calls.create).not.toHaveBeenCalled();
    await selectEnglish(dialog());
    expect(dialog().textContent).toContain("Workspace language");
    expect(dialog().getAttribute("dir")).toBe("ltr");
    expect(document.documentElement.getAttribute("lang")).toBe("en");
    expect(document.documentElement.getAttribute("dir")).toBe("ltr");
    expect(localStorage.getItem(WORKSPACE_LOCALE_KEY)).toBe("en");
    expect(calls.create).not.toHaveBeenCalled();
    await act(async () => buttonByText(dialog(), "Create account (")!.click());
    expect(calls.create).toHaveBeenCalledTimes(1);
    expect(calls.create).toHaveBeenCalledWith(expect.objectContaining({ username: "sarah", password: "secret12", displayName: "Sarah Ali", role: "user", employeeId: "emp-new" }));
    expect(calls.create.mock.calls[0][0].permissions).not.toHaveProperty("usersManage");
    expect(calls.create.mock.calls[0][0].permissions).not.toHaveProperty("backupAccess");
    expect(Object.keys(calls.create.mock.calls[0][0].permissions).sort()).toEqual([...employeeEditableKeys].sort());
    for (const key of ownerOnlyPermissionKeys) expect(calls.create.mock.calls[0][0].permissions).not.toHaveProperty(key);
    expect(calls.create.mock.calls[0][0].permissions).toEqual(Object.fromEntries(employeeEditableKeys.map(key => [key, RESTRICTED_EMPLOYEE_PERMISSIONS[key] === true])));
  });
});
