export type PurchaseInventoryAvailabilityState =
  | "available"
  | "depleted"
  | "unavailable"
  | "unlinked"
  | "review";

/**
 * Read-only availability shown alongside a supplier purchase. It is derived from
 * explicitly linked inventory rows only; it never changes the historical purchase.
 */
export interface PurchaseInventoryAvailability {
  state: PurchaseInventoryAvailabilityState;
  recordedQuantity: number | null;
  availableQuantity: number | null;
  linkedInventoryCount: number;
}

/** The minimum, non-sensitive inventory projection required for the calculation. */
export interface LinkedPurchaseInventoryRow {
  status: unknown;
  quantity: unknown;
  reservedQuantity: unknown;
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function review(linkedInventoryCount: number): PurchaseInventoryAvailability {
  return {
    state: "review",
    recordedQuantity: null,
    availableQuantity: null,
    linkedInventoryCount,
  };
}

/**
 * Aggregates all inventory rows explicitly linked to one purchase.
 *
 * A legacy null/undefined reservation is treated as zero, consistent with the
 * current inventory engine's `reservedQuantity || 0` behavior. Every other
 * quantity must be a safe non-negative integer; bad data is surfaced as review
 * rather than silently converted into sellable stock.
 */
export function calculatePurchaseInventoryAvailability(
  rows: readonly LinkedPurchaseInventoryRow[],
  blockedByInternalMaintenance = false,
): PurchaseInventoryAvailability {
  const linkedInventoryCount = rows.length;
  if (linkedInventoryCount === 0) {
    return {
      state: "unlinked",
      recordedQuantity: null,
      availableQuantity: null,
      linkedInventoryCount: 0,
    };
  }

  let recordedQuantity = 0;
  let availableQuantity = 0;

  for (const row of rows) {
    const quantity = row.quantity;
    // Older data can have no reserved value. It has the same operational
    // meaning as zero in existing inventory and sales paths.
    const reservedQuantity = row.reservedQuantity ?? 0;

    if (
      !isSafeNonNegativeInteger(quantity)
      || !isSafeNonNegativeInteger(reservedQuantity)
      || reservedQuantity > quantity
    ) {
      return review(linkedInventoryCount);
    }

    const unreservedQuantity = quantity - reservedQuantity;
    const nextRecordedQuantity = recordedQuantity + quantity;
    const nextAvailableQuantity = row.status === "in_stock" && !blockedByInternalMaintenance
      ? availableQuantity + unreservedQuantity
      : availableQuantity;

    // Individual values are safe integers, but summing a corrupted/legacy row
    // set may not be. Do not claim an inaccurate balance in that situation.
    if (!Number.isSafeInteger(nextRecordedQuantity) || !Number.isSafeInteger(nextAvailableQuantity)) {
      return review(linkedInventoryCount);
    }

    recordedQuantity = nextRecordedQuantity;
    availableQuantity = nextAvailableQuantity;
  }

  if (recordedQuantity === 0) {
    return { state: "depleted", recordedQuantity, availableQuantity, linkedInventoryCount };
  }
  if (availableQuantity === 0) {
    return { state: "unavailable", recordedQuantity, availableQuantity, linkedInventoryCount };
  }
  return { state: "available", recordedQuantity, availableQuantity, linkedInventoryCount };
}
