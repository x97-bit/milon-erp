/** Reserved, private store policy: never expose it through general settings APIs. */
export const STORE_ATTENDANCE_PAYROLL_POLICY_KEY = "hr.attendancePayrollPolicy.v1";

export type InitialGracePeriod = Readonly<{
  id: string;
  employeeId: string;
  from: string;
  to: string;
  reason: string;
  approvedAt: number;
  approvedByUserId: string;
}>;

export type StoreAttendancePayrollPolicy = Readonly<{
  version: 1;
  storeId: string;
  overtimePay: Readonly<{ enabled: boolean; effectiveFrom: string }>;
  initialGracePeriods: readonly InitialGracePeriod[];
}>;

/** Day-facing administrative metadata deliberately omits employee and actor IDs. */
export type InitialGracePeriodMetadata = Pick<InitialGracePeriod, "id" | "reason" | "approvedAt">;

/** A malformed persisted decision is not equivalent to an absent policy. */
export class StoreAttendancePayrollPolicyError extends Error {
  constructor() {
    super("Invalid store attendance payroll policy");
    this.name = "StoreAttendancePayrollPolicyError";
  }
}

function invalid(): never {
  throw new StoreAttendancePayrollPolicyError();
}

function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid();
  const actualKeys = Object.keys(value);
  if (actualKeys.length !== keys.length || actualKeys.some(key => !keys.includes(key))) invalid();
  return value as Record<string, unknown>;
}

function boundedString(value: unknown, maxLength: number): string {
  if (typeof value !== "string" || value.length < 1 || value.length > maxLength || value.trim() !== value) invalid();
  return value;
}

/** Real Gregorian dates, including years 0001..0099 without Date.UTC's 1900 offset. */
function dateEpoch(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid();
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) invalid();
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) invalid();
  return date.getTime();
}

function epochMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || value > 8_640_000_000_000_000) invalid();
  return value;
}

/**
 * Parse the settings TEXT value, not a pre-decoded object. No coercion, unknown
 * keys, foreign scope, duplicate period IDs, or overlapping employee ranges.
 * Throws StoreAttendancePayrollPolicyError; only the loader may return null for
 * an actually absent row. Returned objects are detached and frozen.
 */
export function parseStoreAttendancePayrollPolicy(value: unknown, storeId: string): StoreAttendancePayrollPolicy {
  const requestedStoreId = boundedString(storeId, 64);
  if (typeof value !== "string" || value.length === 0) invalid();
  let decoded: unknown;
  try {
    decoded = JSON.parse(value);
  } catch {
    invalid();
  }
  const policy = exactRecord(decoded, ["version", "storeId", "overtimePay", "initialGracePeriods"]);
  if (policy.version !== 1 || boundedString(policy.storeId, 64) !== requestedStoreId) invalid();
  const overtimePay = exactRecord(policy.overtimePay, ["enabled", "effectiveFrom"]);
  if (typeof overtimePay.enabled !== "boolean") invalid();
  dateEpoch(overtimePay.effectiveFrom);
  if (!Array.isArray(policy.initialGracePeriods) || policy.initialGracePeriods.length > 10) invalid();

  const seenIds = new Set<string>();
  const initialGracePeriods: InitialGracePeriod[] = [];
  for (const raw of policy.initialGracePeriods) {
    const period = exactRecord(raw, ["id", "employeeId", "from", "to", "reason", "approvedAt", "approvedByUserId"]);
    const id = boundedString(period.id, 64);
    const employeeId = boundedString(period.employeeId, 64);
    const fromEpoch = dateEpoch(period.from);
    const toEpoch = dateEpoch(period.to);
    // Inclusive range: 31 dates at most, not 31 elapsed days plus one.
    if (toEpoch < fromEpoch || toEpoch - fromEpoch > 30 * 24 * 60 * 60 * 1000 || seenIds.has(id)) invalid();
    seenIds.add(id);
    const from = period.from as string;
    const to = period.to as string;
    if (initialGracePeriods.some(existing => existing.employeeId === employeeId && existing.from <= to && from <= existing.to)) invalid();
    initialGracePeriods.push(Object.freeze({
      id,
      employeeId,
      from,
      to,
      reason: boundedString(period.reason, 1000),
      approvedAt: epochMs(period.approvedAt),
      approvedByUserId: boundedString(period.approvedByUserId, 255),
    }));
  }
  return Object.freeze({
    version: 1,
    storeId: requestedStoreId,
    overtimePay: Object.freeze({ enabled: overtimePay.enabled, effectiveFrom: overtimePay.effectiveFrom as string }),
    initialGracePeriods: Object.freeze(initialGracePeriods),
  });
}

/** Existing overtime-pay behavior remains enabled before the effective date or without a policy. */
export function overtimePayEnabledForDate(policy: StoreAttendancePayrollPolicy | null, date: string): boolean {
  dateEpoch(date);
  return policy === null || date < policy.overtimePay.effectiveFrom || policy.overtimePay.enabled;
}

/** Inclusive day lookup only; never fabricates punches, hours, or attendance status. */
export function initialGracePeriodForEmployee(
  policy: StoreAttendancePayrollPolicy | null,
  employeeId: string,
  date: string,
): InitialGracePeriodMetadata | null {
  boundedString(employeeId, 64);
  dateEpoch(date);
  if (policy === null) return null;
  const period = policy.initialGracePeriods.find(item => item.employeeId === employeeId && item.from <= date && date <= item.to);
  return period ? { id: period.id, reason: period.reason, approvedAt: period.approvedAt } : null;
}
