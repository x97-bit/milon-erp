import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "./db";

/**
 * Batch «من زبون» summaries keyed by supplier_purchases.id, for the purchases
 * list. Kept apart from the router so list readers do not load the mutation
 * middleware graph. Never returns the private ID-photo key.
 */
export async function loadCustomerPurchaseSummaries(storeId: string, purchaseIds: string[]) {
  const out = new Map<string, {
    id: string; sellerName: string; sellerPhone: string; deviceCondition: string; batteryHealth: number | null;
    settlement: string; status: string; debtId: string | null; hasIdPhoto: boolean;
  }>();
  if (purchaseIds.length === 0) return out;
  for (let index = 0; index < purchaseIds.length; index += 200) {
    const slice = purchaseIds.slice(index, index + 200);
    const rows = await db.select({
      id: schema.customerPurchases.id, purchaseId: schema.customerPurchases.purchaseId,
      sellerName: schema.customerPurchases.sellerName, sellerPhone: schema.customerPurchases.sellerPhone,
      deviceCondition: schema.customerPurchases.deviceCondition, batteryHealth: schema.customerPurchases.batteryHealth,
      settlement: schema.customerPurchases.settlement, status: schema.customerPurchases.status,
      debtId: schema.customerPurchases.debtId, idPhotoKey: schema.customerPurchases.idPhotoKey,
    }).from(schema.customerPurchases).where(and(
      eq(schema.customerPurchases.storeId, storeId), inArray(schema.customerPurchases.purchaseId, slice),
    ));
    for (const row of rows) {
      out.set(row.purchaseId, {
        id: row.id, sellerName: row.sellerName, sellerPhone: row.sellerPhone,
        deviceCondition: row.deviceCondition, batteryHealth: row.batteryHealth ?? null,
        settlement: row.settlement, status: row.status, debtId: row.debtId ?? null, hasIdPhoto: Boolean(row.idPhotoKey),
      });
    }
  }
  return out;
}
