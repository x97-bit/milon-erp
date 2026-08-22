import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, sql, and, gte, lte, like, or, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { supplierSchema, inventoryItemSchema, productTypeEnum } from "./schemas";
import { auditPurchaseCreate, auditPurchaseDelete } from "./middleware/auditTrail";

// ============ SUPPLIERS ROUTER ============
// Contains: suppliers, supplierPurchases, supplierPayments

export const suppliersListRouter = router({
  list: protectedProcedure.use(requirePermission("suppliersView")).query(async ({ input, ctx }) => {
    return db.select().from(schema.suppliers)
      .where(eq(schema.suppliers.storeId, ctx.user.storeId))
      .orderBy(desc(schema.suppliers.createdAt));
  }),

  create: protectedProcedure.use(requirePermission("suppliersManage")).input(supplierSchema).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    await db.insert(schema.suppliers).values({ id, userId: ctx.user.userId, storeId: ctx.user.storeId, name: input.name, phone: input.phone, email: input.email, address: input.address, notes: input.notes, preferredCurrency: input.preferredCurrency });
    return { id };
  }),

  update: protectedProcedure.use(requirePermission("suppliersManage")).input(z.object({
    id: z.string(),
    data: supplierSchema.partial(),
  })).mutation(async ({ input, ctx }) => {
    await db.update(schema.suppliers).set(input.data).where(and(eq(schema.suppliers.id, input.id), eq(schema.suppliers.storeId, ctx.user.storeId)));
    return { success: true };
  }),

  delete: protectedProcedure.use(requirePermission("suppliersManage")).input(z.string()).mutation(async ({ input, ctx }) => {
    await db.delete(schema.suppliers).where(and(eq(schema.suppliers.id, input), eq(schema.suppliers.storeId, ctx.user.storeId)));
    return { success: true };
  }),
});


export const supplierPurchasesRouter = router({
  list: protectedProcedure.use(requirePermission("purchasesView")).input(z.object({
    page: z.number().min(1).default(1).optional(),
    limit: z.number().min(1).max(200).default(50).optional(),
    search: z.string().optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const page = input?.page || 1;
    const limit = input?.limit || 50;
    const offset = (page - 1) * limit;
    const search = input?.search;
    const storeId = ctx.user.storeId;

    const conditions: any[] = [eq(schema.supplierPurchases.storeId, storeId)];
    if (search) {
      conditions.push(sql`(${schema.supplierPurchases.name} LIKE ${`%${search}%`} OR ${schema.supplierPurchases.model} LIKE ${`%${search}%`} OR ${schema.supplierPurchases.imei} LIKE ${`%${search}%`})`);
    }
    const whereClause = and(...conditions);

    const [purchases, [totalResult]] = await Promise.all([
      db.select().from(schema.supplierPurchases)
        .where(whereClause)
        .orderBy(desc(schema.supplierPurchases.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.supplierPurchases)
        .where(whereClause),
    ]);

    const total = Number(totalResult?.count || 0);

    // Fetch linked inventory items to get salePriceDinar
    const purchaseIds = purchases.map(p => p.id);
    let invMap = new Map<string, number>();
    if (purchaseIds.length > 0) {
      const inventoryItems = await db.select({
        purchaseId: schema.inventory.purchaseId,
        salePriceDinar: schema.inventory.salePriceDinar,
      }).from(schema.inventory).where(sql`${schema.inventory.purchaseId} IN (${sql.join(purchaseIds.map(id => sql`${id}`), sql`, `)})`);
      invMap = new Map(inventoryItems.map(i => [i.purchaseId!, i.salePriceDinar || 0]));
    }

    return {
      items: purchases.map(p => ({ ...p, salePriceDinar: invMap.get(p.id) || 0 })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNext: page * limit < total, hasPrev: page > 1 },
    };
  }),

  listBySupplier: protectedProcedure.use(requirePermission("purchasesView")).input(z.object({ supplierId: z.string() })).query(async ({ input, ctx }) => {
    const purchases = await db.select().from(schema.supplierPurchases)
      .where(sql`${schema.supplierPurchases.supplierId} = ${input.supplierId} AND ${schema.supplierPurchases.storeId} = ${ctx.user.storeId}`);
    const purchaseIds = purchases.map(p => p.id);
    if (purchaseIds.length === 0) return purchases.map(p => ({ ...p, salePriceDinar: 0 }));
    const inventoryItems = await db.select({
      purchaseId: schema.inventory.purchaseId,
      salePriceDinar: schema.inventory.salePriceDinar,
    }).from(schema.inventory).where(sql`${schema.inventory.purchaseId} IN (${sql.join(purchaseIds.map(id => sql`${id}`), sql`, `)})`);
    const invMap = new Map(inventoryItems.map(i => [i.purchaseId!, i.salePriceDinar || 0]));
    return purchases.map(p => ({ ...p, salePriceDinar: invMap.get(p.id) || 0 }));
  }),

  // Create purchase - supports ALL product types
  create: protectedProcedure.use(requirePermission("purchasesManage")).use(auditPurchaseCreate).input(z.object({
    supplierId: z.string(),
    purchaseDate: z.string(),
    // Product type and details
    productType: productTypeEnum.default("phone"),
    name: z.string(), // product name
    model: z.string().optional(), // backward compat for phones
    color: z.string().optional(),
    imei: z.string().optional(), // only for phones
    storage: z.string().optional(), // only for phones
    // Quantity (phones=1, accessories/spare_parts can be >1)
    quantity: z.number().default(1),
    // Pricing
    purchaseCurrency: z.enum(["USD", "IQD"]).default("USD"),
    priceOriginal: z.number(), // price per unit in original currency
    priceUSD: z.number().optional(),
    // For quantity-based items: preset sale price
    salePriceDinar: z.number().optional(),
    salePriceUSD: z.number().optional(),
    minQuantity: z.number().optional(),
    barcode: z.string().optional(),
    category: z.string().optional(),
    imageUrl: z.string().optional(), // product image URL
    notes: z.string().optional(),
    // Destination for phones only
    destination: z.enum(["inventory", "maintenance"]).default("inventory"),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    const inventoryId = nanoid();
    
    // Prevent duplicate IMEI
    if (input.imei && input.imei.trim()) {
      const existingInv = await db.select({ id: schema.inventory.id }).from(schema.inventory)
        .where(and(
          eq(schema.inventory.imei, input.imei.trim()),
          eq(schema.inventory.storeId, ctx.user.storeId),
          eq(schema.inventory.status, "in_stock")
        ))
        .limit(1);
      if (existingInv.length > 0) {
        throw new TRPCError({ code: "CONFLICT", message: `IMEI ${input.imei} موجود مسبقاً في المخزون` });
      }
      const existingPurchase = await db.select({ id: schema.supplierPurchases.id }).from(schema.supplierPurchases)
        .where(and(
          eq(schema.supplierPurchases.imei, input.imei.trim()),
          eq(schema.supplierPurchases.storeId, ctx.user.storeId)
        ))
        .limit(1);
      if (existingPurchase.length > 0) {
        throw new TRPCError({ code: "CONFLICT", message: `IMEI ${input.imei} موجود مسبقاً في المشتريات` });
      }
    }
    
    // Calculate prices
    const priceUSD = input.purchaseCurrency === "USD" ? input.priceOriginal : 0;
    const priceDinar = input.purchaseCurrency === "IQD" ? input.priceOriginal : 0;
    
    // For phones: destination determines status
    // For non-phones: always go to inventory
    const isPhone = input.productType === "phone";
    const goesToMaintenance = isPhone && input.destination === "maintenance";
    const purchaseStatus = goesToMaintenance ? "in_maintenance" : "in_stock";
    
    // Create purchase record
    await db.insert(schema.supplierPurchases).values({
      id,
      userId: ctx.user.userId,
      storeId: ctx.user.storeId,
      supplierId: input.supplierId,
      purchaseDate: input.purchaseDate,
      productType: input.productType,
      name: input.name,
      model: input.model || input.name,
      color: input.color,
      imei: input.imei,
      storage: input.storage,
      quantity: input.quantity,
      purchaseCurrency: input.purchaseCurrency,
      priceOriginal: String(input.priceOriginal),
      priceUSD: String(priceUSD),
      priceIQD: priceDinar,
      barcode: input.barcode,
      imageUrl: input.imageUrl,
      notes: input.notes,
      status: purchaseStatus,
    });
    
    // Create inventory item (unless phone going to maintenance)
    if (!goesToMaintenance) {
      await db.insert(schema.inventory).values({
        id: inventoryId,
        userId: ctx.user.userId,
        storeId: ctx.user.storeId,
        purchaseId: id,
        productType: input.productType,
        name: input.name,
        model: input.model || input.name,
        color: input.color,
        imei: input.imei,
        storage: input.storage,
        quantity: input.quantity,
        minQuantity: input.minQuantity || 0,
        supplierId: input.supplierId,
        purchaseCurrency: input.purchaseCurrency,
        purchasePricePerUnit: String(input.priceOriginal),
        purchasePriceOriginal: String(input.priceOriginal),
        purchasePriceDinar: priceDinar,
        purchasePriceUSD: String(priceUSD),
        totalCostDinar: priceDinar,
        salePriceDinar: input.salePriceDinar || 0,
        salePriceUSD: input.salePriceUSD || 0,
        barcode: input.barcode,
        category: input.category,
        imageUrl: input.imageUrl,
        notes: input.notes,
        status: "in_stock",
        itemStatus: "ready",
        purchaseDate: input.purchaseDate,
      });
    }
    
    // Auto-log inventory movement: item entered stock from purchase
    if (!goesToMaintenance) {
      await db.insert(schema.inventoryMovements).values({
        id: nanoid(),
        storeId: ctx.user.storeId,
        inventoryItemId: inventoryId,
        movementType: "in",
        quantity: input.quantity,
        productName: input.name || input.model || "",
        productType: input.productType,
        imei: input.imei || null,
        source: "purchase",
        destination: "inventory",
        referenceType: "purchase",
        referenceId: id,
        performedBy: ctx.user.name || ctx.user.userId,
        notes: `دخول من مشتريات المورد`,
        movementDate: input.purchaseDate,
      });
    }
    
    // Create maintenance record if phone going to maintenance
    if (goesToMaintenance) {
      const maintenanceId = nanoid();
      await db.insert(schema.maintenance).values({
        id: maintenanceId,
        purchaseId: id,
        status: "pending",
        maintenanceDate: input.purchaseDate,
        description: input.notes || "",
        costDinar: 0,
        technicianName: "",
        notes: "",
      });
    }
    
    // Update supplier balance based on currency
    // Total cost = priceOriginal * quantity
    const totalCost = input.priceOriginal * input.quantity;
    if (input.purchaseCurrency === "USD") {
      await db.execute(sql`UPDATE suppliers SET balance_usd = balance_usd + ${totalCost} WHERE id = ${input.supplierId} AND store_id = ${ctx.user.storeId}`);
    } else {
      await db.execute(sql`UPDATE suppliers SET balance_iqd = balance_iqd + ${totalCost} WHERE id = ${input.supplierId} AND store_id = ${ctx.user.storeId}`);
    }
    
    return { id, inventoryId, destination: input.destination };
  }),

  update: protectedProcedure.use(requirePermission("purchasesManage")).input(z.object({
    id: z.string(),
    data: z.object({
      name: z.string().optional(),
      model: z.string().optional(),
      color: z.string().optional(),
      imei: z.string().optional(),
      storage: z.string().optional(),
      priceOriginal: z.number().optional(),
      purchaseCurrency: z.enum(["USD", "IQD"]).optional(),
      priceUSD: z.number().optional(),
      salePriceDinar: z.number().optional(),
      quantity: z.number().optional(),
      barcode: z.string().optional(),
      notes: z.string().optional(),
      status: z.string().optional(),
      imageUrl: z.string().optional(),
    }),
  })).mutation(async ({ input, ctx }) => {
    const updateData: any = { ...input.data };
    if (input.data.priceOriginal !== undefined) {
      updateData.priceOriginal = String(input.data.priceOriginal);
      // Recalculate USD/IQD based on currency
      const currency = input.data.purchaseCurrency;
      if (currency === "USD") {
        updateData.priceUSD = String(input.data.priceOriginal);
        updateData.priceIQD = 0;
      } else if (currency === "IQD") {
        updateData.priceIQD = input.data.priceOriginal;
        updateData.priceUSD = "0";
      }
    }
    if (input.data.priceUSD !== undefined && input.data.priceOriginal === undefined) {
      updateData.priceUSD = String(input.data.priceUSD);
    }
    // Remove fields not in purchase table
    delete updateData.salePriceDinar;
    // Keep purchaseCurrency - it exists in the schema
    
    await db.update(schema.supplierPurchases).set(updateData).where(eq(schema.supplierPurchases.id, input.id));
    
    // Sync price changes to linked inventory item
    const linkedInventory = await db.select().from(schema.inventory).where(eq(schema.inventory.purchaseId, input.id));
    if (linkedInventory.length > 0) {
      const invUpdate: any = {};
      if (input.data.priceOriginal !== undefined) {
        const currency = input.data.purchaseCurrency;
        invUpdate.purchasePricePerUnit = String(input.data.priceOriginal);
        invUpdate.purchasePriceOriginal = String(input.data.priceOriginal);
        if (currency === "USD") {
          invUpdate.purchasePriceUSD = String(input.data.priceOriginal);
          invUpdate.purchasePriceDinar = 0;
          invUpdate.totalCostDinar = 0;
        } else if (currency === "IQD") {
          invUpdate.purchasePriceDinar = input.data.priceOriginal;
          invUpdate.purchasePriceUSD = "0";
          invUpdate.totalCostDinar = input.data.priceOriginal;
        }
      }
      if (input.data.salePriceDinar !== undefined) {
        invUpdate.salePriceDinar = input.data.salePriceDinar;
      }
      if (input.data.name !== undefined) invUpdate.name = input.data.name;
      if (input.data.model !== undefined) invUpdate.model = input.data.model;
      if (input.data.color !== undefined) invUpdate.color = input.data.color;
      if (input.data.imei !== undefined) invUpdate.imei = input.data.imei;
      if (input.data.storage !== undefined) invUpdate.storage = input.data.storage;
      if (input.data.imageUrl !== undefined) invUpdate.imageUrl = input.data.imageUrl;
      
      if (Object.keys(invUpdate).length > 0) {
        await db.update(schema.inventory).set(invUpdate).where(eq(schema.inventory.purchaseId, input.id));
      }
    }
    
    return { success: true };
  }),

  delete: protectedProcedure.use(requirePermission("purchasesManage")).use(auditPurchaseDelete).input(z.string()).mutation(async ({ input, ctx }) => {
    const [purchase] = await db.select().from(schema.supplierPurchases).where(and(eq(schema.supplierPurchases.id, input), eq(schema.supplierPurchases.storeId, ctx.user.storeId)));
    if (purchase) {
      const relatedMaintenance = await db.select().from(schema.maintenance).where(eq(schema.maintenance.purchaseId, input));
      const relatedInventory = await db.select().from(schema.inventory).where(eq(schema.inventory.purchaseId, input));
      
      // Move to trash
      const trashId = nanoid();
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);
      
      await db.insert(schema.trash).values({
        id: trashId,
        userId: purchase.userId,
        itemType: "supplier_purchase",
        originalId: input,
        itemData: JSON.stringify(purchase),
        relatedData: JSON.stringify({
          maintenance: relatedMaintenance,
          inventory: relatedInventory,
        }),
        deletedAt: new Date(),
        deletedBy: purchase.userId,
        expiresAt,
      });
      
      // Reduce supplier debt - total = priceOriginal * quantity
      const currency = purchase.purchaseCurrency || "USD";
      const amount = Number(purchase.priceOriginal || purchase.priceUSD || 0) * (purchase.quantity || 1);
      if (currency === "USD") {
        await db.execute(sql`UPDATE suppliers SET balance_usd = balance_usd - ${amount} WHERE id = ${purchase.supplierId} AND store_id = ${ctx.user.storeId}`);
      } else {
        await db.execute(sql`UPDATE suppliers SET balance_iqd = balance_iqd - ${amount} WHERE id = ${purchase.supplierId} AND store_id = ${ctx.user.storeId}`);
      }
      
      // Delete related records
      await db.delete(schema.maintenance).where(eq(schema.maintenance.purchaseId, input));
      await db.delete(schema.inventory).where(eq(schema.inventory.purchaseId, input));
    }
    await db.delete(schema.supplierPurchases).where(eq(schema.supplierPurchases.id, input));
    return { success: true };
  }),

  // Move phone item to maintenance
  sendToMaintenance: protectedProcedure.use(requirePermission("purchasesManage")).input(z.object({
    purchaseId: z.string(),
    maintenanceDate: z.string(),
    description: z.string().optional(),
    technicianName: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const maintenanceId = nanoid();
    
    await db.insert(schema.maintenance).values({
      id: maintenanceId,
      purchaseId: input.purchaseId,
      maintenanceDate: input.maintenanceDate,
      description: input.description,
      technicianName: input.technicianName,
      status: "pending",
      costDinar: 0,
      storeId: ctx.user.storeId,
    });
    
    await db.update(schema.supplierPurchases)
      .set({ status: "in_maintenance" })
      .where(eq(schema.supplierPurchases.id, input.purchaseId));
    
    return { maintenanceId };
  }),
});

export const supplierPaymentsRouter = router({
  list: protectedProcedure.use(requirePermission("purchasesView")).query(async ({ ctx }) => {
    return db.select().from(schema.supplierPayments)
      .where(eq(schema.supplierPayments.storeId, ctx.user.storeId))
      .orderBy(desc(schema.supplierPayments.createdAt));
  }),

  listBySupplier: protectedProcedure.use(requirePermission("purchasesView")).input(z.string()).query(async ({ input, ctx }) => {
    return db.select().from(schema.supplierPayments)
      .where(and(eq(schema.supplierPayments.supplierId, input), eq(schema.supplierPayments.storeId, ctx.user.storeId)));
  }),

  create: protectedProcedure.use(requirePermission("purchasesManage")).input(z.object({
    supplierId: z.string(),
    paymentDate: z.string(),
    paymentCurrency: z.enum(["USD", "IQD"]).default("USD"),
    amountOriginal: z.number(),
    paymentMethod: z.string().optional(),
    reference: z.string().optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    
    await db.insert(schema.supplierPayments).values({
      id,
      supplierId: input.supplierId,
      paymentDate: input.paymentDate,
      paymentCurrency: input.paymentCurrency,
      amountOriginal: String(input.amountOriginal),
      amountUSD: input.paymentCurrency === "USD" ? String(input.amountOriginal) : "0",
      paymentMethod: input.paymentMethod,
      reference: input.reference,
      notes: input.notes,
    });
    
    if (input.paymentCurrency === "USD") {
      await db.execute(sql`UPDATE suppliers SET balance_usd = balance_usd - ${input.amountOriginal} WHERE id = ${input.supplierId} AND store_id = ${ctx.user.storeId}`);
    } else {
      await db.execute(sql`UPDATE suppliers SET balance_iqd = balance_iqd - ${input.amountOriginal} WHERE id = ${input.supplierId} AND store_id = ${ctx.user.storeId}`);
    }
    
    // Auto-register in cash register and journal
    try {
      const [supplier] = await db.select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, input.supplierId));
      const supplierName = supplier?.name || "مورد";
      const amountIQD = input.paymentCurrency === "IQD" ? input.amountOriginal : 0;
      const amountUSD = input.paymentCurrency === "USD" ? input.amountOriginal : 0;

      await addCashTransaction({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        transactionType: "supplier_payment",
        direction: "out",
        amountIQD,
        amountUSD,
        currency: input.paymentCurrency,
        description: `دفعة للمورد ${supplierName}`,
        referenceType: "supplier_payment",
        referenceId: id,
      });
      await addJournalEntry({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        entryType: "supplier_payment",
        description: `دفعة للمورد ${supplierName} — ${input.amountOriginal.toLocaleString()} ${input.paymentCurrency}`,
        creditAmountIQD: amountIQD,
        creditAmountUSD: amountUSD,
        referenceType: "supplier_payment",
        referenceId: id,
        relatedParty: supplierName,
      });
    } catch (e) { console.error('[Cash/Journal supplier payment error]', e); }

    return { id };
  }),

  delete: protectedProcedure.use(requirePermission("purchasesManage")).input(z.string()).mutation(async ({ input, ctx }) => {
    const [payment] = await db.select().from(schema.supplierPayments).where(eq(schema.supplierPayments.id, input));
    if (payment) {
      const currency = payment.paymentCurrency || "USD";
      const amount = Number(payment.amountOriginal || payment.amountUSD || 0);
      if (currency === "USD") {
        await db.execute(sql`UPDATE suppliers SET balance_usd = balance_usd + ${amount} WHERE id = ${payment.supplierId} AND store_id = ${ctx.user.storeId}`);
      } else {
        await db.execute(sql`UPDATE suppliers SET balance_iqd = balance_iqd + ${amount} WHERE id = ${payment.supplierId} AND store_id = ${ctx.user.storeId}`);
      }
    }
    await db.delete(schema.supplierPayments).where(eq(schema.supplierPayments.id, input));
    return { success: true };
  }),

  // Supplier Account Statement (كشف حساب المورد)
  accountStatement: protectedProcedure.use(requirePermission("purchasesView")).input(z.object({
    supplierId: z.string(),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
  })).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    
    // Get supplier info
    const [supplier] = await db.select().from(schema.suppliers).where(and(
      eq(schema.suppliers.id, input.supplierId),
      eq(schema.suppliers.storeId, storeId)
    ));
    if (!supplier) throw new Error("Supplier not found");
    
    // Get all purchases for this supplier
    const purchaseFilters: any[] = [
      eq(schema.supplierPurchases.supplierId, input.supplierId),
      eq(schema.supplierPurchases.storeId, storeId),
    ];
    if (input.dateFrom) purchaseFilters.push(gte(schema.supplierPurchases.purchaseDate, input.dateFrom));
    if (input.dateTo) purchaseFilters.push(lte(schema.supplierPurchases.purchaseDate, input.dateTo));
    
    const purchases = await db.select().from(schema.supplierPurchases)
      .where(and(...purchaseFilters))
      .orderBy(desc(schema.supplierPurchases.purchaseDate));
    
    // Get all payments for this supplier
    const paymentFilters: any[] = [
      eq(schema.supplierPayments.supplierId, input.supplierId),
      eq(schema.supplierPayments.storeId, storeId),
    ];
    if (input.dateFrom) paymentFilters.push(gte(schema.supplierPayments.paymentDate, input.dateFrom));
    if (input.dateTo) paymentFilters.push(lte(schema.supplierPayments.paymentDate, input.dateTo));
    
    const payments = await db.select().from(schema.supplierPayments)
      .where(and(...paymentFilters))
      .orderBy(desc(schema.supplierPayments.paymentDate));
    
    // Build timeline (all transactions sorted by date)
    const timeline: Array<{
      id: string;
      date: string;
      type: "purchase" | "payment";
      description: string;
      amountUSD: number;
      amountIQD: number;
      currency: string;
      runningBalanceUSD?: number;
      runningBalanceIQD?: number;
    }> = [];
    
    for (const p of purchases) {
      const amountUSD = Number(p.priceUSD || 0) * (p.quantity || 1);
      const amountIQD = (p.priceIQD || 0) * (p.quantity || 1);
      timeline.push({
        id: p.id,
        date: p.purchaseDate,
        type: "purchase",
        description: `شراء: ${p.name || p.model || ''} ${p.color || ''} ${p.imei ? '(' + p.imei + ')' : ''} x${p.quantity || 1}`,
        amountUSD,
        amountIQD,
        currency: p.purchaseCurrency || "USD",
      });
    }
    
    for (const p of payments) {
      const amount = Number(p.amountOriginal || 0);
      timeline.push({
        id: p.id,
        date: p.paymentDate,
        type: "payment",
        description: `دفعة${p.paymentMethod ? ' (' + p.paymentMethod + ')' : ''}${p.notes ? ' - ' + p.notes : ''}`,
        amountUSD: p.paymentCurrency === "USD" ? amount : 0,
        amountIQD: p.paymentCurrency === "IQD" ? amount : 0,
        currency: p.paymentCurrency || "USD",
      });
    }
    
    // Sort by date ascending for running balance calculation
    timeline.sort((a, b) => a.date.localeCompare(b.date));
    
    // Calculate running balance
    let runningUSD = 0;
    let runningIQD = 0;
    for (const entry of timeline) {
      if (entry.type === "purchase") {
        runningUSD += entry.amountUSD;
        runningIQD += entry.amountIQD;
      } else {
        runningUSD -= entry.amountUSD;
        runningIQD -= entry.amountIQD;
      }
      entry.runningBalanceUSD = runningUSD;
      entry.runningBalanceIQD = runningIQD;
    }
    
    // Summary
    const totalPurchasesUSD = purchases.reduce((sum, p) => sum + Number(p.priceUSD || 0) * (p.quantity || 1), 0);
    const totalPurchasesIQD = purchases.reduce((sum, p) => sum + (p.priceIQD || 0) * (p.quantity || 1), 0);
    const totalPaidUSD = payments.filter(p => p.paymentCurrency === "USD").reduce((sum, p) => sum + Number(p.amountOriginal || 0), 0);
    const totalPaidIQD = payments.filter(p => p.paymentCurrency === "IQD").reduce((sum, p) => sum + Number(p.amountOriginal || 0), 0);
    
    return {
      supplier,
      timeline,
      summary: {
        totalPurchasesUSD,
        totalPurchasesIQD,
        totalPaidUSD,
        totalPaidIQD,
        remainingBalanceUSD: Number(supplier.balanceUSD || 0),
        remainingBalanceIQD: Number(supplier.balanceIQD || 0),
        purchaseCount: purchases.length,
        paymentCount: payments.length,
      },
    };
  }),
});
import { addCashTransaction, addJournalEntry } from "./cashRegisterRouter";
