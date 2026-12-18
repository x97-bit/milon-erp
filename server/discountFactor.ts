/**
 * Pure, dependency-free discount helper. Kept out of accountingFragments.ts so
 * that importing it never initialises the SQL pool or Redis (TST-02).
 */
/** Same factor as saleDiscountFactor() (SQL) in JavaScript for rows already loaded with their sale. */
export function discountFactorFor(sale: { subtotalDinar?: number | null; totalPriceDinar?: number | null; discountAmount?: number | null }): number {
  const discount = Number(sale.discountAmount) || 0;
  if (discount <= 0) return 1;
  const base = Number(sale.subtotalDinar) || (Number(sale.totalPriceDinar) || 0) + discount;
  if (base <= 0) return 1;
  return Math.max(0, 1 - discount / base);
}
