import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "./db";
import { assertNoActiveFreight } from "./v2freightGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { v2Enabled } from "./v2Gate";
import { PURCHASE_INT_MAX, assertPurchaseMoney } from "./purchaseMoney";
/** Cost fields whose edit would change the cost sales consume (the currency decides what the per-unit price means). */
export const INVENTORY_COST_FIELDS = ["purchasePriceDinar", "purchasePriceUSD", "purchasePricePerUnit", "purchaseCurrency"] as const;
export function touchesInventoryCost(data: Record<string, unknown>): boolean {
  return INVENTORY_COST_FIELDS.some((field) => data[field] !== undefined);
}
function badStoredCost(): never {
  throw new TRPCError({ code: "PRECONDITION_FAILED", message: "تكلفة الصنف المخزنة غير صالحة؛ راجعها عبر تسوية موثقة قبل التعديل" });
}
/**
 * The cost sales consume is purchase price plus the maintenance cost already attached to the item (whole dinars).
 * A stored value that is negative, fractional or not a number is refused, never silently truncated or clamped.
 */
export function inventoryTotalCostDinar(purchasePriceDinar: unknown, maintenanceCostDinar: unknown): number {
  const purchase = Number(purchasePriceDinar ?? 0);
  const maintenance = Number(maintenanceCostDinar ?? 0);
  if (!Number.isSafeInteger(purchase) || purchase < 0 || !Number.isSafeInteger(maintenance) || maintenance < 0) badStoredCost();
  const total = purchase + maintenance;
  if (total > PURCHASE_INT_MAX) throw new TRPCError({ code: "BAD_REQUEST", message: "إجمالي التكلفة بالدينار أكبر من الحد المسموح" });
  return total;
}
type Executor = Pick<typeof db, "select" | "update">;
/**
 * Writes an inventory edit. A cost edit locks the row inside a transaction:
 * - an item that came from a supplier purchase is refused (its cost belongs to the purchase, its payable and its journal);
 * - a standalone item keeps `totalCostDinar` equal to purchase price + maintenance cost on EVERY cost edit,
 *   including a partial one (USD only, per-unit only, currency only), using the locked row for the part not sent.
 * Edits that do not touch cost keep the original single statement. Pass `executor` to join the caller's transaction.
 */
export async function writeInventoryEdit(params: { storeId: string; id: string; data: Record<string, unknown>; set: Record<string, unknown>; executor?: Executor }): Promise<void> {
  const { storeId, id, data, set, executor } = params;
  const where = and(eq(schema.inventory.id, id), eq(schema.inventory.storeId, storeId));
  if (!touchesInventoryCost(data)) {
    await (executor ?? db).update(schema.inventory).set(set).where(where);
    return;
  }
  const run = async (tx: Executor) => {
    if (v2Enabled(storeId, "freight")) await lockStoreFinance(storeId, tx as any);
    const [item] = await tx.select().from(schema.inventory).where(where).limit(1).for("update");
    if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود" });
    await assertNoActiveFreight(tx as any, storeId, { inventoryId: id, purchaseId: item.purchaseId });
    if (item.purchaseId) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "تكلفة هذا الصنف مرتبطة بفاتورة شراء من مورد؛ عدّل الشراء نفسه حتى تبقى ذمة المورد والقيود والتكلفة متطابقة",
      });
    }
    const nextSet: Record<string, unknown> = { ...set };
    if (data.purchasePriceDinar !== undefined) {
      const dinar = Number(data.purchasePriceDinar);
      assertPurchaseMoney(dinar, "IQD", "تكلفة الشراء بالدينار");
      if (dinar > PURCHASE_INT_MAX) throw new TRPCError({ code: "BAD_REQUEST", message: "تكلفة الشراء بالدينار أكبر من الحد المسموح" });
    }
    if (data.purchasePriceUSD !== undefined) assertPurchaseMoney(Number(data.purchasePriceUSD), "USD", "تكلفة الشراء بالدولار");
    if (data.purchasePricePerUnit !== undefined) {
      const currency = (typeof data.purchaseCurrency === "string" ? data.purchaseCurrency : item.purchaseCurrency) === "IQD" ? "IQD" : "USD";
      assertPurchaseMoney(Number(data.purchasePricePerUnit), currency, "سعر الوحدة");
    }
    const purchaseDinar = data.purchasePriceDinar !== undefined ? Number(data.purchasePriceDinar) : item.purchasePriceDinar;
    nextSet.totalCostDinar = inventoryTotalCostDinar(purchaseDinar, item.maintenanceCostDinar);
    await tx.update(schema.inventory).set(nextSet).where(where);
  };
  if (executor) await run(executor);
  else await db.transaction(async (tx) => run(tx as unknown as Executor));
}
