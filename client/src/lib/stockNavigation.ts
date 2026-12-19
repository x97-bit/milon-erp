/** Display and click guards use the same source operational-state predicate. */
export function canOfferInventoryMaintenance(item: { productType?: string; status: string; itemStatus?: string | null }): boolean {
  return item.productType === "phone" && item.status !== "sold" && item.itemStatus !== "in_maintenance";
}
