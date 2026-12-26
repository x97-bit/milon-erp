import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Sales Service Layer
 * 
 * Contains all business logic for sales operations.
 * This service is consumed by the sales router and can be
 * independently tested without HTTP/tRPC concerns.
 */
import { db, schema } from "../../db";
import { eq, and, desc, sql, inArray } from "drizzle-orm";
import {
  generateId,
  getNextInvoiceNumber,
  warrantyPeriodToDays,
  buildPaginationResponse,
  batchLoadByForeignKey,
} from "../shared/queryHelpers";
import { PAGINATION } from "../shared/constants";
import { notFoundError, conflictError } from "../shared/errors";

// ==================== TYPES ====================
interface SaleItemInput {
  inventoryId: string;
  productType: string;
  name: string;
  model?: string;
  color?: string;
  imei?: string;
  storage?: string;
  quantity: number;
  priceDinar: number;
  priceUSD: number;
}

interface CreateSaleInput {
  sellerName: string;
  customerName: string;
  customerPhone?: string;
  saleDate: string;
  warrantyPeriod: string;
  warrantyDays: number;
  warrantyNotes?: string;
  notes?: string;
  items: SaleItemInput[];
  subtotalDinar?: number;
  discountType?: "percentage" | "fixed";
  discountValue?: number;
  discountAmount?: number;
}

interface SaleContext {
  userId: string;
  storeId: string;
}

// ==================== SERVICE FUNCTIONS ====================

/**
 * List sales with pagination and batch-loaded items.
 * Eliminates N+1 queries by loading all items in a single batch.
 */
export async function listSales(
  storeId: string,
  page: number = PAGINATION.DEFAULT_PAGE,
  limit: number = PAGINATION.DEFAULT_LIMIT
) {
  const offset = (page - 1) * limit;

  // Parallel fetch: paginated sales + total count
  const [salesList, [totalResult]] = await Promise.all([
    db
      .select()
      .from(schema.sales)
      .where(eq(schema.sales.storeId, storeId))
      .orderBy(desc(schema.sales.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.sales)
      .where(eq(schema.sales.storeId, storeId)),
  ]);

  if (salesList.length === 0) {
    return {
      items: [],
      pagination: buildPaginationResponse(page, limit, 0),
    };
  }

  // Batch load all sale items in ONE query
  const saleIds = salesList.map((s) => s.id);
  const allItems = await db
    .select()
    .from(schema.saleItems)
    .where(inArray(schema.saleItems.saleId, saleIds));

  // Group items by saleId using Map for O(1) lookup
  const itemsBySaleId = new Map<string, (typeof allItems)[number][]>();
  for (const item of allItems) {
    const existing = itemsBySaleId.get(item.saleId) || [];
    existing.push(item);
    itemsBySaleId.set(item.saleId, existing);
  }

  // Assemble results
  const items = salesList.map((sale) => {
    const saleItems = itemsBySaleId.get(sale.id) || [];
    const totalCost = saleItems.reduce(
      (sum, item) => sum + (item.purchaseCostDinar || 0) * (item.quantity || 1),
      0
    );
    const profit = (sale.totalPriceDinar || 0) - totalCost;
    return {
      ...sale,
      items: saleItems,
      totalPriceUSD: Number(sale.totalPriceUSD),
      totalCost,
      profit,
    };
  });

  const total = totalResult?.count || 0;
  return {
    items,
    pagination: buildPaginationResponse(page, limit, total),
  };
}

/**
 * Get a single sale by ID with store ownership check.
 */
export async function getSaleById(saleId: string, storeId: string) {
  const [sale] = await db
    .select()
    .from(schema.sales)
    .where(and(eq(schema.sales.id, saleId), eq(schema.sales.storeId, storeId)));

  if (!sale) return null;

  const items = await db
    .select()
    .from(schema.saleItems)
    .where(eq(schema.saleItems.saleId, saleId));

  return {
    ...sale,
    items,
    totalPriceUSD: Number(sale.totalPriceUSD),
  };
}

/**
 * Get next invoice number for a store.
 */
export async function getNextInvoiceNumberForStore(storeId: string): Promise<number> {
  const [result] = await db
    .select({ cnt: sql<number>`COUNT(*)` })
    .from(schema.sales)
    .where(eq(schema.sales.storeId, storeId));
  return (result?.cnt || 0) + 1;
}

/**
 * Create a new sale with all items and update inventory status.
 * 
 * @returns The created sale ID and invoice number
 */
export async function createSale(input: CreateSaleInput, ctx: SaleContext) {
  const saleId = generateId();
  const invoiceNumber = await getNextInvoiceNumber();

  // Calculate totals
  const subtotalDinar = input.items.reduce((sum, item) => sum + item.priceDinar, 0);
  const totalUSD = input.items.reduce((sum, item) => sum + item.priceUSD, 0);
  const discountAmount = input.discountAmount || 0;
  const totalDinar = subtotalDinar - discountAmount;
  const warrantyDays = input.warrantyDays || 0;

  // Insert sale record
  await db.insert(schema.sales).values({
    id: saleId,
    userId: ctx.userId,
    storeId: ctx.storeId,
    invoiceNumber,
    sellerName: input.sellerName,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    saleDate: input.saleDate,
    totalPriceDinar: totalDinar,
    totalPriceUSD: totalUSD,
    subtotalDinar: subtotalDinar || 0,
    discountType: input.discountType || null,
    discountValue: input.discountValue || 0,
    discountAmount: discountAmount || 0,
    warrantyDays,
    warrantyNotes: input.warrantyNotes,
  });

  // Insert sale items and update inventory
  for (const item of input.items) {
    const itemId = generateId();

    // Get purchase cost from inventory for profit calculation
    let purchaseCostDinar = 0;
    if (item.inventoryId && item.inventoryId !== "manual") {
      const [invItem] = await db
        .select({
          purchasePriceDinar: schema.inventory.purchasePriceDinar,
          purchasePricePerUnit: schema.inventory.purchasePricePerUnit,
        })
        .from(schema.inventory)
        .where(eq(schema.inventory.id, item.inventoryId));
      if (invItem) {
        purchaseCostDinar = invItem.purchasePriceDinar || 0;
      }
    }

    await db.insert(schema.saleItems).values({
      id: itemId,
      userId: ctx.userId,
      storeId: ctx.storeId,
      saleId,
      inventoryId: item.inventoryId,
      productType: item.productType,
      name: item.name,
      model: item.model,
      color: item.color,
      imei: item.imei,
      storage: item.storage,
      quantity: item.quantity,
      priceDinar: item.priceDinar,
      priceUSD: item.priceUSD,
      purchaseCostDinar,
    });

    // Update inventory status to sold (for phones) or reduce quantity (for accessories)
    if (item.inventoryId && item.inventoryId !== "manual") {
      if (item.productType === "phone") {
        await db
          .update(schema.inventory)
          .set({ status: "sold" })
          .where(eq(schema.inventory.id, item.inventoryId));
      } else {
        // Reduce quantity for non-phone items
        await db.execute(
          sql`UPDATE inventory SET quantity = quantity - ${item.quantity} WHERE id = ${item.inventoryId} AND store_id = ${ctx.storeId}`
        );
      }
    }
  }

  return { id: saleId, invoiceNumber };
}

/**
 * Delete a sale and restore inventory items.
 */
export async function deleteSale(saleId: string, storeId: string) {
  // Verify ownership
  const [sale] = await db
    .select()
    .from(schema.sales)
    .where(and(eq(schema.sales.id, saleId), eq(schema.sales.storeId, storeId)));

  if (!sale) {
    throw notFoundError("البيع");
  }

  // Get items to restore inventory
  const items = await db
    .select()
    .from(schema.saleItems)
    .where(eq(schema.saleItems.saleId, saleId));

  // Restore inventory
  for (const item of items) {
    if (item.inventoryId && item.inventoryId !== "manual") {
      if (item.productType === "phone") {
        await db
          .update(schema.inventory)
          .set({ status: "in_stock" })
          .where(eq(schema.inventory.id, item.inventoryId));
      } else {
        await db.execute(
          sql`UPDATE inventory SET quantity = quantity + ${item.quantity || 1} WHERE id = ${item.inventoryId}`
        );
      }
    }
  }

  // Delete sale items then sale
  await db.delete(schema.saleItems).where(eq(schema.saleItems.saleId, saleId));
  await db.delete(schema.sales).where(eq(schema.sales.id, saleId));

  return { success: true };
}
