import { describe, expect, it, vi } from "vitest";

// Never construct a database client: these tests exercise the real pure resolver,
// service shift helpers, unchanged engine and correction integrity checks only.
vi.mock("../db", () => ({ db: {}, schema: {} }));

import { punchContextForTerminal, OPEN_PUNCH_MAX_MS } from "./punchContext";
import { defaultAttendanceSettings, type EmployeeShift } from "./service";
import { zonedToUtc } from "../../shared/attendance/engine/time";

const at = (date: string, time: string) => zonedToUtc(date, time, "Asia/Baghdad");
const settings = defaultAttendanceSettings("store-a");
const shift = (startTime = "15:00", endTime = "23:59", days: unknown[] = []): EmployeeShift => ({
  shift: { id: "shift-a", storeId: "store-a", startTime, endTime, breakDurationMinutes: 0, allowedDelayMinutes: 10 } as EmployeeShift["shift"],
  days: days as EmployeeShift["days"],
});
const terminal = (overrides: Record<string, unknown> = {}) => ({
  id: "in-a", storeId: "store-a", employeeId: "emp-a", status: "accepted", kind: "in",
  workDate: "2026-11-05", serverTime: at("2026-11-05", "15:00"), ...overrides,
} as Parameters<typeof punchContextForTerminal>[0]["latestAccepted"]);
function resolve(date: string, time: string, overrides: Partial<Parameters<typeof punchContextForTerminal>[0]> = {}) {
  return punchContextForTerminal({ storeId: "store-a", employeeId: "emp-a", employeeShift: shift(), settings,
    nowMs: at(date, time), latestAccepted: terminal(), ...overrides });
}
const correction = (overrides: Record<string, unknown> = {}) => ({
  id: "correction-a", storeId: "store-a", employeeId: "emp-a", workDate: "2026-11-05",
  acceptedLastInPunchId: "in-a", approvedCheckoutAt: at("2026-11-05", "23:59"),
  reason: "تصحيح معتمد", approvedByUserId: "manager-a", approvedAt: at("2026-11-06", "04:05"), ...overrides,
} as NonNullable<Parameters<typeof punchContextForTerminal>[0]["correction"]>);

describe("bounded raw-terminal punch context", () => {
  it.each(["00:00", "00:01", "01:30", "05:59"])("retains a real day-shift OUT at next day %s", time => {
    expect(resolve("2026-11-06", time)).toEqual({ workDate: "2026-11-05", nextKind: "out" });
  });
  it("same calendar date remains OUT for a recent open terminal IN", () => {
    expect(resolve("2026-11-05", "18:00")).toEqual({ workDate: "2026-11-05", nextKind: "out" });
  });
  it.each(["06:00", "14:59", "15:00", "16:00"])("expired old IN never steals next shift at %s", time => {
    expect(resolve("2026-11-06", time)).toEqual({ workDate: "2026-11-06", nextKind: "in" });
  });
  it("uses the original weekday end, not today's Friday override", () => {
    const plan = shift("15:00", "23:59", [
      { dayOfWeek: 4, isWorkDay: true, customStartTime: "15:00", customEndTime: "20:00" },
      { dayOfWeek: 5, isWorkDay: true, customStartTime: "16:00", customEndTime: "23:59" },
    ]);
    expect(resolve("2026-11-06", "02:00", { employeeShift: plan }).nextKind).toBe("out");
    expect(resolve("2026-11-06", "02:01", { employeeShift: plan })).toEqual({ workDate: "2026-11-06", nextKind: "in" });
  });
  it("keeps Friday 16:00 to 23:59 IN open at Saturday midnight without changing hours", () => {
    const plan = shift("15:00", "23:59", [{ dayOfWeek: 5, isWorkDay: true, customStartTime: "16:00", customEndTime: "23:59" }]);
    expect(resolve("2026-11-07", "00:01", { employeeShift: plan, latestAccepted: terminal({ workDate: "2026-11-06", serverTime: at("2026-11-06", "16:00") }) }))
      .toEqual({ workDate: "2026-11-06", nextKind: "out" });
    expect(plan.days[0].customStartTime).toBe("16:00");
    expect(plan.shift.endTime).toBe("23:59");
  });
  it("cutoff is strictly before the next scheduled start minus four hours", () => {
    const plan = shift("22:00", "06:00", [{ dayOfWeek: 5, isWorkDay: true, customStartTime: "15:00", customEndTime: "23:59" }]);
    const last = terminal({ serverTime: at("2026-11-05", "22:00") });
    expect(resolve("2026-11-06", "10:59", { employeeShift: plan, latestAccepted: last }).nextKind).toBe("out");
    expect(resolve("2026-11-06", "11:00", { employeeShift: plan, latestAccepted: last }).nextKind).toBe("in");
  });
  it("no-shift behavior explicitly uses the 24h cap, then expires without fabricating OUT", () => {
    expect(OPEN_PUNCH_MAX_MS).toBe(86_400_000);
    expect(resolve("2026-11-06", "15:00", { employeeShift: null })).toEqual({ workDate: "2026-11-05", nextKind: "out" });
    expect(resolve("2026-11-06", "15:01", { employeeShift: null })).toEqual({ workDate: "2026-11-06", nextKind: "in" });
  });
  it("elapsed 24h caps a session even before the original shift end plus six hours", () => {
    expect(resolve("2026-11-06", "08:01", { employeeShift: shift("22:00", "06:00"), latestAccepted: terminal({ serverTime: at("2026-11-05", "08:00") }) }).nextKind).toBe("in");
  });
  it("preserves the engine's night 22:00 to 06:00 fallback with no terminal IN", () => {
    expect(resolve("2026-11-06", "00:01", { employeeShift: shift("22:00", "06:00"), latestAccepted: null }))
      .toEqual({ workDate: "2026-11-05", nextKind: "in" });
    expect(resolve("2026-11-06", "18:00", { employeeShift: shift("22:00", "06:00"), latestAccepted: null }))
      .toEqual({ workDate: "2026-11-06", nextKind: "in" });
  });
  it("night IN stays OUT after midnight and scheduled 06:00 through 12:00", () => {
    for (const time of ["00:01", "06:01", "12:00"]) expect(resolve("2026-11-06", time, {
      employeeShift: shift("22:00", "06:00"), latestAccepted: terminal({ serverTime: at("2026-11-05", "22:00") }),
    })).toEqual({ workDate: "2026-11-05", nextKind: "out" });
    expect(resolve("2026-11-06", "12:01", { employeeShift: shift("22:00", "06:00"), latestAccepted: terminal({ serverTime: at("2026-11-05", "22:00") }) }))
      .toEqual({ workDate: "2026-11-06", nextKind: "in" });
  });
  it.each([
    { kind: "out" }, // Includes OUT-only imports and final OUT after a normal IN.
    { status: "rejected" },
    { storeId: "store-b" },
    { employeeId: "emp-b" },
    { workDate: "2026-11-01", serverTime: at("2026-11-05", "23:00") },
    { serverTime: at("2026-11-06", "01:00") },
    { serverTime: Number.NaN },
  ])("does not capture an arbitrary/foreign/rejected/closed terminal %o", overrides => {
    expect(resolve("2026-11-06", "00:01", { latestAccepted: terminal(overrides) })).toEqual({ workDate: "2026-11-06", nextKind: "in" });
  });
  it("approved checkout closes exact old IN; only returns a new IN and leaves raw source untouched", () => {
    const last = terminal();
    const before = JSON.stringify(last);
    expect(resolve("2026-11-06", "05:00", { latestAccepted: last, correction: correction() })).toEqual({ workDate: "2026-11-06", nextKind: "in" });
    expect(JSON.stringify(last)).toBe(before);
  });
  it.each([
    { storeId: "store-b" }, { employeeId: "emp-b" }, { workDate: "2026-11-04" },
    { acceptedLastInPunchId: "older-break-in" }, { approvedCheckoutAt: at("2026-11-05", "14:00") }, { approvedCheckoutAt: Number.NaN },
  ])("suppresses stale/foreign/corrupt correction %o", overrides => {
    expect(resolve("2026-11-06", "05:00", { correction: correction(overrides) }).nextKind).toBe("out");
  });
  it("full-day administrative approval is not a checkout and cannot close the final IN", () => {
    const input = { storeId: "store-a", employeeId: "emp-a", employeeShift: shift(), settings,
      nowMs: at("2026-11-06", "00:01"), latestAccepted: terminal(),
      fullDayApproval: { id: "waiver", workDate: "2026-11-05", approvedAt: at("2026-11-06", "00:00") } };
    expect(punchContextForTerminal(input)).toEqual({ workDate: "2026-11-05", nextKind: "out" });
  });
});
