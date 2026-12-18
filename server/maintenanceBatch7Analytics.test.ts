// Batch 7 (maintenance analytics) pure unit tests: no database, no runtime configuration.
import { describe, expect, it } from "vitest";
import { buildMaintenanceAnalytics } from "./maintenanceAnalytics";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";
import { vi } from "vitest";
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema"), db: {}, queryCache: {}, CACHE_TTL: {}, metricsCollector: {} }));
import { validateAnalyticsRange } from "./maintenanceAnalyticsRouter";
import { agreementFields } from "./maintenanceEnterpriseRouter";

const snap = (manualUnknownCost: boolean) => JSON.stringify(createSimpleMaintenanceSnapshot({
  partSource: manualUnknownCost ? "manual" : "none", quantity: 1, partCharge: manualUnknownCost ? 30000 : 0,
  laborCharge: 20000, actualPartCost: null, actualLaborCost: 0, chargeAmount: 50000,
}));
const repair = (id: string, extra: Record<string, unknown> = {}) => ({
  id, status: "completed", customerName: "Customer", deviceModel: "Phone", receivedDate: "2026-09-01", completedDate: "2026-09-03",
  createdAt: "2026-09-01T08:00:00.000Z", chargeAmount: 50000, partsCost: 0, laborCost: 0, ...extra,
});
const run = (repairs: any[]) => buildMaintenanceAnalytics({ startDate: "2026-09-01", endDate: "2026-09-30", now: new Date("2026-09-10T00:00:00.000Z"), repairs, events: [], estimates: [], qaInspections: [], partRequests: [], debts: [], warrantyClaims: [] });

describe("MNT-06: unknown manual part cost is never reported as zero cost", () => {
  it("returns a null operating profit and a missing-cost count when a repair has no recorded cost", () => {
    const result = run([repair("known"), repair("unknown", { workflowTemplateSnapshot: snap(true) })]);
    expect(result.profitability.operatingProfit).toBeNull();
    expect(result.profitability.partsMargin).toBeNull();
    expect(result.profitability.missingCostCount).toBe(1);
    expect(result.profitability.earnedRevenue).toBe(100000);
  });
  it("keeps the numeric profit when every cost is recorded", () => {
    const result = run([repair("a", { partsCost: 10000, laborCost: 5000 }), repair("b", { workflowTemplateSnapshot: snap(false) })]);
    expect(result.profitability.operatingProfit).toBe(100000 - 15000);
    expect(result.profitability.missingCostCount).toBe(0);
  });
});

describe("MNT-08: a debt shared by several delivered repairs is counted once, and mixed accounts are flagged", () => {
  const delivered = (id: string, charge: number, debt: string | null) => repair(id, { status: "delivered", deliveredAt: "2026-09-04T10:00:00.000Z", paymentMethod: "credit", chargeAmount: charge, linkedDebtId: debt });
  const runDebts = (repairs: any[], debts: any[]) => buildMaintenanceAnalytics({ startDate: "2026-09-01", endDate: "2026-09-30", now: new Date("2026-09-10T00:00:00.000Z"), repairs, events: [], estimates: [], qaInspections: [], partRequests: [], debts, warrantyClaims: [] });
  it("counts a grouped debt once instead of once per device", () => {
    const result = runDebts([delivered("a", 30000, "d1"), delivered("b", 20000, "d1"), delivered("c", 10000, "d1")], [{ id: "d1", remainingAmount: 60000 }]);
    expect(result.profitability.currentOutstandingCollections).toBe(60000);
    expect(result.profitability.reviewDebtCount).toBe(0);
  });
  it("never attributes more to maintenance than the linked repairs charged, and flags the account for review", () => {
    const result = runDebts([delivered("a", 30000, "d1"), delivered("b", 20000, "d1")], [{ id: "d1", remainingAmount: 400000 }]);
    expect(result.profitability.currentOutstandingCollections).toBe(50000);
    expect(result.profitability.reviewDebtCount).toBe(1);
  });
  it("counts separate debts separately", () => {
    const result = runDebts([delivered("a", 30000, "d1"), delivered("b", 20000, "d2")], [{ id: "d1", remainingAmount: 10000 }, { id: "d2", remainingAmount: 20000 }]);
    expect(result.profitability.currentOutstandingCollections).toBe(30000);
    expect(result.profitability.reviewDebtCount).toBe(0);
  });
});

describe("MNT-09: maintenance dates follow the Baghdad business calendar, not UTC", () => {
  const runSep = (repairs: any[]) => buildMaintenanceAnalytics({ startDate: "2026-09-01", endDate: "2026-09-30", now: new Date("2026-10-05T00:00:00.000Z"), repairs, events: [], estimates: [], qaInspections: [], partRequests: [], debts: [], warrantyClaims: [] });
  it("dates a delivery at 01:00 Baghdad on 1 October into October, not September", () => {
    const late = repair("late", { status: "delivered", deliveredAt: "2026-09-30T22:00:00.000Z", completedDate: "2026-09-20" });
    expect(runSep([late]).counts.delivered).toBe(0);
  });
  it("dates a delivery at 00:30 Baghdad on 1 September into September, not August", () => {
    const early = repair("early", { status: "delivered", deliveredAt: "2026-08-31T21:30:00.000Z", completedDate: "2026-09-01" });
    expect(runSep([early]).counts.delivered).toBe(1);
  });
  it("builds the report range from Baghdad midnight to the end of the last Baghdad day", () => {
    const range = validateAnalyticsRange("2026-09-01", "2026-09-30");
    expect(range.start.toISOString()).toBe("2026-08-31T21:00:00.000Z");
    expect(range.end.toISOString()).toBe("2026-09-30T20:59:59.999Z");
  });
  it("derives an agreement's expected completion date from the Baghdad day", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-09-10T22:00:00.000Z")); // 01:00 on 11 September in Baghdad
      expect(agreementFields({ id: "a", repairHours: 24, defaultPriority: "normal" }).expectedCompletionDate).toBe("2026-09-12");
    } finally { vi.useRealTimers(); }
  });
});
