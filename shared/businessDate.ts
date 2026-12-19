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

/** Real Gregorian dates supported by financial storage (years 1000–9999). */
export function isCanonicalBusinessDate(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1000 || month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}

/** Missing endpoints are open bounds; equal endpoints describe one day. */
export function isBusinessDateRangeOrdered(start?: string, end?: string): boolean {
  return start === undefined || end === undefined || start <= end;
}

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
  if (!isCanonicalBusinessDate(date)) throw new RangeError(`Invalid business date: ${date}`);
  const [year, month, day] = date.split("-").map(Number);
  const utcMidnight = Date.UTC(year, month - 1, day);
  return new Date(utcMidnight - OFFSET_MS);
}

/** Exclusive UTC end of the business day (00:00 Baghdad on the next day). */
export function businessDayEndUtcExclusive(date: string): Date {
  return new Date(businessDayStartUtc(date).getTime() + DAY_MS);
}

/** First day of the business month containing `date`. */
export function businessMonthStart(date: string = businessDate()): string {
  if (!isCanonicalBusinessDate(date)) throw new RangeError(`Invalid business date: ${date}`);
  return `${date.slice(0, 8)}01`;
}
