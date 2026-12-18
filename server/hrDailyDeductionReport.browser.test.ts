/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { useUtils: () => ({ hr: { payroll: { attendanceReport: { fetch: mocks.fetch } } } }) } }));
import HRDailyDeductionReport from "../client/src/components/hr/workspace/HRDailyDeductionReport";

function fixture(options: {
  verification?: "verified_snapshot" | "current_rules_estimate";
  missingCheckout?: boolean;
  historical?: boolean;
} = {}) {
  const verification = options.verification ?? "current_rules_estimate";
  const missingCheckout = options.missingCheckout ?? false;
  const historical = options.historical ?? false;
  const components = historical
    ? { absence: 5000, late: 0, earlyLeave: 0, total: 5000 }
    : { absence: 0, late: 2100, earlyLeave: 0, total: 2100 };
  const policyVersion = historical ? "legacy_missing_out_half_day_v1" : "missing_out_review_v2";
  return {
    store: { name: "المتجر الصناعي" },
    period: { month: 10, year: 2026, from: "2026-10-01", to: "2026-10-31", throughDate: "2026-10-26" },
    generatedAt: "2026-10-26T03:00:00.000Z",
    totalsByCurrency: [{ currency: "IQD", net: 595000, employeeCount: 1 }],
    employees: [{
      id: "synthetic-employee", name: "موظف العينة", currency: "IQD",
      payroll: { id: "synthetic-payroll", status: "confirmed", base: 600000, overtime: 0, bonuses: 0, deductions: 5000, advances: 0, net: 595000, updatedAt: "2026-10-26T02:00:00.000Z", locked: true },
      attendance: {
        summary: { presentDays: 1, absentDays: 0, lateMinutes: 21, earlyLeaveMinutes: 0, overtimeMinutes: 0, workedMinutes: missingCheckout ? 0 : 449, missingCheckoutDays: missingCheckout ? 1 : 0 },
        days: [{
          date: "2026-10-25", status: missingCheckout ? "انصراف غير مسجل — يحتاج معالجة" : "حاضر", scheduledStartTime: "09:00", scheduledEndTime: "17:00", checkInTime: "09:31", checkOutTime: missingCheckout ? null : "17:00", workedMinutes: missingCheckout ? null : 449, lateMinutes: 21, rawLateMinutes: 31, earlyLeaveMinutes: missingCheckout ? null : 0, outsideDuringShiftMinutes: 0, overtimeMinutes: missingCheckout ? null : 0, missingCheckout, correction: null,
          deduction: {
            kind: "attendance_deduction_evidence_v1", verification, basis: verification === "verified_snapshot" ? "saved_snapshot" : "current_rules",
            comparison: { snapshot: verification === "verified_snapshot" ? components : null, estimated: historical ? null : components, reconciliation: verification === "verified_snapshot" ? "matches_snapshot" : "not_comparable" },
            provisional: verification !== "verified_snapshot", policyVersion, historical, review: { required: missingCheckout && !historical, reason: missingCheckout && !historical ? "missing_checkout" : null }, currency: "IQD",
            method: { monthlyRounding: "component_monthly_rounding", allocation: "largest_remainder_by_date" },
            scheduled: { start: "09:00", end: "17:00", nightShift: false }, actual: { in: "09:31", out: missingCheckout ? null : "17:00" },
            late: { rawMinutes: 31, engineChargeableMinutes: 21, chargeableMinutes: 21, graceMinutes: 10, lateCountMode: "after_grace", perMinuteRate: 100 },
            absence: { units: historical ? 0.5 : 0, dailyRate: 20000, absentDeductionDays: 1, reason: historical ? "سجل تاريخي قديم: انصراف مفقود حُوّل آنذاك إلى نصف يوم." : "لا يوجد غياب" }, outsideDuringShiftMinutes: 0,
            components, componentReasons: { absence: historical ? "سجل تاريخي قديم: نصف يوم محفوظ." : "لا يوجد غياب", late: "دقائق بعد السماح", earlyLeave: "لا يوجد خروج مبكر" }, monthlyComponentTotals: { absence: historical ? 5000 : 0, late: historical ? 0 : 2100, earlyLeave: 0 }, totalAmount: components.total, reason: historical ? "دليل مالي تاريخي محفوظ وفق سياسة سابقة؛ لا يُعاد احتسابه بالقواعد الحالية. سجل تاريخي قديم: انصراف مفقود حُوّل آنذاك إلى نصف يوم." : "تأخير بعد السماح، وليس نصف يوم؛ المصدر الحالي تقدير لا تعديل للكشف المقفل.",
          },
        }],
      },
    }],
  };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
let root: Root;
let host: HTMLDivElement;
const clickLoad = async () => { await act(async () => host.querySelector<HTMLButtonElement>("[data-load-daily-deductions]")?.click()); };
async function render(props = { month: 10, year: 2026, employeeId: undefined as string | undefined }) {
  await act(async () => root.render(createElement(HRDailyDeductionReport, props)));
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  mocks.fetch.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("HR dated deductions read-only report", () => {
  it("makes no endpoint request on mount and fresh fetch only after explicit action", async () => {
    mocks.fetch.mockResolvedValue(fixture());
    await render({ month: 10, year: 2026, employeeId: "synthetic-employee" });
    expect(mocks.fetch).not.toHaveBeenCalled();
    await clickLoad();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).toHaveBeenCalledWith({ month: 10, year: 2026, employeeId: "synthetic-employee" }, { staleTime: 0, retry: false });
    expect(host.textContent).toContain("موظف العينة");
    expect(host.textContent).toContain("تقدير بالقواعد الحالية");
    expect(host.textContent).toContain("5,000 د.ع");
    expect(host.textContent).toContain("2,100 د.ع");
    expect(host.textContent).toContain("ليس إثباتاً لما خُصم قديماً");
    expect(host.textContent).toContain("31 دقيقة");
    expect(host.textContent).toContain("21 دقيقة");
  });
  it("uses the saved-proof label only when endpoint supplies verified snapshot", async () => {
    mocks.fetch.mockResolvedValue(fixture({ verification: "verified_snapshot" }));
    await render(); await clickLoad();
    expect(host.querySelector("tbody span")?.textContent).toBe("خصم محفوظ موثق");
  });
  it("shows current v2 missing checkout as review-only without inventing an absence amount", async () => {
    mocks.fetch.mockResolvedValue(fixture({ missingCheckout: true }));
    await render(); await clickLoad();
    expect(host.textContent).toContain("انصراف غير مسجل — يحتاج معالجة");
    expect(host.textContent).toContain("لا مبلغ تسوية نهائي");
    expect(host.textContent).not.toContain("غياب/نصف يوم: 0 د.ع");
    expect(host.textContent).not.toContain("مبلغ تاريخي محفوظ وفق سياسة سابقة");
  });
  it("preserves verified historical v1 amount and components despite a current open attendance day", async () => {
    mocks.fetch.mockResolvedValue(fixture({ verification: "verified_snapshot", missingCheckout: true, historical: true }));
    await render(); await clickLoad();
    expect(host.textContent).toContain("5,000 د.ع");
    expect(host.textContent).toContain("غياب/نصف يوم: 5,000 د.ع");
    expect(host.textContent).toContain("دليل مالي تاريخي محفوظ — سياسة سابقة (v1)");
    expect(host.textContent).toContain("الحالة الحالية للحضور تحتاج معالجة");
    expect(host.textContent).not.toContain("لا مبلغ تسوية نهائي");
  });
  it("rejects a previous selected period response and does not show it", async () => {
    const old = deferred<ReturnType<typeof fixture>>(); mocks.fetch.mockReturnValue(old.promise);
    await render(); await clickLoad();
    await render({ month: 11, year: 2026, employeeId: undefined });
    await act(async () => old.resolve(fixture()));
    expect(host.textContent).not.toContain("موظف العينة");
    expect(host.querySelector<HTMLButtonElement>("[data-load-daily-deductions]")?.textContent).toContain("عرض تفاصيل الخصم");
  });
  it("rejects an endpoint response for another employee without displaying money", async () => {
    mocks.fetch.mockResolvedValue(fixture());
    await render({ month: 10, year: 2026, employeeId: "another-employee" }); await clickLoad();
    expect(host.querySelector("[role=alert]")).not.toBeNull();
    expect(host.textContent).not.toContain("موظف العينة");
    expect(host.textContent).not.toContain("2,100 د.ع");
  });
  it("clears previously displayed data if a fresh request fails", async () => {
    mocks.fetch.mockResolvedValueOnce(fixture()).mockRejectedValueOnce(new Error("تعذر الاتصال"));
    await render(); await clickLoad();
    expect(host.textContent).toContain("موظف العينة");
    await clickLoad();
    expect(host.querySelector("[role=alert]")).not.toBeNull();
    expect(host.textContent).not.toContain("موظف العينة");
  });
  it("never treats a missing monetary component as zero", async () => {
    const report = fixture();
    Object.assign(report.employees[0].attendance.days[0].deduction, { verification: "unavailable", basis: "none", currency: null, totalAmount: null, components: { absence: null, late: null, earlyLeave: null, total: null } });
    mocks.fetch.mockResolvedValue(report);
    await render(); await clickLoad();
    expect(host.textContent).toContain("المبلغ اليومي غير موثق");
    expect(host.textContent).toContain("غير موثق");
    expect([...host.querySelectorAll("bdi")].some((node) => node.textContent === "0 د.ع")).toBe(false);
  });

  it("keeps a no-IN administrative exception visible and shows raw37/engine27/charge0 with missing-out review", async () => {
    const report = fixture({ missingCheckout: true }) as any;
    const employee = report.employees[0];
    const grace = { id: "synthetic-initial", reason: "سماح أول أيام العمل بموافقة الإدارة", approvedAtISO: "2026-11-06T01:15:02.000Z" };
    const open = employee.attendance.days[0];
    Object.assign(open, { status: "سماح بداية العمل بموافقة الإدارة — انصراف غير مسجل",
      rawLateMinutes: 37, lateMinutes: 27, administrativeInitialGrace: grace });
    Object.assign(open.deduction, { administrativeInitialGrace: grace,
      components: { absence: 0, late: 0, earlyLeave: 0, total: 0 }, totalAmount: 0,
      reason: "سماح أول أيام العمل بموافقة الإدارة؛ خصومات الحضور معفاة ولا يرفع ذلك حاجز الاعتماد أو الصرف." });
    Object.assign(open.deduction.late, { rawMinutes: 37, engineChargeableMinutes: 27, chargeableMinutes: 0 });
    const noIn = structuredClone(open);
    Object.assign(noIn, { date: "2026-10-03", status: "سماح بداية العمل بموافقة الإدارة — لا توجد بصمة حضور",
      checkInTime: null, missingCheckout: false, rawLateMinutes: 0, lateMinutes: 0 });
    Object.assign(noIn.deduction, { review: { required: false, reason: null },
      reason: "سماح بداية العمل بموافقة الإدارة — لا توجد بصمة حضور؛ لا يُختلق وقت عمل." });
    employee.attendance.days.push(noIn);
    employee.attendance.summary.administrativelyExcusedDays = 1;
    employee.storeOvertimePayPolicy = { enabled: false, effectiveFrom: "2026-11-06" };
    mocks.fetch.mockResolvedValue(report);
    await render(); await clickLoad();
    expect(host.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(host.textContent).toContain("سماح بداية العمل بموافقة الإدارة — لا توجد بصمة حضور");
    expect(host.textContent).toContain(grace.reason);
    expect(host.textContent).toContain("37 دقيقة");
    expect(host.textContent).toContain("دقائق المحرك: 27 دقيقة");
    expect(host.textContent).toContain("لخصم التأخير: 0 دقيقة");
    expect(host.textContent).toContain("تقدير لتأخير الدخول فقط: 0 د.ع");
    expect(host.textContent).toContain("لا مبلغ تسوية نهائي");
    expect(host.textContent).toContain("ساعات الإضافي مسجلة دون أجر اعتباراً من 2026-11-06");
    expect(host.textContent).toContain("لا تدخل في عدد أيام الحضور الفعلي");
    expect(host.textContent).not.toContain("حاضر كامل بموافقة إدارية");
  });
});
