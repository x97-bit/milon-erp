import { describe, expect, it } from "vitest";
import {
  arabicDayUnit,
  arabicHourUnit,
  computeTrialStatus,
  formatTrialDate,
  formatArabicDays,
  formatArabicHours,
  resolveStoreTrialStatus,
  type SubscriptionRowForTrial,
} from "../shared/trial";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const start = new Date("2026-10-01T09:00:00.000Z");
const end = new Date(start.getTime() + 7 * DAY);
const at = (ms: number) => new Date(start.getTime() + ms);

describe("computeTrialStatus", () => {
  it("shows the full 7 days immediately after sign-up", () => {
    const status = computeTrialStatus(start, end, at(1000));
    expect(status).toMatchObject({ totalDays: 7, daysRemaining: 7, dayNumber: 1, urgency: "calm" });
  });

  it("counts down by whole days, rounding the remainder up", () => {
    expect(computeTrialStatus(start, end, at(1 * DAY + HOUR))?.daysRemaining).toBe(6);
    expect(computeTrialStatus(start, end, at(4 * DAY))?.daysRemaining).toBe(3);
    expect(computeTrialStatus(start, end, at(4 * DAY))?.dayNumber).toBe(5);
    expect(computeTrialStatus(start, end, at(4 * DAY))?.urgency).toBe("calm");
  });

  it("warns with 2 days left and switches to hours in the final 24 hours", () => {
    expect(computeTrialStatus(start, end, at(5 * DAY))?.urgency).toBe("soon");
    const lastDay = computeTrialStatus(start, end, at(6 * DAY + 3 * HOUR));
    expect(lastDay).toMatchObject({ daysRemaining: 1, dayNumber: 7, hoursRemaining: 21, urgency: "final" });
    expect(computeTrialStatus(start, end, at(7 * DAY - 60_000))?.hoursRemaining).toBe(1);
  });

  it("returns null once the trial has ended or the dates are invalid", () => {
    expect(computeTrialStatus(start, end, end)).toBeNull();
    expect(computeTrialStatus(start, end, at(8 * DAY))).toBeNull();
    expect(computeTrialStatus("not-a-date", end, at(DAY))).toBeNull();
  });

  it("uses the stored length when an administrator extends a trial", () => {
    const extended = new Date(start.getTime() + 10 * DAY);
    expect(computeTrialStatus(start, extended, at(DAY / 2))).toMatchObject({ totalDays: 10, daysRemaining: 10 });
  });

  it("accepts ISO strings as stored by the API", () => {
    expect(computeTrialStatus(start.toISOString(), end.toISOString(), at(2 * DAY))?.daysRemaining).toBe(5);
  });

  it("counts down a stored 72-hour signup without changing its dates", () => {
    const newEnd = at(72 * HOUR);
    expect(computeTrialStatus(start, newEnd, start)).toMatchObject({ totalDays: 3, daysRemaining: 3, hoursRemaining: 72, dayNumber: 1, urgency: "calm" });
    expect(computeTrialStatus(start, newEnd, at(DAY))).toMatchObject({ daysRemaining: 2, dayNumber: 2, urgency: "soon" });
    expect(computeTrialStatus(start, newEnd, at(2 * DAY))).toMatchObject({ daysRemaining: 1, hoursRemaining: 24, dayNumber: 3, urgency: "final" });
    expect(computeTrialStatus(start, newEnd, new Date(newEnd.getTime() - 1))).toMatchObject({ hoursRemaining: 1, dayNumber: 3 });
    expect(computeTrialStatus(start, newEnd, newEnd)).toBeNull();
    expect(computeTrialStatus(start, newEnd, new Date(newEnd.getTime() + 1))).toBeNull();
    expect(newEnd.getTime()).toBe(start.getTime() + 72 * HOUR);
  });
});

describe("resolveStoreTrialStatus", () => {
  const trialRow: SubscriptionRowForTrial = { plan: "trial", status: "active", startDate: start, endDate: end };

  it("reports a running trial", () => {
    expect(resolveStoreTrialStatus([trialRow], at(2 * DAY))?.daysRemaining).toBe(5);
  });

  it("preserves the persisted 7-day trial when the new 72-hour trial expires at the same clock time", () => {
    const newTrial: SubscriptionRowForTrial = { ...trialRow, endDate: at(72 * HOUR) };
    const sameTimestamp = at(72 * HOUR);
    expect(resolveStoreTrialStatus([newTrial], new Date(sameTimestamp.getTime() - 1))).toMatchObject({ totalDays: 3, hoursRemaining: 1 });
    expect(resolveStoreTrialStatus([newTrial], sameTimestamp)).toBeNull();
    expect(resolveStoreTrialStatus([trialRow], sameTimestamp)).toMatchObject({ totalDays: 7, daysRemaining: 4, hoursRemaining: 96, dayNumber: 4, endDate: end });
    expect(trialRow.startDate).toBe(start);
    expect(trialRow.endDate).toBe(end);
    expect(end.getTime() - start.getTime()).toBe(7 * DAY);
  });

  it("hides the banner once the store runs a paid plan, even if an old trial row remains", () => {
    const paid: SubscriptionRowForTrial = { plan: "basic", status: "active", startDate: at(DAY), endDate: at(40 * DAY) };
    expect(resolveStoreTrialStatus([trialRow, paid], at(2 * DAY))).toBeNull();
  });

  it("hides a new 72-hour trial once a paid plan is running", () => {
    const newTrial: SubscriptionRowForTrial = { ...trialRow, endDate: at(72 * HOUR) };
    const paid: SubscriptionRowForTrial = { plan: "pro", status: "active", startDate: at(DAY), endDate: at(40 * DAY) };
    expect(resolveStoreTrialStatus([newTrial], at(2 * DAY))).toMatchObject({ totalDays: 3, daysRemaining: 1 });
    expect(resolveStoreTrialStatus([newTrial, paid], at(2 * DAY))).toBeNull();
    expect(resolveStoreTrialStatus([trialRow, newTrial, paid], at(2 * DAY))).toBeNull();
  });

  it("ignores suspended, cancelled, expired or missing trials", () => {
    expect(resolveStoreTrialStatus([{ ...trialRow, status: "suspended" }], at(DAY))).toBeNull();
    expect(resolveStoreTrialStatus([{ ...trialRow, status: "cancelled" }], at(DAY))).toBeNull();
    expect(resolveStoreTrialStatus([trialRow], at(9 * DAY))).toBeNull();
    expect(resolveStoreTrialStatus([], at(DAY))).toBeNull();
  });

  it("does not let an expired paid plan hide a later running trial", () => {
    const expiredPaid: SubscriptionRowForTrial = { plan: "basic", status: "active", startDate: at(-40 * DAY), endDate: at(-DAY) };
    expect(resolveStoreTrialStatus([expiredPaid, trialRow], at(DAY))?.daysRemaining).toBe(6);
  });
});

describe("Arabic count wording", () => {
  it("agrees in number with days and hours", () => {
    expect([1, 2, 3, 7, 10, 11].map(formatArabicDays)).toEqual(["يوم واحد", "يومان", "3 أيام", "7 أيام", "10 أيام", "11 يوماً"]);
    expect([1, 2, 5, 21].map(formatArabicHours)).toEqual(["ساعة واحدة", "ساعتان", "5 ساعات", "21 ساعة"]);
  });
});

describe("banner number units and date", () => {
  it("uses the right unit under a bare numeral", () => {
    expect([1, 2, 3, 7, 10, 11, 14].map(arabicDayUnit)).toEqual(["يوم", "يوم", "أيام", "أيام", "أيام", "يوماً", "يوماً"]);
    expect([1, 2, 9, 21].map(arabicHourUnit)).toEqual(["ساعة", "ساعة", "ساعات", "ساعة"]);
  });

  it("formats the end date as DD/MM/YYYY with Latin digits and no bidi control marks", () => {
    const text = formatTrialDate(new Date(2026, 9, 9, 12));
    expect(text).toBe("09/10/2026");
    expect(text).not.toMatch(/[\u200e\u200f\u061c]/);
  });
});
