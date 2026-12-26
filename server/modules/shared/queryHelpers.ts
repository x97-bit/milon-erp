import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Shared Query Helpers
 * 
 * Reusable database query patterns extracted from repeated code.
 * These helpers enforce storeId scoping by default (RLS at query level).
 */
import { db, schema } from "../../db";
import { eq, and, desc, sql, inArray, count } from "drizzle-orm";
import { nanoid } from "nanoid";
import { INVOICE_PREFIX, INVOICE_PAD_LENGTH, WARRANTY_PERIODS } from "./constants";

// ==================== ID GENERATION ====================
/**
 * Generate a unique nanoid for record creation.
 */
export function generateId(): string {
  return nanoid();
}

// ==================== INVOICE NUMBER ====================
/**
 * Generate the next globally unique invoice number (SN0001, SN0002, ...)
 */
export async function getNextInvoiceNumber(): Promise<string> {
  const [maxResult] = await db
    .select({ maxInv: sql<string>`MAX(invoiceNumber)` })
    .from(schema.sales)
    .where(sql`invoiceNumber LIKE '${sql.raw(INVOICE_PREFIX)}%'`);

  let invoiceNum = 1;
  if (maxResult?.maxInv) {
    const numPart = parseInt(maxResult.maxInv.replace(INVOICE_PREFIX, ""), 10);
    if (!isNaN(numPart)) invoiceNum = numPart + 1;
  }
  return `${INVOICE_PREFIX}${String(invoiceNum).padStart(INVOICE_PAD_LENGTH, "0")}`;
}

// ==================== WARRANTY HELPERS ====================
/**
 * Convert warranty period string to days.
 */
export function warrantyPeriodToDays(period: string): number {
  return WARRANTY_PERIODS[period] ?? 0;
}

// ==================== STORE-SCOPED QUERIES ====================
/**
 * Count records in a table scoped to a store.
 */
export async function countByStore(
  table: any,
  storeId: string,
  additionalConditions?: any[]
): Promise<number> {
  const conditions = [eq(table.storeId, storeId), ...(additionalConditions || [])];
  const [result] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(table)
    .where(and(...conditions));
  return result?.count || 0;
}

/**
 * Fetch a single record by ID with store ownership verification.
 * Returns null if not found or doesn't belong to the store.
 */
export async function findByIdAndStore<T>(
  table: any,
  id: string,
  storeId: string
): Promise<T | null> {
  const [record] = await db
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.storeId, storeId)));
  return (record as T) || null;
}

/**
 * Soft delete: move record to trash table.
 * Matches the actual trash schema: id, userId, storeId, itemType, originalId, itemData, relatedData, deletedAt, deletedBy, expiresAt
 */
export async function softDelete(
  itemType: string,
  originalId: string,
  storeId: string,
  userId: string,
  itemData: Record<string, unknown>,
  relatedData?: Record<string, unknown>
): Promise<void> {
  const trashId = generateId();
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 30); // 30 days retention
  
  await db.insert(schema.trash).values({
    id: trashId,
    storeId,
    userId,
    itemType,
    originalId,
    itemData: JSON.stringify(itemData),
    relatedData: relatedData ? JSON.stringify(relatedData) : null,
    deletedAt: new Date(),
    deletedBy: userId,
    expiresAt,
  });
}

// ==================== BATCH LOADING ====================
/**
 * Batch load related records and group them by a foreign key.
 * Prevents N+1 query problems.
 * 
 * @example
 * const itemsBySaleId = await batchLoadByForeignKey(
 *   schema.saleItems, "saleId", saleIds
 * );
 */
export async function batchLoadByForeignKey<T extends Record<string, any>>(
  table: any,
  foreignKeyField: string,
  foreignKeyValues: string[]
): Promise<Map<string, T[]>> {
  if (foreignKeyValues.length === 0) return new Map();

  const records = await db
    .select()
    .from(table)
    .where(inArray(table[foreignKeyField], foreignKeyValues));

  const grouped = new Map<string, T[]>();
  for (const record of records) {
    const key = record[foreignKeyField] as string;
    const existing = grouped.get(key) || [];
    existing.push(record as T);
    grouped.set(key, existing);
  }
  return grouped;
}

// ==================== PAGINATION HELPER ====================
/**
 * Standard pagination response builder.
 */
export function buildPaginationResponse(page: number, limit: number, total: number) {
  return {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
    hasNext: page * limit < total,
    hasPrev: page > 1,
  };
}
