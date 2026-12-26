/** Pure purchase projections; no remote reads, React state or inferred stock. */
export type InventoryAvailabilityState =
  "available" | "depleted" | "unavailable" | "unlinked" | "review";

const STOCK_ROUTING_STATUSES = new Set(["in_inventory", "in_stock"]);
const INVENTORY_AVAILABILITY_STATES = new Set<InventoryAvailabilityState>([
  "available",
  "depleted",
  "unavailable",
  "unlinked",
  "review",
]);

const isNonNegativeFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isNullableNonNegativeFiniteNumber = (
  value: unknown
): value is number | null => value === null || isNonNegativeFiniteNumber(value);

export const isStockRoutingPurchase = (purchase: any) =>
  STOCK_ROUTING_STATUSES.has(purchase?.status);

export const getInventoryAvailability = (
  purchase: any
): { state: InventoryAvailabilityState; availableQuantity: number | null } => {
  const rawAvailability = purchase?.inventoryAvailability;
  if (
    !rawAvailability ||
    typeof rawAvailability !== "object" ||
    Array.isArray(rawAvailability)
  ) {
    return { state: "review", availableQuantity: null };
  }

  const availability = rawAvailability as Record<string, unknown>;
  if (
    !INVENTORY_AVAILABILITY_STATES.has(
      availability.state as InventoryAvailabilityState
    ) ||
    !isNullableNonNegativeFiniteNumber(availability.recordedQuantity) ||
    !isNullableNonNegativeFiniteNumber(availability.availableQuantity) ||
    !Number.isInteger(availability.linkedInventoryCount) ||
    (availability.linkedInventoryCount as number) < 0
  ) {
    return { state: "review", availableQuantity: null };
  }

  const state = availability.state as InventoryAvailabilityState;
  const availableQuantity = availability.availableQuantity as number | null;
  const linkedInventoryCount = availability.linkedInventoryCount as number;
  const recordedQuantity = availability.recordedQuantity as number | null;

  if (state === "available") {
    return availableQuantity !== null &&
      availableQuantity > 0 &&
      recordedQuantity !== null &&
      recordedQuantity >= availableQuantity &&
      linkedInventoryCount > 0
      ? { state, availableQuantity }
      : { state: "review", availableQuantity: null };
  }

  if (
    state === "unlinked" &&
    (linkedInventoryCount !== 0 ||
      availability.recordedQuantity !== null ||
      availableQuantity !== null)
  ) {
    return { state: "review", availableQuantity: null };
  }
  if (
    state === "depleted" &&
    (linkedInventoryCount < 1 ||
      recordedQuantity !== 0 ||
      availableQuantity !== 0)
  ) {
    return { state: "review", availableQuantity: null };
  }
  if (
    state === "unavailable" &&
    (linkedInventoryCount < 1 ||
      recordedQuantity === null ||
      recordedQuantity <= 0 ||
      availableQuantity !== 0)
  ) {
    return { state: "review", availableQuantity: null };
  }

  return { state, availableQuantity };
};

export type PurchaseFilters = { searchQuery: string; statusFilter: string; typeFilter: string; linkedPurchaseId: string; linkedSupplierId: string };
export function filterPurchases(purchases: any[], { searchQuery, statusFilter, typeFilter, linkedPurchaseId, linkedSupplierId }: PurchaseFilters) {
    return purchases.filter((p: any) => {
      if (linkedSupplierId && p.supplierId !== linkedSupplierId) return false;
      if (linkedPurchaseId && searchQuery === linkedPurchaseId && p.id !== linkedPurchaseId) return false;
      const searchLower = searchQuery.toLowerCase();
      const matchesSearch =
        !searchQuery ||
        p.id === searchQuery.trim() ||
        (p.name || "").toLowerCase().includes(searchLower) ||
        (p.model || "").toLowerCase().includes(searchLower) ||
        (p.imei || "").toLowerCase().includes(searchLower) ||
        (p.color || "").toLowerCase().includes(searchLower);
      const stockAvailability = isStockRoutingPurchase(p)
        ? getInventoryAvailability(p).state
        : null;
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "in_inventory" &&
          stockAvailability === "available") ||
        (["depleted", "unavailable", "unlinked", "review"].includes(
          statusFilter
        ) &&
          stockAvailability === statusFilter) ||
        (statusFilter !== "in_inventory" &&
          !["depleted", "unavailable", "unlinked", "review"].includes(
            statusFilter
          ) &&
          p.status === statusFilter);
      const matchesType = typeFilter === "all" || p.productType === typeFilter;
      return matchesSearch && matchesStatus && matchesType;
    });
}

export function purchaseStats(purchases: any[]) {
    const pending = purchases.filter(
      (p: any) => p.status === "pending_maintenance"
    ).length;
    const inMaintenance = purchases.filter(
      (p: any) => p.status === "in_maintenance"
    ).length;
    const inStock = purchases.filter(
      (p: any) =>
        isStockRoutingPurchase(p) &&
        getInventoryAvailability(p).state === "available"
    ).length;

    let totalUSD = 0;
    let totalIQD = 0;

    purchases.forEach((p: any) => {
      const currency = p.purchaseCurrency || "USD";
      const priceOriginal = Number(p.priceOriginal || p.priceUSD || 0);
      const qty = Number(p.quantity || 1);

      if (currency === "USD") {
        totalUSD += priceOriginal * qty;
      } else {
        totalIQD += priceOriginal * qty;
      }
    });

    return { pending, inMaintenance, inStock, totalUSD, totalIQD };
}

export const getPriceDisplay = (purchase: any) => {
    const currency = purchase.purchaseCurrency || "USD";
    const priceOriginal = Number(
      purchase.priceOriginal || purchase.priceUSD || 0
    );
    const qty = Number(purchase.quantity || 1);
    const total = priceOriginal * qty;

    if (currency === "USD") {
      return {
        primary:
          qty > 1
            ? `$${total.toLocaleString("en-US")} (${qty}×$${priceOriginal})`
            : `$${priceOriginal.toLocaleString("en-US")}`,
        primaryColor: "text-foreground",
      };
    } else {
      return {
        primary:
          qty > 1
            ? `${total.toLocaleString("en-US")} IQD (${qty}×${priceOriginal.toLocaleString("en-US")})`
            : `${priceOriginal.toLocaleString("en-US")} IQD`,
        primaryColor: "text-foreground",
      };
    }
  };
