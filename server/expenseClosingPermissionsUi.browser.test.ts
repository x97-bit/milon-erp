// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";
import { employeeEditableKeys } from "../client/src/config/employeePermissionCatalog";

// Synthetic fixtures only. The real components and usePermissions run; every
// tRPC query/mutation and file export is replaced at the transport boundary.
const state = vi.hoisted(() => ({
  permissionQuery: { data: undefined as Record<string, unknown> | undefined, isLoading: false, isFetching: false, isError: false, error: null, refetch: vi.fn() },
  save: vi.fn().mockResolvedValue({ success: true }),
  invalidate: vi.fn().mockResolvedValue(undefined),
  create: vi.fn(), update: vi.fn(), delete: vi.fn(), close: vi.fn(), reopen: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
const syntheticEmployee = { openId: "synthetic-expense-employee", role: "user", username: "synthetic-account" };
const syntheticExpense = {
  id: "synthetic-expense", category: "other", description: "Synthetic expense fixture", amountDinar: 1250,
  expenseDate: "2026-11-01", paymentMethod: "cash", notes: "Test fixture only",
};
const syntheticClosedPeriod = {
  id: "synthetic-period", periodStart: "2026-10-01", periodEnd: "2026-10-31", status: "closed",
  closingNotes: "Synthetic closed period fixture",
};

function createTrpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery") return () => {
        if (path === "permissions.get") return state.permissionQuery;
        const data = path === "accounting.expenses.list" ? { items: [syntheticExpense], total: 1 }
          : path === "accounting.periods.list" ? [syntheticClosedPeriod]
            : undefined;
        return { data, isLoading: false, isFetching: false, isError: false, error: null, refetch: vi.fn().mockResolvedValue({ data }) };
      };
      if (key === "useMutation") return (options: any = {}) => {
        const [isPending, setPending] = React.useState(false);
        if (path === "permissions.save") return { mutateAsync: state.save, mutate: state.save, isPending: false };
        const mutations: Record<string, ReturnType<typeof vi.fn>> = {
          "accounting.expenses.create": state.create, "accounting.expenses.update": state.update,
          "accounting.expenses.delete": state.delete, "accounting.periods.close": state.close,
          "accounting.periods.reopen": state.reopen,
        };
        const transport = mutations[path] ?? vi.fn().mockResolvedValue({ success: true });
        const mutateAsync = async (input: unknown) => {
          setPending(true);
          try {
            const result = await transport(input);
            await options.onSuccess?.(result, input);
            return result;
          } catch (error) {
            await options.onError?.(error, input);
            throw error;
          } finally {
            await options.onSettled?.();
            setPending(false);
          }
        };
        return { mutate: (input: unknown) => { void mutateAsync(input).catch(() => {}); }, mutateAsync, isPending };
      };
      if (key === "useUtils") return () => createTrpcNode("utils");
      if (key === "invalidate") return state.invalidate;
      return createTrpcNode(path ? `${path}.${key}` : key);
    },
  });
}

vi.mock("@/lib/trpc", () => ({ trpc: createTrpcNode() }));
vi.mock("sonner", () => ({ toast: state.toast }));
vi.mock("@/hooks/usePermissionLanguage", () => ({ usePermissionLanguage: () => ({
  language: "ar", setLanguage: vi.fn(), text: (arabic: string) => arabic, isRtl: true,
}) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children }: any) => React.createElement("div", { role: "dialog" }, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
  DialogFooter: ({ children }: any) => React.createElement("div", null, children),
  DialogHeader: ({ children }: any) => React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
}));
vi.mock("@/components/ui/checkbox", () => ({ Checkbox: ({ checked, onCheckedChange, ...props }: any) => React.createElement("button", {
  ...props, type: "button", role: "checkbox", "aria-checked": checked === "indeterminate" ? "mixed" : checked,
  onClick: () => onCheckedChange?.(checked !== true),
}) }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant: _variant, size: _size, ...props }: any) => React.createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: any) => React.createElement("div", null, children),
  SelectTrigger: ({ children, ...props }: any) => React.createElement("div", props, children),
  SelectValue: () => null,
  SelectContent: ({ children }: any) => React.createElement("div", null, children),
  SelectItem: ({ children }: any) => React.createElement("span", null, children),
}));
vi.mock("@/utils/accountingReportExports", async importOriginal => ({
  ...await importOriginal<typeof import("@/utils/accountingReportExports")>(),
  downloadConsolidatedAccountingExcel: vi.fn(), downloadConsolidatedAccountingPdf: vi.fn(),
}));

import { EmployeePermissionsDialog } from "../client/src/components/EmployeePermissionsDialog";
import Accounting from "../client/src/pages/Accounting";
import { usePermissions } from "../client/src/hooks/usePermissions";
import { allNavItems } from "../client/src/config/storeNavigation";

let root: Root;
let container: HTMLDivElement;
let network: ReturnType<typeof vi.fn>;
let confirmDeletion: ReturnType<typeof vi.spyOn>;
let promptReason: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  network = vi.fn().mockRejectedValue(new Error("Network is forbidden in this isolated test"));
  vi.stubGlobal("fetch", network);
  sessionStorage.clear();
  sessionStorage.setItem("isAuthenticated", "true");
  sessionStorage.setItem("authOpenId", syntheticEmployee.openId);
  sessionStorage.setItem("authRole", "user");
  state.permissionQuery = {
    data: { userId: syntheticEmployee.openId, ...RESTRICTED_EMPLOYEE_PERMISSIONS },
    isLoading: false, isFetching: false, isError: false, error: null, refetch: vi.fn(),
  };
  state.save.mockResolvedValue({ success: true });
  for (const mutation of [state.create, state.update, state.delete, state.close, state.reopen]) {
    mutation.mockReset().mockResolvedValue({ success: true, reconciliation: "Synthetic reconciliation" });
  }
  confirmDeletion = vi.spyOn(window, "confirm").mockReturnValue(false);
  promptReason = vi.spyOn(window, "prompt").mockReturnValue(null);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  sessionStorage.clear();
  expect(network).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(element: React.ReactElement) { await act(async () => root.render(element)); }
async function click(button: HTMLButtonElement) { await act(async () => button.click()); }
function button(text: string, scope: ParentNode = container) {
  const result = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(el => el.textContent?.replace(/\s+/g, " ").trim() === text);
  expect(result, `Expected button: ${text}`).toBeDefined();
  return result!;
}
function checkbox(label: string) {
  const result = container.querySelector<HTMLButtonElement>(`[role="checkbox"][aria-label="${label}"]`);
  expect(result, `Expected checkbox: ${label}`).not.toBeNull();
  return result!;
}
async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const labels = ["عرض المصروفات والإقفال", "إدارة المصروفات والمحاسبة"] as const;
const financialConfirmation = "تأكيد منح صلاحيات المال أو الموارد البشرية";
async function renderDialog(onClose = vi.fn()) {
  await render(React.createElement(EmployeePermissionsDialog, { account: syntheticEmployee, onClose }));
  return onClose;
}
function assertNoAccountingWrites() {
  for (const mutation of [state.create, state.update, state.delete, state.close, state.reopen]) expect(mutation).not.toHaveBeenCalled();
}
function assertNoExpenseControls() {
  expect(Array.from(container.querySelectorAll("button")).some(el => el.textContent?.trim() === "إضافة مصروف")).toBe(false);
  expect(container.querySelector('[aria-label="تعديل المصروف"]')).toBeNull();
  expect(container.querySelector('[aria-label="حذف المصروف"]')).toBeNull();
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  assertNoAccountingWrites();
}
async function openExpenses() { await click(button("المصروفات")); }
async function openPeriods() { await click(button("إقفال الفترة")); }
function assertPeriodReadOnly() {
  expect(container.textContent).toContain("Synthetic closed period fixture");
  expect(container.textContent).toContain("إقفال الفترات وإعادة فتحها للمالك أو الإدارة فقط");
  expect(container.querySelector("#accounting-period-start")).toBeNull();
  expect(Array.from(container.querySelectorAll("button")).some(el => el.textContent?.includes("تسوية وإقفال الفترة") || el.textContent?.includes("إعادة فتح بسبب"))).toBe(false);
  expect(promptReason).not.toHaveBeenCalled();
  assertNoAccountingWrites();
}

describe("actual employee dialog: expense and closing permission grants", () => {
  it("renders one new group with two denied leaves, without duplicating catalog permissions", async () => {
    await renderDialog();
    expect(container.querySelectorAll('section[aria-label="المصروفات والإقفال"]')).toHaveLength(1);
    const group = container.querySelector('section[aria-label="المصروفات والإقفال"]')!;
    expect(group.querySelectorAll("[data-permission-leaf]")).toHaveLength(2);
    expect(container.querySelectorAll("[data-permission-leaf]")).toHaveLength(employeeEditableKeys.length);
    for (const label of labels) {
      expect(container.querySelectorAll(`[role="checkbox"][aria-label="${label}"]`)).toHaveLength(1);
      expect(checkbox(label).getAttribute("aria-checked")).toBe("false");
    }
    expect(group.textContent).toContain("إقفال الفترات وإعادة فتحها للمالك أو الإدارة فقط");
    expect(button("مراجعة وحفظ الصلاحيات").disabled).toBe(true);
    expect(state.save).not.toHaveBeenCalled();
  });

  it.each([
    ["accountingView", labels[0]], ["accountingManage", labels[1]],
  ] as const)("requires sensitive review for %s and saves only that existing flag", async (key, label) => {
    state.permissionQuery.data = { ...state.permissionQuery.data, reportsView: true, usersView: true, usersManage: true, backupAccess: true };
    const onClose = await renderDialog();
    await click(checkbox(label));
    expect(state.save).not.toHaveBeenCalled();
    expect(checkbox(labels[key === "accountingView" ? 1 : 0]).getAttribute("aria-checked")).toBe("false");
    await click(button("مراجعة وحفظ الصلاحيات"));
    const review = container.querySelector("[data-save-review]")!;
    expect(review.textContent).toContain(label);
    expect(review.querySelectorAll("li")).toHaveLength(1);
    const save = button("تأكيد الحفظ");
    expect(save.disabled).toBe(true);
    await click(save);
    expect(state.save).not.toHaveBeenCalled();
    await click(checkbox(financialConfirmation));
    expect(save.disabled).toBe(false);
    await click(save);
    expect(state.save.mock.calls).toEqual([[{ userId: syntheticEmployee.openId, permissions: { [key]: true } }]]);
    expect(state.invalidate).toHaveBeenCalledWith({ userId: syntheticEmployee.openId });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("resets sensitive consent after returning to draft and sends both flags, not a full snapshot", async () => {
    await renderDialog();
    await click(checkbox(labels[0]));
    await click(button("مراجعة وحفظ الصلاحيات"));
    await click(checkbox(financialConfirmation));
    await click(button("رجوع للمسودة"));
    await click(checkbox(labels[1]));
    await click(button("مراجعة وحفظ الصلاحيات"));
    expect(checkbox(financialConfirmation).getAttribute("aria-checked")).toBe("false");
    expect(button("تأكيد الحفظ").disabled).toBe(true);
    expect(state.save).not.toHaveBeenCalled();
    await click(checkbox(financialConfirmation));
    await click(button("تأكيد الحفظ"));
    expect(state.save.mock.calls).toEqual([[{ userId: syntheticEmployee.openId, permissions: { accountingView: true, accountingManage: true } }]]);
  });

  it("reviews a revocation and preserves the separate viewing grant", async () => {
    state.permissionQuery.data = { ...state.permissionQuery.data, accountingView: true, accountingManage: true };
    await renderDialog();
    await click(checkbox(labels[1]));
    await click(button("مراجعة وحفظ الصلاحيات"));
    expect(container.querySelector("[data-save-review]")?.textContent).toContain("إلغاء");
    expect(container.querySelector(`[aria-label="${financialConfirmation}"]`)).toBeNull();
    await click(button("تأكيد الحفظ"));
    expect(state.save.mock.calls).toEqual([[{ userId: syntheticEmployee.openId, permissions: { accountingManage: false } }]]);
  });

  it.each(["loading", "error"])("does not offer or save accounting grants with an unavailable snapshot (%s)", async mode => {
    state.permissionQuery.data = undefined;
    state.permissionQuery.isLoading = mode === "loading";
    state.permissionQuery.isError = mode === "error";
    await renderDialog();
    expect(container.querySelector(mode === "loading" ? '[role="status"]' : '[role="alert"]')).not.toBeNull();
    expect(container.querySelector("[data-permission-leaf]")).toBeNull();
    expect(state.save).not.toHaveBeenCalled();
  });
});

function PermissionProbe() {
  const { canView, canManage } = usePermissions();
  const item = allNavItems.find(nav => nav.href === "/accounting")!;
  return React.createElement("output", {
    "data-probe": true, "data-accounting": String(canView("accounting")), "data-reports": String(canView("reports")),
    "data-manage": String(canManage("accounting")), "data-launcher": String(canView(item.permission!)),
  });
}

describe("real usePermissions and actual accounting navigation mapping", () => {
  it.each([
    { accountingView: true, accountingManage: false, reportsView: false, accounting: true, reports: false, manage: false },
    { accountingView: false, accountingManage: false, reportsView: true, accounting: false, reports: true, manage: false },
    { accountingView: false, accountingManage: true, reportsView: false, accounting: false, reports: false, manage: true },
    { accountingView: true, accountingManage: true, reportsView: true, accounting: true, reports: true, manage: true },
  ])("separates accounting=$accountingView, manage=$accountingManage from reports=$reportsView", async flags => {
    state.permissionQuery.data = { userId: syntheticEmployee.openId, accountingView: flags.accountingView, accountingManage: flags.accountingManage, reportsView: flags.reportsView };
    await render(React.createElement(PermissionProbe));
    const probe = container.querySelector("[data-probe]")!;
    expect(probe.getAttribute("data-accounting")).toBe(String(flags.accounting));
    expect(probe.getAttribute("data-reports")).toBe(String(flags.reports));
    expect(probe.getAttribute("data-manage")).toBe(String(flags.manage));
    expect(probe.getAttribute("data-launcher")).toBe(String(flags.accounting));
  });

  it("keeps absent accounting flags and a missing response denied rather than inheriting reports", async () => {
    state.permissionQuery.data = { reportsView: true };
    await render(React.createElement(PermissionProbe));
    expect(container.querySelector("[data-probe]")?.getAttribute("data-launcher")).toBe("false");
    expect(container.querySelector("[data-probe]")?.getAttribute("data-manage")).toBe("false");
    state.permissionQuery.data = undefined;
    await render(React.createElement(PermissionProbe));
    expect(container.querySelector("[data-probe]")?.getAttribute("data-accounting")).toBe("false");
    expect(container.querySelector("[data-probe]")?.getAttribute("data-reports")).toBe("false");
  });
});

describe("actual Accounting component write boundary", () => {
  it("shows expenses and recorded periods read-only to an accounting viewer", async () => {
    state.permissionQuery.data = { ...state.permissionQuery.data, accountingView: true, accountingManage: false, reportsView: false };
    await render(React.createElement(Accounting));
    await openExpenses();
    expect(container.textContent).toContain(syntheticExpense.description);
    assertNoExpenseControls();
    await openPeriods();
    assertPeriodReadOnly();
  });

  it("lets a verified employee manage expenses without granting period ownership or bypassing delete confirmation", async () => {
    state.permissionQuery.data = { ...state.permissionQuery.data, accountingView: true, accountingManage: true };
    await render(React.createElement(Accounting));
    await openExpenses();
    expect(button("إضافة مصروف").disabled).toBe(false);
    expect(container.querySelector('[aria-label="تعديل المصروف"]')).not.toBeNull();
    const deletion = container.querySelector<HTMLButtonElement>('[aria-label="حذف المصروف"]')!;
    await click(deletion);
    expect(confirmDeletion).toHaveBeenCalledWith("هل تريد حذف هذا المصروف؟");
    expect(state.delete).not.toHaveBeenCalled();
    confirmDeletion.mockReturnValue(true);
    await click(deletion);
    expect(state.delete.mock.calls).toEqual([[{ id: syntheticExpense.id }]]);
    state.delete.mockClear();
    await openPeriods();
    assertPeriodReadOnly();
  });

  it("supports a real add/edit dialog for a permitted employee and sends the synthetic expense mutation", async () => {
    state.permissionQuery.data = { ...state.permissionQuery.data, accountingView: true, accountingManage: true };
    await render(React.createElement(Accounting));
    await openExpenses();
    await click(button("إضافة مصروف"));
    let dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("إضافة مصروف جديد");
    const expenseDate = dialog.querySelector<HTMLInputElement>("#expense-date")!.value;
    expect(dialog.querySelector('label[for="expense-amount"]')?.textContent).toContain("المبلغ");
    await typeInto(dialog.querySelector<HTMLInputElement>("#expense-amount")!, "2000");
    await click(button("إضافة", dialog));
    expect(state.create.mock.calls).toEqual([[{
      amountDinar: 2000, category: "other", description: undefined,
      expenseDate, paymentMethod: "cash", notes: undefined,
    }]]);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(state.toast.success).toHaveBeenCalledWith("تم إضافة المصروف بنجاح");
    await click(container.querySelector<HTMLButtonElement>('[aria-label="تعديل المصروف"]')!);
    dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("تعديل مصروف");
    await typeInto(dialog.querySelector<HTMLInputElement>("#expense-amount")!, "1500");
    await click(button("تحديث", dialog));
    expect(state.update.mock.calls).toEqual([[{ ...syntheticExpense, amountDinar: 1500 }]]);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(state.toast.success).toHaveBeenCalledWith("تم تحديث المصروف بنجاح");
    expect(state.close).not.toHaveBeenCalled();
    expect(state.reopen).not.toHaveBeenCalled();
  });

  it.each([
    { accountingView: false, accountingManage: false, reportsView: true },
    { accountingView: false, accountingManage: true, reportsView: true },
  ])("does not turn reports-only or a manage-only grant into expense writes ($accountingManage)", async flags => {
    state.permissionQuery.data = { ...state.permissionQuery.data, ...flags };
    await render(React.createElement(Accounting));
    await openExpenses();
    assertNoExpenseControls();
    await openPeriods();
    assertPeriodReadOnly();
  });

  it.each(["create", "update"] as const)("retains the %s draft after rejection and retries the exact request only on explicit submit", async mode => {
    state.permissionQuery.data = { ...state.permissionQuery.data, accountingView: true, accountingManage: true };
    let reject!: (error: Error) => void;
    const response = new Promise<unknown>((_resolve, rejectResponse) => { reject = rejectResponse; });
    const mutation = state[mode];
    mutation.mockImplementationOnce(() => response);
    await render(React.createElement(Accounting));
    await openExpenses();
    await click(mode === "create" ? button("إضافة مصروف") : container.querySelector<HTMLButtonElement>('[aria-label="تعديل المصروف"]')!);
    const dialog = container.querySelector('[role="dialog"]')!;
    await typeInto(dialog.querySelector<HTMLInputElement>("#expense-description")!, "Synthetic retained description");
    await typeInto(dialog.querySelector<HTMLInputElement>("#expense-notes")!, "Synthetic retained note");
    await typeInto(dialog.querySelector<HTMLInputElement>("#expense-amount")!, "3456");
    const expenseDate = dialog.querySelector<HTMLInputElement>("#expense-date")!.value;
    const input = {
      ...(mode === "update" ? { id: syntheticExpense.id } : {}), category: "other",
      description: "Synthetic retained description", amountDinar: 3456, expenseDate,
      paymentMethod: "cash", notes: "Synthetic retained note",
    };
    const form = dialog.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mutation.mock.calls).toEqual([[input]]);
    expect(form.getAttribute("aria-busy")).toBe("true");
    expect(button("إلغاء", dialog).disabled).toBe(true);
    await click(button("إلغاء", dialog));
    expect(container.querySelector('[role="dialog"]')).toBe(dialog);
    expect(state.toast.success).not.toHaveBeenCalled();
    expect(state.invalidate).not.toHaveBeenCalled();
    await act(async () => reject(new Error("Synthetic expense save rejected")));
    expect(state.toast.error.mock.calls).toEqual([["Synthetic expense save rejected"]]);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Synthetic expense save rejected");
    expect(dialog.querySelector<HTMLInputElement>("#expense-description")!.value).toBe(input.description);
    expect(dialog.querySelector<HTMLInputElement>("#expense-notes")!.value).toBe(input.notes);
    expect(dialog.querySelector<HTMLInputElement>("#expense-amount")!.value).toBe("3456");
    expect(dialog.querySelector<HTMLInputElement>("#expense-date")!.value).toBe(expenseDate);
    expect(form.getAttribute("aria-busy")).toBe("false");
    expect(state.toast.success).not.toHaveBeenCalled();
    expect(state.invalidate).not.toHaveBeenCalled();
    expect(mutation.mock.calls).toEqual([[input]]);
    await click(button(mode === "create" ? "إضافة" : "تحديث", dialog));
    expect(mutation.mock.calls).toEqual([[input], [input]]);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(state.toast.success).toHaveBeenCalledTimes(1);
    expect(state.invalidate).toHaveBeenCalledTimes(2);
    expect(state[mode === "create" ? "update" : "create"]).not.toHaveBeenCalled();
    expect(state.close).not.toHaveBeenCalled();
    expect(state.reopen).not.toHaveBeenCalled();
  });

  it.each(["loading", "error"])("denies expense and period writes with stale granted data during permission %s", async mode => {
    state.permissionQuery.data = { ...state.permissionQuery.data, accountingView: true, accountingManage: true };
    state.permissionQuery.isLoading = mode === "loading";
    state.permissionQuery.isError = mode === "error";
    await render(React.createElement(Accounting));
    await openExpenses();
    assertNoExpenseControls();
    await openPeriods();
    assertPeriodReadOnly();
  });

  it("removes an already-open expense dialog when employee permissions become unavailable", async () => {
    state.permissionQuery.data = { ...state.permissionQuery.data, accountingView: true, accountingManage: true };
    await render(React.createElement(Accounting));
    await openExpenses();
    await click(button("إضافة مصروف"));
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    state.permissionQuery.isError = true;
    await render(React.createElement(Accounting));
    assertNoExpenseControls();
  });

  it.each(["store_admin", "admin", "root"])("allows actual owner/administration %s to close and reopen only with a documented reason", async role => {
    sessionStorage.setItem("authRole", role);
    sessionStorage.setItem("authOpenId", `synthetic-${role}`);
    await render(React.createElement(Accounting));
    await openPeriods();
    await typeInto(container.querySelector<HTMLInputElement>("#accounting-period-start")!, "2026-11-01");
    await typeInto(container.querySelector<HTMLInputElement>("#accounting-period-end")!, "2026-11-05");
    await typeInto(container.querySelector<HTMLInputElement>("#accounting-period-notes")!, "Synthetic reconciliation note");
    await click(button("تسوية وإقفال الفترة"));
    expect(state.close.mock.calls).toEqual([[{ periodStart: "2026-11-01", periodEnd: "2026-11-05", closingNotes: "Synthetic reconciliation note" }]]);
    const reopen = button("إعادة فتح بسبب");
    await click(reopen);
    expect(promptReason).toHaveBeenCalledWith("سبب إعادة فتح الفترة:");
    expect(state.reopen).not.toHaveBeenCalled();
    promptReason.mockReturnValue("   ");
    await click(reopen);
    expect(state.reopen).not.toHaveBeenCalled();
    promptReason.mockReturnValue("  Synthetic documented correction  ");
    await click(reopen);
    expect(state.reopen.mock.calls).toEqual([[{ id: syntheticClosedPeriod.id, reason: "Synthetic documented correction" }]]);
  });
});
