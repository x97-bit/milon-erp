/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  canManage: true,
  generate: { isPending: false, mutate: vi.fn(), mutateAsync: vi.fn() },
  confirm: { isPending: false, mutateAsync: vi.fn() },
  markPaid: { isPending: false, mutate: vi.fn() },
  generatedOptions: {} as any,
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  refetch: vi.fn(async () => undefined),
  invalidate: vi.fn(async () => undefined),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ hr: { payroll: { invalidate: mocks.invalidate, attendanceReport: { fetch: vi.fn() } } } }),
  hr: {
    payroll: {
      list: { useQuery: () => ({ data: [{ id: "industrial-payroll", employeeId: "industrial-employee", baseSalary: 300000, bonuses: 0, deductions: 0, overtimePay: 0, advancesDeducted: 5000, netSalary: 295000, currency: "IQD", status: "draft", calculationSnapshot: null }], isLoading: false, isFetching: false, refetch: mocks.refetch }) },
      employeeStatement: { useQuery: () => ({ data: null, isLoading: false, isFetching: false, refetch: mocks.refetch }) },
      generate: { useMutation: (options: any) => { mocks.generatedOptions = options; return mocks.generate; } },
      confirm: { useMutation: () => mocks.confirm },
      markPaid: { useMutation: () => mocks.markPaid },
    },
    employees: { list: { useQuery: () => ({ data: [{ id: "industrial-employee", name: "موظف صناعي" }] }) } },
  },
} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canManage: () => mocks.canManage }) }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/utils/hrPayrollAttendanceReportExports", () => ({ downloadHRPayrollAttendancePdf: vi.fn(), downloadHRPayrollAttendanceExcel: vi.fn() }));
import { HRPayroll } from "@/components/hr/HRPayroll";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.canManage = true; mocks.generate.isPending = false;
  mocks.generate.mutate.mockReset(); mocks.generate.mutateAsync.mockReset();
  for (const fn of Object.values(mocks.toast)) fn.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const reviewButton = () => document.querySelector<HTMLButtonElement>("[data-payroll-review-legacy]");
const confirmResetButton = () => document.querySelector<HTMLButtonElement>("[data-payroll-reviewed-recalculate]");
async function openReview() { await act(async () => { root.render(createElement(HRPayroll)); }); await act(async () => { reviewButton()?.click(); }); }

describe("manager review of legacy/manual payroll drafts", () => {
  it("normal refresh never sends the destructive reset policy or approves legacy drafts", async () => {
    await act(async () => root.render(createElement(HRPayroll)));
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-payroll-refresh-drafts]")?.click(); });
    expect(mocks.generate.mutate).toHaveBeenCalledOnce();
    expect(mocks.generate.mutate.mock.calls[0][0]).not.toHaveProperty("refreshPolicy");
    expect(mocks.generate.mutateAsync).not.toHaveBeenCalled();
  });

  it("shows the financial consequences and requires a checkbox before sending the explicit policy, then blocks a double click", async () => {
    let finish: (() => void) | undefined;
    mocks.generate.mutateAsync.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    await openReview();
    expect(document.body.textContent).toContain("قد تُستبدل تعديلاتك اليدوية");
    expect(document.body.textContent).toContain("الكشوف المقفلة");
    expect(confirmResetButton()?.disabled).toBe(true);
    await act(async () => { confirmResetButton()?.click(); });
    expect(mocks.generate.mutateAsync).not.toHaveBeenCalled();
    await act(async () => { document.querySelector<HTMLButtonElement>("#acknowledge-payroll-draft-reset")?.click(); });
    expect(confirmResetButton()?.disabled).toBe(false);
    await act(async () => { confirmResetButton()?.click(); confirmResetButton()?.click(); });
    expect(mocks.generate.mutateAsync).toHaveBeenCalledOnce();
    expect(mocks.generate.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ month: expect.any(Number), year: expect.any(Number), refreshPolicy: "recalculate_drafts" }));
    await act(async () => { finish?.(); });
    expect(confirmResetButton()).toBeNull();
  });

  it("does not open or perform the reset for a nonmanager", async () => {
    mocks.canManage = false;
    await act(async () => root.render(createElement(HRPayroll)));
    expect(reviewButton()).toBeNull(); expect(confirmResetButton()).toBeNull();
    expect(mocks.generate.mutateAsync).not.toHaveBeenCalled();
  });

  it("closes unapproved review after a period change rather than applying the previous month", async () => {
    await openReview();
    const input = host.querySelector<HTMLInputElement>("[aria-label='سنة الرواتب']");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "2027");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
      input?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(confirmResetButton()).toBeNull(); expect(mocks.generate.mutateAsync).not.toHaveBeenCalled();
  });

  it("labels an unchanged legacy draft as needing review, not as a successfully updated salary", async () => {
    await act(async () => root.render(createElement(HRPayroll)));
    const year = Number(host.querySelector<HTMLInputElement>("[aria-label='سنة الرواتب']")?.value);
    const month = new Date().getMonth() + 1;
    await act(async () => { await mocks.generatedOptions.onSuccess({ count: 0, created: 0, updated: 0, locked: 1, legacyReviewCount: 1 }, { month, year }); });
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(mocks.toast.info).toHaveBeenCalledWith(expect.stringContaining("مسودة قديمة تحتاج مراجعة"));
    expect(confirmResetButton()?.disabled).toBe(true); expect(mocks.generate.mutateAsync).not.toHaveBeenCalled();
  });
});
