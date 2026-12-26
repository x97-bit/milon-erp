import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { schema } from "./db";
import { calculateSaleInventoryDecision } from "./saleInventory";
import { normalizeImei } from "../shared/customerPurchase";
import { assertStockRowChanged } from "./rem24inventorySafety";
import { stockUnitCost } from "./rem24inventoryPosting";

/** Validate the locked operational row, not the client's editable product label. */
export function saleStockDecision(item: any, quantity: number) {
  stockUnitCost(item);
  const recorded = Number(item.quantity), reserved = Number(item.reservedQuantity ?? 0);
  if (!Number.isSafeInteger(recorded) || recorded < 0 || recorded > 2_147_483_647 ||
      !Number.isSafeInteger(reserved) || reserved < 0 || reserved > recorded ||
      item.itemStatus === "in_maintenance" || item.itemStatus === "needs_maintenance" || item.saleId) {
    throw new TRPCError({code:"CONFLICT",message:"رصيد الصنف أو حجزه أو حيازته لا يسمح بالبيع"});
  }
  const serialized = item.productType === "phone" || !!item.imei;
  if (serialized && recorded !== 1) throw new TRPCError({code:"CONFLICT",message:"الجهاز المسلسل يجب أن يمثل وحدة واحدة"});
  return calculateSaleInventoryDecision({...item,productType:serialized ? "phone" : item.productType},quantity);
}

/** Caller has a locking read and owns the transaction through ledger/money writes. */
export async function issueSaleStock(tx: any, storeId: string, saleId: string, item: any, decision: ReturnType<typeof saleStockDecision>) {
  if (!saleId || item.historicalOnly || item.storeId !== storeId) throw new TRPCError({code:"FORBIDDEN",message:"صف البيع لا يطابق المتجر أو ليس صفاً حياً"});
  const expected = saleStockDecision(item, decision.isSerialized ? 1 : Number(item.quantity) - decision.remainingQuantity);
  if (Object.keys(expected).some(k => (expected as any)[k] !== (decision as any)[k])) throw new TRPCError({code:"CONFLICT",message:"قرار البيع لا يطابق لقطة المخزون"});
  // Refresh with a locking/current read, not an MVCC snapshot. The caller retains
  // this lock through the movement, cost snapshot, money and final commit.
  const [current] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id,item.id),eq(schema.inventory.storeId,storeId))).limit(1).for("update");
  const fields = ["quantity","reservedQuantity","status","itemStatus","saleId","imei","purchaseId","productType","totalCostDinar","purchasePriceDinar","maintenanceCostDinar"];
  if (!current || fields.some(k => (current[k] ?? null) !== (item[k] ?? null))) throw new TRPCError({code:"CONFLICT",message:"تغيرت حيازة أو هوية أو حجز أو كلفة المخزون؛ ألغيت الفاتورة"});
  const result = await tx.update(schema.inventory).set(decision.isSerialized
    ? {status:"sold",saleId,itemStatus:"sold",updatedAt:new Date()}
    : {quantity:decision.remainingQuantity,status:decision.nextStatus,saleId:null,updatedAt:new Date()})
    .where(and(eq(schema.inventory.id,item.id),eq(schema.inventory.storeId,storeId),
      eq(schema.inventory.status,"in_stock"),eq(schema.inventory.quantity,item.quantity),
      eq(schema.inventory.reservedQuantity,item.reservedQuantity ?? 0),eq(schema.inventory.productType,item.productType)));
  assertStockRowChanged(result);
}

/** Never revive a device sold again, in repair, archived, or permanently disposed. */
export function saleVoidStockPlan(item: any, line: any, saleId: string, remaining: number) {
  const serialized = item.productType === "phone" || !!item.imei;
  const recorded = Number(item.quantity ?? 0), reserved = Number(item.reservedQuantity ?? 0);
  if (!Number.isSafeInteger(remaining) || remaining < 1 ||
      !Number.isSafeInteger(recorded) || recorded < 0 || !Number.isSafeInteger(reserved) || reserved < 0 ||
      !["in_stock","sold"].includes(item.status) || item.itemStatus === "in_maintenance" ||
      (item.saleId && item.saleId !== saleId)) {
    throw new TRPCError({code:"CONFLICT",message:"حيازة مخزون الفاتورة تغيرت؛ لا يمكن استعادته بإلغاء بيع قديم"});
  }
  if (serialized) {
    // Null saleId is retained for legacy invoices; a positive link must match.
    if (item.status !== "sold" || remaining !== 1 || Number(line.quantity) !== 1 ||
        (item.saleId && item.quantity != null && recorded !== 1) || reserved !== 0 ||
        (line.imei && normalizeImei(line.imei) !== normalizeImei(item.imei))) {
      throw new TRPCError({code:"CONFLICT",message:"الجهاز المسلسل لم يعد خارجاً من هذه الفاتورة"});
    }
    return {serialized,before:0,after:1};
  }
  const after = recorded + remaining;
  if (reserved > recorded || !Number.isSafeInteger(after) || after > 2_147_483_647) {
    throw new TRPCError({code:"CONFLICT",message:"رصيد الاستعادة أو حجزه يتجاوز الحد الآمن"});
  }
  return {serialized,before:recorded,after};
}
