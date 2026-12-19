import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { attendanceCheckoutCorrections } from "../../drizzle/attendanceCorrectionsSchema";
import { computeDay, type DayRules } from "../../shared/attendance/engine/day";
import { zonedToUtc } from "../../shared/attendance/engine/time";
import {
  assertCheckoutCorrectionRequest,
  enginePunchInputForRawTerminalState,
  overlayApprovedCheckout,
  requestedCheckoutUtc,
  type ApprovedCheckoutOverlay,
  type RawAcceptedPunchForCorrection,
} from "../../shared/attendance/checkoutCorrection";

const TZ = "Asia/Baghdad";
const rules: DayRules = {
  timezone: TZ,
  weekendDays: [5],
  graceMinutes: 10,
  lateCountMode: "after_grace",
  halfDayLateMinutes: 240,
  earlyLeaveGraceMinutes: 5,
  overtimeMinMinutes: 30,
  missingOutAfterHours: 4,
};
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const dayShift = { startTime: "08:00", endTime: "17:00", breakMinutes: 0 };

function correction(date = "2026-10-07"): ApprovedCheckoutOverlay {
  return {
    id: "correction-1",
    workDate: date,
    acceptedLastInPunchId: "in-final",
    approvedCheckoutAt: at(date, "17:00"),
    reason: "تعذر تسجيل الانصراف بسبب عطل موثق",
    approvedByUserId: "manager-1",
    approvedAt: at("2026-10-08", "10:00"),
  };
}

function midShiftOpenHistory(date = "2026-10-07"): RawAcceptedPunchForCorrection[] {
  return [
    { id: "in-first", kind: "in", serverTime: at(date, "09:00"), workDate: date },
    { id: "out-break", kind: "out", serverTime: at(date, "12:00"), workDate: date },
    { id: "in-final", kind: "in", serverTime: at(date, "13:00"), workDate: date },
  ];
}

describe("manager-approved missing checkout overlay", () => {
  it("keeps a day open when a historical mid-shift OUT is followed by a final accepted IN", () => {
    const rawOnly = enginePunchInputForRawTerminalState(midShiftOpenHistory());
    expect(rawOnly).toEqual([
      { kind: "in", time: at("2026-10-07", "09:00") },
      { kind: "in", time: at("2026-10-07", "13:00") },
    ]);
    const day = computeDay(dayShift, rawOnly, rules, {
      date: "2026-10-07",
      nowMs: at("2026-10-09", "12:00"),
      isHoliday: false,
      leaveType: null,
    });
    expect(day.status).toBe("missing_out");
    expect(day.lastOut).toBeNull();
  });

  it("applies after a mid-shift OUT followed by a final open IN, survives recomputation, and never writes raw history", () => {
    const raw = midShiftOpenHistory();
    const before = structuredClone(raw);

    const first = overlayApprovedCheckout({ rawAcceptedPunches: raw, correction: correction() });
    const second = overlayApprovedCheckout({ rawAcceptedPunches: raw, correction: correction() });

    expect(first.state).toBe("applied");
    expect(second).toEqual(first);
    expect(raw).toEqual(before); // overlay has no raw attendance mutation path
    expect(first.punchInput).toEqual([
      { kind: "in", time: at("2026-10-07", "09:00") },
      { kind: "out", time: at("2026-10-07", "12:00") },
      { kind: "in", time: at("2026-10-07", "13:00") },
      { kind: "out", time: at("2026-10-07", "17:00") },
    ]);

    const recomputed = computeDay(dayShift, first.punchInput, rules, {
      date: "2026-10-07",
      nowMs: at("2026-10-09", "12:00"),
      isHoliday: false,
      leaveType: null,
    });
    expect(recomputed.lastOut).toBe(at("2026-10-07", "17:00"));
    expect(recomputed.status).toBe("present");
  });

  it("fails closed when the anchor disappears or a raw OUT becomes the final accepted event", () => {
    const raw = midShiftOpenHistory();
    const withRealOut = [...raw, { id: "real-out", kind: "out", serverTime: at("2026-10-07", "17:15"), workDate: "2026-10-07" }];
    const outWins = overlayApprovedCheckout({ rawAcceptedPunches: withRealOut, correction: correction() });
    expect(outWins.state).toBe("suppressed_raw_out");
    expect(outWins.punchInput).toHaveLength(4);
    expect(outWins.punchInput.at(-1)).toEqual({ kind: "out", time: at("2026-10-07", "17:15") });

    const stale = overlayApprovedCheckout({ rawAcceptedPunches: raw, correction: { ...correction(), acceptedLastInPunchId: "deleted-in" } });
    expect(stale.state).toBe("suppressed_anchor_missing");
    expect(stale.punchInput).toHaveLength(3);
  });

  it("rejects malformed, foreign-date, ambiguous and empty-reason requests before any persistence path", () => {
    expect(() => assertCheckoutCorrectionRequest({ date: "2026-02-30", checkOutTime: "17:00", reason: "سبب" })).toThrow("Invalid work date");
    expect(() => assertCheckoutCorrectionRequest({ date: "2026-10-07", checkOutTime: "24:00", reason: "سبب" })).toThrow("Invalid checkout time");
    expect(() => assertCheckoutCorrectionRequest({ date: "2026-10-07", checkoutDate: "2026-10-09", checkOutTime: "17:00", reason: "سبب" })).toThrow("Checkout date");
    expect(() => assertCheckoutCorrectionRequest({ date: "2026-10-07", checkoutDate: "2026-10-08", nextDay: true, checkOutTime: "17:00", reason: "سبب" })).toThrow("Choose checkoutDate");
    expect(() => assertCheckoutCorrectionRequest({ date: "2026-10-07", checkOutTime: "17:00", reason: "  " })).toThrow("Invalid correction reason");
  });

  it("resolves an overnight checkout to Baghdad UTC only when the service has separately confirmed a night shift", () => {
    assertCheckoutCorrectionRequest({ date: "2026-10-07", checkOutTime: "06:10", nextDay: true, reason: "وردية ليلية" });
    expect(requestedCheckoutUtc({ date: "2026-10-07", checkOutTime: "06:10", nextDay: true, timezone: TZ })).toEqual({
      checkoutDate: "2026-10-08",
      checkoutAt: at("2026-10-08", "06:10"),
    });
  });

  it("persists one immutable correction decision per store, employee and work date", () => {
    const config = getTableConfig(attendanceCheckoutCorrections);
    const unique = config.indexes.find(index => index.config.name === "attendance_checkout_corrections_employee_day_uq");
    expect(unique?.config.unique).toBe(true);
    expect(unique?.config.columns.map(column => column.name)).toEqual(["store_id", "employee_id", "work_date"]);
    expect(config.columns.map(column => column.name)).toEqual(expect.arrayContaining([
      "accepted_last_in_punch_id",
      "approved_checkout_at",
      "reason",
      "approved_by_user_id",
      "approved_at",
      "original_state_json",
    ]));
  });
});
