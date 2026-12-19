// Ported unchanged from Dawam (x97-bit/dawam@082ab22 server/engine.test.ts, engine sections only;
// payroll tests are not ported because Milon keeps its own payroll). Only import paths changed.
import { describe, expect, it } from "vitest";
import { computeDay, workDateFor, type DayResult, type DayRules } from "@shared/attendance/engine/day";
import { evaluateFence, haversineM, isImpossibleTravel } from "@shared/attendance/engine/geo";
import { addDays, daysInMonth, localParts, zonedToUtc } from "@shared/attendance/engine/time";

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
const dayShift = { startTime: "08:00", endTime: "16:00", breakMinutes: 0 };
const at = (date: string, hhmm: string) => zonedToUtc(date, hhmm, TZ);
const ctx = (date: string, extra: Partial<{ isHoliday: boolean; leaveType: string | null; nowMs: number }> = {}) => ({
  date,
  nowMs: at(addDays(date, 2), "12:00"),
  isHoliday: false,
  leaveType: null,
  ...extra,
});

describe("time helpers", () => {
  it("converts local wall clock to UTC and back", () => {
    const ms = at("2026-10-07", "08:00");
    expect(new Date(ms).toISOString()).toBe("2026-10-07T05:00:00.000Z");
    const p = localParts(ms, TZ);
    expect(p.date).toBe("2026-10-07");
    expect(p.minutesOfDay).toBe(8 * 60);
  });
  it("lists days of month", () => {
    expect(daysInMonth("2026-02")).toHaveLength(28);
    expect(daysInMonth("2028-02")).toHaveLength(29);
  });
});

describe("geo", () => {
  it("computes haversine distance", () => {
    const d = haversineM({ lat: 33.3152, lng: 44.3661 }, { lat: 33.3162, lng: 44.3661 });
    expect(Math.round(d)).toBe(111);
  });
  it("evaluates fence against nearest branch", () => {
    const branches = [
      { id: 1, name: "A", lat: 33.3152, lng: 44.3661, radiusM: 100 },
      { id: 2, name: "B", lat: 33.4, lng: 44.4, radiusM: 100 },
    ];
    const inside = evaluateFence({ lat: 33.3155, lng: 44.3662 }, branches);
    expect(inside.within).toBe(true);
    expect(inside.branch?.id).toBe(1);
    const outside = evaluateFence({ lat: 33.3175, lng: 44.3661 }, branches);
    expect(outside.within).toBe(false);
    expect(Math.round(outside.outsideByM!)).toBe(156);
  });
  it("flags impossible travel", () => {
    const t = Date.now();
    expect(isImpossibleTravel({ lat: 33.3, lng: 44.36, time: t }, { lat: 30.5, lng: 47.8, time: t + 10 * 60_000 })).toBe(true);
    expect(isImpossibleTravel({ lat: 33.3, lng: 44.36, time: t }, { lat: 33.301, lng: 44.36, time: t + 60_000 })).toBe(false);
  });
});

describe("computeDay", () => {
  const D = "2026-10-07"; // Wednesday
  it("on time, no deductions", () => {
    const r = computeDay(dayShift, [{ kind: "in", time: at(D, "07:58") }, { kind: "out", time: at(D, "16:02") }], rules, ctx(D));
    expect(r.status).toBe("present");
    expect(r.lateMinutes).toBe(0);
    expect(r.earlyLeaveMinutes).toBe(0);
    expect(r.overtimeMinutes).toBe(0);
    expect(r.workedMinutes).toBe(484);
  });
  it("late within grace is ignored, beyond grace counts after grace", () => {
    const inGrace = computeDay(dayShift, [{ kind: "in", time: at(D, "08:09") }, { kind: "out", time: at(D, "16:00") }], rules, ctx(D));
    expect(inGrace.lateMinutes).toBe(0);
    const late = computeDay(dayShift, [{ kind: "in", time: at(D, "08:25") }, { kind: "out", time: at(D, "16:00") }], rules, ctx(D));
    expect(late.lateMinutes).toBe(15);
    const fromStart = computeDay(
      dayShift,
      [{ kind: "in", time: at(D, "08:25") }, { kind: "out", time: at(D, "16:00") }],
      { ...rules, lateCountMode: "from_start" },
      ctx(D)
    );
    expect(fromStart.lateMinutes).toBe(25);
  });
  it("very late becomes half day", () => {
    const r = computeDay(dayShift, [{ kind: "in", time: at(D, "12:30") }, { kind: "out", time: at(D, "16:00") }], rules, ctx(D));
    expect(r.halfDayAbsence).toBe(true);
    expect(r.lateMinutes).toBe(0);
  });
  it("early leave and overtime", () => {
    const early = computeDay(dayShift, [{ kind: "in", time: at(D, "08:00") }, { kind: "out", time: at(D, "15:30") }], rules, ctx(D));
    expect(early.earlyLeaveMinutes).toBe(30);
    const ot = computeDay(dayShift, [{ kind: "in", time: at(D, "08:00") }, { kind: "out", time: at(D, "17:15") }], rules, ctx(D));
    expect(ot.overtimeMinutes).toBe(75);
    const smallOt = computeDay(dayShift, [{ kind: "in", time: at(D, "08:00") }, { kind: "out", time: at(D, "16:20") }], rules, ctx(D));
    expect(smallOt.overtimeMinutes).toBe(0);
  });
  it("absent, upcoming, in progress, missing out", () => {
    expect(computeDay(dayShift, [], rules, ctx(D)).status).toBe("absent");
    expect(computeDay(dayShift, [], rules, ctx(D, { nowMs: at(D, "06:00") })).status).toBe("upcoming");
    expect(computeDay(dayShift, [], rules, ctx(D, { nowMs: at(D, "10:00") })).status).toBe("in_progress");
    expect(computeDay(dayShift, [{ kind: "in", time: at(D, "08:00") }], rules, ctx(D)).status).toBe("missing_out");
    expect(computeDay(dayShift, [{ kind: "in", time: at(D, "08:00") }], rules, ctx(D, { nowMs: at(D, "18:00") })).status).toBe("in_progress");
  });
  it("weekend, holiday and leave", () => {
    expect(computeDay(dayShift, [], rules, ctx("2026-10-09")).status).toBe("weekend"); // Friday
    expect(computeDay(dayShift, [], rules, ctx(D, { isHoliday: true })).status).toBe("holiday");
    const leave = computeDay(dayShift, [], rules, ctx(D, { leaveType: "sick" }));
    expect(leave.status).toBe("leave");
    expect(leave.leaveType).toBe("sick");
    const weekendWork = computeDay(dayShift, [{ kind: "in", time: at("2026-10-09", "09:00") }, { kind: "out", time: at("2026-10-09", "13:00") }], rules, ctx("2026-10-09"));
    expect(weekendWork.overtimeMinutes).toBe(240);
  });
  it("night shift crossing midnight", () => {
    const night = { startTime: "22:00", endTime: "06:00", breakMinutes: 0 };
    const outMs = at("2026-10-08", "06:10");
    expect(workDateFor(outMs, night, TZ)).toBe("2026-10-07");
    expect(workDateFor(at(D, "21:55"), night, TZ)).toBe(D);
    const r = computeDay(night, [{ kind: "in", time: at(D, "22:20") }, { kind: "out", time: outMs }], rules, ctx(D));
    expect(r.status).toBe("present");
    expect(r.lateMinutes).toBe(10);
    expect(r.workedMinutes).toBe(470);
  });
});
