import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { schema } from "./db";
import { calculateElapsedMinutes, resolveActiveMaintenanceTechnician, type MaintenancePriority } from "./maintenanceAssignment";
import { appendMaintenanceEvent, type MaintenanceType } from "./maintenanceWorkflow";

type Actor = { userId: string; employeeId?: string | null };

async function getQueueRecord(tx: any, type: MaintenanceType, storeId: string, id: string) {
  const table = type === "internal" ? schema.maintenance : schema.externalMaintenance;
  const [record] = await tx.select().from(table).where(and(eq(table.id, id), eq(table.storeId, storeId))).limit(1);
  if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الصيانة غير موجود في متجرك" });
  return { table, record };
}

function assertQueueRecordActive(type: MaintenanceType, status: string) {
  const terminal = type === "internal" ? ["completed", "cancelled"] : ["completed", "delivered", "cancelled"];
  if (terminal.includes(status)) {
    throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تعديل طابور صيانة مكتملة أو ملغاة" });
  }
}

export async function assignMaintenanceTechnician(tx: any, input: {
  type: MaintenanceType;
  storeId: string;
  maintenanceId: string;
  technicianEmployeeId: string;
  reason?: string | null;
  actor: Actor;
}) {
  const { table, record } = await getQueueRecord(tx, input.type, input.storeId, input.maintenanceId);
  assertQueueRecordActive(input.type, record.status);
  const technician = await resolveActiveMaintenanceTechnician(tx, input.storeId, input.technicianEmployeeId);
  await tx.update(table).set({
    assignedTechnicianEmployeeId: technician.id,
    assignedTechnicianNameSnapshot: technician.name,
    technicianName: technician.name,
  }).where(and(eq(table.id, input.maintenanceId), eq(table.storeId, input.storeId)));
  await appendMaintenanceEvent(tx, {
    storeId: input.storeId,
    maintenanceType: input.type,
    maintenanceId: input.maintenanceId,
    eventType: record.assignedTechnicianEmployeeId ? "technician_reassigned" : "technician_assigned",
    fromStatus: record.status,
    toStatus: record.status,
    reason: input.reason,
    metadata: {
      previousTechnicianEmployeeId: record.assignedTechnicianEmployeeId || null,
      previousTechnicianName: record.assignedTechnicianNameSnapshot || record.technicianName || null,
      technicianEmployeeId: technician.id,
      technicianNameSnapshot: technician.name,
      jobTitle: technician.jobTitle || null,
    },
    performedByUserId: input.actor.userId,
    performedByEmployeeId: input.actor.employeeId,
  });
  return technician;
}

export async function setMaintenancePriority(tx: any, input: {
  type: MaintenanceType;
  storeId: string;
  maintenanceId: string;
  priority: MaintenancePriority;
  reason?: string | null;
  actor: Actor;
}) {
  const { table, record } = await getQueueRecord(tx, input.type, input.storeId, input.maintenanceId);
  assertQueueRecordActive(input.type, record.status);
  await tx.update(table).set({ priority: input.priority }).where(and(eq(table.id, input.maintenanceId), eq(table.storeId, input.storeId)));
  await appendMaintenanceEvent(tx, {
    storeId: input.storeId,
    maintenanceType: input.type,
    maintenanceId: input.maintenanceId,
    eventType: "priority_changed",
    fromStatus: record.status,
    toStatus: record.status,
    reason: input.reason,
    metadata: { previousPriority: record.priority || "normal", priority: input.priority },
    performedByUserId: input.actor.userId,
    performedByEmployeeId: input.actor.employeeId,
  });
}

export async function pauseMaintenanceWork(tx: any, input: {
  type: MaintenanceType;
  storeId: string;
  maintenanceId: string;
  reason: string;
  actor: Actor;
  now?: Date;
}) {
  const { table, record } = await getQueueRecord(tx, input.type, input.storeId, input.maintenanceId);
  if (record.status !== "in_progress") throw new TRPCError({ code: "CONFLICT", message: "يمكن إيقاف الوقت مؤقتاً أثناء العمل فقط" });
  if (record.pausedAt) throw new TRPCError({ code: "CONFLICT", message: "وقت الصيانة متوقف مؤقتاً بالفعل" });
  const now = input.now || new Date();
  await tx.update(table).set({ pausedAt: now }).where(and(eq(table.id, input.maintenanceId), eq(table.storeId, input.storeId)));
  await appendMaintenanceEvent(tx, {
    storeId: input.storeId, maintenanceType: input.type, maintenanceId: input.maintenanceId,
    eventType: "work_paused", fromStatus: record.status, toStatus: record.status,
    reason: input.reason, metadata: { pausedAt: now.toISOString() },
    performedByUserId: input.actor.userId, performedByEmployeeId: input.actor.employeeId,
  });
}

export async function resumeMaintenanceWork(tx: any, input: {
  type: MaintenanceType;
  storeId: string;
  maintenanceId: string;
  reason?: string | null;
  actor: Actor;
  now?: Date;
}) {
  const { table, record } = await getQueueRecord(tx, input.type, input.storeId, input.maintenanceId);
  if (record.status !== "in_progress") throw new TRPCError({ code: "CONFLICT", message: "يمكن استئناف الوقت أثناء العمل فقط" });
  if (!record.pausedAt) throw new TRPCError({ code: "CONFLICT", message: "وقت الصيانة غير متوقف" });
  const now = input.now || new Date();
  const addedPausedMinutes = calculateElapsedMinutes(new Date(record.pausedAt), now);
  const totalPausedMinutes = Number(record.totalPausedMinutes || 0) + addedPausedMinutes;
  await tx.update(table).set({ pausedAt: null, totalPausedMinutes }).where(and(eq(table.id, input.maintenanceId), eq(table.storeId, input.storeId)));
  await appendMaintenanceEvent(tx, {
    storeId: input.storeId, maintenanceType: input.type, maintenanceId: input.maintenanceId,
    eventType: "work_resumed", fromStatus: record.status, toStatus: record.status,
    reason: input.reason, metadata: { resumedAt: now.toISOString(), addedPausedMinutes, totalPausedMinutes },
    performedByUserId: input.actor.userId, performedByEmployeeId: input.actor.employeeId,
  });
  return totalPausedMinutes;
}
