import { describe, expect, it } from "vitest";
import { internalMaintenanceCompletionCosts } from "./internalMaintenanceCompletionCost";

const cycle = { laborCostDinar: 30_000, partsCostDinar: 20_000, totalMaintenanceCostDinar: 50_000 };
describe("internal maintenance one-cycle capitalization", () => {
  it("adds a cycle without discarding saved earlier repairs or rewriting acquisition data", () => {
    const saved = { maintenanceCostDinar: 10_000, partsCost: 6_000, laborCost: 4_000, totalCostDinar: 750_000 };
    expect(internalMaintenanceCompletionCosts(saved, cycle)).toEqual({ maintenanceCostDinar: 60_000, partsCost: 26_000, laborCost: 34_000, totalCostDinar: 800_000 });
    expect(saved).toEqual({ maintenanceCostDinar: 10_000, partsCost: 6_000, laborCost: 4_000, totalCostDinar: 750_000 });
  });
  it("uses proven purchase-time valuation for a genuine first entry", () => {
    expect(internalMaintenanceCompletionCosts({ totalCostDinar: 740_000 }, cycle)).toEqual({ maintenanceCostDinar: 50_000, partsCost: 20_000, laborCost: 30_000, totalCostDinar: 790_000 });
  });
  it("does not invent a replacement acquisition cost when the stored total is zero", () => {
    expect(internalMaintenanceCompletionCosts({ totalCostDinar: 0 }, cycle).totalCostDinar).toBe(50_000);
  });
  it("does not invent earlier repair costs for nullable legacy fields", () => {
    expect(internalMaintenanceCompletionCosts({ maintenanceCostDinar: null, laborCost: null, partsCost: null, totalCostDinar: 200_000 }, { laborCostDinar: 0, partsCostDinar: 0, totalMaintenanceCostDinar: 0 }).totalCostDinar).toBe(200_000);
  });
  it.each([-1, 0.5, Infinity, NaN, 2_147_483_648])("rejects invalid stored valuation %s", (bad) => {
    expect(() => internalMaintenanceCompletionCosts({ totalCostDinar: bad }, cycle)).toThrow();
  });
  it("rejects overflow rather than wrapping a signed INT", () => {
    expect(() => internalMaintenanceCompletionCosts({ totalCostDinar: 2_147_483_647 }, cycle)).toThrow();
  });
  it("rejects mismatched current-cycle components", () => {
    expect(() => internalMaintenanceCompletionCosts({}, { ...cycle, totalMaintenanceCostDinar: 49_999 })).toThrow();
  });
});
