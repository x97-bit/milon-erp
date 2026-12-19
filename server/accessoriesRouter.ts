import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, sql, and, like, or } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { isCanonicalBusinessDate, isBusinessDateRangeOrdered } from "../shared/businessDate";

// ============ ACCESSORIES ROUTER ============
export const accessoriesRouter = router({
  // ---- CATEGORIES ----
  categories: router({
    list: protectedProcedure.use(requirePermission("accessoriesView")).query(async ({ ctx }: any) => {
      const categories = await db.select().from(schema.accessoriesCategories)
        .where(eq(schema.accessoriesCategories.storeId, ctx.user.storeId))
        .orderBy(schema.accessoriesCategories.name);
      return categories;
    }),

    create: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
      name: z.string(),
      nameAr: z.string().optional(),
      description: z.string().optional(),
      icon: z.string().optional(),
    })).mutation(async ({ input, ctx }: any) => {
      const id = `cat-${nanoid(10)}`;
      await db.insert(schema.accessoriesCategories).values({
        id,
        storeId: ctx.user.storeId,
        name: input.name,
        nameAr: input.nameAr || null,
        description: input.description || null,
        icon: input.icon || "package",
      });
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
      id: z.string(),
      name: z.string().optional(),
      nameAr: z.string().optional(),
      description: z.string().optional(),
      icon: z.string().optional(),
    })).mutation(async ({ input, ctx }: any) => {
      const { id, ...data } = input;
      const updateData: any = {};
      if (data.name !== undefined) updateData.name = data.name;
      if (data.nameAr !== undefined) updateData.nameAr = data.nameAr;
      if (data.description !== undefined) updateData.description = data.description;
      if (data.icon !== undefined) updateData.icon = data.icon;
      await db.update(schema.accessoriesCategories).set(updateData)
        .where(and(eq(schema.accessoriesCategories.id, id), eq(schema.accessoriesCategories.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({ id: z.string() })).mutation(async ({ input, ctx }: any) => {
      // Check if category has items
      const items = await db.select({ count: sql<number>`COUNT(*)` })
        .from(schema.accessoriesInventory)
        .where(and(
          eq(schema.accessoriesInventory.categoryId, input.id),
          eq(schema.accessoriesInventory.storeId, ctx.user.storeId),
        ));
      if (items[0]?.count > 0) {
        throw new Error("لا يمكن حذف الفئة - يوجد عناصر مرتبطة بها");
      }
      await db.delete(schema.accessoriesCategories)
        .where(and(eq(schema.accessoriesCategories.id, input.id), eq(schema.accessoriesCategories.storeId, ctx.user.storeId)));
      return { success: true };
    }),
  }),

  // ---- INVENTORY ----
  inventory: router({
    list: protectedProcedure.use(requirePermission("accessoriesView")).input(z.object({
      categoryId: z.string().optional(),
      status: z.string().optional(),
      search: z.string().optional(),
    }).optional()).query(async ({ input, ctx }: any) => {
      let query = db.select().from(schema.accessoriesInventory);
      
      const conditions: any[] = [eq(schema.accessoriesInventory.storeId, ctx.user.storeId)];
      if (input?.categoryId) {
        conditions.push(eq(schema.accessoriesInventory.categoryId, input.categoryId));
      }
      if (input?.status) {
        conditions.push(eq(schema.accessoriesInventory.status, input.status));
      }
      if (input?.search) {
        conditions.push(
          or(
            like(schema.accessoriesInventory.name, `%${input.search}%`),
            like(schema.accessoriesInventory.brand, `%${input.search}%`),
            like(schema.accessoriesInventory.model, `%${input.search}%`),
            like(schema.accessoriesInventory.barcode, `%${input.search}%`)
          )
        );
      }

      if (conditions.length > 0) {
        query = query.where(and(...conditions)) as any;
      }

            const items = await (query as any).orderBy(desc(schema.accessoriesInventory.createdAt)).limit(500);
      return items;
    }),
    getById: protectedProcedure.use(requirePermission("accessoriesView")).input(z.object({ id: z.string() })).query(async ({ input, ctx }: any) => {
      const [item] = await db.select().from(schema.accessoriesInventory)
        .where(and(eq(schema.accessoriesInventory.id, input.id), eq(schema.accessoriesInventory.storeId, ctx.user.storeId)));
      return item || null;
    }),

    create: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
      categoryId: z.string(),
      name: z.string(),
      brand: z.string().optional(),
      model: z.string().optional(),
      color: z.string().optional(),
      quantity: z.number().min(0),
      minQuantity: z.number().min(0).optional(),
      purchasePriceDinar: z.number().min(0),
      salePriceDinar: z.number().min(0),
      supplierId: z.string().optional(),
      barcode: z.string().optional(),
      sku: z.string().optional(),
      notes: z.string().optional(),
    })).mutation(async ({ input, ctx }: any) => {
      const [category] = await db.select({ id: schema.accessoriesCategories.id })
        .from(schema.accessoriesCategories)
        .where(and(
          eq(schema.accessoriesCategories.id, input.categoryId),
          eq(schema.accessoriesCategories.storeId, ctx.user.storeId),
        ))
        .limit(1);
      if (!category) {
        throw new TRPCError({ code: "NOT_FOUND", message: "فئة الإكسسوارات غير موجودة في متجرك" });
      }

      const id = nanoid(16);
      await db.insert(schema.accessoriesInventory).values({
        id,
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        categoryId: input.categoryId,
        name: input.name,
        brand: input.brand || null,
        model: input.model || null,
        color: input.color || null,
        quantity: input.quantity,
        minQuantity: input.minQuantity || 5,
        purchasePriceDinar: input.purchasePriceDinar,
        salePriceDinar: input.salePriceDinar,
        supplierId: input.supplierId || null,
        barcode: input.barcode || null,
        sku: input.sku || null,
        status: "active",
        notes: input.notes || null,
      });
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
      id: z.string(),
      categoryId: z.string().optional(),
      name: z.string().optional(),
      brand: z.string().optional(),
      model: z.string().optional(),
      color: z.string().optional(),
      quantity: z.number().min(0).optional(),
      minQuantity: z.number().min(0).optional(),
      purchasePriceDinar: z.number().min(0).optional(),
      salePriceDinar: z.number().min(0).optional(),
      supplierId: z.string().optional(),
      barcode: z.string().optional(),
      sku: z.string().optional(),
      status: z.string().optional(),
      notes: z.string().optional(),
    })).mutation(async ({ input, ctx }: any) => {
      const { id, ...data } = input;
      if (data.categoryId !== undefined) {
        const [category] = await db.select({ id: schema.accessoriesCategories.id })
          .from(schema.accessoriesCategories)
          .where(and(
            eq(schema.accessoriesCategories.id, data.categoryId),
            eq(schema.accessoriesCategories.storeId, ctx.user.storeId),
          ))
          .limit(1);
        if (!category) {
          throw new TRPCError({ code: "NOT_FOUND", message: "فئة الإكسسوارات غير موجودة في متجرك" });
        }
      }
      const updateData: any = {};
      Object.entries(data).forEach(([key, value]) => {
        if (value !== undefined) updateData[key] = value;
      });
      updateData.updatedAt = new Date();
      await db.update(schema.accessoriesInventory).set(updateData)
        .where(and(eq(schema.accessoriesInventory.id, id), eq(schema.accessoriesInventory.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({ id: z.string() })).mutation(async ({ input, ctx }: any) => {
      await db.delete(schema.accessoriesInventory)
        .where(and(eq(schema.accessoriesInventory.id, input.id), eq(schema.accessoriesInventory.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    // Add stock (increase quantity)
    addStock: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
      id: z.string(),
      quantity: z.number().int().min(1).max(2_147_483_647),
      purchasePriceDinar: z.number().int().min(0).max(2_147_483_647).optional(),
    })).mutation(async ({ input, ctx }: any) => db.transaction(async (tx: any) => {
      // Lock the row so two concurrent additions are applied one after the other, and
      // add inside the database instead of writing back a quantity computed from a stale read.
      const [item] = await tx.select().from(schema.accessoriesInventory)
        .where(and(eq(schema.accessoriesInventory.id, input.id), eq(schema.accessoriesInventory.storeId, ctx.user.storeId)))
        .limit(1)
        .for("update");
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود" });
      const newQuantity = Number(item.quantity || 0) + input.quantity;
      if (!Number.isSafeInteger(newQuantity) || newQuantity > 2_147_483_647) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "الكمية الإجمالية تتجاوز الحد المسموح" });
      }
      const updateData: any = { quantity: sql`${schema.accessoriesInventory.quantity} + ${input.quantity}`, updatedAt: new Date() };
      if (input.purchasePriceDinar !== undefined) {
        updateData.purchasePriceDinar = input.purchasePriceDinar;
      }
      // Update status if was out of stock
      if (item.status === "out_of_stock") {
        updateData.status = "active";
      }
      await tx.update(schema.accessoriesInventory).set(updateData).where(and(
        eq(schema.accessoriesInventory.id, input.id),
        eq(schema.accessoriesInventory.storeId, ctx.user.storeId),
      ));
      return { success: true, newQuantity };
    })),
    // Get low stock items
    lowStock: protectedProcedure.use(requirePermission("accessoriesView")).query(async ({ ctx }: any) => {
      const items = await db.select().from(schema.accessoriesInventory)
        .where(and(
          eq(schema.accessoriesInventory.storeId, ctx.user.storeId),
          sql`${schema.accessoriesInventory.quantity} <= ${schema.accessoriesInventory.minQuantity}`
        ));
      return items;
    }),

    // Stats
    stats: protectedProcedure.use(requirePermission("accessoriesView")).query(async ({ ctx }: any) => {
      const storeFilter = eq(schema.accessoriesInventory.storeId, ctx.user.storeId);
      const [totalItems] = await db.select({ count: sql<number>`COUNT(*)` }).from(schema.accessoriesInventory).where(storeFilter);
      const [totalValue] = await db.select({ 
        value: sql<number>`SUM(quantity * purchase_price_dinar)` 
      }).from(schema.accessoriesInventory).where(storeFilter);
      const [totalSaleValue] = await db.select({ 
        value: sql<number>`SUM(quantity * sale_price_dinar)` 
      }).from(schema.accessoriesInventory).where(storeFilter);
      const [lowStockCount] = await db.select({ count: sql<number>`COUNT(*)` })
        .from(schema.accessoriesInventory)
        .where(and(storeFilter, sql`quantity <= min_quantity`));
      const [outOfStock] = await db.select({ count: sql<number>`COUNT(*)` })
        .from(schema.accessoriesInventory)
        .where(and(storeFilter, eq(schema.accessoriesInventory.quantity, 0)));

      return {
        totalItems: totalItems?.count || 0,
        totalValue: totalValue?.value || 0,
        totalSaleValue: totalSaleValue?.value || 0,
        lowStockCount: lowStockCount?.count || 0,
        outOfStockCount: outOfStock?.count || 0,
      };
    }),
  }),

  // ---- SALES ----
  sales: router({
    list: protectedProcedure.use(requirePermission("accessoriesView")).input(z.object({
      startDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
      endDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
      search: z.string().optional(),
    }).refine(value => isBusinessDateRangeOrdered(value.startDate, value.endDate), { message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية" }).optional()).query(async ({ input, ctx }: any) => {
      let query = db.select().from(schema.accessoriesSales);
      
      const conditions: any[] = [eq(schema.accessoriesSales.storeId, ctx.user.storeId)];
      if (input?.startDate) {
        conditions.push(sql`${schema.accessoriesSales.saleDate} >= ${input.startDate}`);
      }
      if (input?.endDate) {
        conditions.push(sql`${schema.accessoriesSales.saleDate} <= ${input.endDate}`);
      }
      if (input?.search) {
        conditions.push(
          or(
            like(schema.accessoriesSales.customerName, `%${input.search}%`),
            like(schema.accessoriesSales.sellerName, `%${input.search}%`)
          )
        );
      }

      if (conditions.length > 0) {
        query = query.where(and(...conditions)) as any;
      }

            const sales = await (query as any).orderBy(desc(schema.accessoriesSales.createdAt)).limit(500);
      return sales;
    }),
    create: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
      inventoryItemId: z.string(),
      quantity: z.number().min(1),
      unitPrice: z.number().min(0),
      discount: z.number().min(0).optional(),
      customerName: z.string().optional(),
      sellerName: z.string().optional(),
      saleDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
      saleId: z.string().optional(),
      notes: z.string().optional(),
    })).mutation(async ({ input, ctx }: any): Promise<{ id: string; totalPrice: number }> => {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "مسار مبيعات الإكسسوارات القديم متوقف. استخدم المبيعات الموحدة إلى أن تكتمل الترحيل المحاسبي.",
      });
    }),

    delete: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({ id: z.string() })).mutation(async ({ input, ctx }: any) => {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "مسار حذف مبيعات الإكسسوارات القديم متوقف. استخدم المبيعات الموحدة وإجراء عكس موثق إلى أن تكتمل الترحيل المحاسبي.",
      });
    }),

    // Sales stats
    stats: protectedProcedure.use(requirePermission("accessoriesView")).input(z.object({
      startDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
      endDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    }).refine(value => isBusinessDateRangeOrdered(value.startDate, value.endDate), { message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية" }).optional()).query(async ({ input, ctx }: any) => {
      const conditions: any[] = [eq(schema.accessoriesSales.storeId, ctx.user.storeId)];
      if (input?.startDate) {
        conditions.push(sql`${schema.accessoriesSales.saleDate} >= ${input.startDate}`);
      }
      if (input?.endDate) {
        conditions.push(sql`${schema.accessoriesSales.saleDate} <= ${input.endDate}`);
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const [totalSales] = await db.select({ 
        count: sql<number>`COUNT(*)`,
        revenue: sql<number>`COALESCE(SUM(total_price), 0)`,
        totalQuantity: sql<number>`COALESCE(SUM(quantity), 0)`,
      }).from(schema.accessoriesSales).where(whereClause);

      return {
        totalSales: totalSales?.count || 0,
        totalRevenue: totalSales?.revenue || 0,
        totalQuantity: totalSales?.totalQuantity || 0,
      };
    }),
  }),
});
