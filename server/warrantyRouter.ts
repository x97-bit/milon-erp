import { postStockWriterMovement } from "./v4stockWriter";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { lockRepairIdentity } from "./maintenanceProfile";
import { normalizeDebtCustomerName, normalizeDebtCustomerPhone } from "../shared/debtAccountIdentity";
/**
 * Warranty Router (إدارة الضمان)
 * Full warranty lifecycle: create, track, claim, resolve
 */
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, and, gte, lte, like, or, sql, count, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { appendMaintenanceEvent } from "./maintenanceWorkflow";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { assertWarrantyClaimClosure, assertWarrantyClaimDecisionTransition, assertWarrantyClaimResolution, assertWarrantyClaimStatusTransition } from "./warrantyWorkflow";
import { calculateWarrantyClaimCost } from "./warrantyCost";
import { addCashTransaction, addJournalEntry } from "./financePostingService";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { businessDate, addBusinessDays, isCanonicalBusinessDate } from "../shared/businessDate";
import { signWarrantyVerifyKey } from "./warrantyVerifyKey";
import { reserveWarrantyNumbers } from "./warrantySequence";
import { operationRequestId, withOperation } from "./operationReceipt";
import { loadWarrantyRefundEligibility } from "./warrantyRefund";
import { warrantyCoverages } from "../drizzle/rem24warranty";
import { assertWarrantyCoverageEnabled, assertWarrantyCoverageAllowsClaim, coverageClaimHistory, loadWarrantyRecord, warrantyCoverageEnabled } from "./warrantyCoverage";

// ============ HELPER: Generate claim number ============
async function generateClaimNumber(storeId: string, executor: any = db): Promise<string> {
  const year = businessDate().slice(0, 4);
  const prefix = `CL-${year}-`;

  const [latest] = await executor.select({ claimNumber: schema.warrantyClaims.claimNumber })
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
  return addBusinessDays(startDate, durationDays);
}

// ============ WARRANTY ROUTER ============
export const warrantyRouter = router({
  // ==================== LIST WARRANTIES ====================
  list: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const warranties: any[] = await db.select().from(schema.warranties)
      .where(eq(schema.warranties.storeId, ctx.user.storeId))
      .orderBy(desc(schema.warranties.createdAt))
      .limit(500);
    if (warrantyCoverageEnabled()) {
      const coverages = await db.select().from(warrantyCoverages).where(eq(warrantyCoverages.storeId, ctx.user.storeId)).orderBy(desc(warrantyCoverages.createdAt)).limit(500);
      for (const coverage of coverages) {
        const record = await loadWarrantyRecord(db, ctx.user.storeId, coverage.id);
        if (!record) continue;
        const index = warranties.findIndex(w => w.id === record.id);
        if (index >= 0) warranties[index] = record; else warranties.push(record);
      }
      for (const warranty of warranties.filter(w => w.coveragePolicy)) {
        const claims = await db.select().from(schema.warrantyClaims).where(and(eq(schema.warrantyClaims.storeId, ctx.user.storeId), eq(schema.warrantyClaims.warrantyId, warranty.id)));
        try { assertWarrantyCoverageAllowsClaim(warranty, warranty.coveragePolicy, claims); warranty.coverageEligible = true; }
        catch { warranty.coverageEligible = false; }
      }
    }
    
    // Auto-update expired warranties
    const today = businessDate();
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
          .where(and(eq(schema.warranties.id, id), eq(schema.warranties.storeId, ctx.user.storeId)));
      }
    }
    
    // Return with updated statuses
    return warranties.map(w => ({
      ...w,
      status: expiredIds.includes(w.id) ? "expired" : w.status,
      verifyKey: w.origin === "maintenance" ? null : signWarrantyVerifyKey(w.storeId, w.warrantyNumber),
    }));
  }),

  // ==================== GET SINGLE WARRANTY ====================
  getById: protectedProcedure.use(requirePermission("maintenanceView"))
    .input(z.string())
    .query(async ({ input, ctx }) => {
      const warranty = await loadWarrantyRecord(db, ctx.user.storeId, input);
      
      if (!warranty) return null;
      
      // Get claims for this warranty
      const claims = await db.select().from(schema.warrantyClaims)
        .where(and(eq(schema.warrantyClaims.warrantyId, input), eq(schema.warrantyClaims.storeId, ctx.user.storeId)))
        .orderBy(desc(schema.warrantyClaims.createdAt));
      
      let coverageEligible = false;
      try { assertWarrantyCoverageAllowsClaim(warranty, warranty.coveragePolicy || "single_claim", claims); coverageEligible = true; } catch { /* Historical state stays visible. */ }
      return { ...warranty, claims, coverageEligible, verifyKey: warranty.origin === "maintenance" ? null : signWarrantyVerifyKey(warranty.storeId, warranty.warrantyNumber) };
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
      if (warrantyCoverageEnabled()) {
        const coverages = await db.select({ id: warrantyCoverages.id }).from(warrantyCoverages).where(and(
          eq(warrantyCoverages.storeId, ctx.user.storeId), eq(warrantyCoverages.origin, "maintenance"),
          or(...["deviceImei", "customerPhone", "customerName", "warrantyNumber", "deviceName"].map(field =>
            sql`JSON_UNQUOTE(JSON_EXTRACT(${warrantyCoverages.snapshot}, ${`$.${field}`})) LIKE ${q}`)),
        )).orderBy(desc(warrantyCoverages.createdAt)).limit(50);
        for (const coverage of coverages) {
          const warranty = await loadWarrantyRecord(db, ctx.user.storeId, coverage.id);
          if (warranty) results.push(warranty);
        }
      }
      return results;
    }),

  // ==================== CREATE WARRANTY ====================
  create: protectedProcedure.use(requirePermission("maintenanceQa"))
    .input(z.object({
      requestId: operationRequestId.optional(),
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
      startDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
      durationDays: z.number().int().min(1).max(3650),
      conditions: z.string().optional(),
      exclusions: z.string().optional(),
      notes: z.string().optional(),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      return db.transaction(async (tx) => withOperation(tx, ctx.user, "warranties.create", input, async () => {
        // Read optional identity columns only under the existing schema gate.
        // The invoice snapshot is historical authority, not the profile's current name.
        const identityEnabled = customerDirectoryEnabled();
        const [sale] = await tx.select({ id: schema.sales.id, status: schema.sales.status,
          ...(identityEnabled ? { profile: schema.sales.customerProfileId,
            name: schema.sales.customerName, phone: schema.sales.customerPhone } : {}),
        }).from(schema.sales).where(and(
          eq(schema.sales.id, input.saleId),
          eq(schema.sales.storeId, ctx.user.storeId),
        )).limit(1).for("update");
        if (!sale || sale.status !== "posted") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إصدار ضمان إلا لبيعة معتمدة من متجرك" });
        }
        let customerName = input.customerName;
        let customerPhone = input.customerPhone || null;
        if (identityEnabled && sale.profile) {
          if (normalizeDebtCustomerName(input.customerName) !== normalizeDebtCustomerName(sale.name) ||
              (input.customerPhone && normalizeDebtCustomerPhone(input.customerPhone) !== normalizeDebtCustomerPhone(sale.phone))) {
            throw new TRPCError({ code: "CONFLICT", message: "هوية العميل لا تطابق فاتورة الضمان؛ أعد اختيار الفاتورة دون تغيير الاسم أو الهاتف" });
          }
          // Apply the same profile eligibility guard as approval before issuing.
          await lockRepairIdentity(tx, ctx.user.storeId, { customerProfileId: sale.profile, customerName: "" });
          customerName = sale.name || input.customerName;
          customerPhone = sale.phone || null;
        }
        if (input.saleItemId) {
          const [saleItem] = await tx.select({ id: schema.saleItems.id }).from(schema.saleItems).where(and(
            eq(schema.saleItems.id, input.saleItemId),
            eq(schema.saleItems.saleId, input.saleId),
            eq(schema.saleItems.storeId, ctx.user.storeId),
          )).limit(1);
          if (!saleItem) throw new TRPCError({ code: "BAD_REQUEST", message: "عنصر البيع المحدد لا يخص هذه الفاتورة أو المتجر" });
        }
        const id = `wr-${nanoid(10)}`;
        const [warrantyNumber] = await reserveWarrantyNumbers(tx, ctx.user.storeId, 1);
        const endDate = calculateEndDate(input.startDate, input.durationDays);
        await tx.insert(schema.warranties).values({
          id, storeId: ctx.user.storeId, saleId: input.saleId, saleItemId: input.saleItemId || null,
          warrantyNumber, customerName, customerPhone,
          deviceName: input.deviceName, deviceModel: input.deviceModel || null, deviceColor: input.deviceColor || null,
          deviceImei: input.deviceImei || null, deviceStorage: input.deviceStorage || null,
          warrantyType: input.warrantyType, startDate: input.startDate, durationDays: input.durationDays, endDate,
          conditions: input.conditions || null, exclusions: input.exclusions || null, notes: input.notes || null, status: "active",
        });
        return { id, warrantyNumber, endDate };
      }));
    }),

  coverageCapabilities: protectedProcedure.use(requirePermission("maintenanceView")).query(({ ctx }) => ({ enabled: warrantyCoverageEnabled(), canConfigure: ctx.user.role === "store_admin" })),

  configureCoverage: protectedProcedure.use(requirePermission("maintenanceQa"))
    .input(z.object({ requestId: operationRequestId.optional(), warrantyId: z.string(), policy: z.enum(["single_claim", "until_expiry"]), reason: z.string().trim().min(5).max(1000) }).strict())
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.role !== "store_admin") throw new TRPCError({ code: "FORBIDDEN", message: "اعتماد سياسة التغطية من صلاحية مالك المتجر فقط" });
      assertWarrantyCoverageEnabled();
      return db.transaction(async tx => withOperation(tx, ctx.user, "warranties.configureCoverage", input, async () => {
        const warranty = await loadWarrantyRecord(tx, ctx.user.storeId, input.warrantyId, true);
        if (!warranty || !warranty.saleId) throw new TRPCError({ code: "NOT_FOUND", message: "ضمان البيع غير موجود في متجرك" });
        if (warranty.coveragePolicy) throw new TRPCError({ code: "CONFLICT", message: "سياسة التغطية موثقة مسبقاً ولا يجوز استبدالها" });
        await tx.insert(warrantyCoverages).values({ id: warranty.id, storeId: ctx.user.storeId, origin: "sale", policy: input.policy, configuredByUserId: ctx.user.userId, reason: input.reason });
        return { success: true, warrantyId: warranty.id, policy: input.policy };
      }));
    }),

  createServiceWarranty: protectedProcedure.use(requirePermission("maintenanceQa"))
    .input(z.object({ requestId: operationRequestId.optional(), maintenanceId: z.string(), policy: z.enum(["single_claim", "until_expiry"]), durationDays: z.number().int().min(1).max(3650), conditions: z.string().trim().min(5).max(2000), reason: z.string().trim().min(5).max(1000) }).strict())
    .mutation(async ({ input, ctx }) => {
      if (ctx.user.role !== "store_admin") throw new TRPCError({ code: "FORBIDDEN", message: "إصدار ضمان خدمة من صلاحية مالك المتجر فقط" });
      assertWarrantyCoverageEnabled();
      return db.transaction(async tx => withOperation(tx, ctx.user, "warranties.createServiceWarranty", input, async () => {
        const [store] = await tx.select({ id: schema.stores.id }).from(schema.stores).where(eq(schema.stores.id, ctx.user.storeId)).for("update");
        if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "المتجر غير موجود" });
        const [maintenance] = await tx.select().from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.id, input.maintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId))).limit(1).for("update");
        if (!maintenance || !["completed", "delivered"].includes(maintenance.status) || !["passed", "overridden", "legacy_passed"].includes(maintenance.qaStatus)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "يلزم إصلاح مكتمل باعتماد جودة موثق من متجرك" });
        const [duplicate] = await tx.select({ id: warrantyCoverages.id }).from(warrantyCoverages).where(and(eq(warrantyCoverages.storeId, ctx.user.storeId), eq(warrantyCoverages.originMaintenanceId, maintenance.id))).limit(1).for("update");
        if (duplicate) throw new TRPCError({ code: "CONFLICT", message: "يوجد ضمان خدمة موثق لهذا الإصلاح" });
        const id = `sw-${nanoid(10)}`;
        const startDate = businessDate();
        const endDate = calculateEndDate(startDate, input.durationDays);
        const snapshot = { warrantyNumber: `SW-${id.slice(3)}`, customerName: maintenance.customerName, customerPhone: maintenance.customerPhone,
          customerProfileId: maintenance.customerProfileId || null, deviceName: maintenance.deviceModel, deviceImei: maintenance.deviceImei,
          warrantyType: "service", startDate, endDate, durationDays: input.durationDays, conditions: input.conditions, status: "active" };
        await tx.insert(warrantyCoverages).values({ id, storeId: ctx.user.storeId, origin: "maintenance", originMaintenanceId: maintenance.id,
          policy: input.policy, snapshot: JSON.stringify(snapshot), configuredByUserId: ctx.user.userId, reason: input.reason });
        return { id, warrantyNumber: snapshot.warrantyNumber, startDate, endDate, policy: input.policy };
      }));
    }),

  // ==================== UPDATE WARRANTY ====================
  update: protectedProcedure.use(requirePermission("maintenanceQa"))
    .input(z.object({
      id: z.string(),
      warrantyType: z.enum(["comprehensive", "screen", "battery", "software", "custom"]).optional(),
      durationDays: z.number().min(1).max(3650).optional(),
      conditions: z.string().optional(),
      exclusions: z.string().optional(),
      notes: z.string().optional(),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const [existing] = await db.select().from(schema.warranties)
        .where(and(eq(schema.warranties.id, input.id), eq(schema.warranties.storeId, ctx.user.storeId)));
      
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "الضمان غير موجود في متجرك" });
      
      const updates: any = { updatedAt: new Date() };
      if (input.warrantyType) updates.warrantyType = input.warrantyType;
      if (input.durationDays) {
        updates.durationDays = input.durationDays;
        updates.endDate = calculateEndDate(existing.startDate, input.durationDays);
      }
      if (input.conditions !== undefined) updates.conditions = input.conditions;
      if (input.exclusions !== undefined) updates.exclusions = input.exclusions;
      if (input.notes !== undefined) updates.notes = input.notes;

      await db.update(schema.warranties).set(updates).where(and(
        eq(schema.warranties.id, input.id), eq(schema.warranties.storeId, ctx.user.storeId),
      ));
      return { success: true };
    }),

  // ==================== VOID WARRANTY ====================
  void: protectedProcedure.use(requirePermission("maintenanceQa"))
    .input(z.object({ id: z.string(), reason: z.string().trim().min(5).max(500) }).strict())
    .mutation(async ({ input, ctx }) => {
      return db.transaction(async (tx) => {
        const [warranty] = await tx.select().from(schema.warranties).where(and(
          eq(schema.warranties.id, input.id), eq(schema.warranties.storeId, ctx.user.storeId),
        )).limit(1);
        if (!warranty) throw new TRPCError({ code: "NOT_FOUND", message: "الضمان غير موجود في متجرك" });
        if (warranty.status !== "active") throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إبطال ضمان غير ساري" });
        await tx.update(schema.warranties).set({
          status: "voided",
          notes: [warranty.notes, `سبب الإبطال: ${input.reason}`].filter(Boolean).join("\n"),
          updatedAt: new Date(),
        }).where(and(eq(schema.warranties.id, input.id), eq(schema.warranties.storeId, ctx.user.storeId)));
        return { success: true };
      });
    }),

  // ==================== WARRANTY STATS ====================
  stats: protectedProcedure.use(requirePermission("maintenanceView")).query(async ({ ctx }) => {
    const today = businessDate();
    const thirtyDaysStr = addBusinessDays(today, 30);
    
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
    const today = businessDate();
    const thirtyDaysStr = addBusinessDays(today, 30);
    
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
  createClaim: protectedProcedure.use(requirePermission("maintenanceReceive"))
    .input(z.object({
      requestId: operationRequestId.optional(),
      warrantyId: z.string(),
      problemDescription: z.string().min(1),
      problemCategory: z.enum(["screen", "battery", "charging", "software", "speaker", "microphone", "camera", "buttons", "network", "other"]),
      technicianName: z.string().optional(),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      return db.transaction(async (tx) => withOperation(tx, ctx.user, "warranties.createClaim", input, async () => {
        // Serialize the per-store MAX()+1 claim-number allocation without a
        // schema change. This stable tenant row remains lockable even when a
        // store has no prior claims for the current year.
        const [store] = await tx.select({ id: schema.stores.id }).from(schema.stores)
          .where(eq(schema.stores.id, ctx.user.storeId))
          .for("update");
        if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "المتجر غير موجود" });

        // The warranty row is the serialization point for one active claim.
        // A concurrent opener waits until the first transaction commits, then
        // observes its newly created active claim.
        const warranty = await loadWarrantyRecord(tx, ctx.user.storeId, input.warrantyId, true);
        if (!warranty) throw new TRPCError({ code: "NOT_FOUND", message: "الضمان غير موجود في متجرك" });
        const today = businessDate();
        const history = warranty.coveragePolicy ? await coverageClaimHistory(tx, ctx.user.storeId, warranty.id) : [];
        assertWarrantyCoverageAllowsClaim(warranty, warranty.coveragePolicy || "single_claim", history, today);
        const [openClaim] = await tx.select({ id: schema.warrantyClaims.id }).from(schema.warrantyClaims).where(and(
          eq(schema.warrantyClaims.storeId, ctx.user.storeId), eq(schema.warrantyClaims.warrantyId, input.warrantyId),
          or(eq(schema.warrantyClaims.status, "open"), eq(schema.warrantyClaims.status, "in_progress")),
        )).limit(1);
        if (openClaim) throw new TRPCError({ code: "CONFLICT", message: "توجد مطالبة ضمان مفتوحة لهذا الجهاز" });
        const id = `wc-${nanoid(10)}`;
        const claimNumber = await generateClaimNumber(ctx.user.storeId, tx);
        await tx.insert(schema.warrantyClaims).values({
          id, storeId: ctx.user.storeId, warrantyId: input.warrantyId, claimNumber,
          problemDescription: input.problemDescription, problemCategory: input.problemCategory,
          decision: "pending", technicianName: input.technicianName || null, claimDate: today, status: "open",
        });
        return { id, claimNumber };
      }));
    }),

  // ==================== UPDATE CLAIM ====================
  updateClaim: protectedProcedure.use(requirePermission("maintenanceQa"))
    .input(z.object({
      requestId: operationRequestId.optional(),
      id: z.string(),
      decision: z.enum(["pending", "approved", "rejected", "partial"]).optional(),
      decisionReason: z.string().trim().max(2000).optional(),
      technicianName: z.string().optional(),
      status: z.enum(["in_progress", "closed"]).optional(),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      return db.transaction(async (tx) => withOperation(tx, ctx.user, "warranties.updateClaim", input, async () => {
        // Keep claim/sale locks behind the same per-store lock as repair completion.
        await lockStoreFinance(ctx.user.storeId, tx);
        const [existing] = await tx.select().from(schema.warrantyClaims).where(and(
          eq(schema.warrantyClaims.id, input.id), eq(schema.warrantyClaims.storeId, ctx.user.storeId),
        )).for("update");
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "المطالبة غير موجودة في متجرك" });

        const nextDecision = input.decision || existing.decision;
        const nextReason = input.decisionReason ?? existing.decisionReason;
        const nextStatus = nextDecision === "rejected" ? "closed" : input.status;
        if (nextStatus === "closed") assertWarrantyClaimClosure({
          currentStatus: existing.status, decision: nextDecision, decisionReason: nextReason, resolution: existing.resolution,
        });
        if (["closed", "resolved"].includes(existing.status) && input.decisionReason !== undefined && input.decisionReason !== existing.decisionReason) {
          throw new TRPCError({ code: "CONFLICT", message: "لا يمكن تعديل سبب قرار نهائي موثق" });
        }
        if (input.decision) assertWarrantyClaimDecisionTransition(existing.decision, input.decision);
        if (nextStatus) assertWarrantyClaimStatusTransition(existing.status, nextStatus);
        assertWarrantyClaimResolution({
          currentDecision: existing.decision,
          nextDecision: input.decision,
          nextStatus,
          decisionReason: nextReason || undefined,
        });

        const updates: any = { updatedAt: new Date() };
        if (input.decision) updates.decision = input.decision;
        if (input.decisionReason !== undefined) updates.decisionReason = input.decisionReason;
        if (input.technicianName !== undefined) updates.technicianName = input.technicianName;
        if (nextStatus) {
          updates.status = nextStatus;
          // Keep the original resolution date: profit reports recognise the
          // refund or replacement cost on the day it was resolved, not closed.
          if (nextStatus === "closed" && !existing.resolvedDate) {
            updates.resolvedDate = businessDate();
            if (nextDecision === "rejected") {
              const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
              updates.resolvedByUserId = actor.userId;
              updates.resolvedByEmployeeId = actor.employeeId;
            }
          }
        }

        let maintenanceId: string | null = existing.maintenanceId || null;
        if (input.decision === "approved" && !existing.maintenanceId) {
          const warranty = await loadWarrantyRecord(tx, ctx.user.storeId, existing.warrantyId);
          if (!warranty) throw new TRPCError({ code: "NOT_FOUND", message: "الضمان المرتبط غير موجود في متجرك" });
          // The posted sale, never a name, phone or device match, establishes ownership.
          let customerProfileId: string | null = null;
          if (customerDirectoryEnabled() && warranty.saleId) {
            const [sale] = await tx.select({ id: schema.sales.id, storeId: schema.sales.storeId,
              profile: schema.sales.customerProfileId, name: schema.sales.customerName, phone: schema.sales.customerPhone,
              status: schema.sales.status }).from(schema.sales).where(and(
                eq(schema.sales.storeId, ctx.user.storeId), eq(schema.sales.id, warranty.saleId)
              )).limit(1).for("update");
            if (!sale || sale.storeId !== ctx.user.storeId || sale.id !== warranty.saleId || sale.status !== "posted") {
              throw new TRPCError({ code: "CONFLICT", message: "تعذر التحقق من فاتورة الضمان في المتجر" });
            }
            if (sale.profile) {
              if (normalizeDebtCustomerName(warranty.customerName) !== normalizeDebtCustomerName(sale.name) ||
                  (warranty.customerPhone && normalizeDebtCustomerPhone(warranty.customerPhone) !== normalizeDebtCustomerPhone(sale.phone))) {
                throw new TRPCError({ code: "CONFLICT", message: "هوية الضمان تختلف عن الفاتورة؛ راجع المستندين قبل قبول المطالبة" });
              }
              await lockRepairIdentity(tx, ctx.user.storeId, { customerProfileId: sale.profile, customerName: "" });
              customerProfileId = sale.profile;
            }
          }
          if (customerDirectoryEnabled() && warranty.origin === "maintenance" && warranty.customerProfileId) {
            await lockRepairIdentity(tx, ctx.user.storeId, { customerProfileId: warranty.customerProfileId, customerName: "" });
            customerProfileId = warranty.customerProfileId;
          }
          const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
          maintenanceId = nanoid();
          const today = businessDate();
          await tx.insert(schema.externalMaintenance).values({
            id: maintenanceId, storeId: ctx.user.storeId, customerProfileId, customerName: warranty.customerName,
            customerPhone: warranty.customerPhone || "", deviceModel: warranty.deviceName + (warranty.deviceModel ? ` - ${warranty.deviceModel}` : ""),
            deviceColor: warranty.deviceColor || "", deviceImei: warranty.deviceImei || "",
            issueDescription: `[ضمان: ${warranty.warrantyNumber}] ${existing.problemDescription}`, receivedDate: today,
            technicianName: input.technicianName || existing.technicianName || "",
            notes: `مطالبة ضمان رقم: ${existing.claimNumber}\nنوع الضمان: ${warranty.warrantyType}\nتاريخ انتهاء الضمان: ${warranty.endDate}`,
            status: "received", chargeAmount: 0, laborCost: 0, partsCost: 0,
            receivedByUserId: attribution.userId, receivedByEmployeeId: attribution.employeeId,
          });
          await appendMaintenanceEvent(tx, {
            storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId,
            eventType: "warranty_claim_approved", toStatus: "received",
            metadata: { claimId: existing.id, claimNumber: existing.claimNumber, warrantyId: warranty.id, warrantyNumber: warranty.warrantyNumber, customerProfileId },
            performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId,
          });
          updates.maintenanceId = maintenanceId;
          if (!input.status) {
            assertWarrantyClaimStatusTransition(existing.status, "in_progress");
            updates.status = "in_progress";
          }
        }

        await tx.update(schema.warrantyClaims).set(updates).where(and(
          eq(schema.warrantyClaims.id, input.id), eq(schema.warrantyClaims.storeId, ctx.user.storeId),
        ));
        const finalDecision = updates.decision || existing.decision;
        const finalStatus = updates.status || existing.status;
        if (finalDecision === "approved" && (finalStatus === "resolved" || finalStatus === "closed")) {
          await tx.update(schema.warranties).set({ status: "claimed", updatedAt: new Date() }).where(and(
            eq(schema.warranties.id, existing.warrantyId), eq(schema.warranties.storeId, ctx.user.storeId),
          ));
        }
        return { success: true, maintenanceId };
      }));
    }),

  replacementInventoryOptions: protectedProcedure.use(requirePermission("maintenanceQa")).query(async ({ ctx }) => {
    return db.select({
      id: schema.inventory.id,
      name: schema.inventory.name,
      model: schema.inventory.model,
      imei: schema.inventory.imei,
      productType: schema.inventory.productType,
      availableQuantity: sql<number>`${schema.inventory.quantity} - ${schema.inventory.reservedQuantity}`,
    }).from(schema.inventory).where(and(
      eq(schema.inventory.storeId, ctx.user.storeId),
      eq(schema.inventory.status, "in_stock"),
      eq(schema.inventory.productType, "phone"),
      sql`${schema.inventory.quantity} - ${schema.inventory.reservedQuantity} > 0`,
    )).orderBy(schema.inventory.name).limit(250);
  }),

  resolveClaim: protectedProcedure.use(requirePermission("maintenanceQa")).input(z.object({
    requestId: operationRequestId.optional(),
      id: z.string(),
    resolution: z.enum(["replaced", "refunded"]),
    resolutionNotes: z.string().trim().min(3).max(2000),
    resolutionEvidence: z.string().trim().min(3).max(2000),
    inventoryId: z.string().optional(),
    refundAmount: z.number().int().positive().max(1_000_000_000).optional(),
    refundPaymentMethod: z.enum(["cash", "electronic"]).optional(),
    refundReference: z.string().trim().max(255).optional(),
  }).strict()).mutation(async ({ input, ctx }) => {
    return db.transaction(async (tx) => withOperation(tx, ctx.user, "warranties.resolveClaim", input, async () => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const [claim] = await tx.select().from(schema.warrantyClaims).where(and(
        eq(schema.warrantyClaims.id, input.id), eq(schema.warrantyClaims.storeId, ctx.user.storeId),
      )).for("update");
      if (!claim) throw new TRPCError({ code: "NOT_FOUND", message: "المطالبة غير موجودة في متجرك" });
      if (claim.decision !== "approved" || claim.status !== "in_progress") throw new TRPCError({ code: "CONFLICT", message: "يمكن حل المطالبة المعتمدة قيد العمل فقط" });

      const warranty = await loadWarrantyRecord(tx, ctx.user.storeId, claim.warrantyId);
      if (!warranty) throw new TRPCError({ code: "NOT_FOUND", message: "الضمان المرتبط غير موجود في متجرك" });

      let linkedMaintenance: any = null;
      if (claim.maintenanceId) {
        [linkedMaintenance] = await tx.select().from(schema.externalMaintenance).where(and(
          eq(schema.externalMaintenance.id, claim.maintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId),
        )).limit(1);
        if (linkedMaintenance && linkedMaintenance.status !== "cancelled") {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ألغِ مسار الصيانة المرتبط بسبب موثق قبل اعتماد الاستبدال أو الاسترداد" });
        }
      }

      const actor = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
      const today = businessDate();
      let resolutionInventoryId: string | null = null;
      let refundAmount = 0;
      let refundPaymentMethod: string | null = null;
      let refundReference: string | null = null;
      let cashTransactionId: string | null = null;
      let journalEntryId: string | null = null;
      let costDinar = 0;

      // Both inventory consumption and payouts are financial effective events.
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: today, executor: tx });
      if (input.resolution === "replaced") {
        if (!input.inventoryId) throw new TRPCError({ code: "BAD_REQUEST", message: "اختر صنف الاستبدال من مخزون المتجر" });
        const [item] = await tx.select().from(schema.inventory).where(and(
          eq(schema.inventory.id, input.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId), eq(schema.inventory.status, "in_stock"),
        )).for("update");
        if (!item || item.productType !== "phone") throw new TRPCError({ code: "BAD_REQUEST", message: "صنف الاستبدال غير متاح أو ليس جهاز هاتف" });
        const available = Number(item.quantity || 0) - Number(item.reservedQuantity || 0);
        if (available < 1) throw new TRPCError({ code: "CONFLICT", message: "صنف الاستبدال محجوز أو غير متاح" });
        const newQuantity = Number(item.quantity || 0) - 1;
        await tx.update(schema.inventory).set({ quantity: newQuantity, ...(newQuantity === 0 ? { status: "sold", itemStatus: "sold" } : {}) }).where(and(
          eq(schema.inventory.id, item.id), eq(schema.inventory.storeId, ctx.user.storeId),
        ));
        await postStockWriterMovement(tx, { actor:ctx.user,item,quantityBefore:Number(item.quantity),quantityAfter:newQuantity, movement: {
          id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: item.id,
          movementType: "out", quantity: 1, productName: item.name, productType: item.productType, imei: item.imei || null,
          source: "inventory", destination: "warranty_customer", referenceType: "warranty_replacement", referenceId: claim.id,
          performedBy: ctx.user.name || ctx.user.userId, performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId,
          notes: `استبدال ضمان ${claim.claimNumber}: ${input.resolutionNotes}`, movementDate: today,
        } });
        resolutionInventoryId = item.id;
        costDinar = Math.max(0, Math.round(Number(item.totalCostDinar || item.purchasePriceDinar || 0)));
      } else {
        if (!input.refundAmount || !input.refundPaymentMethod) throw new TRPCError({ code: "BAD_REQUEST", message: "مبلغ وطريقة الاسترداد مطلوبان" });
        if (input.refundPaymentMethod === "electronic" && (!input.refundReference || input.refundReference.length < 3)) throw new TRPCError({ code: "BAD_REQUEST", message: "المرجع الإلكتروني مطلوب" });
        if (!warranty.saleId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ضمان الخدمة لا ينشئ استرداد بيع صوري؛ وثق تسوية الخدمة في مسارها المالي" });
        const { maximumRefund: remainingRefundable } = await loadWarrantyRefundEligibility(tx, ctx.user.storeId, warranty, claim.id);
        if (input.refundAmount > remainingRefundable) throw new TRPCError({ code: "CONFLICT", message: `مبلغ الاسترداد يتجاوز الحد المتبقي ${remainingRefundable.toLocaleString()} د.ع` });

        let cashResult: Awaited<ReturnType<typeof addCashTransaction>> | null = null;
        if (input.refundPaymentMethod === "cash") {
          cashResult = await addCashTransaction({ storeId: ctx.user.storeId, userId: ctx.user.userId, transactionType: "warranty_refund", direction: "out", amountIQD: input.refundAmount, referenceType: "warranty_claim", referenceId: claim.id, description: `استرداد مطالبة ضمان ${claim.claimNumber}`, executor: tx });
          if (!cashResult) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "افتح جلسة القاصة قبل تنفيذ الاسترداد النقدي" });
        }
        const journal = await addJournalEntry({ storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "warranty_refund", description: `استرداد مطالبة ضمان ${claim.claimNumber}`, creditAmountIQD: input.refundAmount, referenceType: "warranty_claim", referenceId: claim.id, relatedParty: warranty.customerName, entryDate: today, executor: tx });
        refundAmount = input.refundAmount;
        refundPaymentMethod = input.refundPaymentMethod;
        refundReference = input.refundReference || null;
        cashTransactionId = cashResult?.id || null;
        journalEntryId = journal.id;
        costDinar = input.refundAmount;
      }

      await tx.update(schema.warrantyClaims).set({
        status: "resolved", resolution: input.resolution, resolutionNotes: input.resolutionNotes,
        resolutionEvidence: input.resolutionEvidence, resolutionInventoryId, refundAmount,
        refundPaymentMethod, refundReference, cashTransactionId, journalEntryId, costDinar,
        resolvedDate: today, resolvedByUserId: actor.userId, resolvedByEmployeeId: actor.employeeId, updatedAt: new Date(),
      }).where(and(eq(schema.warrantyClaims.id, claim.id), eq(schema.warrantyClaims.storeId, ctx.user.storeId)));
      await tx.update(schema.warranties).set({ status: "claimed", updatedAt: new Date() }).where(and(
        eq(schema.warranties.id, warranty.id), eq(schema.warranties.storeId, ctx.user.storeId),
      ));
      if (linkedMaintenance) await appendMaintenanceEvent(tx, {
        storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: linkedMaintenance.id,
        eventType: "warranty_resolved", fromStatus: linkedMaintenance.status, toStatus: linkedMaintenance.status,
        metadata: { claimId: claim.id, resolution: input.resolution, resolutionInventoryId, refundAmount, cashTransactionId, journalEntryId },
        performedByUserId: actor.userId, performedByEmployeeId: actor.employeeId,
      });
      return { success: true, resolution: input.resolution, costDinar, resolutionInventoryId, refundAmount, cashTransactionId, journalEntryId };
    }));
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
    
    const warrantyMap = new Map<string, any>(warrantiesData.map(w => [w.id, w]));
    if (warrantyCoverageEnabled()) {
      for (const id of warrantyIds.filter(id => !warrantyMap.has(id))) {
        const warranty = await loadWarrantyRecord(db, ctx.user.storeId, id);
        if (warranty) warrantyMap.set(id, warranty);
      }
    }

    return claims.map(claim => ({
      ...claim,
      warranty: warrantyMap.get(claim.warrantyId) || null,
    }));
  }),

    // ==================== SYNC MAINTENANCE STATUS → CLAIM ====================
  syncMaintenanceStatus: protectedProcedure.use(requirePermission("maintenanceQa"))
    .input(z.object({ requestId: operationRequestId.optional(),
      claimId: z.string() }).strict())
    .mutation(async ({ input, ctx }) => {
      return db.transaction(async (tx) => withOperation(tx, ctx.user, "warranties.syncMaintenanceStatus", input, async () => {
        // A close and every financially effective repair/claim mutation serialize here.
        await lockStoreFinance(ctx.user.storeId, tx);
        const [claim] = await tx.select().from(schema.warrantyClaims).where(and(
          eq(schema.warrantyClaims.id, input.claimId), eq(schema.warrantyClaims.storeId, ctx.user.storeId),
        )).limit(1).for("update");
        if (!claim?.maintenanceId) throw new TRPCError({ code: "NOT_FOUND", message: "المطالبة غير مرتبطة بطلب صيانة في متجرك" });
        if (["refunded", "replaced"].includes(claim.resolution || "")) return { synced: false, newStatus: claim.status };
        if (claim.decision !== "approved") throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن مزامنة مطالبة لم تُعتمد" });
        const [maint] = await tx.select().from(schema.externalMaintenance).where(and(
          eq(schema.externalMaintenance.id, claim.maintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId),
        )).limit(1).for("update");
        if (!maint) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الصيانة المرتبط غير موجود في متجرك" });

        let newStatus: "in_progress" | "resolved" | "closed" | null = null;
        if (["received", "in_progress", "waiting_for_parts", "awaiting_approval", "qa_pending"].includes(maint.status) && claim.status === "open") newStatus = "in_progress";
        if (maint.status === "completed" && !["resolved", "closed"].includes(claim.status)) newStatus = "resolved";
        if (maint.status === "delivered" && claim.status !== "closed") newStatus = "closed";
        if (!newStatus) return { synced: false, newStatus: claim.status };

        assertWarrantyClaimStatusTransition(claim.status, newStatus);
        const today = businessDate();
        const resolved = newStatus === "resolved" || newStatus === "closed";
        const firstResolution = resolved && !claim.resolvedDate;
        const effectiveDate = maint.completedDate || today;
        if (firstResolution) {
          await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: today, executor: tx });
          if (effectiveDate !== today) await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate, executor: tx });
        }
        await tx.update(schema.warrantyClaims).set({
          status: newStatus,
          // Closing custody is not a second financial recognition. Preserve the
          // original resolution snapshot even when the linked repair changed later.
          ...(firstResolution ? { resolution: "repaired", resolvedDate: effectiveDate, costDinar: (maint.partsCost || 0) + (maint.laborCost || 0) } : {}),
          updatedAt: new Date(),
        }).where(and(eq(schema.warrantyClaims.id, input.claimId), eq(schema.warrantyClaims.storeId, ctx.user.storeId)));
        if (resolved) {
          await tx.update(schema.warranties).set({ status: "claimed", updatedAt: new Date() }).where(and(
            eq(schema.warranties.id, claim.warrantyId), eq(schema.warranties.storeId, ctx.user.storeId),
          ));
        }
        const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId: ctx.user.userId, executor: tx });
        await appendMaintenanceEvent(tx, {
          storeId: ctx.user.storeId, maintenanceType: "external", maintenanceId: maint.id,
          eventType: "warranty_status_synced", fromStatus: maint.status, toStatus: maint.status,
          metadata: { claimId: claim.id, claimStatusFrom: claim.status, claimStatusTo: newStatus },
          performedByUserId: attribution.userId, performedByEmployeeId: attribution.employeeId,
        });
        return { synced: true, newStatus };
      }));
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
      const warranty = await loadWarrantyRecord(db, ctx.user.storeId, claim.warrantyId);

      // Get linked maintenance if exists
      let maintenance = null;
      if (claim.maintenanceId) {
        const [maint] = await db.select().from(schema.externalMaintenance)
          .where(and(eq(schema.externalMaintenance.id, claim.maintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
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
        resolution: schema.warrantyClaims.resolution,
        refundAmount: schema.warrantyClaims.refundAmount,
        resolvedDate: schema.warrantyClaims.resolvedDate,
        problemCategory: schema.warrantyClaims.problemCategory,
        decision: schema.warrantyClaims.decision,
        status: schema.warrantyClaims.status,
        maintenanceId: schema.warrantyClaims.maintenanceId,
      }).from(schema.warrantyClaims)
        .where(eq(schema.warrantyClaims.storeId, ctx.user.storeId));

      // Get maintenance costs for linked claims
      const maintenanceCosts: Record<string, { partsCost: number; laborCost: number; status: string }> = {};
      const claimsWithMaint = claims.filter(c => c.maintenanceId);
      for (const c of claimsWithMaint) {
        if (c.maintenanceId) {
          const [maint] = await db.select({
            partsCost: schema.externalMaintenance.partsCost,
            laborCost: schema.externalMaintenance.laborCost,
            status: schema.externalMaintenance.status,
          }).from(schema.externalMaintenance)
            .where(and(eq(schema.externalMaintenance.id, c.maintenanceId), eq(schema.externalMaintenance.storeId, ctx.user.storeId)));
          if (maint) {
            maintenanceCosts[c.id] = {
              partsCost: maint.partsCost || 0,
              laborCost: maint.laborCost || 0,
              status: maint.status,
            };
          }
        }
      }

      // Build monthly aggregation
      const now = new Date(`${businessDate()}T00:00:00Z`);
      const monthNames = ["\u064a\u0646\u0627\u064a\u0631", "\u0641\u0628\u0631\u0627\u064a\u0631", "\u0645\u0627\u0631\u0633", "\u0623\u0628\u0631\u064a\u0644", "\u0645\u0627\u064a\u0648", "\u064a\u0648\u0646\u064a\u0648", "\u064a\u0648\u0644\u064a\u0648", "\u0623\u063a\u0633\u0637\u0633", "\u0633\u0628\u062a\u0645\u0628\u0631", "\u0623\u0643\u062a\u0648\u0628\u0631", "\u0646\u0648\u0641\u0645\u0628\u0631", "\u062f\u064a\u0633\u0645\u0628\u0631"];
      const monthlyData: Array<{
        month: string; year: number; monthNum: number;
        totalCost: number; partsCost: number; laborCost: number; directCost: number; priorMaintenanceCost: number;
        claimsCount: number; approvedCount: number; rejectedCount: number;
      }> = [];

      for (let i = months - 1; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const yearNum = d.getUTCFullYear();
        const monthNum = d.getUTCMonth();
        const monthPrefix = `${yearNum}-${String(monthNum + 1).padStart(2, "0")}`;
        const monthClaims = claims.filter(c => c.claimDate.startsWith(monthPrefix));
        const costClaims = claims.filter(c => (c.resolvedDate || c.claimDate).startsWith(monthPrefix));
        const costs = costClaims.map(c => calculateWarrantyClaimCost({ directCostDinar: c.costDinar, refundAmount: c.refundAmount, resolution: c.resolution, linkedMaintenanceCost: maintenanceCosts[c.id] }));
        const partsCost = costs.reduce((sum, row) => sum + row.partsCost, 0);
        const laborCost = costs.reduce((sum, row) => sum + row.laborCost, 0);
        const directCosts = costs.reduce((sum, row) => sum + row.directCost, 0);
        const priorMaintenanceCost = costClaims.filter(c => ["refunded", "replaced"].includes(c.resolution || ""))
          .reduce((sum, c) => sum + Number(maintenanceCosts[c.id]?.partsCost || 0) + Number(maintenanceCosts[c.id]?.laborCost || 0), 0);
        monthlyData.push({
          month: monthNames[monthNum], year: yearNum, monthNum: monthNum + 1,
          totalCost: partsCost + laborCost + directCosts, partsCost, laborCost, directCost: directCosts, priorMaintenanceCost,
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
        const costDate = c.resolvedDate || c.claimDate;
        const first = monthlyData[0];
        const firstPrefix = first ? `${first.year}-${String(first.monthNum).padStart(2, "0")}` : "";
        if (costDate.slice(0, 7) < firstPrefix || costDate.slice(0, 7) > businessDate().slice(0, 7)) continue;
        categoryBreakdown[c.problemCategory].totalCost += calculateWarrantyClaimCost({
          directCostDinar: c.costDinar,
          resolution: c.resolution, refundAmount: c.refundAmount,
          linkedMaintenanceCost: maintenanceCosts[c.id],
        }).totalCost;
      }

      const totalPartsCost = monthlyData.reduce((s, m) => s + m.partsCost, 0);
      const totalLaborCost = monthlyData.reduce((s, m) => s + m.laborCost, 0);
      const totalDirectCost = monthlyData.reduce((sum, row) => sum + row.directCost, 0);
      const priorMaintenanceCost = monthlyData.reduce((sum, row) => sum + row.priorMaintenanceCost, 0);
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
          priorMaintenanceCost,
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
      }).from(schema.warranties).where(and(eq(schema.warranties.id, wId), eq(schema.warranties.storeId, ctx.user.storeId)));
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
  extend: protectedProcedure.use(requirePermission("maintenanceQa"))
    .input(z.object({
      warrantyId: z.string(),
      additionalDays: z.number().int().min(1).max(3650),
      reason: z.string().trim().min(5).max(500),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      return db.transaction(async (tx) => {
        // Returns void the same warranty row. Read its current state under a
        // lock so an extension cannot revive a returned/voided/claimed record
        // or overwrite another extension's dates and audit note.
        const [warranty] = await tx.select().from(schema.warranties)
          .where(and(eq(schema.warranties.id, input.warrantyId), eq(schema.warranties.storeId, ctx.user.storeId)))
          .for("update");
        if (!warranty) throw new TRPCError({ code: "NOT_FOUND", message: "الضمان غير موجود في متجرك" });
        if (warranty.status !== "active" || warranty.endDate < businessDate()) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تمديد ضمان منتهٍ أو غير ساري" });
        }

        const newEndDate = addBusinessDays(warranty.endDate, input.additionalDays);
        const newDuration = warranty.durationDays + input.additionalDays;
        await tx.update(schema.warranties).set({
          endDate: newEndDate,
          durationDays: newDuration,
          notes: [warranty.notes, `[تمديد: +${input.additionalDays} يوم - ${input.reason}]`].filter(Boolean).join("\n"),
          updatedAt: new Date(),
        }).where(and(eq(schema.warranties.id, input.warrantyId), eq(schema.warranties.storeId, ctx.user.storeId)));

        return { newEndDate, newDuration };
      });
    }),

  // ==================== PUBLIC VERIFY (via Express route) ====================
  // Public verification is handled by a separate Express endpoint
});
