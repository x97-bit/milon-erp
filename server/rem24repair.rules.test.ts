import { describe, it, expect } from "vitest";
import { maintenanceDeliveryPlan, persistedDeliveryResult, serviceDepositTotal, technicianBalance } from "./maintenanceFinancialRules";
import { internalMaintenanceDisplayCosts, internalMaintenanceCompletionCosts } from "./internalMaintenanceCompletionCost";
import { buildMaintenanceAnalytics } from "./maintenanceAnalytics";
const event = (eventType: string, metadata: any, id = eventType) => ({ id, eventType, metadata: JSON.stringify(metadata) });
const paid = (amountIqd: number, id: string) => event("technician_payment", { amountIqd, paymentMethod: "cash", cashTransactionId: "c1", journalEntryId: "j1" }, id);
const obligation = event("technician_obligation", { amountIqd: 15000, beneficiaryId: "tech1", sourceCostRecognized: true });
describe("rem24 repair financial rules", () => {
  it("preserves 45000 collection and 30000 deposit on replay; missing receipt fails closed", () => {
    const record = { chargeAmount: 75000, paymentMethod: "cash" };
    const receipt = event("delivered", { amount: 45000, depositApplied: 30000, originalChargeAmount: 75000, paymentMethod: "cash", cashTransactionId: "c1", journalEntryId: "j1" });
    expect(persistedDeliveryResult(record, receipt)).toMatchObject({ amountCollected: 45000, depositApplied: 30000, alreadyDelivered: true });
    expect(() => persistedDeliveryResult(record, null)).toThrow("مفقود");
    expect(() => persistedDeliveryResult({ ...record, paymentMethod: "credit" }, receipt)).toThrow("متصالحة");
  });
  it("supports cash+card+credit without treating debt as cash", () => {
    expect(maintenanceDeliveryPlan(75000, 30000, [{ paymentMethod: "cash", amountIqd: 10000 }, { paymentMethod: "card", amountIqd: 5000, paymentReference: "bank-1" }])).toMatchObject({ amountCollected: 15000, creditAmount: 30000, depositApplied: 30000 });
    expect(maintenanceDeliveryPlan(75000, 30000, undefined, "credit")).toMatchObject({ amountCollected: 0, creditAmount: 45000 });
    expect(maintenanceDeliveryPlan(75000, 75000)).toMatchObject({ amountCollected: 0, creditAmount: 0 });
    expect(() => maintenanceDeliveryPlan(75000, 76000)).toThrow();
    expect(() => maintenanceDeliveryPlan(75000, 30000, [{ paymentMethod: "cash", amountIqd: 46000 }])).toThrow();
    expect(() => maintenanceDeliveryPlan(75000, 0, [{ paymentMethod: "cash", amountIqd: 1 }, { paymentMethod: "cash", amountIqd: 1 }])).toThrow();
  });
  it("tracks partial and full technician settlement plus reversal without a second source cost", () => {
    expect(technicianBalance([obligation])).toMatchObject({ paidIqd: 0, outstandingIqd: 15000 });
    expect(technicianBalance([obligation, paid(5000, "p1")])).toMatchObject({ paidIqd: 5000, outstandingIqd: 10000 });
    expect(technicianBalance([obligation, paid(5000, "p1"), paid(10000, "p2")])).toMatchObject({ paidIqd: 15000, outstandingIqd: 0 });
    expect(technicianBalance([obligation, paid(15000, "p1"), event("technician_payment_reversal", { paymentEventId: "p1" })])).toMatchObject({ paidIqd: 0, outstandingIqd: 15000 });
    expect(() => technicianBalance([obligation, paid(15001, "p1")])).toThrow();
    expect(() => technicianBalance([obligation, obligation])).toThrow();
  });
  it("accepts documented deposit and refund but rejects unproven payment events", () => {
    const deposit = event("service_deposit", { version: 1, amountIqd: 30000, paymentMethod: "cash", cashTransactionId: "c1", journalEntryId: "j1" });
    const refund = event("service_deposit_refund", { version: 1, amountIqd: 10000, paymentMethod: "cash", cashTransactionId: "c2", journalEntryId: "j2" });
    expect(serviceDepositTotal([deposit, refund])).toBe(20000);
    expect(() => serviceDepositTotal([refund])).toThrow();
    expect(() => serviceDepositTotal([event("service_deposit", { version: 1, amountIqd: 30000, paymentMethod: "cash" })])).toThrow();
  });
  it.each(["cancelled", "received", "qa_pending"])("excludes %s from earned revenue and financial completion cohort", status => {
    const result = buildMaintenanceAnalytics({ startDate: "2026-12-01", endDate: "2026-12-31", now: new Date("2026-12-24T10:00:00Z"), repairs: [{ id: "r1", status, receivedDate: "2026-12-01", createdAt: "2026-12-01", completedDate: "2026-12-20", chargeAmount: 75000, partsCost: 20000, laborCost: 15000 }], events: [], estimates: [], qaInspections: [], partRequests: [], debts: [], warrantyClaims: [] });
    expect(result.profitability.earnedRevenue).toBe(0); expect(result.profitability.operatingProfit).toBe(0); expect(result.counts.completed).toBe(0); expect(result.counts.historicalCompleted).toBe(1);
  });
  it.each(["completed", "delivered"])("recognizes %s once with profit 40000", status => {
    const result = buildMaintenanceAnalytics({ startDate: "2026-12-01", endDate: "2026-12-31", now: new Date("2026-12-24T10:00:00Z"), repairs: [{ id: "r1", status, receivedDate: "2026-12-01", createdAt: "2026-12-01", completedDate: "2026-12-20", chargeAmount: 75000, partsCost: 20000, laborCost: 15000 }], events: [], estimates: [], qaInspections: [], partRequests: [], debts: [], warrantyClaims: [] });
    expect(result.profitability.earnedRevenue).toBe(75000); expect(result.profitability.operatingProfit).toBe(40000);
  });
  it("projects repeated device cycles on accumulated inventory and never re-adds completed cost", () => {
    let inventory = { totalCostDinar: 200000, maintenanceCostDinar: 0, partsCost: 0, laborCost: 0 };
    for (let cycle = 1; cycle <= 3; cycle++) {
      const expected = 200000 + cycle * 35000;
      expect(internalMaintenanceDisplayCosts(inventory, "in_progress", 200000, 35000).totalDeviceCostDinar).toBe(expected);
      inventory = internalMaintenanceCompletionCosts(inventory, { laborCostDinar: 15000, partsCostDinar: 20000, totalMaintenanceCostDinar: 35000 });
      expect(internalMaintenanceDisplayCosts(inventory, "completed", 200000, 35000).totalDeviceCostDinar).toBe(expected);
      expect(internalMaintenanceDisplayCosts(inventory, "cancelled", 200000, 35000).totalDeviceCostDinar).toBe(expected);
    }
    expect(internalMaintenanceDisplayCosts(undefined, "pending", 200000, 35000).totalDeviceCostDinar).toBe(235000);
    expect(75000 - 15000).toBe(60000);
  });
});
