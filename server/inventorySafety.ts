import { TRPCError } from "@trpc/server";

export type InventoryDeleteReason = "purchase" | "sale" | "reservation" | null;
export function inventoryDeleteReason(item: { purchaseId?: string | null; saleId?: string | null; status?: string; reservedQuantity?: number | null }): InventoryDeleteReason {
  if (item.purchaseId) return "purchase";
  if (item.saleId || item.status === "sold") return "sale";
  if (item.status === "reserved" || Number(item.reservedQuantity || 0) > 0) return "reservation";
  return null;
}

/** Stock-only adjustment: never writes cash, debt, purchase or sale records. */
export function validateInventoryCount(item: { productType?: string; imei?: string | null; itemStatus?: string | null; quantity?: number | null; reservedQuantity?: number | null }, physicalQuantity: number, operation: "count" | "damage" | "loss", notes?: string, expectedQuantity?: number) {
  if (item.productType === "phone" || item.imei) throw new TRPCError({ code: "BAD_REQUEST", message: "جرد الأجهزة ذات IMEI يتم من سجل الأجهزة؛ لا يسمح بتعديل كمية جماعية / IMEI devices require the device workflow" });
  if (item.itemStatus === "in_maintenance") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "راجع سجل الصيانة أولاً / Review maintenance first" });
  const recordedQuantity = Number(item.quantity ?? 0);
  const reservedQuantity = Number(item.reservedQuantity ?? 0);
  if (!Number.isSafeInteger(recordedQuantity) || recordedQuantity < 0 || !Number.isSafeInteger(reservedQuantity) || reservedQuantity < 0) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "كمية المخزون أو الحجز غير صالحة / Invalid stock or reservation quantity" });
  if (expectedQuantity !== undefined && recordedQuantity !== expectedQuantity) throw new TRPCError({ code: "CONFLICT", message: "تغيرت كمية المخزون. حدّث الصنف وراجع الكمية قبل إعادة المحاولة / Stock changed. Refresh and review before retrying" });
  if (physicalQuantity < reservedQuantity) throw new TRPCError({ code: "BAD_REQUEST", message: `الكمية المعدودة (${physicalQuantity}) أقل من الكمية المحجوزة لطلبات الصيانة (${reservedQuantity}). أنهِ الحجز أو راجع الطلبات أولاً / Count cannot remove reserved stock` });
  const difference = physicalQuantity - recordedQuantity;
  if (operation !== "count") {
    if (!notes?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "سبب التلف أو الفقد مطلوب / A damage or loss reason is required" });
    if (difference >= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "يجب أن تكون كمية التلف أو الفقد موجبة ولا تتجاوز المخزون غير المحجوز / Damage or loss must reduce unreserved stock" });
  }
  return { recordedQuantity, difference };
}
