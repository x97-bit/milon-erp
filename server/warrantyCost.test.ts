import { describe, expect, it } from "vitest";
import { calculateWarrantyClaimCost } from "./warrantyCost";

describe("warranty claim cost source", () => {
  it("uses linked maintenance parts and labor and ignores the mirrored claim total", () => {
    expect(calculateWarrantyClaimCost({
      directCostDinar: 25_000,
      linkedMaintenanceCost: { partsCost: 15_000, laborCost: 10_000 },
    })).toEqual({ partsCost: 15_000, laborCost: 10_000, directCost: 0, totalCost: 25_000 });
  });

  it("uses direct claim cost only when no maintenance record is linked", () => {
    expect(calculateWarrantyClaimCost({ directCostDinar: 8_000 })).toEqual({
      partsCost: 0, laborCost: 0, directCost: 8_000, totalCost: 8_000,
    });
  });

  it("never returns negative costs", () => {
    expect(calculateWarrantyClaimCost({ directCostDinar: -5 })).toEqual({
      partsCost: 0, laborCost: 0, directCost: 0, totalCost: 0,
    });
  });
});
