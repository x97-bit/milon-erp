import { describe, expect, it } from "vitest";
import { applyWeekDays, getShiftDay, patchShiftDay, type ShiftDayDraft } from "../client/src/lib/attendance/shiftWeek";

const week = (): ShiftDayDraft[] => Array.from({ length: 7 }, (_, dayOfWeek) => ({
  dayOfWeek, isWorkDay: dayOfWeek !== 6, hasCustomTime: dayOfWeek === 5,
  ...(dayOfWeek === 5 ? { customStartTime: "14:00", customEndTime: "20:00", customOfficialHours: 6 } : {}),
}));

describe("local weekly schedule draft", () => {
  it("applies one timetable to selected weekdays without overwriting Friday or Saturday", () => {
    const before = week(); const friday = before[5];
    const next = applyWeekDays(before, [0, 1, 2, 3, 4], { mode: "custom", startTime: "09:00", endTime: "17:00" });
    expect(next.slice(0, 5).every(d => d.isWorkDay && d.hasCustomTime && d.customStartTime === "09:00")).toBe(true);
    expect(next[5]).toBe(friday); expect(next[6]).toBe(before[6]);
    expect(before[0].hasCustomTime).toBe(false);
  });
  it("edits Friday individually while preserving the other saved days", () => {
    const before = week();
    const next = patchShiftDay(before, 5, { customStartTime: "15:00", customEndTime: "21:00", hasCustomTime: true });
    expect(next[5].customStartTime).toBe("15:00"); expect(next[5].customOfficialHours).toBe(6);
    expect(next[0]).toBe(before[0]); expect(before[5].customStartTime).toBe("14:00");
  });
  it("rest applies only to chosen days and clears their old time overrides", () => {
    const before = week(); const next = applyWeekDays(before, [5, 6], { mode: "rest" });
    expect(next[5]).toMatchObject({ isWorkDay: false, hasCustomTime: false });
    expect(next[5].customStartTime).toBeUndefined(); expect(next[5].customOfficialHours).toBeUndefined();
    expect(next[4]).toBe(before[4]);
  });
  it("base timetable is an explicit reset of only the selected overrides", () => {
    const before = week(); const next = applyWeekDays(before, [5], { mode: "base" });
    expect(next[5]).toMatchObject({ isWorkDay: true, hasCustomTime: false });
    expect(next[5].customStartTime).toBeUndefined(); expect(next[0]).toBe(before[0]);
  });
  it("supports overnight hours and de-duplicates a group selection", () => {
    const next = applyWeekDays([], [5, 5], { mode: "custom", startTime: "22:00", endTime: "06:00" });
    expect(next).toHaveLength(1); expect(next[0]).toMatchObject({ dayOfWeek: 5, customStartTime: "22:00", customEndTime: "06:00" });
  });
  it.each([[], [-1], [7], [1.5]].map(selected => [selected]))("rejects empty or invalid selected days without modifying the original", selected => {
    const before = week(); expect(() => applyWeekDays(before, selected, { mode: "rest" })).toThrow();
    expect(before).toEqual(week());
  });
  it.each([["09:00", "09:00"], ["99:00", "17:00"], ["9:00", "17:00"], ["09:00", ""]])("validates the whole operation before touching a day", (startTime, endTime) => {
    const before = week(); expect(() => applyWeekDays(before, [0, 5], { mode: "custom", startTime, endTime })).toThrow();
    expect(before).toEqual(week());
  });
  it("does not insert missing legacy days merely by displaying them", () => {
    const before: ShiftDayDraft[] = [{ dayOfWeek: 5, isWorkDay: true, customOfficialHours: 6 }];
    expect(getShiftDay(before, 0)).toEqual({ dayOfWeek: 0, isWorkDay: false, hasCustomTime: false });
    expect(before).toHaveLength(1);
  });
});
