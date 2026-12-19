/**
 * Scheduled Notification Check
 * 
 * Runs daily to generate notifications for:
 * - Overdue installments
 * - Low stock alerts
 * - Expiring warranties (7 days)
 * - Overdue debts
 * - Subscription expiring (3 days)
 * - Daily sales summary
 * 
 * Route: POST /api/scheduled/notification-check
 * Triggered daily at 7:00 AM UTC via Heartbeat cron.
 */
import type { Request, Response } from "express";
import { db, schema } from "./db";
import { eq, and, gt, gte, lte, sql, lt } from "drizzle-orm";
import { createStoreNotification, isNotificationEnabled, getNotificationPreferences } from "./notificationRouter";
import { businessDate, businessDayStartUtc, addBusinessDays } from "../shared/businessDate";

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

    for (const store of activeStores) {
      const prefs = await getNotificationPreferences(store.id);

      // 1. INSTALLMENT OVERDUE CHECK
      if (await isNotificationEnabled(store.id, "installment_overdue")) {
        const today = businessDate();
        const overdueInstallments = await db.select()
          .from(schema.installments)
          .where(and(
            eq(schema.installments.storeId, store.id),
            eq(schema.installments.status, "active"),
            gt(schema.installments.remainingAmount, "0"),
            lt(schema.installments.nextPaymentDate, today)
          ));

        for (const inst of overdueInstallments) {
          // Check if we already sent a notification for this installment today
          const existingToday = await db.select({ id: schema.storeNotifications.id })
            .from(schema.storeNotifications)
            .where(and(
              eq(schema.storeNotifications.storeId, store.id),
              eq(schema.storeNotifications.type, "installment_overdue"),
              eq(schema.storeNotifications.relatedEntityId, inst.id),
              gte(schema.storeNotifications.createdAt, new Date(today))
            ))
            .limit(1);

          if (existingToday.length === 0) {
            const daysOverdue = Math.ceil((Date.now() - new Date(inst.nextPaymentDate!).getTime()) / (1000 * 60 * 60 * 24));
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
            });
            totalNotifications++;
          }
        }
      }

      // 2. LOW STOCK CHECK
      if (await isNotificationEnabled(store.id, "low_stock")) {
        const threshold = prefs.lowStockThreshold;
        const lowStockItems = await db.select()
          .from(schema.inventory)
          .where(and(
            eq(schema.inventory.storeId, store.id),
            eq(schema.inventory.status, "in_stock"),
            sql`${schema.inventory.minQuantity} > 0`,
            sql`${schema.inventory.quantity} <= ${schema.inventory.minQuantity}`
          ));

        // Send one consolidated notification if there are low stock items
        if (lowStockItems.length > 0) {
          // Check if we already sent a low stock notification today
          const existingToday = await db.select({ id: schema.storeNotifications.id })
            .from(schema.storeNotifications)
            .where(and(
              eq(schema.storeNotifications.storeId, store.id),
              eq(schema.storeNotifications.type, "low_stock"),
              gte(schema.storeNotifications.createdAt, businessDayStartUtc(businessDate()))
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
            });
            totalNotifications++;
          }
        }
      }

      // 3. WARRANTY EXPIRING CHECK
      if (await isNotificationEnabled(store.id, "warranty_expiring")) {
        const today = businessDate();
        const sevenDaysStr = addBusinessDays(today, 7);

        const expiringWarranties = await db.select()
          .from(schema.warranties)
          .where(and(
            eq(schema.warranties.storeId, store.id),
            eq(schema.warranties.status, "active"),
            gte(schema.warranties.endDate, today),
            lte(schema.warranties.endDate, sevenDaysStr)
          ));

        for (const w of expiringWarranties) {
          // Check if already notified
          const existingToday = await db.select({ id: schema.storeNotifications.id })
            .from(schema.storeNotifications)
            .where(and(
              eq(schema.storeNotifications.storeId, store.id),
              eq(schema.storeNotifications.type, "warranty_expiring"),
              eq(schema.storeNotifications.relatedEntityId, w.id),
              gte(schema.storeNotifications.createdAt, new Date(today))
            ))
            .limit(1);

          if (existingToday.length === 0) {
            const daysLeft = Math.ceil((new Date(w.endDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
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
            });
            totalNotifications++;
          }
        }
      }

      // 4. DEBT OVERDUE CHECK
      if (await isNotificationEnabled(store.id, "debt_overdue")) {
        const today = businessDate();
        const overdueDebts = await db.select()
          .from(schema.debts)
          .where(and(
            eq(schema.debts.storeId, store.id),
            eq(schema.debts.status, "active"),
            sql`${schema.debts.dueDate} IS NOT NULL`,
            lt(schema.debts.dueDate, today)
          ));

        for (const debt of overdueDebts) {
          const existingToday = await db.select({ id: schema.storeNotifications.id })
            .from(schema.storeNotifications)
            .where(and(
              eq(schema.storeNotifications.storeId, store.id),
              eq(schema.storeNotifications.type, "debt_overdue"),
              eq(schema.storeNotifications.relatedEntityId, debt.id),
              gte(schema.storeNotifications.createdAt, new Date(today))
            ))
            .limit(1);

          if (existingToday.length === 0) {
            const daysOverdue = Math.ceil((Date.now() - new Date(debt.dueDate!).getTime()) / (1000 * 60 * 60 * 24));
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
            });
            totalNotifications++;
          }
        }
      }

      // 5. SUBSCRIPTION EXPIRING CHECK
      if (await isNotificationEnabled(store.id, "subscription_expiring")) {
        const now = new Date();
        const threeDaysFromNow = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

        const [expiringSub] = await db.select()
          .from(schema.subscriptions)
          .where(and(
            eq(schema.subscriptions.storeId, store.id),
            eq(schema.subscriptions.status, "active"),
            sql`${schema.subscriptions.endDate} <= ${threeDaysFromNow}`,
            sql`${schema.subscriptions.endDate} >= ${now}`
          ))
          .limit(1);

        if (expiringSub) {
          const existingToday = await db.select({ id: schema.storeNotifications.id })
            .from(schema.storeNotifications)
            .where(and(
              eq(schema.storeNotifications.storeId, store.id),
              eq(schema.storeNotifications.type, "subscription_expiring"),
              gte(schema.storeNotifications.createdAt, businessDayStartUtc(businessDate()))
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
            });
            totalNotifications++;
          }
        }
      }

      // 6. DAILY SUMMARY
      if (await isNotificationEnabled(store.id, "daily_summary")) {
        const today = businessDate();

        // Check if already sent today
        const existingSummary = await db.select({ id: schema.storeNotifications.id })
          .from(schema.storeNotifications)
          .where(and(
            eq(schema.storeNotifications.storeId, store.id),
            eq(schema.storeNotifications.type, "daily_summary"),
            gte(schema.storeNotifications.createdAt, new Date(today))
          ))
          .limit(1);

        if (existingSummary.length === 0) {
          // Count today's sales
          const [salesCount] = await db.select({ count: sql<number>`count(*)` })
            .from(schema.sales)
            .where(and(
              eq(schema.sales.storeId, store.id),
              eq(schema.sales.status, "posted"),
              eq(schema.sales.saleDate, today)
            ));

          // Sum today's revenue
          const [revenueDinar] = await db.select({ total: sql<number>`COALESCE(SUM(total_price_dinar), 0)` })
            .from(schema.sales)
            .where(and(
              eq(schema.sales.storeId, store.id),
              eq(schema.sales.status, "posted"),
              eq(schema.sales.saleDate, today)
            ));

          const [revenueUSD] = await db.select({ total: sql<number>`COALESCE(SUM(total_price_usd), 0)` })
            .from(schema.sales)
            .where(and(
              eq(schema.sales.storeId, store.id),
              eq(schema.sales.status, "posted"),
              eq(schema.sales.saleDate, today)
            ));

          const salesNum = salesCount?.count || 0;
          if (salesNum > 0) {
            await createStoreNotification({
              storeId: store.id,
              type: "daily_summary",
              category: "summary",
              title: `ملخص اليوم: ${salesNum} عملية بيع`,
              message: `الإيرادات: ${(revenueDinar?.total || 0).toLocaleString()} د.ع | $${(revenueUSD?.total || 0).toFixed(2)}`,
              actionUrl: "/dashboard",
              priority: "low",
            });
            totalNotifications++;
          }
        }
      }
    }

    const duration = Date.now() - startTime;
    console.log(`[NotificationCheck] Completed in ${duration}ms. Generated ${totalNotifications} notifications for ${activeStores.length} stores.`);

    res.json({
      success: true,
      storesChecked: activeStores.length,
      notificationsGenerated: totalNotifications,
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
