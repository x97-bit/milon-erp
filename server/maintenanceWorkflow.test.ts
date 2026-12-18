import { describe, expect, it } from "vitest";
import { assertMaintenanceTransition } from "./maintenanceWorkflow";

describe("maintenance workflow state machine", () => {
  it("allows documented internal transitions", () => {
    expect(() => assertMaintenanceTransition("internal", "pending", "in_progress")).not.toThrow();
    expect(() => assertMaintenanceTransition("internal", "in_progress", "completed")).not.toThrow();
    expect(() => assertMaintenanceTransition("internal", "pending", "cancelled")).not.toThrow();
  });

  it("rejects internal completion before work starts and any transition after completion", () => {
    expect(() => assertMaintenanceTransition("internal", "pending", "completed")).toThrow(/غير مسموح/);
    expect(() => assertMaintenanceTransition("internal", "completed", "in_progress")).toThrow(/غير مسموح/);
  });

  it("allows staged external transitions and delivery only after completion", () => {
    expect(() => assertMaintenanceTransition("external", "received", "in_progress")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "in_progress", "waiting_for_parts")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "waiting_for_parts", "in_progress")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "in_progress", "awaiting_approval")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "awaiting_approval", "in_progress")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "awaiting_approval", "waiting_for_parts")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "awaiting_approval", "received")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "in_progress", "qa_pending")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "qa_pending", "completed")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "in_progress", "completed")).toThrow(/غير مسموح/);
    expect(() => assertMaintenanceTransition("external", "completed", "delivered")).not.toThrow();
    expect(() => assertMaintenanceTransition("external", "received", "delivered")).toThrow(/غير مسموح/);
    expect(() => assertMaintenanceTransition("external", "delivered", "cancelled")).toThrow(/غير مسموح/);
  });
});
