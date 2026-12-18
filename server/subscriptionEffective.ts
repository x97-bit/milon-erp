// TEN-12: a store can hold several subscription rows (sign-up trial, then agent or admin renewals).
// Every access check used to read ONE arbitrary row (`limit(1)` with no ordering), so after a renewal
// the check could land on the old expired row and lock a paying store out (or, the other way round,
// keep reading a stale row). This module is the single rule for "which row decides access".
//
// Rule: a row is LIVE when it is `active` and its end date is empty or not yet reached. When live rows
// exist, the one that ends last wins. Otherwise the row that ended last (open-ended rows first, then the
// newest) is returned so callers can still report why access is closed (expired / suspended / cancelled).
export type SubscriptionLike = {
  id?: string;
  status?: string | null;
  startDate?: Date | string | null;
  endDate?: Date | string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
};

function ms(value: Date | string | null | undefined): number | null {
  if (value == null) return null;
  const t = (value instanceof Date ? value : new Date(value)).getTime();
  return Number.isFinite(t) ? t : null;
}

/** end time used for ordering: no end date = open-ended = latest possible. */
function endRank(row: SubscriptionLike): number {
  return row.endDate == null ? Number.POSITIVE_INFINITY : ms(row.endDate) ?? Number.NEGATIVE_INFINITY;
}

function compareNewestFirst(a: SubscriptionLike, b: SubscriptionLike): number {
  const byEnd = endRank(b) === endRank(a) ? 0 : endRank(b) > endRank(a) ? 1 : -1;
  if (byEnd !== 0) return byEnd;
  return (ms(b.createdAt) ?? 0) - (ms(a.createdAt) ?? 0);
}

export function isLiveSubscription(row: SubscriptionLike, now: Date = new Date()): boolean {
  if (row.status !== "active") return false;
  const end = ms(row.endDate);
  return row.endDate == null || (end !== null && end >= now.getTime());
}

export function pickEffectiveSubscription<T extends SubscriptionLike>(rows: readonly T[] | null | undefined, now: Date = new Date()): T | undefined {
  if (!rows || rows.length === 0) return undefined;
  const live = rows.filter((row) => isLiveSubscription(row, now));
  if (live.length > 0) {
    // A freeze or cancellation applied AFTER the newest live row was created still closes access: the
    // administrator acted on the store, not on a single historical row.
    const newestLiveCreated = Math.max(...live.map((row) => ms(row.createdAt) ?? 0));
    const blockers = rows.filter((row) => (row.status === "suspended" || row.status === "cancelled")
      && (ms(row.updatedAt) ?? 0) > newestLiveCreated);
    if (blockers.length > 0) return [...blockers].sort((a, b) => (ms(b.updatedAt) ?? 0) - (ms(a.updatedAt) ?? 0))[0];
    return [...live].sort(compareNewestFirst)[0];
  }
  return [...rows].sort(compareNewestFirst)[0];
}

/** Where a renewal must start: the end of the live period, never earlier than now (no lost days, no back-dating). */
export function renewalStartDate(effective: SubscriptionLike | undefined, now: Date = new Date()): Date {
  if (effective && isLiveSubscription(effective, now)) {
    const end = ms(effective.endDate);
    if (end !== null && end > now.getTime()) return new Date(end);
  }
  return new Date(now.getTime());
}

export function addMonths(from: Date, months: number): Date {
  const next = new Date(from.getTime());
  next.setMonth(next.getMonth() + months);
  return next;
}
