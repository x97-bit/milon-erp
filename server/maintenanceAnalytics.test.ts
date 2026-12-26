import { describe, expect, it } from "vitest";
import { buildMaintenanceAnalytics } from "./maintenanceAnalytics";

describe("maintenance analytics", () => {
  it("derives queue, stage, service, technician, and profitability metrics from source records", () => {
    const result = buildMaintenanceAnalytics({
      startDate: "2026-09-01",
      endDate: "2026-09-30",
      now: new Date("2026-09-10T12:00:00.000Z"),
      repairs: [
        { id: "r1", status: "delivered", customerName: "أحمد", deviceModel: "iPhone", receivedDate: "2026-09-01", expectedCompletionDate: "2026-09-04", completedDate: "2026-09-03", createdAt: "2026-09-01T08:00:00.000Z", startedAt: "2026-09-01T12:00:00.000Z", qaPassedAt: "2026-09-03T10:00:00.000Z", deliveredAt: "2026-09-04T10:00:00.000Z", assignedTechnicianEmployeeId: "tech-1", assignedTechnicianNameSnapshot: "حسن", completedByEmployeeId: "tech-1", chargeAmount: 120000, partsCost: 50000, laborCost: 20000, paymentMethod: "cash" },
        { id: "r2", status: "completed", customerName: "ليلى", deviceModel: "Galaxy", receivedDate: "2026-09-02", expectedCompletionDate: "2026-09-04", completedDate: "2026-09-06", createdAt: "2026-09-02T08:00:00.000Z", startedAt: "2026-09-02T10:00:00.000Z", qaPassedAt: "2026-09-06T08:00:00.000Z", assignedTechnicianEmployeeId: "tech-1", assignedTechnicianNameSnapshot: "حسن", completedByEmployeeId: "tech-1", chargeAmount: 80000, partsCost: 30000, laborCost: 10000 },
        { id: "r3", status: "awaiting_approval", customerName: "سارة", deviceModel: "Pixel", receivedDate: "2026-09-08", createdAt: "2026-09-08T08:00:00.000Z", chargeAmount: 0 },
      ],
      events: [
        { maintenanceId: "r1", eventType: "received", toStatus: "received", createdAt: "2026-09-01T08:00:00.000Z" },
        { maintenanceId: "r1", eventType: "diagnosis_recorded", toStatus: "in_progress", createdAt: "2026-09-01T10:00:00.000Z" },
        { maintenanceId: "r1", eventType: "estimate_sent", toStatus: "awaiting_approval", createdAt: "2026-09-01T10:30:00.000Z" },
        { maintenanceId: "r1", eventType: "estimate_approved", toStatus: "in_progress", createdAt: "2026-09-01T11:30:00.000Z" },
        { maintenanceId: "r1", eventType: "submitted_for_qa", toStatus: "qa_pending", createdAt: "2026-09-03T08:00:00.000Z" },
        { maintenanceId: "r1", eventType: "qa_passed", toStatus: "completed", createdAt: "2026-09-03T10:00:00.000Z" },
        { maintenanceId: "r1", eventType: "delivered", toStatus: "delivered", createdAt: "2026-09-04T10:00:00.000Z" },
        { maintenanceId: "r3", eventType: "estimate_sent", toStatus: "awaiting_approval", createdAt: "2026-09-09T12:00:00.000Z" },
      ],
      estimates: [
        { id: "e1", externalMaintenanceId: "r1", version: 1, status: "approved", totalAmount: 120000, partsTotal: 70000, laborTotal: 40000, otherTotal: 10000, discountAmount: 0, decidedAt: "2026-09-01T11:30:00.000Z", createdAt: "2026-09-01T10:00:00.000Z" },
        { id: "e2", externalMaintenanceId: "r2", version: 1, status: "approved", totalAmount: 80000, partsTotal: 35000, laborTotal: 35000, otherTotal: 10000, discountAmount: 0, decidedAt: "2026-09-02T11:00:00.000Z", createdAt: "2026-09-02T10:00:00.000Z" },
        { id: "e3", externalMaintenanceId: "r3", version: 1, status: "rejected", totalAmount: 90000, partsTotal: 40000, laborTotal: 50000, otherTotal: 0, discountAmount: 0, decidedAt: "2026-09-09T13:00:00.000Z", createdAt: "2026-09-09T12:00:00.000Z" },
      ],
      qaInspections: [
        { externalMaintenanceId: "r1", result: "passed", createdAt: "2026-09-03T10:00:00.000Z" },
        { externalMaintenanceId: "r2", result: "failed", createdAt: "2026-09-05T08:00:00.000Z" },
        { externalMaintenanceId: "r2", result: "passed", createdAt: "2026-09-06T08:00:00.000Z" },
      ],
      partRequests: [
        { externalMaintenanceId: "r2", depositAmount: 20000, depositRefundAmount: 5000, depositReceivedAt: "2026-09-03T08:00:00.000Z", depositRefundedAt: "2026-09-04T08:00:00.000Z" },
      ],
      debts: [],
      warrantyClaims: [
        { maintenanceId: "r2", status: "approved", resolution: null, costDinar: 0, claimDate: "2026-09-06", createdAt: "2026-09-06T08:00:00.000Z" },
        { maintenanceId: "r2", status: "resolved", resolution: "refunded", costDinar: 10000, claimDate: "2026-09-06", resolvedDate: "2026-09-07", createdAt: "2026-08-31T08:00:00.000Z" },
      ],
    });

    expect(result.counts).toEqual({ received: 3, completed: 2, historicalCompleted: 2, delivered: 1, active: 2 });
    expect(result.service.onTimeRate).toBe(50);
    expect(result.service.estimateAcceptanceRate).toBeCloseTo(66.7);
    expect(result.service.qaReworkRate).toBe(50);
    expect(result.service.warrantyComebackRate).toBe(100);
    expect(result.queue.total).toBe(2);
    expect(result.queue.oldest[0]).toMatchObject({ repairId: "r2", stage: "completed" });
    expect(result.stageDurations.find((stage) => stage.stage === "diagnosis")).toMatchObject({ averageHours: 2, sampleSize: 1 });
    expect(result.technicians[0]).toMatchObject({ employeeId: "tech-1", completed: 2, onTimeRate: 50, firstPassQaRate: 50 });
    expect(result.profitability).toMatchObject({ estimatedRevenue: 200000, earnedRevenue: 200000, estimateVariance: 0, quotedParts: 105000, actualPartsCost: 80000, partsMargin: 25000, quotedLabor: 75000, actualLaborCost: 30000, laborMargin: 45000, warrantyAlternativeCost: 10000, operatingProfit: 80000, currentNetDeposits: 15000, depositCollectionsInPeriod: 15000, deliveryCollectionsInPeriod: 120000, totalCollectionsInPeriod: 135000, currentOutstandingCollections: 65000 });
  });

  it("returns null rates instead of fabricated zero percentages when a denominator is absent", () => {
    const result = buildMaintenanceAnalytics({ startDate: "2026-09-01", endDate: "2026-09-30", now: new Date("2026-09-10T00:00:00.000Z"), repairs: [], events: [], estimates: [], qaInspections: [], partRequests: [], debts: [], warrantyClaims: [] });
    expect(result.service).toEqual(expect.objectContaining({ onTimeRate: null, estimateAcceptanceRate: null, qaReworkRate: null, warrantyComebackRate: null }));
    expect(result.stageDurations.every((stage) => stage.averageHours === null && stage.sampleSize === 0)).toBe(true);
    expect(result.profitability.operatingProfit).toBe(0);
  });

  it("keeps cancelled and reworked completions in history without recognizing their revenue or technician completions", () => {
    const result = buildMaintenanceAnalytics({
      startDate: "2026-09-01", endDate: "2026-09-30", now: new Date("2026-09-10T00:00:00.000Z"),
      repairs: [
        { id: "valid", status: "completed", receivedDate: "2026-09-01", completedDate: "2026-09-03", createdAt: "2026-09-01T00:00:00Z", chargeAmount: 50_000, partsCost: 10_000, laborCost: 5_000, completedByEmployeeId: "tech-a" },
        { id: "cancelled", status: "cancelled", receivedDate: "2026-09-01", completedDate: "2026-09-03", createdAt: "2026-09-01T00:00:00Z", chargeAmount: 90_000, partsCost: 20_000, laborCost: 5_000, completedByEmployeeId: "tech-a" },
        { id: "rework", status: "in_progress", receivedDate: "2026-09-01", completedDate: "2026-09-03", createdAt: "2026-09-01T00:00:00Z", chargeAmount: 80_000, partsCost: 30_000, laborCost: 5_000, completedByEmployeeId: "tech-a" },
      ],
      events: [], estimates: [], qaInspections: [], partRequests: [], debts: [], warrantyClaims: [],
    });
    expect(result.counts).toEqual({ received: 3, completed: 1, historicalCompleted: 3, delivered: 0, active: 2 });
    expect(result.profitability).toMatchObject({ earnedRevenue: 50_000, actualPartsCost: 10_000, actualLaborCost: 5_000, operatingProfit: 35_000, currentOutstandingCollections: 50_000 });
    expect(result.technicians).toHaveLength(1);
    expect(result.technicians[0]).toMatchObject({ employeeId: "tech-a", completed: 1 });
  });
});
