/**
 * Scheduled Warranty Expiry Check
 * 
 * Checks for warranties expiring within the next 7 days and sends
 * the project owner an aggregate-only operational summary.
 * 
 * Route: POST /api/scheduled/warranty-check
 * Triggered daily at 8:00 AM UTC via Heartbeat cron.
 */
import { businessDate, addBusinessDays } from "../shared/businessDate";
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
    const todayStr = businessDate();
    const sevenDaysStr = addBusinessDays(todayStr, 7);
    
    // Find warranties expiring in the next 7 days
    const expiringWarranties = await db.select()
      .from(schema.warranties)
      .where(and(
        eq(schema.warranties.status, "active"),
        gte(schema.warranties.endDate, todayStr),
        lte(schema.warranties.endDate, sevenDaysStr)
      ));
    
    // Warranties remain active through their end date, matching the router's
    // claim and list behavior. Only dates strictly before the Baghdad business day expire.
    const expiredWarranties = await db.select()
      .from(schema.warranties)
      .where(and(
        eq(schema.warranties.status, "active"),
        sql`${schema.warranties.endDate} < ${todayStr}`
      ));
    
    // Auto-update expired warranties
    let updatedCount = 0;
    if (expiredWarranties.length > 0) {
      const expiredIds = expiredWarranties.map(w => w.id);
      for (const id of expiredIds) {
        await db.update(schema.warranties)
          .set({ status: "expired" })
          .where(and(eq(schema.warranties.id, id), eq(schema.warranties.status, "active")));
        updatedCount++;
      }
    }
    
    // Count open claims
    const [openClaimsResult] = await db.select({ count: sql<number>`count(*)` })
      .from(schema.warrantyClaims)
      .where(sql`${schema.warrantyClaims.status} IN ('open', 'in_progress')`);
    const openClaims = openClaimsResult?.count || 0;
    
    const duration = Date.now() - startTime;
    
    // This project-owner channel has no store-scoped recipient authority.
    // Keep its useful health signal but never send customer, device, or store
    // identifying fields from the cross-store scheduled query.
    if (expiringWarranties.length > 0 || updatedCount > 0 || openClaims > 0) {
      const lines: string[] = [];
      lines.push(`تقرير الضمان اليومي - ${todayStr}`);
      lines.push("");
      
      if (expiringWarranties.length > 0) {
        lines.push(`ضمانات تنتهي خلال 7 أيام: ${expiringWarranties.length}`);
        lines.push("");
      }
      
      if (updatedCount > 0) {
        lines.push(`ضمانات حُدّثت إلى منتهية: ${updatedCount}`);
        lines.push("");
      }
      
      if (openClaims > 0) {
        lines.push(`مطالبات مفتوحة: ${openClaims}`);
        lines.push("");
      }
      
      lines.push(`تم الفحص في ${duration}ms`);
      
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
      error: "تعذر إكمال فحص الضمان. راجع سجل الخادم.",
    });
  }
}
