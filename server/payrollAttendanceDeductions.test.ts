import { describe, expect, it } from "vitest";
import type { DayResult } from "../shared/attendance/engine/day";
import {
  allocateMonthlyComponent,
  buildPayrollAttendanceEvidence,
  finalizePayrollAttendanceEvidence,
  readPayrollAttendanceEvidenceSnapshot,
} from "./payrollAttendanceDeductions";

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

function evidence(days: DayResult[], overrides: Partial<Parameters<typeof buildPayrollAttendanceEvidence>[0]> = {}) {
  return buildPayrollAttendanceEvidence({
    baseSalary: 300_000,
    currency: "IQD",
    settings,
    shift,
    days,
    leaveDays: new Map(),
    ...overrides,
  });
}

describe("payroll attendance daily deduction evidence", () => {
  it("shows the smaller after-grace charge when 97 and 21 are raw late minutes", () => {
    const result = evidence([
      day({ date: "2026-10-11", rawLateMinutes: 97, lateMinutes: 87 }),
      day({ date: "2026-10-12", rawLateMinutes: 21, lateMinutes: 11 }),
    ]);

    expect(result?.monthly).toEqual({ absence: 0, late: 9_800, earlyLeave: 0, total: 9_800 });
    expect(result?.days.map(value => ({
      date: value.date,
      raw: value.rawLateMinutes,
      engine: value.engineChargeableLateMinutes,
      payroll: value.payrollChargeableLateMinutes,
      late: value.components.late,
      total: value.components.total,
    }))).toEqual([
      { date: "2026-10-11", raw: 97, engine: 87, payroll: 87, late: 8_700, total: 8_700 },
      { date: "2026-10-12", raw: 21, engine: 11, payroll: 11, late: 1_100, total: 1_100 },
    ]);
  });

  it("does not assume that displayed 97 and 21 are raw: when they are chargeable UI values, their per-minute amounts remain distinct", () => {
    const result = evidence([
      day({ date: "2026-10-11", rawLateMinutes: 97, lateMinutes: 97 }),
      day({ date: "2026-10-12", rawLateMinutes: 21, lateMinutes: 21 }),
    ], {
      settings: { ...settings, lateCountMode: "from_start" },
    });

    expect(result?.monthly).toEqual({ absence: 0, late: 11_800, earlyLeave: 0, total: 11_800 });
    expect(result?.days.map(value => value.components.late)).toEqual([9_700, 2_100]);
  });

  it("keeps raw, engine, and payroll-chargeable lateness distinct when a long late becomes half-day", () => {
    const result = evidence([
      day({
        date: "2026-10-13",
        rawLateMinutes: 97,
        lateMinutes: 0,
        halfDayAbsence: true,
      }),
      day({ date: "2026-10-14", rawLateMinutes: 21, lateMinutes: 21 }),
    ], {
      settings: { ...settings, halfDayLateMinutes: 90 },
    });

    expect(result?.monthly).toEqual({ absence: 5_000, late: 2_100, earlyLeave: 0, total: 7_100 });
    expect(result?.days[0]).toMatchObject({
      rawLateMinutes: 97,
      engineChargeableLateMinutes: 0,
      payrollChargeableLateMinutes: 0,
      absenceUnits: 0.5,
      halfDayAbsence: true,
      components: { absence: 5_000, late: 0, earlyLeave: 0, total: 5_000 },
    });
    expect(result?.days[0].reason).toContain("نصف يوم");
    expect(result?.days[1]).toMatchObject({
      payrollChargeableLateMinutes: 21,
      components: { absence: 0, late: 2_100, earlyLeave: 0, total: 2_100 },
    });
  });

  it("keeps missing checkout review-pending: no half-day absence, known post-grace late only", () => {
    const result = evidence([
      day({
        date: "2026-10-15",
        status: "missing_out",
        lastOut: null,
        workedMinutes: 0,
        rawLateMinutes: 97,
        lateMinutes: 87,
      }),
    ]);

    expect(result?.monthly).toEqual({ absence: 0, late: 8_700, earlyLeave: 0, total: 8_700 });
    expect(result?.days[0]).toMatchObject({
      rawLateMinutes: 97,
      engineChargeableLateMinutes: 87,
      payrollChargeableLateMinutes: 87,
      absenceUnits: 0,
      classification: "missing_out_review",
      halfDayAbsence: false,
      pendingReview: true,
      reviewReason: "missing_checkout",
      components: { absence: 0, late: 8_700, earlyLeave: 0, total: 8_700 },
    });
    expect(result?.days[0].reason).toContain("انصراف غير مسجل — يحتاج معالجة");
    expect(result?.review).toEqual({ pendingMissingCheckoutDates: ["2026-10-15"] });
  });

  it("charges 31 raw minutes with 10-minute engine grace exactly once: 21 × 84 = 1,764", () => {
    const result = evidence([
      day({
        date: "2026-10-15",
        status: "missing_out",
        lastOut: null,
        workedMinutes: 0,
        rawLateMinutes: 31,
        lateMinutes: 21,
      }),
    ], {
      shift: { ...shift, lateDeductionPerMinute: 84 },
    });

    expect(result?.monthly).toEqual({ absence: 0, late: 1_764, earlyLeave: 0, total: 1_764 });
    expect(result?.days[0]).toMatchObject({
      payrollChargeableLateMinutes: 21,
      absenceUnits: 0,
      pendingReview: true,
      components: { absence: 0, late: 1_764, earlyLeave: 0, total: 1_764 },
    });
  });

  it("does not invent a late amount when the configured per-minute rate is zero", () => {
    const result = evidence([
      day({ date: "2026-10-16", rawLateMinutes: 21, lateMinutes: 11 }),
    ], {
      shift: { ...shift, lateDeductionPerMinute: 0 },
    });

    expect(result?.days[0]).toMatchObject({
      payrollChargeableLateMinutes: 11,
      lateDeductionPerMinute: 0,
      components: { absence: 0, late: 0, earlyLeave: 0, total: 0 },
    });
    expect(result?.days[0].reason).toContain("سعر دقيقة التأخير المضبوط 0");
  });

  it("does not include missing checkout in absence allocation while preserving exact monthly rounding", () => {
    const result = evidence([
      day({ date: "2026-10-17", status: "absent", firstIn: null, lastOut: null, workedMinutes: 0 }),
      day({ date: "2026-10-18", status: "missing_out", lastOut: null, workedMinutes: 0 }),
    ], {
      baseSalary: 100_000,
    });

    // daily rate = round(100000 / 30) = 3333. The missing checkout contributes
    // no invented half-day absence and remains review-pending instead.
    expect(result?.monthly).toEqual({ absence: 3_333, late: 0, earlyLeave: 0, total: 3_333 });
    expect(result?.days.map(value => value.components.absence)).toEqual([3_333, 0]);
    expect(result?.days.reduce((sum, value) => sum + value.components.total, 0)).toBe(3_333);
  });

  it("fails closed for invalid money, policy, or snapshot data rather than coercing to zero", () => {
    expect(evidence([day()], { currency: "EUR" })).toBeNull();
    expect(evidence([day()], { baseSalary: 1.5 })).toBeNull();
    expect(evidence([day()], { shift: { ...shift, absentDeductionDays: "not-a-number" } })).toBeNull();
    expect(allocateMonthlyComponent(1, [{ date: "2026-10-01", weight: Number.NaN }])).toBeNull();
    expect(readPayrollAttendanceEvidenceSnapshot({ version: 1, currency: "IQD" })).toBeNull();
  });
});

describe("future saved deduction evidence coverage", () => {
  const coverage = {
    from: "2026-10-01", throughDate: "2026-10-02", hasLegacyAttendance: false,
    expectedMonthly: { absence: 0, late: 9_800, earlyLeave: 0 },
  };
  const current = () => evidence([
    day({ date: "2026-10-01", rawLateMinutes: 97, lateMinutes: 87 }),
    day({ date: "2026-10-02", rawLateMinutes: 21, lateMinutes: 11 }),
  ]);
  it("saves complete source-derived dates only when they match the authoritative monthly attendance components", () => {
    const saved = finalizePayrollAttendanceEvidence(current(), coverage);
    expect(saved?.coverage?.componentScope).toBe("attendance_only");
    expect(saved?.days.map(item => item.components.total)).toEqual([8_700, 1_100]);
    expect(readPayrollAttendanceEvidenceSnapshot(saved)).toEqual(saved);
  });
  it("does not attach a proof for legacy inputs, missing dates, or a mismatch with payroll calculations", () => {
    expect(finalizePayrollAttendanceEvidence(current(), { ...coverage, hasLegacyAttendance: true })).toBeNull();
    expect(finalizePayrollAttendanceEvidence(current(), { ...coverage, throughDate: "2026-10-03" })).toBeNull();
    expect(finalizePayrollAttendanceEvidence(current(), { ...coverage, expectedMonthly: { ...coverage.expectedMonthly, late: 9_801 } })).toBeNull();
    expect(readPayrollAttendanceEvidenceSnapshot(current())).toBeNull();
  });
  it("rejects manipulated component totals and incompatible policy in optional saved JSON", () => {
    const saved = finalizePayrollAttendanceEvidence(current(), coverage)!;
    const bad = structuredClone(saved);
    bad.days[0].components.total++;
    bad.monthly.total++;
    expect(readPayrollAttendanceEvidenceSnapshot(bad)).toBeNull();
    const malformed = structuredClone(saved);
    Object.assign(malformed.policy, { lateDeductionPerMinute: null });
    expect(readPayrollAttendanceEvidenceSnapshot(malformed)).toBeNull();
  });

  it("does not treat missing evidence as a finalization policy prerequisite", () => {
    const clear = finalizePayrollAttendanceEvidence(current(), coverage)!;
    const legacy = structuredClone(clear) as any;
    legacy.version = 1;
    delete legacy.policyVersion;
    delete legacy.review;
    for (const daily of legacy.days) {
      delete daily.classification;
      delete daily.halfDayAbsence;
      delete daily.pendingReview;
      delete daily.reviewReason;
    }
    expect(readPayrollAttendanceEvidenceSnapshot(legacy)?.policyVersion).toBe("legacy_missing_out_half_day_v1");
    expect(readPayrollAttendanceEvidenceSnapshot({})).toBeNull();
  });
});
