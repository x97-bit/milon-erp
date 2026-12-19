import { describe, expect, it, vi } from "vitest";

// The tested functions below are pure transformations; this prevents the service module
// from initializing a real database client while retaining its actual source functions.
vi.mock("./db", () => ({ db: {}, schema: {} }));

import { attendanceRowFromDay, dayRules, defaultAttendanceSettings, shiftDefFor, type EmployeeShift } from "./attendance/service";
import { computeDay } from "../shared/attendance/engine/day";
import { addDays, zonedToUtc } from "../shared/attendance/engine/time";

const date = "2026-10-22";
const settings = defaultAttendanceSettings("synthetic-store-only");
const rules = dayRules({ ...settings, graceMinutes: 60, earlyLeaveGraceMinutes: 5 });
const at = (day: string, time: string) => zonedToUtc(day, time, rules.timezone);
const context = {
  date,
  nowMs: at(addDays(date, 2), "12:00"),
  isHoliday: false,
  leaveType: null,
};

function employeeShift(allowedDelayMinutes = 15): EmployeeShift {
  return {
    shift: {
      startTime: "09:00",
      endTime: "17:00",
      breakDurationMinutes: 0,
      allowedDelayMinutes,
    } as EmployeeShift["shift"],
    days: [],
  };
}

describe("shift deduction engine mapping", () => {
  it("uses the shift grace, not the store grace, and applies each late-count mode from the actual engine", () => {
    const shift = shiftDefFor(employeeShift(15), date, rules);
    expect(shift?.graceMinutes).toBe(15);

    const punches = [
      { kind: "in" as const, time: at(date, "09:20") },
      { kind: "out" as const, time: at(date, "17:00") },
    ];
    const afterGrace = computeDay(shift, punches, { ...rules, lateCountMode: "after_grace" }, context);
    const fromStart = computeDay(shift, punches, { ...rules, lateCountMode: "from_start" }, context);

    expect(afterGrace).toMatchObject({ rawLateMinutes: 20, lateMinutes: 5, status: "present" });
    expect(fromStart).toMatchObject({ rawLateMinutes: 20, lateMinutes: 20, status: "present" });
  });

  it("uses early-leave grace as a threshold and maps the full raw early minutes after it is exceeded", () => {
    const shift = shiftDefFor(employeeShift(), date, rules);
    const result = computeDay(shift, [
      { kind: "in", time: at(date, "09:00") },
      { kind: "out", time: at(date, "16:48") },
    ], rules, context);

    // The 5-minute allowance gates the deduction; it is not subtracted from raw early time.
    expect(result.earlyLeaveMinutes).toBe(12);
    expect(attendanceRowFromDay(result)).toMatchObject({
      status: "present",
      earlyLeaveMinutes: 12,
    });
  });
});
