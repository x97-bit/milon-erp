import { describe, expect, it, vi } from "vitest";
import type { AdministrativeAttendanceDay } from "../shared/attendance/fullDayApproval";
import type { DayResult } from "../shared/attendance/engine/day";
// Pure report projection only: never initialize Redis, SQL or live attendance.
vi.mock("./db", () => ({ db: {}, schema: {} }));
vi.mock("./attendance/service", () => ({}));
import {
  ADMINISTRATIVE_FULL_DAY_APPROVAL_REASON,
  classifyPayrollAttendanceDay,
} from "./payrollAttendanceClassification";
import {
  buildPayrollAttendanceEvidence,
  finalizePayrollAttendanceEvidence,
  readPayrollAttendanceEvidenceSnapshot,
} from "./payrollAttendanceDeductions";
import { attendanceDayForPayrollReport } from "./hrPayrollAttendanceReport";

function day(extra: Partial<AdministrativeAttendanceDay> = {}): AdministrativeAttendanceDay {
  return {
    date: "2026-11-01",
    status: "missing_out",
    leaveType: null,
    scheduledStart: Date.parse("2026-11-01T06:00:00.000Z"),
    scheduledEnd: Date.parse("2026-11-01T14:00:00.000Z"),
    scheduledMinutes: 480,
    firstIn: Date.parse("2026-11-01T18:40:00.000Z"),
    lastOut: null,
    workedMinutes: 0,
    rawLateMinutes: 400,
    lateMinutes: 0,
    halfDayAbsence: true,
    earlyLeaveMinutes: 71,
    outsideMinutes: 0,
    overtimeMinutes: 48,
    isWorkingDay: true,
    ...extra,
  };
}

const settings = {
  graceMinutes: 10,
  lateCountMode: "after_grace" as const,
  halfDayLateMinutes: 240,
};
const shift = {
  allowedDelayMinutes: 10,
  absentDeductionDays: "1",
  lateDeductionPerMinute: 100,
  earlyLeaveDeductionPerMinute: 50,
};

function evidence(days: DayResult[]) {
  return buildPayrollAttendanceEvidence({
    baseSalary: 300_000,
    currency: "IQD",
    settings,
    shift,
    days,
    leaveDays: new Map(),
  });
}

describe("administrative full-day approval payroll evidence", () => {
  it("waives only approved full-day and late components while missing checkout review remains required", () => {
    const approved = day({
      administrativeFullDayApproval: {
        id: "synthetic-approval",
        reason: "اعتماد إداري لاختبار صناعي",
        approvedAt: Date.parse("2026-11-02T08:00:00.000Z"),
      },
    });
    const rawBefore = structuredClone(approved);

    const classification = classifyPayrollAttendanceDay(approved);
    const result = evidence([approved]);

    expect(approved).toEqual(rawBefore);
    expect(classification).toMatchObject({
      kind: "missing_out_review",
      accumulatorStatus: "present",
      absenceUnits: 0,
      payrollChargeableLateMinutes: 0,
      payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: null,
      knownOvertimeMinutes: null,
      pendingReview: true,
      reviewReason: "missing_checkout",
      administrativeFullDayApproval: {
        id: "synthetic-approval",
        reason: "اعتماد إداري لاختبار صناعي",
        approvedAt: "2026-11-02T08:00:00.000Z",
      },
    });
    expect(result?.monthly).toEqual({ absence: 0, late: 0, earlyLeave: 0, total: 0 });
    expect(result?.review).toEqual({ pendingMissingCheckoutDates: ["2026-11-01"] });
    expect(result?.days[0]).toMatchObject({
      rawLateMinutes: 400,
      engineChargeableLateMinutes: 0,
      payrollChargeableLateMinutes: 0,
      absenceUnits: 0,
      halfDayAbsence: false,
      pendingReview: true,
      reviewReason: "missing_checkout",
      earlyLeaveMinutes: 0,
      components: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
      administrativeFullDayApproval: {
        id: "synthetic-approval",
        reason: "اعتماد إداري لاختبار صناعي",
        approvedAt: "2026-11-02T08:00:00.000Z",
      },
    });
    expect(result?.days[0].reason).toContain(ADMINISTRATIVE_FULL_DAY_APPROVAL_REASON);
    expect(result?.days[0].reason).toContain("التأخير الخام 400 دقيقة");
    expect(result?.days[0].reason).not.toContain("ضمن حد السماح");
    expect(result?.days[0].reason).not.toContain("نصف يوم بسبب التأخير الطويل");
    expect(JSON.stringify(result?.days[0].administrativeFullDayApproval)).not.toMatch(
      /approvedByUserId|acceptedInFingerprint|firstAcceptedInPunchId|lastAcceptedInPunchId|originalStateJson/i
    );
    const saved = finalizePayrollAttendanceEvidence(result, {
      from: "2026-11-01",
      throughDate: "2026-11-01",
      hasLegacyAttendance: false,
      expectedMonthly: { absence: 0, late: 0, earlyLeave: 0 },
    })!;
    expect(readPayrollAttendanceEvidenceSnapshot(saved)).toEqual(saved);
    const privateApprovalField = structuredClone(saved) as any;
    privateApprovalField.days[0].administrativeFullDayApproval.approvedByUserId = "must-not-serialize";
    expect(readPayrollAttendanceEvidenceSnapshot(privateApprovalField)).toBeNull();
  });

  it("does not change an ordinary missing-out long-late half-day without a verified approval", () => {
    const result = evidence([day()]);

    expect(result?.monthly).toEqual({ absence: 5_000, late: 0, earlyLeave: 0, total: 5_000 });
    expect(result?.days[0]).toMatchObject({
      rawLateMinutes: 400,
      classification: "late_half_day",
      absenceUnits: 0.5,
      halfDayAbsence: true,
      pendingReview: true,
      reviewReason: "missing_checkout",
      components: { absence: 5_000, late: 0, earlyLeave: 0, total: 5_000 },
    });
    expect(result?.days[0].administrativeFullDayApproval).toBeUndefined();
  });

  it("keeps valid historical v1 money frozen and rejects approval metadata in that legacy evidence", () => {
    const current = evidence([day({
      status: "present",
      lastOut: Date.parse("2026-11-01T14:00:00.000Z"),
      workedMinutes: 480,
      rawLateMinutes: 0,
      lateMinutes: 0,
      halfDayAbsence: false,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
    })])!;
    const saved = finalizePayrollAttendanceEvidence(current, {
      from: "2026-11-01",
      throughDate: "2026-11-01",
      hasLegacyAttendance: false,
      expectedMonthly: { absence: 0, late: 0, earlyLeave: 0 },
    })!;
    const legacy = structuredClone(saved) as any;
    legacy.version = 1;
    delete legacy.policyVersion;
    delete legacy.review;
    for (const daily of legacy.days) {
      delete daily.classification;
      delete daily.halfDayAbsence;
      delete daily.pendingReview;
      delete daily.reviewReason;
      delete daily.administrativeFullDayApproval;
    }

    expect(readPayrollAttendanceEvidenceSnapshot(legacy)).toMatchObject({
      version: 1,
      policyVersion: "legacy_missing_out_half_day_v1",
      monthly: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
    });
    legacy.days[0].administrativeFullDayApproval = {
      id: "must-not-upgrade-v1",
      reason: "غير مستخدم",
      approvedAt: "2026-11-02T08:00:00.000Z",
    };
    expect(readPayrollAttendanceEvidenceSnapshot(legacy)).toBeNull();
  });

  it("reports an approval as a factual overlay while checkout-dependent physical outcomes stay unknown", () => {
    const approved = day({
      administrativeFullDayApproval: {
        id: "synthetic-approval",
        reason: "اعتماد إداري لاختبار صناعي",
        approvedAt: Date.parse("2026-11-02T08:00:00.000Z"),
      },
    });
    const reportDay = attendanceDayForPayrollReport(approved);
    const result = evidence([approved]);

    expect(reportDay).toMatchObject({
      status: "حاضر كامل بموافقة إدارية — انصراف غير مسجل",
      checkOutTime: null,
      workedMinutes: null,
      earlyLeaveMinutes: null,
      overtimeMinutes: null,
      missingCheckout: true,
      administrativeFullDayApproval: {
        id: "synthetic-approval",
        reason: "اعتماد إداري لاختبار صناعي",
        approvedAt: "2026-11-02T08:00:00.000Z",
      },
    });
    expect(result?.days[0].reason).toContain(ADMINISTRATIVE_FULL_DAY_APPROVAL_REASON);
    expect(result?.days[0].reason).toContain("لا يرفع ذلك حاجز مراجعة المسير");
  });
});
