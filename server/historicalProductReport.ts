import { sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { reportAllocatedSaleItems } from "./reportsRevenueAllocation";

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
  const label = input.groupByModel ? sql.raw("COALESCE(NULLIF(TRIM(si.model), ''), si.name)") : sql.raw("si.name");
  const type = input.productType ? sql` AND si.product_type = ${input.productType}` : sql``;
  const soldLabel = input.groupByModel ? sql.raw("COALESCE(NULLIF(TRIM(a.model), ''), a.name)") : sql.raw("a.name");
  // Allocate over ALL active lines first. Filtering phones before allocation would
  // incorrectly assign the entire invoice to the selected type.
  const allocated = reportAllocatedSaleItems(input.storeId, eventRange(sql.raw("s.saleDate"), input));
  const soldType = input.productType ? sql` WHERE a.productType = ${input.productType}` : sql``;
  return sql`SELECT ${soldLabel} AS productName, a.productType, a.invoiceId AS saleId,
      a.quantity, a.allocatedRevenueDinar AS revenueDinar,
      a.revenueUSD, a.costDinar
    FROM (${allocated}) a${soldType}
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
