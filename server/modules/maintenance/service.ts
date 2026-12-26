import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Maintenance Service Layer
 * 
 * Business logic for internal and external maintenance operations.
 * Handles status transitions, cost tracking, and inventory updates.
 */
import { db, schema } from "../../db";
import { eq, and, desc, sql } from "drizzle-orm";
import { generateId } from "../shared/queryHelpers";
import { notFoundError, validationError } from "../shared/errors";
import { MAINTENANCE_STATUS } from "../shared/constants";

// ==================== TYPES ====================
interface MaintenanceContext {
  userId: string;
  storeId: string;
}

// ==================== SERVICE FUNCTIONS ====================

/**
 * List internal maintenance records for a store.
 */
export async function listMaintenance(storeId: string, status?: string) {
  const conditions: any[] = [eq(schema.maintenance.storeId, storeId)];
  if (status && status !== "all") {
    conditions.push(eq(schema.maintenance.status, status));
  }

  return db
    .select()
    .from(schema.maintenance)
    .where(and(...conditions))
    .orderBy(desc(schema.maintenance.createdAt));
}

/**
 * List external maintenance records for a store.
 */
export async function listExternalMaintenance(storeId: string, status?: string) {
  const conditions: any[] = [eq(schema.externalMaintenance.storeId, storeId)];
  if (status && status !== "all") {
    conditions.push(eq(schema.externalMaintenance.status, status));
  }

  return db
    .select()
    .from(schema.externalMaintenance)
    .where(and(...conditions))
    .orderBy(desc(schema.externalMaintenance.createdAt));
}

/**
 * Validate maintenance status transition.
 * Ensures only valid state changes are allowed.
 */
export function validateStatusTransition(
  currentStatus: string,
  newStatus: string
): boolean {
  const validTransitions: Record<string, string[]> = {
    pending: ["in_progress", "cancelled"],
    in_progress: ["completed", "cancelled"],
    completed: [], // Terminal state
    cancelled: [], // Terminal state
  };

  const allowed = validTransitions[currentStatus];
  if (!allowed) return false;
  return allowed.includes(newStatus);
}

/**
 * Update maintenance status with validation.
 * 
 * @throws validationError if transition is invalid
 */
export async function updateMaintenanceStatus(
  maintenanceId: string,
  storeId: string,
  newStatus: string
): Promise<{ success: boolean }> {
  const [record] = await db
    .select()
    .from(schema.maintenance)
    .where(and(eq(schema.maintenance.id, maintenanceId), eq(schema.maintenance.storeId, storeId)));

  if (!record) {
    throw notFoundError("سجل الصيانة");
  }

  if (!validateStatusTransition(record.status, newStatus)) {
    throw validationError(
      `لا يمكن تغيير الحالة من "${record.status}" إلى "${newStatus}"`
    );
  }

  const updateData: Record<string, any> = { status: newStatus };
  if (newStatus === "completed") {
    updateData.completedAt = new Date();
  }

  await db
    .update(schema.maintenance)
    .set(updateData)
    .where(eq(schema.maintenance.id, maintenanceId));

  return { success: true };
}
