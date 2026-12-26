import { TRPCError } from "@trpc/server";
import { nanoid } from "nanoid";
import { schema } from "./db";

export type MaintenanceType = "internal" | "external";
export type InternalMaintenanceStatus = "pending" | "in_progress" | "completed" | "cancelled";
export type ExternalMaintenanceStatus = "received" | "in_progress" | "waiting_for_parts" | "awaiting_approval" | "qa_pending" | "completed" | "delivered" | "cancelled";

const allowedTransitions: Record<MaintenanceType, Record<string, readonly string[]>> = {
  internal: {
    pending: ["in_progress", "cancelled"],
    in_progress: ["completed", "cancelled"],
    completed: [],
    cancelled: [],
  },
  external: {
    received: ["in_progress", "cancelled"],
    in_progress: ["waiting_for_parts", "awaiting_approval", "qa_pending", "cancelled"],
    waiting_for_parts: ["in_progress", "cancelled"],
    awaiting_approval: ["received", "in_progress", "waiting_for_parts", "cancelled"],
    qa_pending: ["in_progress", "completed", "cancelled"],
    completed: ["delivered", "cancelled"],
    delivered: [],
    cancelled: [],
  },
};

export function assertMaintenanceTransition(type: MaintenanceType, fromStatus: string, toStatus: string) {
  if (fromStatus === toStatus) return;
  const allowed = allowedTransitions[type][fromStatus];
  if (!allowed || !allowed.includes(toStatus)) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `انتقال حالة الصيانة غير مسموح: ${fromStatus} ← ${toStatus}`,
    });
  }
}

type MaintenanceEventInput = {
  id?: string;
  storeId: string;
  maintenanceType: MaintenanceType;
  maintenanceId: string;
  eventType: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
  performedByUserId?: string | null;
  performedByEmployeeId?: string | null;
};

export async function appendMaintenanceEvent(executor: any, input: MaintenanceEventInput) {
  await executor.insert(schema.maintenanceEvents).values({
    id: input.id ?? nanoid(),
    storeId: input.storeId,
    maintenanceType: input.maintenanceType,
    maintenanceId: input.maintenanceId,
    eventType: input.eventType,
    fromStatus: input.fromStatus || null,
    toStatus: input.toStatus || null,
    reason: input.reason?.trim() || null,
    metadata: input.metadata ? JSON.stringify(input.metadata) : null,
    performedByUserId: input.performedByUserId || null,
    performedByEmployeeId: input.performedByEmployeeId || null,
  });
}

export const INTERNAL_MAINTENANCE_STATUSES = ["pending", "in_progress", "completed", "cancelled"] as const;
export const EXTERNAL_MAINTENANCE_STATUSES = ["received", "in_progress", "waiting_for_parts", "awaiting_approval", "qa_pending", "completed", "delivered", "cancelled"] as const;
