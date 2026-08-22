/**
 * Warranty Router (إدارة الضمان)
 * Full warranty lifecycle: create, track, claim, resolve
 */
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, and, gte, lte, like, or, sql, count } from "drizzle-orm";
import { nanoid } from "nanoid";

// ============ HELPER: Generate warranty number ============
async function generateWarrantyNumber(storeId: string): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `WR-${year}-`;
  
  // Get the latest warranty number for this store/year
  const [latest] = await db.select({ warrantyNumber: schema.warranties.warrantyNumber })
    .from(schema.warranties)
    .where(and(
      eq(schema.warranties.storeId, storeId),
      like(schema.warranties.warrantyNumber, `${prefix}%`)
    ))
    .orderBy(desc(schema.warranties.warrantyNumber))
    .limit(1);

  if (!latest) return `${prefix}0001`;
  
  const lastNum = parseInt(latest.warrantyNumber.replace(prefix, "")) || 0;
  return `${prefix}${String(lastNum + 1).padStart(4, "0")}`;
}

// ============ HELPER: Generate claim number ============
async function generateClaimNumber(storeId: string): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `CL-${year}-`;
  
  const [latest] = await db.select({ claimNumber: schema.warrantyClaims.claimNumber })
    .from(schema.warrantyClaims)
    .where(and(
      eq(schema.warrantyClaims.storeId, storeId),
      like(schema.warrantyClaims.claimNumber, `${prefix}%`)
    ))
    .orderBy(desc(schema.warrantyClaims.claimNumber))
    .limit(1);

  if (!latest) return `${prefix}0001`;
  
  const lastNum = parseInt(latest.claimNumber.replace(prefix, "")) || 0;
  return `${prefix}${String(lastNum + 1).padStart(4, "0")}`;
}

// ============ HELPER: Calculate end date ============
function calculateEndDate(startDate: string, durationDays: number): string {
  const start = new Date(startDate);
  start.setDate(start.getDate() + durationDays);
  return start.toISOString().split("T")[0];
}

// ============ WARRANTY ROUTER ============
export const warrantyRouter = router({
  // ==================== LIST WARRANTIES ====================
  list: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const warranties = await db.select().from(schema.warranties)
      .where(eq(schema.warranties.storeId, ctx.user.storeId))
      .orderBy(desc(schema.warranties.createdAt))
      .limit(500);
    
    // Auto-update expired warranties
    const today = new Date().toISOString().split("T")[0];
    const expiredIds: string[] = [];
    
    for (const w of warranties) {
      if (w.status === "active" && w.endDate < today) {
        expiredIds.push(w.id);
      }
    }
    
    if (expiredIds.length > 0) {
      for (const id of expiredIds) {
        await db.update(schema.warranties)
          .set({ status: "expired", updatedAt: new Date() })
          .where(eq(schema.warranties.id, id));
      }
    }
    
    // Return with updated statuses
    return warranties.map(w => ({
      ...w,
      status: expiredIds.includes(w.id) ? "expired" : w.status,
    }));
  }),

  // ==================== GET SINGLE WARRANTY ====================
  getById: protectedProcedure.use(requirePermission("maintenanceView"))
    .input(z.string())
    .query(async ({ input, ctx }) => {
      const [warranty] = await db.select().from(schema.warranties)
        .where(and(
          eq(schema.warranties.id, input),
          eq(schema.warranties.storeId, ctx.user.storeId)
        ));
      
      if (!warranty) return null;
      
      // Get claims for this warranty
      const claims = await db.select().from(schema.warrantyClaims)
        .where(eq(schema.warrantyClaims.warrantyId, input))
        .orderBy(desc(schema.warrantyClaims.createdAt));
      
      return { ...warranty, claims };
    }),

  // ==================== SEARCH BY IMEI OR PHONE ====================
  search: protectedProcedure.use(requirePermission("maintenanceView"))
    .input(z.object({ query: z.string().min(1) }))
    .query(async ({ input, ctx }) => {
      const q = `%${input.query}%`;
      const results = await db.select().from(schema.warranties)
        .where(and(
          eq(schema.warranties.storeId, ctx.user.storeId),
          or(
            like(schema.warranties.deviceImei, q),
            like(schema.warranties.customerPhone, q),
            like(schema.warranties.customerName, q),
            like(schema.warranties.warrantyNumber, q),
            like(schema.warranties.deviceName, q)
          )
        ))
        .orderBy(desc(schema.warranties.createdAt))
        .limit(50);
      
      return results;
    }),

  // ==================== CREATE WARRANTY ====================
  create: protectedProcedure.use(requirePermission("maintenanceManage"))
    .input(z.object({
      saleId: z.string(),
      saleItemId: z.string().optional(),
      customerName: z.string().min(1),
      customerPhone: z.string().optional(),
      deviceName: z.string().min(1),
      deviceModel: z.string().optional(),
      deviceColor: z.string().optional(),
      deviceImei: z.string().optional(),
      deviceStorage: z.string().optional(),
      warrantyType: z.enum(["comprehensive", "screen", "battery", "software", "custom"]).default("comprehensive"),
      startDate: z.string(),
      durationDays: z.number().min(1).max(3650),
      conditions: z.string().optional(),
      exclusions: z.string().optional(),
      notes: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const id = `wr-${nanoid(10)}`;
      const warrantyNumber = await generateWarrantyNumber(ctx.user.storeId);
      const endDate = calculateEndDate(input.startDate, input.durationDays);
      
      await db.insert(schema.warranties).values({
        id,
        storeId: ctx.user.storeId,
        saleId: input.saleId,
        saleItemId: input.saleItemId || null,
        warrantyNumber,
        customerName: input.customerName,
        customerPhone: input.customerPhone || null,
        deviceName: input.deviceName,
        deviceModel: input.deviceModel || null,
        deviceColor: input.deviceColor || null,
        deviceImei: input.deviceImei || null,
        deviceStorage: input.deviceStorage || null,
        warrantyType: input.warrantyType,
        startDate: input.startDate,
        durationDays: input.durationDays,
        endDate,
        conditions: input.conditions || null,
        exclusions: input.exclusions || null,
        notes: input.notes || null,
        status: "active",
      });
      
      return { id, warrantyNumber, endDate };
    }),

  // ==================== UPDATE WARRANTY ====================
  update: protectedProcedure.use(requirePermission("maintenanceManage"))
    .input(z.object({
      id: z.string(),
      warrantyType: z.enum(["comprehensive", "screen", "battery", "software", "custom"]).optional(),
      durationDays: z.number().min(1).max(3650).optional(),
      conditions: z.string().optional(),
      exclusions: z.string().optional(),
      notes: z.string().optional(),
      status: z.enum(["active", "expired", "voided", "claimed"]).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const [existing] = await db.select().from(schema.warranties)
        .where(and(eq(schema.warranties.id, input.id), eq(schema.warranties.storeId, ctx.user.storeId)));
      
      if (!existing) throw new Error("الضمان غير موجودة");
      
      const updates: any = { updatedAt: new Date() };
      if (input.warrantyType) updates.warrantyType = input.warrantyType;
      if (input.durationDays) {
        updates.durationDays = input.durationDays;
        updates.endDate = calculateEndDate(existing.startDate, input.durationDays);
      }
      if (input.conditions !== undefined) updates.conditions = input.conditions;
      if (input.exclusions !== undefined) updates.exclusions = input.exclusions;
      if (input.notes !== undefined) updates.notes = input.notes;
      if (input.status) updates.status = input.status;
      
      await db.update(schema.warranties).set(updates).where(eq(schema.warranties.id, input.id));
      return { success: true };
    }),

  // ==================== VOID WARRANTY ====================
  void: protectedProcedure.use(requirePermission("maintenanceManage"))
    .input(z.string())
    .mutation(async ({ input, ctx }) => {
      await db.update(schema.warranties)
        .set({ status: "voided", updatedAt: new Date() })
        .where(and(eq(schema.warranties.id, input), eq(schema.warranties.storeId, ctx.user.storeId)));
      return { success: true };
    }),

  // ==================== WARRANTY STATS ====================
  stats: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const today = new Date().toISOString().split("T")[0];
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);
    const thirtyDaysStr = thirtyDaysFromNow.toISOString().split("T")[0];
    
    const allWarranties = await db.select({
      status: schema.warranties.status,
      endDate: schema.warranties.endDate,
    }).from(schema.warranties)
      .where(eq(schema.warranties.storeId, ctx.user.storeId));
    
    const active = allWarranties.filter(w => w.status === "active" && w.endDate >= today).length;
    const expired = allWarranties.filter(w => w.status === "expired" || (w.status === "active" && w.endDate < today)).length;
    const expiringSoon = allWarranties.filter(w => 
      w.status === "active" && w.endDate >= today && w.endDate <= thirtyDaysStr
    ).length;
    
    // Open claims count
    const [openClaimsResult] = await db.select({ count: count() })
      .from(schema.warrantyClaims)
      .where(and(
        eq(schema.warrantyClaims.storeId, ctx.user.storeId),
        or(eq(schema.warrantyClaims.status, "open"), eq(schema.warrantyClaims.status, "in_progress"))
      ));
    
    return {
      total: allWarranties.length,
      active,
      expired,
      expiringSoon,
      openClaims: openClaimsResult?.count || 0,
    };
  }),

  // ==================== EXPIRING SOON ====================
  expiringSoon: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const today = new Date().toISOString().split("T")[0];
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);
    const thirtyDaysStr = thirtyDaysFromNow.toISOString().split("T")[0];
    
    const expiring = await db.select().from(schema.warranties)
      .where(and(
        eq(schema.warranties.storeId, ctx.user.storeId),
        eq(schema.warranties.status, "active"),
        gte(schema.warranties.endDate, today),
        lte(schema.warranties.endDate, thirtyDaysStr)
      ))
      .orderBy(schema.warranties.endDate)
      .limit(20);
    
    return expiring;
  }),

  // ==================== CREATE CLAIM ====================
  createClaim: protectedProcedure.use(requirePermission("maintenanceManage"))
    .input(z.object({
      warrantyId: z.string(),
      problemDescription: z.string().min(1),
      problemCategory: z.enum(["screen", "battery", "charging", "software", "speaker", "microphone", "camera", "buttons", "network", "other"]),
      technicianName: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      // Verify warranty exists and is active
      const [warranty] = await db.select().from(schema.warranties)
        .where(and(
          eq(schema.warranties.id, input.warrantyId),
          eq(schema.warranties.storeId, ctx.user.storeId)
        ));
      
      if (!warranty) throw new Error("الضمان غير موجودة");
      
      const today = new Date().toISOString().split("T")[0];
      if (warranty.status !== "active" || warranty.endDate < today) {
        throw new Error("الضمان منتهية أو غير سارية");
      }
      
      const id = `wc-${nanoid(10)}`;
      const claimNumber = await generateClaimNumber(ctx.user.storeId);
      
      await db.insert(schema.warrantyClaims).values({
        id,
        storeId: ctx.user.storeId,
        warrantyId: input.warrantyId,
        claimNumber,
        problemDescription: input.problemDescription,
        problemCategory: input.problemCategory,
        decision: "pending",
        technicianName: input.technicianName || null,
        claimDate: today,
        status: "open",
      });
      
      return { id, claimNumber };
    }),

  // ==================== UPDATE CLAIM ====================
  updateClaim: protectedProcedure.use(requirePermission("maintenanceManage"))
    .input(z.object({
      id: z.string(),
      decision: z.enum(["pending", "approved", "rejected", "partial"]).optional(),
      decisionReason: z.string().optional(),
      resolution: z.enum(["repaired", "replaced", "refunded", "pending_repair"]).optional(),
      resolutionNotes: z.string().optional(),
      costDinar: z.number().optional(),
      technicianName: z.string().optional(),
      status: z.enum(["open", "in_progress", "resolved", "closed"]).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const [existing] = await db.select().from(schema.warrantyClaims)
        .where(and(eq(schema.warrantyClaims.id, input.id), eq(schema.warrantyClaims.storeId, ctx.user.storeId)));
      
      if (!existing) throw new Error("المطالبة غير موجودة");
      
      const updates: any = { updatedAt: new Date() };
      if (input.decision) updates.decision = input.decision;
      if (input.decisionReason !== undefined) updates.decisionReason = input.decisionReason;
      if (input.resolution) updates.resolution = input.resolution;
      if (input.resolutionNotes !== undefined) updates.resolutionNotes = input.resolutionNotes;
      if (input.costDinar !== undefined) updates.costDinar = input.costDinar;
      if (input.technicianName !== undefined) updates.technicianName = input.technicianName;
      if (input.status) {
        updates.status = input.status;
        if (input.status === "resolved" || input.status === "closed") {
          updates.resolvedDate = new Date().toISOString().split("T")[0];
        }
      }

      // ===== AUTO-CREATE MAINTENANCE when claim is APPROVED =====
      let maintenanceId: string | null = null;
      if (input.decision === "approved" && !existing.maintenanceId) {
        // Get warranty info for device details
        const [warranty] = await db.select().from(schema.warranties)
          .where(eq(schema.warranties.id, existing.warrantyId));

        if (warranty) {
          maintenanceId = nanoid();
          const today = new Date().toISOString().split("T")[0];

          // Create external maintenance record linked to this warranty claim
          await db.insert(schema.externalMaintenance).values({
            id: maintenanceId,
            storeId: ctx.user.storeId,
            customerName: warranty.customerName,
            customerPhone: warranty.customerPhone || "",
            deviceModel: warranty.deviceName + (warranty.deviceModel ? ` - ${warranty.deviceModel}` : ""),
            deviceColor: warranty.deviceColor || "",
            deviceImei: warranty.deviceImei || "",
            issueDescription: `[ضمان: ${warranty.warrantyNumber}] ${existing.problemDescription}`,
            receivedDate: today,
            technicianName: input.technicianName || existing.technicianName || "",
            notes: `مطالبة ضمان رقم: ${existing.claimNumber}\nنوع الضمان: ${warranty.warrantyType}\nتاريخ انتهاء الضمان: ${warranty.endDate}`,
            status: "received",
            chargeAmount: 0, // Warranty repair = free for customer
            laborCost: 0,
            partsCost: 0,
          });

          // Link the maintenance record to the claim
          updates.maintenanceId = maintenanceId;
          // Set claim status to in_progress if not already set
          if (!input.status) {
            updates.status = "in_progress";
          }
        }
      }
      
      await db.update(schema.warrantyClaims).set(updates).where(eq(schema.warrantyClaims.id, input.id));
      
      // If claim is approved/resolved, update warranty status
      if (input.decision === "approved" && input.status === "resolved") {
        await db.update(schema.warranties)
          .set({ status: "claimed", updatedAt: new Date() })
          .where(eq(schema.warranties.id, existing.warrantyId));
      }
      
      return { success: true, maintenanceId };
    }),

  // ==================== LIST CLAIMS ====================
  listClaims: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const claims = await db.select().from(schema.warrantyClaims)
      .where(eq(schema.warrantyClaims.storeId, ctx.user.storeId))
      .orderBy(desc(schema.warrantyClaims.createdAt));
    
    // Get warranty info for each claim
    const warrantyIds = Array.from(new Set(claims.map(c => c.warrantyId)));
    const warrantiesData = warrantyIds.length > 0
      ? await db.select({
          id: schema.warranties.id,
          warrantyNumber: schema.warranties.warrantyNumber,
          customerName: schema.warranties.customerName,
          deviceName: schema.warranties.deviceName,
          deviceImei: schema.warranties.deviceImei,
        }).from(schema.warranties)
          .where(eq(schema.warranties.storeId, ctx.user.storeId))
      : [];
    
    const warrantyMap = new Map(warrantiesData.map(w => [w.id, w]));
    
    return claims.map(claim => ({
      ...claim,
      warranty: warrantyMap.get(claim.warrantyId) || null,
    }));
  }),

    // ==================== SYNC MAINTENANCE STATUS → CLAIM ====================
  syncMaintenanceStatus: protectedProcedure.use(requirePermission("maintenanceManage"))
    .input(z.object({ claimId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      // Get the claim with its linked maintenance
      const [claim] = await db.select().from(schema.warrantyClaims)
        .where(and(
          eq(schema.warrantyClaims.id, input.claimId),
          eq(schema.warrantyClaims.storeId, ctx.user.storeId)
        ));
      
      if (!claim || !claim.maintenanceId) {
        throw new Error("المطالبة غير مرتبطة بطلب صيانة");
      }

      // Get maintenance record status
      const [maint] = await db.select().from(schema.externalMaintenance)
        .where(eq(schema.externalMaintenance.id, claim.maintenanceId));
      
      if (!maint) {
        throw new Error("طلب الصيانة غير موجود");
      }

      // If maintenance is completed, resolve the claim
      if (maint.status === "completed") {
        const today = new Date().toISOString().split("T")[0];
        await db.update(schema.warrantyClaims).set({
          status: "resolved",
          resolution: "repaired",
          resolvedDate: today,
          costDinar: (maint.partsCost || 0) + (maint.laborCost || 0),
          updatedAt: new Date(),
        }).where(eq(schema.warrantyClaims.id, input.claimId));

        // Update warranty status
        await db.update(schema.warranties)
          .set({ status: "claimed", updatedAt: new Date() })
          .where(eq(schema.warranties.id, claim.warrantyId));

        return { synced: true, newStatus: "resolved" };
      }

      // If maintenance is in progress, update claim to in_progress
      if (maint.status === "in_progress" && claim.status === "open") {
        await db.update(schema.warrantyClaims).set({
          status: "in_progress",
          updatedAt: new Date(),
        }).where(eq(schema.warrantyClaims.id, input.claimId));
        return { synced: true, newStatus: "in_progress" };
      }

      return { synced: false, newStatus: claim.status };
    }),

  // ==================== GET CLAIM WITH MAINTENANCE DETAILS ====================
  getClaimWithMaintenance: protectedProcedure.use(requirePermission("maintenanceView"))
    .input(z.string())
    .query(async ({ input, ctx }) => {
      const [claim] = await db.select().from(schema.warrantyClaims)
        .where(and(
          eq(schema.warrantyClaims.id, input),
          eq(schema.warrantyClaims.storeId, ctx.user.storeId)
        ));
      
      if (!claim) return null;

      // Get warranty info
      const [warranty] = await db.select().from(schema.warranties)
        .where(eq(schema.warranties.id, claim.warrantyId));

      // Get linked maintenance if exists
      let maintenance = null;
      if (claim.maintenanceId) {
        const [maint] = await db.select().from(schema.externalMaintenance)
          .where(eq(schema.externalMaintenance.id, claim.maintenanceId));
        maintenance = maint || null;
      }

      return { claim, warranty, maintenance };
    }),

  // ==================== GET WARRANTY BY SALE ====================
  getBySale: protectedProcedure.use(requirePermission("maintenanceView"))
    .input(z.string())
    .query(async ({ input, ctx }) => {
      const warranties = await db.select().from(schema.warranties)
        .where(and(
          eq(schema.warranties.saleId, input),
          eq(schema.warranties.storeId, ctx.user.storeId)
        ))
        .orderBy(desc(schema.warranties.createdAt));
      return warranties;
    }),

  // ==================== COST REPORT (Monthly) ====================
  costReport: protectedProcedure.use(requirePermission("maintenanceView"))
    .input(z.object({
      months: z.number().min(1).max(24).default(12),
    }).optional())
    .query(async ({ input, ctx }) => {
      const months = input?.months || 12;
      const claims = await db.select({
        id: schema.warrantyClaims.id,
        claimDate: schema.warrantyClaims.claimDate,
        costDinar: schema.warrantyClaims.costDinar,
        resolvedDate: schema.warrantyClaims.resolvedDate,
        problemCategory: schema.warrantyClaims.problemCategory,
        decision: schema.warrantyClaims.decision,
        status: schema.warrantyClaims.status,
        maintenanceId: schema.warrantyClaims.maintenanceId,
      }).from(schema.warrantyClaims)
        .where(eq(schema.warrantyClaims.storeId, ctx.user.storeId));

      // Get maintenance costs for linked claims
      const maintenanceCosts: Record<string, { partsCost: number; laborCost: number }> = {};
      const claimsWithMaint = claims.filter(c => c.maintenanceId);
      for (const c of claimsWithMaint) {
        if (c.maintenanceId) {
          const [maint] = await db.select({
            partsCost: schema.externalMaintenance.partsCost,
            laborCost: schema.externalMaintenance.laborCost,
          }).from(schema.externalMaintenance)
            .where(eq(schema.externalMaintenance.id, c.maintenanceId));
          if (maint) {
            maintenanceCosts[c.id] = {
              partsCost: maint.partsCost || 0,
              laborCost: maint.laborCost || 0,
            };
          }
        }
      }

      // Build monthly aggregation
      const now = new Date();
      const monthNames = ["\u064a\u0646\u0627\u064a\u0631", "\u0641\u0628\u0631\u0627\u064a\u0631", "\u0645\u0627\u0631\u0633", "\u0623\u0628\u0631\u064a\u0644", "\u0645\u0627\u064a\u0648", "\u064a\u0648\u0646\u064a\u0648", "\u064a\u0648\u0644\u064a\u0648", "\u0623\u063a\u0633\u0637\u0633", "\u0633\u0628\u062a\u0645\u0628\u0631", "\u0623\u0643\u062a\u0648\u0628\u0631", "\u0646\u0648\u0641\u0645\u0628\u0631", "\u062f\u064a\u0633\u0645\u0628\u0631"];
      const monthlyData: Array<{
        month: string; year: number; monthNum: number;
        totalCost: number; partsCost: number; laborCost: number;
        claimsCount: number; approvedCount: number; rejectedCount: number;
      }> = [];

      for (let i = months - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const yearNum = d.getFullYear();
        const monthNum = d.getMonth();
        const monthPrefix = `${yearNum}-${String(monthNum + 1).padStart(2, "0")}`;
        const monthClaims = claims.filter(c => c.claimDate.startsWith(monthPrefix));
        let partsCost = 0;
        let laborCost = 0;
        for (const mc of claimsWithMaint.filter(c => c.claimDate.startsWith(monthPrefix))) {
          const costs = maintenanceCosts[mc.id];
          if (costs) { partsCost += costs.partsCost; laborCost += costs.laborCost; }
        }
        const directCosts = monthClaims.reduce((sum, c) => sum + (c.costDinar || 0), 0);
        monthlyData.push({
          month: monthNames[monthNum], year: yearNum, monthNum: monthNum + 1,
          totalCost: partsCost + laborCost + directCosts, partsCost, laborCost,
          claimsCount: monthClaims.length,
          approvedCount: monthClaims.filter(c => c.decision === "approved").length,
          rejectedCount: monthClaims.filter(c => c.decision === "rejected").length,
        });
      }

      // Category breakdown
      const categoryBreakdown: Record<string, { count: number; totalCost: number }> = {};
      for (const c of claims) {
        if (!categoryBreakdown[c.problemCategory]) categoryBreakdown[c.problemCategory] = { count: 0, totalCost: 0 };
        categoryBreakdown[c.problemCategory].count++;
        categoryBreakdown[c.problemCategory].totalCost += c.costDinar || 0;
      }

      const totalPartsCost = monthlyData.reduce((s, m) => s + m.partsCost, 0);
      const totalLaborCost = monthlyData.reduce((s, m) => s + m.laborCost, 0);
      const totalDirectCost = claims.reduce((s, c) => s + (c.costDinar || 0), 0);
      const totalClaims = claims.length;
      const approvedClaims = claims.filter(c => c.decision === "approved").length;

      return {
        monthlyData,
        categoryBreakdown,
        totals: {
          totalCost: totalPartsCost + totalLaborCost + totalDirectCost,
          partsCost: totalPartsCost,
          laborCost: totalLaborCost,
          directCost: totalDirectCost,
          totalClaims,
          approvedClaims,
          avgCostPerClaim: totalClaims > 0 ? Math.round((totalPartsCost + totalLaborCost + totalDirectCost) / totalClaims) : 0,
        },
      };
    }),

  // ==================== MOST PROBLEMATIC DEVICES ====================
  problematicDevices: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const claimsWithWarranty = await db.select({
      warrantyId: schema.warrantyClaims.warrantyId,
      problemCategory: schema.warrantyClaims.problemCategory,
      costDinar: schema.warrantyClaims.costDinar,
      decision: schema.warrantyClaims.decision,
    }).from(schema.warrantyClaims)
      .where(eq(schema.warrantyClaims.storeId, ctx.user.storeId));

    const warrantyIds = Array.from(new Set(claimsWithWarranty.map(c => c.warrantyId)));
    const warrantyDevices: Record<string, { deviceName: string; deviceModel: string | null }> = {};
    for (const wId of warrantyIds) {
      const [w] = await db.select({
        deviceName: schema.warranties.deviceName,
        deviceModel: schema.warranties.deviceModel,
      }).from(schema.warranties).where(eq(schema.warranties.id, wId));
      if (w) warrantyDevices[wId] = w;
    }

    const deviceStats: Record<string, {
      deviceName: string; deviceModel: string | null;
      claimsCount: number; approvedCount: number; totalCost: number;
      categories: Record<string, number>;
    }> = {};

    for (const claim of claimsWithWarranty) {
      const device = warrantyDevices[claim.warrantyId];
      if (!device) continue;
      const key = `${device.deviceName}|${device.deviceModel || ""}`;
      if (!deviceStats[key]) {
        deviceStats[key] = { deviceName: device.deviceName, deviceModel: device.deviceModel, claimsCount: 0, approvedCount: 0, totalCost: 0, categories: {} };
      }
      deviceStats[key].claimsCount++;
      if (claim.decision === "approved") deviceStats[key].approvedCount++;
      deviceStats[key].totalCost += claim.costDinar || 0;
      deviceStats[key].categories[claim.problemCategory] = (deviceStats[key].categories[claim.problemCategory] || 0) + 1;
    }

    return Object.values(deviceStats).sort((a, b) => b.claimsCount - a.claimsCount).slice(0, 20);
  }),

  // ==================== EXTEND WARRANTY ====================
  extend: protectedProcedure.use(requirePermission("maintenanceManage"))
    .input(z.object({
      warrantyId: z.string(),
      additionalDays: z.number().min(1).max(3650),
      reason: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const [warranty] = await db.select().from(schema.warranties)
        .where(and(eq(schema.warranties.id, input.warrantyId), eq(schema.warranties.storeId, ctx.user.storeId)));
      if (!warranty) throw new Error("\u0627\u0644\u0643\u0641\u0627\u0644\u0629 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f\u0629");

      const currentEnd = new Date(warranty.endDate);
      currentEnd.setDate(currentEnd.getDate() + input.additionalDays);
      const newEndDate = currentEnd.toISOString().split("T")[0];
      const newDuration = warranty.durationDays + input.additionalDays;

      await db.update(schema.warranties).set({
        endDate: newEndDate,
        durationDays: newDuration,
        status: "active",
        notes: warranty.notes
          ? `${warranty.notes}\n[\u062a\u0645\u062f\u064a\u062f: +${input.additionalDays} \u064a\u0648\u0645${input.reason ? " - " + input.reason : ""}]`
          : `[\u062a\u0645\u062f\u064a\u062f: +${input.additionalDays} \u064a\u0648\u0645${input.reason ? " - " + input.reason : ""}]`,
        updatedAt: new Date(),
      }).where(eq(schema.warranties.id, input.warrantyId));

      return { newEndDate, newDuration };
    }),

  // ==================== PUBLIC VERIFY (via Express route) ====================
  // Public verification is handled by a separate Express endpoint
});
