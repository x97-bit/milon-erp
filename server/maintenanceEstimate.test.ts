import { describe, expect, it } from "vitest";
import { assertApprovedEstimateMatchesCompletion, assertEstimateValidityDate, calculateMaintenanceEstimateTotals } from "./maintenanceEstimate";

describe("maintenance estimate business rules", () => {
  it("calculates immutable line totals and separates parts, labor, and other amounts", () => {
    expect(calculateMaintenanceEstimateTotals([
      { itemType: "part", inventoryId: "screen", description: "Screen", quantity: 2, unitPrice: 30_000 },
      { itemType: "labor", description: "Labor", quantity: 1, unitPrice: 20_000 },
      { itemType: "other", description: "Delivery", quantity: 1, unitPrice: 5_000 },
    ], 5_000)).toMatchObject({
      partsTotal: 60_000,
      laborTotal: 20_000,
      otherTotal: 5_000,
      discountAmount: 5_000,
      totalAmount: 80_000,
      items: [expect.objectContaining({ lineTotal: 60_000 }), expect.objectContaining({ lineTotal: 20_000 }), expect.objectContaining({ lineTotal: 5_000 })],
    });
  });

  it("normalizes fractional values before calculating server totals", () => {
    const result = calculateMaintenanceEstimateTotals([{ itemType: "labor", description: "Labor", quantity: 1.9, unitPrice: 10_000.9 }], 0);
    expect(result.items[0]).toMatchObject({ quantity: 1, unitPrice: 10_000, lineTotal: 10_000 });
    expect(result.totalAmount).toBe(10_000);
  });

  it("allows a full discount but rejects a discount above the subtotal", () => {
    const items = [{ itemType: "labor" as const, description: "Labor", quantity: 1, unitPrice: 10_000 }];
    expect(calculateMaintenanceEstimateTotals(items, 10_000).totalAmount).toBe(0);
    expect(() => calculateMaintenanceEstimateTotals(items, 10_001)).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
    expect(() => calculateMaintenanceEstimateTotals(items, -1)).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
  });

  it("rejects line and aggregate totals that exceed the persisted IQD range", () => {
    expect(() => calculateMaintenanceEstimateTotals([{ itemType: "part", description: "Bulk", quantity: 2, unitPrice: 1_500_000_000 }], 0)).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
    expect(() => calculateMaintenanceEstimateTotals([
      { itemType: "part", description: "Part", quantity: 1, unitPrice: 1_500_000_000 },
      { itemType: "labor", description: "Labor", quantity: 1, unitPrice: 600_000_000 },
    ], 0)).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
  });

  it("accepts today and future validity dates but rejects past dates", () => {
    const today = new Date("2026-09-07T12:00:00.000Z");
    expect(() => assertEstimateValidityDate("2026-09-07", today)).not.toThrow();
    expect(() => assertEstimateValidityDate("2026-09-08", today)).not.toThrow();
    expect(() => assertEstimateValidityDate("2026-09-06", today)).toThrowError(expect.objectContaining({ code: "BAD_REQUEST" }));
  });

  it("requires an approved estimate before a paid repair can complete", () => {
    expect(() => assertApprovedEstimateMatchesCompletion({ estimate: undefined, estimateItems: [], completionParts: [], chargeAmount: 10_000, completedDate: "2026-09-07" })).toThrowError(expect.objectContaining({ code: "PRECONDITION_FAILED" }));
  });

  it("rejects an approved estimate after its validity window", () => {
    expect(() => assertApprovedEstimateMatchesCompletion({ estimate: { id: "estimate-a", status: "approved", totalAmount: 10_000, validUntil: "2026-09-06" }, estimateItems: [], completionParts: [], chargeAmount: 10_000, completedDate: "2026-09-07", today: new Date("2026-09-07T12:00:00Z") })).toThrowError(expect.objectContaining({ code: "PRECONDITION_FAILED" }));
  });

  it("does not allow a backdated completion date to revive an estimate expired today", () => {
    expect(() => assertApprovedEstimateMatchesCompletion({ estimate: { id: "estimate-a", status: "approved", totalAmount: 10_000, validUntil: "2026-09-06" }, estimateItems: [], completionParts: [], chargeAmount: 10_000, completedDate: "2026-09-05", today: new Date("2026-09-07T12:00:00Z") })).toThrowError(expect.objectContaining({ code: "PRECONDITION_FAILED" }));
  });

  it("rejects a completion charge that differs from the approved customer total", () => {
    expect(() => assertApprovedEstimateMatchesCompletion({ estimate: { id: "estimate-a", status: "approved", totalAmount: 10_000, validUntil: "2026-09-30" }, estimateItems: [], completionParts: [], chargeAmount: 12_000, completedDate: "2026-09-07", today: new Date("2026-09-07T12:00:00Z") })).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });

  it("normalizes duplicate quoted and consumed parts before comparison", () => {
    expect(() => assertApprovedEstimateMatchesCompletion({
      estimate: { id: "estimate-a", status: "approved", totalAmount: 50_000, validUntil: "2026-09-30" },
      estimateItems: [
        { itemType: "part", inventoryId: "battery", quantity: 1 },
        { itemType: "part", inventoryId: "screen", quantity: 1 },
        { itemType: "part", inventoryId: "battery", quantity: 1 },
        { itemType: "labor", inventoryId: null, quantity: 1 },
      ],
      completionParts: [{ inventoryId: "screen", quantity: 1 }, { inventoryId: "battery", quantity: 2 }],
      chargeAmount: 50_000,
      completedDate: "2026-09-07",
      today: new Date("2026-09-07T12:00:00Z"),
    })).not.toThrow();
  });

  it("rejects a changed inventory part scope even when the total charge is unchanged", () => {
    expect(() => assertApprovedEstimateMatchesCompletion({
      estimate: { id: "estimate-a", status: "approved", totalAmount: 50_000, validUntil: "2026-09-30" },
      estimateItems: [{ itemType: "part", inventoryId: "screen", quantity: 1 }],
      completionParts: [{ inventoryId: "battery", quantity: 1 }],
      chargeAmount: 50_000,
      completedDate: "2026-09-07",
      today: new Date("2026-09-07T12:00:00Z"),
    })).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });
});
