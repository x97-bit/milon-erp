/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  payrolls: [] as any[],
  canManage: true,
  views: new Set<string>(["hrPayroll", "hrAttendance"]),
  listRefetch: vi.fn(async () => undefined),
  invalidate: vi.fn(async () => undefined),
  fetchReport: vi.fn(),
  generate: { isPending: false, mutate: vi.fn(), mutateAsync: vi.fn() },
  confirm: { isPending: false, mutateAsync: vi.fn() },
  markPaid: { isPending: false, mutate: vi.fn() },
  voidPayment: { isPending: false, mutate: vi.fn() },
  update: { isPending: false, mutate: vi.fn() },
  statement: { data: null as any, isLoading: false, isFetching: false, isError: false, refetch: vi.fn(async () => undefined) },
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  pdf: vi.fn(async () => undefined),
  xlsx: vi.fn(async () => undefined),
}));

vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ hr: { payroll: { invalidate: mocks.invalidate, attendanceReport: { fetch: mocks.fetchReport } } } }),
  hr: {
    payroll: {
      list: { useQuery: () => ({ data: mocks.payrolls, isLoading: false, isFetching: false, isError: false, refetch: mocks.listRefetch }) },
      employeeStatement: { useQuery: () => mocks.statement },
      generate: { useMutation: () => mocks.generate },
      confirm: { useMutation: () => mocks.confirm },
      markPaid: { useMutation: () => mocks.markPaid },
      voidPayment: { useMutation: () => mocks.voidPayment },
      update: { useMutation: () => mocks.update },
    },
  },
} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canManage: () => mocks.canManage, canView: (scope: string) => mocks.views.has(scope) }) }));
vi.mock("@/utils/hrPayrollAttendanceReportExports", () => ({
  downloadHRPayrollAttendancePdf: mocks.pdf,
  downloadHRPayrollAttendanceExcel: mocks.xlsx,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));

import HRPayrollWorkspace from "@/components/hr/workspace/HRPayrollWorkspace";

let root: Root;
let host: HTMLDivElement;
const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector);
const byText = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.includes(text));
const portalButton = (selector: string) => document.body.querySelector<HTMLButtonElement>(selector);
const portalByText = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.includes(text));

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  mocks.payrolls = [{
    id: "payroll-confirmed", employeeId: "former-person", baseSalary: 100_000,
    overtimePay: 0, bonuses: 0, deductions: 0, advancesDeducted: 0,
    netSalary: 100_000, currency: "IQD", status: "confirmed",
  }];
  mocks.canManage = true; mocks.views = new Set(["hrPayroll", "hrAttendance"]);
  mocks.listRefetch.mockClear(); mocks.invalidate.mockClear(); mocks.fetchReport.mockReset();
  mocks.generate.mutate.mockReset(); mocks.generate.mutateAsync.mockReset(); mocks.confirm.mutateAsync.mockReset();
  mocks.markPaid.mutate.mockReset(); mocks.voidPayment.mutate.mockReset();
  mocks.update.mutate.mockReset();
  mocks.statement = { data: null, isLoading: false, isFetching: false, isError: false, refetch: vi.fn(async () => undefined) };
  for (const method of Object.values(mocks.toast)) method.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(createElement(HRPayrollWorkspace)));
}

describe("HRPayrollWorkspace", () => {
  it("keeps refresh read-only and sends the ordinary generator without the destructive policy", async () => {
    await render();
    await act(async () => button("[data-payroll-refresh-list]")?.click());
    expect(mocks.listRefetch).toHaveBeenCalledOnce();
    expect(mocks.generate.mutate).not.toHaveBeenCalled();

    await act(async () => button("[data-payroll-generate]")?.click());
    expect(mocks.generate.mutate).toHaveBeenCalledWith(expect.objectContaining({ month: expect.any(Number), year: expect.any(Number) }));
    expect(mocks.generate.mutate.mock.calls[0][0]).not.toHaveProperty("refreshPolicy");
  });

  it("does not query an employees list and identifies an unavailable name without inventing inactive status", async () => {
    await render();
    expect(host.textContent).toContain("اسم غير متاح");
    expect(host.textContent).toContain("معرّف الموظف:");
    expect(host.textContent).toContain("former-person");
    expect(host.textContent).not.toContain("موظف غير نشط");
    expect(host.textContent).not.toContain("غير معروف");
  });

  it("hides report actions unless both payroll and attendance views are granted", async () => {
    mocks.views = new Set(["hrPayroll"]);
    await render();
    expect(byText("PDF للفترة")).toBeUndefined();
    expect(mocks.fetchReport).not.toHaveBeenCalled();
  });

  it("places payment data in the selected confirmed-row dialog and clears it on close", async () => {
    await render();
    await act(async () => byText("التفاصيل")?.click());
    expect(host.querySelector("#payroll-payment-method")).toBeNull();
    await act(async () => button("[data-payroll-pay]")?.click());
    expect(document.body.querySelector("#payroll-payment-method")).not.toBeNull();
    await act(async () => portalByText("إلغاء")?.click());
    expect(document.body.querySelector("#payroll-payment-method")).toBeNull();
    expect(mocks.markPaid.mutate).not.toHaveBeenCalled();
  });

  it("does not expose pay or reversal controls to a payroll viewer", async () => {
    mocks.canManage = false;
    mocks.payrolls[0].status = "paid";
    await render();
    await act(async () => byText("التفاصيل")?.click());
    expect(button("[data-payroll-pay]")).toBeNull();
    expect(button("[data-payroll-reverse]")).toBeNull();
  });

  it("opens a paid-row reversal confirmation and sends only the current row, documented reason, and date", async () => {
    mocks.payrolls[0].status = "paid";
    await render();
    await act(async () => byText("التفاصيل")?.click());
    await act(async () => button("[data-payroll-reverse]")?.click());
    const reason = document.body.querySelector<HTMLTextAreaElement>("#payroll-reversal-reason");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(reason, "حوالة مكررة");
      reason?.dispatchEvent(new Event("input", { bubbles: true }));
      reason?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => portalButton("[data-payroll-confirm-reversal]")?.click());
    expect(mocks.voidPayment.mutate).toHaveBeenCalledWith(expect.objectContaining({ id: "payroll-confirmed", reason: "حوالة مكررة", reversalDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
  });
  it("distinguishes compensation before recovery from net payable and describes dated reversals", async () => {
    Object.assign(mocks.payrolls[0], { baseSalary: 300000, advancesDeducted: 100000, netSalary: 200000 });
    await render();
    await act(async () => byText("التفاصيل")?.click());
    const components = host.querySelector('[aria-label="مكونات كشف الراتب"]');
    const item = [...(components?.children || [])].find(child => child.textContent?.includes("الاستحقاق قبل السلف"));
    expect(item?.textContent).toContain("300,000");
    expect(components?.textContent).toContain("200,000");
    expect(host.querySelector("[data-payroll-compensation-policy]")?.textContent).toContain("ليس تخفيضاً لتكلفة الراتب");
    expect(host.querySelector("[data-payroll-compensation-policy]")?.textContent).toContain("دون محو الفترة الأصلية");
  });
  it("edits the selected draft with a documented reason and rejects decimal amounts", async () => {
    mocks.payrolls[0].status = "draft";
    await render();
    await act(async () => byText("التفاصيل")?.click());
    await act(async () => button("[data-payroll-edit]")?.click());
    const change = async (selector: string, value: string) => act(async () => {
      const input = document.body.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
      Object.getOwnPropertyDescriptor(input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await change("#payroll-edit-bonuses", "20000");
    await change("#payroll-edit-deductions", "10000.5");
    await change("#payroll-edit-notes", "تعديل راتب يدوي موثق");
    expect(portalButton("[data-payroll-save-edit]")?.disabled).toBe(true);
    await change("#payroll-edit-deductions", "10000");
    await act(async () => portalButton("[data-payroll-save-edit]")?.click());
    expect(mocks.update.mutate).toHaveBeenCalledWith({ id: "payroll-confirmed", bonuses: 20000, deductions: 10000, notes: "تعديل راتب يدوي موثق" });
  });
  it("never offers manual edits on a confirmed payroll", async () => {
    await render(); await act(async () => byText("التفاصيل")?.click());
    expect(button("[data-payroll-edit]")).toBeNull();
  });
});
