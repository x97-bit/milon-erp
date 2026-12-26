import { TRPCError } from "@trpc/server";

/** Check the actual MySQL/TiDB result; a locking read is not evidence of a successful write. */
export function assertStockRowChanged(result: any): void {
  const affected = result?.[0]?.affectedRows ?? result?.affectedRows;
  if (affected !== 1) throw new TRPCError({ code: "CONFLICT", message: "تغيّر صف المخزون؛ أُلغيت العملية دون حفظ حركة" });
}

export function assertCountPosition(item: any, physical: number): void {
  const quantity = Number(item.quantity), reserved = Number(item.reservedQuantity ?? 0);
  if (![quantity,reserved,physical].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647) || reserved > quantity || physical < reserved) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "كمية أو حجز الجرد غير صالح؛ راجع المصدر قبل التسوية" });
  }
}
