/**
 * Pure helpers for employee-advance repayment plans. Amounts are whole units of
 * the advance currency (the columns are signed INT); no floating point is used.
 */

/**
 * Split `amount` into `count` whole installments that sum exactly to `amount`.
 * The remainder is spread one unit at a time over the first installments, so no
 * installment is negative and the largest is ceil(amount / count).
 * Returns null when the plan cannot exist (non-integer input, count < 1, or
 * fewer units than installments, which would create zero-amount installments).
 */
export function splitAdvanceInstallments(amount: number, count: number): number[] | null {
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(count)) return null;
  if (amount < 1 || count < 1 || amount < count) return null;
  const base = Math.floor(amount / count);
  const remainder = amount - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

/**
 * Calendar-month addition on a YYYY-MM-DD string with no time zone or host
 * dependence. The day is clamped to the last day of the target month, so
 * 2026-01-31 + 1 month is 2026-02-28 (never 2026-03-03). Always measure from
 * the original request date, never from a previously clamped due date.
 */
export function addCalendarMonthsClamped(date: string, months: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match || !Number.isSafeInteger(months)) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  const pad = (value: number, width: number) => String(value).padStart(width, "0");
  return `${pad(targetYear, 4)}-${pad(targetMonth, 2)}-${pad(Math.min(day, lastDay), 2)}`;
}
