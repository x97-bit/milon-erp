import { describe, expect, it } from "vitest";
import { calculateMaintenanceCostIQD, calculatePurchaseUnitCostIQD } from "./maintenanceCost";

describe("maintenance cost source of truth", () => {
  it("uses the stored IQD purchase snapshot before any derived value", () => {
    expect(calculatePurchaseUnitCostIQD({
      purchaseCurrency: "USD", priceOriginal: "500", priceIQD: 735_000, exchangeRateAtPurchase: "1480",
    })).toBe(735_000);
  });

  it("derives USD acquisition cost only from the purchase-time exchange rate", () => {
    expect(calculatePurchaseUnitCostIQD({
      purchaseCurrency: "USD", priceOriginal: "500", priceIQD: 0, exchangeRateAtPurchase: "1480",
    })).toBe(740_000);
  });

  it("keeps labor and server-calculated parts separate and sums them once", () => {
    expect(calculateMaintenanceCostIQD({ laborCostDinar: 30_000, partsCostDinar: 20_000 })).toEqual({
      laborCostDinar: 30_000, partsCostDinar: 20_000, totalMaintenanceCostDinar: 50_000,
    });
  });
});
