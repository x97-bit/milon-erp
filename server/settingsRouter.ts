import { getNotificationPreferences } from "./notificationRouter";
import { lowStockThresholdExpression } from "./notificationPolicy";
import { operationRequestId, withOperation } from "./operationReceipt";
import { assertAccountingPeriodOpen, isCanonicalBusinessDate } from "./accountingPeriodGuard";
import { postInventoryMovement } from "./rem24inventoryPosting";
import { rem24InventoryLedger } from "../drizzle/rem24inventory";
import { lockStoreFinance } from "./storeFinanceLock";
import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, sql, and, gte, lte, count, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { businessDate, addBusinessDays } from "../shared/businessDate";
import { STORE_ATTENDANCE_PAYROLL_POLICY_KEY } from "../shared/attendance/storePayrollPolicy";

// ============ SETTINGS & MISC ROUTER ============

export const productCategoriesRouter = router({
  list: protectedProcedure.use(requirePermission("accessoriesView")).query(async ({ ctx }) => {
    return db.select().from(schema.productCategories)
      .where(eq(schema.productCategories.storeId, ctx.user.storeId))
      .orderBy(desc(schema.productCategories.createdAt));
  }),

  listByType: protectedProcedure.use(requirePermission("accessoriesView")).input(z.string()).query(async ({ input, ctx }) => {
    return db.select().from(schema.productCategories).where(and(
      eq(schema.productCategories.type, input),
      eq(schema.productCategories.storeId, ctx.user.storeId),
    ));
  }),

  create: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
    name: z.string(),
    nameAr: z.string().optional(),
    type: z.enum(["accessory", "spare_part", "other"]),
    description: z.string().optional(),
    icon: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    await db.insert(schema.productCategories).values({
      id,
      storeId: ctx.user.storeId,
      name: input.name,
      nameAr: input.nameAr,
      type: input.type,
      description: input.description,
      icon: input.icon,
    });
    return { id };
  }),

  update: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.object({
    id: z.string(),
    data: z.object({
      name: z.string().optional(),
      nameAr: z.string().optional(),
      type: z.enum(["accessory", "spare_part", "other"]).optional(),
      description: z.string().optional(),
      icon: z.string().optional(),
    }),
  })).mutation(async ({ input, ctx }) => {
    await db.update(schema.productCategories).set(input.data).where(and(
      eq(schema.productCategories.id, input.id),
      eq(schema.productCategories.storeId, ctx.user.storeId),
    ));
    return { success: true };
  }),

  delete: protectedProcedure.use(requirePermission("accessoriesManage")).input(z.string()).mutation(async ({ input, ctx }) => {
    await db.delete(schema.productCategories).where(and(
      eq(schema.productCategories.id, input),
      eq(schema.productCategories.storeId, ctx.user.storeId),
    ));
    return { success: true };
  }),
});


// MySQL keys may compare case/accent-insensitively and ignore trailing spaces.
// The persisted policy key remains exact; aliases are reserved, not valid policies.
function isReservedAttendancePayrollPolicyKey(key: string): boolean {
  return key.normalize("NFKD").replace(/\p{M}/gu, "").trim().toLowerCase() === STORE_ATTENDANCE_PAYROLL_POLICY_KEY.toLowerCase();
}

function denyReservedPolicyWrite(): never {
  throw new TRPCError({ code: 'FORBIDDEN', message: 'لا يمكن تعديل سياسة الحضور والرواتب عبر الإعدادات العامة' });
}

export const settingsListRouter = router({
  get: protectedProcedure.use(requirePermission("settingsAccess")).input(z.string()).query(async ({ input, ctx }) => {
    if (isReservedAttendancePayrollPolicyKey(input)) return null;
    const [setting] = await db.select().from(schema.settings).where(and(eq(schema.settings.key, input), eq(schema.settings.storeId, ctx.user.storeId)));
    if (setting && isReservedAttendancePayrollPolicyKey(setting.key)) return null;
    return setting?.value || null;
  }),

  getAll: protectedProcedure.use(requirePermission("settingsAccess")).query(async ({ ctx }) => {
    const allSettings = await db.select().from(schema.settings).where(eq(schema.settings.storeId, ctx.user.storeId));
    const result: Record<string, string> = {};
    for (const s of allSettings) {
      if (isReservedAttendancePayrollPolicyKey(s.key)) continue;
      result[s.key] = s.value || '';
    }
    return result;
  }),

  getStoreSettings: protectedProcedure.use(requirePermission("settingsAccess")).query(async ({ ctx }) => {
    const keys = ['storeNameArabic', 'storeNameEnglish', 'storeLogoUrl', 'storePhone', 'storeEmail', 'storeAddress', 'storeTagline', 'storeNumber'];
    const settings = await db.select().from(schema.settings).where(eq(schema.settings.storeId, ctx.user.storeId));
    const result: Record<string, string> = {
      storeNameArabic: '',
      storeNameEnglish: '',
      storeLogoUrl: '',
      storePhone: '',
      storeEmail: '',
      storeAddress: '',
      storeTagline: '',
      storeNumber: '',
    };
    for (const s of settings) {
      if (keys.includes(s.key)) {
        result[s.key] = s.value || '';
      }
    }
    return result;
  }),

  set: protectedProcedure.use(requirePermission("settingsAccess")).input(z.object({
    key: z.string().max(100),
    value: z.string().max(2000),
  })).mutation(async ({ input, ctx }) => {
    if (isReservedAttendancePayrollPolicyKey(input.key)) denyReservedPolicyWrite();
    const storeId = ctx.user.storeId;
    const [existing] = await db.select().from(schema.settings).where(and(eq(schema.settings.key, input.key), eq(schema.settings.storeId, storeId)));
    if (existing && isReservedAttendancePayrollPolicyKey(existing.key)) denyReservedPolicyWrite();
    
    if (existing) {
      await db.update(schema.settings).set({ value: input.value }).where(and(eq(schema.settings.key, input.key), eq(schema.settings.storeId, storeId)));
    } else {
      await db.insert(schema.settings).values({
        id: nanoid(),
        key: input.key,
        value: input.value,
        storeId,
      });
    }
    
    return { success: true };
  }),

  getMultiple: protectedProcedure.use(requirePermission("settingsAccess")).input(z.object({ keys: z.array(z.string().max(100)).max(50) })).query(async ({ input, ctx }) => {
    const settings = await db.select().from(schema.settings).where(eq(schema.settings.storeId, ctx.user.storeId));
    return settings.filter(s => !isReservedAttendancePayrollPolicyKey(s.key) && input.keys.includes(s.key)).map(s => ({ key: s.key, value: s.value || '' }));
  }),

  setMultiple: protectedProcedure.use(requirePermission("settingsAccess")).input(z.record(z.string().max(100), z.string().max(2000))).mutation(async ({ input, ctx }) => {
    // Reject the entire mixed batch before reading or writing any ordinary key.
    if (Object.keys(input).some(isReservedAttendancePayrollPolicyKey)) denyReservedPolicyWrite();
    const storeId = ctx.user.storeId;
    // Limit number of keys to prevent abuse
    const entries = Object.entries(input);
    if (entries.length > 50) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'عدد الإعدادات كبير جداً (الحد الأقصى 50)' });
    }
    // Database preflight also catches any additional collation alias returned
    // as the real reserved row. Do this for the whole batch, never mid-write.
    if (entries.length > 0) {
      const existingKeys = await db.select({ key: schema.settings.key }).from(schema.settings).where(and(
        eq(schema.settings.storeId, storeId),
        inArray(schema.settings.key, entries.map(([key]) => key)),
      ));
      if (existingKeys.some(s => isReservedAttendancePayrollPolicyKey(s.key))) denyReservedPolicyWrite();
    }
    for (const [key, value] of entries) {
      const [existing] = await db.select().from(schema.settings).where(and(eq(schema.settings.key, key), eq(schema.settings.storeId, storeId)));
      
      if (existing) {
        await db.update(schema.settings).set({ value }).where(and(eq(schema.settings.key, key), eq(schema.settings.storeId, storeId)));
      } else {
        await db.insert(schema.settings).values({
          id: nanoid(),
          key,
          value,
          storeId,
        });
      }
    }
    
    return { success: true };
  }),
});


export const inventoryMovementsRouter = router({
  ledger: protectedProcedure.use(requirePermission("inventoryView")).input(z.object({
    inventoryIdentity: z.string().trim().min(1).max(128),
    limit: z.number().int().min(1).max(200).default(100),
  })).query(async ({input, ctx}) => {
    const entries = await db.select().from(rem24InventoryLedger).where(and(
      eq(rem24InventoryLedger.storeId, ctx.user.storeId),
      eq(rem24InventoryLedger.inventoryIdentity, input.inventoryIdentity),
    )).orderBy(desc(rem24InventoryLedger.createdAt), desc(rem24InventoryLedger.id)).limit(input.limit);
    return {
      coverage: "documented_postings_only" as const,
      historicalOpeningApproved: false as const,
      currency: "IQD" as const,
      entries: entries.map(entry => ({
        id:entry.id, inventoryIdentity:entry.inventoryIdentity, postingId:entry.postingId,
        eventType:entry.eventType, signedDelta:entry.signedDelta, ownershipDelta:entry.ownershipDelta,
        physicalDelta:entry.physicalDelta, reservationDelta:entry.reservationDelta,
        quantityBefore:entry.quantityBefore, quantityAfter:entry.quantityAfter,
        unitCostDinar:entry.unitCostDinar, valuationDeltaDinar:entry.valuationDeltaDinar,
        currency:entry.currency, businessDate:entry.businessDate, reversalOf:entry.reversalOf,
        sourceType:entry.sourceType, sourceDocument:entry.sourceDocument, actorId:entry.actorId,
      })),
    };
  }),

  list: protectedProcedure.use(requirePermission("inventoryView")).input(z.object({
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
    movementType: z.string().optional(),
    inventoryItemId: z.string().optional(),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const filters: any[] = [eq(schema.inventoryMovements.storeId, ctx.user.storeId)];
    if (input?.movementType) filters.push(eq(schema.inventoryMovements.movementType, input.movementType));
    if (input?.inventoryItemId) filters.push(eq(schema.inventoryMovements.inventoryItemId, input.inventoryItemId));
    if (input?.dateFrom) filters.push(gte(schema.inventoryMovements.movementDate, input.dateFrom));
    if (input?.dateTo) filters.push(lte(schema.inventoryMovements.movementDate, input.dateTo));
    
    const movements = await db.select().from(schema.inventoryMovements)
      .where(and(...filters))
      .orderBy(desc(schema.inventoryMovements.createdAt))
      .limit(input?.limit || 50)
      .offset(input?.offset || 0);
    return movements;
  }),

  create: protectedProcedure.use(requirePermission("inventoryManage")).input(z.object({
    inventoryItemId: z.string().min(1),
    requestId: operationRequestId.optional(),
    movementType: z.enum(["in", "out"]),
    quantity: z.number().int().min(1).max(100_000).default(1),
    productName: z.string(),
    productType: z.string().optional(),
    imei: z.string().optional(),
    source: z.string().optional(),
    destination: z.string().optional(),
    referenceType: z.string().optional(),
    referenceId: z.string().optional(),
    notes: z.string().optional(),
    movementDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
  })).mutation(async ({ input, ctx }) => {
    return db.transaction(async tx => withOperation(tx, ctx.user, "inventoryMovements.create", input, async () => {
      await assertAccountingPeriodOpen({storeId: ctx.user.storeId, effectiveDate: input.movementDate, executor: tx});
      if (input.referenceType === "purchase" || input.source === "purchase") throw new TRPCError({code:"BAD_REQUEST", message:"سجّل إيصال المورد من المشتريات فقط"});
      const [item] = await tx.select().from(schema.inventory).where(and(
        eq(schema.inventory.storeId, ctx.user.storeId), eq(schema.inventory.id, input.inventoryItemId),
        sql`NOT EXISTS (SELECT 1 FROM maintenance AS manual_maintenance WHERE manual_maintenance.store_id = ${ctx.user.storeId} AND manual_maintenance.status NOT IN ('completed', 'cancelled') AND (manual_maintenance.inventory_id = ${schema.inventory.id} OR manual_maintenance.purchase_id = ${schema.inventory.purchaseId}))`,
      )).limit(1).for("update");
      if (!item) throw new TRPCError({code:"NOT_FOUND", message:"الصنف غير موجود أو تحت الصيانة"});
      if (item.productType === "phone" || item.imei) throw new TRPCError({code:"BAD_REQUEST", message:"استخدم دورة الأجهزة أو الشطب المعتمد للأجهزة المسلسلة"});
      if (item.status !== "in_stock" || item.itemStatus === "in_maintenance" || item.itemStatus === "needs_maintenance") throw new TRPCError({code:"PRECONDITION_FAILED", message:"الصنف غير متاح للتسوية اليدوية"});
      const before = Number(item.quantity), reserved = Number(item.reservedQuantity ?? 0);
      const after = before + (input.movementType === "out" ? -input.quantity : input.quantity);
      if (!Number.isSafeInteger(before) || before < 0 || !Number.isSafeInteger(reserved) || reserved < 0 || reserved > before || after < reserved || after > 100_000) throw new TRPCError({code:"BAD_REQUEST", message:"الكمية غير كافية أو تتجاوز الرصيد غير المحجوز"});
      await tx.update(schema.inventory).set({quantity:after}).where(and(eq(schema.inventory.id,item.id),eq(schema.inventory.storeId,ctx.user.storeId)));
      const id = await postInventoryMovement(tx, {actor:ctx.user,item,movementType:input.movementType,quantityBefore:before,quantityAfter:after,sourceType:"manual_adjustment",sourceDocument:item.id,source:input.source || "manual_adjustment",destination:input.destination || "inventory",date:input.movementDate,notes:input.notes});
      return {id, success:true, newQuantity:after};
    }));
  }),

  stats: protectedProcedure.use(requirePermission("inventoryView")).query(async ({ ctx }) => {
    const today = businessDate();
    const weekAgo = addBusinessDays(today, -7);
    
    const [totalIn] = await db.select({ count: count() }).from(schema.inventoryMovements)
      .where(and(
        eq(schema.inventoryMovements.storeId, ctx.user.storeId),
        eq(schema.inventoryMovements.movementType, "in"),
        gte(schema.inventoryMovements.movementDate, weekAgo)
      ));
    const [totalOut] = await db.select({ count: count() }).from(schema.inventoryMovements)
      .where(and(
        eq(schema.inventoryMovements.storeId, ctx.user.storeId),
        eq(schema.inventoryMovements.movementType, "out"),
        gte(schema.inventoryMovements.movementDate, weekAgo)
      ));
    
    return {
      weeklyIn: totalIn?.count || 0,
      weeklyOut: totalOut?.count || 0,
    };
  }),
});


export const lowStockAlertsRouter = router({
  list: protectedProcedure.use(requirePermission("inventoryView")).query(async ({ ctx }) => {
    // Use the same per-product override and store fallback as scheduled notifications.
    const prefs = await getNotificationPreferences(ctx.user.storeId);
    const items = await db.select().from(schema.inventory)
      .where(and(
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.status, "in_stock"),
        lte(schema.inventory.quantity, lowStockThresholdExpression(schema.inventory.minQuantity, prefs.lowStockThreshold))
      ))
      .orderBy(schema.inventory.quantity);
    return items;
  }),

  count: protectedProcedure.use(requirePermission("inventoryView")).query(async ({ ctx }) => {
    const prefs = await getNotificationPreferences(ctx.user.storeId);
    const [result] = await db.select({ count: count() }).from(schema.inventory)
      .where(and(
        eq(schema.inventory.storeId, ctx.user.storeId),
        eq(schema.inventory.status, "in_stock"),
        lte(schema.inventory.quantity, lowStockThresholdExpression(schema.inventory.minQuantity, prefs.lowStockThreshold))
      ));
    return result?.count || 0;
  }),
});
