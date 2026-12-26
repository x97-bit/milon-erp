import type { AccountingItemBreakdown } from './accountingItemCategories';

/** Unknown cost is not a recorded zero. Keep partial arithmetic separate from reportable profit. */
export function assessProfit(items: AccountingItemBreakdown['diagnostics'], missing: unknown, knownGross: number, knownNet: number, revenue: number) {
  const maintenanceMissingCosts = Number(missing ?? 0);
  const counts = [maintenanceMissingCosts, items.legacyMissingCosts, items.missingReturnItems, items.invoicesWithoutItems, items.missingLineCosts ?? 0];
  if (!counts.every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('INVALID_COST_EVIDENCE');
  const complete = counts.every(n => n === 0);
  return {
    diagnostics: { maintenanceMissingCosts, profitStatus: complete ? 'complete' as const : 'incomplete' as const },
    profit: { knownGross, knownNet, gross: complete ? knownGross : null, net: complete ? knownNet : null,
      margin: !complete ? null : revenue > 0 ? ((knownNet / revenue) * 100).toFixed(1) : '0' },
  };
}
