import { describe, expect, it } from "vitest";
import { calculateElapsedMinutes, calculateTrackedLaborMinutes, MAINTENANCE_PRIORITY_RANK } from "./maintenanceAssignment";

describe("maintenance assignment and tracked labor", () => {
  it("ranks urgent work before normal and low work", () => {
    expect(MAINTENANCE_PRIORITY_RANK.urgent).toBeGreaterThan(MAINTENANCE_PRIORITY_RANK.high);
    expect(MAINTENANCE_PRIORITY_RANK.high).toBeGreaterThan(MAINTENANCE_PRIORITY_RANK.normal);
    expect(MAINTENANCE_PRIORITY_RANK.normal).toBeGreaterThan(MAINTENANCE_PRIORITY_RANK.low);
  });

  it("calculates elapsed and net labor minutes without counting pauses", () => {
    const startedAt = new Date("2026-09-07T08:00:00Z");
    const completedAt = new Date("2026-09-07T10:00:00Z");
    expect(calculateElapsedMinutes(startedAt, completedAt)).toBe(120);
    expect(calculateTrackedLaborMinutes({ startedAt, completedAt, totalPausedMinutes: 35 })).toBe(85);
  });

  it("includes a currently open pause and never returns negative labor", () => {
    const startedAt = new Date("2026-09-07T08:00:00Z");
    const pausedAt = new Date("2026-09-07T08:20:00Z");
    const completedAt = new Date("2026-09-07T09:00:00Z");
    expect(calculateTrackedLaborMinutes({ startedAt, pausedAt, completedAt, totalPausedMinutes: 30 })).toBe(0);
  });
});
