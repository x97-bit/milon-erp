/**
 * Free-trial countdown shared by the server (authoritative clock) and the dashboard banner.
 * The trial length is read from the stored subscription dates so that a trial extended
 * by the platform administrator or an existing legacy trial keeps its real length.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type TrialUrgency = "calm" | "soon" | "final";

export interface TrialStatus {
  startDate: Date;
  endDate: Date;
  /** Whole days in the stored trial period. */
  totalDays: number;
  /** Days left, rounded up: the full stored period at sign-up, 1 during the final 24 hours. */
  daysRemaining: number;
  /** Hours left, rounded up; used for the final day. */
  hoursRemaining: number;
  /** Current trial day, 1-based: "day 3 of 7". Always totalDays - daysRemaining + 1. */
  dayNumber: number;
  /** calm: 3+ days left, soon: 2 days or less, final: 24 hours or less. */
  urgency: TrialUrgency;
}

export interface SubscriptionRowForTrial {
  plan: string | null;
  status: string | null;
  startDate: Date | string | null;
  endDate: Date | string | null;
}

function toTime(value: Date | string | null | undefined): number {
  if (value == null) return Number.NaN;
  return (value instanceof Date ? value : new Date(value)).getTime();
}

/** Countdown for one trial period, or null when it has already ended or the dates are unusable. */
export function computeTrialStatus(
  start: Date | string,
  end: Date | string,
  now: Date = new Date(),
): TrialStatus | null {
  const startMs = toTime(start);
  const endMs = toTime(end);
  const nowMs = now.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !Number.isFinite(nowMs)) return null;

  const remainingMs = endMs - nowMs;
  if (remainingMs <= 0) return null; // expired: the subscription gate blocks access instead

  const totalDays = Math.max(1, Math.round(Math.max(endMs - startMs, 0) / DAY_MS));
  const daysRemaining = Math.min(totalDays, Math.max(1, Math.ceil(remainingMs / DAY_MS)));
  const hoursRemaining = Math.max(1, Math.ceil(remainingMs / HOUR_MS));
  const urgency: TrialUrgency = remainingMs <= DAY_MS ? "final" : daysRemaining <= 2 ? "soon" : "calm";

  return {
    startDate: new Date(startMs),
    endDate: new Date(endMs),
    totalDays,
    daysRemaining,
    hoursRemaining,
    dayNumber: totalDays - daysRemaining + 1,
    urgency,
  };
}

/**
 * Picks the trial that currently applies to a store from all of its subscription rows.
 * A store that already has a running paid plan is not on trial, even if an old trial row remains.
 */
export function resolveStoreTrialStatus(
  rows: readonly SubscriptionRowForTrial[],
  now: Date = new Date(),
): TrialStatus | null {
  const nowMs = now.getTime();
  const isRunning = (row: SubscriptionRowForTrial) => {
    if (row.status !== "active") return false;
    const endMs = toTime(row.endDate);
    return row.endDate == null || (Number.isFinite(endMs) && endMs > nowMs);
  };

  if (rows.some(row => row.plan !== "trial" && isRunning(row))) return null;

  const trial = rows
    .filter(row => row.plan === "trial" && row.endDate != null && row.startDate != null && isRunning(row))
    .sort((a, b) => toTime(b.endDate) - toTime(a.endDate))[0];

  return trial ? computeTrialStatus(trial.startDate as Date | string, trial.endDate as Date | string, now) : null;
}

/** Arabic count of days with correct number agreement, using Latin digits like the rest of Milon. */
export function formatArabicDays(count: number): string {
  if (count === 1) return "يوم واحد";
  if (count === 2) return "يومان";
  if (count >= 3 && count <= 10) return `${count} أيام`;
  return `${count} يوماً`;
}

/** Arabic count of hours with correct number agreement. */
export function formatArabicHours(count: number): string {
  if (count === 1) return "ساعة واحدة";
  if (count === 2) return "ساعتان";
  if (count >= 3 && count <= 10) return `${count} ساعات`;
  return `${count} ساعة`;
}

/** Unit word shown under a bare numeral: "1 يوم", "2 يوم", "5 أيام", "14 يوماً". */
export function arabicDayUnit(count: number): string {
  if (count >= 3 && count <= 10) return "أيام";
  return count >= 11 ? "يوماً" : "يوم";
}

/** Unit word shown under a bare numeral of hours: "1 ساعة", "5 ساعات", "21 ساعة". */
export function arabicHourUnit(count: number): string {
  return count >= 3 && count <= 10 ? "ساعات" : "ساعة";
}

/** Day/month/year with Latin digits and no bidi control marks, safe inside an LTR <bdi>. */
export function formatTrialDate(value: Date): string {
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" }).format(value);
}
