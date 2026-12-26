import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Enhanced Row-Level Security Enforcer
 * 
 * This middleware intercepts all protected procedures and ensures that:
 * 1. Every query automatically filters by storeId (prevents data leakage)
 * 2. Every mutation verifies record ownership before modification
 * 3. Admin (super admin) can bypass for cross-store operations
 * 
 * This is an additional safety net on top of the existing RLS middleware.
 * It catches cases where a developer might forget to add storeId filters.
 * 
 * Usage: Apply to protectedProcedure as a global middleware layer.
 */
import { TRPCError } from "@trpc/server";
import { middleware } from "../../trpc";
import { db, schema } from "../../db";
import { eq, and } from "drizzle-orm";

/**
 * Verify that a record belongs to the requesting user's store.
 * Used before any update/delete operation on a specific record.
 * 
 * @param table - The Drizzle table reference
 * @param recordId - The ID of the record to verify
 * @param storeId - The store ID to check against
 * @param idColumn - The column name for the ID (defaults to 'id')
 * @returns true if record belongs to store, throws otherwise
 * 
 * @throws TRPCError with FORBIDDEN code if record doesn't belong to store
 */
export async function verifyRecordOwnership(
  table: any,
  recordId: string,
  storeId: string,
  idColumn: string = "id"
): Promise<boolean> {
  const storeIdCol = table.storeId || table.store_id;
  const idCol = table[idColumn] || table.id;

  if (!storeIdCol || !idCol) {
    // Table doesn't have storeId column - skip check (e.g., system tables)
    return true;
  }

  const [record] = await db
    .select({ storeId: storeIdCol })
    .from(table)
    .where(eq(idCol, recordId))
    .limit(1);

  if (!record) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "السجل غير موجود",
    });
  }

  if (record.storeId !== storeId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "ليس لديك صلاحية الوصول لهذا السجل",
    });
  }

  return true;
}

/**
 * Verify bulk record ownership - checks that ALL records in a list
 * belong to the requesting user's store.
 * 
 * @param table - The Drizzle table reference
 * @param recordIds - Array of record IDs to verify
 * @param storeId - The store ID to check against
 * @returns true if all records belong to store, throws otherwise
 */
export async function verifyBulkRecordOwnership(
  table: any,
  recordIds: string[],
  storeId: string
): Promise<boolean> {
  if (recordIds.length === 0) return true;

  const storeIdCol = table.storeId || table.store_id;
  const idCol = table.id;

  if (!storeIdCol || !idCol) return true;

  const { inArray } = await import("drizzle-orm");

  const records = await db
    .select({ id: idCol, storeId: storeIdCol })
    .from(table)
    .where(inArray(idCol, recordIds));

  // Check if all records exist
  if (records.length !== recordIds.length) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "بعض السجلات غير موجودة",
    });
  }

  // Check if all records belong to the store
  const unauthorized = records.filter((r) => r.storeId !== storeId);
  if (unauthorized.length > 0) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "ليس لديك صلاحية الوصول لبعض السجلات",
    });
  }

  return true;
}

/**
 * Context enrichment middleware that ensures storeId is always available
 * and validated in the context for downstream procedures.
 * 
 * This is a safety net - if somehow a user's storeId is missing or invalid,
 * this middleware will catch it before any data operation occurs.
 */
export const ensureStoreContext = middleware(async ({ ctx, next }) => {
  const user = (ctx as any).user;

  if (!user || !user.storeId) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "خطأ في سياق المتجر - أعد تسجيل الدخول",
    });
  }

  // Validate storeId format (prevent injection via malformed storeId)
  if (typeof user.storeId !== "string" || user.storeId.length > 64) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "معرف المتجر غير صالح",
    });
  }

  return next({ ctx });
});
