/**
 * Payroll can only recover an advance out of what the employee actually earned in
 * that payroll. Anything beyond that is NOT forgiven: it stays owed and is carried
 * to the next payroll.
 *
 * - capacity: earnings left for advances = base + overtime + bonuses - deductions
 *   - advance amounts already taken into this same draft. Never negative.
 * - installments are claimed whole, oldest due date first, and only if they fit;
 *   an installment that does not fit stays unpaid and due.
 * - single (one-payment) advances are recovered partially, oldest request first,
 *   up to the remaining capacity; the balance stays approved and outstanding.
 * All amounts are whole currency units of one currency (the caller checks that the
 * advance currency equals the salary currency before building the plan).
 */
export type RecoveryInstallment = { id: string; advanceId: string; amount: number; dueDate: string; installmentNumber: number };
export type RecoverySingleAdvance = { id: string; outstanding: number; requestDate: string };
export type AdvanceRecoveryPlan = {
  installmentIds: string[];
  singles: Array<{ id: string; recovered: number; settled: boolean }>;
  recovered: number;
  deferred: number;
};

export function planAdvanceRecovery(input: {
  capacity: number;
  installments: RecoveryInstallment[];
  singles: RecoverySingleAdvance[];
}): AdvanceRecoveryPlan {
  let left = Number.isFinite(input.capacity) ? Math.max(0, Math.floor(input.capacity)) : 0;
  const installmentIds: string[] = [];
  const singles: AdvanceRecoveryPlan["singles"] = [];
  let recovered = 0;
  let deferred = 0;
  const installments = input.installments.slice().sort((a, b) =>
    a.dueDate.localeCompare(b.dueDate) || a.installmentNumber - b.installmentNumber || a.id.localeCompare(b.id));
  for (const installment of installments) {
    if (installment.amount > 0 && installment.amount <= left) {
      installmentIds.push(installment.id);
      left -= installment.amount;
      recovered += installment.amount;
    } else {
      deferred += Math.max(0, installment.amount);
    }
  }
  const orderedSingles = input.singles.slice().sort((a, b) =>
    a.requestDate.localeCompare(b.requestDate) || a.id.localeCompare(b.id));
  for (const single of orderedSingles) {
    const outstanding = Math.max(0, single.outstanding);
    if (outstanding === 0) continue;
    const take = Math.min(outstanding, left);
    if (take > 0) {
      singles.push({ id: single.id, recovered: take, settled: take === outstanding });
      left -= take;
      recovered += take;
    }
    deferred += outstanding - take;
  }
  return { installmentIds, singles, recovered, deferred };
}
