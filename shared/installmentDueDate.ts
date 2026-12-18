/** Add calendar months from the original start date, clamping only the target day. */
export function installmentDueDate(startISO: string, months: number): string {
  const start = new Date(`${startISO}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(startISO) ||
    !Number.isFinite(start.getTime()) ||
    start.toISOString().slice(0, 10) !== startISO ||
    !Number.isSafeInteger(months)
  ) {
    throw new RangeError("Invalid installment date or month offset");
  }

  // Move from day 1 so January 31 never overflows February into March.
  const target = new Date(start);
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  const lastDay = new Date(target);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1);
  lastDay.setUTCDate(0);
  target.setUTCDate(Math.min(start.getUTCDate(), lastDay.getUTCDate()));
  if (!Number.isFinite(target.getTime()) || target.getUTCFullYear() < 0 || target.getUTCFullYear() > 9999) {
    throw new RangeError("Installment date is outside the supported calendar");
  }
  return target.toISOString().slice(0, 10);
}
