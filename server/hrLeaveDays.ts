/**
 * Leave length is a server fact, never a client claim. The policy is inclusive
 * calendar days (start and end date both count), which is what both HR screens
 * already show. Returns null for non-real dates or an end before the start.
 */
function parseUtcDay(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const check = new Date(time);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return time;
}

export function inclusiveLeaveDays(startDate: string, endDate: string): number | null {
  const start = parseUtcDay(startDate);
  const end = parseUtcDay(endDate);
  if (start === null || end === null || end < start) return null;
  return Math.round((end - start) / 86_400_000) + 1;
}

/** Two inclusive YYYY-MM-DD ranges overlap when each starts before the other ends. */
export function leaveRangesOverlap(a: { startDate: string; endDate: string }, b: { startDate: string; endDate: string }): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}
