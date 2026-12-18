import { describe, expect, it } from "vitest";
import { calculateSaleInventoryDecision } from "./saleInventory";

describe("sale inventory decision", () => {
  it("keeps a quantity-based row in stock when units remain", () => {
    expect(calculateSaleInventoryDecision({ productType: "accessory", status: "in_stock", quantity: 5, reservedQuantity: 0 }, 1)).toEqual({
      isSerialized: false,
      availableQuantity: 5,
      remainingQuantity: 4,
      nextStatus: "in_stock",
    });
  });

  it("marks a quantity-based row sold only when the final available unit is sold", () => {
    expect(calculateSaleInventoryDecision({ productType: "spare_part", status: "in_stock", quantity: 2, reservedQuantity: 0 }, 2)).toMatchObject({
      remainingQuantity: 0,
      nextStatus: "sold",
    });
  });

  it("subtracts reservations from sellable stock", () => {
    expect(() => calculateSaleInventoryDecision({ productType: "spare_part", status: "in_stock", quantity: 5, reservedQuantity: 3 }, 3)).toThrow("الكمية المتاحة هي 2 فقط");
  });

  it("requires one unit for a serialized phone", () => {
    expect(() => calculateSaleInventoryDecision({ productType: "phone", status: "in_stock", quantity: 1, reservedQuantity: 0 }, 2)).toThrow("كوحدة واحدة فقط");
    expect(calculateSaleInventoryDecision({ productType: "phone", status: "in_stock", quantity: 1, reservedQuantity: 0 }, 1)).toMatchObject({ isSerialized: true, nextStatus: "sold" });
  });

  it("rejects non-integer, empty, depleted, or unavailable stock", () => {
    expect(() => calculateSaleInventoryDecision({ productType: "accessory", status: "in_stock", quantity: 5, reservedQuantity: 0 }, 1.5)).toThrow("عدداً صحيحاً");
    expect(() => calculateSaleInventoryDecision({ productType: "accessory", status: "in_stock", quantity: 0, reservedQuantity: 0 }, 1)).toThrow("الكمية المتاحة هي 0 فقط");
    expect(() => calculateSaleInventoryDecision({ productType: "accessory", status: "sold", quantity: 5, reservedQuantity: 0 }, 1)).toThrow("لم يعد متاحاً");
  });
});
