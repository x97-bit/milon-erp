import { operationRequestId, withOperation } from "./operationReceipt";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { businessDate } from "../shared/businessDate";
import { postInventoryLedger, stockUnitCost } from "./rem24inventoryPosting";
import { assertStockRowChanged, assertCountPosition } from "./rem24inventorySafety";
import { linkLegacyStock } from "./v6DlegacyLink";
import { lockStoreFinance } from "./storeFinanceLock";

import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, sql, and, like, or } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { isCanonicalBusinessDate, isBusinessDateRangeOrdered } from "../shared/businessDate";

function legacyItem(row: any) { return {...row, productType:"accessory", totalCostDinar:row.purchasePriceDinar}; }
function assertLegacyMutable(row: any) {
  if (["migrated","archived"].includes(row.status)) throw new TRPCError({code:"PRECONDITION_FAILED",message:"هذا السجل محفوظ للتاريخ؛ استخدم هوية المخزون الموحد المرتبطة"});
  if (!['active','out_of_stock','inactive'].includes(row.status)) throw new TRPCError({code:"PRECONDITION_FAILED",message:"حالة السجل القديم غير صالحة للتصرف"});
  assertCountPosition(row, Number(row.quantity));
  if (row.purchasePriceDinar == null) throw new TRPCError({code:'BAD_REQUEST',message:'تعذر إثبات أثر القيمة: كلفة تاريخية مفقودة لسجل الإكسسوارات؛ راجع الأصل'});
  stockUnitCost(legacyItem(row));
}
async function legacyWrite<T>(tx: any, actor: any, kind: string, input: any, run: () => Promise<T>) {
  // Keyed writes must lock the store before withOperation takes the receipt lock.
  // Unkeyed writes enter run immediately: its transactional period guard already
  // locks the store before checking the period and before any business-row lock.
  // Do not gate that guard by V2/V6 enablement or move it outside the transaction.
  if (input.requestId !== undefined) await lockStoreFinance(actor.storeId, tx);
  return withOperation(tx, actor, kind, input, run);
}
async function legacyLedger(tx: any, actor: any, row: any, before: number, after: number, type: string, notes?: string, valuationDeltaDinar?: number) {
  const postingId = nanoid();
  await postInventoryLedger(tx,{actor,item:legacyItem(row),identity:`legacy_accessory:${row.id}`,postingId,eventType:type,quantityBefore:before,quantityAfter:after,sourceType:"legacy_accessory",sourceDocument:row.id,notes,valuationDeltaDinar});
  return postingId;
}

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
      requestId: operationRequestId.optional(),
      categoryId: z.string(),
      name: z.string(),
      brand: z.string().optional(),
      model: z.string().optional(),
      color: z.string().optional(),
      quantity: z.number().int().min(0).max(100_000),
      minQuantity: z.number().int().min(0).max(100_000).optional(),
      purchasePriceDinar: z.number().int().min(0).max(2_147_483_647),
      salePriceDinar: z.number().int().min(0).max(2_147_483_647),
      supplierId: z.string().optional(),
      barcode: z.string().optional(),
      sku: z.string().optional(),
      notes: z.string().optional(),
    })).mutation(async ({ input, ctx }: any) => db.transaction(async (tx: any) => legacyWrite(tx,ctx.user,"accessories.inventory.create",input,async()=>{
      await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:businessDate(),executor:tx});
      const [category] = await tx.select({ id: schema.accessoriesCategories.id })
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
      await tx.insert(schema.accessoriesInventory).values({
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
      await legacyLedger(tx,ctx.user,{...input,id,status:"active"},0,input.quantity,"opening","افتتاح سجل إكسسوارات قديم مستقل؛ غير متاح للبيع الموحد حتى التسوية");
      return { id };
    }))),

    update: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
      id: z.string(),
      requestId: operationRequestId.optional(),
      categoryId: z.string().optional(),
      name: z.string().optional(),
      brand: z.string().optional(),
      model: z.string().optional(),
      color: z.string().optional(),
      quantity: z.number().int().min(0).max(100_000).optional(),
      minQuantity: z.number().int().min(0).max(100_000).optional(),
      purchasePriceDinar: z.number().int().min(0).max(2_147_483_647).optional(),
      salePriceDinar: z.number().int().min(0).max(2_147_483_647).optional(),
      supplierId: z.string().optional(),
      barcode: z.string().optional(),
      sku: z.string().optional(),
      status: z.string().optional(),
      notes: z.string().optional(),
    })).mutation(async ({ input, ctx }: any) => {
      // Keep the legacy quantity key in validation so old clients fail explicitly,
      // rather than silently losing an intended adjustment or overwriting newer stock.
      if (input.quantity !== undefined) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "تعديل الوصف لا يغيّر الكمية. حدّث الصفحة واستخدم إضافة الكمية أو الجرد المنفصل." });
      }
      return db.transaction(async (tx: any) => legacyWrite(tx,ctx.user,"accessories.inventory.update",input,async()=>{
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:businessDate(),executor:tx});
        const { id, requestId: _requestId, quantity: _legacyQuantity, ...data } = input;
        const [item] = await tx.select()
          .from(schema.accessoriesInventory)
          .where(and(eq(schema.accessoriesInventory.id, id), eq(schema.accessoriesInventory.storeId, ctx.user.storeId)))
          .limit(1)
          .for("update");
        if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود" });
        assertLegacyMutable(item);
        if (data.status && ["migrated","archived"].includes(data.status)) throw new TRPCError({code:"BAD_REQUEST",message:"استخدم إجراء التسوية أو الأرشفة المعتمد"});
        if (data.status !== undefined && (!['active','out_of_stock'].includes(data.status) ||
            (data.status === 'out_of_stock' && item.quantity !== 0) || (data.status === 'active' && item.quantity === 0))) {
          throw new TRPCError({code:'BAD_REQUEST',message:'الحالة لا تغيّر ملكية أو كمية الرصيد؛ استخدم جرداً أو تسوية موثقة'});
        }
        if (data.categoryId !== undefined) {
          const [category] = await tx.select({ id: schema.accessoriesCategories.id })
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
        await tx.update(schema.accessoriesInventory).set(updateData)
          .where(and(eq(schema.accessoriesInventory.id, id), eq(schema.accessoriesInventory.storeId, ctx.user.storeId)));
        if (input.purchasePriceDinar !== undefined && input.purchasePriceDinar !== item.purchasePriceDinar) await legacyLedger(tx,ctx.user,{...item,purchasePriceDinar:input.purchasePriceDinar},item.quantity,item.quantity,"cost_adjustment","تصحيح كلفة السجل القديم دون إعادة تسعير تاريخ المبيعات",(input.purchasePriceDinar-item.purchasePriceDinar)*item.quantity);
        return { success: true };
      }));
    }),

    delete: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({id:z.string(),requestId:operationRequestId.optional()})).mutation(async ({input,ctx}:any)=>db.transaction(async(tx:any)=>legacyWrite(tx,ctx.user,"accessories.inventory.delete",input,async()=>{
      await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:businessDate(),executor:tx});
      const [item]=await tx.select().from(schema.accessoriesInventory).where(and(eq(schema.accessoriesInventory.id,input.id),eq(schema.accessoriesInventory.storeId,ctx.user.storeId))).limit(1).for("update");
      if (!item) throw new TRPCError({code:"NOT_FOUND",message:"العنصر غير موجود"});
      assertLegacyMutable(item);
      if (item.quantity!==0) throw new TRPCError({code:"PRECONDITION_FAILED",message:"سوّ الرصيد أو انقله إلى المخزون الموحد قبل الأرشفة؛ لا تحذف وحدات الرف"});
      assertStockRowChanged(await tx.update(schema.accessoriesInventory).set({status:"archived"}).where(and(eq(schema.accessoriesInventory.id,item.id),eq(schema.accessoriesInventory.storeId,ctx.user.storeId),eq(schema.accessoriesInventory.quantity,0),eq(schema.accessoriesInventory.status,item.status))));
      await legacyLedger(tx,ctx.user,item,0,0,"archive","أرشفة دون حذف تاريخ الهوية");
      return {success:true};
    }))),

    // Add stock (increase quantity)
    addStock: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
      id: z.string(),
      requestId: operationRequestId.optional(),
      quantity: z.number().int().min(1).max(2_147_483_647),
      purchasePriceDinar: z.number().int().min(0).max(2_147_483_647).optional(),
    })).mutation(async ({ input, ctx }: any) => db.transaction(async (tx: any) => legacyWrite(tx,ctx.user,"accessories.inventory.addStock",input,async()=>{
      await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:businessDate(),executor:tx});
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
      assertLegacyMutable(item);
      const updateData: any = { quantity: sql`${schema.accessoriesInventory.quantity} + ${input.quantity}`, updatedAt: new Date() };
      if (input.purchasePriceDinar !== undefined) {
        updateData.purchasePriceDinar = input.purchasePriceDinar;
      }
      // Update status if was out of stock
      if (item.status === "out_of_stock") {
        updateData.status = "active";
      }
      assertStockRowChanged(await tx.update(schema.accessoriesInventory).set(updateData).where(and(
        eq(schema.accessoriesInventory.id, input.id),
        eq(schema.accessoriesInventory.storeId, ctx.user.storeId),
        eq(schema.accessoriesInventory.quantity, item.quantity),eq(schema.accessoriesInventory.status,item.status),
      )));
      const nextCost=input.purchasePriceDinar ?? item.purchasePriceDinar;
      await legacyLedger(tx,ctx.user,{...item,purchasePriceDinar:nextCost},Number(item.quantity),newQuantity,"legacy_add","سياسة السجل القديم: السعر الجديد يستبدل كلفة الرصيد؛ ليست متوسطاً أو FIFO",newQuantity*nextCost-Number(item.quantity)*Number(item.purchasePriceDinar));
      return { success: true, newQuantity };
    }))),

    // Physical stock correction is separate from metadata and refuses a stale baseline.
    stockCount: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
      id: z.string(),
      requestId: operationRequestId.optional(),
      expectedQuantity: z.number().int().min(0).max(2_147_483_647),
      quantity: z.number().int().min(0).max(2_147_483_647),
    }).strict()).mutation(async ({ input, ctx }: any) => db.transaction(async (tx: any) => legacyWrite(tx,ctx.user,"accessories.inventory.stockCount",input,async()=>{
      await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:businessDate(),executor:tx});
      const [item] = await tx.select().from(schema.accessoriesInventory)
        .where(and(eq(schema.accessoriesInventory.id, input.id), eq(schema.accessoriesInventory.storeId, ctx.user.storeId)))
        .limit(1)
        .for("update");
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "العنصر غير موجود" });
      assertLegacyMutable(item);
      if (Number(item.quantity) !== input.expectedQuantity) {
        throw new TRPCError({ code: "CONFLICT", message: "تغيّرت كمية المخزون. حدّث القائمة وأعد فتح الجرد قبل الحفظ." });
      }
      const difference = input.quantity - input.expectedQuantity;
      if (difference !== 0) {
        const updateData: any = { quantity: input.quantity, updatedAt: new Date() };
        if (input.quantity === 0 && item.status === "active") updateData.status = "out_of_stock";
        if (input.quantity > 0 && item.status === "out_of_stock") updateData.status = "active";
        assertStockRowChanged(await tx.update(schema.accessoriesInventory).set(updateData).where(and(
          eq(schema.accessoriesInventory.id, input.id),
          eq(schema.accessoriesInventory.storeId, ctx.user.storeId),
          eq(schema.accessoriesInventory.quantity,input.expectedQuantity),eq(schema.accessoriesInventory.status,item.status),
        )));
      }
      const postingId = await legacyLedger(tx,ctx.user,item,input.expectedQuantity,input.quantity,"stock_count","جرد صريح لسجل الإكسسوارات القديم");
      return { success: true, newQuantity: input.quantity, difference, postingId };
    }))),

    reconcile: protectedProcedure.use(requirePermission("accessoriesManage", "inventoryManage")).input(z.object({
      id:z.string(), requestId:operationRequestId.optional(), expectedQuantity:z.number().int().min(1).max(100_000),
      mode:z.enum(["move_to_unified","already_in_unified"]), targetInventoryId:z.string().optional(),
      reason:z.string().trim().min(5).max(500), confirmPhysicalIdentity:z.literal(true),
    }).superRefine((v,c)=>{if(v.mode==="already_in_unified"&&!v.targetInventoryId)c.addIssue({code:z.ZodIssueCode.custom,path:["targetInventoryId"],message:"اختر الهوية المقابلة ولا تدمج بالاسم"});})).mutation(async({input,ctx})=>{
      if (!["admin","store_admin","root"].includes(ctx.user.role)) throw new TRPCError({code:"FORBIDDEN",message:"تسوية الأرصدة القديمة تتطلب اعتماد المالك"});
      return db.transaction(async tx=>legacyWrite(tx,ctx.user,"accessories.inventory.reconcile",input,async()=>{
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:businessDate(),executor:tx});
        const result = await linkLegacyStock(tx,ctx.user,{...input,legacyId:input.id,businessDate:businessDate()});
        return {success:true,...result};
      }));
    }),

    // Get low stock items
    lowStock: protectedProcedure.use(requirePermission("accessoriesView")).query(async ({ ctx }: any) => {
      const items = await db.select().from(schema.accessoriesInventory)
        .where(and(
          eq(schema.accessoriesInventory.storeId, ctx.user.storeId),
          sql`${schema.accessoriesInventory.status} NOT IN ('migrated','archived')`,
          sql`${schema.accessoriesInventory.quantity} <= ${schema.accessoriesInventory.minQuantity}`
        ));
      return items;
    }),

    // Stats
    stats: protectedProcedure.use(requirePermission("accessoriesView")).query(async ({ ctx }: any) => {
      const storeFilter = and(eq(schema.accessoriesInventory.storeId, ctx.user.storeId), sql`${schema.accessoriesInventory.status} NOT IN ('migrated','archived')`);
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
