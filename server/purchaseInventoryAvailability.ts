import { and, eq, inArray, sql } from "drizzle-orm";
import {
  calculatePurchaseInventoryAvailability,
  type PurchaseInventoryAvailability,
} from "../shared/purchaseInventoryAvailability";
import { db, schema } from "./db";

export const MAX_PURCHASE_INVENTORY_AVAILABILITY_BATCH = 200;

/**
 * The only inventory-derived fields added to a supplier-purchase read response.
 * Raw inventory rows and the internal maintenance blocker intentionally stay
 * server-side.
 */
export interface PurchaseInventoryAvailabilityEnrichment {
  salePriceDinar: number;
  inventoryAvailability: PurchaseInventoryAvailability;
}

/**
 * Fetches one store-scoped batch of explicitly linked inventory rows. The
 * maintenance EXISTS predicate deliberately mirrors inventoryRouter's list
 * predicate: an active internal-maintenance record blocks the whole
 * linked purchase from sellable availability.
 */
export async function getPurchaseInventoryAvailabilityEnrichment(
  storeId: string,
  purchaseIds: readonly string[],
): Promise<Map<string, PurchaseInventoryAvailabilityEnrichment>> {
  const uniquePurchaseIds = [...new Set(purchaseIds)];
  if (uniquePurchaseIds.length > MAX_PURCHASE_INVENTORY_AVAILABILITY_BATCH) {
    throw new RangeError(`Purchase inventory availability batches cannot exceed ${MAX_PURCHASE_INVENTORY_AVAILABILITY_BATCH} purchase IDs`);
  }

  const enriched = new Map<string, PurchaseInventoryAvailabilityEnrichment>();
  if (uniquePurchaseIds.length === 0) return enriched;

  const inventoryRows = await db.select({
    storeId: schema.inventory.storeId,
    purchaseId: schema.inventory.purchaseId,
    salePriceDinar: schema.inventory.salePriceDinar,
    status: schema.inventory.status,
    quantity: schema.inventory.quantity,
    reservedQuantity: schema.inventory.reservedQuantity,
    blockedByInternalMaintenance: sql<number>`EXISTS (
      SELECT 1 FROM ${schema.maintenance} AS availability_maintenance
      WHERE availability_maintenance.store_id = ${storeId}
        AND availability_maintenance.purchase_id = \`inventory\`.\`purchase_id\`
        AND availability_maintenance.status NOT IN ('completed', 'cancelled')
    )`,
  }).from(schema.inventory).where(and(
    eq(schema.inventory.storeId, storeId),
    inArray(schema.inventory.purchaseId, uniquePurchaseIds),
  ));

  const rowsByPurchaseId = new Map<string, Array<{
    status: unknown;
    quantity: unknown;
    reservedQuantity: unknown;
  }>>();
  const blockedByPurchaseId = new Map<string, boolean>();
  const salePriceByPurchaseId = new Map<string, number>();

  for (const row of inventoryRows) {
    // The SQL filter makes this a defensive guard, not heuristic linking.
    if (row.storeId !== storeId || !row.purchaseId || !uniquePurchaseIds.includes(row.purchaseId)) continue;

    const rows = rowsByPurchaseId.get(row.purchaseId) || [];
    rows.push({
      status: row.status,
      quantity: row.quantity,
      reservedQuantity: row.reservedQuantity,
    });
    rowsByPurchaseId.set(row.purchaseId, rows);

    // Preserve the existing read behavior: the query's final linked row wins
    // and falsy price values become zero. Availability quantities are separate
    // and always aggregate every linked row.
    salePriceByPurchaseId.set(row.purchaseId, row.salePriceDinar || 0);
    blockedByPurchaseId.set(
      row.purchaseId,
      blockedByPurchaseId.get(row.purchaseId) === true || Number(row.blockedByInternalMaintenance) !== 0,
    );
  }

  for (const purchaseId of uniquePurchaseIds) {
    enriched.set(purchaseId, {
      salePriceDinar: salePriceByPurchaseId.get(purchaseId) || 0,
      inventoryAvailability: calculatePurchaseInventoryAvailability(
        rowsByPurchaseId.get(purchaseId) || [],
        blockedByPurchaseId.get(purchaseId) === true,
      ),
    });
  }

  return enriched;
}
