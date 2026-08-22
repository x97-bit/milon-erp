import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, sql, and, like, or, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { inventoryItemSchema, productTypeEnum } from "./schemas";
import { auditInventoryCreate, auditInventoryUpdate, auditInventoryDelete } from "./middleware/auditTrail";

export const inventoryRouter = router({
  // OPTIMIZED: Scoped maintenance query to store, parallel fetch
  list: protectedProcedure.use(requirePermission("inventoryView")).input(z.object({
    page: z.number().min(1).default(1).optional(),
    limit: z.number().min(1).max(200).default(50).optional(),
    search: z.string().optional(),
    productType: z.string().optional(),
    status: z.string().optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const page = input?.page || 1;
    const limit = input?.limit || 50;
    const offset = (page - 1) * limit;
    const search = input?.search;
    const productType = input?.productType;
    const statusFilter = input?.status;

    // Build where conditions
    const conditions = [eq(schema.inventory.storeId, storeId)];
    if (productType) conditions.push(eq(schema.inventory.productType, productType));
    if (statusFilter) conditions.push(eq(schema.inventory.status, statusFilter));
    if (search) {
      conditions.push(sql`(${schema.inventory.name} LIKE ${`%${search}%`} OR ${schema.inventory.model} LIKE ${`%${search}%`} OR ${schema.inventory.imei} LIKE ${`%${search}%`} OR ${schema.inventory.barcode} LIKE ${`%${search}%`})`);
    }

    const whereClause = and(...conditions);

    // Parallel fetch: paginated inventory + count + active maintenance
    const [items, [totalResult], maintenanceRecords] = await Promise.all([
      db.select().from(schema.inventory)
        .where(whereClause)
        .orderBy(desc(schema.inventory.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.inventory)
        .where(whereClause),
      db.select({ purchaseId: schema.maintenance.purchaseId }).from(schema.maintenance)
        .where(and(
          eq(schema.maintenance.storeId, storeId),
          sql`${schema.maintenance.status} != 'completed'`
        )),
    ]);

    const total = Number(totalResult?.count || 0);
    const maintenancePurchaseIds = new Set(maintenanceRecords.map(m => m.purchaseId));
    const filteredItems = items.filter(item => !maintenancePurchaseIds.has(item.purchaseId || ''));

    return {
      items: filteredItems,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNext: page * limit < total, hasPrev: page > 1 },
    };
  }),

  // OPTIMIZED: Scoped maintenance query to store, parallel fetch
  listAvailable: protectedProcedure.use(requirePermission("inventoryView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const [items, maintenanceRecords] = await Promise.all([
      db.select().from(schema.inventory)
        .where(and(eq(schema.inventory.status, "in_stock"), eq(schema.inventory.storeId, storeId)))
        .orderBy(desc(schema.inventory.createdAt)),
      db.select({ purchaseId: schema.maintenance.purchaseId }).from(schema.maintenance)
        .where(and(
          eq(schema.maintenance.storeId, storeId),
          sql`${schema.maintenance.status} != 'completed'`
        )),
    ]);
    const maintenancePurchaseIds = new Set(maintenanceRecords.map(m => m.purchaseId));
    return items.filter(item => {
      if (maintenancePurchaseIds.has(item.purchaseId || '')) return false;
      if (item.productType !== "phone" && (item.quantity || 0) <= 0) return false;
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

  // Get low stock items (quantity <= minQuantity)
  lowStock: protectedProcedure.use(requirePermission("inventoryView")).query(async ({ input, ctx }) => {
    const items = await db.select().from(schema.inventory)
      .where(and(
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.status, "in_stock"),
        sql`${schema.inventory.productType} != 'phone'`,
        sql`${schema.inventory.quantity} <= ${schema.inventory.minQuantity}`
      ));
    return items;
  }),

  create: protectedProcedure.use(requirePermission("inventoryManage")).use(auditInventoryCreate).input(inventoryItemSchema).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    
    // Prevent duplicate IMEI within same store
    if (input.imei && input.imei.trim()) {
      const existing = await db.select({ id: schema.inventory.id }).from(schema.inventory)
        .where(and(
          eq(schema.inventory.imei, input.imei.trim()),
          eq(schema.inventory.storeId, ctx.user.storeId),
          eq(schema.inventory.status, "in_stock")
        ))
        .limit(1);
      if (existing.length > 0) {
        throw new TRPCError({ code: "CONFLICT", message: `IMEI ${input.imei} موجود مسبقاً في المخزون` });
      }
    }
    
    // For phones, set quantity to 1 always
    const quantity = input.productType === "phone" ? 1 : input.quantity;
    
    await db.insert(schema.inventory).values({
      id,
      userId: ctx.user.userId,
      storeId: ctx.user.storeId,
      productType: input.productType,
      name: input.name,
      model: input.model || input.name, // backward compat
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
  }),

  createBulk: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    items: z.array(inventoryItemSchema),
  })).mutation(async ({ input, ctx }) => {
    const ids: string[] = [];
    for (const item of input.items) {
      const id = nanoid();
      const quantity = item.productType === "phone" ? 1 : item.quantity;
      await db.insert(schema.inventory).values({
        id,
        userId: ctx.user.userId,
        storeId: ctx.user.storeId,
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
    return { ids };
  }),

  update: protectedProcedure.use(requirePermission("inventoryManage")).use(auditInventoryUpdate).input(z.object({
    id: z.string(),
    data: inventoryItemSchema.partial(),
  })).mutation(async ({ input, ctx }) => {
    const updateData: any = { ...input.data };
    if (input.data.purchasePriceUSD !== undefined) {
      updateData.purchasePriceUSD = String(input.data.purchasePriceUSD);
    }
    if (input.data.purchasePricePerUnit !== undefined) {
      updateData.purchasePricePerUnit = String(input.data.purchasePricePerUnit);
    }
    await db.update(schema.inventory).set(updateData).where(and(eq(schema.inventory.id, input.id), eq(schema.inventory.storeId, ctx.user.storeId)));
    return { success: true };
  }),

  // Update inventory item and sync changes to linked sale_items
  updateWithSync: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    id: z.string(),
    data: z.object({
      name: z.string().optional(),
      model: z.string().optional(),
      color: z.string().optional(),
      imei: z.string().optional(),
      storage: z.string().optional(),
      supplierId: z.string().optional(),
      productType: z.enum(["phone", "accessory", "spare_part", "other"]).optional(),
      purchasePriceDinar: z.number().optional(),
      purchasePriceUSD: z.number().optional(),
      salePriceDinar: z.number().optional(),
      salePriceUSD: z.number().optional(),
      quantity: z.number().optional(),
      minQuantity: z.number().optional(),
      barcode: z.string().optional(),
      category: z.string().optional(),
      imageUrl: z.string().optional(),
      notes: z.string().optional(),
    }),
  })).mutation(async ({ input, ctx }) => {
    const updateData: any = { ...input.data };
    if (input.data.purchasePriceUSD !== undefined) {
      updateData.purchasePriceUSD = String(input.data.purchasePriceUSD);
    }
    await db.update(schema.inventory).set(updateData).where(and(eq(schema.inventory.id, input.id), eq(schema.inventory.storeId, ctx.user.storeId)));
    
    // Find linked sale_items and update them (for phones)
    const linkedSaleItems = await db.select().from(schema.saleItems).where(eq(schema.saleItems.inventoryId, input.id));
    
    for (const saleItem of linkedSaleItems) {
      const saleUpdateData: any = {};
      if (input.data.name !== undefined) saleUpdateData.name = input.data.name;
      if (input.data.model !== undefined) saleUpdateData.model = input.data.model;
      if (input.data.color !== undefined) saleUpdateData.color = input.data.color;
      if (input.data.imei !== undefined) saleUpdateData.imei = input.data.imei;
      if (input.data.storage !== undefined) saleUpdateData.storage = input.data.storage;
      
      if (Object.keys(saleUpdateData).length > 0) {
        await db.update(schema.saleItems).set(saleUpdateData).where(eq(schema.saleItems.id, saleItem.id));
      }
    }
    
    return { success: true, updatedSaleItems: linkedSaleItems.length };
  }),

  // Add stock to existing inventory item (for quantity-based products)
  addStock: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    id: z.string(),
    quantity: z.number(),
  })).mutation(async ({ input, ctx }) => {
    const [item] = await db.select().from(schema.inventory).where(and(eq(schema.inventory.id, input.id), eq(schema.inventory.storeId, ctx.user.storeId)));
    if (!item) throw new TRPCError({ code: 'NOT_FOUND', message: 'العنصر غير موجود' });
    
    const newQuantity = (item.quantity || 0) + input.quantity;
    await db.update(schema.inventory)
      .set({ quantity: newQuantity, status: "in_stock" })
      .where(and(eq(schema.inventory.id, input.id), eq(schema.inventory.storeId, ctx.user.storeId)));
    
    return { success: true, newQuantity };
  }),

  delete: protectedProcedure.use(requirePermission("inventoryManage")).use(auditInventoryDelete).input(z.string()).mutation(async ({ input, ctx }) => {
    const inventoryItem = await db.select().from(schema.inventory).where(and(eq(schema.inventory.id, input), eq(schema.inventory.storeId, ctx.user.storeId)));
    
    if (inventoryItem.length > 0) {
      const item = inventoryItem[0];
      
      // Get related maintenance records
      let relatedMaintenance: any[] = [];
      if (item.purchaseId) {
        relatedMaintenance = await db.select().from(schema.maintenance).where(eq(schema.maintenance.purchaseId, item.purchaseId));
      }
      
      // Move to trash
      const trashId = nanoid();
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);
      
      await db.insert(schema.trash).values({
        id: trashId,
        userId: item.userId,
        itemType: "inventory",
        originalId: input,
        itemData: JSON.stringify(item),
        relatedData: relatedMaintenance.length > 0 ? JSON.stringify(relatedMaintenance) : null,
        deletedAt: new Date(),
        deletedBy: item.userId,
        expiresAt,
      });
      
      if (item.status === "sold" && item.productType === "phone") {
        // Find and update linked sale_items to remove inventory reference
        const linkedSaleItems = await db.select().from(schema.saleItems).where(eq(schema.saleItems.inventoryId, input));
        for (const saleItem of linkedSaleItems) {
          await db.update(schema.saleItems).set({ inventoryId: input }).where(eq(schema.saleItems.id, saleItem.id));
        }
      }
      
      // Delete related maintenance records if purchaseId exists
      if (item.purchaseId) {
        await db.delete(schema.maintenance).where(eq(schema.maintenance.purchaseId, item.purchaseId));
      }
    }
    
    await db.delete(schema.inventory).where(eq(schema.inventory.id, input));
    return { success: true };
  }),

  markAsSold: protectedProcedure.use(requirePermission("salesAdd")).input(z.object({
    id: z.string(),
    saleId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    await db.update(schema.inventory)
      .set({ status: "sold", saleId: input.saleId })
      .where(and(eq(schema.inventory.id, input.id), eq(schema.inventory.storeId, ctx.user.storeId)));
    return { success: true };
  }),
});
