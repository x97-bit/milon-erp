/**
 * Scheduled Notification Check
 * 
 * Runs daily to generate notifications for:
 * - Overdue installments
 * - Low stock alerts
 * - Expiring warranties (7 days)
 * - Overdue debts
 * - Subscription expiring (3 days)
 * - Timestamped daily sales snapshot (not an accounting close)
 * 
 * Route: POST /api/scheduled/notification-check
 * Triggered daily at 7:00 AM UTC via Manus Heartbeat cron.
 * Repeated invocations refresh the same business-day snapshot. No scheduler change.
 */
import type { Request, Response } from "express";
import { db, schema } from "./db";
import { eq, and, gt, gte, lte, sql, lt, or, isNull } from "drizzle-orm";
import { createStoreNotification, isNotificationEnabled, getNotificationPreferences } from "./notificationRouter";
import { notificationThresholds, overdueDueDateCutoff, overdueBusinessDays, lowStockThresholdExpression } from "./notificationPolicy";
import { businessDate, businessDayStartUtc, businessDayEndUtcExclusive, addBusinessDays } from "../shared/businessDate";

/**
 * Main notification check handler
 */
export async function notificationCheckHandler(req: Request, res: Response): Promise<void> {
  const startTime = Date.now();
  try {
    console.log(`[NotificationCheck] Starting at ${new Date().toISOString()}`);

    // Get all active stores
    const activeStores = await db.select({ id: schema.stores.id, name: schema.stores.name })
      .from(schema.stores)
      .where(eq(schema.stores.isActive, true));

    let totalNotifications = 0;
    let totalUpdated = 0;

    for (const store of activeStores) {
      // A real row lock serializes concurrent Heartbeat invocations across processes.
      // All notification checks/writes share this transaction; failures cannot claim success.
      const result = await db.transaction(async tx => {
        const [lockedStore] = await tx.select({ id: schema.stores.id })
          .from(schema.stores)
          .where(and(eq(schema.stores.id, store.id), eq(schema.stores.isActive, true)))
          .limit(1).for("update");
        if (!lockedStore) return { generated: 0, updated: 0 };
        const snapshotAt = new Date();
        const today = businessDate(snapshotAt);
        const dayStart = businessDayStartUtc(today);
        const dayEnd = businessDayEndUtcExclusive(today);
        const prefs = notificationThresholds(await getNotificationPreferences(store.id, tx));
        let generated = 0;
        let updated = 0;

        // 1. INSTALLMENT OVERDUE CHECK
        if (await isNotificationEnabled(store.id, "installment_overdue", tx)) {
          const overdueInstallments = await tx.select()
            .from(schema.installments)
            .where(and(
              eq(schema.installments.storeId, store.id),
              eq(schema.installments.status, "active"),
              gt(schema.installments.remainingAmount, "0"),
              lte(schema.installments.nextPaymentDate, overdueDueDateCutoff(today, prefs.installmentOverdueDays))
            ));

          for (const inst of overdueInstallments) {
            // Check if we already sent a notification for this installment today
            const existingToday = await tx.select({ id: schema.storeNotifications.id })
              .from(schema.storeNotifications)
              .where(and(
                eq(schema.storeNotifications.storeId, store.id),
                eq(schema.storeNotifications.type, "installment_overdue"),
                eq(schema.storeNotifications.relatedEntityId, inst.id),
                gte(schema.storeNotifications.createdAt, dayStart),
                lt(schema.storeNotifications.createdAt, dayEnd)
              ))
              .limit(1);

            if (existingToday.length === 0) {
              const daysOverdue = overdueBusinessDays(inst.nextPaymentDate!, today);
              await createStoreNotification({
                storeId: store.id,
                type: "installment_overdue",
                category: "finance",
                title: `قسط متأخر: ${inst.customerName}`,
                message: `القسط متأخر ${daysOverdue} يوم - المبلغ المتبقي: ${inst.remainingAmount} ${inst.currency}`,
                relatedEntityId: inst.id,
                relatedEntityType: "installment",
                actionUrl: "/installments",
                priority: daysOverdue > 7 ? "high" : "normal",
              }, tx);
              generated++;
            }
          }
        }

        // 2. LOW STOCK CHECK
        if (await isNotificationEnabled(store.id, "low_stock", tx)) {
          const lowStockItems = await tx.select()
            .from(schema.inventory)
            .where(and(
              eq(schema.inventory.storeId, store.id),
              eq(schema.inventory.status, "in_stock"),
              lte(schema.inventory.quantity, lowStockThresholdExpression(schema.inventory.minQuantity, prefs.lowStockThreshold))
            ));

          // Send one consolidated notification if there are low stock items
          if (lowStockItems.length > 0) {
            // Check if we already sent a low stock notification today
            const existingToday = await tx.select({ id: schema.storeNotifications.id })
              .from(schema.storeNotifications)
              .where(and(
                eq(schema.storeNotifications.storeId, store.id),
                eq(schema.storeNotifications.type, "low_stock"),
                gte(schema.storeNotifications.createdAt, dayStart),
                lt(schema.storeNotifications.createdAt, dayEnd)
              ))
              .limit(1);

            if (existingToday.length === 0) {
              const itemNames = lowStockItems.slice(0, 5).map(i => i.name).join("، ");
              const extra = lowStockItems.length > 5 ? ` و ${lowStockItems.length - 5} منتج آخر` : "";
              await createStoreNotification({
                storeId: store.id,
                type: "low_stock",
                category: "inventory",
                title: `تنبيه مخزون منخفض: ${lowStockItems.length} منتج`,
                message: `${itemNames}${extra}`,
                actionUrl: "/inventory",
                priority: lowStockItems.some(i => (i.quantity || 0) === 0) ? "high" : "normal",
              }, tx);
              generated++;
            }
          }
        }

        // 3. WARRANTY EXPIRING CHECK
        if (await isNotificationEnabled(store.id, "warranty_expiring", tx)) {
          const sevenDaysStr = addBusinessDays(today, 7);

          const expiringWarranties = await tx.select()
            .from(schema.warranties)
            .where(and(
              eq(schema.warranties.storeId, store.id),
              eq(schema.warranties.status, "active"),
              gte(schema.warranties.endDate, today),
              lte(schema.warranties.endDate, sevenDaysStr)
            ));

          for (const w of expiringWarranties) {
            // Check if already notified
            const existingToday = await tx.select({ id: schema.storeNotifications.id })
              .from(schema.storeNotifications)
              .where(and(
                eq(schema.storeNotifications.storeId, store.id),
                eq(schema.storeNotifications.type, "warranty_expiring"),
                eq(schema.storeNotifications.relatedEntityId, w.id),
                gte(schema.storeNotifications.createdAt, dayStart),
                lt(schema.storeNotifications.createdAt, dayEnd)
              ))
              .limit(1);

            if (existingToday.length === 0) {
              const daysLeft = overdueBusinessDays(today, w.endDate);
              await createStoreNotification({
                storeId: store.id,
                type: "warranty_expiring",
                category: "warranty",
                title: `ضمان ينتهي قريباً: ${w.deviceName}`,
                message: `ضمان ${w.customerName} ينتهي خلال ${daysLeft} يوم`,
                relatedEntityId: w.id,
                relatedEntityType: "warranty",
                actionUrl: "/warranties",
                priority: daysLeft <= 2 ? "high" : "normal",
              }, tx);
              generated++;
            }
          }
        }

        // 4. DEBT OVERDUE CHECK
        if (await isNotificationEnabled(store.id, "debt_overdue", tx)) {
          const overdueDebts = await tx.select()
            .from(schema.debts)
            .where(and(
              eq(schema.debts.storeId, store.id),
              eq(schema.debts.status, "active"),
              sql`${schema.debts.dueDate} IS NOT NULL`,
              gt(schema.debts.remainingAmount, "0"),
              lte(schema.debts.dueDate, overdueDueDateCutoff(today, prefs.debtOverdueDays))
            ));

          for (const debt of overdueDebts) {
            const existingToday = await tx.select({ id: schema.storeNotifications.id })
              .from(schema.storeNotifications)
              .where(and(
                eq(schema.storeNotifications.storeId, store.id),
                eq(schema.storeNotifications.type, "debt_overdue"),
                eq(schema.storeNotifications.relatedEntityId, debt.id),
                gte(schema.storeNotifications.createdAt, dayStart),
                lt(schema.storeNotifications.createdAt, dayEnd)
              ))
              .limit(1);

            if (existingToday.length === 0) {
              const daysOverdue = overdueBusinessDays(debt.dueDate!, today);
              await createStoreNotification({
                storeId: store.id,
                type: "debt_overdue",
                category: "finance",
                title: debt.direction === "payable"
                  ? `دين علينا مستحق: ${debt.customerName}`
                  : `دين متأخر: ${debt.customerName}`,
                message: debt.direction === "payable"
                  ? `المتبقي علينا: ${debt.remainingAmount} ${debt.currency} - تجاوز موعده ${daysOverdue} يوم`
                  : `المتبقي: ${debt.remainingAmount} ${debt.currency} - متأخر ${daysOverdue} يوم`,
                relatedEntityId: debt.id,
                relatedEntityType: "debt",
                actionUrl: "/debts",
                priority: daysOverdue > 14 ? "urgent" : daysOverdue > 7 ? "high" : "normal",
              }, tx);
              generated++;
            }
          }
        }

        // 5. SUBSCRIPTION EXPIRING CHECK
        if (await isNotificationEnabled(store.id, "subscription_expiring", tx)) {
          const now = new Date();
          const threeDaysFromNow = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

          const [expiringSub] = await tx.select()
            .from(schema.subscriptions)
            .where(and(
              eq(schema.subscriptions.storeId, store.id),
              eq(schema.subscriptions.status, "active"),
              sql`${schema.subscriptions.endDate} <= ${threeDaysFromNow}`,
              sql`${schema.subscriptions.endDate} >= ${now}`
            ))
            .limit(1);

          if (expiringSub) {
            const existingToday = await tx.select({ id: schema.storeNotifications.id })
              .from(schema.storeNotifications)
              .where(and(
                eq(schema.storeNotifications.storeId, store.id),
                eq(schema.storeNotifications.type, "subscription_expiring"),
                gte(schema.storeNotifications.createdAt, dayStart),
                lt(schema.storeNotifications.createdAt, dayEnd)
              ))
              .limit(1);

            if (existingToday.length === 0) {
              const daysLeft = Math.ceil(((expiringSub.endDate ? expiringSub.endDate.getTime() : Date.now()) - Date.now()) / (1000 * 60 * 60 * 24));
              await createStoreNotification({
                storeId: store.id,
                type: "subscription_expiring",
                category: "system",
                title: `اشتراكك ينتهي قريباً`,
                message: `اشتراك ${expiringSub.plan} ينتهي خلال ${daysLeft} يوم - جدد الآن لتجنب انقطاع الخدمة`,
                relatedEntityId: expiringSub.id,
                relatedEntityType: "subscription",
                actionUrl: "/settings",
                priority: "urgent",
              }, tx);
              generated++;
            }
          }
        }

        // 6. LIVE DAILY SNAPSHOT: one store/business-day notification, refreshed on every
        // check. This is explicitly not a final closing or an accounting statement.
        if (await isNotificationEnabled(store.id, "daily_summary", tx)) {
          // Include unkeyed same-day legacy summaries so an upgrade updates instead of duplicates.
          const [existingSummary] = await tx.select({ id: schema.storeNotifications.id })
            .from(schema.storeNotifications)
            .where(and(
              eq(schema.storeNotifications.storeId, store.id),
              eq(schema.storeNotifications.type, "daily_summary"),
              or(
                and(eq(schema.storeNotifications.relatedEntityType, "business_date"),
                  eq(schema.storeNotifications.relatedEntityId, today)),
                and(isNull(schema.storeNotifications.relatedEntityId),
                  gte(schema.storeNotifications.createdAt, dayStart),
                  lt(schema.storeNotifications.createdAt, dayEnd)),
              ),
            )).limit(1);

          // One aggregate statement gives count and both currencies the same read snapshot.
          const [totals] = await tx.select({
            count: sql<number>`count(*)`,
            dinar: sql<string>`COALESCE(SUM(${schema.sales.totalPriceDinar}), 0)`,
            usd: sql<string>`COALESCE(SUM(${schema.sales.totalPriceUSD}), 0)`,
          }).from(schema.sales).where(and(
            eq(schema.sales.storeId, store.id),
            eq(schema.sales.status, "posted"),
            eq(schema.sales.saleDate, today),
          ));
          const salesNum = Number(totals?.count ?? 0);
          const cutTime = new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Baghdad", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
          }).format(snapshotAt);
          const snapshot = {
            title: `لقطة مبيعات ${today}: ${salesNum} عملية بيع`,
            message: `حتى ${cutTime} بتوقيت بغداد — لقطة قابلة للتحديث وليست إقفالاً. الإيرادات: ${totals?.dinar ?? "0"} د.ع | $${totals?.usd ?? "0"}`,
            relatedEntityId: today,
            relatedEntityType: "business_date",
            actionUrl: "/dashboard",
            priority: "low" as const,
          };
          if (existingSummary) {
            // Preserve read state, createdAt and notification identity on refresh/cancellation.
            await tx.update(schema.storeNotifications).set(snapshot).where(and(
              eq(schema.storeNotifications.storeId, store.id),
              eq(schema.storeNotifications.id, existingSummary.id),
              eq(schema.storeNotifications.type, "daily_summary"),
            ));
            updated++;
          } else if (salesNum > 0) {
            await createStoreNotification({
              storeId: store.id, type: "daily_summary", category: "summary", ...snapshot,
            }, tx);
            generated++;
          }
        }
        return { generated, updated };
      });
      totalNotifications += result.generated;
      totalUpdated += result.updated;
    }

    const duration = Date.now() - startTime;
    console.log(`[NotificationCheck] Completed in ${duration}ms. Generated ${totalNotifications} notifications for ${activeStores.length} stores.`);

    res.json({
      success: true,
      storesChecked: activeStores.length,
      notificationsGenerated: totalNotifications,
      notificationsUpdated: totalUpdated,
      durationMs: duration,
    });
  } catch (error: any) {
    console.error("[NotificationCheck] Error:", error?.message || error);
    res.status(500).json({
      success: false,
      error: "تعذر إكمال الفحص الدوري. راجع سجل الخادم.",
    });
  }
}
