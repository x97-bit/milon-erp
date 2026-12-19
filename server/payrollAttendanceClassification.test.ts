import { describe, expect, it } from "vitest";
import type { DayResult } from "../shared/attendance/engine/day";
import {
  PAYROLL_ATTENDANCE_POLICY_VERSION,
  classifyPayrollAttendanceDay,
} from "./payrollAttendanceClassification";

function day(extra: Partial<DayResult> = {}): DayResult {
  return {
    date: "2026-10-01",
    status: "present",
    leaveType: null,
    scheduledStart: Date.parse("2026-10-01T06:00:00Z"),
    scheduledEnd: Date.parse("2026-10-01T14:00:00Z"),
    scheduledMinutes: 480,
    firstIn: Date.parse("2026-10-01T06:00:00Z"),
    lastOut: Date.parse("2026-10-01T14:00:00Z"),
    workedMinutes: 480,
    rawLateMinutes: 0,
    lateMinutes: 0,
    halfDayAbsence: false,
    earlyLeaveMinutes: 0,
    outsideMinutes: 0,
    overtimeMinutes: 0,
    isWorkingDay: true,
    ...extra,
  };
}

describe("payroll attendance classification: missing checkout review policy", () => {
  it("keeps the accepted raw day unchanged and uses the engine's already-graced 21 minutes exactly once", () => {
    const raw = day({
      status: "missing_out",
      lastOut: null,
      workedMinutes: 0,
      rawLateMinutes: 31,
      lateMinutes: 21,
    });
    const before = structuredClone(raw);

    const result = classifyPayrollAttendanceDay(raw);

    expect(raw).toEqual(before);
    expect(result).toMatchObject({
      policyVersion: PAYROLL_ATTENDANCE_POLICY_VERSION,
      kind: "missing_out_review",
      accumulatorStatus: "late",
      absenceUnits: 0,
      payrollChargeableLateMinutes: 21,
      payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: null,
      knownOvertimeMinutes: null,
      pendingReview: true,
      reviewReason: "missing_checkout",
    });
    // The classifier receives the engine output after 10-minute grace. At 84
    // IQD/minute the payroll component is exactly 21 × 84 = 1,764 IQD.
    expect(result.payrollChargeableLateMinutes * 84).toBe(1_764);
  });

  it("does not manufacture absence, early leave, or overtime when checkout is unknown", () => {
    const result = classifyPayrollAttendanceDay(day({
      status: "missing_out",
      lastOut: null,
      workedMinutes: 0,
      rawLateMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 37,
      overtimeMinutes: 53,
    }));

    expect(result).toMatchObject({
      kind: "missing_out_review",
      accumulatorStatus: "present",
      absenceUnits: 0,
      payrollChargeableLateMinutes: 0,
      payrollChargeableEarlyLeaveMinutes: 0,
      knownEarlyLeaveMinutes: null,
      knownOvertimeMinutes: null,
      pendingReview: true,
    });
  });

  it("keeps a real completed long-late half-day unchanged and retains its known early leave", () => {
    const result = classifyPayrollAttendanceDay(day({
      rawLateMinutes: 241,
      lateMinutes: 0,
      halfDayAbsence: true,
      earlyLeaveMinutes: 12,
      overtimeMinutes: 30,
    }));

    expect(result).toMatchObject({
      kind: "late_half_day",
      accumulatorStatus: "half_day",
      absenceUnits: 0.5,
      payrollChargeableLateMinutes: 0,
      payrollChargeableEarlyLeaveMinutes: 12,
      knownEarlyLeaveMinutes: 12,
      knownOvertimeMinutes: 30,
      pendingReview: false,
    });
  });

  it("does not reinterpret a true long-late half-day as a missing-checkout half-day, but still requires checkout review", () => {
    const result = classifyPayrollAttendanceDay(day({
      status: "missing_out",
      lastOut: null,
      workedMinutes: 0,
      rawLateMinutes: 241,
      lateMinutes: 0,
      halfDayAbsence: true,
    }));

    expect(result).toMatchObject({
      kind: "late_half_day",
      accumulatorStatus: "half_day",
      absenceUnits: 0.5,
      pendingReview: true,
      reviewReason: "missing_checkout",
      knownEarlyLeaveMinutes: null,
      knownOvertimeMinutes: null,
    });
  });

  it("does not apply grace a second time in from-start mode", () => {
    const result = classifyPayrollAttendanceDay(day({
      rawLateMinutes: 31,
      lateMinutes: 31,
    }));

    expect(result).toMatchObject({
      kind: "late",
      payrollChargeableLateMinutes: 31,
      pendingReview: false,
    });
  });
});
