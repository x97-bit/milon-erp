/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  view: new Set<string>(),
  manage: new Set<string>(),
  queryCalls: [] as Array<{ name: string; input: unknown; options: { enabled?: boolean } | undefined }>,
  mutationCalls: [] as Array<{ name: string; input: unknown }>,
  invalidations: [] as string[],
  list: { data: [{ id: "synthetic-person", name: "موظف اختباري", phone: "07700000000", jobTitle: "مندوب", departmentId: null, status: "active", hireDate: "2026-10-01" }], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  profile: { data: { id: "synthetic-person", name: "موظف اختباري", phone: "07700000000", email: "staff@example.test", jobTitle: "مندوب", departmentId: null, employmentType: "full_time", hireDate: "2026-10-01", endDate: null, status: "active", baseSalary: 500000, salaryCurrency: "IQD", nationalId: null, address: null, emergencyContactName: null, emergencyContactPhone: null }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  departments: { data: [{ id: "dept-sales", name: "المبيعات", description: "بيع مباشر", employeeCount: 1 }], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  performance: { data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  toast: vi.fn(),
}));

function query(name: string, result: unknown) {
  return (input: unknown, options: { enabled?: boolean } | undefined) => {
    state.queryCalls.push({ name, input, options });
    return result;
  };
}

function mutation(name: string) {
  return {
    useMutation: (options: { onSuccess?: () => void }) => ({
      isPending: false,
      mutate: vi.fn((input: unknown) => { state.mutationCalls.push({ name, input }); state.invalidations.push(`mutation:${name}`); options.onSuccess?.(); }),
    }),
  };
}

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      hr: {
        employees: { invalidate: () => state.invalidations.push("employees") },
        departments: { invalidate: () => state.invalidations.push("departments") },
        payroll: { invalidate: () => state.invalidations.push("payroll") },
      },
    }),
    hr: {
      employees: {
        list: { useQuery: query("employees.list", state.list) },
        getById: { useQuery: query("employees.getById", state.profile) },
        performance: { useQuery: query("employees.performance", state.performance) },
        create: mutation("employees.create"),
        update: mutation("employees.update"),
        delete: mutation("employees.delete"),
      },
      departments: {
        list: { useQuery: query("departments.list", state.departments) },
        create: mutation("departments.create"),
        update: mutation("departments.update"),
        delete: mutation("departments.delete"),
      },
    },
  },
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: (scope: string) => state.view.has(scope),
    canManage: (scope: string) => state.manage.has(scope),
  }),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? createElement("div", { role: "dialog" }, children) : null,
  DialogContent: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => createElement("div", props, children),
  DialogFooter: ({ children }: { children: React.ReactNode }) => createElement("footer", null, children),
  DialogHeader: ({ children }: { children: React.ReactNode }) => createElement("header", null, children),
  DialogTitle: ({ children }: { children: React.ReactNode }) => createElement("h2", null, children),
  useDialogComposition: () => ({
    isComposing: () => false,
    setComposing: () => undefined,
    justEndedComposing: () => false,
    markCompositionEnd: () => undefined,
  }),
}));
vi.mock("sonner", () => ({ toast: { success: state.toast, error: state.toast } }));

import HRPeopleWorkspace from "@/components/hr/workspace/HRPeopleWorkspace";
import { confirmWorkspaceLeave } from "@/lib/navigationLeaveGuard";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function latestQuery(name: string) {
  return state.queryCalls.filter((call) => call.name === name).at(-1);
}

function latestMutation(name: string) {
  return state.mutationCalls.filter((call) => call.name === name).at(-1)?.input as Record<string, unknown> | undefined;
}

function button(label: string) {
  const match = [...(container?.querySelectorAll<HTMLButtonElement>("button") || [])]
    .find((candidate) => candidate.textContent?.includes(label));
  if (!match) throw new Error(`لم يُعثر على زر ${label}`);
  return match;
}

async function render(initialTask?: string) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(HRPeopleWorkspace, { initialTask })));
}

async function click(label: string) {
  await act(async () => button(label).click());
}

async function typeInto(selector: string, value: string) {
  const input = container?.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`لم يُعثر على حقل ${selector}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function salaryInput() {
  const input = container?.querySelector<HTMLInputElement>("#hr-people-base-salary");
  if (!input) throw new Error("لم يُعثر على حقل مبلغ الراتب");
  return input;
}

async function openEditableProfile() {
  await click("فتح الملف");
  await click("تعديل الملف");
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.view = new Set(["hrEmployees"]);
  state.manage = new Set(["hrEmployees"]);
  state.queryCalls = [];
  state.mutationCalls = [];
  state.invalidations = [];
  state.list = { data: [{ id: "synthetic-person", name: "موظف اختباري", phone: "07700000000", jobTitle: "مندوب", departmentId: null, status: "active", hireDate: "2026-10-01" }], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  state.profile.data = { id: "synthetic-person", name: "موظف اختباري", phone: "07700000000", email: "staff@example.test", jobTitle: "مندوب", departmentId: null, employmentType: "full_time", hireDate: "2026-10-01", endDate: null, status: "active", baseSalary: 500000, salaryCurrency: "IQD", nationalId: null, address: null, emergencyContactName: null, emergencyContactPhone: null };
  state.profile.isLoading = false;
  state.profile.isFetching = false;
  state.profile.isError = false;
  state.profile.refetch = vi.fn();
  state.departments = { data: [{ id: "dept-sales", name: "المبيعات", description: "بيع مباشر", employeeCount: 1 }], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  state.performance = { data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  state.toast.mockReset();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("HRPeopleWorkspace", () => {
  it("keeps the direct directory free of overview, attendance, department and performance reads", async () => {
    await render();

    expect(container?.textContent).toContain("دليل الموظفين");
    expect(container?.textContent).toContain("موظف اختباري");
    expect(container?.textContent).not.toContain("الراتب الأساسي الشهري");
    expect(latestQuery("employees.list")?.options).toEqual({ enabled: true });
    expect(latestQuery("departments.list")?.options).toEqual({ enabled: false });
    expect(latestQuery("employees.performance")?.options).toEqual({ enabled: false });
    expect(state.queryCalls.map((call) => call.name)).not.toContain("employees.stats");
    expect(state.queryCalls.map((call) => call.name)).not.toContain("attendance.list");
  });

  it("loads the structure only in its own task and keeps its real create, edit and archive actions behind manage", async () => {
    await render();
    await click("إدارة الهيكل");

    expect(container?.textContent).toContain("إدارة الهيكل");
    expect(latestQuery("departments.list")?.options).toEqual({ enabled: true });
    expect(container?.textContent).toContain("إضافة القسم");
    expect(container?.textContent).toContain("تعديل");
    expect(container?.textContent).toContain("أرشفة");

    state.manage = new Set();
    await act(async () => root?.render(createElement(HRPeopleWorkspace, { initialTask: "departments" })));
    expect(container?.textContent).toContain("إدارة الهيكل");
    expect(container?.textContent).not.toContain("إضافة القسم");
    expect(container?.textContent).not.toContain("أرشفة القسم");
  });

  it("keeps performance period changes local until the explicit apply action", async () => {
    await render("performance");

    expect(container?.textContent).toContain("أدلة الأداء التشغيلي");
    expect(latestQuery("employees.performance")?.options).toEqual({ enabled: false });
    await typeInto("#hr-people-performance-from", "2026-09-01");
    expect(latestQuery("employees.performance")?.options).toEqual({ enabled: false });

    await click("تطبيق الفترة");
    expect(latestQuery("employees.performance")?.input).toEqual({ dateFrom: "2026-09-01", dateTo: expect.any(String) });
    expect(latestQuery("employees.performance")?.options).toEqual({ enabled: true });
  });

  it("shows salary only in the selected employee profile and only with payroll view", async () => {
    await render();
    await click("فتح الملف");

    expect(container?.textContent).toContain("ملف الموظف");
    expect(container?.textContent).not.toContain("الراتب الأساسي الشهري");
    expect(container?.textContent).not.toContain("حساب الدخول");

    state.view.add("hrPayroll");
    await act(async () => root?.render(createElement(HRPeopleWorkspace)));
    expect(container?.textContent).toContain("الراتب الأساسي الشهري");
    expect(container?.textContent).toContain("500,000 IQD");
  });

  it("registers a cancelable parent navigation guard only after an employee draft changes and cleans it on unmount", async () => {
    await render();
    await click("إضافة موظف");

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    expect(confirmWorkspaceLeave("/hr?tab=people", "/inventory")).toBe(true);
    await typeInto("#hr-people-name", "اسم جديد");
    expect(confirmWorkspaceLeave("/hr?tab=people", "/inventory")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);

    await act(async () => root?.unmount());
    root = undefined;
    expect(confirmWorkspaceLeave("/hr?tab=people", "/inventory")).toBe(true);
    confirm.mockRestore();
  });

  it("omits salary keys for a phone-only profile edit when the persisted salary is null and its currency is unknown", async () => {
    state.view.add("hrPayroll");
    state.manage.add("hrPayroll");
    state.profile.data = {
      ...state.profile.data,
      baseSalary: null,
      salaryCurrency: "EUR",
    };
    await render();
    await openEditableProfile();

    expect(salaryInput().value).toBe("");
    await typeInto("#hr-people-phone", "07711111111");
    await click("حفظ التعديلات");

    const payload = latestMutation("employees.update");
    expect(payload).toMatchObject({ id: "synthetic-person", phone: "07711111111" });
    expect(payload).not.toHaveProperty("baseSalary");
    expect(payload).not.toHaveProperty("salaryCurrency");
  });

  it("omits valid USD salary keys when a manager only re-enters the unchanged amount during a phone edit", async () => {
    state.view.add("hrPayroll");
    state.manage.add("hrPayroll");
    state.profile.data = {
      ...state.profile.data,
      baseSalary: 1250,
      salaryCurrency: "USD",
    };
    await render();
    await openEditableProfile();

    expect(salaryInput().value).toBe("1250");
    await typeInto("#hr-people-base-salary", "1250");
    await typeInto("#hr-people-phone", "07722222222");
    await click("حفظ التعديلات");

    const payload = latestMutation("employees.update");
    expect(payload).toMatchObject({ id: "synthetic-person", phone: "07722222222" });
    expect(payload).not.toHaveProperty("baseSalary");
    expect(payload).not.toHaveProperty("salaryCurrency");
  });

  it("sends a parsed amount and its required USD currency only after an explicit salary edit without coercing malformed or large source values", async () => {
    state.view.add("hrPayroll");
    state.manage.add("hrPayroll");
    state.profile.data = {
      ...state.profile.data,
      baseSalary: 2_147_483_647,
      salaryCurrency: "USD",
    };
    await render();
    await openEditableProfile();

    expect(salaryInput().value).toBe("2147483647");
    await typeInto("#hr-people-base-salary", "2500");
    await click("حفظ التعديلات");

    expect(latestMutation("employees.update")).toMatchObject({
      id: "synthetic-person",
      baseSalary: 2500,
      salaryCurrency: "USD",
    });

    state.profile.data = { ...state.profile.data, baseSalary: "malformed-source-value", salaryCurrency: "USD" };
    await act(async () => root?.render(createElement(HRPeopleWorkspace)));
    await click("تعديل الملف");
    expect(salaryInput().value).toBe("malformed-source-value");
    await click("إلغاء التعديل");

    state.profile.data = { ...state.profile.data, baseSalary: false, salaryCurrency: true };
    await act(async () => root?.render(createElement(HRPeopleWorkspace)));
    await click("تعديل الملف");
    expect(salaryInput().value).toBe("");
  });
});
