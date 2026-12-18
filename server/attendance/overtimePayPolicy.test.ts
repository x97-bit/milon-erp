import { describe, expect, it } from "vitest";
import { payrollOvertimePay, payrollOvertimePolicyDate } from "./overtimePayPolicy";
import { parseStoreAttendancePayrollPolicy } from "../../shared/attendance/storePayrollPolicy";
import { computeDay } from "../../shared/attendance/engine/day";
import { zonedToUtc } from "../../shared/attendance/engine/time";

const policy = parseStoreAttendancePayrollPolicy(JSON.stringify({ version: 1, storeId: "synthetic-store", overtimePay: { enabled: false, effectiveFrom: "2026-11-06" }, initialGracePeriods: [] }), "synthetic-store");
const args = { date: "2026-11-07", overtimeHours: 1, baseSalary: 900_000, pricePerHour: 0, officialHours: 9, policy: null };

describe("store-scoped overtime money policy", () => {
  it("keeps rate zero as automatic pay without an explicit policy", () => {
    expect(payrollOvertimePay(args)).toBe(900_000 / (30 * 9) * 1.5);
  });
  it("keeps the positive hourly rate without an explicit policy", () => {
    expect(payrollOvertimePay({ ...args, overtimeHours: 2, pricePerHour: 4_000 })).toBe(2 * 4_000);
  });
  it("returns zero money at the effective date even when a shift rate is positive", () => {
    expect(payrollOvertimePay({ ...args, date: "2026-11-06", policy, pricePerHour: 4_000 })).toBe(0);
  });
  it("returns zero instead of salary fallback after the effective date", () => {
    expect(payrollOvertimePay({ ...args, policy })).toBe(0);
  });
  it("does not change earlier overtime pay", () => {
    expect(payrollOvertimePay({ ...args, date: "2026-11-05", policy })).toBe(payrollOvertimePay(args));
  });
  it("retains completed night-work overtime minutes while returning zero money", () => {
    const shift = { startTime: "15:00", endTime: "23:59", breakMinutes: 0, graceMinutes: 10 };
    const rules = { timezone: "Asia/Baghdad", weekendDays: [], graceMinutes: 10, lateCountMode: "after_grace" as const, halfDayLateMinutes: 240, earlyLeaveGraceMinutes: 5, overtimeMinMinutes: 30, missingOutAfterHours: 4 };
    const day = computeDay(shift, [{ kind: "in", time: zonedToUtc("2026-11-07", "15:00", rules.timezone) }, { kind: "out", time: zonedToUtc("2026-11-08", "00:59", rules.timezone) }], rules, { date: "2026-11-07", nowMs: zonedToUtc("2026-11-08", "01:00", rules.timezone), isHoliday: false, leaveType: null });
    const before = JSON.stringify(day);
    expect(day.overtimeMinutes).toBe(60);
    expect(payrollOvertimePay({ ...args, overtimeHours: day.overtimeMinutes / 60, policy })).toBe(0);
    expect(JSON.stringify(day)).toBe(before);
    expect(day.lastOut).toBe(zonedToUtc("2026-11-08", "00:59", rules.timezone));
  });
  it("preserves fractional hours and custom official-hour salary fallback", () => {
    expect(payrollOvertimePay({ ...args, overtimeHours: 0.5, officialHours: 8 })).toBe(0.5 * 900_000 / (30 * 8) * 1.5);
  });
  it("allows an explicitly enabled policy to keep the established calculation", () => {
    const enabled = parseStoreAttendancePayrollPolicy(JSON.stringify({ version: 1, storeId: "synthetic-store", overtimePay: { enabled: true, effectiveFrom: "2026-11-06" }, initialGracePeriods: [] }), "synthetic-store");
    expect(payrollOvertimePay({ ...args, policy: enabled })).toBe(payrollOvertimePay(args));
  });
});

describe("effective overtime policy date across midnight", () => {
  it("uses known Baghdad checkout date while keeping the original work date separate", () => {
    const workDate = "2026-11-05";
    const date = payrollOvertimePolicyDate(workDate, Date.parse("2026-11-06T00:30:00+03:00"));
    expect(date).toBe("2026-11-06");
    expect(workDate).toBe("2026-11-05");
    expect(payrollOvertimePay({ ...args, date, policy })).toBe(0);
  });
  it("keeps earlier completed overtime unaffected and never invents an unknown checkout", () => {
    const workDate = "2026-11-05";
    expect(payrollOvertimePolicyDate(workDate, null)).toBe(workDate);
    const date = payrollOvertimePolicyDate(workDate, Date.parse("2026-11-05T23:59:00+03:00"));
    expect(date).toBe(workDate);
    expect(payrollOvertimePay({ ...args, date, policy })).toBe(payrollOvertimePay(args));
  });
});
