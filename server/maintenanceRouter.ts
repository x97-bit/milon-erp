import { z } from "zod";
import { sanitizeInput } from "./schemas";
import { db, schema } from "./db";
import { eq, desc, sql, and, gte, lte, like, or, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";

// ============ MAINTENANCE ROUTER ============
// Contains: internal maintenance + external maintenance

export const maintenanceListRouter = router({
  // OPTIMIZED: Batch loading instead of N+1 queries
  list: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const maintenanceRecords = await db.select().from(schema.maintenance)
      .where(eq(schema.maintenance.storeId, ctx.user.storeId))
      .orderBy(desc(schema.maintenance.createdAt));
    
    if (maintenanceRecords.length === 0) return [];
    
    // Batch load all related data in parallel
    const purchaseIds = maintenanceRecords.map(m => m.purchaseId).filter(Boolean) as string[];
    const maintenanceIds = maintenanceRecords.map(m => m.id);
    
    const [purchases, allParts] = await Promise.all([
      purchaseIds.length > 0 
        ? db.select().from(schema.supplierPurchases).where(inArray(schema.supplierPurchases.id, purchaseIds))
        : Promise.resolve([]),
      db.select().from(schema.maintenanceParts).where(inArray(schema.maintenanceParts.maintenanceId, maintenanceIds)),
    ]);
    
    // Build lookup maps for O(1) access
    const purchaseMap = new Map(purchases.map(p => [p.id, p]));
    const partsMap = new Map<string, typeof allParts>();
    for (const part of allParts) {
      const existing = partsMap.get(part.maintenanceId) || [];
      existing.push(part);
      partsMap.set(part.maintenanceId, existing);
    }
    
    // Assemble results without additional queries
    const enrichedRecords = maintenanceRecords.map((m) => {
      const purchase = purchaseMap.get(m.purchaseId || '');
      const parts = partsMap.get(m.id) || [];
      const partsCostTotal = parts.reduce((sum, p) => sum + (p.costDinar * p.quantity), 0);
      return {
        ...m,
        model: purchase?.model || purchase?.name || '',
        color: purchase?.color || '',
        imei: purchase?.imei || '',
        storage: purchase?.storage || '',
        priceUSD: purchase?.priceUSD || '0',
        supplierId: purchase?.supplierId || '',
        parts,
        partsCostTotal,
      };
    });
    
    return enrichedRecords;
  }),

  listByStatus: protectedProcedure.use(requirePermission("maintenanceView")).input(z.string()).query(async ({ input, ctx }) => {
    return db.select().from(schema.maintenance).where(eq(schema.maintenance.status, input));
  }),

  update: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    id: z.string(),
    data: z.object({
      description: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      costDinar: z.number().optional(),
      technicianName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      status: z.string().optional(),
    }),
  })).mutation(async ({ input, ctx }) => {
    await db.update(schema.maintenance).set(input.data).where(eq(schema.maintenance.id, input.id));
    return { success: true };
  }),

  // Add spare part to maintenance (consumes from inventory)
  addPart: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    maintenanceId: z.string(),
    inventoryId: z.string(), // spare_part inventory item
    quantity: z.number().default(1),
  })).mutation(async ({ input, ctx }) => {
    // Get the spare part from inventory
    const [sparePart] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, input.inventoryId));
    if (!sparePart) throw new Error("Spare part not found in inventory");
    if (sparePart.productType !== "spare_part" && sparePart.productType !== "accessory") {
      throw new Error("Item is not a spare part or accessory");
    }
    if ((sparePart.quantity || 0) < input.quantity) {
      throw new Error("Not enough stock");
    }
    
    // Create maintenance_parts record
    const partId = nanoid();
    await db.insert(schema.maintenanceParts).values({
      id: partId,
      maintenanceId: input.maintenanceId,
      inventoryId: input.inventoryId,
      partName: sparePart.name,
      quantity: input.quantity,
      costDinar: sparePart.purchasePriceDinar || 0,
    });
    
    // Decrement inventory quantity
    const newQuantity = (sparePart.quantity || 0) - input.quantity;
    if (newQuantity <= 0) {
      await db.update(schema.inventory)
        .set({ quantity: 0, status: "sold" })
        .where(eq(schema.inventory.id, input.inventoryId));
    } else {
      await db.update(schema.inventory)
        .set({ quantity: newQuantity })
        .where(eq(schema.inventory.id, input.inventoryId));
    }
    
    return { id: partId };
  }),

  // Remove spare part from maintenance (restores inventory)
  removePart: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    partId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    const [part] = await db.select().from(schema.maintenanceParts).where(eq(schema.maintenanceParts.id, input.partId));
    if (!part) throw new Error("Part record not found");
    
    // Restore inventory quantity
    const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, part.inventoryId));
    if (invItem) {
      const newQuantity = (invItem.quantity || 0) + part.quantity;
      await db.update(schema.inventory)
        .set({ quantity: newQuantity, status: "in_stock" })
        .where(eq(schema.inventory.id, part.inventoryId));
    }
    
    // Delete the part record
    await db.delete(schema.maintenanceParts).where(eq(schema.maintenanceParts.id, input.partId));
    
    return { success: true };
  }),

  // Complete maintenance and move to inventory
  complete: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    maintenanceId: z.string(),
    costDinar: z.number(),
  })).mutation(async ({ input, ctx }) => {
    const [maint] = await db.select().from(schema.maintenance).where(eq(schema.maintenance.id, input.maintenanceId));
    if (!maint) throw new Error("Maintenance record not found");
    
    const [purchase] = await db.select().from(schema.supplierPurchases).where(eq(schema.supplierPurchases.id, maint.purchaseId));
    if (!purchase) throw new Error("Purchase record not found");
    
    // Get parts cost
    const parts = await db.select().from(schema.maintenanceParts).where(eq(schema.maintenanceParts.maintenanceId, input.maintenanceId));
    const partsCostTotal = parts.reduce((sum, p) => sum + (p.costDinar * p.quantity), 0);
    
    // Calculate total cost
    const purchasePriceDinar = purchase.priceIQD || 0;
    const purchasePriceUSD = Number(purchase.priceUSD || 0);
    const totalMaintenanceCost = input.costDinar + partsCostTotal; // labor + parts
    const totalCostDinar = purchasePriceDinar + totalMaintenanceCost;
    
    // Delete existing inventory with this IMEI if any
    if (purchase.imei) {
      const existingInventory = await db.select().from(schema.inventory).where(eq(schema.inventory.imei, purchase.imei));
      if (existingInventory.length > 0) {
        await db.delete(schema.inventory).where(eq(schema.inventory.imei, purchase.imei));
      }
    }
    
    // Create inventory item
    const inventoryId = nanoid();
    await db.insert(schema.inventory).values({
      id: inventoryId,
      purchaseId: purchase.id,
      productType: "phone",
      name: purchase.name || purchase.model || "",
      model: purchase.model || purchase.name,
      color: purchase.color,
      imei: purchase.imei,
      storage: purchase.storage,
      quantity: 1,
      supplierId: purchase.supplierId,
      purchaseCurrency: purchase.purchaseCurrency,
      purchasePriceOriginal: purchase.priceOriginal,
      purchasePriceUSD: String(purchasePriceUSD),
      purchasePriceDinar: purchasePriceDinar,
      maintenanceCostDinar: totalMaintenanceCost,
      partsCost: partsCostTotal,
      laborCost: input.costDinar,
      totalCostDinar: totalCostDinar,
      status: "in_stock",
      itemStatus: "ready",
      purchaseDate: purchase.purchaseDate,
    });
    
    // Auto-log inventory movement: item entered stock from maintenance
    await db.insert(schema.inventoryMovements).values({
      id: nanoid(),
      storeId: ctx.user.storeId,
      inventoryItemId: inventoryId,
      movementType: "in",
      quantity: 1,
      productName: purchase.name || purchase.model || "",
      productType: "phone",
      imei: purchase.imei || null,
      source: "maintenance",
      destination: "inventory",
      referenceType: "maintenance",
      referenceId: input.maintenanceId,
      performedBy: ctx.user.name || ctx.user.userId,
      notes: `دخول من الصيانة`,
      movementDate: new Date().toISOString().split("T")[0],
    });
    
    // Update maintenance record
    await db.update(schema.maintenance).set({
      costDinar: input.costDinar,
      status: "completed",
      completedAt: new Date(),
    }).where(eq(schema.maintenance.id, input.maintenanceId));
    
    // Update purchase status
    await db.update(schema.supplierPurchases)
      .set({ status: "in_stock" })
      .where(eq(schema.supplierPurchases.id, purchase.id));
    
    return { inventoryId };
  }),

  // Return item from maintenance to inventory
  returnToInventory: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    inventoryId: z.string(),
    costDinar: z.number().optional(),
    partsCost: z.number().optional(),
    laborCost: z.number().optional(),
  })).mutation(async ({ input, ctx }) => {
    const totalCost = (input.partsCost || 0) + (input.laborCost || 0);
    await db.update(schema.inventory).set({
      itemStatus: "ready",
      maintenanceCostDinar: totalCost,
      partsCost: input.partsCost || 0,
      laborCost: input.laborCost || 0,
    }).where(eq(schema.inventory.id, input.inventoryId));
    
    return { success: true };
  }),

  delete: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    id: z.string(),
    userId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    const [maint] = await db.select().from(schema.maintenance).where(eq(schema.maintenance.id, input.id));
    if (maint) {
      // Move to trash
      const trashId = nanoid();
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);
      
      await db.insert(schema.trash).values({
        id: trashId,
        userId: ctx.user.userId,
        storeId: ctx.user.storeId,
        itemType: "maintenance",
        originalId: input.id,
        itemData: JSON.stringify(maint),
        relatedData: null,
        deletedAt: new Date(),
        deletedBy: ctx.user.userId,
        expiresAt,
      });
      
      // Restore parts to inventory
      const parts = await db.select().from(schema.maintenanceParts).where(eq(schema.maintenanceParts.maintenanceId, input.id));
      for (const part of parts) {
        const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, part.inventoryId));
        if (invItem) {
          const newQuantity = (invItem.quantity || 0) + part.quantity;
          await db.update(schema.inventory)
            .set({ quantity: newQuantity, status: "in_stock" })
            .where(eq(schema.inventory.id, part.inventoryId));
        }
      }
      // Delete parts records
      await db.delete(schema.maintenanceParts).where(eq(schema.maintenanceParts.maintenanceId, input.id));
      
      await db.update(schema.supplierPurchases)
        .set({ status: "pending_maintenance" })
        .where(eq(schema.supplierPurchases.id, maint.purchaseId));
    }
    await db.delete(schema.maintenance).where(eq(schema.maintenance.id, input.id));
    return { success: true };
  }),
});

export const externalMaintenanceRouter = router({
  list: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({
    page: z.number().min(1).default(1).optional(),
    limit: z.number().min(1).max(200).default(50).optional(),
    search: z.string().optional(),
    status: z.string().optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const page = input?.page || 1;
    const limit = input?.limit || 50;
    const offset = (page - 1) * limit;
    const search = input?.search;
    const statusFilter = input?.status;

    const conditions: any[] = [eq(schema.externalMaintenance.storeId, storeId)];
    if (statusFilter) conditions.push(eq(schema.externalMaintenance.status, statusFilter));
    if (search) {
      conditions.push(sql`(${schema.externalMaintenance.customerName} LIKE ${`%${search}%`} OR ${schema.externalMaintenance.deviceModel} LIKE ${`%${search}%`} OR ${schema.externalMaintenance.customerPhone} LIKE ${`%${search}%`} OR ${schema.externalMaintenance.deviceImei} LIKE ${`%${search}%`})`);
    }

    const whereClause = and(...conditions);

    const [items, [totalResult]] = await Promise.all([
      db.select().from(schema.externalMaintenance)
        .where(whereClause)
        .orderBy(desc(schema.externalMaintenance.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.externalMaintenance)
        .where(whereClause),
    ]);

    const total = Number(totalResult?.count || 0);
    return {
      items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit), hasNext: page * limit < total, hasPrev: page > 1 },
    };
  }),

  // Search previous customers by name prefix for autocomplete
  searchCustomers: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({
    query: z.string().min(1).max(100),
  })).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const searchTerm = `${input.query}%`;

    // Search across multiple customer sources in parallel for speed
    const [maintenanceCustomers, salesCustomers, debtCustomers, installmentCustomers] = await Promise.all([
      // External maintenance customers
      db.selectDistinct({
        name: schema.externalMaintenance.customerName,
        phone: schema.externalMaintenance.customerPhone,
      }).from(schema.externalMaintenance)
        .where(and(
          eq(schema.externalMaintenance.storeId, storeId),
          like(schema.externalMaintenance.customerName, searchTerm)
        ))
        .limit(10),
      // Sales customers
      db.selectDistinct({
        name: sql<string>`${schema.sales.customerName}`,
        phone: schema.sales.customerPhone,
      }).from(schema.sales)
        .where(and(
          eq(schema.sales.storeId, storeId),
          sql`${schema.sales.customerName} LIKE ${searchTerm}`
        ))
        .limit(10),
      // Debt customers
      db.selectDistinct({
        name: schema.debts.customerName,
        phone: schema.debts.customerPhone,
      }).from(schema.debts)
        .where(and(
          eq(schema.debts.storeId, storeId),
          like(schema.debts.customerName, searchTerm)
        ))
        .limit(10),
      // Installment customers
      db.selectDistinct({
        name: schema.installments.customerName,
        phone: schema.installments.customerPhone,
      }).from(schema.installments)
        .where(and(
          eq(schema.installments.storeId, storeId),
          like(schema.installments.customerName, searchTerm)
        ))
        .limit(10),
    ]);

    // Merge and deduplicate by name (case-insensitive)
    const seen = new Map<string, { name: string; phone: string | null }>();
    const allCustomers = [...maintenanceCustomers, ...salesCustomers, ...debtCustomers, ...installmentCustomers];
    for (const c of allCustomers) {
      if (!c.name) continue;
      const key = c.name.trim().toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, { name: c.name.trim(), phone: c.phone || null });
      } else if (c.phone && !seen.get(key)!.phone) {
        // Prefer entries with phone numbers
        seen.set(key, { name: c.name.trim(), phone: c.phone });
      }
    }

    return Array.from(seen.values()).slice(0, 15);
  }),

  create: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    customerName: z.string().transform(sanitizeInput),
    customerPhone: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    deviceModel: z.string().transform(sanitizeInput),
    deviceColor: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    deviceImei: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    issueDescription: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    receivedDate: z.string(),
    technicianName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    await db.insert(schema.externalMaintenance).values({
      id,
      storeId: ctx.user.storeId,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      deviceModel: input.deviceModel,
      deviceColor: input.deviceColor,
      deviceImei: input.deviceImei,
      issueDescription: input.issueDescription,
      receivedDate: input.receivedDate,
      technicianName: input.technicianName,
      notes: input.notes,
      status: "received",
    });
    return { id };
  }),

  update: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    id: z.string(),
    data: z.object({
      customerName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      customerPhone: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      deviceModel: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      deviceColor: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      deviceImei: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      issueDescription: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      technicianName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      status: z.string().optional(),
    }),
  })).mutation(async ({ input, ctx }) => {
    await db.update(schema.externalMaintenance).set(input.data).where(eq(schema.externalMaintenance.id, input.id));
    return { success: true };
  }),

  // Complete with parts from inventory
  complete: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({
    id: z.string(),
    partsCost: z.number().default(0),
    laborCost: z.number().default(0),
    chargeAmount: z.number().default(0),
    completedDate: z.string(),
    // Parts consumed from inventory
    parts: z.array(z.object({
      inventoryId: z.string(),
      quantity: z.number().default(1),
    })).optional(),
  })).mutation(async ({ input, ctx }) => {
    // Consume parts from inventory if specified
    if (input.parts && input.parts.length > 0) {
      for (const part of input.parts) {
        const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, part.inventoryId));
        if (invItem) {
          // Create external maintenance parts record
          await db.insert(schema.externalMaintenanceParts).values({
            id: nanoid(),
            externalMaintenanceId: input.id,
            inventoryId: part.inventoryId,
            partName: invItem.name,
            quantity: part.quantity,
            costDinar: invItem.purchasePriceDinar || 0,
          });
          
          // Decrement inventory
          const newQuantity = Math.max(0, (invItem.quantity || 0) - part.quantity);
          const newStatus = newQuantity <= 0 ? "sold" : "in_stock";
          await db.update(schema.inventory)
            .set({ quantity: newQuantity, status: newStatus })
            .where(eq(schema.inventory.id, part.inventoryId));
        }
      }
    }
    
    await db.update(schema.externalMaintenance).set({
      partsCost: input.partsCost,
      laborCost: input.laborCost,
      chargeAmount: input.chargeAmount,
      completedDate: input.completedDate,
      status: "completed",
    }).where(eq(schema.externalMaintenance.id, input.id));

    // Send maintenance_ready notification
    try {
      const [record] = await db.select().from(schema.externalMaintenance).where(eq(schema.externalMaintenance.id, input.id));
      if (record) {
        const { createStoreNotification } = await import("./notificationRouter");
        await createStoreNotification({
          storeId: ctx.user.storeId,
          type: "maintenance_ready",
          category: "maintenance",
          title: `صيانة جاهزة: ${record.deviceModel}`,
          message: `جهاز ${record.customerName} جاهز للتسليم - المبلغ: ${record.chargeAmount || 0}`,
          relatedEntityId: input.id,
          relatedEntityType: "external_maintenance",
          actionUrl: "/maintenance",
          priority: "normal",
        });
      }
    } catch (e) {
      console.error("[Maintenance] Failed to create notification:", e);
    }

    return { success: true };
  }),

  deliver: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({ id: z.string(), paymentMethod: z.enum(["cash", "card", "credit"]).optional() })).mutation(async ({ input, ctx }) => {
    await db.update(schema.externalMaintenance).set({
      status: "delivered",
      paymentMethod: input.paymentMethod || null,
    }).where(eq(schema.externalMaintenance.id, input.id));

    // Auto-create debt record when payment method is "credit" (آجل)
    if (input.paymentMethod === "credit") {
      const device = await db.select().from(schema.externalMaintenance).where(eq(schema.externalMaintenance.id, input.id)).then(r => r[0]);
      if (device && device.chargeAmount) {
        const debtId = nanoid();
        const amount = String(device.chargeAmount);
        await db.insert(schema.debts).values({
          id: debtId,
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          customerName: device.customerName,
          customerPhone: device.customerPhone || undefined,
          description: `صيانة خارجية - ${device.deviceModel} (${device.issueDescription || ""})`,
          currency: "IQD",
          totalAmount: amount,
          paidAmount: "0",
          remainingAmount: amount,
          status: "active",
          notes: `تم إنشاؤه تلقائياً عند تسليم جهاز بدفع آجل - رقم الصيانة: ${device.id}`,
        });
      }
    }

    return { success: true };
  }),

  deliverAll: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.object({ ids: z.array(z.string()), paymentMethod: z.enum(["cash", "card", "credit"]).optional() })).mutation(async ({ input, ctx }) => {
    if (input.ids.length === 0) return { success: true, count: 0 };
    await db.update(schema.externalMaintenance).set({
      status: "delivered",
      paymentMethod: input.paymentMethod || null,
    }).where(and(
      sql`${schema.externalMaintenance.id} IN (${sql.join(input.ids.map(id => sql`${id}`), sql`,`)})`,
      eq(schema.externalMaintenance.status, "completed"),
      eq(schema.externalMaintenance.storeId, ctx.user.storeId)
    ));

    // Auto-create debt records when payment method is "credit" (آجل)
    if (input.paymentMethod === "credit") {
      const devices = await db.select().from(schema.externalMaintenance).where(
        sql`${schema.externalMaintenance.id} IN (${sql.join(input.ids.map(id => sql`${id}`), sql`,`)})`
      );
      for (const device of devices) {
        if (device.chargeAmount) {
          const debtId = nanoid();
          const amount = String(device.chargeAmount);
          await db.insert(schema.debts).values({
            id: debtId,
            storeId: ctx.user.storeId,
            userId: ctx.user.userId,
            customerName: device.customerName,
            customerPhone: device.customerPhone || undefined,
            description: `صيانة خارجية - ${device.deviceModel} (${device.issueDescription || ""})`,
            currency: "IQD",
            totalAmount: amount,
            paidAmount: "0",
            remainingAmount: amount,
            status: "active",
            notes: `تم إنشاؤه تلقائياً عند تسليم جهاز بدفع آجل - رقم الصيانة: ${device.id}`,
          });
        }
      }
    }

    return { success: true, count: input.ids.length };
  }),

  delete: protectedProcedure.use(requirePermission("maintenanceManage")).input(z.string()).mutation(async ({ input, ctx }) => {
    // SECURITY: Verify record belongs to this store before deleting
    const [record] = await db.select().from(schema.externalMaintenance)
      .where(and(eq(schema.externalMaintenance.id, input), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
    if (!record) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'السجل غير موجود' });
    }
    // Restore parts to inventory
    const parts = await db.select().from(schema.externalMaintenanceParts).where(eq(schema.externalMaintenanceParts.externalMaintenanceId, input));
    for (const part of parts) {
      const [invItem] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, part.inventoryId));
      if (invItem) {
        const newQuantity = (invItem.quantity || 0) + part.quantity;
        await db.update(schema.inventory)
          .set({ quantity: newQuantity, status: "in_stock" })
          .where(eq(schema.inventory.id, part.inventoryId));
      }
    }
    await db.delete(schema.externalMaintenanceParts).where(eq(schema.externalMaintenanceParts.externalMaintenanceId, input));
    await db.delete(schema.externalMaintenance).where(eq(schema.externalMaintenance.id, input));
    return { success: true };
  }),

  profitStats: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({ month: z.string().optional() }).optional()).query(async ({ ctx, input }) => {
    let conditions: any[] = [sql`${schema.externalMaintenance.status} IN ('completed', 'delivered')`, eq(schema.externalMaintenance.storeId, ctx.user.storeId)];
    if (input?.month) {
      // month format: YYYY-MM
      const startDate = `${input.month}-01`;
      const [y, m] = input.month.split('-').map(Number);
      const endDate = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      // Use completedDate for consistency with accountingRouter
      conditions.push(sql`COALESCE(${schema.externalMaintenance.completedDate}, ${schema.externalMaintenance.receivedDate}) >= ${startDate}`);
      conditions.push(sql`COALESCE(${schema.externalMaintenance.completedDate}, ${schema.externalMaintenance.receivedDate}) < ${endDate}`);
    }
    const items = await db.select().from(schema.externalMaintenance).where(and(...conditions));
    const completedItems = items.filter(i => i.status === 'completed');
    const deliveredItems = items.filter(i => i.status === 'delivered');
    // Completed (pending collection)
    const completedRevenue = completedItems.reduce((sum, i) => sum + (i.chargeAmount || 0), 0);
    const completedPartsCost = completedItems.reduce((sum, i) => sum + (i.partsCost || 0), 0);
    const completedLaborCost = completedItems.reduce((sum, i) => sum + (i.laborCost || 0), 0);
    const completedProfit = completedRevenue - completedPartsCost - completedLaborCost;
    // Delivered (collected)
    const deliveredRevenue = deliveredItems.reduce((sum, i) => sum + (i.chargeAmount || 0), 0);
    const deliveredPartsCost = deliveredItems.reduce((sum, i) => sum + (i.partsCost || 0), 0);
    const deliveredLaborCost = deliveredItems.reduce((sum, i) => sum + (i.laborCost || 0), 0);
    const deliveredProfit = deliveredRevenue - deliveredPartsCost - deliveredLaborCost;
    // Totals
    const totalRevenue = completedRevenue + deliveredRevenue;
    const totalPartsCost = completedPartsCost + deliveredPartsCost;
    const totalLaborCost = completedLaborCost + deliveredLaborCost;
    const totalProfit = completedProfit + deliveredProfit;
    return {
      totalRevenue,
      totalPartsCost,
      totalLaborCost,
      totalProfit,
      completedCount: items.length,
      completed: { revenue: completedRevenue, partsCost: completedPartsCost, laborCost: completedLaborCost, profit: completedProfit, count: completedItems.length },
      delivered: { revenue: deliveredRevenue, partsCost: deliveredPartsCost, laborCost: deliveredLaborCost, profit: deliveredProfit, count: deliveredItems.length },
    };
  }),

  monthlyProfitReport: protectedProcedure.use(requirePermission("maintenanceView")).input(z.object({
    month: z.string().optional(), // format: YYYY-MM
  })).query(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    // Get all completed/delivered maintenance items for the store
    const allItems = await db.select().from(schema.externalMaintenance).where(
      and(
        eq(schema.externalMaintenance.storeId, storeId),
        sql`${schema.externalMaintenance.status} IN ('completed', 'delivered')`
      )
    );

    // Filter by month if provided
    const items = input.month
      ? allItems.filter(i => (i.completedDate || i.receivedDate || '').startsWith(input.month!))
      : allItems;

    // Overall totals
    const totalRevenue = items.reduce((sum, i) => sum + (i.chargeAmount || 0), 0);
    const totalPartsCost = items.reduce((sum, i) => sum + (i.partsCost || 0), 0);
    const totalLaborCost = items.reduce((sum, i) => sum + (i.laborCost || 0), 0);
    const totalCost = totalPartsCost + totalLaborCost;
    const totalProfit = totalRevenue - totalCost;

    // Group by technician
    const techMap: Record<string, { count: number; revenue: number; partsCost: number; laborCost: number; profit: number }> = {};
    for (const item of items) {
      const tech = item.technicianName || 'غير محدد';
      if (!techMap[tech]) {
        techMap[tech] = { count: 0, revenue: 0, partsCost: 0, laborCost: 0, profit: 0 };
      }
      techMap[tech].count++;
      techMap[tech].revenue += (item.chargeAmount || 0);
      techMap[tech].partsCost += (item.partsCost || 0);
      techMap[tech].laborCost += (item.laborCost || 0);
      techMap[tech].profit += (item.chargeAmount || 0) - (item.partsCost || 0) - (item.laborCost || 0);
    }

    const byTechnician = Object.entries(techMap)
      .map(([name, data]) => ({ name, ...data }))
      .sort((a, b) => b.profit - a.profit);

    // Get available months from all data
    const monthsSet = new Set<string>();
    allItems.forEach(i => {
      const date = i.completedDate || i.receivedDate || '';
      if (date.length >= 7) monthsSet.add(date.substring(0, 7));
    });
    const availableMonths = Array.from(monthsSet).sort().reverse();

    return {
      month: input.month || 'all',
      totalRevenue,
      totalPartsCost,
      totalLaborCost,
      totalCost,
      totalProfit,
      totalDevices: items.length,
      profitMargin: totalRevenue > 0 ? Math.round((totalProfit / totalRevenue) * 100) : 0,
      byTechnician,
      availableMonths,
    };
  }),
});
