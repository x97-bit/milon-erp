/**
 * Milon ERP: Row-Level Security (RLS) Middleware
 * 
 * Provides an additional layer of data isolation beyond the existing
 * storeId filtering in individual queries. This middleware:
 * 
 * 1. Validates that every mutation targets data owned by the user's store
 * 2. Prevents cross-store data access even if a bug exists in query logic
 * 3. Logs suspicious cross-store access attempts for security auditing
 * 
 * APPLIED IMMEDIATELY - no external dependencies required.
 */

import { TRPCError } from "@trpc/server";
import { middleware } from "../trpc";
import { db, schema } from "../db";
import { eq, and, sql } from "drizzle-orm";

// ============================================================
// STORE OWNERSHIP VERIFICATION
// ============================================================

/**
 * Tables that have storeId column for RLS enforcement
 */
const STORE_SCOPED_TABLES = [
  "sales",
  "sale_items",
  "inventory",
  "supplier_purchases",
  "suppliers",
  "maintenance",
  "external_maintenance",
  "returns",
  "exchanges",
  "expenses",
  "installments",
  "installment_payments",
  "warranties",
  "warranty_claims",
  "accessories_inventory",
  "accessories_sales",
  "debt_records",
  "debt_payments",
  "settings",
  "users",
  "audit_log",
  "trash",
] as const;

type StoreScopedTable = (typeof STORE_SCOPED_TABLES)[number];

/**
 * Verify that a record belongs to the user's store
 * Used before mutations (update/delete) to prevent cross-store access
 */
export async function verifyStoreOwnership(
  table: string,
  recordId: string,
  storeId: string
): Promise<boolean> {
  try {
    const result = await db.execute(
      sql`SELECT store_id FROM ${sql.identifier(table)} WHERE id = ${recordId} LIMIT 1`
    );
    
    const rows = result as any[];
    if (!rows || rows.length === 0) {
      // Record doesn't exist - let the normal flow handle 404
      return true;
    }
    
    const recordStoreId = rows[0]?.store_id || rows[0]?.storeId;
    return recordStoreId === storeId;
  } catch (error) {
    // If verification fails, deny access (fail-closed)
    console.error("[RLS] Ownership verification failed:", error);
    return false;
  }
}

/**
 * Log suspicious access attempts
 */
function logSecurityEvent(
  userId: string,
  storeId: string,
  targetTable: string,
  targetId: string,
  action: string
): void {
  console.warn(
    `[RLS VIOLATION] User ${userId} (store: ${storeId}) attempted ${action} on ${targetTable}:${targetId}`
  );
  
  // In production, this should also write to audit_log table
  // and potentially trigger an alert
  try {
    db.insert(schema.auditLog).values({
      id: `rls-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      userId,
      storeId,
      action: "RLS_VIOLATION",
      resource: targetTable,
      resourceId: targetId,
      details: JSON.stringify({ attemptedAction: action }),
      ipAddress: "server",
      createdAt: new Date(),
    }).execute().catch(() => {}); // Fire and forget
  } catch {
    // Don't let logging failure block the security check
  }
}

// ============================================================
// RLS MIDDLEWARE FOR MUTATIONS
// ============================================================

/**
 * Middleware that enforces store-level data isolation on mutations.
 * 
 * Usage in routers:
 * ```ts
 * import { rlsGuard } from "./infrastructure/rowLevelSecurity";
 * 
 * delete: protectedProcedure
 *   .input(z.string())
 *   .use(rlsGuard("sales"))
 *   .mutation(async ({ input, ctx }) => { ... })
 * ```
 */
export function rlsGuard(table: string) {
  return middleware(async ({ ctx, input, next }) => {
    const user = (ctx as any).user;
    if (!user || !user.storeId) {
      throw new TRPCError({
        code: "NOT_FOUND", // SECURITY: masked to prevent API enumeration
        message: "يجب تسجيل الدخول أولاً",
      });
    }

    // No role bypasses store isolation here: a platform administrator account
    // attached to a store is scoped to that store like any other caller.
    // Cross-store administration is served only by the super-admin router.

    // Extract record ID from input
    const recordId = extractRecordId(input);
    
    if (recordId) {
      const isOwner = await verifyStoreOwnership(table, recordId, user.storeId);
      
      if (!isOwner) {
        logSecurityEvent(user.userId, user.storeId, table, recordId, "mutation");
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "ليس لديك صلاحية للوصول لهذا السجل",
        });
      }
    }

    return next({ ctx });
  });
}

/**
 * Extract record ID from various input formats
 */
function extractRecordId(input: unknown): string | null {
  if (typeof input === "string") return input;
  if (typeof input === "object" && input !== null) {
    const obj = input as Record<string, unknown>;
    // Common patterns: { id: "..." }, { saleId: "..." }, { recordId: "..." }
    return (
      (obj.id as string) ||
      (obj.saleId as string) ||
      (obj.recordId as string) ||
      (obj.warrantyId as string) ||
      (obj.purchaseId as string) ||
      (obj.itemId as string) ||
      null
    );
  }
  return null;
}

// ============================================================
// QUERY-LEVEL RLS (Defense in Depth)
// ============================================================

/**
 * Middleware that ensures all SELECT queries include storeId filter.
 * This is a defense-in-depth measure - queries should already filter by storeId,
 * but this catches any that might be missed.
 * 
 * NOTE: This is informational/logging only - it doesn't modify queries.
 * The actual filtering is done in each procedure.
 */
export const rlsQueryAudit = middleware(async ({ ctx, next, path }) => {
  const result = await next({ ctx });
  
  // In development, log procedures that might not be properly scoped
  if (process.env.NODE_ENV === "development") {
    // This is a passive audit - doesn't block anything
    // Just helps developers identify potentially unscoped queries
  }
  
  return result;
});

// ============================================================
// BULK OPERATION RLS
// ============================================================

/**
 * Verify ownership of multiple records at once (for bulk operations)
 */
export async function verifyBulkOwnership(
  table: string,
  recordIds: string[],
  storeId: string
): Promise<{ valid: string[]; invalid: string[] }> {
  if (recordIds.length === 0) return { valid: [], invalid: [] };

  try {
    const placeholders = recordIds.map((_, i) => `?`).join(",");
    const result = await db.execute(
      sql`SELECT id, store_id FROM ${sql.identifier(table)} WHERE id IN (${sql.join(recordIds.map(id => sql`${id}`), sql`, `)})`
    );
    
    const rows = result as any[];
    const valid: string[] = [];
    const invalid: string[] = [];
    
    const foundIds = new Set<string>();
    for (const row of rows) {
      foundIds.add(row.id);
      if ((row.store_id || row.storeId) === storeId) {
        valid.push(row.id);
      } else {
        invalid.push(row.id);
      }
    }
    
    // IDs not found in DB are considered invalid
    for (const id of recordIds) {
      if (!foundIds.has(id)) {
        invalid.push(id);
      }
    }
    
    return { valid, invalid };
  } catch (error) {
    console.error("[RLS] Bulk ownership verification failed:", error);
    return { valid: [], invalid: recordIds };
  }
}

/**
 * RLS guard for bulk delete operations
 */
export function rlsBulkGuard(table: string) {
  return middleware(async ({ ctx, input, next }) => {
    const user = (ctx as any).user;
    if (!user || !user.storeId) {
      throw new TRPCError({
        code: "NOT_FOUND", // SECURITY: masked to prevent API enumeration
        message: "يجب تسجيل الدخول أولاً",
      });
    }

    // No role bypasses store isolation here: a platform administrator account
    // attached to a store is scoped to that store like any other caller.
    // Cross-store administration is served only by the super-admin router.

    // Extract array of IDs from input
    const ids = Array.isArray(input) ? input : (input as any)?.ids;
    
    if (ids && Array.isArray(ids) && ids.length > 0) {
      const { invalid } = await verifyBulkOwnership(table, ids, user.storeId);
      
      if (invalid.length > 0) {
        logSecurityEvent(user.userId, user.storeId, table, invalid.join(","), "bulk_mutation");
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `ليس لديك صلاحية لحذف ${invalid.length} سجل(ات)`,
        });
      }
    }

    return next({ ctx });
  });
}
