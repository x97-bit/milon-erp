import { describe, expect, it, vi } from "vitest";

// These tests exercise pure approval/overlay behavior; no database client may be created.
vi.mock("./db", () => ({ db: {}, schema: {} }));

import {
  acceptedInApprovalAnchors,
  applyVerifiedFullDayApproval,
  buildOriginalStateJson,
  fingerprintAcceptedIns,
  validateFullDayApproval,
  type RawAcceptedPunchForFullDayApproval,
} from "./attendance/fullDayApprovals";
import { attendanceRowFromDay } from "./attendance/service";
import { computeDay, type DayRules } from "../shared/attendance/engine/day";
import { zonedToUtc } from "../shared/attendance/engine/time";

const storeId = "store-a";
const employeeId = "employee-a";
const workDate = "2026-11-01";
const approvedAt = 1_793_501_700_000;
const rules: DayRules = {
  timezone: "Asia/Baghdad",
  weekendDays: [5],
  graceMinutes: 10,
  lateCountMode: "after_grace",
  halfDayLateMinutes: 240,
  earlyLeaveGraceMinutes: 5,
  overtimeMinMinutes: 30,
  missingOutAfterHours: 4,
};
const shift = { startTime: "15:00", endTime: "23:00", breakMinutes: 0 };
const at = (time: string) => zonedToUtc(workDate, time, rules.timezone);
const atNextDay = (time: string) => zonedToUtc("2026-11-02", time, rules.timezone);

function rawIns(...entries: Array<[id: string, time: string]>): RawAcceptedPunchForFullDayApproval[] {
  return entries.map(([id, time]) => ({
    id,
    kind: "in",
    status: "accepted",
    workDate,
    serverTime: at(time),
  }));
}

function approvalFor(raw: RawAcceptedPunchForFullDayApproval[], overrides: Record<string, unknown> = {}) {
  const anchors = acceptedInApprovalAnchors(raw);
  return {
    id: "approval-1",
    storeId,
    employeeId,
    workDate,
    ...anchors,
    reason: "اعتماد يوم كامل وإعفاء التأخير",
    approvedByUserId: "manager-1",
    approvedAt,
    originalStateJson: buildOriginalStateJson({ storeId, employeeId, workDate, rawAcceptedPunches: raw }),
    ...overrides,
  };
}

function missingCheckoutDay(raw: RawAcceptedPunchForFullDayApproval[]) {
  return computeDay(
    shift,
    raw.map(punch => ({ kind: punch.kind as "in" | "out", time: punch.serverTime })),
    rules,
    // Shift ends at 23:00; four post-shift hours must elapse before the unchanged
    // engine reports missing_out rather than in_progress.
    { date: workDate, nowMs: atNextDay("03:01"), isHoliday: false, leaveType: null },
  );
}

describe("administrative full-day approval", () => {
  it("keeps no-approval long-late/missing-checkout behavior unchanged", () => {
    const raw = rawIns(["in-2140", "21:40"]);
    const day = missingCheckoutDay(raw);

    expect(day).toMatchObject({
      status: "missing_out",
      firstIn: at("21:40"),
      lastOut: null,
      workedMinutes: 0,
      rawLateMinutes: 400,
      lateMinutes: 0,
      halfDayAbsence: true,
      overtimeMinutes: 0,
    });
    expect(attendanceRowFromDay(day)).toMatchObject({
      status: "half_day",
      checkOutTime: null,
      workingHours: null,
      overtimeHours: "0.0",
      lateMinutes: 0,
    });
  });

  it("verifies all accepted IN anchors and waives only half-day/lateness after raw compute", () => {
    const raw = rawIns(["in-2140", "21:40"]);
    const approval = approvalFor(raw);
    const verified = validateFullDayApproval({ approval, rawAcceptedPunches: raw, storeId, employeeId, workDate });
    const rawDay = missingCheckoutDay(raw);
    const applied = applyVerifiedFullDayApproval(rawDay, verified);

    // The raw engine remains an open-shift result and physical outcomes remain unknown.
    expect(rawDay).toMatchObject({
      status: "missing_out",
      firstIn: at("21:40"),
      lastOut: null,
      workedMinutes: 0,
      rawLateMinutes: 400,
      halfDayAbsence: true,
      overtimeMinutes: 0,
    });
    expect(applied).toMatchObject({
      status: "missing_out",
      firstIn: at("21:40"),
      lastOut: null,
      workedMinutes: 0,
      rawLateMinutes: 400,
      lateMinutes: 0,
      halfDayAbsence: false,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      administrativeFullDayApproval: {
        id: "approval-1",
        reason: "اعتماد يوم كامل وإعفاء التأخير",
        approvedAt,
      },
    });
    expect(attendanceRowFromDay(applied)).toEqual({
      status: "present",
      checkInTime: "21:40",
      checkOutTime: null,
      workingHours: null,
      overtimeHours: "0.0",
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      notes: "حاضر بموافقة إدارية: اعتماد يوم كامل وإعفاء التأخير — انصراف غير مسجل — يحتاج معالجة",
    });
  });

  it("uses a deterministic fingerprint over all accepted IN ids and server times, not OUT punches", () => {
    const ins = rawIns(["in-later", "21:40"], ["in-earlier", "21:20"]);
    const plusOut: RawAcceptedPunchForFullDayApproval[] = [
      ...ins,
      { id: "out-later", kind: "out", status: "accepted", workDate, serverTime: at("23:00") },
    ];

    expect(fingerprintAcceptedIns(ins)).toBe(fingerprintAcceptedIns([...ins].reverse()));
    expect(fingerprintAcceptedIns(plusOut)).toBe(fingerprintAcceptedIns(ins));
    expect(fingerprintAcceptedIns([
      ...ins.slice(0, 1),
      { ...ins[1], serverTime: at("21:21") },
    ])).not.toBe(fingerprintAcceptedIns(ins));
  });

  it("fails closed for a foreign-scope record", () => {
    const raw = rawIns(["in-2140", "21:40"]);
    expect(() => validateFullDayApproval({
      approval: approvalFor(raw, { storeId: "foreign-store" }),
      rawAcceptedPunches: raw,
      storeId,
      employeeId,
      workDate,
    })).toThrow(/خارج نطاق/);
  });

  it("fails closed when an additional accepted IN makes an approval stale", () => {
    const raw = rawIns(["in-2140", "21:40"]);
    const approval = approvalFor(raw);
    const laterIn = [...raw, ...rawIns(["in-2200", "22:00"])];

    expect(() => validateFullDayApproval({
      approval,
      rawAcceptedPunches: laterIn,
      storeId,
      employeeId,
      workDate,
    })).toThrow(/قديم|لا يطابق/);
  });

  it("fails closed for a forged fingerprint or malformed/orphaned decision snapshot", () => {
    const raw = rawIns(["in-2140", "21:40"]);
    const base = approvalFor(raw);
    const forgedFingerprint = { ...base, acceptedInFingerprint: "0".repeat(64) };
    const malformedSnapshot = { ...base, originalStateJson: "{not-json" };
    const mismatchedSnapshot = {
      ...base,
      originalStateJson: JSON.stringify({
        version: 1,
        decision: "full_day_and_late_waiver",
        storeId,
        employeeId,
        workDate,
        firstAcceptedInPunchId: "other-in",
        lastAcceptedInPunchId: base.lastAcceptedInPunchId,
        acceptedInFingerprint: base.acceptedInFingerprint,
        waiveHalfDay: true,
        waiveLate: true,
      }),
    };

    for (const approval of [forgedFingerprint, malformedSnapshot, mismatchedSnapshot]) {
      expect(() => validateFullDayApproval({ approval, rawAcceptedPunches: raw, storeId, employeeId, workDate })).toThrow();
    }
  });
});
