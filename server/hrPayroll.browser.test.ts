/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  canManage: true,
  payrolls: [] as any[],
  employees: [{ id: "employee-a", name: "موظف الاختبار" }],
  invalidated: vi.fn(async () => undefined),
  confirm: { isPending: false, mutateAsync: vi.fn() },
  generate: { isPending: false, mutate: vi.fn() },
  markPaid: { isPending: false, mutate: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ hr: { payroll: { invalidate: mocks.invalidated } } }),
  hr: {
    payroll: {
      list: { useQuery: () => ({ data: mocks.payrolls, isLoading: false }) },
      employeeStatement: { useQuery: () => ({ data: null, isLoading: false }) },
      generate: { useMutation: () => mocks.generate },
      confirm: { useMutation: () => mocks.confirm },
      markPaid: { useMutation: () => mocks.markPaid },
    },
    employees: { list: { useQuery: () => ({ data: mocks.employees }) } },
  },
} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canManage: (scope: string) => scope === "hrPayroll" && mocks.canManage }) }));
vi.mock("sonner", () => ({ toast: mocks.toast }));

import { HRPayroll } from "@/components/hr/HRPayroll";

let root: Root;
let host: HTMLDivElement;
const findButton = (selector: string) => host.querySelector<HTMLButtonElement>(selector);

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.canManage = true;
  mocks.payrolls = [{ id: "payroll-a", employeeId: "employee-a", netSalary: 100_000, baseSalary: 100_000, bonuses: 0, deductions: 0, overtimePay: 0, advancesDeducted: 0, currency: "IQD", status: "draft" }];
  mocks.invalidated.mockClear();
  mocks.confirm.isPending = false;
  mocks.confirm.mutateAsync.mockReset();
  mocks.generate.mutate.mockClear();
  mocks.markPaid.mutate.mockClear();
  mocks.toast.success.mockClear(); mocks.toast.error.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("واجهة اعتماد الرواتب", () => {
  it("shows a draft confirmation action and sends one protected request despite rapid clicks", async () => {
    let resolveRequest: ((value: { success: boolean; count: number }) => void) | undefined;
    mocks.confirm.mutateAsync.mockImplementation(() => new Promise((resolve) => { resolveRequest = resolve; }));
    await act(async () => root.render(createElement(HRPayroll)));

    const confirm = findButton("[data-payroll-confirm]");
    expect(confirm?.textContent).toContain("اعتماد المسودات (1)");
    await act(async () => { confirm?.click(); confirm?.click(); });
    expect(mocks.confirm.mutateAsync).toHaveBeenCalledTimes(1);
    expect(mocks.confirm.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ month: expect.any(Number), year: expect.any(Number) }));

    await act(async () => { resolveRequest?.({ success: true, count: 1 }); });
  });

  it("returns the draft confirmation control to a retryable state after a failed request", async () => {
    mocks.confirm.mutateAsync.mockRejectedValueOnce(new Error("تعذر الاتصال"));
    await act(async () => root.render(createElement(HRPayroll)));
    const confirm = findButton("[data-payroll-confirm]");

    await act(async () => { confirm?.click(); await Promise.resolve(); });
    expect(mocks.confirm.mutateAsync).toHaveBeenCalledTimes(1);

    mocks.confirm.mutateAsync.mockResolvedValueOnce({ success: true, count: 1 });
    await act(async () => { confirm?.click(); await Promise.resolve(); });
    expect(mocks.confirm.mutateAsync).toHaveBeenCalledTimes(2);
  });

  it("does not expose generate, confirm, or pay actions to a payroll viewer", async () => {
    mocks.canManage = false;
    mocks.payrolls = [{ id: "payroll-a", employeeId: "employee-a", netSalary: 100_000, baseSalary: 100_000, bonuses: 0, deductions: 0, overtimePay: 0, advancesDeducted: 0, currency: "IQD", status: "confirmed" }];
    await act(async () => root.render(createElement(HRPayroll)));

    expect(findButton("[data-payroll-generate]")).toBeNull();
    expect(findButton("[data-payroll-confirm]")).toBeNull();
    expect([...host.querySelectorAll("button")].some((button) => button.textContent?.includes("دفع"))).toBe(false);
  });

  it("shows separate IQD and USD totals instead of labelling their numeric sum as IQD", async () => {
    mocks.payrolls = [
      { id: "payroll-iqd", employeeId: "employee-a", netSalary: 100_000, baseSalary: 100_000, bonuses: 0, deductions: 0, overtimePay: 0, advancesDeducted: 0, currency: "IQD", status: "draft" },
      { id: "payroll-usd", employeeId: "employee-a", netSalary: 300, baseSalary: 300, bonuses: 0, deductions: 0, overtimePay: 0, advancesDeducted: 0, currency: "USD", status: "draft" },
    ];
    await act(async () => root.render(createElement(HRPayroll)));

    expect(host.querySelector('[data-payroll-total-currency="IQD"]')?.textContent).toContain("100,000 د.ع");
    expect(host.querySelector('[data-payroll-total-currency="USD"]')?.textContent).toContain("300 USD");
    expect(host.textContent).not.toContain("100,300 د.ع");
  });
});
