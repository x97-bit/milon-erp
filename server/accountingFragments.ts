import { and, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { exchanges, hrPayroll, returns, saleItems, sales, warrantyClaims } from "../drizzle/schema";
import { db } from "./db";
import { businessDayEndUtcExclusive, businessDayStartUtc } from "../shared/businessDate";

/**
 * Shared SQL building blocks for profit and cost-of-goods reports.
 *
 * Exchanges: a completed exchange swaps the original sale item for a new
 * replacement line on the same invoice (and adjusts the invoice total in
 * place). The original line must therefore leave cost of goods sold;
 * otherwise both devices' costs are charged against one sale.
 */
export function saleItemNotExchangedOut() {
  return sql`NOT EXISTS (
    SELECT 1 FROM ${exchanges}
    WHERE ${exchanges.originalItemId} = ${saleItems.id}
      AND ${exchanges.storeId} = ${saleItems.storeId}
      AND ${exchanges.status} = 'completed'
  )`;
}
/**
 * A return only belongs in revenue, cost and refund totals while its invoice is
 * still posted. Voiding an invoice reverses it completely (stock, cash, debt),
 * and voided invoices are already excluded from sales revenue and cost of
 * goods sold. Counting the return of a voided invoice would therefore subtract
 * the same money twice (a sold, returned, then voided invoice would show a loss).
 * Cash and journal views are unaffected: those movements are real.
 */
export function returnOnPostedSale() {
  return sql`EXISTS (SELECT 1 FROM sales rps WHERE rps.id = ${returns.saleId} AND rps.store_id = ${returns.storeId} AND rps.status = 'posted')`;
}
/** Raw-SQL variant for queries that alias the returns table (default `r`). */
export function rawReturnOnPostedSale(alias = "r") {
  const a = sql.raw(alias);
  return sql`EXISTS (SELECT 1 FROM sales rps WHERE rps.id = ${a}.saleId AND rps.store_id = ${a}.store_id AND rps.status = 'posted')`;
}
/** Raw-SQL variant for queries that alias sale_items as `si`. */
export function rawSaleItemNotExchangedOut() {
  return sql`NOT EXISTS (SELECT 1 FROM exchanges ex WHERE ex.originalItemId = si.id AND ex.store_id = si.store_id AND ex.status = 'completed')`;
}
/**
 * Share of each line's list price the customer actually paid after the
 * invoice-level discount. Item-level revenue and profit are multiplied by
 * this factor so they reconcile with the invoice totals used by the profit
 * and loss report. Legacy rows without a stored subtotal fall back to
 * total + discount.
 */
export function saleDiscountFactor() {
  const discountBase = sql`COALESCE(NULLIF(${sales.subtotalDinar}, 0), COALESCE(${sales.totalPriceDinar}, 0) + COALESCE(${sales.discountAmount}, 0))`;
  return sql`(CASE WHEN COALESCE(${sales.discountAmount}, 0) > 0 AND ${discountBase} > 0 THEN 1 - (COALESCE(${sales.discountAmount}, 0) / ${discountBase}) ELSE 1 END)`;
}
/** Pure JS twin lives in ./discountFactor (DB-free); re-exported for existing callers. */
export { discountFactorFor } from "./discountFactor";
export type OperatingCostsOutsideExpenses = {
  /** Net salaries paid in IQD during the period (hr_payroll status = paid). */
  payrollIQD: number;
  /** Net salaries paid in USD; never added to IQD totals. */
  payrollUSD: number;
  payrollCount: number;
  /** Cash/electronic refunds on resolved warranty claims. */
  warrantyRefunds: number;
  /** Cost of replacement devices handed out under warranty. */
  warrantyReplacementCost: number;
  warrantyCount: number;
  /** IQD total that reduces net profit. */
  totalIQD: number;
};

/**
 * Operating costs recorded outside the expenses table. Payroll is paid from
 * HR and warranty refunds/replacements from warranty claims; both leave cash
 * or inventory, so net profit must include them. Manual expenses filed under
 * the "salaries" category stay in expenses and are not double counted,
 * because only HR payroll rows are read here.
 */
export async function operatingCostsOutsideExpenses(storeId: string, from: string, to: string, executor: Pick<typeof db, "select"> = db): Promise<OperatingCostsOutsideExpenses> {
  const [payrollRows, warrantyRows] = await Promise.all([
    executor.select({
      currency: hrPayroll.currency,
      total: sql<number>`COALESCE(SUM(${hrPayroll.netSalary}), 0)`,
      count: sql<number>`COUNT(*)`,
    }).from(hrPayroll).where(and(
      eq(hrPayroll.storeId, storeId),
      eq(hrPayroll.status, "paid"),
      gte(hrPayroll.paidAt, businessDayStartUtc(from)),
      lt(hrPayroll.paidAt, businessDayEndUtcExclusive(to)),
    )).groupBy(hrPayroll.currency),
    executor.select({
      resolution: warrantyClaims.resolution,
      refunds: sql<number>`COALESCE(SUM(${warrantyClaims.refundAmount}), 0)`,
      cost: sql<number>`COALESCE(SUM(${warrantyClaims.costDinar}), 0)`,
      count: sql<number>`COUNT(*)`,
    }).from(warrantyClaims).where(and(
      eq(warrantyClaims.storeId, storeId),
      inArray(warrantyClaims.status, ["resolved", "closed"]),
      inArray(warrantyClaims.resolution, ["refunded", "replaced"]),
      gte(warrantyClaims.resolvedDate, from),
      lte(warrantyClaims.resolvedDate, to),
    )).groupBy(warrantyClaims.resolution),
  ]);
  let payrollIQD = 0;
  let payrollUSD = 0;
  let payrollCount = 0;
  for (const row of payrollRows) {
    const amount = Number(row.total) || 0;
    if ((row.currency || "IQD").toUpperCase() === "USD") payrollUSD += amount;
    else payrollIQD += amount;
    payrollCount += Number(row.count) || 0;
  }
  let warrantyRefunds = 0;
  let warrantyReplacementCost = 0;
  let warrantyCount = 0;
  for (const row of warrantyRows) {
    if (row.resolution === "refunded") warrantyRefunds += Number(row.refunds) || 0;
    else if (row.resolution === "replaced") warrantyReplacementCost += Number(row.cost) || 0;
    warrantyCount += Number(row.count) || 0;
  }
  return {
    payrollIQD,
    payrollUSD: Math.round(payrollUSD * 100) / 100,
    payrollCount,
    warrantyRefunds,
    warrantyReplacementCost,
    warrantyCount,
    totalIQD: payrollIQD + warrantyRefunds + warrantyReplacementCost,
  };
}
