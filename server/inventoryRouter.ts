import { postStockWriterMovement } from "./v4stockWriter";
import { getNotificationPreferences } from "./notificationRouter";
import { lowStockThresholdExpression } from "./notificationPolicy";
import { posCartInput, readPosCart, posInventorySearchInput, posInventoryExactInput, searchPosInventory, findPosInventoryExact } from "./posInventorySearch";
import { operationRequestId, withOperation } from "./operationReceipt";
import { assertAccountingPeriodOpen, isCanonicalBusinessDate } from "./accountingPeriodGuard";
import { assertStableTracking, inventoryPhysicalQuantity, postInventoryMovement, postInventoryLedger, stockUnitCost } from "./rem24inventoryPosting";
import { rem24InventoryLedger } from "../drizzle/rem24inventory";
import { EXISTING_STOCK_SUPPLIER_ID } from "../shared/existingStock";
import { z } from "zod";
import { formatStockCountNote } from "./stockCountNote";
import { db, schema } from "./db";
import { lockStoreFinance } from "./storeFinanceLock";
import { eq, desc, sql, and, like, or, inArray, lte } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { inventoryItemSchema, productTypeEnum, updateShape } from "./schemas";
import { auditInventoryCreate, auditInventoryUpdate, auditInventoryDelete } from "./middleware/auditTrail";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { businessDate } from "../shared/businessDate";
import { v2Enabled } from "./v2Gate";
import { touchesInventoryCost, writeInventoryEdit } from "./inventoryCostEdit";
import { assertInventoryCreateMoney, assertInventoryEditMoney } from "./purchaseMoney";
import { assertImeisAvailable, normalizeImei, normalizeImeiList } from "./imeiGuard";
import { replacementInventoryConditions } from "./replacementInventory";

import { inventoryDeleteReason, validateInventoryCount } from "./inventorySafety";
import { assertStockRowChanged, assertCountPosition } from "./rem24inventorySafety";
import { writeOffStock } from "./v5stockWriteOff";
import { stockOpenings } from "../drizzle/v2stock";
import { stockState } from "./v2stockReplay";

const MAX_INVENTORY_QUANTITY = 100_000;
const positiveQuantity = z.number().int().min(1).max(MAX_INVENTORY_QUANTITY);
const nonNegativeQuantity = z.number().int().min(0).max(MAX_INVENTORY_QUANTITY);

async function inventoryOperation<T>(tx: any, actor: any, kind: string, input: any, run: () => Promise<T>) {
  if (input.requestId !== undefined) await lockStoreFinance(actor.storeId, tx);
  return withOperation(tx, actor, kind, input, run);
}

function validateFiniteNonNegativeInventoryValues(input: Record<string, unknown>, refinement: z.RefinementCtx) {
  for (const field of [
    "purchasePricePerUnit",
    "purchasePriceDinar",
    "purchasePriceUSD",
    "salePriceDinar",
    "salePriceUSD",
  ]) {
    const value = input[field];
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
      refinement.addIssue({
        code: z.ZodIssueCode.custom,
        path: [field],
        message: "يجب أن يكون المبلغ رقماً موجباً أو صفراً ومحدوداً",
      });
    }
  }
}

const inventoryCreateInput = inventoryItemSchema.extend({ requestId: operationRequestId.optional() }).superRefine((input, refinement) => {
  validateFiniteNonNegativeInventoryValues(input, refinement);
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_INVENTORY_QUANTITY) {
    refinement.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: "يجب أن تكون الكمية عدداً صحيحاً موجباً" });
  }
  if (!Number.isInteger(input.minQuantity) || input.minQuantity < 0 || input.minQuantity > MAX_INVENTORY_QUANTITY) {
    refinement.addIssue({ code: z.ZodIssueCode.custom, path: ["minQuantity"], message: "يجب أن يكون حد التنبيه عدداً صحيحاً غير سالب" });
  }
  if ((input.productType === "phone" || normalizeImei(input.imei)) && input.quantity !== 1) {
    refinement.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: "كمية الهاتف يجب أن تكون قطعة واحدة" });
  }
});

// Only the fields sent (no injected defaults), so an edit that never touches the
// quantity is not mistaken for a direct stock change.
const inventoryUpdateInput = z.object(updateShape(inventoryItemSchema.shape)).superRefine((input, refinement) => {
  validateFiniteNonNegativeInventoryValues(input, refinement);
  if (input.quantity !== undefined && (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_INVENTORY_QUANTITY)) {
    refinement.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: "يجب أن تكون الكمية عدداً صحيحاً موجباً" });
  }
  if (input.minQuantity !== undefined && (!Number.isInteger(input.minQuantity) || input.minQuantity < 0 || input.minQuantity > MAX_INVENTORY_QUANTITY)) {
    refinement.addIssue({ code: z.ZodIssueCode.custom, path: ["minQuantity"], message: "يجب أن يكون حد التنبيه عدداً صحيحاً غير سالب" });
  }
});

const inventoryListInput = z.object({
  page: z.number().min(1).default(1).optional(),
  limit: z.number().min(1).max(200).default(50).optional(),
  search: z.string().optional(),
  productType: z.string().optional(),
  status: z.string().optional(),
  hideZero: z.boolean().optional(),
}).optional();

/** Keeps the table, pagination count, and summary scoped to the exact same records. */
function inventoryListConditions(storeId: string, input?: z.infer<typeof inventoryListInput>) {
  const conditions = [
    eq(schema.inventory.storeId, storeId),
    sql`NOT EXISTS (
      SELECT 1 FROM ${schema.maintenance}
      WHERE ${schema.maintenance.storeId} = ${storeId}
        AND ${schema.maintenance.purchaseId} = ${schema.inventory.purchaseId}
        AND ${schema.maintenance.status} NOT IN ('completed', 'cancelled')
    )`,
  ];
  if (input?.hideZero) conditions.push(sql`${schema.inventory.quantity} > 0`);
  if (input?.productType) conditions.push(eq(schema.inventory.productType, input.productType));
  if (input?.status) conditions.push(eq(schema.inventory.status, input.status));
  if (input?.search) {
    conditions.push(sql`(${schema.inventory.name} LIKE ${`%${input.search}%`} OR ${schema.inventory.model} LIKE ${`%${input.search}%`} OR ${schema.inventory.imei} LIKE ${`%${input.search}%`} OR ${schema.inventory.barcode} LIKE ${`%${input.search}%`})`);
  }
  return and(...conditions);
}

function numeric(value: unknown): number {
  return Number(value ?? 0);
}

/**
 * An IMEI edit keeps the one-active-identity rule: the new value is normalized and must not belong to another active item.
 * The check runs in a transaction behind the per-store lock.
 */
async function assertImeiEditAllowed(storeId: string, id: string, data: { imei?: string | null }, set: Record<string, unknown>, executor?: any): Promise<void> {
  if (data.imei === undefined) return;
  const next = normalizeImei(data.imei);
  set.imei = next || null;
  if (!next) return;
  const run = executor ? (fn: (tx: any) => Promise<void>) => fn(executor) : (fn: (tx: any) => Promise<void>) => db.transaction(fn);
  await run(async (tx) => {
    const [current] = await tx.select({ imei: schema.inventory.imei, purchaseId: schema.inventory.purchaseId }).from(schema.inventory)
      .where(and(eq(schema.inventory.id, id), eq(schema.inventory.storeId, storeId))).limit(1);
    if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود" });
    if (normalizeImei(current.imei) === next) return;
    await assertImeisAvailable(tx, storeId, [next], { excludeInventoryId: id, excludePurchaseId: current.purchaseId || undefined });
  });
}
async function recordCostChange(tx: any, actor: any, item: any, data: Record<string, unknown>) {
  if (data.purchasePriceDinar === undefined) return;
  const quantity = stockState(item).owned;
  const nextCost = Number(data.purchasePriceDinar) + Number(item.maintenanceCostDinar || 0);
  const delta = (nextCost - stockUnitCost(item)) * quantity;
  if (delta === 0) return;
  await postInventoryLedger(tx, {actor, item, after:{...item,totalCostDinar:nextCost}, postingId: nanoid(), eventType: "cost_adjustment", quantityBefore: quantity, quantityAfter: quantity, ownershipDelta:0,physicalDelta:0, sourceType: "inventory_cost_edit", sourceDocument: item.id, unitCostDinar: nextCost, valuationDeltaDinar: delta, notes: "تصحيح كلفة الصف الحالي فقط؛ لا إعادة كتابة كلفة المبيعات التاريخية"});
}
export const inventoryRouter = router({
  availableByIds: protectedProcedure.use(requirePermission('inventoryView')).input(posCartInput).query(({ctx,input})=>readPosCart(db,ctx.user.storeId,input)),
  searchAvailable: protectedProcedure.use(requirePermission('inventoryView')).input(posInventorySearchInput).query(({ctx,input})=>searchPosInventory(db,ctx.user.storeId,input)),
  findAvailableExact: protectedProcedure.use(requirePermission('inventoryView')).input(posInventoryExactInput).query(({ctx,input})=>findPosInventoryExact(db,ctx.user.storeId,input)),
  // Filter before pagination: exchanges must be able to find stock beyond the first page.
  listReplacements: protectedProcedure.use(requirePermission("inventoryView")).input(z.object({
    page: z.number().int().min(1).default(1),
    limit: z.number().int().min(1).max(200).default(25),
    search: z.string().trim().max(200).optional(),
  }).default({ page: 1, limit: 25 })).query(async ({ input, ctx }) => {
    const { page, limit, search } = input;
    const whereClause = and(
      replacementInventoryConditions(ctx.user.storeId),
      search ? sql`(${schema.inventory.name} LIKE ${`%${search}%`} OR ${schema.inventory.model} LIKE ${`%${search}%`} OR ${schema.inventory.imei} LIKE ${`%${search}%`} OR ${schema.inventory.barcode} LIKE ${`%${search}%`})` : undefined,
    );
    const [items, [countResult]] = await Promise.all([
      db.select().from(schema.inventory).where(whereClause)
        .orderBy(desc(schema.inventory.createdAt), desc(schema.inventory.id))
        .limit(limit).offset((page - 1) * limit),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.inventory).where(whereClause),
    ]);
    const total = Number(countResult?.count || 0);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNext: page * limit < total, hasPrev: page > 1 } };
  }),

  // Paginated inventory list. The same predicate powers the authoritative summary.
  list: protectedProcedure.use(requirePermission("inventoryView")).input(inventoryListInput).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const page = input?.page || 1;
    const limit = input?.limit || 50;
    const offset = (page - 1) * limit;
    const whereClause = inventoryListConditions(storeId, input);

    const [items, [totalResult]] = await Promise.all([
      db.select().from(schema.inventory)
        .where(whereClause)
        .orderBy(desc(schema.inventory.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.inventory)
        .where(whereClause),
    ]);

    const total = Number(totalResult?.count || 0);
    return {
      items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNext: page * limit < total, hasPrev: page > 1 },
    };
  }),

  // Server-authoritative aggregate for the same filtered set as `list`, never a page total.
  summary: protectedProcedure.use(requirePermission("inventoryView")).input(inventoryListInput).query(async ({ input, ctx }) => {
    const [result] = await db.select({
      totalItems: sql<number>`COUNT(*)`,
      inStockItems: sql<number>`COALESCE(SUM(CASE WHEN ${schema.inventory.status} = 'in_stock' THEN 1 ELSE 0 END), 0)`,
      soldItems: sql<number>`COALESCE(SUM(CASE WHEN ${schema.inventory.status} = 'sold' THEN 1 ELSE 0 END), 0)`,
      phones: sql<number>`COALESCE(SUM(CASE WHEN ${schema.inventory.status} = 'in_stock' AND ${schema.inventory.productType} = 'phone' THEN 1 ELSE 0 END), 0)`,
      accessories: sql<number>`COALESCE(SUM(CASE WHEN ${schema.inventory.status} = 'in_stock' AND ${schema.inventory.productType} = 'accessory' THEN ${schema.inventory.quantity} ELSE 0 END), 0)`,
      spareParts: sql<number>`COALESCE(SUM(CASE WHEN ${schema.inventory.status} = 'in_stock' AND ${schema.inventory.productType} = 'spare_part' THEN ${schema.inventory.quantity} ELSE 0 END), 0)`,
      other: sql<number>`COALESCE(SUM(CASE WHEN ${schema.inventory.status} = 'in_stock' AND ${schema.inventory.productType} = 'other' THEN ${schema.inventory.quantity} ELSE 0 END), 0)`,
      totalCostDinar: sql<number>`COALESCE(SUM(CASE WHEN ${schema.inventory.status} = 'in_stock' THEN COALESCE(NULLIF(${schema.inventory.totalCostDinar}, 0), ${schema.inventory.purchasePriceDinar}, 0) * CASE WHEN ${schema.inventory.productType} = 'phone' THEN 1 ELSE ${schema.inventory.quantity} END ELSE 0 END), 0)`,
      purchaseValueDinar: sql<number>`COALESCE(SUM(CASE WHEN ${schema.inventory.status} = 'in_stock' THEN ${schema.inventory.purchasePriceDinar} * CASE WHEN ${schema.inventory.productType} = 'phone' THEN 1 ELSE ${schema.inventory.quantity} END ELSE 0 END), 0)`,
      totalSaleValueDinar: sql<number>`COALESCE(SUM(CASE WHEN ${schema.inventory.status} = 'in_stock' THEN ${schema.inventory.salePriceDinar} * ${schema.inventory.quantity} ELSE 0 END), 0)`,
    }).from(schema.inventory).where(inventoryListConditions(ctx.user.storeId, input));

    return {
      totalItems: numeric(result?.totalItems),
      inStockItems: numeric(result?.inStockItems),
      soldItems: numeric(result?.soldItems),
      phones: numeric(result?.phones),
      accessories: numeric(result?.accessories),
      spareParts: numeric(result?.spareParts),
      other: numeric(result?.other),
      totalCostDinar: numeric(result?.totalCostDinar),
      inventoryBookValueIQD: numeric(result?.totalCostDinar),
      purchaseValueDinar: numeric(result?.purchaseValueDinar),
      totalSaleValueDinar: numeric(result?.totalSaleValueDinar),
    };
  }),

  // OPTIMIZED: Scoped maintenance query to store, parallel fetch
  // DBP-09: optional productType pushes the type filter into SQL (inventory_store_type_idx) so pickers that need
  // one type (maintenance spare parts) no longer download the whole store. Without input the shape is unchanged.
  listAvailable: protectedProcedure.use(requirePermission("inventoryView")).input(z.object({ productType: productTypeEnum.optional() }).optional()).query(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const [items, maintenanceRecords] = await Promise.all([
      db.select().from(schema.inventory)
        .where(and(
          eq(schema.inventory.status, "in_stock"),
          eq(schema.inventory.storeId, storeId),
          ...(input?.productType ? [eq(schema.inventory.productType, input.productType)] : []),
        ))
        .orderBy(desc(schema.inventory.createdAt)),
      db.select({ purchaseId: schema.maintenance.purchaseId }).from(schema.maintenance)
        .where(and(
          eq(schema.maintenance.storeId, storeId),
          sql`${schema.maintenance.status} NOT IN ('completed', 'cancelled')`
        )),
    ]);
    const maintenancePurchaseIds = new Set(maintenanceRecords.map(m => m.purchaseId));
    return items.filter(item => {
      if (maintenancePurchaseIds.has(item.purchaseId || '')) return false;
      const availableQuantity = Math.max(0, (item.quantity || 0) - (item.reservedQuantity || 0));
      if (availableQuantity <= 0 || (item.productType === "phone" || item.imei) && item.quantity !== 1 || item.itemStatus === "in_maintenance" || item.itemStatus === "needs_maintenance") return false;
      return true;
    });
  }),

  // List by product type
  listByType: protectedProcedure.use(requirePermission("inventoryView")).input(z.object({
    userId: z.string(),
    productType: productTypeEnum,
  })).query(async ({ input, ctx }) => {
    const items = await db.select().from(schema.inventory)
      .where(and(
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.productType, input.productType)
      ))
      .orderBy(desc(schema.inventory.createdAt));
    return items;
  }),

  // Get low stock items using the shared product/store threshold policy.
  lowStock: protectedProcedure.use(requirePermission("inventoryView")).query(async ({ ctx }) => {
    const prefs = await getNotificationPreferences(ctx.user.storeId);
    const items = await db.select().from(schema.inventory)
      .where(and(
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.status, "in_stock"),
        sql`${schema.inventory.productType} != 'phone'`,
        lte(schema.inventory.quantity, lowStockThresholdExpression(schema.inventory.minQuantity, prefs.lowStockThreshold))
      ));
    return items;
  }),

  create: protectedProcedure.use(requirePermission("inventoryManage")).use(auditInventoryCreate).input(inventoryCreateInput).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    
    assertInventoryCreateMoney(input);
    const createImei = normalizeImei(input.imei) || undefined;
    // For phones, set quantity to 1 always
    const quantity = input.productType === "phone" ? 1 : input.quantity;
    
    return db.transaction(async (tx) => inventoryOperation(tx, ctx.user, "inventory.create", input, async () => {
    await assertAccountingPeriodOpen({storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx});
    // The per-store lock inside the guard makes check-then-insert atomic for concurrent creates (PUR-03).
    await assertImeisAvailable(tx, ctx.user.storeId, createImei ? [createImei] : []);
    await tx.insert(schema.inventory).values({
      id,
      userId: ctx.user.userId,
      storeId: ctx.user.storeId,
      productType: input.productType,
      name: input.name,
      model: input.model || input.name, // backward compat
      color: input.color,
      imei: createImei,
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
    await postInventoryMovement(tx, {actor: ctx.user, item: { ...input, id, imei: createImei, quantity, status: "in_stock", totalCostDinar: input.purchasePriceDinar }, movementType: "in", quantityBefore: 0, quantityAfter: quantity, sourceType: "opening", sourceDocument: id, source: "direct_opening", notes: "رصيد افتتاحي مباشر؛ ليس شراءً مدفوعاً ولا قيداً محاسبياً"});
    return { id };
    }));
  }),

  createBulk: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    items: z.array(inventoryCreateInput).min(1).max(200),
    requestId: operationRequestId.optional(),
  })).mutation(async ({ input, ctx }) => {
    for (const item of input.items) assertInventoryCreateMoney(item);
    return db.transaction(async (tx) => inventoryOperation(tx, ctx.user, "inventory.createBulk", input, async () => {
      await assertAccountingPeriodOpen({storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx});
      const imeis = normalizeImeiList(input.items.map((item) => item.imei), "يوجد IMEI مكرر في قائمة الاستيراد");
      await assertImeisAvailable(tx, ctx.user.storeId, imeis);
      const rows = input.items.map((item) => ({
        id: nanoid(),
        userId: ctx.user.userId,
        storeId: ctx.user.storeId,
        productType: item.productType,
        name: item.name,
        model: item.model || item.name,
        color: item.color,
        imei: normalizeImei(item.imei) || undefined,
        storage: item.storage,
        quantity: item.productType === "phone" ? 1 : item.quantity,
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
        status: "in_stock" as const,
      }));
      await tx.insert(schema.inventory).values(rows);
      for (const row of rows) await postInventoryMovement(tx, {actor: ctx.user, item: row, movementType: "in", quantityBefore: 0, quantityAfter: row.quantity, sourceType: "opening", sourceDocument: row.id, source: "direct_opening", notes: "افتتاح استيراد؛ لا يمثل شراءً أو دفعاً"});
      return { ids: rows.map((row) => row.id) };
    }));
  }),

  update: protectedProcedure.use(requirePermission("inventoryManage")).use(auditInventoryUpdate).input(z.object({
    id: z.string(),
    data: inventoryUpdateInput,
    requestId: operationRequestId.optional(),
  })).mutation(async ({ input, ctx }) => {
    if (input.data.quantity !== undefined) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "لا يمكن تعديل كمية المخزون مباشرةً. استخدم جرد المخزون أو إضافة كمية موثقة.",
      });
    }
    const updateData: any = { ...input.data };
    if (input.data.purchasePriceUSD !== undefined) {
      updateData.purchasePriceUSD = String(input.data.purchasePriceUSD);
    }
    if (input.data.purchasePricePerUnit !== undefined) {
      updateData.purchasePricePerUnit = String(input.data.purchasePricePerUnit);
    }
    assertInventoryEditMoney(input.data);
    return db.transaction(async tx => inventoryOperation(tx, ctx.user, "inventory.update", input, async () => {
      if (touchesInventoryCost(input.data) && v2Enabled(ctx.user.storeId, "freight")) await lockStoreFinance(ctx.user.storeId, tx);
      await assertAccountingPeriodOpen({storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx});
      const [item] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, input.id), eq(schema.inventory.storeId, ctx.user.storeId))).limit(1).for("update");
      if (!item) throw new TRPCError({code:"NOT_FOUND", message:"العنصر غير موجود"});
      assertStableTracking(item, input.data);
      await assertImeiEditAllowed(ctx.user.storeId, input.id, input.data, updateData, tx);
      await writeInventoryEdit({ storeId: ctx.user.storeId, id: input.id, data: input.data, set: updateData, executor: tx });
      await recordCostChange(tx, ctx.user, item, input.data);
      return { success: true };
    }));
  }),

  // Update inventory item and sync changes to linked sale_items
  updateWithSync: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    id: z.string(),
    requestId: operationRequestId.optional(),
    data: z.object({
      name: z.string().optional(),
      model: z.string().optional(),
      color: z.string().optional(),
      imei: z.string().optional(),
      storage: z.string().optional(),
      supplierId: z.string().optional(),
      productType: z.enum(["phone", "accessory", "spare_part", "other"]).optional(),
      purchasePriceDinar: z.number().finite().nonnegative().optional(),
      purchasePriceUSD: z.number().finite().nonnegative().optional(),
      salePriceDinar: z.number().finite().nonnegative().optional(),
      salePriceUSD: z.number().finite().nonnegative().optional(),
      quantity: positiveQuantity.optional(),
      minQuantity: nonNegativeQuantity.optional(),
      barcode: z.string().optional(),
      category: z.string().optional(),
      imageUrl: z.string().optional(),
      notes: z.string().optional(),
    }),
  })).mutation(async ({ input, ctx }) => {
    if (input.data.quantity !== undefined) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "لا يمكن تعديل كمية المخزون مباشرةً. استخدم جرد المخزون أو إضافة كمية موثقة.",
      });
    }
    const updateData: any = { ...input.data };
    if (input.data.purchasePriceUSD !== undefined) {
      updateData.purchasePriceUSD = String(input.data.purchasePriceUSD);
    }
    assertInventoryEditMoney(input.data);
    // One transaction: the inventory write and the linked sale-item sync commit together or not at all.
    return db.transaction(async (tx) => inventoryOperation(tx, ctx.user, "inventory.updateWithSync", input, async () => {
    if (touchesInventoryCost(input.data) && v2Enabled(ctx.user.storeId, "freight")) await lockStoreFinance(ctx.user.storeId, tx);
    await assertAccountingPeriodOpen({storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx});
    const [item] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, input.id), eq(schema.inventory.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!item) throw new TRPCError({code:"NOT_FOUND", message:"العنصر غير موجود"});
    assertStableTracking(item, input.data);
    await assertImeiEditAllowed(ctx.user.storeId, input.id, input.data, updateData, tx);
    await writeInventoryEdit({ storeId: ctx.user.storeId, id: input.id, data: input.data, set: updateData, executor: tx as any });
    
    await recordCostChange(tx, ctx.user, item, input.data);
    // Find linked sale_items and update them (for phones)
    const linkedSaleItems = await tx.select().from(schema.saleItems).where(and(
      eq(schema.saleItems.inventoryId, input.id),
      eq(schema.saleItems.storeId, ctx.user.storeId),
    ));
    
    for (const saleItem of linkedSaleItems) {
      const saleUpdateData: any = {};
      if (input.data.name !== undefined) saleUpdateData.name = input.data.name;
      if (input.data.model !== undefined) saleUpdateData.model = input.data.model;
      if (input.data.color !== undefined) saleUpdateData.color = input.data.color;
      if (input.data.imei !== undefined) saleUpdateData.imei = updateData.imei;
      if (input.data.storage !== undefined) saleUpdateData.storage = input.data.storage;
      
      if (Object.keys(saleUpdateData).length > 0) {
        await tx.update(schema.saleItems).set(saleUpdateData).where(and(
          eq(schema.saleItems.id, saleItem.id),
          eq(schema.saleItems.storeId, ctx.user.storeId),
        ));
      }
    }
    
    return { success: true, updatedSaleItems: linkedSaleItems.length };
    }));
  }),

  // Add stock to existing inventory item (for quantity-based products)
  addStock: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    id: z.string(),
    quantity: positiveQuantity,
    requestId: operationRequestId.optional(),
  })).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => inventoryOperation(tx, ctx.user, "inventory.addStock", input, async () => {
      await assertAccountingPeriodOpen({storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx});
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      const [item] = await tx.select().from(schema.inventory).where(and(
        eq(schema.inventory.id, input.id),
        eq(schema.inventory.storeId, ctx.user.storeId),
      )).limit(1).for("update");
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود" });
      if (item.productType === "phone" || item.imei) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "إضافة كمية جماعية غير مسموحة للهواتف ذات IMEI" });
      }
      if (item.status !== "in_stock") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إضافة كمية إلى صنف خارج المخزون المتاح؛ استخدم إجراء إرجاع أو تسوية موثق" });
      }
      const recordedQuantity = Number(item.quantity);
      const reserved = Number(item.reservedQuantity ?? 0);
      if (!Number.isSafeInteger(recordedQuantity) || recordedQuantity < 0 || !Number.isSafeInteger(reserved) || reserved < 0 || reserved > recordedQuantity) throw new TRPCError({code:"PRECONDITION_FAILED",message:"رصيد أو حجز غير صالح؛ راجع التسوية قبل الإضافة"});
      if (item.totalCostDinar == null && item.purchasePriceDinar == null) throw new TRPCError({code:"BAD_REQUEST",message:"تعذر إثبات أثر القيمة: كلفة تاريخية مفقودة؛ راجع الأصل قبل الإضافة"});
      stockUnitCost(item);
      const newQuantity = recordedQuantity + input.quantity;
      if (!Number.isSafeInteger(newQuantity) || newQuantity > MAX_INVENTORY_QUANTITY) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "الكمية الناتجة غير صالحة" });
      }
      const movementId = nanoid();
      const movementDate = businessDate();
      assertStockRowChanged(await tx.update(schema.inventory).set({ quantity: newQuantity }).where(and(
        eq(schema.inventory.id, input.id),
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.quantity, recordedQuantity), eq(schema.inventory.status, "in_stock"),
      )));
      await tx.insert(schema.inventoryMovements).values({
        id: movementId, storeId: ctx.user.storeId, inventoryItemId: item.id,
        movementType: "adjustment", quantity: input.quantity, productName: item.name,
        productType: item.productType, imei: item.imei, source: "stock_adjustment",
        destination: "inventory", referenceType: "adjustment", referenceId: item.id,
        performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId,
        performedByEmployeeId: attribution.employeeId, notes: `إضافة مخزون موثقة: +${input.quantity}`,
        movementDate,
      });
      await postInventoryLedger(tx, {actor: ctx.user, item, postingId: movementId, eventType: "adjustment", quantityBefore: recordedQuantity, quantityAfter: newQuantity, sourceType: "adjustment", sourceDocument: item.id});
      return { success: true, newQuantity, movementId };
    }));
  }),

  stockCount: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    id: z.string(),
    physicalQuantity: nonNegativeQuantity,
    countDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
    requestId: operationRequestId.optional(),
    notes: z.string().max(500).optional(),
    operation: z.enum(["count", "damage", "loss"]).default("count"),
    expectedQuantity: nonNegativeQuantity.optional(),
  }).superRefine((input, refinement) => {
    if (input.operation !== "count" && input.expectedQuantity === undefined) refinement.addIssue({ code: z.ZodIssueCode.custom, path: ["expectedQuantity"], message: "كمية النظام المتوقعة مطلوبة للتلف أو الفقد / Expected quantity is required for damage or loss" });
  })).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => inventoryOperation(tx, ctx.user, "inventory.stockCount", input, async () => {
      await assertAccountingPeriodOpen({storeId: ctx.user.storeId, effectiveDate: input.countDate, executor: tx});
      const [item] = await tx.select().from(schema.inventory).where(and(
        eq(schema.inventory.id, input.id),
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.status, "in_stock"),
        sql`NOT EXISTS (SELECT 1 FROM maintenance AS count_maintenance WHERE count_maintenance.store_id = ${ctx.user.storeId} AND count_maintenance.status NOT IN ('completed', 'cancelled') AND (count_maintenance.inventory_id = ${schema.inventory.id} OR count_maintenance.purchase_id = ${schema.inventory.purchaseId}))`,
      )).limit(1).for("update");
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "الصنف غير موجود أو ليس متاحاً للجرد في متجرك" });
      const { recordedQuantity, difference } = validateInventoryCount(item, input.physicalQuantity, input.operation, input.notes, input.expectedQuantity);
      assertCountPosition(item, input.physicalQuantity);
      const operationNote = input.operation === "count" ? input.notes : `${input.operation === "damage" ? "تلف / Damage" : "فقد / Loss"}: ${input.notes!.trim()}`;
      // A no-op count does not depend on changed-row vs matched-row driver flags.
      if (difference !== 0) assertStockRowChanged(await tx.update(schema.inventory).set({ quantity: input.physicalQuantity }).where(and(eq(schema.inventory.id, item.id), eq(schema.inventory.storeId, ctx.user.storeId), eq(schema.inventory.quantity, recordedQuantity), eq(schema.inventory.status, "in_stock"))));
      const countMovementId = nanoid();
      await tx.insert(schema.inventoryMovements).values({
        id: countMovementId, storeId: ctx.user.storeId, inventoryItemId: item.id,
        movementType: "stock_count", quantity: difference, productName: item.name, productType: item.productType,
        imei: item.imei, source: "stock_count", destination: "inventory", referenceType: "stock_count", referenceId: item.id,
        performedBy: ctx.user.name || ctx.user.userId, performedByUserId: ctx.user.userId, notes: formatStockCountNote({ physicalQuantity: input.physicalQuantity, recordedQuantity, difference, notes: operationNote }),
        movementDate: input.countDate,
      });
      await postInventoryLedger(tx, {actor: ctx.user, item, postingId: countMovementId, eventType: input.operation, quantityBefore: recordedQuantity, quantityAfter: input.physicalQuantity, sourceType: "stock_count", sourceDocument: item.id, date: input.countDate, notes: operationNote});
      return { success: true, itemId: item.id, recordedQuantity, physicalQuantity: input.physicalQuantity, difference };
    }));
  }),

  writeOff: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    id: z.string().min(1), requestId: operationRequestId.optional(),
    reason: z.string().trim().min(5).max(500), kind: z.enum(["loss", "permanent_damage"]),
    businessDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
    confirmPermanent: z.literal(true), financialTreatment: z.literal("stock_only_pending_accounting_review"),
  })).mutation(async ({ input, ctx }) => {
    if (!["store_admin", "admin", "root"].includes(ctx.user.role)) throw new TRPCError({code:"FORBIDDEN", message:"شطب الجهاز يتطلب اعتماد مالك المتجر"});
    return db.transaction(async tx => inventoryOperation(tx, ctx.user, "inventory.writeOff", input, async () => {
      await assertAccountingPeriodOpen({storeId: ctx.user.storeId, effectiveDate: input.businessDate, executor: tx});
      const result=await writeOffStock(tx,ctx.user,{...input,inventoryId:input.id});
      return {...result,success:true,itemId:result.inventoryId};
    }));
  }),

  // Advisory only: the deletion transaction repeats these guards under its store lock.
  deletionInfo: protectedProcedure.use(requirePermission("inventoryManage")).input(z.string()).query(async ({ input, ctx }) => {
    const [item] = await db.select().from(schema.inventory).where(and(eq(schema.inventory.id, input), eq(schema.inventory.storeId, ctx.user.storeId))).limit(1);
    if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "عنصر المخزون غير موجود في متجرك / Inventory item not found" });
    let reason: string | null = inventoryDeleteReason(item);
    if (!reason) {
      const [sale] = await db.select({ id: schema.saleItems.id }).from(schema.saleItems).where(and(eq(schema.saleItems.inventoryId, item.id), eq(schema.saleItems.storeId, ctx.user.storeId))).limit(1);
      if (sale) reason = "sale";
    }
    if (!reason) {
      const [part] = await db.select({ id: schema.maintenanceParts.id }).from(schema.maintenanceParts).where(eq(schema.maintenanceParts.inventoryId, item.id)).limit(1);
      if (part) reason = "maintenance_part";
    }
    if (!reason) {
      const [linkedMaintenance] = await db.select({ id: schema.maintenance.id }).from(schema.maintenance).where(and(eq(schema.maintenance.storeId, ctx.user.storeId), eq(schema.maintenance.inventoryId, item.id), sql`${schema.maintenance.purchaseId} IS NOT NULL`)).limit(1);
      if (linkedMaintenance) reason = "maintenance";
    }
    return { allowed: !reason, reason, purchaseId: item.purchaseId || null, manualStock: item.supplierId === EXISTING_STOCK_SUPPLIER_ID, retentionDays: 30, name: item.name, quantity: item.quantity };
  }),

  delete: protectedProcedure.use(requirePermission("inventoryManage")).use(auditInventoryDelete).input(z.union([z.string(), z.object({id: z.string(), expectedQuantity: z.number().int().nonnegative()}).strict()])).mutation(async ({ input: request, ctx }) => {
    const input = typeof request === "string" ? request : request.id;
    return db.transaction(async (tx) => {
      // Same store-first lock order as trash restore, so a delete and a restore of shared spare-part stock cannot deadlock.
      await lockStoreFinance(ctx.user.storeId, tx);
      const [item] = await tx.select().from(schema.inventory).where(and(
        eq(schema.inventory.id, input),
        eq(schema.inventory.storeId, ctx.user.storeId),
        sql`NOT EXISTS (SELECT 1 FROM ${schema.saleItems} WHERE ${schema.saleItems.inventoryId} = ${schema.inventory.id} AND ${schema.saleItems.storeId} = ${ctx.user.storeId})`,
        sql`NOT EXISTS (SELECT 1 FROM ${schema.maintenanceParts} WHERE ${schema.maintenanceParts.inventoryId} = ${schema.inventory.id})`,
      )).limit(1).for("update");
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "عنصر المخزون غير موجود في متجرك أو محمي بارتباط بيع أو قطع صيانة / Item not found or protected by sale/maintenance-part history" });

      if (["written_off","voided","returned","used"].includes(item.status)) throw new TRPCError({code:"PRECONDITION_FAILED",message:"تصرف نهائي محفوظ للتاريخ؛ لا يمكن حذفه"});

      // Purchases are historical financial records, not disposable stock. This also
      // protects customer purchases and legacy links whose purchase row is missing.
      // Check the locked row before any trash, maintenance, or movement mutation.
      if (item.purchaseId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن حذف صنف مخزون مرتبط بشراء من مورد أو زبون حفاظاً على سجل الشراء وحركات المخزون. راجع سجل المشتريات واستخدم إجراء الإرجاع أو تسوية المخزون الموثق المناسب بدلاً من الحذف. / Purchase-linked inventory cannot be deleted. Review the purchase record and use the appropriate documented return or stock adjustment instead.",
        });
      }

      if (typeof request !== "string" && item.quantity !== request.expectedQuantity) {
        throw new TRPCError({code:"CONFLICT", message:"تغيّرت كمية الصنف. راجع الكمية الجديدة قبل التأكيد / Quantity changed. Check the new quantity before confirming"});
      }
      const [durableHistory] = await tx.select({id: rem24InventoryLedger.id}).from(rem24InventoryLedger).where(and(eq(rem24InventoryLedger.storeId, ctx.user.storeId), eq(rem24InventoryLedger.inventoryIdentity, `inventory:${item.id}`))).limit(1);
      // A durable posting keeps the identity and snapshots even when a genuinely unlinked operational row is archived below.
      const protectedReason = inventoryDeleteReason(item);
      if (protectedReason) throw new TRPCError({ code: "PRECONDITION_FAILED", message: protectedReason === "sale" ? "الصنف مرتبط بسجل بيع؛ استخدم سجل البيع أو الإرجاع الموثق / Sale-linked stock cannot be deleted" : "الصنف محجوز؛ راجع طلبات الصيانة قبل الحذف / Reserved stock cannot be deleted" });

      const [approvedOpening]=v2Enabled(ctx.user.storeId,'stock')?await tx.select({id:stockOpenings.id}).from(stockOpenings).where(and(eq(stockOpenings.storeId,ctx.user.storeId),eq(stockOpenings.identity,`inventory:${item.id}`))).limit(1):[];
      if (durableHistory || approvedOpening) {
        // Historical identities never enter the destructive trash/maintenance cleanup below.
        if (item.status==='archived') throw new TRPCError({code:'CONFLICT',message:'الهوية مؤرشفة بالفعل؛ لا تكرر إخراج المخزون'});
        if (item.status==='in_maintenance'||item.itemStatus==='in_maintenance') throw new TRPCError({code:'PRECONDITION_FAILED',message:'أعد الجهاز من الصيانة قبل أرشفة هويته'});
        const [activeRepair]=await tx.select({id:schema.maintenance.id}).from(schema.maintenance).where(and(eq(schema.maintenance.storeId,ctx.user.storeId),eq(schema.maintenance.inventoryId,item.id),sql`${schema.maintenance.status} NOT IN ('completed','cancelled')`)).limit(1).for('update');
        if(activeRepair)throw new TRPCError({code:'PRECONDITION_FAILED',message:'صيانة نشطة للهوية؛ لا يمكن أرشفتها قبل استعادة الحيازة'});
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:businessDate(),executor:tx});
        const state=stockState(item);
        const after={...item,status:'archived',reservedQuantity:0};
        await postInventoryMovement(tx,{actor:ctx.user,item,after,movementType:'out',quantityBefore:state.physical,quantityAfter:0,ownershipDelta:-state.owned,physicalDelta:-state.physical,reservationDelta:-state.reserved,valuationDeltaDinar:-Number(state.value),maintenanceDeltaDinar:-Number(state.maintenance),sourceType:'inventory_archive',sourceDocument:item.id,notes:'أرشفة مع حفظ الهوية وجميع المستندات؛ ليست مصروف شطب معتمداً'});
        assertStockRowChanged(await tx.update(schema.inventory).set({status:'archived',reservedQuantity:0}).where(and(eq(schema.inventory.id,item.id),eq(schema.inventory.storeId,ctx.user.storeId),eq(schema.inventory.status,item.status))));
        return {success:true,archived:true,identity:`inventory:${item.id}`,financialTreatment:'stock_only_pending_accounting_review'};
      }

      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      // Genuinely unlinked devices may still have internal maintenance to archive.
      const relatedMaintenance = await tx.select().from(schema.maintenance).where(and(
        eq(schema.maintenance.storeId, ctx.user.storeId),
        eq(schema.maintenance.inventoryId, item.id),
      )).for("update");
      const maintenanceIds = relatedMaintenance.map((record) => record.id);
      const relatedParts = maintenanceIds.length > 0
        ? await tx.select().from(schema.maintenanceParts)
          .where(inArray(schema.maintenanceParts.maintenanceId, maintenanceIds))
          .for("update")
        : [];
      const relatedMovements = await tx.select().from(schema.inventoryMovements).where(and(
        eq(schema.inventoryMovements.storeId, ctx.user.storeId),
        or(
          eq(schema.inventoryMovements.inventoryItemId, item.id),
          ...(maintenanceIds.length > 0 ? [inArray(schema.inventoryMovements.referenceId, maintenanceIds)] : []),
        ),
      )).for("update");
      // These live events belong exclusively to internal maintenance. Snapshot them with
      // the parent records before deleting so no event remains orphaned after cleanup.
      const relatedEvents = maintenanceIds.length > 0
        ? await tx.select().from(schema.maintenanceEvents).where(and(
          eq(schema.maintenanceEvents.storeId, ctx.user.storeId),
          eq(schema.maintenanceEvents.maintenanceType, "internal"),
          inArray(schema.maintenanceEvents.maintenanceId, maintenanceIds),
        )).for("update")
        : [];

      if (relatedMaintenance.some(record => Boolean(record.purchaseId))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "الصيانة مرتبطة بشراء؛ راجع سجل الصيانة / Purchase-linked maintenance cannot be deleted here" });
      const returnedParts: Array<{ partId: string; inventoryId: string; quantity: number; movementId: string }> = [];
      const skippedParts: Array<{ partId: string }> = [];
      // Fixed lock order across concurrent deletes that share spare-part stock; every quantity is validated before the first write.
      const orderedParts = [...relatedParts].sort((a, b) => (a.inventoryId < b.inventoryId ? -1 : a.inventoryId > b.inventoryId ? 1 : (a.id < b.id ? -1 : 1)));
      const returnTotals = new Map<string, number>();
      const plan: Array<{part: typeof orderedParts[number]; parent: typeof relatedMaintenance[number]; partInventory: typeof schema.inventory.$inferSelect; before: number}> = [];
      for (const part of orderedParts) {
        const parent = relatedMaintenance.find((record) => record.id === part.maintenanceId);
        if (!parent || parent.status === "completed" || part.inventoryId === item.id) continue;
        if (!Number.isSafeInteger(part.quantity) || part.quantity < 1 || part.quantity > 2147483647) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "كمية قطعة في صيانة هذا الجهاز غير صالحة؛ صحّح سجل الصيانة قبل حذف الجهاز" });
        }
        const [partInventory] = await tx.select().from(schema.inventory).where(and(
          eq(schema.inventory.id, part.inventoryId),
          eq(schema.inventory.storeId, ctx.user.storeId),
        )).limit(1).for("update");
        if (!partInventory) { skippedParts.push({ partId: part.id }); continue; }
        if (partInventory.productType !== "spare_part" || partInventory.imei || !["in_stock","used","sold"].includes(partInventory.status) || partInventory.saleId || ["in_maintenance","needs_maintenance"].includes(partInventory.itemStatus || "")) throw new TRPCError({code:"CONFLICT",message:"هوية أو حيازة قطعة الصيانة تغيرت؛ لا تعِد وحدات إلى صنف آخر"});
        assertCountPosition(partInventory, Number(partInventory.quantity));
        if (!Number.isSafeInteger(part.costDinar) || part.costDinar < 0) throw new TRPCError({code:"PRECONDITION_FAILED",message:"لقطة كلفة القطعة مفقودة أو غير صالحة؛ لا تستخدم سعر اليوم"});
        const total = (returnTotals.get(partInventory.id) || 0) + part.quantity;
        if (!Number.isSafeInteger(Number(partInventory.quantity)) || Number(partInventory.quantity) < 0 || Number(partInventory.quantity) + total > 2147483647) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "كمية قطعة الغيار المخزنة لا تسمح بإعادة القطع؛ راجع المخزون قبل حذف الجهاز" });
        }
        returnTotals.set(partInventory.id, total);
        plan.push({part, parent, partInventory, before: Number(partInventory.quantity) + (total - part.quantity)});
      }
      for (const {part, parent, partInventory, before} of plan) {
        assertStockRowChanged(await tx.update(schema.inventory).set({
          quantity: sql`${schema.inventory.quantity} + ${part.quantity}`,
          status: "in_stock",
        }).where(and(eq(schema.inventory.id, part.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId), eq(schema.inventory.quantity, before))));
        const cleanupMovementId = nanoid();
        await postStockWriterMovement(tx, { actor:ctx.user,item:partInventory,quantityBefore:before,quantityAfter:before+part.quantity,unitCostDinar:part.costDinar, movement: {
          id: cleanupMovementId, storeId: ctx.user.storeId, inventoryItemId: partInventory.id,
          movementType: "in", quantity: part.quantity, productName: partInventory.name,
          productType: partInventory.productType, imei: partInventory.imei, source: "maintenance",
          destination: "inventory", referenceType: "inventory_deletion_cleanup", referenceId: item.id,
          performedBy: ctx.user.name || ctx.user.userId, performedByUserId: attribution.userId,
          performedByEmployeeId: attribution.employeeId,
          notes: `استعادة قطعة بسبب حذف الجهاز المرتبط بالصيانة ${parent.id}`,
          movementDate: businessDate(),
        } });
        returnedParts.push({ partId: part.id, inventoryId: partInventory.id, quantity: part.quantity, movementId: cleanupMovementId });
      }
      if (durableHistory) await postInventoryMovement(tx, {actor:ctx.user,item,movementType:"out",quantityBefore:inventoryPhysicalQuantity(item),quantityAfter:0,sourceType:"inventory_archive",sourceDocument:item.id,notes:"أرشفة صف غير مرتبط؛ تحفظ الهوية واللقطة في دفتر دائم. الاستعادة تتطلب حركة عكس موثقة."});
      const trashId = nanoid();
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);
      await tx.insert(schema.trash).values({
        id: trashId,
        userId: ctx.user.userId,
        storeId: ctx.user.storeId,
        itemType: "inventory",
        originalId: input,
        itemData: JSON.stringify(item),
        // returnedParts lists exactly what this delete put back on the shelf, so a restore can consume it again (PUR-07).
        relatedData: JSON.stringify({ maintenance: relatedMaintenance, parts: relatedParts, movements: relatedMovements, events: relatedEvents, returnedParts, skippedParts }),
        deletedAt: new Date(),
        deletedBy: ctx.user.userId,
        expiresAt,
      });

      if (maintenanceIds.length > 0) {
        await tx.delete(schema.maintenanceEvents).where(and(
          eq(schema.maintenanceEvents.storeId, ctx.user.storeId),
          eq(schema.maintenanceEvents.maintenanceType, "internal"),
          inArray(schema.maintenanceEvents.maintenanceId, maintenanceIds),
        ));
        await tx.update(schema.inventoryMovements).set({ referenceType: "maintenance_archived" }).where(and(
          eq(schema.inventoryMovements.storeId, ctx.user.storeId),
          inArray(schema.inventoryMovements.referenceId, maintenanceIds),
          eq(schema.inventoryMovements.referenceType, "maintenance"),
          sql`NOT EXISTS (SELECT 1 FROM xm_inventory_ledger AS posted WHERE posted.store_id = ${ctx.user.storeId} AND posted.posting_id = ${schema.inventoryMovements.id})`,
        ));
        await tx.delete(schema.maintenanceParts).where(inArray(schema.maintenanceParts.maintenanceId, maintenanceIds));
        await tx.delete(schema.maintenance).where(and(
          inArray(schema.maintenance.id, maintenanceIds),
          eq(schema.maintenance.storeId, ctx.user.storeId),
        ));
      }
      await tx.update(schema.inventoryMovements).set({ inventoryItemId: null }).where(and(
        eq(schema.inventoryMovements.storeId, ctx.user.storeId),
        eq(schema.inventoryMovements.inventoryItemId, item.id),
        sql`NOT EXISTS (SELECT 1 FROM xm_inventory_ledger AS posted WHERE posted.store_id = ${ctx.user.storeId} AND posted.posting_id = ${schema.inventoryMovements.id})`,
      ));
      assertStockRowChanged(await tx.delete(schema.inventory).where(and(eq(schema.inventory.id, input), eq(schema.inventory.storeId, ctx.user.storeId))));
      return { success: true };
    });
  }),

  markAsSold: protectedProcedure.use(requirePermission("salesAdd")).input(z.object({
    id: z.string(),
    saleId: z.string(),
  }).strict()).mutation(async () => {
    throw new TRPCError({
      code: "METHOD_NOT_SUPPORTED",
      message: "تحديث المخزون يتم حصراً داخل معاملة البيع الذرية",
    });
  }),
});
