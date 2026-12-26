/** Whole-IQD invoice allocation. Cumulative half-away-from-zero rounding makes
 * consecutive shares telescope to the stored total, including negative legacy totals.
 * SQL uses DECIMAL/DIV rather than intermediate decimal division rounding.
 */
export function cumulativeInvoiceShare(gross: number, total: number, base: number): number {
  if (base <= 0) return 0;
  const sign = total < 0 ? -1 : 1;
  return sign * Number((BigInt(gross) * BigInt(Math.abs(total)) * 2n + BigInt(base)) / (BigInt(base) * 2n));
}
export function allocatedInvoiceRevenueSqlText() {
  return `CASE WHEN kinds.isAdjustment = 1 THEN invoiceRevenue WHEN allocationBase > 0 THEN
        SIGN(invoiceRevenue) * (
          ((cumulativeGross * ABS(invoiceRevenue) * 2 + allocationBase) DIV (allocationBase * 2))
          - (((cumulativeGross - lineGross) * ABS(invoiceRevenue) * 2 + allocationBase) DIV (allocationBase * 2))
        ) ELSE 0 END`;
}
/** IDs are stored ASCII identifiers: binary SQL order and JS ordinal order agree. */
export function compareInvoiceItemIds(a: string, b: string) { return a < b ? -1 : a > b ? 1 : 0; }
