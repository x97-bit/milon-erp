import { describe, expect, it } from "vitest";
import { calculatePurchaseInventoryAvailability } from "../shared/purchaseInventoryAvailability";

describe("calculatePurchaseInventoryAvailability", () => {
  it("reports missing explicit links as unlinked rather than inventing zero stock", () => {
    expect(calculatePurchaseInventoryAvailability([])).toEqual({
      state: "unlinked",
      recordedQuantity: null,
      availableQuantity: null,
      linkedInventoryCount: 0,
    });
  });

  it("reports a stale in_stock row with zero recorded quantity as depleted", () => {
    expect(calculatePurchaseInventoryAvailability([
      { status: "in_stock", quantity: 0, reservedQuantity: 0 },
    ])).toEqual({
      state: "depleted",
      recordedQuantity: 0,
      availableQuantity: 0,
      linkedInventoryCount: 1,
    });
  });

  it("subtracts partial and full reservations without treating reservations as sellable", () => {
    expect(calculatePurchaseInventoryAvailability([
      { status: "in_stock", quantity: 5, reservedQuantity: 2 },
    ])).toEqual({
      state: "available",
      recordedQuantity: 5,
      availableQuantity: 3,
      linkedInventoryCount: 1,
    });

    expect(calculatePurchaseInventoryAvailability([
      { status: "in_stock", quantity: 5, reservedQuantity: 5 },
    ])).toEqual({
      state: "unavailable",
      recordedQuantity: 5,
      availableQuantity: 0,
      linkedInventoryCount: 1,
    });
  });

  it("does not make linked stock sellable while its purchase has active internal maintenance", () => {
    expect(calculatePurchaseInventoryAvailability([
      { status: "in_stock", quantity: 1, reservedQuantity: 0 },
    ], true)).toEqual({
      state: "unavailable",
      recordedQuantity: 1,
      availableQuantity: 0,
      linkedInventoryCount: 1,
    });
  });

  it("aggregates every linked row while allowing only unreserved in_stock units", () => {
    expect(calculatePurchaseInventoryAvailability([
      { status: "in_stock", quantity: 3, reservedQuantity: 1 },
      { status: "sold", quantity: 5, reservedQuantity: 0 },
      { status: "in_stock", quantity: 2, reservedQuantity: null },
    ])).toEqual({
      state: "available",
      recordedQuantity: 10,
      availableQuantity: 4,
      linkedInventoryCount: 3,
    });
  });

  it("marks positive linked stock with no usable in_stock units as unavailable", () => {
    expect(calculatePurchaseInventoryAvailability([
      { status: "sold", quantity: 1, reservedQuantity: 0 },
    ])).toEqual({
      state: "unavailable",
      recordedQuantity: 1,
      availableQuantity: 0,
      linkedInventoryCount: 1,
    });
  });

  it("requires finite safe non-negative integer quantities and reservations", () => {
    for (const row of [
      { status: "in_stock", quantity: 1.5, reservedQuantity: 0 },
      { status: "in_stock", quantity: -1, reservedQuantity: 0 },
      { status: "in_stock", quantity: 1, reservedQuantity: -1 },
      { status: "in_stock", quantity: 1, reservedQuantity: 2 },
      { status: "in_stock", quantity: Infinity, reservedQuantity: 0 },
    ]) {
      expect(calculatePurchaseInventoryAvailability([row])).toEqual({
        state: "review",
        recordedQuantity: null,
        availableQuantity: null,
        linkedInventoryCount: 1,
      });
    }
  });

  it("marks an unsafe aggregate as review rather than returning an inaccurate total", () => {
    expect(calculatePurchaseInventoryAvailability([
      { status: "in_stock", quantity: Number.MAX_SAFE_INTEGER, reservedQuantity: 0 },
      { status: "in_stock", quantity: 1, reservedQuantity: 0 },
    ])).toEqual({
      state: "review",
      recordedQuantity: null,
      availableQuantity: null,
      linkedInventoryCount: 2,
    });
  });
});
