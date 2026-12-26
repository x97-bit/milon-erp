import { sql, type SQL } from "drizzle-orm";
import { discountFactorSqlText, invalidDiscountSqlText } from "./discountFactor";
import { rawSaleItemNotExchangedOut } from "./accountingFragments";
import { allocatedInvoiceRevenueSqlText } from "./invoiceRevenueMath";

/** Same stored-invoice and cumulative rational rounding policy as accounting.
 * DIV uses DECIMAL integer arithmetic: no intermediate division-scale rounding.
 * Free/no-line invoice revenue is an explicit adjustment, not a fictitious item.
 */
export function reportAllocatedSaleItems(storeId: string, dateRange: SQL): SQL {
  return sql`SELECT invoiceId, sellerName, invoiceRevenue, discountAmount,
      CASE WHEN kinds.isAdjustment = 0 THEN linePosition ELSE 0 END AS linePosition,
      allocationBase, invalidDiscount,
      CASE WHEN kinds.isAdjustment = 0 THEN itemId ELSE NULL END AS itemId,
      CASE WHEN kinds.isAdjustment = 0 THEN name ELSE '[invoice adjustment]' END AS name,
      CASE WHEN kinds.isAdjustment = 0 THEN model ELSE NULL END AS model,
      CASE WHEN kinds.isAdjustment = 0 THEN productType ELSE 'invoice_adjustment' END AS productType,
      CASE WHEN kinds.isAdjustment = 0 THEN quantity ELSE 0 END AS quantity,
      CASE WHEN kinds.isAdjustment = 0 THEN revenueUSD ELSE 0 END AS revenueUSD,
      CASE WHEN kinds.isAdjustment = 0 THEN costDinar ELSE 0 END AS costDinar,
      CASE WHEN kinds.isAdjustment = 0 THEN missingCost ELSE 0 END AS missingCost,
      CASE WHEN kinds.isAdjustment = 0 THEN legacyRevenueDinar ELSE 0 END AS legacyRevenueDinar,
      ${sql.raw(allocatedInvoiceRevenueSqlText())} AS allocatedRevenueDinar
    FROM (
      SELECT facts.*,
        SUM(lineGross) OVER (PARTITION BY invoiceId) AS allocationBase,
        SUM(lineGross) OVER (PARTITION BY invoiceId ORDER BY BINARY itemId ROWS UNBOUNDED PRECEDING) AS cumulativeGross,
        ROW_NUMBER() OVER (PARTITION BY invoiceId ORDER BY BINARY itemId) AS linePosition
      FROM (
        SELECT s.id AS invoiceId, s.sellerName, COALESCE(s.totalPriceDinar, 0) AS invoiceRevenue,
          COALESCE(s.discountAmount, 0) AS discountAmount,
          CASE WHEN ${sql.raw(invalidDiscountSqlText('s'))} THEN 1 ELSE 0 END AS invalidDiscount,
          COALESCE(si.price_dinar, 0) * ${sql.raw(discountFactorSqlText('s'))} * GREATEST(COALESCE(si.quantity, 0), 0) AS legacyRevenueDinar,
          si.id AS itemId, si.name, si.model, si.product_type AS productType,
          GREATEST(COALESCE(si.quantity, 0), 0) AS quantity,
          CAST(GREATEST(COALESCE(si.price_dinar, 0), 0) AS DECIMAL(65, 0)) * GREATEST(COALESCE(si.quantity, 0), 0) AS lineGross,
          COALESCE(si.price_usd, 0) * GREATEST(COALESCE(si.quantity, 0), 0) AS revenueUSD,
          COALESCE(si.purchase_cost_dinar, 0) * GREATEST(COALESCE(si.quantity, 0), 0) AS costDinar,
          CASE WHEN si.id IS NOT NULL AND si.purchase_cost_dinar IS NULL THEN 1 ELSE 0 END AS missingCost
        FROM sales s LEFT JOIN (
          SELECT si.* FROM sale_items si WHERE si.store_id = ${storeId} AND ${rawSaleItemNotExchangedOut()}
        ) si ON si.sale_id = s.id AND si.store_id = s.store_id
        WHERE s.store_id = ${storeId} AND s.status = 'posted'${dateRange}
      ) facts
    ) ranked
    JOIN (SELECT 0 AS isAdjustment UNION ALL SELECT 1 AS isAdjustment) kinds
      ON kinds.isAdjustment = 0 OR (ranked.linePosition = 1 AND ranked.allocationBase = 0 AND ranked.invoiceRevenue <> 0)`;
}
