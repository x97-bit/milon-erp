import { and, eq, sql } from "drizzle-orm";
import { schema } from "./db";

/** Identical eligibility at lookup and confirmation; confirmation locks the stock row. */
export function replacementInventoryConditions(storeId: string) {
  return and(
    eq(schema.inventory.storeId, storeId),
    eq(schema.inventory.status, "in_stock"),
    sql`${schema.inventory.saleId} IS NULL`,
    sql`${schema.inventory.quantity} > COALESCE(${schema.inventory.reservedQuantity}, 0)`,
    sql`COALESCE(${schema.inventory.reservedQuantity}, 0) >= 0`,
    sql`COALESCE(${schema.inventory.itemStatus}, 'new') NOT IN ('needs_maintenance', 'in_maintenance', 'sold', 'reserved', 'used')`,
    sql`NOT EXISTS (
      SELECT 1 FROM ${schema.maintenance}
      WHERE ${schema.maintenance.storeId} = ${storeId}
        AND ${schema.maintenance.purchaseId} = ${schema.inventory.purchaseId}
        AND ${schema.maintenance.status} NOT IN ('completed', 'cancelled')
    )`,
  );
}
