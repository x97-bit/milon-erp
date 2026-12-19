import { describe, expect, it } from "vitest";
import { buildExternalMaintenanceQueueSummary } from "./maintenanceQueueSummary";

describe("external maintenance queue summary", () => {
  it("maps every operational stage and calculates active work only", () => {
    const result = buildExternalMaintenanceQueueSummary([
      { status: "received", count: 2 },
      { status: "in_progress", count: 3 },
      { status: "waiting_for_parts", count: 4 },
      { status: "awaiting_approval", count: 5 },
      { status: "qa_pending", count: 6 },
      { status: "completed", count: 7 },
      { status: "delivered", count: 20 },
      { status: "cancelled", count: 30 },
    ]);
    expect(result).toEqual({ received: 2, inProgress: 3, waitingForParts: 4, awaitingApproval: 5, qaPending: 6, completed: 7, delivered: 20, cancelled: 30, active: 27 });
  });

  it("adds duplicate grouped rows defensively and accepts database numeric strings", () => {
    const result = buildExternalMaintenanceQueueSummary([
      { status: "received", count: "2" },
      { status: "received", count: 3 },
      { status: "qa_pending", count: "4" },
    ]);
    expect(result.received).toBe(5);
    expect(result.qaPending).toBe(4);
    expect(result.active).toBe(9);
  });

  it("ignores unknown, negative, and non-numeric rows", () => {
    const result = buildExternalMaintenanceQueueSummary([
      { status: "unknown", count: 99 },
      { status: "received", count: -3 },
      { status: "in_progress", count: "not-a-number" },
    ]);
    expect(result.active).toBe(0);
  });
});
