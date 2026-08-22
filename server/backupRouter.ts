import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, sql, and, gte, lte, like, or, count, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure, adminProcedure } from "./trpc";
import { requirePermission, requireStoreAdmin } from "./permissionMiddleware";
import { exportRateLimit, bulkOperationRateLimit } from "./middleware/trpcRateLimit";
import { auditBackupExport, auditBackupImport } from "./middleware/auditTrail";
import { logAuditEvent } from "./auth";

// ============ BACKUP, TRASH & AUDIT LOG ROUTER ============

export const trashRouter = router({
  list: protectedProcedure.use(requirePermission("trashAccess")).query(async ({ input, ctx }) => {
    const items = await db.select().from(schema.trash)
      .where(eq(schema.trash.storeId, ctx.user.storeId))
      .orderBy(desc(schema.trash.deletedAt));
    
    return items.map(item => ({
      ...item,
      itemData: JSON.parse(item.itemData),
      relatedData: item.relatedData ? JSON.parse(item.relatedData) : null,
    }));
  }),

  stats: protectedProcedure.use(requirePermission("trashAccess")).query(async ({ input, ctx }) => {
    const items = await db.select().from(schema.trash)
      .where(eq(schema.trash.storeId, ctx.user.storeId));
    
    const inventoryCount = items.filter(i => i.itemType === "inventory").length;
    const purchaseCount = items.filter(i => i.itemType === "supplier_purchase").length;
    const maintenanceCount = items.filter(i => i.itemType === "maintenance").length;
    
    return {
      total: items.length,
      inventory: inventoryCount,
      purchases: purchaseCount,
      maintenance: maintenanceCount,
    };
  }),

  restore: protectedProcedure.use(requirePermission("trashAccess")).input(z.object({
    trashId: z.string(),
    userId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    const [trashItem] = await db.select().from(schema.trash).where(eq(schema.trash.id, input.trashId));
    const storeId = ctx.user.storeId;
    if (!trashItem) return { success: false, message: "العنصر غير موجود في سلة المحذوفات" };
    
    const itemData = JSON.parse(trashItem.itemData);
    const relatedData = trashItem.relatedData ? JSON.parse(trashItem.relatedData) : null;
    
    try {
      if (trashItem.itemType === "inventory") {
        await db.insert(schema.inventory).values(itemData);
        if (relatedData && Array.isArray(relatedData)) {
          for (const maint of relatedData) {
            await db.insert(schema.maintenance).values(maint);
          }
        }
      } else if (trashItem.itemType === "supplier_purchase") {
        await db.insert(schema.supplierPurchases).values(itemData);
        
        const currency = itemData.purchaseCurrency || "USD";
        const amount = Number(itemData.priceOriginal || itemData.priceUSD || 0) * (itemData.quantity || 1);
        if (currency === "USD") {
          await db.execute(sql`UPDATE suppliers SET balance_usd = balance_usd + ${amount} WHERE id = ${itemData.supplierId} AND store_id = ${storeId}`);
        } else {
          await db.execute(sql`UPDATE suppliers SET balance_iqd = balance_iqd + ${amount} WHERE id = ${itemData.supplierId} AND store_id = ${storeId}`);
        }
        
        if (relatedData) {
          if (relatedData.maintenance && Array.isArray(relatedData.maintenance)) {
            for (const maint of relatedData.maintenance) {
              await db.insert(schema.maintenance).values(maint);
            }
          }
          if (relatedData.inventory && Array.isArray(relatedData.inventory)) {
            for (const inv of relatedData.inventory) {
              await db.insert(schema.inventory).values(inv);
            }
          }
        }
      } else if (trashItem.itemType === "maintenance") {
        await db.insert(schema.maintenance).values(itemData);
        if (itemData.purchaseId) {
          await db.update(schema.supplierPurchases)
            .set({ status: "in_maintenance" })
            .where(eq(schema.supplierPurchases.id, itemData.purchaseId));
        }
      }
      
      await db.delete(schema.trash).where(eq(schema.trash.id, input.trashId));
      return { success: true, itemType: trashItem.itemType };
    } catch (error: any) {
      console.error("Error restoring item:", error);
      return { success: false, message: error.message || "فشل في استعادة العنصر" };
    }
  }),

  permanentDelete: protectedProcedure.use(requirePermission("trashAccess")).input(z.string()).mutation(async ({ input, ctx }) => {
    await db.delete(schema.trash).where(eq(schema.trash.id, input));
    return { success: true };
  }),

  emptyAll: protectedProcedure.use(requirePermission("trashAccess")).mutation(async ({ input, ctx }) => {
    await db.delete(schema.trash).where(eq(schema.trash.storeId, ctx.user.storeId));
    return { success: true };
  }),

  cleanupExpired: protectedProcedure.use(requirePermission("trashAccess")).mutation(async ({ ctx }) => {
    const now = new Date();
    await db.delete(schema.trash).where(sql`expires_at < ${now}`);
    return { success: true };
  }),
});


export const backupDataRouter = router({
  export: protectedProcedure.use(requirePermission("backupAccess")).use(exportRateLimit).use(auditBackupExport).query(async ({ ctx }) => {
    const storeId = ctx.user!.storeId;
    const [salesData, saleItemsData, suppliersData, purchasesData, paymentsData, inventoryData, maintenanceData, externalMaintenanceData, returnsData, exchangesData, settingsData, usersData, permissionsData] = await Promise.all([
      db.select().from(schema.sales).where(eq(schema.sales.storeId, storeId)),
      db.select().from(schema.saleItems).where(eq(schema.saleItems.storeId, storeId)),
      db.select().from(schema.suppliers).where(eq(schema.suppliers.storeId, storeId)),
      db.select().from(schema.supplierPurchases).where(eq(schema.supplierPurchases.storeId, storeId)),
      db.select().from(schema.supplierPayments).where(eq(schema.supplierPayments.storeId, storeId)),
      db.select().from(schema.inventory).where(eq(schema.inventory.storeId, storeId)),
      db.select().from(schema.maintenance).where(eq(schema.maintenance.storeId, storeId)),
      db.select().from(schema.externalMaintenance).where(eq(schema.externalMaintenance.storeId, storeId)),
      db.select().from(schema.returns).where(eq(schema.returns.storeId, storeId)),
      db.select().from(schema.exchanges).where(eq(schema.exchanges.storeId, storeId)),
      db.select().from(schema.settings).where(eq(schema.settings.storeId, storeId)),
      db.select().from(schema.users).where(eq(schema.users.storeId, storeId)),
      // SECURITY: Scope permissions to only this store's users (prevents cross-tenant data leak)
      db.select().from(schema.userPermissions).where(
        inArray(schema.userPermissions.userId,
          db.select({ openId: schema.users.openId }).from(schema.users).where(eq(schema.users.storeId, storeId))
        )
      ),
    ]);

    return {
      exportDate: new Date().toISOString(),
      version: "2.0",
      data: {
        sales: salesData,
        saleItems: saleItemsData,
        suppliers: suppliersData,
        supplierPurchases: purchasesData,
        supplierPayments: paymentsData,
        inventory: inventoryData,
        maintenance: maintenanceData,
        externalMaintenance: externalMaintenanceData,
        returns: returnsData,
        exchanges: exchangesData,
        settings: settingsData,
        users: usersData,
        userPermissions: permissionsData,
      },
    };
  }),

  import: protectedProcedure.use(requireStoreAdmin()).use(bulkOperationRateLimit).use(auditBackupImport).input(z.object({
    data: z.object({
      suppliers: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
      supplierPurchases: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
      supplierPayments: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
      inventory: z.array(z.record(z.string(), z.unknown())).max(5000).optional(),
      maintenance: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
      sales: z.array(z.record(z.string(), z.unknown())).max(5000).optional(),
      saleItems: z.array(z.record(z.string(), z.unknown())).max(10000).optional(),
      externalMaintenance: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
      returns: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
      exchanges: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
      settings: z.array(z.record(z.string(), z.unknown())).max(200).optional(),
    }),
    clearExisting: z.boolean().default(false),
  })).mutation(async ({ input, ctx }) => {
    const { data, clearExisting } = input;
    
    try {
      const storeId = ctx.user!.storeId;
      if (clearExisting) {
        await db.delete(schema.saleItems).where(eq(schema.saleItems.storeId, storeId));
        await db.delete(schema.sales).where(eq(schema.sales.storeId, storeId));
        await db.delete(schema.supplierPayments).where(eq(schema.supplierPayments.storeId, storeId));
        await db.delete(schema.supplierPurchases).where(eq(schema.supplierPurchases.storeId, storeId));
        await db.delete(schema.suppliers).where(eq(schema.suppliers.storeId, storeId));
        await db.delete(schema.maintenance).where(eq(schema.maintenance.storeId, storeId));
        await db.delete(schema.inventory).where(eq(schema.inventory.storeId, storeId));
        await db.delete(schema.externalMaintenance).where(eq(schema.externalMaintenance.storeId, storeId));
        await db.delete(schema.returns).where(eq(schema.returns.storeId, storeId));
        await db.delete(schema.exchanges).where(eq(schema.exchanges.storeId, storeId));
        await db.delete(schema.settings).where(eq(schema.settings.storeId, storeId));
      }

      let imported = {
        suppliers: 0, purchases: 0, payments: 0, inventory: 0,
        maintenance: 0, sales: 0, saleItems: 0, externalMaintenance: 0,
        returns: 0, exchanges: 0, settings: 0,
      };

      if (data.suppliers?.length) {
        for (const item of data.suppliers) {
          try { await db.insert(schema.suppliers).values(item as any); imported.suppliers++; } catch (e) {}
        }
      }
      if (data.supplierPurchases?.length) {
        for (const item of data.supplierPurchases) {
          try { await db.insert(schema.supplierPurchases).values(item as any); imported.purchases++; } catch (e) {}
        }
      }
      if (data.supplierPayments?.length) {
        for (const item of data.supplierPayments) {
          try { await db.insert(schema.supplierPayments).values(item as any); imported.payments++; } catch (e) {}
        }
      }
      if (data.inventory?.length) {
        for (const item of data.inventory) {
          try { await db.insert(schema.inventory).values(item as any); imported.inventory++; } catch (e) {}
        }
      }
      if (data.maintenance?.length) {
        for (const item of data.maintenance) {
          try { await db.insert(schema.maintenance).values(item as any); imported.maintenance++; } catch (e) {}
        }
      }
      if (data.sales?.length) {
        for (const item of data.sales) {
          try { await db.insert(schema.sales).values(item as any); imported.sales++; } catch (e) {}
        }
      }
      if (data.saleItems?.length) {
        for (const item of data.saleItems) {
          try { await db.insert(schema.saleItems).values(item as any); imported.saleItems++; } catch (e) {}
        }
      }
      if (data.externalMaintenance?.length) {
        for (const item of data.externalMaintenance) {
          try { await db.insert(schema.externalMaintenance).values(item as any); imported.externalMaintenance++; } catch (e) {}
        }
      }
      if (data.returns?.length) {
        for (const item of data.returns) {
          try { await db.insert(schema.returns).values(item as any); imported.returns++; } catch (e) {}
        }
      }
      if (data.exchanges?.length) {
        for (const item of data.exchanges) {
          try { await db.insert(schema.exchanges).values(item as any); imported.exchanges++; } catch (e) {}
        }
      }
      if (data.settings?.length) {
        for (const item of data.settings) {
          try { await db.insert(schema.settings).values(item as any); imported.settings++; } catch (e) {}
        }
      }

      return { success: true, imported };
    } catch (error: any) {
      return { success: false, message: error.message };
    }
  }),

  stats: protectedProcedure.use(requirePermission("reportsView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    // OPTIMIZED: Parallel queries with storeId filter (prevents cross-store data leakage)
    const [salesCount, inventoryCount, suppliersCount, purchasesCount, maintenanceCount, usersCount] = await Promise.all([
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.sales).where(eq(schema.sales.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.inventory).where(eq(schema.inventory.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.suppliers).where(eq(schema.suppliers.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.supplierPurchases).where(eq(schema.supplierPurchases.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.maintenance).where(eq(schema.maintenance.storeId, storeId)),
      db.select({ count: sql<number>`COUNT(*)` }).from(schema.users).where(eq(schema.users.storeId, storeId)),
    ]);

    return {
      sales: salesCount?.[0]?.count || 0,
      inventory: inventoryCount?.[0]?.count || 0,
      suppliers: suppliersCount?.[0]?.count || 0,
      purchases: purchasesCount?.[0]?.count || 0,
      maintenance: maintenanceCount?.[0]?.count || 0,
      users: usersCount?.[0]?.count || 0,
    };
  }),
});

export const auditLogRouter = router({
  list: adminProcedure
    .input(
      z.object({
        action: z.string().optional(),
        resource: z.string().optional(),
        userId: z.string().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        search: z.string().optional(),
        page: z.number().default(1),
        limit: z.number().default(30),
      }).optional()
    )
    .query(async ({ input, ctx }) => {
      const { action, resource, userId, startDate, endDate, search, page, limit } = input || { page: 1, limit: 30 };
      const offset = ((page || 1) - 1) * (limit || 30);
      const storeId = ctx.user.storeId;

      let conditions: any[] = [eq(schema.auditLog.storeId, storeId)];
      if (action) conditions.push(eq(schema.auditLog.action, action));
      if (resource) conditions.push(eq(schema.auditLog.resource, resource));
      if (userId) conditions.push(eq(schema.auditLog.userId, userId));
      if (startDate) conditions.push(gte(schema.auditLog.createdAt, new Date(startDate)));
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        conditions.push(lte(schema.auditLog.createdAt, end));
      }
      if (search) {
        conditions.push(
          or(
            like(schema.auditLog.action, `%${search}%`),
            like(schema.auditLog.resource, `%${search}%`),
            like(schema.auditLog.details, `%${search}%`),
            like(schema.auditLog.ipAddress, `%${search}%`)
          )
        );
      }

      const whereClause = and(...conditions);

      const [logs, [totalCount]] = await Promise.all([
        db
          .select()
          .from(schema.auditLog)
          .where(whereClause)
          .orderBy(desc(schema.auditLog.createdAt))
          .limit(limit || 30)
          .offset(offset),
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(schema.auditLog)
          .where(whereClause),
      ]);

      return {
        logs,
        total: totalCount?.count || 0,
        page: page || 1,
        limit: limit || 30,
        totalPages: Math.ceil((totalCount?.count || 0) / (limit || 30)),
      };
    }),

  getActions: adminProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const actions = await db
      .selectDistinct({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.storeId, storeId))
      .orderBy(schema.auditLog.action);
    return actions.map(a => a.action);
  }),

  getResources: adminProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const resources = await db
      .selectDistinct({ resource: schema.auditLog.resource })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), sql`${schema.auditLog.resource} IS NOT NULL`))
      .orderBy(schema.auditLog.resource);
    return resources.map(r => r.resource).filter(Boolean);
  }),

  getUsers: adminProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const userIds = await db
      .selectDistinct({ userId: schema.auditLog.userId })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), sql`${schema.auditLog.userId} IS NOT NULL`));

    // Get user details for each userId
    const userIdList = userIds.map(u => u.userId).filter(Boolean) as string[];
    if (userIdList.length === 0) return [];

    const users = await db
      .select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName })
      .from(schema.users)
      .where(inArray(schema.users.openId, userIdList));

    return users;
  }),

  getStats: adminProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);

    const [totalCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.storeId, storeId));

    const [todayCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), gte(schema.auditLog.createdAt, today)));

    const [weekCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), gte(schema.auditLog.createdAt, weekAgo)));

    // Get top actions this week
    const topActions = await db
      .select({
        action: schema.auditLog.action,
        count: sql<number>`COUNT(*)`,
      })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.storeId, storeId), gte(schema.auditLog.createdAt, weekAgo)))
      .groupBy(schema.auditLog.action)
      .orderBy(desc(sql`COUNT(*)`))
      .limit(5);

    return {
      total: totalCount?.count || 0,
      today: todayCount?.count || 0,
      thisWeek: weekCount?.count || 0,
      topActions,
    };
  }),
});
