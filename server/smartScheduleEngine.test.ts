import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ db: {}, schema: {} }));
import { dayRules, defaultAttendanceSettings, shiftDefFor, type EmployeeShift } from "./attendance/service";
import { computeDay, workDateFor } from "../shared/attendance/engine/day";
import { addDays, weekdayOf, zonedToUtc } from "../shared/attendance/engine/time";
import { applyWeekDays, patchShiftDay } from "../client/src/lib/attendance/shiftWeek";

const date = "2026-10-22";
const rules = dayRules(defaultAttendanceSettings("synthetic-only"));
const at = (day: string, time: string) => zonedToUtc(day, time, rules.timezone);
const context = (day = date) => ({ date: day, nowMs: at(addDays(day, 2), "12:00"), isHoliday: false, leaveType: null });
function plan(start = "09:00", end = "17:00", days: EmployeeShift["days"] = []): EmployeeShift {
  return { shift: { startTime: start, endTime: end, breakDurationMinutes: 0, allowedDelayMinutes: 15 } as EmployeeShift["shift"], days };
}
const dayRow = (dayOfWeek: number, isWorkDay: boolean, customStartTime: string | null = null, customEndTime: string | null = null) => ({ dayOfWeek, isWorkDay, customStartTime, customEndTime } as EmployeeShift["days"][number]);

describe("ربط الوردية بمحرك البصمة الذكية فقط", () => {
  it("يعتمد وقت الوردية ومهلة تأخيرها بدلاً من السماح العام", () => {
    const shift = shiftDefFor(plan(), date, { ...rules, graceMinutes: 60 });
    const result = computeDay(shift, [{ kind: "in", time: at(date, "09:20") }, { kind: "out", time: at(date, "17:00") }], rules, context());
    expect(result.scheduledStart).toBe(at(date, "09:00"));
    expect(result.scheduledEnd).toBe(at(date, "17:00"));
    expect(result.lateMinutes).toBe(5);
    expect(result.status).toBe("present");
  });
  it("يطبق الوقت المخصص ليوم معين دون تغيير بقية أيام الوردية", () => {
    const weekday = weekdayOf(date);
    const employeePlan = plan("09:00", "17:00", [dayRow(weekday, true, "10:00", "18:00")]);
    const result = computeDay(shiftDefFor(employeePlan, date, rules), [{ kind: "in", time: at(date, "10:00") }, { kind: "out", time: at(date, "18:00") }], rules, context());
    expect(result.scheduledStart).toBe(at(date, "10:00"));
    expect(result.scheduledEnd).toBe(at(date, "18:00"));
    expect(result.lateMinutes).toBe(0);
    expect(shiftDefFor(employeePlan, addDays(date, 1), rules)?.startTime).toBe("09:00");
  });
  it("يربط التطبيق الجماعي ووقت الجمعة الخاص دون اعتبار الجمعة عطلة أو احتساب التأخير من وقت بقية الأسبوع", () => {
    const friday = addDays(date, 1);
    const draft = applyWeekDays([], [0, 1, 2, 3, 4, 5], { mode: "custom", startTime: "09:00", endTime: "17:00" });
    const custom = patchShiftDay(draft, 5, { hasCustomTime: true, customStartTime: "14:00", customEndTime: "20:00" });
    const days = custom.map(d => dayRow(d.dayOfWeek, d.isWorkDay, d.customStartTime ?? null, d.customEndTime ?? null));
    const employeePlan = plan("09:00", "17:00", days);
    const result = computeDay(shiftDefFor(employeePlan, friday, rules), [{ kind: "in", time: at(friday, "14:20") }, { kind: "out", time: at(friday, "20:00") }], rules, context(friday));
    expect(result.scheduledStart).toBe(at(friday, "14:00"));
    expect(result.scheduledEnd).toBe(at(friday, "20:00"));
    expect(result.isWorkingDay).toBe(true);
    expect(result.lateMinutes).toBe(5);
    expect(shiftDefFor(employeePlan, date, rules)?.startTime).toBe("09:00");
  });
  it("لا يحسب يوم الراحة في الوردية غياباً ويقبل يوم العمل المحدد بدلاً من عطلة عامة أسبوعية", () => {
    const friday = addDays(date, 1);
    const employeePlan = plan("09:00", "17:00", [dayRow(weekdayOf(date), false), dayRow(weekdayOf(friday), true)]);
    const rest = computeDay(shiftDefFor(employeePlan, date, rules), [], rules, context());
    const work = computeDay(shiftDefFor(employeePlan, friday, rules), [], rules, context(friday));
    expect(rest.status).toBe("weekend");
    expect(rest.isWorkingDay).toBe(false);
    expect(work.status).toBe("absent");
    expect(work.isWorkingDay).toBe(true);
  });
  it("يربط خروج وردية ليلية في اليوم التالي بتاريخ الدخول نفسه", () => {
    const employeePlan = plan("22:00", "06:00");
    employeePlan.shift.breakDurationMinutes = 30;
    const shift = shiftDefFor(employeePlan, date, rules);
    const end = at(addDays(date, 1), "06:00");
    expect(workDateFor(end, shift, rules.timezone)).toBe(date);
    const result = computeDay(shift, [{ kind: "in", time: at(date, "22:00") }, { kind: "out", time: end }], rules, context());
    expect(result.status).toBe("present");
    expect(result.scheduledEnd).toBe(end);
    expect(result.scheduledMinutes).toBe(450);
    expect(result.workedMinutes).toBe(450);
    expect(result.lateMinutes).toBe(0);
  });
  it("إن لم توجد وردية لا يخترع المحرك غياباً أو وقت حضور", () => {
    const result = computeDay(shiftDefFor(null, date, rules), [], rules, context());
    expect(result.status).toBe("no_shift");
    expect(result.firstIn).toBeNull();
    expect(result.scheduledStart).toBeNull();
    expect(result.lateMinutes).toBe(0);
  });
});
