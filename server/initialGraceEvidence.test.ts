import { describe, expect, it, vi } from "vitest";
import type { AdministrativeAttendanceDay } from "../shared/attendance/fullDayApproval";
import {
  hrPayrollAttendanceDaySchema,
  hrPayrollAttendanceReportEmployeeSchema,
} from "../shared/hrPayrollAttendanceReport";
import {
  administrativeInitialGraceForPayroll,
  classifyPayrollAttendanceDay,
} from "./payrollAttendanceClassification";
import {
  buildPayrollAttendanceEvidence,
  finalizePayrollAttendanceEvidence,
  readPayrollAttendanceEvidenceSnapshot,
} from "./payrollAttendanceDeductions";
vi.mock("./db", () => ({ db: {}, schema: {} }));
vi.mock("./attendance/service", () => ({}));
import {
  attendanceDayForPayrollReport,
  storedOvertimePayPolicyForReport,
  summarizeAttendanceDays,
} from "./hrPayrollAttendanceReport";
import { buildHRPayrollAttendancePdfHtml } from "../client/src/utils/hrPayrollAttendanceReportExports";

const grace = {
  id: "synthetic-initial-days",
  reason: "سماح أول أيام العمل 1–5 نوفمبر بموافقة الإدارة",
  approvedAt: Date.parse("2026-11-06T01:15:02.000Z"),
};
const safeGrace = {
  id: grace.id, reason: grace.reason, approvedAtISO: "2026-11-06T01:15:02.000Z",
};
function day(extra: Partial<AdministrativeAttendanceDay> = {}): AdministrativeAttendanceDay {
  return {
    date: "2026-11-05", status: "present", leaveType: null,
    scheduledStart: Date.parse("2026-11-05T06:00:00Z"),
    scheduledEnd: Date.parse("2026-11-05T14:00:00Z"), scheduledMinutes: 480,
    firstIn: Date.parse("2026-11-05T06:37:00Z"), lastOut: Date.parse("2026-11-05T14:00:00Z"),
    workedMinutes: 443, rawLateMinutes: 37, lateMinutes: 27,
    halfDayAbsence: false, earlyLeaveMinutes: 0, outsideMinutes: 0,
    overtimeMinutes: 0, isWorkingDay: true,
    administrativeInitialGrace: grace, ...extra,
  };
}
function evidence(days: AdministrativeAttendanceDay[], leaveDays = new Map<string, { isPaid: boolean }>()) {
  return buildPayrollAttendanceEvidence({
    baseSalary: 300_000, currency: "IQD",
    settings: { graceMinutes: 10, lateCountMode: "after_grace", halfDayLateMinutes: 240 },
    shift: { allowedDelayMinutes: 10, absentDeductionDays: "1", lateDeductionPerMinute: 84, earlyLeaveDeductionPerMinute: 50 },
    days, leaveDays,
  });
}
function saved(oneDay = day()) {
  return finalizePayrollAttendanceEvidence(evidence([oneDay]), {
    from: oneDay.date, throughDate: oneDay.date, hasLegacyAttendance: false,
    expectedMonthly: { absence: 0, late: 0, earlyLeave: 0 },
  })!;
}

describe("separate initial-days administrative payroll waiver", () => {
  it("waives Nov3 absence without inventing physical presence or time", () => {
    const raw = day({ date: "2026-11-03", status: "absent", firstIn: null, lastOut: null,
      workedMinutes: 0, rawLateMinutes: 0, lateMinutes: 0 });
    const before = structuredClone(raw);
    expect(classifyPayrollAttendanceDay(raw)).toMatchObject({
      sourceStatus: "absent", kind: "administrative_initial_grace", accumulatorStatus: "present",
      absenceUnits: 0, payrollChargeableLateMinutes: 0, payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: null, knownOvertimeMinutes: null, pendingReview: false,
      administrativeInitialGrace: safeGrace,
    });
    expect(attendanceDayForPayrollReport(raw)).toMatchObject({
      status: "سماح بداية العمل بموافقة الإدارة — لا توجد بصمة حضور",
      checkInTime: null, checkOutTime: null, workedMinutes: null,
      earlyLeaveMinutes: null, overtimeMinutes: null, missingCheckout: false,
      administrativeInitialGrace: safeGrace,
    });
    expect(evidence([raw])?.monthly.total).toBe(0);
    expect(evidence([raw])?.days[0].reason).toContain("لا يُثبت السماح حضوراً فعلياً");
    expect(summarizeAttendanceDays([raw])).toMatchObject({ presentDays: 0, absentDays: 0,
      administrativelyExcusedDays: 1, workedMinutes: 0, overtimeMinutes: 0 });
    expect(raw).toEqual(before);
  });

  it("preserves Nov5 raw37/grace10/engine27 and zero charge, missing OUT stays guarded", () => {
    const raw = day({ status: "missing_out", lastOut: null, workedMinutes: 0,
      earlyLeaveMinutes: 91, overtimeMinutes: 72 });
    const before = structuredClone(raw);
    expect(classifyPayrollAttendanceDay(raw)).toMatchObject({ accumulatorStatus: "present",
      absenceUnits: 0, payrollChargeableLateMinutes: 0, payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: null, knownOvertimeMinutes: null,
      pendingReview: true, reviewReason: "missing_checkout" });
    const result = evidence([raw])!;
    expect(result.days[0]).toMatchObject({ rawLateMinutes: 37, graceMinutes: 10,
      engineChargeableLateMinutes: 27, payrollChargeableLateMinutes: 0,
      administrativeInitialGrace: safeGrace, pendingReview: true,
      components: { absence: 0, late: 0, earlyLeave: 0, total: 0 } });
    expect(result.monthly.total).toBe(0);
    expect(result.review?.pendingMissingCheckoutDates).toEqual(["2026-11-05"]);
    expect(result.days[0].reason).toContain(grace.reason);
    expect(result.days[0].reason).toContain("لا يرفع الإعفاء حاجز الاعتماد أو الصرف");
    expect(attendanceDayForPayrollReport(raw)).toMatchObject({ rawLateMinutes: 37,
      lateMinutes: 27, checkOutTime: null, workedMinutes: null,
      earlyLeaveMinutes: null, overtimeMinutes: null, missingCheckout: true });
    expect(summarizeAttendanceDays([raw])).toMatchObject({ rawLateMinutes: 37,
      engineLateMinutes: 27, lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0,
      missingCheckoutDays: 1 });
    expect(readPayrollAttendanceEvidenceSnapshot(saved(raw))).toEqual(saved(raw));
    expect(raw).toEqual(before);
  });

  it("keeps terminal real IN without OUT pending even if the service labels it in_progress", () => {
    const raw = day({ status: "in_progress", lastOut: null, workedMinutes: 0 });
    expect(classifyPayrollAttendanceDay(raw)).toMatchObject({ pendingReview: true,
      knownEarlyLeaveMinutes: null, knownOvertimeMinutes: null, reviewReason: "missing_checkout" });
    expect(evidence([raw])?.review?.pendingMissingCheckoutDates).toEqual([raw.date]);
    expect(readPayrollAttendanceEvidenceSnapshot(saved(raw))).not.toBeNull();
  });

  it("waives real long-late/early-leave components but preserves completed physical time and overtime", () => {
    const raw = day({ rawLateMinutes: 241, lateMinutes: 0, halfDayAbsence: true,
      earlyLeaveMinutes: 12, overtimeMinutes: 45, workedMinutes: 525 });
    expect(classifyPayrollAttendanceDay(raw)).toMatchObject({ absenceUnits: 0,
      payrollChargeableEarlyLeaveMinutes: 0, knownEarlyLeaveMinutes: 12,
      knownOvertimeMinutes: 45, pendingReview: false });
    expect(evidence([raw])?.monthly.total).toBe(0);
    expect(attendanceDayForPayrollReport(raw)).toMatchObject({ workedMinutes: 525,
      earlyLeaveMinutes: 12, overtimeMinutes: 45 });
    expect(readPayrollAttendanceEvidenceSnapshot(saved(raw))).not.toBeNull();
  });

  it("retains Nov1's independent full-day decision and does not manufacture initial grace", () => {
    const fullDay = { id: "synthetic-Nov1-existing", reason: "اعتماد يوم 1 مستقل",
      approvedAt: Date.parse("2026-11-02T08:00:00Z") };
    const raw = day({ date: "2026-11-01", administrativeInitialGrace: undefined,
      status: "missing_out", lastOut: null, workedMinutes: 0, halfDayAbsence: true,
      rawLateMinutes: 400, lateMinutes: 0, administrativeFullDayApproval: fullDay });
    const before = structuredClone(raw);
    const result = classifyPayrollAttendanceDay(raw);
    expect(result.administrativeFullDayApproval).toEqual({ ...fullDay, approvedAt: "2026-11-02T08:00:00.000Z" });
    expect(result.administrativeInitialGrace).toBeUndefined();
    expect(result.pendingReview).toBe(true);
    expect(evidence([raw])?.monthly.total).toBe(0);
    expect(raw).toEqual(before);
  });

  it("leaves Nov6/ordinary grace10 charge27 and genuine long-late policy unchanged", () => {
    const ordinary = day({ date: "2026-11-06", administrativeInitialGrace: undefined });
    expect(classifyPayrollAttendanceDay(ordinary)).toMatchObject({ kind: "late",
      payrollChargeableLateMinutes: 27, pendingReview: false });
    expect(evidence([ordinary])?.monthly.late).toBe(2_268);
    const long = day({ date: "2026-11-10", administrativeInitialGrace: undefined,
      rawLateMinutes: 241, lateMinutes: 0, halfDayAbsence: true, earlyLeaveMinutes: 12 });
    expect(evidence([long])?.monthly).toEqual({ absence: 5_000, late: 0, earlyLeave: 600, total: 5_600 });
  });

  it.each(["upcoming", "not_employed", "untracked", "no_shift"] as const)("never grants a waiver to excluded status %s", status => {
    const raw = day({ status, firstIn: null, lastOut: null });
    expect(administrativeInitialGraceForPayroll(raw)).toBeNull();
    expect(classifyPayrollAttendanceDay(raw).administrativeInitialGrace).toBeUndefined();
    expect(evidence([raw])?.days[0].administrativeInitialGrace).toBeUndefined();
  });

  it("also waives unpaid leave attendance units only on verified initial days", () => {
    const raw = day({ status: "leave", firstIn: null, lastOut: null, workedMinutes: 0,
      rawLateMinutes: 0, lateMinutes: 0, leaveType: "unpaid" });
    const leaveDays = new Map([[raw.date, { isPaid: false }]]);
    expect(evidence([raw], leaveDays)?.days[0]).toMatchObject({ unpaidLeaveUnits: 0,
      absenceUnits: 0, components: { total: 0 } });
    expect(evidence([{ ...raw, administrativeInitialGrace: undefined }], leaveDays)?.monthly.absence).toBe(10_000);
    expect(leaveDays.get(raw.date)?.isPaid).toBe(false);
  });

  it.each([null, {}, { ...grace, approvedAt: "2026-11-06" }, { ...grace, approvedAt: NaN },
    { ...grace, reason: " " }, { ...grace, reason: " padded " }, { ...grace, approvedByUserId: "private" }, { ...grace, id: "x".repeat(129) }])(
    "fails closed for corrupt source grace %j", bad => {
      const raw = day({ administrativeInitialGrace: bad as any });
      expect(administrativeInitialGraceForPayroll(raw)).toBeNull();
      expect(classifyPayrollAttendanceDay(raw).payrollChargeableLateMinutes).toBe(27);
      expect(evidence([raw])).toBeNull();
    });

  it("reads canonical safe evidence only, rejects corrupt summaries/waiver amounts, and never upgrades v1", () => {
    const current = saved();
    expect(readPayrollAttendanceEvidenceSnapshot(JSON.parse(JSON.stringify(current)))).toEqual(current);
    for (const bad of [null, { ...safeGrace, approvedAtISO: "2026-11-06" },
      { ...safeGrace, approvedAtISO: "2026-11-06T01:15:02Z" }, { ...safeGrace, reason: " padded " },
      { ...safeGrace, storeId: "private" }, { ...safeGrace, approvedAt: grace.approvedAt }]) {
      const mutated = structuredClone(current) as any;
      mutated.days[0].administrativeInitialGrace = bad;
      expect(readPayrollAttendanceEvidenceSnapshot(mutated)).toBeNull();
      expect(hrPayrollAttendanceDaySchema.safeParse({ ...attendanceDayForPayrollReport(day()), administrativeInitialGrace: bad }).success).toBe(false);
    }
    const corrupt = structuredClone(current);
    corrupt.days[0].lateWeight = 1;
    expect(readPayrollAttendanceEvidenceSnapshot(corrupt)).toBeNull();
    const legacy = saved(day({ administrativeInitialGrace: undefined, rawLateMinutes: 0, lateMinutes: 0 })) as any;
    legacy.version = 1;
    delete legacy.policyVersion;
    delete legacy.review;
    for (const field of ["classification", "halfDayAbsence", "pendingReview", "reviewReason", "administrativeFullDayApproval"]) delete legacy.days[0][field];
    const before = structuredClone(legacy);
    expect(readPayrollAttendanceEvidenceSnapshot(legacy)?.policyVersion).toBe("legacy_missing_out_half_day_v1");
    expect(legacy).toEqual(before);
    legacy.days[0].administrativeInitialGrace = safeGrace;
    expect(readPayrollAttendanceEvidenceSnapshot(legacy)).toBeNull();
  });

  it("exports real zero deduction/raw-known/no-OUT and explicit no-IN exception without claiming final settlement", () => {
    const rawDays = [day({ date: "2026-11-03", status: "absent", firstIn: null, lastOut: null,
      workedMinutes: 0, rawLateMinutes: 0, lateMinutes: 0 }), day({ status: "missing_out", lastOut: null, workedMinutes: 0 })];
    const days = rawDays.map(attendanceDayForPayrollReport);
    const employee = hrPayrollAttendanceReportEmployeeSchema.parse({ id: "synthetic-report",
      name: "موظف صناعي", currency: "IQD", payroll: null,
      attendance: { days, summary: summarizeAttendanceDays(rawDays) } });
    const html = buildHRPayrollAttendancePdfHtml({ store: { name: "صناعي" },
      period: { month: 11, year: 2026, from: "2026-11-01", to: "2026-11-30", throughDate: "2026-11-06" },
      generatedAt: safeGrace.approvedAtISO, employees: [employee], totalsByCurrency: [] });
    expect(html).toContain("سماح بداية العمل بموافقة الإدارة — لا توجد بصمة حضور");
    expect(html).toContain(grace.reason);
    expect(html).toContain("لا يثبت التقرير جاهزية الاعتماد أو الصرف");
    expect(html).not.toContain("حاضر كامل بموافقة إدارية");
  });
});

describe("saved store overtime-pay policy public proof", () => {
  it("projects only the exact optional saved contract and rejects corruption instead of guessing", () => {
    expect(storedOvertimePayPolicyForReport(null)).toBeUndefined();
    expect(storedOvertimePayPolicyForReport({ version: 1 })).toBeUndefined();
    expect(storedOvertimePayPolicyForReport({ storeOvertimePayPolicy: { enabled: false, effectiveFrom: "2026-11-06" } }))
      .toEqual({ enabled: false, effectiveFrom: "2026-11-06" });
    for (const bad of [null, {}, { enabled: "false", effectiveFrom: "2026-11-06" },
      { enabled: false, effectiveFrom: "2026-02-30" }, { enabled: false, effectiveFrom: "2026-11-06", storeId: "private" }]) {
      expect(() => storedOvertimePayPolicyForReport({ storeOvertimePayPolicy: bad })).toThrow();
    }
  });

  it("exports a saved policy date with stored overtime money only, and omits the label for old snapshots", () => {
    const employee = hrPayrollAttendanceReportEmployeeSchema.parse({
      id: "synthetic", name: "صناعي", currency: "IQD",
      payroll: { id: "synthetic-locked", status: "paid", base: 300_000, overtime: 1_000,
        bonuses: 0, deductions: 0, advances: 0, net: 301_000, updatedAt: safeGrace.approvedAtISO, locked: true },
      storeOvertimePayPolicy: { enabled: false, effectiveFrom: "2026-11-06" },
      attendance: { days: [], summary: summarizeAttendanceDays([]) },
    });
    const report = { store: { name: "صناعي" },
      period: { month: 11, year: 2026, from: "2026-11-01", to: "2026-11-30", throughDate: "2026-11-06" },
      generatedAt: safeGrace.approvedAtISO, employees: [employee], totalsByCurrency: [] };
    const html = buildHRPayrollAttendancePdfHtml(report);
    expect(html).toContain("ساعات الإضافي مسجلة دون أجر اعتباراً من 2026-11-06");
    expect(html).toContain("أجر الإضافي المخزن فقط: 1,000 IQD");
    expect(employee.payroll?.overtime).toBe(1_000);
    delete employee.storeOvertimePayPolicy;
    expect(buildHRPayrollAttendancePdfHtml(report)).not.toContain("ساعات الإضافي مسجلة دون أجر");
  });
});
