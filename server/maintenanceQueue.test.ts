import { describe, expect, it, vi } from "vitest";
import { assignMaintenanceTechnician, pauseMaintenanceWork, resumeMaintenanceWork, setMaintenancePriority } from "./maintenanceQueue";

function executorWithSelects(rows: any[][]) {
  const updates: any[] = [];
  const inserts: any[] = [];
  const executor: any = {
    select: vi.fn(() => ({ from: () => ({ where: () => ({ limit: async () => rows.shift() || [] }) }) })),
    update: vi.fn(() => ({ set: (values: any) => ({ where: async () => { updates.push(values); } }) })),
    insert: vi.fn(() => ({ values: async (values: any) => { inserts.push(values); } })),
  };
  return { executor, updates, inserts };
}

describe("maintenance queue operations", () => {
  it("assigns an active same-store HR employee with an immutable name snapshot and event", async () => {
    const { executor, updates, inserts } = executorWithSelects([
      [{ id: "m-1", status: "in_progress", priority: "normal", assignedTechnicianEmployeeId: "old", assignedTechnicianNameSnapshot: "الفني السابق" }],
      [{ id: "tech-2", name: "حسن الفني", jobTitle: "فني أجهزة", status: "active", isArchived: false }],
    ]);
    await assignMaintenanceTechnician(executor, { type: "internal", storeId: "store-1", maintenanceId: "m-1", technicianEmployeeId: "tech-2", reason: "توزيع الحمل", actor: { userId: "owner", employeeId: "manager" } });
    expect(updates[0]).toMatchObject({ assignedTechnicianEmployeeId: "tech-2", assignedTechnicianNameSnapshot: "حسن الفني", technicianName: "حسن الفني" });
    expect(inserts[0]).toMatchObject({ eventType: "technician_reassigned", maintenanceId: "m-1", performedByEmployeeId: "manager" });
    expect(JSON.parse(inserts[0].metadata)).toMatchObject({ previousTechnicianEmployeeId: "old", technicianEmployeeId: "tech-2", technicianNameSnapshot: "حسن الفني" });
  });

  it("rejects assignment when no active employee exists in the current store", async () => {
    const { executor } = executorWithSelects([[{ id: "m-1", status: "pending" }], []]);
    await expect(assignMaintenanceTechnician(executor, { type: "internal", storeId: "store-1", maintenanceId: "m-1", technicianEmployeeId: "foreign", actor: { userId: "owner" } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("records priority changes and pause/resume duration as immutable events", async () => {
    const priority = executorWithSelects([[{ id: "e-1", status: "in_progress", priority: "normal" }]]);
    await setMaintenancePriority(priority.executor, { type: "external", storeId: "store-1", maintenanceId: "e-1", priority: "urgent", reason: "زبون مسافر", actor: { userId: "u-1" } });
    expect(priority.updates[0]).toEqual({ priority: "urgent" });
    expect(priority.inserts[0].eventType).toBe("priority_changed");

    const pauseAt = new Date("2026-09-07T09:00:00Z");
    const pause = executorWithSelects([[{ id: "e-1", status: "in_progress", pausedAt: null }]]);
    await pauseMaintenanceWork(pause.executor, { type: "external", storeId: "store-1", maintenanceId: "e-1", reason: "بانتظار قطعة", actor: { userId: "u-1" }, now: pauseAt });
    expect(pause.updates[0]).toEqual({ pausedAt: pauseAt });
    expect(pause.inserts[0].eventType).toBe("work_paused");

    const resumeAt = new Date("2026-09-07T09:45:00Z");
    const resume = executorWithSelects([[{ id: "e-1", status: "in_progress", pausedAt: pauseAt, totalPausedMinutes: 15 }]]);
    expect(await resumeMaintenanceWork(resume.executor, { type: "external", storeId: "store-1", maintenanceId: "e-1", actor: { userId: "u-1" }, now: resumeAt })).toBe(60);
    expect(resume.updates[0]).toEqual({ pausedAt: null, totalPausedMinutes: 60 });
    expect(resume.inserts[0].eventType).toBe("work_resumed");
  });
});
