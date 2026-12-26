import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Audit Logging Service
 * 
 * Centralized audit logging for all security-sensitive operations.
 * Every mutation that modifies data should log through this service.
 * 
 * Features:
 * - Structured logging with resource/action/details
 * - Store-scoped audit trails
 * - Non-blocking (fire-and-forget for performance)
 */
import { db, schema } from "../../db";
import { eq, and, desc, gte, sql } from "drizzle-orm";
import { generateId } from "../shared/queryHelpers";

// ==================== TYPES ====================
export interface AuditLogEntry {
  userId: string;
  storeId: string;
  action: string;
  resource: string;
  resourceId?: string;
  details?: Record<string, unknown> | string;
  ipAddress?: string;
}

// ==================== SERVICE FUNCTIONS ====================

/**
 * Log an audit event. Non-blocking - errors are caught and logged to console.
 * This ensures audit logging never blocks the main operation.
 * 
 * @param entry - The audit log entry to record
 */
export async function logAuditEvent(entry: AuditLogEntry): Promise<void> {
  try {
    await db.insert(schema.auditLog).values({
      id: generateId(),
      userId: entry.userId,
      storeId: entry.storeId,
      action: entry.action,
      resource: entry.resource,
      resourceId: entry.resourceId || null,
      details: typeof entry.details === "object"
        ? JSON.stringify(entry.details)
        : entry.details || null,
      ipAddress: entry.ipAddress || "unknown",
      createdAt: new Date(),
    });
  } catch (error) {
    // Never let audit logging failure break the main operation
    console.error("[AUDIT] Failed to log event:", error);
  }
}

/**
 * Query audit logs for a store with pagination and filtering.
 */
export async function queryAuditLogs(
  storeId: string,
  options: {
    limit?: number;
    offset?: number;
    action?: string;
    resource?: string;
    userId?: string;
    fromDate?: Date;
  } = {}
) {
  const { limit = 50, offset = 0, action, resource, userId, fromDate } = options;

  const conditions: any[] = [eq(schema.auditLog.storeId, storeId)];

  if (action) conditions.push(eq(schema.auditLog.action, action));
  if (resource) conditions.push(eq(schema.auditLog.resource, resource));
  if (userId) conditions.push(eq(schema.auditLog.userId, userId));
  if (fromDate) conditions.push(gte(schema.auditLog.createdAt, fromDate));

  const logs = await db
    .select()
    .from(schema.auditLog)
    .where(and(...conditions))
    .orderBy(desc(schema.auditLog.createdAt))
    .limit(limit)
    .offset(offset);

  return logs;
}

/**
 * Get audit log statistics for a store.
 */
export async function getAuditStats(storeId: string) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [totalCount, todayCount, weekCount] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.storeId, storeId)),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), gte(schema.auditLog.createdAt, today))),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), gte(schema.auditLog.createdAt, weekAgo))),
  ]);

  // Get top actions this week
  const topActions = await db
    .select({
      action: schema.auditLog.action,
      count: sql<number>`COUNT(*)`,
    })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.storeId, storeId), gte(schema.auditLog.createdAt, weekAgo)))
    .groupBy(schema.auditLog.action)
    .orderBy(desc(sql`COUNT(*)`))
    .limit(5);

  return {
    total: totalCount[0]?.count || 0,
    today: todayCount[0]?.count || 0,
    thisWeek: weekCount[0]?.count || 0,
    topActions,
  };
}

/**
 * Get distinct resources from audit logs for a store.
 */
export async function getAuditResources(storeId: string): Promise<string[]> {
  const resources = await db
    .selectDistinct({ resource: schema.auditLog.resource })
    .from(schema.auditLog)
    .where(
      and(
        eq(schema.auditLog.storeId, storeId),
        sql`${schema.auditLog.resource} IS NOT NULL`
      )
    )
    .orderBy(schema.auditLog.resource);

  return resources.map((r) => r.resource).filter(Boolean) as string[];
}
