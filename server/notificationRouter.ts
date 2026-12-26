import { z } from "zod";
import { db, schema } from "./db";
import { eq, and, desc, sql, isNull, or } from "drizzle-orm";
import { randomUUID } from "crypto";
import { router, protectedProcedure } from "./trpc";
import { requirePermission, userHasPermission } from "./permissionMiddleware";
import { notificationAudienceCondition } from "./notificationAudience";
import { MAX_NOTIFICATION_THRESHOLD, notificationThresholds } from "./notificationPolicy";
import { operationRequestId, withOperation } from "./operationReceipt";
import { TRPCError } from "@trpc/server";
// ============ HELPER: Create a notification ============
export async function createStoreNotification(opts: {
  storeId: string;
  recipientId?: string | null;
  type: string;
  category: string;
  title: string;
  message?: string;
  relatedEntityId?: string;
  relatedEntityType?: string;
  actionUrl?: string;
  priority?: "low" | "normal" | "high" | "urgent";
}, executor: Pick<typeof db, "insert"> = db) {
  const id = randomUUID();
  await executor.insert(schema.storeNotifications).values({
    id,
    storeId: opts.storeId,
    recipientId: opts.recipientId || null,
    type: opts.type,
    category: opts.category,
    title: opts.title,
    message: opts.message || null,
    relatedEntityId: opts.relatedEntityId || null,
    relatedEntityType: opts.relatedEntityType || null,
    actionUrl: opts.actionUrl || null,
    priority: opts.priority || "normal",
  });
  return id;
}

// ============ HELPER: Check if notification type is enabled ============
export async function isNotificationEnabled(storeId: string, type: string, executor: Pick<typeof db, "select"> = db): Promise<boolean> {
  const [prefs] = await executor.select()
    .from(schema.notificationPreferences)
    .where(eq(schema.notificationPreferences.storeId, storeId))
    .limit(1);

  // If no preferences set, all are enabled by default
  if (!prefs) return true;

  const typeToField: Record<string, keyof typeof prefs> = {
    installment_overdue: "installmentOverdue",
    low_stock: "lowStock",
    warranty_expiring: "warrantyExpiring",
    maintenance_ready: "maintenanceReady",
    debt_overdue: "debtOverdue",
    subscription_expiring: "subscriptionExpiring",
    support_reply: "supportReply",
    daily_summary: "dailySummary",
    hr_leave_approved: "hrNotifications",
    hr_leave_rejected: "hrNotifications",
    hr_advance_approved: "hrNotifications",
    hr_advance_rejected: "hrNotifications",
    hr_attendance_alert: "hrNotifications",
  };

  const field = typeToField[type];
  if (!field) return true; // unknown type, allow by default
  return prefs[field] as boolean;
}

// ============ HELPER: Get notification preferences with thresholds ============
export async function getNotificationPreferences(storeId: string, executor: Pick<typeof db, "select"> = db) {
  const [prefs] = await executor.select()
    .from(schema.notificationPreferences)
    .where(eq(schema.notificationPreferences.storeId, storeId))
    .limit(1);

  return notificationThresholds(prefs);
}

export const notificationRouter = router({
  // ============ LIST NOTIFICATIONS ============
  list: protectedProcedure.input(z.object({
    category: z.string().optional(), // filter by category
    limit: z.number().min(1).max(100).default(50),
    offset: z.number().min(0).default(0),
  }).optional()).query(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const limit = input?.limit ?? 50;
    const offset = input?.offset ?? 0;
    const category = input?.category;

    const conditions: any[] = [
      eq(schema.storeNotifications.storeId, storeId),
      or(
        isNull(schema.storeNotifications.recipientId),
        eq(schema.storeNotifications.recipientId, ctx.user.userId)
      ),
    ];
    // TEN-03: a broadcast is readable only by users who hold the permission of its domain.
    const audience = await notificationAudienceCondition(ctx.user);
    if (audience) conditions.push(audience);
    if (category) {
      conditions.push(eq(schema.storeNotifications.category, category));
    }

    const notifications = await db.select()
      .from(schema.storeNotifications)
      .where(and(...conditions))
      .orderBy(desc(schema.storeNotifications.createdAt))
      .limit(limit)
      .offset(offset);

    return notifications;
  }),

  // ============ UNREAD COUNT ============
  unreadCount: protectedProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const audience = await notificationAudienceCondition(ctx.user);
    const [result] = await db.select({ count: sql<number>`count(*)` })
      .from(schema.storeNotifications)
      .where(and(
        eq(schema.storeNotifications.storeId, storeId),
        eq(schema.storeNotifications.isRead, false),
        or(
          isNull(schema.storeNotifications.recipientId),
          eq(schema.storeNotifications.recipientId, ctx.user.userId)
        ),
        audience,
      ));

    return { count: result?.count || 0 };
  }),

  // ============ UNREAD COUNT BY CATEGORY ============
  unreadByCategory: protectedProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const audience = await notificationAudienceCondition(ctx.user);
    const results = await db.select({
      category: schema.storeNotifications.category,
      count: sql<number>`count(*)`,
    })
      .from(schema.storeNotifications)
      .where(and(
        eq(schema.storeNotifications.storeId, storeId),
        eq(schema.storeNotifications.isRead, false),
        or(
          isNull(schema.storeNotifications.recipientId),
          eq(schema.storeNotifications.recipientId, ctx.user.userId)
        ),
        audience,
      ))
      .groupBy(schema.storeNotifications.category);

    return results;
  }),

  // ============ MARK AS READ ============
  markRead: protectedProcedure.input(z.object({
    id: z.string(),
  })).mutation(async ({ ctx, input }) => {
    const audience = await notificationAudienceCondition(ctx.user);
    await db.update(schema.storeNotifications)
      .set({ isRead: true, readAt: new Date() })
      .where(and(
        eq(schema.storeNotifications.id, input.id),
        eq(schema.storeNotifications.storeId, ctx.user.storeId),
        or(
          isNull(schema.storeNotifications.recipientId),
          eq(schema.storeNotifications.recipientId, ctx.user.userId)
        ),
        audience,
      ));
    return { success: true };
  }),

  // ============ MARK ALL AS READ ============
  markAllRead: protectedProcedure.input(z.object({
    category: z.string().optional(), // optionally mark only one category
  }).optional()).mutation(async ({ ctx, input }) => {
    const conditions: any[] = [
      eq(schema.storeNotifications.storeId, ctx.user.storeId),
      eq(schema.storeNotifications.isRead, false),
      or(
        isNull(schema.storeNotifications.recipientId),
        eq(schema.storeNotifications.recipientId, ctx.user.userId)
      ),
    ];
    const audience = await notificationAudienceCondition(ctx.user);
    if (audience) conditions.push(audience);

    if (input?.category) {
      conditions.push(eq(schema.storeNotifications.category, input.category));
    }

    await db.update(schema.storeNotifications)
      .set({ isRead: true, readAt: new Date() })
      .where(and(...conditions));

    return { success: true };
  }),

  // ============ DELETE OLD NOTIFICATIONS ============
  deleteOld: protectedProcedure.input(z.object({
    olderThanDays: z.number().min(1).default(30),
  }).optional()).mutation(async ({ ctx, input }) => {
    const days = input?.olderThanDays ?? 30;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);

    // TEN-04: store-wide cleanup needs store-admin rights or settingsAccess; any other
    // employee may only clear notifications addressed to that employee.
    const storeWide = await userHasPermission(ctx.user, "settingsAccess");
    await db.delete(schema.storeNotifications)
      .where(and(
        eq(schema.storeNotifications.storeId, ctx.user.storeId),
        sql`${schema.storeNotifications.createdAt} < ${cutoff}`,
        storeWide ? undefined : eq(schema.storeNotifications.recipientId, ctx.user.userId),
      ));

    return { success: true };
  }),

  // ============ GET PREFERENCES ============
  getPreferences: protectedProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;

    const [prefs] = await db.select()
      .from(schema.notificationPreferences)
      .where(eq(schema.notificationPreferences.storeId, storeId))
      .limit(1);

    if (!prefs) {
      // Return defaults
      return {
        installmentOverdue: true,
        lowStock: true,
        warrantyExpiring: true,
        maintenanceReady: true,
        debtOverdue: true,
        subscriptionExpiring: true,
        supportReply: true,
        dailySummary: true,
        hrNotifications: true,
        ...notificationThresholds(),
      };
    }

    return {
      installmentOverdue: prefs.installmentOverdue,
      lowStock: prefs.lowStock,
      warrantyExpiring: prefs.warrantyExpiring,
      maintenanceReady: prefs.maintenanceReady,
      debtOverdue: prefs.debtOverdue,
      subscriptionExpiring: prefs.subscriptionExpiring,
      supportReply: prefs.supportReply,
      dailySummary: prefs.dailySummary,
      hrNotifications: prefs.hrNotifications,
      ...notificationThresholds(prefs),
    };
  }),

  // ============ UPDATE PREFERENCES ============
  updatePreferences: protectedProcedure.use(requirePermission("settingsAccess")).input(z.object({
    requestId: operationRequestId.optional(),
    installmentOverdue: z.boolean().optional(),
    lowStock: z.boolean().optional(),
    warrantyExpiring: z.boolean().optional(),
    maintenanceReady: z.boolean().optional(),
    debtOverdue: z.boolean().optional(),
    subscriptionExpiring: z.boolean().optional(),
    supportReply: z.boolean().optional(),
    dailySummary: z.boolean().optional(),
    hrNotifications: z.boolean().optional(),
    lowStockThreshold: z.number().int().min(0).max(MAX_NOTIFICATION_THRESHOLD).optional(),
    installmentOverdueDays: z.number().int().min(0).max(MAX_NOTIFICATION_THRESHOLD).optional(),
    debtOverdueDays: z.number().int().min(0).max(MAX_NOTIFICATION_THRESHOLD).optional(),
  })).mutation(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;

    return db.transaction(async tx => withOperation(tx, ctx.user, "storeNotifications.updatePreferences", input, async () => {
      // Serialize first-time creation with policy edits and the scheduled reader for this store.
      const [store] = await tx.select({ id: schema.stores.id }).from(schema.stores)
        .where(eq(schema.stores.id, storeId)).limit(1).for("update");
      if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "المتجر غير موجود" });
      const [existing] = await tx.select()
        .from(schema.notificationPreferences)
        .where(eq(schema.notificationPreferences.storeId, storeId))
        .limit(1);

      if (existing) {
        // Update existing
        const updateData: any = {};
        if (input.installmentOverdue !== undefined) updateData.installmentOverdue = input.installmentOverdue;
        if (input.lowStock !== undefined) updateData.lowStock = input.lowStock;
        if (input.warrantyExpiring !== undefined) updateData.warrantyExpiring = input.warrantyExpiring;
        if (input.maintenanceReady !== undefined) updateData.maintenanceReady = input.maintenanceReady;
        if (input.debtOverdue !== undefined) updateData.debtOverdue = input.debtOverdue;
        if (input.subscriptionExpiring !== undefined) updateData.subscriptionExpiring = input.subscriptionExpiring;
        if (input.supportReply !== undefined) updateData.supportReply = input.supportReply;
        if (input.dailySummary !== undefined) updateData.dailySummary = input.dailySummary;
        if (input.hrNotifications !== undefined) updateData.hrNotifications = input.hrNotifications;
        if (input.lowStockThreshold !== undefined) updateData.lowStockThreshold = input.lowStockThreshold;
        if (input.installmentOverdueDays !== undefined) updateData.installmentOverdueDays = input.installmentOverdueDays;
        if (input.debtOverdueDays !== undefined) updateData.debtOverdueDays = input.debtOverdueDays;

        await tx.update(schema.notificationPreferences)
          .set(updateData)
          .where(and(
            eq(schema.notificationPreferences.id, existing.id),
            eq(schema.notificationPreferences.storeId, storeId),
          ));
      } else {
        // Create new
        const { requestId: _requestId, ...preferences } = input;
        await tx.insert(schema.notificationPreferences).values({
          id: randomUUID(),
          storeId,
          ...preferences,
        } as any);
      }

      return { success: true };
    }));
  }),
});
