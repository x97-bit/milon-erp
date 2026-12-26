/** Dependency-free rule shared by JavaScript and SQL adapters; no database IO.
 * Legacy invalid discounts are clamped for display, and separately diagnosed.
 */
export type DiscountSale = { subtotalDinar?: number | null; totalPriceDinar?: number | null; discountAmount?: number | null };
export function discountStateFor(sale: DiscountSale) {
  const discount = Number(sale.discountAmount) || 0;
  const base = Number(sale.subtotalDinar) || (Number(sale.totalPriceDinar) || 0) + discount;
  return { base, discount, invalid: discount < 0 || (discount > 0 && (base <= 0 || discount > base)), factor: discount <= 0 || base <= 0 ? 1 : Math.max(0, 1 - discount / base) };
}
export function discountFactorFor(sale: DiscountSale): number { return discountStateFor(sale).factor; }
function columns(alias: string) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error("INVALID_SQL_ALIAS");
  const discount = `COALESCE(${alias}.discountAmount, 0)`;
  const base = `COALESCE(NULLIF(${alias}.subtotalDinar, 0), COALESCE(${alias}.totalPriceDinar, 0) + ${discount})`;
  return { discount, base };
}
/** SQL text only; wrap with sql.raw(). Alias is an internal identifier, validated. */
export function discountFactorSqlText(alias = "s") {
  const { discount, base } = columns(alias);
  return `(CASE WHEN ${discount} > 0 AND ${base} > 0 THEN GREATEST(0, 1 - (${discount} / ${base})) ELSE 1 END)`;
}
export function invalidDiscountSqlText(alias = "s") {
  const { discount, base } = columns(alias);
  return `(${discount} < 0 OR (${discount} > 0 AND (${base} <= 0 OR ${discount} > ${base})))`;
}
