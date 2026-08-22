/**
 * Scheduled Warranty Expiry Check
 * 
 * Checks for warranties expiring within the next 7 days and sends
 * a notification to the project owner with a summary.
 * 
 * Route: POST /api/scheduled/warranty-check
 * Triggered daily at 8:00 AM UTC via Heartbeat cron.
 */
import type { Request, Response } from "express";
import { db, schema } from "./db";
import { eq, and, gte, lte, sql } from "drizzle-orm";

/**
 * Get Forge API configuration from environment
 */
function getForgeConfig() {
  return {
    forgeBaseUrl: process.env.BUILT_IN_FORGE_API_URL || "",
    forgeKey: process.env.BUILT_IN_FORGE_API_KEY || "",
  };
}

/**
 * Send notification to project owner via Forge API
 */
async function notifyOwner(title: string, content: string): Promise<boolean> {
  const { forgeBaseUrl, forgeKey } = getForgeConfig();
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
 * Main warranty check handler
 */
export async function warrantyCheckHandler(req: Request, res: Response): Promise<void> {
  const startTime = Date.now();
  
  try {
    console.log(`[WarrantyCheck] Starting scheduled warranty check at ${new Date().toISOString()}`);
    
    // Calculate date range: today to 7 days from now
    const today = new Date();
    const todayStr = today.toISOString().split("T")[0];
    const sevenDaysLater = new Date(today);
    sevenDaysLater.setDate(sevenDaysLater.getDate() + 7);
    const sevenDaysStr = sevenDaysLater.toISOString().split("T")[0];
    
    // Find warranties expiring in the next 7 days
    const expiringWarranties = await db.select()
      .from(schema.warranties)
      .where(and(
        eq(schema.warranties.status, "active"),
        gte(schema.warranties.endDate, todayStr),
        lte(schema.warranties.endDate, sevenDaysStr)
      ));
    
    // Find warranties that expired today (to auto-update status)
    const expiredToday = await db.select()
      .from(schema.warranties)
      .where(and(
        eq(schema.warranties.status, "active"),
        lte(schema.warranties.endDate, todayStr)
      ));
    
    // Auto-update expired warranties
    let updatedCount = 0;
    if (expiredToday.length > 0) {
      const expiredIds = expiredToday.map(w => w.id);
      for (const id of expiredIds) {
        await db.update(schema.warranties)
          .set({ status: "expired" })
          .where(eq(schema.warranties.id, id));
        updatedCount++;
      }
    }
    
    // Count open claims
    const [openClaimsResult] = await db.select({ count: sql<number>`count(*)` })
      .from(schema.warrantyClaims)
      .where(sql`${schema.warrantyClaims.status} IN ('open', 'in_progress')`);
    const openClaims = openClaimsResult?.count || 0;
    
    const duration = Date.now() - startTime;
    
    // Build notification content
    if (expiringWarranties.length > 0 || updatedCount > 0 || openClaims > 0) {
      const lines: string[] = [];
      lines.push(`📋 تقرير الضمان اليومي - ${todayStr}`);
      lines.push("");
      
      if (expiringWarranties.length > 0) {
        lines.push(`⚠️ ضمانات تنتهي خلال 7 أيام: ${expiringWarranties.length}`);
        lines.push("");
        for (const w of expiringWarranties.slice(0, 10)) {
          const daysLeft = Math.ceil((new Date(w.endDate).getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
          lines.push(`• ${w.deviceName} - ${w.customerName} (${daysLeft} يوم متبقي)`);
          if (w.customerPhone) lines.push(`  هاتف: ${w.customerPhone}`);
        }
        if (expiringWarranties.length > 10) {
          lines.push(`  ... و ${expiringWarranties.length - 10} ضمان آخر`);
        }
        lines.push("");
      }
      
      if (updatedCount > 0) {
        lines.push(`🔴 ضمانات انتهت اليوم: ${updatedCount}`);
        lines.push("");
      }
      
      if (openClaims > 0) {
        lines.push(`🔧 مطالبات مفتوحة: ${openClaims}`);
        lines.push("");
      }
      
      lines.push(`⏱️ تم الفحص في ${duration}ms`);
      
      await notifyOwner(
        `تنبيه ضمانات: ${expiringWarranties.length} تنتهي قريباً`,
        lines.join("\n")
      );
    }
    
    console.log(`[WarrantyCheck] Completed in ${duration}ms. Expiring: ${expiringWarranties.length}, Updated: ${updatedCount}, Open claims: ${openClaims}`);
    
    res.json({
      success: true,
      expiringSoon: expiringWarranties.length,
      expiredUpdated: updatedCount,
      openClaims,
      durationMs: duration,
    });
  } catch (error: any) {
    console.error("[WarrantyCheck] Error:", error?.message || error);
    res.status(500).json({
      success: false,
      error: error?.message || "Unknown error",
    });
  }
}
