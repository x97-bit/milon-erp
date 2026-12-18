/**
 * Milon business calendar.
 *
 * Every store is in Iraq (Asia/Baghdad, UTC+03:00, no daylight saving since
 * 2008). Business dates ("which day did this happen on?") must follow that
 * calendar, not the server clock: between 00:00 and 03:00 Baghdad time the
 * UTC calendar is still on the previous day, so `new Date().toISOString()`
 * dated an expense, a payroll payment or a journal line one day early.
 *
 * Dates are canonical `YYYY-MM-DD` strings. Day bounds convert a business day
 * into the UTC instants used by `timestamp` columns (createdAt etc.).
 */
export const BUSINESS_TIME_ZONE = "Asia/Baghdad";
export const BUSINESS_UTC_OFFSET_MINUTES = 180;
const OFFSET_MS = BUSINESS_UTC_OFFSET_MINUTES * 60_000;
const DAY_MS = 86_400_000;

/** Business calendar date (YYYY-MM-DD) for an instant; defaults to now. */
export function businessDate(at: Date | number = Date.now()): string {
  const ms = typeof at === "number" ? at : at.getTime();
  if (!Number.isFinite(ms)) throw new RangeError("Invalid date");
  return new Date(ms + OFFSET_MS).toISOString().slice(0, 10);
}

/** Business date shifted by whole days (negative for the past). */
export function addBusinessDays(date: string, days: number): string {
  const start = businessDayStartUtc(date).getTime();
  return businessDate(start + days * DAY_MS);
}

/** UTC instant at which the business day starts (00:00 Baghdad). */
export function businessDayStartUtc(date: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new RangeError(`Invalid business date: ${date}`);
  const utcMidnight = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(utcMidnight - OFFSET_MS);
}

/** Exclusive UTC end of the business day (00:00 Baghdad on the next day). */
export function businessDayEndUtcExclusive(date: string): Date {
  return new Date(businessDayStartUtc(date).getTime() + DAY_MS);
}

/** First day of the business month containing `date`. */
export function businessMonthStart(date: string = businessDate()): string {
  return `${date.slice(0, 8)}01`;
}
