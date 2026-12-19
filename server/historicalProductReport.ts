import { sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { rawSaleItemNotExchangedOut } from "./accountingFragments";

export type HistoricalProductRange = {
  storeId: string;
  dateFrom?: string;
  dateTo?: string;
  productType?: string;
  limit: number;
  groupByModel?: boolean;
};

function eventRange(dateColumn: SQL, input: HistoricalProductRange): SQL {
  return sql`${input.dateFrom ? sql` AND ${dateColumn} >= ${input.dateFrom}` : sql``}${input.dateTo ? sql` AND ${dateColumn} <= ${input.dateTo}` : sql``}`;
}

/**
 * Gross sale lines on their sale date, less completed return facts on their
 * return date. Never subtract a line's lifetime returned_quantity from an older
 * sale period. A return joins one same-store invoice and one same-store line,
 * so each reversal contributes exactly once (including return-only periods).
 * Exchanges/voids still mutate legacy invoice projections: the mutation routes
 * must require documented reopening before they may change closed history.
 */
export function historicalProductEvents(input: HistoricalProductRange): SQL {
  const label = input.groupByModel ? sql.raw("si.model") : sql.raw("si.name");
  const type = input.productType ? sql` AND si.product_type = ${input.productType}` : sql``;
  const discountBase = sql.raw("COALESCE(NULLIF(s.subtotalDinar, 0), COALESCE(s.totalPriceDinar, 0) + COALESCE(s.discountAmount, 0))");
  const discount = sql`(CASE WHEN COALESCE(s.discountAmount, 0) > 0 AND ${discountBase} > 0 THEN 1 - COALESCE(s.discountAmount, 0) / ${discountBase} ELSE 1 END)`;
  return sql`SELECT ${label} AS productName, si.product_type AS productType, s.id AS saleId,
      si.quantity AS quantity, si.price_dinar * ${discount} * si.quantity AS revenueDinar,
      si.price_usd * si.quantity AS revenueUSD, si.purchase_cost_dinar * si.quantity AS costDinar
    FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.store_id = si.store_id
    WHERE s.store_id = ${input.storeId} AND s.status = 'posted' AND ${rawSaleItemNotExchangedOut()}${type}${eventRange(sql.raw("s.saleDate"), input)}
    UNION ALL
    SELECT ${label} AS productName, si.product_type AS productType, s.id AS saleId,
      -r.quantity AS quantity, -r.refundAmountDinar AS revenueDinar,
      -r.refundAmountUSD AS revenueUSD, -si.purchase_cost_dinar * r.quantity AS costDinar
    FROM \`returns\` r
    JOIN sale_items si ON si.id = r.saleItemId AND si.sale_id = r.saleId AND si.store_id = r.store_id
    JOIN sales s ON s.id = r.saleId AND s.store_id = r.store_id
    WHERE r.store_id = ${input.storeId} AND r.status = 'completed' AND s.status = 'posted'${type}${eventRange(sql.raw("r.returnDate"), input)}`;
}

export type HistoricalProductRow = {
  productName: string;
  productType: string;
  totalQuantitySold: number;
  totalTransactions: number;
  totalRevenueDinar: number;
  totalRevenueUSD: number;
  totalCostDinar: number;
  totalProfitDinar: number;
  profitMarginPercent: number;
};
function rows(result: unknown): Array<Record<string, unknown>> {
  return Array.isArray(result) && Array.isArray(result[0]) ? result[0] : [];
}
function number(value: unknown): number { return Number(value) || 0; }

export async function loadHistoricalProducts(input: HistoricalProductRange, order: "quantity" | "profit"): Promise<HistoricalProductRow[]> {
  const ranking = order === "quantity" ? sql.raw("totalQuantitySold") : sql.raw("totalProfitDinar");
  const result = await db.execute(sql`SELECT e.productName, e.productType,
      SUM(e.quantity) AS totalQuantitySold, COUNT(DISTINCT e.saleId) AS totalTransactions,
      ROUND(SUM(e.revenueDinar)) AS totalRevenueDinar, SUM(e.revenueUSD) AS totalRevenueUSD,
      SUM(e.costDinar) AS totalCostDinar, ROUND(SUM(e.revenueDinar - e.costDinar)) AS totalProfitDinar,
      CASE WHEN SUM(e.revenueDinar) > 0 THEN ROUND(SUM(e.revenueDinar - e.costDinar) / SUM(e.revenueDinar) * 100, 1) ELSE 0 END AS profitMarginPercent
    FROM (${historicalProductEvents(input)}) e
    GROUP BY e.productName, e.productType
    HAVING SUM(e.quantity) <> 0 OR SUM(e.revenueDinar) <> 0 OR SUM(e.costDinar) <> 0
    ORDER BY ${ranking} DESC, e.productName ASC, e.productType ASC LIMIT ${input.limit}`);
  return rows(result).map(row => ({
    productName: String(row.productName ?? ""), productType: String(row.productType ?? "other"),
    totalQuantitySold: number(row.totalQuantitySold), totalTransactions: number(row.totalTransactions),
    totalRevenueDinar: number(row.totalRevenueDinar), totalRevenueUSD: number(row.totalRevenueUSD),
    totalCostDinar: number(row.totalCostDinar), totalProfitDinar: number(row.totalProfitDinar),
    profitMarginPercent: number(row.profitMarginPercent),
  }));
}

export async function loadHistoricalProductTotals(input: HistoricalProductRange) {
  const result = await db.execute(sql`SELECT COUNT(DISTINCT e.productName) AS uniqueProducts,
      COALESCE(SUM(e.quantity), 0) AS totalUnitsSold,
      COALESCE(ROUND(SUM(e.revenueDinar)), 0) AS totalRevenueDinar,
      COALESCE(ROUND(SUM(e.revenueDinar - e.costDinar)), 0) AS totalProfitDinar
    FROM (${historicalProductEvents(input)}) e`);
  const row = rows(result)[0] ?? {};
  return { uniqueProducts: number(row.uniqueProducts), totalUnitsSold: number(row.totalUnitsSold), totalRevenueDinar: number(row.totalRevenueDinar), totalProfitDinar: number(row.totalProfitDinar) };
}
