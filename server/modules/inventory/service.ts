import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Inventory Service Layer
 * 
 * Business logic for inventory management operations.
 * Handles stock tracking, IMEI validation, and quantity management.
 */
import { db, schema } from "../../db";
import { eq, and, desc, sql } from "drizzle-orm";
import { generateId } from "../shared/queryHelpers";
import { conflictError, notFoundError } from "../shared/errors";
import { PAGINATION } from "../shared/constants";

// ==================== TYPES ====================
interface InventoryContext {
  userId: string;
  storeId: string;
}

// ==================== SERVICE FUNCTIONS ====================

/**
 * List inventory items for a store, excluding items currently in maintenance.
 * Uses parallel fetch for performance.
 */
export async function listInventory(storeId: string) {
  const [items, maintenanceRecords] = await Promise.all([
    db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.storeId, storeId))
      .orderBy(desc(schema.inventory.createdAt))
      .limit(PAGINATION.INVENTORY_LIMIT),
    db
      .select({ purchaseId: schema.maintenance.purchaseId })
      .from(schema.maintenance)
      .where(
        and(
          eq(schema.maintenance.storeId, storeId),
          sql`${schema.maintenance.status} != 'completed'`
        )
      ),
  ]);

  const maintenancePurchaseIds = new Set(
    maintenanceRecords.map((m) => m.purchaseId)
  );
  return items.filter(
    (item) => !maintenancePurchaseIds.has(item.purchaseId || "")
  );
}

/**
 * List only available (in-stock) inventory items.
 * Excludes items in maintenance and zero-quantity accessories.
 */
export async function listAvailable(storeId: string) {
  const [items, maintenanceRecords] = await Promise.all([
    db
      .select()
      .from(schema.inventory)
      .where(
        and(
          eq(schema.inventory.status, "in_stock"),
          eq(schema.inventory.storeId, storeId)
        )
      )
      .orderBy(desc(schema.inventory.createdAt)),
    db
      .select({ purchaseId: schema.maintenance.purchaseId })
      .from(schema.maintenance)
      .where(
        and(
          eq(schema.maintenance.storeId, storeId),
          sql`${schema.maintenance.status} != 'completed'`
        )
      ),
  ]);

  const maintenancePurchaseIds = new Set(
    maintenanceRecords.map((m) => m.purchaseId)
  );

  return items.filter((item) => {
    if (maintenancePurchaseIds.has(item.purchaseId || "")) return false;
    if (item.productType !== "phone" && (item.quantity || 0) <= 0) return false;
    return true;
  });
}

/**
 * Get low stock items (quantity <= minQuantity).
 * Only applies to non-phone items that are in stock.
 */
export async function getLowStock(storeId: string) {
  return db
    .select()
    .from(schema.inventory)
    .where(
      and(
        eq(schema.inventory.storeId, storeId),
        eq(schema.inventory.status, "in_stock"),
        sql`${schema.inventory.productType} != 'phone'`,
        sql`${schema.inventory.quantity} <= ${schema.inventory.minQuantity}`
      )
    );
}

/**
 * Validate IMEI uniqueness within a store before creating inventory.
 * 
 * @throws conflictError if IMEI already exists in stock
 */
export async function validateImeiUniqueness(
  imei: string,
  storeId: string,
  excludeId?: string
): Promise<void> {
  if (!imei || !imei.trim()) return;

  const conditions = [
    eq(schema.inventory.imei, imei.trim()),
    eq(schema.inventory.storeId, storeId),
    eq(schema.inventory.status, "in_stock"),
  ];

  const existing = await db
    .select({ id: schema.inventory.id })
    .from(schema.inventory)
    .where(and(...conditions))
    .limit(1);

  if (existing.length > 0 && existing[0].id !== excludeId) {
    throw conflictError(`IMEI ${imei} موجود مسبقاً في المخزون`);
  }
}

/**
 * Create a new inventory item with IMEI validation.
 */
export async function createInventoryItem(
  input: Record<string, any>,
  ctx: InventoryContext
): Promise<{ id: string }> {
  // Validate IMEI uniqueness
  if (input.imei) {
    await validateImeiUniqueness(input.imei, ctx.storeId);
  }

  const id = generateId();
  const quantity = input.productType === "phone" ? 1 : input.quantity;

  await db.insert(schema.inventory).values({
    id,
    userId: ctx.userId,
    storeId: ctx.storeId,
    productType: input.productType,
    name: input.name,
    model: input.model || input.name,
    color: input.color,
    imei: input.imei,
    storage: input.storage,
    quantity,
    minQuantity: input.minQuantity,
    supplierId: input.supplierId,
    purchaseCurrency: input.purchaseCurrency,
    purchasePricePerUnit: String(input.purchasePricePerUnit),
    purchasePriceDinar: input.purchasePriceDinar,
    purchasePriceUSD: String(input.purchasePriceUSD),
    totalCostDinar: input.purchasePriceDinar,
    salePriceDinar: input.salePriceDinar,
    salePriceUSD: input.salePriceUSD,
    barcode: input.barcode,
    sku: input.sku,
    category: input.category,
    imageUrl: input.imageUrl,
    notes: input.notes,
    status: "in_stock",
  });

  return { id };
}

/**
 * Bulk create inventory items (e.g., from Excel import).
 */
export async function createBulkInventory(
  items: Record<string, any>[],
  ctx: InventoryContext
): Promise<string[]> {
  const ids: string[] = [];

  for (const item of items) {
    const id = generateId();
    const quantity = item.productType === "phone" ? 1 : item.quantity;

    await db.insert(schema.inventory).values({
      id,
      userId: ctx.userId,
      storeId: ctx.storeId,
      productType: item.productType,
      name: item.name,
      model: item.model || item.name,
      color: item.color,
      imei: item.imei,
      storage: item.storage,
      quantity,
      minQuantity: item.minQuantity,
      supplierId: item.supplierId,
      purchaseCurrency: item.purchaseCurrency,
      purchasePricePerUnit: String(item.purchasePricePerUnit),
      purchasePriceDinar: item.purchasePriceDinar,
      purchasePriceUSD: String(item.purchasePriceUSD),
      totalCostDinar: item.purchasePriceDinar,
      salePriceDinar: item.salePriceDinar,
      salePriceUSD: item.salePriceUSD,
      barcode: item.barcode,
      sku: item.sku,
      category: item.category,
      imageUrl: item.imageUrl,
      notes: item.notes,
      status: "in_stock",
    });

    ids.push(id);
  }

  return ids;
}
