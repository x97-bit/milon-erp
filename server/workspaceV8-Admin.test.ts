// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { employeeEditableKeys } from "../client/src/config/employeePermissionCatalog";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

const mocks = vi.hoisted(() => ({
  client: { users: { me: { query: vi.fn() } } }, invalidate: vi.fn().mockResolvedValue(undefined), confirm: vi.fn(),
  create: vi.fn(), toggle: vi.fn(), remove: vi.fn(), retryProfiles: vi.fn(), retryUsers: vi.fn(), fetch: vi.fn(),
  success: vi.fn(), error: vi.fn(),
  settleCreate: null as null | ((ok: boolean) => void), settleToggle: null as null | ((ok: boolean) => void),
  profileError: false, profileFetching: false, listLoading: false, listError: false,
  profiles: [{ id: "hr-new", name: "موظفة تجريبية", linkedAccountId: null as string | null }],
  users: [
    { openId: "staff-a", storeId: "fixture-store", username: "staff_a", displayName: "موظف تجريبي", role: "user", isActive: true, employeeId: "hr-a", employeeProfile: { name: "موظف تجريبي", jobTitle: "بائع", departmentName: "المبيعات" } },
    { openId: "staff-b", storeId: "fixture-store", username: "staff_b", displayName: "موظفة ثانية", role: "user", isActive: false, employeeId: "hr-b", employeeProfile: { name: "موظفة ثانية", jobTitle: "بائعة", departmentName: "المبيعات" } },
  ],
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (ar: string) => ar, language: "ar", isRtl: true }) }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn() }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/admin", vi.fn()], Link: ({ children, ...props }: any) => createElement("a", props, children) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/components/EmployeePermissionsDialog", () => ({
  EmployeePermissionsDialog: () => null,
  EmployeePermissionsEditor: ({ disabled }: any) => createElement("div", { "data-permission-editor": true, "aria-disabled": disabled }, "محرر الصلاحيات التجريبي"),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? createElement("div", null, children) : null,
  DialogContent: ({ children, ...props }: any) => createElement("div", { ...props, role: "dialog" }, children),
  DialogHeader: ({ children, ...props }: any) => createElement("div", props, children),
  DialogTitle: ({ children, ...props }: any) => createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) => createElement("p", props, children),
  DialogFooter: ({ children, ...props }: any) => createElement("div", props, children),
  useDialogComposition: () => ({ isComposing: () => false, setComposing: () => {}, justEndedComposing: () => false, markCompositionEnd: () => {} }),
}));
vi.mock("@/components/ui/select", () => {
  const Context = React.createContext<{ change?: (value: string) => void; disabled?: boolean }>({});
  return {
    Select: ({ onValueChange, disabled, children }: any) => createElement(Context.Provider, { value: { change: onValueChange, disabled } }, children),
    SelectTrigger: ({ children, ...props }: any) => createElement("div", props, children),
    SelectValue: () => null,
    SelectContent: ({ children }: any) => createElement("div", null, children),
    SelectItem: ({ value, disabled, children }: any) => {
      const context = React.useContext(Context);
      return createElement("button", { type: "button", "data-profile": value, disabled: disabled || context.disabled, onClick: () => context.change?.(value) }, children);
    },
  };
});
vi.mock("@/lib/trpc", () => {
  const mutation = (kind: "create" | "toggle", options: any) => {
    const [pending, setPending] = React.useState(false);
    const [variables, setVariables] = React.useState<any>();
    return {
      isPending: pending, variables,
      mutate: (payload: any) => {
        (kind === "create" ? mocks.create : mocks.toggle)(payload);
        setVariables(payload); setPending(true);
        const settle = (ok: boolean) => {
          if (ok) options.onSuccess?.({ success: true, isActive: false }, payload);
          else options.onError?.(new Error("رفض تجريبي"));
          setPending(false);
        };
        if (kind === "create") mocks.settleCreate = settle;
        else mocks.settleToggle = settle;
      },
    };
  };
  return { trpc: { useUtils: () => ({ client: mocks.client, users: { list: { invalidate: mocks.invalidate }, availableEmployeeProfiles: { invalidate: mocks.invalidate } }, hr: { employees: { list: { invalidate: mocks.invalidate } } }, permissions: { get: { invalidate: mocks.invalidate } } }), users: {
    list: { useQuery: () => ({ data: mocks.users, isLoading: mocks.listLoading, isError: mocks.listError, isFetchedAfterMount: true, refetch: mocks.retryUsers }) },
    availableEmployeeProfiles: { useQuery: () => ({ data: mocks.profiles, isLoading: false, isError: mocks.profileError, isFetching: mocks.profileFetching, isFetchedAfterMount: true, refetch: mocks.retryProfiles }) },
    create: { useMutation: (options: any) => mutation("create", options) },
    toggleActive: { useMutation: (options: any) => mutation("toggle", options) },
    delete: { useMutation: () => ({ mutate: mocks.remove, isPending: false }) },
    update: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    changePassword: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
  } } };
});
import HRStaffAccountsPanel from "../client/src/components/hr/workspace/HRStaffAccountsPanel";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]')!;
const byText = (scope: ParentNode, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(text))!;
async function render() { await act(async () => root.render(createElement(HRStaffAccountsPanel))); }
async function click(button: HTMLButtonElement) { await act(async () => button.click()); }
async function type(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  await act(async () => input.dispatchEvent(new Event("input", { bubbles: true })));
}
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", mocks.fetch);
  vi.clearAllMocks(); mocks.profileError = false; mocks.profileFetching = false; mocks.listError = false; mocks.listLoading = false;
  mocks.client.users.me.query.mockResolvedValue({ openId: "owner-1", storeId: "fixture-store", role: "store_admin", username: "synthetic-owner" });
  mocks.confirm.mockReturnValue(true); vi.stubGlobal("confirm", mocks.confirm);
  mocks.profiles = [{ id: "hr-new", name: "موظفة تجريبية", linkedAccountId: null }];
  mocks.settleCreate = null; mocks.settleToggle = null;
  sessionStorage.setItem("authRole", "store_admin"); sessionStorage.setItem("authUser", "synthetic-owner");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); sessionStorage.clear();
  expect(mocks.fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals();
});

describe("HR staff accounts: retained v8 UI draft and request-state contracts", () => {
  it("retries only the HR read and keeps the entered account draft through error/refetch", async () => {
    await render(); await click(byText(container, "إنشاء حساب لموظف"));
    await type("new-account-username", "draft_user"); await type("new-account-password", "secret12");
    mocks.profileError = true; await render();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("تعذّر تحميل");
    expect(dialog().querySelector<HTMLButtonElement>('[data-profile="hr-new"]')).toBeNull();
    await click(byText(dialog(), "التالي: الصلاحيات"));
    expect(dialog().getAttribute("data-create-account-step")).toBe("account");
    expect(mocks.error).toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled();
    await click(byText(dialog(), "إعادة تحميل ملفات الموظفين"));
    expect(mocks.retryProfiles).toHaveBeenCalledTimes(1); expect(mocks.create).not.toHaveBeenCalled();
    mocks.profileFetching = true; await render(); expect(byText(dialog(), "جاري إعادة المحاولة").disabled).toBe(true);
    mocks.profileError = false; mocks.profileFetching = false; await render();
    expect(container.querySelector<HTMLInputElement>("#new-account-username")!.value).toBe("draft_user");
    expect(container.querySelector<HTMLInputElement>("#new-account-password")!.value).toBe("secret12");
    expect(dialog().querySelector<HTMLButtonElement>('[data-profile="hr-new"]')!.disabled).toBe(false);
  });
  it("separates the all-linked HR state without enabling any linked option", async () => {
    mocks.profiles[0].linkedAccountId = "existing-account"; await render(); await click(byText(container, "إنشاء حساب لموظف"));
    expect(dialog().textContent).toContain("جميع الملفات النشطة مرتبطة");
    expect(dialog().querySelector<HTMLButtonElement>('[data-profile="hr-new"]')!.disabled).toBe(true);
  });
  it("waits for the toggle result, blocks conflicting row clicks, and announces no success on rejection", async () => {
    await render(); const toggle = container.querySelector<HTMLButtonElement>('[aria-label="تعطيل حساب موظف تجريبي"]')!;
    await click(toggle); expect(mocks.toggle).toHaveBeenCalledTimes(1); expect(mocks.toggle).toHaveBeenCalledWith("staff-a");
    expect(mocks.confirm).toHaveBeenCalledWith(expect.stringContaining("@staff_a"));
    expect(container.textContent).toContain("جارٍ تغيير حالة الحساب"); expect(mocks.success).not.toHaveBeenCalled();
    for (const button of container.querySelectorAll<HTMLButtonElement>("[data-table-actions] button")) expect(button.disabled).toBe(true);
    await click(toggle); await click(container.querySelector<HTMLButtonElement>('[aria-label="حذف حساب موظف تجريبي"]')!);
    expect(mocks.toggle).toHaveBeenCalledTimes(1); expect(mocks.remove).not.toHaveBeenCalled();
    await act(async () => mocks.settleToggle!(false));
    expect(mocks.error).toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.retryUsers).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
    expect(toggle.disabled).toBe(false); expect(container.textContent).not.toContain("جارٍ تغيير حالة الحساب");
  });
  it("does not send a toggle or deletion when the owner declines confirmation", async () => {
    mocks.confirm.mockReturnValue(false); await render();
    await click(container.querySelector<HTMLButtonElement>('[aria-label="تعطيل حساب موظف تجريبي"]')!);
    await click(container.querySelector<HTMLButtonElement>('[aria-label="حذف حساب موظف تجريبي"]')!);
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    expect(mocks.toggle).not.toHaveBeenCalled(); expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.invalidate).not.toHaveBeenCalled();
  });
  it("retains the existing create payload, waits for confirmation and keeps the rejected draft", async () => {
    await render(); await click(byText(container, "إنشاء حساب لموظف"));
    await click(dialog().querySelector<HTMLButtonElement>('[data-profile="hr-new"]')!);
    await type("new-account-username", "Draft_User"); await type("new-account-password", "secret12");
    await click(byText(dialog(), "التالي: الصلاحيات")); await click(byText(dialog(), "إنشاء الحساب ("));
    const expectedPermissions = Object.fromEntries(employeeEditableKeys.map(key => [key, RESTRICTED_EMPLOYEE_PERMISSIONS[key] === true]));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledWith({ username: "draft_user", password: "secret12", displayName: "موظفة تجريبية", role: "user", employeeId: "hr-new", permissions: expectedPermissions });
    expect(dialog()).not.toBeNull(); expect(dialog().textContent).toContain("جاري الإنشاء"); expect(mocks.success).not.toHaveBeenCalled();
    await act(async () => mocks.settleCreate!(false));
    expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).toHaveBeenCalled();
    await click(byText(dialog(), "رجوع"));
    expect(container.querySelector<HTMLInputElement>("#new-account-username")!.value).toBe("Draft_User");
    expect(container.querySelector<HTMLInputElement>("#new-account-password")!.value).toBe("secret12");
  });
  it("does not present fallback zero counts as loaded facts and exposes table/search semantics", async () => {
    mocks.listLoading = true; await render();
    const summary = container.querySelector(".pearl-branch-account-summary")!;
    expect(summary.textContent).toContain("جارٍ التحميل"); expect(summary.textContent).not.toContain("0");
    mocks.listLoading = false; mocks.listError = true; await render(); expect(summary.textContent).toContain("غير متاح");
    expect(container.querySelector("#employee-accounts-search")!.getAttribute("aria-label")).toContain("اسم المستخدم");
    expect(container.querySelectorAll('th[scope="col"]')).toHaveLength(7);
    expect(container.querySelector('[data-milon-page="Admin"]')).not.toBeNull();
    expect(container.querySelector('[data-hr-staff-accounts="all"]')).not.toBeNull();
  });
});
