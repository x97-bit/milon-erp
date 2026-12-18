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

describe("PPL-03 people draft exits", () => {
  it("keeps the department draft on declined local exit, discards only after acceptance", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render("departments");
    await typeInto("#hr-people-department-name", "Unsubmitted department");
    await click("إغلاق المهمة");
    expect(container?.querySelector<HTMLInputElement>("#hr-people-department-name")?.value).toBe("Unsubmitted department");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(state.mutationCalls).toHaveLength(0);
    confirm.mockReturnValue(true);
    await click("إغلاق المهمة");
    expect(container?.textContent).toContain("دليل الموظفين");
    await click("إدارة الهيكل");
    expect(container?.querySelector<HTMLInputElement>("#hr-people-department-name")?.value).toBe("");
    confirm.mockRestore();
  });
  it("uses the saved department baseline, not merely whether editing is open", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render("departments");
    await click("تعديل");
    expect(confirmWorkspaceLeave("/hr?tab=people", "/inventory")).toBe(true);
    await typeInto("#hr-people-department-name", "Changed department");
    expect(confirmWorkspaceLeave("/hr?tab=people", "/inventory")).toBe(false);
    await typeInto("#hr-people-department-name", "المبيعات");
    expect(confirmWorkspaceLeave("/hr?tab=people", "/inventory")).toBe(true);
    await click("إلغاء التعديل");
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });
  it("keeps pristine and reverted employee forms unguarded", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(); await click("إضافة موظف");
    expect(confirmWorkspaceLeave("/hr", "/inventory")).toBe(true);
    await typeInto("#hr-people-name", "Temporary name");
    expect(confirmWorkspaceLeave("/hr", "/inventory")).toBe(false);
    await typeInto("#hr-people-name", "");
    expect(confirmWorkspaceLeave("/hr", "/inventory")).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(state.mutationCalls).toHaveLength(0);
    confirm.mockRestore();
  });
});
