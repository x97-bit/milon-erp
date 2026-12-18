/**
 * Scheduled Subscription Expiry Check
 * 
 * Checks for subscriptions expiring within the next 3 days and sends
 * a notification to the project owner with a summary.
 * 
 * Route: POST /api/scheduled/subscription-check
 * Triggered daily at 9:00 AM UTC via Heartbeat cron.
 */
import type { Request, Response } from "express";
import { db } from "./db";
import { subscriptions, stores } from "../drizzle/schema";
import { eq, and, gte, lte, sql } from "drizzle-orm";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { lockStoreFinance } from "./storeFinanceLock";

/**
 * Send notification to project owner via Forge API
 */
async function notifyOwner(title: string, content: string): Promise<boolean> {
  const forgeBaseUrl = process.env.BUILT_IN_FORGE_API_URL || "";
  const forgeKey = process.env.BUILT_IN_FORGE_API_KEY || "";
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

/**
 * Main subscription expiry check handler
 */
export async function subscriptionCheckHandler(req: Request, res: Response): Promise<void> {
  const startTime = Date.now();
  try {
    console.log(`[SubscriptionCheck] Starting scheduled check at ${new Date().toISOString()}`);

    const now = new Date();
    const threeDaysFromNow = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

    // Find active subscriptions expiring within 3 days
    const expiringSubscriptions = await db
      .select({
        id: subscriptions.id,
        storeId: subscriptions.storeId,
        plan: subscriptions.plan,
        status: subscriptions.status,
        endDate: subscriptions.endDate,
      })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.status, "active"),
          lte(subscriptions.endDate, threeDaysFromNow),
          gte(subscriptions.endDate, now)
        )
      );

    // Find already expired subscriptions (expired but still marked active)
    const expiredSubscriptions = await db
      .select({
        id: subscriptions.id,
        storeId: subscriptions.storeId,
        plan: subscriptions.plan,
        status: subscriptions.status,
        endDate: subscriptions.endDate,
      })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.status, "active"),
          lte(subscriptions.endDate, now)
        )
      );

    // Mark expired subscriptions as expired
    if (expiredSubscriptions.length > 0) {
      for (const sub of expiredSubscriptions) {
        if (renewalRequestsEnabled()) {
          await db.transaction(async tx => {
            await lockStoreFinance(sub.storeId, tx);
            // Natural expiry is not an admin freeze or a positive effect. Recheck
            // the same row, date and status under the shared store lock; a stale
            // scheduled snapshot must not undo a later suspension/extension.
            await tx.update(subscriptions).set({ status: "expired" }).where(and(
              eq(subscriptions.id, sub.id), eq(subscriptions.storeId, sub.storeId),
              eq(subscriptions.status, "active"), lte(subscriptions.endDate, now),
            ));
          });
          continue;
        }
        await db
          .update(subscriptions)
          .set({ status: "expired" } as any)
          .where(eq(subscriptions.id, sub.id));
      }
    }

    // Build notification content
    const totalAlerts = expiringSubscriptions.length + expiredSubscriptions.length;

    if (totalAlerts === 0) {
      console.log("[SubscriptionCheck] No expiring or expired subscriptions found.");
      res.json({ success: true, message: "No alerts", duration: Date.now() - startTime });
      return;
    }

    // Get store names for context
    let content = "";

    if (expiredSubscriptions.length > 0) {
      content += `⛔ اشتراكات منتهية (${expiredSubscriptions.length}):\n`;
      for (const sub of expiredSubscriptions) {
        const [store] = await db.select().from(stores).where(eq(stores.id, sub.storeId)).limit(1);
        const storeName = store?.name || sub.storeId;
        const endStr = sub.endDate ? new Date(sub.endDate).toLocaleDateString("ar-IQ") : "غير محدد";
        content += `• ${storeName} - خطة ${sub.plan} - انتهت ${endStr}\n`;
      }
      content += "\n";
    }

    if (expiringSubscriptions.length > 0) {
      content += `⚠️ اشتراكات تنتهي خلال 3 أيام (${expiringSubscriptions.length}):\n`;
      for (const sub of expiringSubscriptions) {
        const [store] = await db.select().from(stores).where(eq(stores.id, sub.storeId)).limit(1);
        const storeName = store?.name || sub.storeId;
        const endStr = sub.endDate ? new Date(sub.endDate).toLocaleDateString("ar-IQ") : "غير محدد";
        content += `• ${storeName} - خطة ${sub.plan} - تنتهي ${endStr}\n`;
      }
    }

    // Send notification
    await notifyOwner("📋 تقرير الاشتراكات", content.trim());

    console.log(`[SubscriptionCheck] Completed. ${expiredSubscriptions.length} expired, ${expiringSubscriptions.length} expiring soon.`);
    res.json({
      success: true,
      expired: expiredSubscriptions.length,
      expiringSoon: expiringSubscriptions.length,
      duration: Date.now() - startTime,
    });
  } catch (error) {
    console.error("[SubscriptionCheck] Error:", error);
    res.status(500).json({ success: false, error: "Subscription check failed" });
  }
}
