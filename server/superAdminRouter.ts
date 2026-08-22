/**
 * Super Admin Router
 * 
 * Provides full system-wide management capabilities:
 * - Overview dashboard with KPIs
 * - Store management (list, details, enable/disable)
 * - User management across all stores
 * - Subscription management
 * - Audit log viewer
 * - Usage statistics per store
 * 
 * All procedures use superAdminProcedure (requires super_admin or root role)
 */
import { z } from "zod";
import { router, superAdminProcedure } from "./trpc";
import { db } from "./db";
import {
  stores,
  users,
  storeMembers,
  subscriptions,
  auditLog,
  sales,
  saleItems,
  inventory,
  suppliers,
  maintenance,
  expenses,
  agents,
  agentCommissions,
  agentNotifications,
} from "../drizzle/schema";
import { eq, desc, sql, and, gte, lte, like, count, sum, inArray } from "drizzle-orm";
import bcrypt from "bcryptjs";

// Notification helper
async function notifyOwner({ title, content }: { title: string; content: string }): Promise<boolean> {
  const forgeBaseUrl = process.env.BUILT_IN_FORGE_API_URL;
  const forgeKey = process.env.BUILT_IN_FORGE_API_KEY;
  if (!forgeBaseUrl || !forgeKey) return false;
  try {
    const resp = await fetch(
      `${forgeBaseUrl}/webdevtoken.v1.WebDevService/SendNotification`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${forgeKey}`,
          "connect-protocol-version": "1",
        },
        body: JSON.stringify({ title, content }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}
import { nanoid } from "nanoid";

export const superAdminRouter = router({
  // ==================== OVERVIEW ====================
  overview: superAdminProcedure.query(async () => {
    const [storesCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(stores);

    const [usersCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(users);

    const [activeStoresCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(stores)
      .where(eq(stores.isActive, true));

    const [totalSalesCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(sales);

    const [totalRevenueDinar] = await db
      .select({ total: sql<number>`COALESCE(SUM(totalPriceDinar), 0)` })
      .from(sales);

    const [totalRevenueUSD] = await db
      .select({ total: sql<number>`COALESCE(SUM(totalPriceUSD), 0)` })
      .from(sales);

    const [activeSubscriptions] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(subscriptions)
      .where(eq(subscriptions.status, "active"));

    const [inventoryCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(inventory);

    // Recent activity - last 7 days sales count
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [recentSales] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(sales)
      .where(gte(sales.createdAt, sevenDaysAgo));

    return {
      totalStores: storesCount?.count || 0,
      activeStores: activeStoresCount?.count || 0,
      totalUsers: usersCount?.count || 0,
      totalSales: totalSalesCount?.count || 0,
      totalRevenueDinar: totalRevenueDinar?.total || 0,
      totalRevenueUSD: totalRevenueUSD?.total || 0,
      activeSubscriptions: activeSubscriptions?.count || 0,
      totalInventory: inventoryCount?.count || 0,
      recentSalesWeek: recentSales?.count || 0,
    };
  }),

  // ==================== SALES TREND ====================
  salesTrend: superAdminProcedure
    .input(
      z.object({
        days: z.number().default(30),
      }).optional()
    )
    .query(async ({ input }) => {
      const days = input?.days || 30;
      const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      const startDateStr = startDate.toISOString().split('T')[0];

      // Get daily sales aggregation
      const dailySales = await db
        .select({
          date: sales.saleDate,
          count: sql<number>`COUNT(*)`,
          totalDinar: sql<number>`COALESCE(SUM(totalPriceDinar), 0)`,
          totalUSD: sql<number>`COALESCE(SUM(totalPriceUSD), 0)`,
        })
        .from(sales)
        .where(gte(sales.saleDate, startDateStr))
        .groupBy(sales.saleDate)
        .orderBy(sales.saleDate);

      // Get new stores registered in the period
      const newStores = await db
        .select({
          date: sql<string>`DATE(created_at)`,
          count: sql<number>`COUNT(*)`,
        })
        .from(stores)
        .where(gte(stores.createdAt, startDate))
        .groupBy(sql`DATE(created_at)`)
        .orderBy(sql`DATE(created_at)`);

      return {
        dailySales: dailySales.map(d => ({
          date: d.date,
          count: Number(d.count),
          totalDinar: Number(d.totalDinar),
          totalUSD: Number(d.totalUSD),
        })),
        newStores: newStores.map(s => ({
          date: String(s.date),
          count: Number(s.count),
        })),
      };
    }),

  // ==================== STORES ====================
  listStores: superAdminProcedure
    .input(
      z.object({
        search: z.string().optional(),
        status: z.enum(["all", "active", "inactive"]).default("all"),
        page: z.number().default(1),
        limit: z.number().default(20),
      }).optional()
    )
    .query(async ({ input }) => {
      const { search, status, page, limit } = input || { search: undefined, status: "all", page: 1, limit: 20 };
      const offset = ((page || 1) - 1) * (limit || 20);

      let conditions: any[] = [];
      if (status === "active") conditions.push(eq(stores.isActive, true));
      if (status === "inactive") conditions.push(eq(stores.isActive, false));
      if (search) conditions.push(like(stores.name, `%${search}%`));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const storesList = await db
        .select()
        .from(stores)
        .where(whereClause)
        .orderBy(desc(stores.createdAt))
        .limit(limit || 20)
        .offset(offset);

      // Get member count and subscription for each store
      const storesWithDetails = await Promise.all(
        storesList.map(async (store) => {
          const [memberCount] = await db
            .select({ count: sql<number>`COUNT(*)` })
            .from(storeMembers)
            .where(eq(storeMembers.storeId, store.id));

          const [userCount] = await db
            .select({ count: sql<number>`COUNT(*)` })
            .from(users)
            .where(eq(users.storeId, store.id));

          const subscription = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.storeId, store.id))
            .orderBy(desc(subscriptions.createdAt))
            .limit(1);

          const [salesCount] = await db
            .select({ count: sql<number>`COUNT(*)` })
            .from(sales)
            .where(eq(sales.storeId, store.id));

          return {
            ...store,
            memberCount: memberCount?.count || 0,
            userCount: userCount?.count || 0,
            salesCount: salesCount?.count || 0,
            subscription: subscription[0] || null,
          };
        })
      );

      const [totalCount] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(stores)
        .where(whereClause);

      return {
        stores: storesWithDetails,
        total: totalCount?.count || 0,
        page: page || 1,
        limit: limit || 20,
      };
    }),

  getStoreDetails: superAdminProcedure
    .input(z.object({ storeId: z.string() }))
    .query(async ({ input }) => {
      const store = await db
        .select()
        .from(stores)
        .where(eq(stores.id, input.storeId))
        .limit(1);

      if (!store[0]) {
        throw new Error("Store not found");
      }

      // Get members
      const members = await db
        .select()
        .from(storeMembers)
        .where(eq(storeMembers.storeId, input.storeId));

      // Get users
      const storeUsers = await db
        .select()
        .from(users)
        .where(eq(users.storeId, input.storeId));

      // Get subscription
      const subscription = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.storeId, input.storeId))
        .orderBy(desc(subscriptions.createdAt))
        .limit(1);

      // Get usage stats
      const [salesCount] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(sales)
        .where(eq(sales.storeId, input.storeId));

      const [inventoryCount] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(inventory)
        .where(eq(inventory.storeId, input.storeId));

      const [suppliersCount] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(suppliers)
        .where(eq(suppliers.storeId, input.storeId));

      // Recent audit log
      const recentAudit = await db
        .select()
        .from(auditLog)
        .where(eq(auditLog.storeId, input.storeId))
        .orderBy(desc(auditLog.createdAt))
        .limit(10);

      return {
        store: store[0],
        members,
        users: storeUsers,
        subscription: subscription[0] || null,
        usage: {
          sales: salesCount?.count || 0,
          inventory: inventoryCount?.count || 0,
          suppliers: suppliersCount?.count || 0,
        },
        recentAudit,
      };
    }),

  updateStoreStatus: superAdminProcedure
    .input(
      z.object({
        storeId: z.string(),
        isActive: z.boolean(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await db
        .update(stores)
        .set({
          isActive: input.isActive,
          updatedAt: new Date(),
        })
        .where(eq(stores.id, input.storeId));

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: input.storeId,
        userId: ctx.user.userId,
        action: input.isActive ? "store_enabled" : "store_disabled",
        resource: "stores",
        resourceId: input.storeId,
        details: JSON.stringify({ changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // ==================== USERS ====================
  listAllUsers: superAdminProcedure
    .input(
      z.object({
        search: z.string().optional(),
        role: z.string().optional(),
        storeId: z.string().optional(),
        page: z.number().default(1),
        limit: z.number().default(20),
      }).optional()
    )
    .query(async ({ input }) => {
      const { search, role, storeId, page, limit } = input || { search: undefined, role: undefined, storeId: undefined, page: 1, limit: 20 };
      const offset = ((page || 1) - 1) * (limit || 20);

      let conditions: any[] = [];
      if (role) conditions.push(eq(users.role, role));
      if (storeId) conditions.push(eq(users.storeId, storeId));
      if (search) conditions.push(like(users.username, `%${search}%`));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const usersList = await db
        .select({
          id: users.id,
          openId: users.openId,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          storeId: users.storeId,
          isActive: users.isActive,
          lastLogin: users.lastLogin,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(whereClause)
        .orderBy(desc(users.createdAt))
        .limit(limit || 20)
        .offset(offset);

      // Enrich with store name
      const usersWithStore = await Promise.all(
        usersList.map(async (user) => {
          if (user.storeId) {
            const store = await db
              .select({ name: stores.name })
              .from(stores)
              .where(eq(stores.id, user.storeId))
              .limit(1);
            return { ...user, storeName: store[0]?.name || "Unknown" };
          }
          return { ...user, storeName: "No Store" };
        })
      );

      const [totalCount] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(users)
        .where(whereClause);

      return {
        users: usersWithStore,
        total: totalCount?.count || 0,
        page: page || 1,
        limit: limit || 20,
      };
    }),

  updateUserRole: superAdminProcedure
    .input(
      z.object({
        userId: z.string(),
        role: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await db
        .update(users)
        .set({
          role: input.role,
          updatedAt: new Date(),
        })
        .where(eq(users.openId, input.userId));

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "user_role_changed",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ newRole: input.role, changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // ==================== SUBSCRIPTIONS ====================
  listSubscriptions: superAdminProcedure
    .input(
      z.object({
        status: z.string().optional(),
        plan: z.string().optional(),
        page: z.number().default(1),
        limit: z.number().default(20),
      }).optional()
    )
    .query(async ({ input }) => {
      const { status, plan, page, limit } = input || { status: undefined, plan: undefined, page: 1, limit: 20 };
      const offset = ((page || 1) - 1) * (limit || 20);

      let conditions: any[] = [];
      if (status) conditions.push(eq(subscriptions.status, status));
      if (plan) conditions.push(eq(subscriptions.plan, plan));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const subsList = await db
        .select()
        .from(subscriptions)
        .where(whereClause)
        .orderBy(desc(subscriptions.createdAt))
        .limit(limit || 20)
        .offset(offset);

      // Enrich with store name
      const subsWithStore = await Promise.all(
        subsList.map(async (sub) => {
          const store = await db
            .select({ name: stores.name })
            .from(stores)
            .where(eq(stores.id, sub.storeId))
            .limit(1);
          return { ...sub, storeName: store[0]?.name || "Unknown" };
        })
      );

      const [totalCount] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(subscriptions)
        .where(whereClause);

      return {
        subscriptions: subsWithStore,
        total: totalCount?.count || 0,
        page: page || 1,
        limit: limit || 20,
      };
    }),

  createSubscription: superAdminProcedure
    .input(
      z.object({
        storeId: z.string(),
        plan: z.enum(["free", "basic", "pro", "enterprise"]),
        status: z.enum(["active", "expired", "suspended", "cancelled"]).default("active"),
        endDate: z.string().optional(), // ISO date string
        maxUsers: z.number().optional(),
        maxProducts: z.number().optional(),
        maxMonthlySales: z.number().optional(),
        storageQuotaMB: z.number().optional(),
        features: z.string().optional(), // JSON array
        amount: z.string().optional(),
        currency: z.string().optional(),
        paymentMethod: z.string().optional(),
        notes: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const id = nanoid();
      const now = new Date();

      await db.insert(subscriptions).values({
        id,
        storeId: input.storeId,
        plan: input.plan,
        status: input.status,
        startDate: now,
        endDate: input.endDate ? new Date(input.endDate) : null,
        maxUsers: input.maxUsers || (input.plan === "free" ? 3 : input.plan === "basic" ? 10 : input.plan === "pro" ? 25 : 100),
        maxProducts: input.maxProducts || (input.plan === "free" ? 100 : input.plan === "basic" ? 500 : input.plan === "pro" ? 2000 : 10000),
        maxMonthlySales: input.maxMonthlySales || (input.plan === "free" ? 500 : input.plan === "basic" ? 2000 : input.plan === "pro" ? 10000 : 50000),
        storageQuotaMB: input.storageQuotaMB || (input.plan === "free" ? 100 : input.plan === "basic" ? 500 : input.plan === "pro" ? 2000 : 10000),
        features: input.features || null,
        amount: input.amount || "0",
        currency: input.currency || "USD",
        paymentMethod: input.paymentMethod || null,
        notes: input.notes || null,
        createdAt: now,
        updatedAt: now,
      });

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: input.storeId,
        userId: ctx.user.userId,
        action: "subscription_created",
        resource: "subscriptions",
        resourceId: id,
        details: JSON.stringify({ plan: input.plan, createdBy: ctx.user.name }),
        createdAt: now,
      });

      return { id, success: true };
    }),

  updateSubscription: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        plan: z.enum(["free", "basic", "pro", "enterprise"]).optional(),
        status: z.enum(["active", "expired", "suspended", "cancelled"]).optional(),
        endDate: z.string().optional(),
        maxUsers: z.number().optional(),
        maxProducts: z.number().optional(),
        maxMonthlySales: z.number().optional(),
        storageQuotaMB: z.number().optional(),
        features: z.string().optional(),
        amount: z.string().optional(),
        currency: z.string().optional(),
        paymentMethod: z.string().optional(),
        notes: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const updateData: any = { updatedAt: new Date() };
      if (input.plan !== undefined) updateData.plan = input.plan;
      if (input.status !== undefined) updateData.status = input.status;
      if (input.endDate !== undefined) updateData.endDate = new Date(input.endDate);
      if (input.maxUsers !== undefined) updateData.maxUsers = input.maxUsers;
      if (input.maxProducts !== undefined) updateData.maxProducts = input.maxProducts;
      if (input.maxMonthlySales !== undefined) updateData.maxMonthlySales = input.maxMonthlySales;
      if (input.storageQuotaMB !== undefined) updateData.storageQuotaMB = input.storageQuotaMB;
      if (input.features !== undefined) updateData.features = input.features;
      if (input.amount !== undefined) updateData.amount = input.amount;
      if (input.currency !== undefined) updateData.currency = input.currency;
      if (input.paymentMethod !== undefined) updateData.paymentMethod = input.paymentMethod;
      if (input.notes !== undefined) updateData.notes = input.notes;

      await db
        .update(subscriptions)
        .set(updateData)
        .where(eq(subscriptions.id, input.id));

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "subscription_updated",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({ changes: Object.keys(updateData), changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // Extend or reduce subscription duration by days
  adjustSubscriptionDuration: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        days: z.number(), // positive = extend, negative = reduce
        reason: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      if (!sub) throw new Error("الاشتراك غير موجود");

      const currentEnd = sub.endDate ? new Date(sub.endDate) : new Date();
      const newEnd = new Date(currentEnd.getTime() + input.days * 24 * 60 * 60 * 1000);

      // If extending and subscription was expired, reactivate it
      const now = new Date();
      const shouldReactivate = input.days > 0 && newEnd > now && sub.status === "expired";

      const updateData: any = { endDate: newEnd, updatedAt: new Date() };
      if (shouldReactivate) updateData.status = "active";

      await db.update(subscriptions).set(updateData).where(eq(subscriptions.id, input.id));

      // If reactivating, also reactivate the store
      if (shouldReactivate) {
        await db.update(stores).set({ isActive: true }).where(eq(stores.id, sub.storeId));
      }

      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub.storeId,
        userId: ctx.user.userId,
        action: input.days > 0 ? "subscription_extended" : "subscription_reduced",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({
          days: input.days,
          previousEnd: currentEnd.toISOString(),
          newEnd: newEnd.toISOString(),
          reason: input.reason,
          changedBy: ctx.user.name,
        }),
        createdAt: new Date(),
      });

      return { success: true, newEndDate: newEnd.toISOString() };
    }),

  // Set subscription end date directly
  setSubscriptionEndDate: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        endDate: z.string(),
        reason: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      if (!sub) throw new Error("الاشتراك غير موجود");

      const newEnd = new Date(input.endDate);
      const now = new Date();
      const shouldReactivate = newEnd > now && (sub.status === "expired" || sub.status === "cancelled");

      const updateData: any = { endDate: newEnd, updatedAt: new Date() };
      if (shouldReactivate) updateData.status = "active";

      await db.update(subscriptions).set(updateData).where(eq(subscriptions.id, input.id));

      if (shouldReactivate) {
        await db.update(stores).set({ isActive: true }).where(eq(stores.id, sub.storeId));
      }

      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub.storeId,
        userId: ctx.user.userId,
        action: "subscription_end_date_set",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({
          previousEnd: sub.endDate ? new Date(sub.endDate).toISOString() : null,
          newEnd: newEnd.toISOString(),
          reason: input.reason,
          changedBy: ctx.user.name,
        }),
        createdAt: new Date(),
      });

      return { success: true, newEndDate: newEnd.toISOString() };
    }),

  freezeSubscription: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        reason: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await db
        .update(subscriptions)
        .set({ status: "suspended", updatedAt: new Date(), notes: input.reason || "تم التجميد من قبل مدير النظام" })
        .where(eq(subscriptions.id, input.id));
      // Also deactivate the store
      const sub = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      if (sub[0]) {
        await db.update(stores).set({ isActive: false }).where(eq(stores.id, sub[0].storeId));
      }
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub[0]?.storeId || "",
        userId: ctx.user.userId,
        action: "subscription_frozen",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({ reason: input.reason, frozenBy: ctx.user.name }),
        createdAt: new Date(),
      });
      return { success: true };
    }),

  unfreezeSubscription: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await db
        .update(subscriptions)
        .set({ status: "active", updatedAt: new Date(), notes: null })
        .where(eq(subscriptions.id, input.id));
      // Reactivate the store
      const sub = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      if (sub[0]) {
        await db.update(stores).set({ isActive: true }).where(eq(stores.id, sub[0].storeId));
      }
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub[0]?.storeId || "",
        userId: ctx.user.userId,
        action: "subscription_unfrozen",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({ unfrozenBy: ctx.user.name }),
        createdAt: new Date(),
      });
      return { success: true };
    }),

  deleteSubscription: superAdminProcedure
    .input(
      z.object({
        id: z.string(),
        reason: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const sub = await db.select().from(subscriptions).where(eq(subscriptions.id, input.id)).limit(1);
      // Mark as cancelled (soft delete)
      await db
        .update(subscriptions)
        .set({ status: "cancelled", updatedAt: new Date(), notes: input.reason || "تم الحذف من قبل مدير النظام" })
        .where(eq(subscriptions.id, input.id));
      // Deactivate the store
      if (sub[0]) {
        await db.update(stores).set({ isActive: false }).where(eq(stores.id, sub[0].storeId));
      }
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: sub[0]?.storeId || "",
        userId: ctx.user.userId,
        action: "subscription_deleted",
        resource: "subscriptions",
        resourceId: input.id,
        details: JSON.stringify({ reason: input.reason, deletedBy: ctx.user.name }),
        createdAt: new Date(),
      });
      return { success: true };
    }),

  // ==================== STORE CRUD ====================
  createStore: superAdminProcedure
    .input(
      z.object({
        name: z.string().min(1),
        slug: z.string().min(1),
        ownerOpenId: z.string().min(1),
        phone: z.string().optional(),
        email: z.string().optional(),
        address: z.string().optional(),
        city: z.string().optional(),
        country: z.string().optional(),
        currency: z.string().default("IQD"),
        secondaryCurrency: z.string().default("USD"),
        exchangeRate: z.string().default("1480"),
        taxNumber: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const id = nanoid();
      const now = new Date();

      await db.insert(stores).values({
        id,
        name: input.name,
        slug: input.slug,
        ownerOpenId: input.ownerOpenId,
        phone: input.phone || null,
        email: input.email || null,
        address: input.address || null,
        city: input.city || null,
        country: input.country || null,
        currency: input.currency,
        secondaryCurrency: input.secondaryCurrency,
        exchangeRate: input.exchangeRate,
        taxNumber: input.taxNumber || null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: id,
        userId: ctx.user.userId,
        action: "store_created",
        resource: "stores",
        resourceId: id,
        details: JSON.stringify({ name: input.name, createdBy: ctx.user.name }),
        createdAt: now,
      });

            // Notify admin about new store creation
      try {
        await notifyOwner({
          title: "🏪 إنشاء متجر جديد (بواسطة الأدمن)",
          content: `متجر: ${input.name}\nالمالك: ${input.ownerOpenId}\nالهاتف: ${input.phone || "غير محدد"}\nالبريد: ${input.email || "غير محدد"}\nأنشأه: ${ctx.user.name}`,
        });
      } catch (e) {
        console.error("[SuperAdmin] Failed to notify about new store:", e);
      }
      return { id, success: true };
    }),
  updateStore: superAdminProcedure
    .input(
      z.object({
        storeId: z.string(),
        name: z.string().optional(),
        slug: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().optional(),
        address: z.string().optional(),
        city: z.string().optional(),
        country: z.string().optional(),
        currency: z.string().optional(),
        secondaryCurrency: z.string().optional(),
        exchangeRate: z.string().optional(),
        taxNumber: z.string().optional(),
        logoUrl: z.string().optional(),
        isActive: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const updateData: any = { updatedAt: new Date() };
      if (input.name !== undefined) updateData.name = input.name;
      if (input.slug !== undefined) updateData.slug = input.slug;
      if (input.phone !== undefined) updateData.phone = input.phone;
      if (input.email !== undefined) updateData.email = input.email;
      if (input.address !== undefined) updateData.address = input.address;
      if (input.city !== undefined) updateData.city = input.city;
      if (input.country !== undefined) updateData.country = input.country;
      if (input.currency !== undefined) updateData.currency = input.currency;
      if (input.secondaryCurrency !== undefined) updateData.secondaryCurrency = input.secondaryCurrency;
      if (input.exchangeRate !== undefined) updateData.exchangeRate = input.exchangeRate;
      if (input.taxNumber !== undefined) updateData.taxNumber = input.taxNumber;
      if (input.logoUrl !== undefined) updateData.logoUrl = input.logoUrl;
      if (input.isActive !== undefined) updateData.isActive = input.isActive;

      await db.update(stores).set(updateData).where(eq(stores.id, input.storeId));

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: input.storeId,
        userId: ctx.user.userId,
        action: "store_updated",
        resource: "stores",
        resourceId: input.storeId,
        details: JSON.stringify({ changes: Object.keys(updateData), changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  deleteStore: superAdminProcedure
    .input(z.object({ storeId: z.string(), hardDelete: z.boolean().default(false) }))
    .mutation(async ({ input, ctx }) => {
      const storeId = input.storeId;

      if (input.hardDelete) {
        // Hard delete: remove all store data permanently (wrapped in transaction)
        await db.transaction(async (tx) => {
          // Delete maintenance_parts via maintenance_id (no store_id column)
          await tx.execute(sql`DELETE FROM maintenance_parts WHERE maintenance_id IN (SELECT id FROM maintenance WHERE store_id = ${storeId})`);
          await tx.execute(sql`DELETE FROM external_maintenance_parts WHERE external_maintenance_id IN (SELECT id FROM external_maintenance WHERE store_id = ${storeId})`);
          // Tables with store_id
          await tx.execute(sql`DELETE FROM sale_items WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM sales WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM inventory WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM maintenance WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM suppliers WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM supplier_purchases WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM supplier_payments WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM returns WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM exchanges WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM external_maintenance WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM settings WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM trash WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM user_permissions WHERE user_id IN (SELECT openId FROM users WHERE store_id = ${storeId})`);
          await tx.execute(sql`DELETE FROM product_categories WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM expenses WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM debt_payments WHERE debt_id IN (SELECT id FROM debts WHERE store_id = ${storeId})`);
          await tx.execute(sql`DELETE FROM debts WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM installment_payments WHERE installment_id IN (SELECT id FROM installments WHERE store_id = ${storeId})`);
          await tx.execute(sql`DELETE FROM installments WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM accessories_categories WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM accessories_inventory WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM accessories_sales WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM inventory_movements WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM loyalty_settings WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM loyalty_customers WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM points_transactions WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM spin_log WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM wheel_prizes WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM raffles WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM prediction_contests WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM prediction_entries WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM warranties WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM warranty_claims WHERE store_id = ${storeId}`);
          // Support tickets and replies
          await tx.execute(sql`DELETE FROM support_replies WHERE ticket_id IN (SELECT id FROM support_tickets WHERE store_id = ${storeId})`);
          await tx.execute(sql`DELETE FROM support_tickets WHERE store_id = ${storeId}`);
          // HR tables
          await tx.execute(sql`DELETE FROM hr_notifications WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_rewards_penalties WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_payroll WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_advances WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_leave_balances WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_leave_applications WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_leave_types WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_attendance WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_shifts WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_holidays WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_employees WHERE store_id = ${storeId}`);
          await tx.execute(sql`DELETE FROM hr_departments WHERE store_id = ${storeId}`);
          // Agent commissions
          await tx.execute(sql`DELETE FROM agent_commissions WHERE store_id = ${storeId}`);
          // Users, members, subscriptions
          await tx.delete(users).where(eq(users.storeId, storeId));
          await tx.delete(storeMembers).where(eq(storeMembers.storeId, storeId));
          await tx.delete(subscriptions).where(eq(subscriptions.storeId, storeId));
          // Audit logs
          await tx.execute(sql`DELETE FROM audit_log WHERE store_id = ${storeId}`);
          // Finally delete the store itself
          await tx.delete(stores).where(eq(stores.id, storeId));
        });
      } else {
        // Soft delete: just deactivate
        await db.update(stores).set({ isActive: false, updatedAt: new Date() }).where(eq(stores.id, storeId));
      }

      // Log the action (in a different store context since this store may be deleted)
      try {
        await db.insert(auditLog).values({
          id: nanoid(),
          storeId: "system",
          userId: ctx.user.userId,
          action: input.hardDelete ? "store_permanently_deleted" : "store_deactivated",
          resource: "stores",
          resourceId: storeId,
          details: JSON.stringify({ deletedBy: ctx.user.name, hardDelete: input.hardDelete }),
          createdAt: new Date(),
        });
      } catch (e) {
        // Audit log failure shouldn't block the operation
      }

      return { success: true };
    }),

  // Bulk delete stores
  bulkDeleteStores: superAdminProcedure
    .input(z.object({ storeIds: z.array(z.string()).min(1).max(100), hardDelete: z.boolean().default(false) }))
    .mutation(async ({ input, ctx }) => {
      const { storeIds, hardDelete } = input;
      let deletedCount = 0;
      const failedStoreIds: string[] = [];

      for (const storeId of storeIds) {
        try {
          if (hardDelete) {
            // Hard delete cascade - same as single deleteStore
            await db.execute(sql`DELETE FROM maintenance_parts WHERE maintenance_id IN (SELECT id FROM maintenance WHERE store_id = ${storeId})`);
            await db.execute(sql`DELETE FROM external_maintenance_parts WHERE external_maintenance_id IN (SELECT id FROM external_maintenance WHERE store_id = ${storeId})`);
            await db.execute(sql`DELETE FROM sale_items WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM sales WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM inventory WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM maintenance WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM suppliers WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM supplier_purchases WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM supplier_payments WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM returns WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM exchanges WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM external_maintenance WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM settings WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM trash WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM user_permissions WHERE user_id IN (SELECT openId FROM users WHERE store_id = ${storeId})`);
            await db.execute(sql`DELETE FROM product_categories WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM expenses WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM debt_payments WHERE debt_id IN (SELECT id FROM debts WHERE store_id = ${storeId})`);
            await db.execute(sql`DELETE FROM debts WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM installment_payments WHERE installment_id IN (SELECT id FROM installments WHERE store_id = ${storeId})`);
            await db.execute(sql`DELETE FROM installments WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM accessories_categories WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM accessories_inventory WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM accessories_sales WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM inventory_movements WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM loyalty_settings WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM loyalty_customers WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM points_transactions WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM spin_log WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM wheel_prizes WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM raffles WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM prediction_contests WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM prediction_entries WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM warranties WHERE store_id = ${storeId}`);
            await db.execute(sql`DELETE FROM warranty_claims WHERE store_id = ${storeId}`);
            await db.delete(users).where(eq(users.storeId, storeId));
            await db.delete(storeMembers).where(eq(storeMembers.storeId, storeId));
            await db.delete(subscriptions).where(eq(subscriptions.storeId, storeId));
            await db.execute(sql`DELETE FROM audit_log WHERE store_id = ${storeId}`);
            await db.delete(stores).where(eq(stores.id, storeId));
          } else {
            await db.update(stores).set({ isActive: false, updatedAt: new Date() }).where(eq(stores.id, storeId));
          }
          deletedCount++;
        } catch (e) {
          // Continue with other stores even if one fails
          console.error(`Failed to delete store ${storeId}:`, e);
          failedStoreIds.push(storeId);
        }
      }

      // Log bulk action
      try {
        await db.insert(auditLog).values({
          id: nanoid(),
          storeId: "system",
          userId: ctx.user.userId,
          action: hardDelete ? "stores_bulk_permanently_deleted" : "stores_bulk_deactivated",
          resource: "stores",
          resourceId: storeIds.join(","),
          details: JSON.stringify({ deletedBy: ctx.user.name, count: deletedCount, hardDelete }),
          createdAt: new Date(),
        });
      } catch (e) { /* audit log failure shouldn't block */ }

      return { success: true, deletedCount, failedStoreIds };
    }),

  // ==================== USER CRUD ====================
  createUser: superAdminProcedure
    .input(
      z.object({
        username: z.string().min(1),
        password: z.string().min(4),
        displayName: z.string().optional(),
        role: z.enum(["admin", "store_admin", "user"]).default("user"),
        storeId: z.string(),
        email: z.string().optional(),
        isActive: z.boolean().default(true),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const bcrypt = await import("bcryptjs");
      const openId = nanoid();
      const hashedPassword = await bcrypt.default.hash(input.password, 12);
      const now = new Date();

      await db.insert(users).values({
        openId,
        storeId: input.storeId,
        username: input.username,
        password: hashedPassword,
        displayName: input.displayName || input.username,
        role: input.role,
        email: input.email || null,
        isActive: input.isActive,
        loginMethod: "local",
        createdAt: now,
        updatedAt: now,
        lastSignedIn: now,
      });

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        storeId: input.storeId,
        userId: ctx.user.userId,
        action: "user_created",
        resource: "users",
        resourceId: openId,
        details: JSON.stringify({ username: input.username, role: input.role, createdBy: ctx.user.name }),
        createdAt: now,
      });

      return { openId, success: true };
    }),

  updateUser: superAdminProcedure
    .input(
      z.object({
        userId: z.string(), // openId
        username: z.string().optional(),
        displayName: z.string().optional(),
        role: z.enum(["admin", "store_admin", "user"]).optional(),
        storeId: z.string().optional(),
        email: z.string().optional(),
        isActive: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const updateData: any = { updatedAt: new Date() };
      if (input.username !== undefined) updateData.username = input.username;
      if (input.displayName !== undefined) updateData.displayName = input.displayName;
      if (input.role !== undefined) updateData.role = input.role;
      if (input.storeId !== undefined) updateData.storeId = input.storeId;
      if (input.email !== undefined) updateData.email = input.email;
      if (input.isActive !== undefined) updateData.isActive = input.isActive;

      await db.update(users).set(updateData).where(eq(users.openId, input.userId));

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "user_updated",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ changes: Object.keys(updateData), changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // Deactivate user (soft delete)
  deactivateUser: superAdminProcedure
    .input(z.object({ userId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      // Protect system admin from deactivation
      const [targetUser] = await db.select().from(users).where(eq(users.openId, input.userId)).limit(1);
      if (targetUser && targetUser.role === "admin") {
        throw new Error("لا يمكن تعطيل حساب مدير النظام");
      }
      await db.update(users).set({ isActive: false, updatedAt: new Date() }).where(eq(users.openId, input.userId));

      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "user_deactivated",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ deactivatedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // Permanent delete user (hard delete - irreversible)
  deleteUser: superAdminProcedure
    .input(z.object({ userId: z.string(), confirmDelete: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      // Get user info before deletion for audit
      const [targetUser] = await db.select().from(users).where(eq(users.openId, input.userId)).limit(1);
      if (!targetUser) throw new Error("المستخدم غير موجود");

      // Prevent deleting yourself
      if (input.userId === ctx.user.userId) {
        throw new Error("لا يمكنك حذف حسابك الخاص");
      }

      // Protect system admin from deletion
      if (targetUser.role === "admin") {
        throw new Error("لا يمكن حذف حساب مدير النظام");
      }

      // Delete related data
      await db.delete(storeMembers).where(eq(storeMembers.userOpenId, input.userId));

      // Delete the user permanently
      await db.delete(users).where(eq(users.openId, input.userId));

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "user_permanently_deleted",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({
          deletedBy: ctx.user.name,
          deletedUsername: targetUser.username,
          deletedDisplayName: targetUser.displayName,
        }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  resetPassword: superAdminProcedure
    .input(
      z.object({
        userId: z.string(), // openId
        newPassword: z.string().min(4),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const bcrypt = await import("bcryptjs");
      const hashedPassword = await bcrypt.default.hash(input.newPassword, 12);

      await db.update(users).set({ password: hashedPassword, updatedAt: new Date() }).where(eq(users.openId, input.userId));

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: "password_reset",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ resetBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  toggleUserStatus: superAdminProcedure
    .input(
      z.object({
        userId: z.string(), // openId
        isActive: z.boolean(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      // Protect system admin from status toggle
      const [targetUser] = await db.select().from(users).where(eq(users.openId, input.userId)).limit(1);
      if (targetUser && targetUser.role === "admin" && !input.isActive) {
        throw new Error("لا يمكن تعطيل حساب مدير النظام");
      }
      await db.update(users).set({ isActive: input.isActive, updatedAt: new Date() }).where(eq(users.openId, input.userId));

      // Log the action
      await db.insert(auditLog).values({
        id: nanoid(),
        userId: ctx.user.userId,
        action: input.isActive ? "user_activated" : "user_deactivated",
        resource: "users",
        resourceId: input.userId,
        details: JSON.stringify({ changedBy: ctx.user.name }),
        createdAt: new Date(),
      });

      return { success: true };
    }),

  // ==================== AUDIT LOG ====================
  getAuditLog: superAdminProcedure
    .input(
      z.object({
        storeId: z.string().optional(),
        action: z.string().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        page: z.number().default(1),
        limit: z.number().default(50),
      }).optional()
    )
    .query(async ({ input }) => {
      const { storeId, action, startDate, endDate, page, limit } = input || { storeId: undefined, action: undefined, startDate: undefined, endDate: undefined, page: 1, limit: 50 };
      const offset = ((page || 1) - 1) * (limit || 50);

      let conditions: any[] = [];
      if (storeId) conditions.push(eq(auditLog.storeId, storeId));
      if (action) conditions.push(eq(auditLog.action, action));
      if (startDate) conditions.push(gte(auditLog.createdAt, new Date(startDate)));
      if (endDate) conditions.push(lte(auditLog.createdAt, new Date(endDate)));

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const logs = await db
        .select()
        .from(auditLog)
        .where(whereClause)
        .orderBy(desc(auditLog.createdAt))
        .limit(limit || 50)
        .offset(offset);

      const [totalCount] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(auditLog)
        .where(whereClause);

      return {
        logs,
        total: totalCount?.count || 0,
        page: page || 1,
        limit: limit || 50,
      };
    }),

  // ==================== USAGE STATS ====================
  getUsageStats: superAdminProcedure
    .input(
      z.object({
        storeId: z.string().optional(),
      }).optional()
    )
    .query(async ({ input }) => {
      const storeId = input?.storeId;

      if (storeId) {
        // Get specific store usage
        const [salesCount] = await db
          .select({ count: sql<number>`COUNT(*)` })
          .from(sales)
          .where(eq(sales.storeId, storeId));

        const [inventoryCount] = await db
          .select({ count: sql<number>`COUNT(*)` })
          .from(inventory)
          .where(eq(inventory.storeId, storeId));

        const [usersCount] = await db
          .select({ count: sql<number>`COUNT(*)` })
          .from(users)
          .where(eq(users.storeId, storeId));

        const [suppliersCount] = await db
          .select({ count: sql<number>`COUNT(*)` })
          .from(suppliers)
          .where(eq(suppliers.storeId, storeId));

        const [maintenanceCount] = await db
          .select({ count: sql<number>`COUNT(*)` })
          .from(maintenance)
          .where(eq(maintenance.storeId, storeId));

        return {
          storeId,
          sales: salesCount?.count || 0,
          inventory: inventoryCount?.count || 0,
          users: usersCount?.count || 0,
          suppliers: suppliersCount?.count || 0,
          maintenance: maintenanceCount?.count || 0,
        };
      }

      // Get all stores usage summary
      const allStores = await db.select({ id: stores.id, name: stores.name }).from(stores);

      const storeUsage = await Promise.all(
        allStores.map(async (store) => {
          const [salesCount] = await db
            .select({ count: sql<number>`COUNT(*)` })
            .from(sales)
            .where(eq(sales.storeId, store.id));

          const [inventoryCount] = await db
            .select({ count: sql<number>`COUNT(*)` })
            .from(inventory)
            .where(eq(inventory.storeId, store.id));

          const [usersCount] = await db
            .select({ count: sql<number>`COUNT(*)` })
            .from(users)
            .where(eq(users.storeId, store.id));

          return {
            storeId: store.id,
            storeName: store.name,
            sales: salesCount?.count || 0,
            inventory: inventoryCount?.count || 0,
            users: usersCount?.count || 0,
          };
        })
      );

      return { stores: storeUsage };
    }),

  // ==================== AGENTS MANAGEMENT ====================
  listAgents: superAdminProcedure.query(async () => {
    const agentsList = await db.select().from(agents).orderBy(desc(agents.createdAt));
    const agentsWithDetails = await Promise.all(
      agentsList.map(async (agent) => {
        const [clientCount] = await db
          .select({ count: sql<number>`COUNT(*)` })
          .from(agentCommissions)
          .where(eq(agentCommissions.agentId, agent.id));
        // Exclude password hash from response (security)
        const { password: _pwd, ...agentWithoutPassword } = agent;
        return {
          ...agentWithoutPassword,
          clientCount: clientCount?.count || 0,
        };
      })
    );
    return agentsWithDetails;
  }),

  agentStats: superAdminProcedure.query(async () => {
    const [totalAgents] = await db.select({ count: sql<number>`COUNT(*)` }).from(agents);
    const [activeAgents] = await db.select({ count: sql<number>`COUNT(*)` }).from(agents).where(eq(agents.isActive, true));
    const [totalPending] = await db.select({ total: sql<number>`COALESCE(SUM(pending_balance), 0)` }).from(agents);
    const [totalSales] = await db.select({ total: sql<number>`COALESCE(SUM(sale_amount), 0)` }).from(agentCommissions);
    return {
      totalAgents: totalAgents?.count || 0,
      activeAgents: activeAgents?.count || 0,
      totalPendingCommissions: totalPending?.total || 0,
      totalSalesAmount: totalSales?.total || 0,
    };
  }),

  createAgent: superAdminProcedure
    .input(z.object({
      name: z.string().min(1),
      username: z.string().min(3),
      password: z.string().min(4),
      phone: z.string().min(1),
      city: z.string().optional(),
      commissionRate: z.number().default(20),
      fixedCommission: z.number().optional(),
      maxStores: z.number().nullable().optional(),
    }))
    .mutation(async ({ input }) => {
      // Check if username exists
      const existing = await db.select().from(agents).where(eq(agents.username, input.username)).limit(1);
      if (existing.length > 0) throw new Error("اسم المستخدم موجود مسبقاً");

      const hashedPassword = await bcrypt.hash(input.password, 10);
      const id = nanoid();
      const referralCode = nanoid(8);

      await db.insert(agents).values({
        id,
        name: input.name,
        username: input.username,
        password: hashedPassword,
        phone: input.phone,
        city: input.city || null,
        commissionRate: String(input.commissionRate),
        fixedCommission: input.fixedCommission ? String(input.fixedCommission) : null,
        commissionType: input.fixedCommission ? "fixed" : "percentage",
        maxStores: input.maxStores || null,
        referralCode,
        isActive: true,
        totalEarnings: "0",
        pendingBalance: "0",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await notifyOwner({ title: "وكيل جديد", content: `تم إنشاء وكيل جديد: ${input.name} (${input.username})` });
      return { id, referralCode };
    }),

  updateAgent: superAdminProcedure
    .input(z.object({
      agentId: z.string(),
      name: z.string().optional(),
      phone: z.string().optional(),
      city: z.string().optional(),
      commissionRate: z.number().optional(),
      fixedCommission: z.number().nullable().optional(),
      maxStores: z.number().nullable().optional(),
      newPassword: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      const updateData: any = { updatedAt: new Date() };
      if (input.name) updateData.name = input.name;
      if (input.phone) updateData.phone = input.phone;
      if (input.city !== undefined) updateData.city = input.city || null;
      if (input.commissionRate !== undefined) updateData.commissionRate = String(input.commissionRate);
      if (input.fixedCommission !== undefined) {
        updateData.fixedCommission = input.fixedCommission ? String(input.fixedCommission) : null;
        updateData.commissionType = input.fixedCommission ? "fixed" : "percentage";
      }
      if (input.maxStores !== undefined) updateData.maxStores = input.maxStores;
      if (input.newPassword) {
        updateData.password = await bcrypt.hash(input.newPassword, 10);
      }
      await db.update(agents).set(updateData).where(eq(agents.id, input.agentId));
      return { success: true };
    }),

  toggleAgent: superAdminProcedure
    .input(z.object({ agentId: z.string() }))
    .mutation(async ({ input }) => {
      const agent = await db.select().from(agents).where(eq(agents.id, input.agentId)).limit(1);
      if (!agent[0]) throw new Error("الوكيل غير موجود");
      const newStatus = !agent[0].isActive;
      await db.update(agents).set({ isActive: newStatus, updatedAt: new Date() }).where(eq(agents.id, input.agentId));
      return { isActive: newStatus };
    }),

  agentDetails: superAdminProcedure
    .input(z.object({ agentId: z.string() }))
    .query(async ({ input }) => {
      const commissions = await db
        .select()
        .from(agentCommissions)
        .where(eq(agentCommissions.agentId, input.agentId))
        .orderBy(desc(agentCommissions.createdAt));
      return { commissions };
    }),

  settleCommission: superAdminProcedure
    .input(z.object({
      agentId: z.string(),
      amount: z.number().positive(),
      notes: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const agent = await db.select().from(agents).where(eq(agents.id, input.agentId)).limit(1);
      if (!agent[0]) throw new Error("الوكيل غير موجود");

      const currentPending = Number(agent[0].pendingBalance);

      if (input.amount > currentPending) throw new Error("المبلغ أكبر من الرصيد المعلّق");

      // Update agent balance - only decrease pendingBalance (what agent owes admin)
      // totalEarnings is already set correctly when the commission is created (on createStore)
      await db.update(agents).set({
        pendingBalance: String(currentPending - input.amount),
        updatedAt: new Date(),
      }).where(eq(agents.id, input.agentId));

      // Mark pending commissions as settled (up to the amount)
      // Compare ownerAmount (what agent owes admin per commission), not commissionAmount (agent's cut)
      const pendingComms = await db
        .select()
        .from(agentCommissions)
        .where(and(eq(agentCommissions.agentId, input.agentId), eq(agentCommissions.status, "pending")))
        .orderBy(agentCommissions.createdAt);

      let remaining = input.amount;
      for (const comm of pendingComms) {
        if (remaining <= 0) break;
        const ownerAmt = Number(comm.ownerAmount);
        if (ownerAmt <= remaining) {
          await db.update(agentCommissions).set({
            status: "settled",
            settledAt: new Date(),
            settledBy: ctx.user.userId,
            settlementNotes: input.notes || null,
          }).where(eq(agentCommissions.id, comm.id));
          remaining -= ownerAmt;
        }
      }

      // Create notification for the agent
      await db.insert(agentNotifications).values({
        id: nanoid(),
        agentId: input.agentId,
        type: "commission_settled",
        title: "تم تسوية عمولة",
        message: `تم تسوية مبلغ ${input.amount.toLocaleString()} د.ع من رصيدك المعلّق${input.notes ? `. ملاحظات: ${input.notes}` : ""}`,
        amount: input.amount.toString(),
        isRead: false,
        createdAt: new Date(),
      });

      return { success: true, newPendingBalance: currentPending - input.amount };
    }),
});
