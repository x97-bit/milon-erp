import { describe, expect, it } from "vitest";
import { calculateSaleStockBalance } from "../client/src/components/sales/SaleStockBalance";

describe("live sale stock balance", () => {
  it("shows total, reserved, available, selected, and remaining stock for quantity items", () => {
    expect(calculateSaleStockBalance({
      productType: "accessory",
      quantity: 8,
      reservedQuantity: 2,
      selectedQuantity: 3,
    })).toMatchObject({
      totalStock: 8,
      reservedStock: 2,
      availableStock: 6,
      selectedStock: 3,
      remainingStock: 3,
      exceedsAvailable: false,
      isFinalUnit: false,
      isSerialized: false,
    });
  });

  it("marks a valid selection that consumes the final available unit", () => {
    expect(calculateSaleStockBalance({
      productType: "spare_part",
      quantity: 4,
      reservedQuantity: 1,
      selectedQuantity: 3,
    })).toMatchObject({
      availableStock: 3,
      remainingStock: 0,
      exceedsAvailable: false,
      isFinalUnit: true,
    });
  });

  it("flags an over-limit selection without displaying a negative remainder", () => {
    expect(calculateSaleStockBalance({
      productType: "accessory",
      quantity: 2,
      reservedQuantity: 1,
      selectedQuantity: 2,
    })).toMatchObject({
      availableStock: 1,
      selectedStock: 2,
      remainingStock: 0,
      exceedsAvailable: true,
      isFinalUnit: false,
    });
  });

  it("treats an IMEI phone as one serialized unit regardless of malformed quantity", () => {
    expect(calculateSaleStockBalance({
      productType: "phone",
      quantity: 5,
      reservedQuantity: 4,
      selectedQuantity: 1,
    })).toMatchObject({
      totalStock: 1,
      reservedStock: 0,
      availableStock: 1,
      remainingStock: 0,
      isFinalUnit: true,
      isSerialized: true,
    });
  });

  it("clamps invalid values and never exposes more reserved units than total stock", () => {
    expect(calculateSaleStockBalance({
      productType: "accessory",
      quantity: 3.9,
      reservedQuantity: 10,
      selectedQuantity: -4,
    })).toMatchObject({
      totalStock: 3,
      reservedStock: 3,
      availableStock: 0,
      selectedStock: 0,
      remainingStock: 0,
      exceedsAvailable: false,
    });
  });
});
