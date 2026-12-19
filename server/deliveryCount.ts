type DeliveryItem = {
  id: string;
  quantity?: number | null;
  returnedQuantity?: number | null;
  status?: string | null;
};
type CompletedDeliveryReturn = {
  saleItemId?: string | null;
  quantity?: number | null;
};

/** Call with this invoice's store-scoped COMPLETED returns/exchanges only.
 * A delivery is one invoice, not a balance or a number of lines. Historical
 * quantities and cached returnedQuantity overlap; use their maximum, not sum.
 */
export function hasRemainingDeliveryQuantity(
  items: readonly DeliveryItem[],
  completedReturns: readonly CompletedDeliveryReturn[],
  exchangedOutItemIds: ReadonlySet<string>,
): boolean {
  const returnedByItem = new Map<string, number>();
  for (const row of completedReturns) {
    if (!row.saleItemId) continue;
    returnedByItem.set(row.saleItemId, (returnedByItem.get(row.saleItemId) || 0) + (row.quantity || 1));
  }
  return items.some((item) => {
    if (exchangedOutItemIds.has(item.id) || item.status === "returned") return false;
    const returned = Math.max(item.returnedQuantity || 0, returnedByItem.get(item.id) || 0);
    return returned < (item.quantity || 1);
  });
}
