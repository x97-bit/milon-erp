export type PayrollAutomaticBaseline = {
  version: 1;
  baseSalary: number;
  overtimePay: number;
  bonuses: number;
  deductions: number;
  advancesDeducted: number;
  netSalary: number;
  currency: string;
  bonusNotes: string | null;
  deductionNotes: string | null;
  /**
   * Explicit legacy/manual review never rewrites human explanation text. This
   * flag makes future automatic refreshes preserve those two text fields too.
   */
  preserveHumanCalculationNotes: boolean;
};

const MYSQL_SIGNED_INT_MAX = 2_147_483_647;

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : Number.NaN;
}

/**
 * Validates a JSON calculation snapshot before it is trusted for automatic
 * refresh. Unknown, malformed, or historical snapshots are intentionally
 * treated as needing manager review rather than inferred from payroll fields.
 */
export function readAutomaticPayrollBaseline(
  snapshot: unknown
): PayrollAutomaticBaseline | null {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot))
    return null;
  const parsed = snapshot as Partial<PayrollAutomaticBaseline>;
  if (
    parsed.version !== 1 ||
    !Number.isFinite(numberValue(parsed.baseSalary)) ||
    !Number.isFinite(numberValue(parsed.overtimePay)) ||
    !Number.isFinite(numberValue(parsed.bonuses)) ||
    !Number.isFinite(numberValue(parsed.deductions)) ||
    !Number.isFinite(numberValue(parsed.advancesDeducted)) ||
    !Number.isFinite(numberValue(parsed.netSalary)) ||
    (parsed.currency !== "IQD" && parsed.currency !== "USD") ||
    (parsed.bonusNotes !== null && typeof parsed.bonusNotes !== "string") ||
    (parsed.deductionNotes !== null &&
      typeof parsed.deductionNotes !== "string") ||
    typeof parsed.preserveHumanCalculationNotes !== "boolean"
  )
    return null;
  if (!hasPayrollFinancialIntRange(parsed)) return null;
  return {
    version: 1,
    baseSalary: numberValue(parsed.baseSalary),
    overtimePay: numberValue(parsed.overtimePay),
    bonuses: numberValue(parsed.bonuses),
    deductions: numberValue(parsed.deductions),
    advancesDeducted: numberValue(parsed.advancesDeducted),
    netSalary: numberValue(parsed.netSalary),
    currency: parsed.currency,
    bonusNotes: parsed.bonusNotes,
    deductionNotes: parsed.deductionNotes,
    preserveHumanCalculationNotes: parsed.preserveHumanCalculationNotes,
  };
}

/** Returns false for legacy, malformed, or manually changed drafts. */
export function isUnchangedAutomaticPayrollDraft(
  record: Partial<PayrollAutomaticBaseline> & { calculationSnapshot?: unknown }
): boolean {
  const baseline = readAutomaticPayrollBaseline(record.calculationSnapshot);
  if (!baseline) return false;
  return (
    numberValue(record.baseSalary) === baseline.baseSalary &&
    numberValue(record.overtimePay) === baseline.overtimePay &&
    numberValue(record.bonuses) === baseline.bonuses &&
    numberValue(record.deductions) === baseline.deductions &&
    numberValue(record.advancesDeducted) === baseline.advancesDeducted &&
    numberValue(record.netSalary) === baseline.netSalary &&
    record.currency === baseline.currency &&
    (record.bonusNotes ?? null) === baseline.bonusNotes &&
    (record.deductionNotes ?? null) === baseline.deductionNotes
  );
}

/** Exact financial subset recorded in explicit manager-authorized reset audits. */
export function payrollRefreshAuditFinancials(
  record: Partial<PayrollAutomaticBaseline>
) {
  return {
    baseSalary: numberValue(record.baseSalary),
    overtimePay: numberValue(record.overtimePay),
    bonuses: numberValue(record.bonuses),
    deductions: numberValue(record.deductions),
    advancesDeducted: numberValue(record.advancesDeducted),
    netSalary: numberValue(record.netSalary),
    currency: typeof record.currency === "string" ? record.currency : null,
  };
}

/**
 * The payroll schema stores every monetary component in a signed MySQL INT.
 * Reject invalid calculated values before inserts or updates so the enclosing
 * transaction has no reliance on database coercion or overflow behaviour.
 */
export function hasPayrollFinancialIntRange(
  record: Partial<PayrollAutomaticBaseline>
): boolean {
  if (record.currency !== "IQD" && record.currency !== "USD") return false;
  return [
    record.baseSalary,
    record.overtimePay,
    record.bonuses,
    record.deductions,
    record.advancesDeducted,
    record.netSalary,
  ].every(value => {
    const amount = numberValue(value);
    return (
      Number.isSafeInteger(amount) &&
      amount >= 0 &&
      amount <= MYSQL_SIGNED_INT_MAX
    );
  });
}
