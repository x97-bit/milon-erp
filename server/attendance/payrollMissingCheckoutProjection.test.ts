import { describe, expect, it, vi } from "vitest";

// attendanceRowFromDay is pure, but its module imports the database for sync paths.
// Mock it before importing the service so this regression test never creates a DB client.
vi.mock("../db", () => ({ db: {}, schema: {} }));

import { attendanceRowFromDay } from "./service";
import { computeDay, type DayRules } from "../../shared/attendance/engine/day";
import { zonedToUtc } from "../../shared/attendance/engine/time";

const date = "2026-10-22";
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
const shift = { startTime: "09:00", endTime: "17:00", breakMinutes: 0 };
const at = (time: string) => zonedToUtc(date, time, rules.timezone);
const missingCheckoutDay = (checkIn: string) =>
  computeDay(shift, [{ kind: "in", time: at(checkIn) }], rules, {
    date,
    nowMs: at("23:00"),
    isHoliday: false,
    leaveType: null,
  });

describe("payroll missing-checkout attendance projection", () => {
  it("projects a 31-minute arrival with 10-minute grace as known lateness, not a half day", () => {
    const day = missingCheckoutDay("09:31");
    expect(day).toMatchObject({
      status: "missing_out",
      rawLateMinutes: 31,
      lateMinutes: 21,
      lastOut: null,
    });

    expect(attendanceRowFromDay(day)).toEqual({
      status: "late",
      checkInTime: "09:31",
      checkOutTime: null,
      workingHours: null,
      overtimeHours: "0.0",
      lateMinutes: 21,
      earlyLeaveMinutes: 0,
      notes: "انصراف غير مسجل — يحتاج معالجة؛ لا يفرض نصف يوم تلقائياً",
    });
  });

  it("projects an on-time missing checkout as present with checkout-dependent hours unknown", () => {
    const day = missingCheckoutDay("09:00");
    expect(day).toMatchObject({
      status: "missing_out",
      rawLateMinutes: 0,
      lateMinutes: 0,
      lastOut: null,
    });

    expect(attendanceRowFromDay(day)).toMatchObject({
      status: "present",
      checkOutTime: null,
      workingHours: null,
      overtimeHours: "0.0",
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      notes: "انصراف غير مسجل — يحتاج معالجة؛ لا يفرض نصف يوم تلقائياً",
    });
  });

  it("retains the real long-late half-day policy while checkout, work, and overtime stay unknown", () => {
    const day = missingCheckoutDay("13:01");
    expect(day).toMatchObject({
      status: "missing_out",
      rawLateMinutes: 241,
      lateMinutes: 0,
      halfDayAbsence: true,
      lastOut: null,
    });

    expect(attendanceRowFromDay(day)).toEqual({
      status: "half_day",
      checkInTime: "13:01",
      checkOutTime: null,
      workingHours: null,
      overtimeHours: "0.0",
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      notes:
        "تأخير طويل (241 دقيقة) يُحسب نصف يوم — انصراف غير مسجل — يحتاج معالجة",
    });
  });
});
