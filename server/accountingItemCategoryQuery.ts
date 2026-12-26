import { and, eq, sql, type SQL } from "drizzle-orm";
import { accessoriesInventory, accessoriesSales, returns, saleItems, sales } from "../drizzle/schema";
import { db } from "./db";
import { saleItemNotExchangedOut } from "./accountingFragments";
import { buildAccountingItemBreakdown } from "./accountingItemCategories";

/** Dates deliberately remain owned by accountingRouter: pass its existing predicates. */
export async function loadAccountingItemBreakdown(conditions: { invoices: SQL | undefined; returns: SQL | undefined; legacy: SQL | undefined }) {
  const [invoiceRows, returnRows, legacyRows] = await Promise.all([
    db.select({
      invoiceId: sales.id, invoiceRevenue: sales.totalPriceDinar, invoiceRevenueUSD: sales.totalPriceUSD,
      // TiDB rejects subqueries in ON. A WHERE filter would lose fully exchanged
      // invoices. The breakdown counts each invoice but ignores lines with no ID.
      itemId: sql<string | null>`CASE WHEN ${saleItemNotExchangedOut()} THEN ${saleItems.id} ELSE NULL END`,
      productType: saleItems.productType, quantity: saleItems.quantity,
      priceDinar: saleItems.priceDinar, purchaseCostDinar: saleItems.purchaseCostDinar,
    }).from(sales).leftJoin(saleItems, and(
      eq(saleItems.saleId, sales.id), eq(saleItems.storeId, sales.storeId),
    )).where(conditions.invoices),
    db.select({
      returnId: returns.id, refundAmountDinar: returns.refundAmountDinar, refundAmountUSD: returns.refundAmountUSD,
      quantity: returns.quantity, itemId: saleItems.id, productType: saleItems.productType,
      purchaseCostDinar: saleItems.purchaseCostDinar,
    }).from(returns).leftJoin(saleItems, and(
      eq(saleItems.id, returns.saleItemId), eq(saleItems.saleId, returns.saleId), eq(saleItems.storeId, returns.storeId),
    )).where(conditions.returns),
    db.select({
      id: accessoriesSales.id, totalPrice: accessoriesSales.totalPrice, quantity: accessoriesSales.quantity,
      purchasePriceDinar: accessoriesInventory.purchasePriceDinar,
      // An existing invoice is authoritative even if voided or outside the period.
      // Exact same-id migration evidence is safe; names, prices and dates are not identities.
      overlapsInvoice: sql<number>`CASE WHEN EXISTS (
        SELECT 1 FROM ${sales} legacy_invoice
        WHERE legacy_invoice.id = ${accessoriesSales.saleId}
          AND legacy_invoice.store_id = ${accessoriesSales.storeId}
      ) OR EXISTS (
        SELECT 1 FROM ${saleItems} legacy_item
        INNER JOIN ${sales} legacy_item_invoice ON legacy_item_invoice.id = legacy_item.sale_id
          AND legacy_item_invoice.store_id = legacy_item.store_id
        WHERE legacy_item.id = ${accessoriesSales.id}
          AND legacy_item.store_id = ${accessoriesSales.storeId}
      ) THEN 1 ELSE 0 END`,
    }).from(accessoriesSales).leftJoin(accessoriesInventory, and(
      eq(accessoriesInventory.id, accessoriesSales.inventoryItemId), eq(accessoriesInventory.storeId, accessoriesSales.storeId),
    )).where(conditions.legacy),
  ]);
  return buildAccountingItemBreakdown(invoiceRows, returnRows, legacyRows);
}
