import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { buildHRPayrollAttendancePdfDocument } from "../client/src/utils/hrPayrollAttendanceReportExports";

// Issued after the complete 1–31 October synthetic reporting period.
const GENERATED_AT = "2026-11-01T03:00:00.000Z";

function evidence(overrides: Record<string, unknown> = {}) {
  return {
    kind: "attendance_deduction_evidence_v1",
    verification: "current_rules_estimate",
    basis: "current_rules",
    policyVersion: "missing_out_review_v2",
    historical: false,
    review: { required: false, reason: null },
    comparison: {
      snapshot: null,
      estimated: { absence: 0, late: 6_700, earlyLeave: 0, total: 6_700 },
      reconciliation: "not_comparable",
    },
    provisional: true,
    currency: "IQD",
    method: { monthlyRounding: "component_monthly_rounding", allocation: "largest_remainder_by_date" },
    scheduled: { start: "09:00", end: "17:00", nightShift: false },
    actual: { in: "10:37", out: "17:00" },
    late: { rawMinutes: 97, engineChargeableMinutes: 67, chargeableMinutes: 67, graceMinutes: 30, lateCountMode: "after_grace", perMinuteRate: 100 },
    absence: { units: 0, dailyRate: 0, absentDeductionDays: 0, reason: "لا يوجد غياب في المثال التوضيحي." },
    outsideDuringShiftMinutes: 0,
    components: { absence: 0, late: 6_700, earlyLeave: 0, total: 6_700 },
    componentReasons: {
      absence: "لا يوجد غياب في المثال التوضيحي.",
      late: "97 دقيقة خام، بعد سماح 30 دقيقة يصبح المحتسب 67 دقيقة.",
      earlyLeave: "لا يوجد انصراف مبكر في المثال التوضيحي.",
    },
    monthlyComponentTotals: { absence: 0, late: 6_700, earlyLeave: 0 },
    totalAmount: 6_700,
    reason: "مثال توضيحي فقط بالقواعد الحالية؛ لا يثبت خصماً تاريخياً ولا يمثل بيانات مستخدم.",
    ...overrides,
  };
}

function routineZeroEvidence() {
  return evidence({
    comparison: {
      snapshot: null,
      estimated: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
      reconciliation: "not_comparable",
    },
    actual: { in: "09:00", out: "17:00" },
    late: { rawMinutes: 0, engineChargeableMinutes: 0, chargeableMinutes: 0, graceMinutes: 0, lateCountMode: "after_grace", perMinuteRate: 100 },
    components: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
    componentReasons: {
      absence: "لا يوجد غياب في اليوم الاعتيادي.",
      late: "لا يوجد تأخير محتسب في اليوم الاعتيادي.",
      earlyLeave: "لا يوجد انصراف مبكر في اليوم الاعتيادي.",
    },
    monthlyComponentTotals: { absence: 0, late: 0, earlyLeave: 0 },
    totalAmount: 0,
    reason: "دليل صفري ليوم حضور اعتيادي؛ لا يلزم له ملحق منفصل.",
  });
}

function reportWithDays(dayCount: number) {
  const days = Array.from({ length: dayCount }, (_, index) => {
    const day = String(index + 1).padStart(2, "0");
    const isLate = index === 0;
    return {
      date: `2026-10-${day}`,
      status: isLate ? "late" : "present",
      scheduledStartTime: "09:00",
      scheduledEndTime: "17:00",
      checkInTime: isLate ? "10:37" : "09:00",
      checkOutTime: "17:00",
      workedMinutes: isLate ? 383 : 480,
      lateMinutes: isLate ? 67 : 0,
      rawLateMinutes: isLate ? 97 : 0,
      earlyLeaveMinutes: 0,
      outsideDuringShiftMinutes: 0,
      overtimeMinutes: 0,
      missingCheckout: false,
      correction: null,
      // Production reports can attach an evidence envelope to every computed day.
      // Routine zero-value envelopes must remain in the main table, not create one
      // appendix page per day.
      deduction: isLate ? evidence() : routineZeroEvidence(),
    };
  });
  return {
    store: { name: "متجر ميلون التوضيحي" },
    period: { month: 10, year: 2026, from: "2026-10-01", to: "2026-10-31", throughDate: "2026-10-31" },
    generatedAt: GENERATED_AT,
    totalsByCurrency: [{ currency: "IQD", net: 892_000, employeeCount: 1 }],
    employees: [{
      id: "synthetic-employee-2026",
      name: "الموظف التوضيحي",
      currency: "IQD",
      payroll: { id: "synthetic-payroll-2026", status: "calculated", base: 900_000, overtime: 0, bonuses: 0, deductions: 8_000, advances: 0, net: 892_000, updatedAt: GENERATED_AT, paidAt: null, locked: false },
      attendance: {
        summary: { presentDays: dayCount, absentDays: 0, lateMinutes: 67, earlyLeaveMinutes: 0, overtimeMinutes: 0, workedMinutes: days.reduce((total, day) => total + day.workedMinutes, 0), missingCheckoutDays: 0 },
        days,
      },
    }],
  } as any;
}

describe("native HR payroll PDF", () => {
  it("embeds Cairo native text and accepts finalized componentReasons without a browser or rasterized page", async () => {
    const document = await buildHRPayrollAttendancePdfDocument(reportWithDays(1), null);
    const bytes = Buffer.from(document.output("arraybuffer"));

    // Initial overview + attendance + substantive evidence appendix; a scoped
    // one-employee report deliberately has no redundant aggregate cover.
    expect(document.getNumberOfPages()).toBe(3);
    expect(bytes.subarray(0, 8).toString("ascii")).toBe("%PDF-1.3");
    expect(bytes.includes(Buffer.from("/Subtype /Type0"))).toBe(true);
    expect(bytes.includes(Buffer.from("/BaseFont /Cairo"))).toBe(true);
    expect(bytes.includes(Buffer.from("/Subtype /Image"))).toBe(false);
  });

  it("keeps a 31-day report with zero-evidence routine days to three table pages and one packed appendix", async () => {
    const document = await buildHRPayrollAttendancePdfDocument(reportWithDays(31), null);

    // Overview + 3 landscape attendance pages + one substantive late-day appendix.
    // A legacy one-entry-per-evidence layout would have created 31 extra appendix pages.
    expect(document.getNumberOfPages()).toBe(5);
    expect(document.internal.getCurrentPageInfo().pageNumber).toBe(document.getNumberOfPages());
  });
  it("exports compensation before recovery, recovered advance and net in searchable PDF text", async () => {
    const report = reportWithDays(1);
    Object.assign(report.employees[0].payroll, { base: 300000, deductions: 0, advances: 100000, net: 200000 });
    report.totalsByCurrency[0].net = 200000;
    const document = await buildHRPayrollAttendancePdfDocument(report, null);
    const text = spawnSync("pdftotext", ["-f", "1", "-l", "1", "-layout", "-", "-"], { input: Buffer.from(document.output("arraybuffer")), encoding: "utf8" });
    expect(text.status).toBe(0);
    expect(text.stdout).toContain("300,000");
    expect(text.stdout).toContain("100,000");
    expect(text.stdout).toContain("200,000");
  });

  it.each(["policyVersion", "historical", "review"])("rejects an explanation missing the required %s semantics", async (field) => {
    const report = reportWithDays(1);
    delete report.employees[0].attendance.days[0].deduction[field];
    await expect(buildHRPayrollAttendancePdfDocument(report, null)).rejects.toThrow("HR_REPORT_INVALID");
  });
});
