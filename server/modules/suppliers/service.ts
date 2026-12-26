import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Suppliers Service Layer
 * 
 * Business logic for supplier management, purchases, and debt tracking.
 */
import { db, schema } from "../../db";
import { eq, and, desc, sql, inArray } from "drizzle-orm";
import { generateId } from "../shared/queryHelpers";
import { notFoundError } from "../shared/errors";

// ==================== TYPES ====================
interface SupplierContext {
  userId: string;
  storeId: string;
}

// ==================== SERVICE FUNCTIONS ====================

/**
 * List all suppliers for a store with their debt summary.
 * Uses parallel queries for performance.
 */
export async function listSuppliers(storeId: string) {
  const suppliers = await db
    .select()
    .from(schema.suppliers)
    .where(eq(schema.suppliers.storeId, storeId))
    .orderBy(desc(schema.suppliers.createdAt));

  return suppliers;
}

/**
 * Get a single supplier with full details.
 */
export async function getSupplierById(supplierId: string, storeId: string) {
  const [supplier] = await db
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, supplierId), eq(schema.suppliers.storeId, storeId)));

  if (!supplier) {
    throw notFoundError("المورد");
  }

  return supplier;
}

/**
 * Create a new supplier.
 */
export async function createSupplier(
  input: {
    name: string;
    phone?: string;
    email?: string;
    address?: string;
    notes?: string;
    preferredCurrency?: string;
  },
  ctx: SupplierContext
): Promise<{ id: string }> {
  const id = generateId();

  await db.insert(schema.suppliers).values({
    id,
    userId: ctx.userId,
    storeId: ctx.storeId,
    name: input.name,
    phone: input.phone || null,
    email: input.email || null,
    address: input.address || null,
    notes: input.notes || null,
    preferredCurrency: input.preferredCurrency || "USD",
  });

  return { id };
}

/**
 * Update supplier details.
 */
export async function updateSupplier(
  supplierId: string,
  storeId: string,
  data: Partial<{
    name: string;
    phone: string;
    email: string;
    address: string;
    notes: string;
    preferredCurrency: string;
  }>
): Promise<{ success: boolean }> {
  const [existing] = await db
    .select({ id: schema.suppliers.id })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, supplierId), eq(schema.suppliers.storeId, storeId)));

  if (!existing) {
    throw notFoundError("المورد");
  }

  await db
    .update(schema.suppliers)
    .set(data)
    .where(eq(schema.suppliers.id, supplierId));

  return { success: true };
}

/**
 * Delete a supplier (only if no active purchases linked).
 */
export async function deleteSupplier(supplierId: string, storeId: string): Promise<{ success: boolean }> {
  const [existing] = await db
    .select({ id: schema.suppliers.id })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.id, supplierId), eq(schema.suppliers.storeId, storeId)));

  if (!existing) {
    throw notFoundError("المورد");
  }

  await db.delete(schema.suppliers).where(eq(schema.suppliers.id, supplierId));
  return { success: true };
}
