import { sql, type SQLWrapper } from "drizzle-orm";
import { addBusinessDays, businessDayStartUtc, isCanonicalBusinessDate } from "../shared/businessDate";

export const DEFAULT_NOTIFICATION_THRESHOLDS = Object.freeze({
  lowStockThreshold: 5,
  installmentOverdueDays: 1,
  debtOverdueDays: 7,
});
export const MAX_NOTIFICATION_THRESHOLD = 2_147_483_647;
export type NotificationThresholds = typeof DEFAULT_NOTIFICATION_THRESHOLDS;

/** Legacy/missing invalid values fall back; zero is an intentional supported value. */
export function notificationThresholds(values?: Partial<Record<keyof NotificationThresholds, unknown>> | null) {
  const safe = (value: unknown, fallback: number) => typeof value === "number"
    && Number.isSafeInteger(value) && value >= 0 && value <= MAX_NOTIFICATION_THRESHOLD ? value : fallback;
  return {
    lowStockThreshold: safe(values?.lowStockThreshold, DEFAULT_NOTIFICATION_THRESHOLDS.lowStockThreshold),
    installmentOverdueDays: safe(values?.installmentOverdueDays, DEFAULT_NOTIFICATION_THRESHOLDS.installmentOverdueDays),
    debtOverdueDays: safe(values?.debtOverdueDays, DEFAULT_NOTIFICATION_THRESHOLDS.debtOverdueDays),
  };
}

/** Positive product minimum wins; zero/null means inherit the store's general minimum. */
export function effectiveLowStockThreshold(productMinimum: number | null | undefined, generalMinimum: number) {
  return productMinimum != null && productMinimum > 0 ? productMinimum : generalMinimum;
}

/** SQL counterpart used by the scheduled query, tested against the same precedence contract. */
export function lowStockThresholdExpression(productMinimum: SQLWrapper, generalMinimum: number) {
  return sql<number>`CASE WHEN ${productMinimum} > 0 THEN ${productMinimum} ELSE ${generalMinimum} END`;
}

/** 0 means notify on the first overdue business day, never on the due date itself. */
export function overdueDueDateCutoff(today: string, configuredDays: number): string {
  // Bound to the financial storage calendar rather than underflowing JS Date for legacy INT_MAX values.
  const availableDays = Math.floor((businessDayStartUtc(today).getTime() - businessDayStartUtc("1000-01-01").getTime()) / 86_400_000);
  const days = Math.max(1, configuredDays);
  return days > availableDays ? "0000-00-00" : addBusinessDays(today, -days);
}

export function overdueBusinessDays(dueDate: string, today: string): number {
  if (!isCanonicalBusinessDate(dueDate)) throw new RangeError("Invalid notification due date");
  return Math.max(0, Math.round((businessDayStartUtc(today).getTime() - businessDayStartUtc(dueDate).getTime()) / 86_400_000));
}
