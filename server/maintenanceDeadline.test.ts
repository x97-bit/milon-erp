import { describe, expect, it } from "vitest";
import { getMaintenanceDeadlineState } from "../client/src/lib/maintenanceDeadline";

describe("maintenance deadline operational window", () => {
  it("distinguishes overdue, today, and an approaching deadline according to the selected window", () => {
    const today = "2026-09-03";
    expect(getMaintenanceDeadlineState("2026-09-02", "received", today, 2)).toBe("overdue");
    expect(getMaintenanceDeadlineState("2026-09-03", "in_progress", today, 2)).toBe("today");
    expect(getMaintenanceDeadlineState("2026-09-05", "received", today, 1)).toBeNull();
    expect(getMaintenanceDeadlineState("2026-09-05", "received", today, 2)).toBe("approaching");
    expect(getMaintenanceDeadlineState("2026-09-04", "completed", today, 5)).toBeNull();
  });
});
