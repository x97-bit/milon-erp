import type { SaleItem } from "@/types/sales";

/** Client guidance only; the server revalidates quantities under its transaction locks. */
export function availableReturnQuantity(item: Pick<SaleItem, "quantity" | "returnedQuantity" | "status" | "exchangedOut"> | null | undefined): number {
  if (!item || item.status === "returned" || item.exchangedOut) return 0;
  const sold = item.quantity ?? 1;
  const returned = item.returnedQuantity ?? 0;
  // Fail closed for corrupt counts; never convert an explicit zero into one unit.
  if (!Number.isSafeInteger(sold) || sold < 1 || !Number.isSafeInteger(returned) || returned < 0) return 0;
  return Math.max(0, sold - returned);
}

export function canReturnSaleItem(item: SaleItem): boolean {
  return availableReturnQuantity(item) > 0;
}

export function clampReturnQuantity(value: number, available: number): number {
  if (available < 1) return 0;
  return Math.min(available, Math.max(1, Number.isFinite(value) ? Math.trunc(value) : 1));
}
