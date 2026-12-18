import { z } from "zod";
import { randomInt } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { signCustomerCapability } from "./publicGameCapability";
import { db } from "./db";
import {
  loyaltySettings,
  loyaltyCustomers,
  pointsTransactions,
  spinLog,
  wheelPrizes,
  raffles,
  sales,
  returns,
  saleItems,
  inventory,
  predictionContests,
  predictionEntries,
} from "../drizzle/schema";
import { eq, and, desc, sql, gte, lte, like, or, count, gt, inArray } from "drizzle-orm";

import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { lockStoreFinance } from "./storeFinanceLock";
import { assertCustomerProfileWritable } from "./customerSaleIdentity";
import { findLoyaltyCustomer, enrollLoyaltyCustomer, adjustLoyaltyPoints,
  legacyLoyaltyOnly, loyaltyAuditIdentity } from "./customerLoyalty";
const identityInput = z.object({ customerProfileId: z.string().trim().min(1).max(64).optional(), phone: z.string().trim().min(1).max(50).optional() })
  .refine(input => !!input.customerProfileId || !!input.phone, { message: "اختر ملف العميل أو حساب الهاتف التاريخي" });

// ===== Auto-Guard: Zero-Loss Validation =====
function validateLoyaltyAction(invoiceProfit: number, actionCost: number, maxLoyaltyCostPct: number) {
  const maxCost = invoiceProfit * maxLoyaltyCostPct;
  if (actionCost > maxCost) {
    return { allowed: false, reason: "يتجاوز الميزانية المسموحة", maxAllowed: maxCost };
  }
  return { allowed: true, maxAllowed: maxCost };
}

// ===== Weighted Random for Spin Wheel =====
function spinWheelRandom(prizes: { id: number; probability: string; nameAr: string; realCost: string; prizeType: string; prizeValue: string | null; inventoryId?: string | null; color?: string | null }[]) {
  const random = Math.random();
  let cumulative = 0;
  for (const prize of prizes) {
    cumulative += parseFloat(prize.probability);
    if (random <= cumulative) return prize;
  }
  return prizes[0]; // fallback
}

function affectedRows(result: unknown): number {
  return Number((Array.isArray(result) ? (result as any)[0]?.affectedRows : (result as any)?.affectedRows) ?? 0);
}

function isDuplicateKey(error: unknown): boolean {
  let candidate: any = error;
  for (let depth = 0; depth < 3 && candidate; depth++, candidate = candidate.cause) {
    if (candidate.code === "ER_DUP_ENTRY" || candidate.errno === 1062) return true;
  }
  return false;
}

type LoyaltySettingsValues = Omit<typeof loyaltySettings.$inferInsert, "id" | "storeId" | "userId">;

async function createLoyaltySettings(params: {
  storeId: string;
  userId: string;
  values: LoyaltySettingsValues;
  onExisting?: Partial<LoyaltySettingsValues>;
}): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      // Production cannot convert the legacy PK to AUTO_INCREMENT. Keep id=1
      // intact and allocate a new positive signed INT for each later owner.
      await db.insert(loyaltySettings).values({
        id: randomInt(2, 2_147_483_647),
        storeId: params.storeId,
        userId: params.userId,
        ...params.values,
      });
      return;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      // A duplicate can be the (store,user) index OR a collision of random
      // IDs. Never use ON DUPLICATE KEY UPDATE: an ID collision would update
      // another store's row. Re-check ownership before any update.
      const [existing] = await db.select({ id: loyaltySettings.id }).from(loyaltySettings)
        .where(and(eq(loyaltySettings.storeId, params.storeId), eq(loyaltySettings.userId, params.userId)))
        .limit(1);
      if (existing) {
        if (params.onExisting && Object.keys(params.onExisting).length > 0) {
          await db.update(loyaltySettings).set(params.onExisting)
            .where(and(eq(loyaltySettings.id, existing.id), eq(loyaltySettings.storeId, params.storeId), eq(loyaltySettings.userId, params.userId)));
        }
        return;
      }
    }
  }
  throw new TRPCError({ code: "CONFLICT", message: "تعذر تخصيص إعدادات الولاء الآن؛ أعد المحاولة" });
}

export const loyaltyRouter = router({
  // ============ SETTINGS ============
  settings: router({
    get: protectedProcedure.use(requirePermission("loyaltyView")).query(async ({ ctx }) => {
      const [settings] = await db.select().from(loyaltySettings)
        .where(and(
          eq(loyaltySettings.userId, ctx.user.userId),
          eq(loyaltySettings.storeId, ctx.user.storeId)
        ))
        .limit(1);
      
      if (!settings) {
        await createLoyaltySettings({ storeId: ctx.user.storeId, userId: ctx.user.userId, values: {
          pointsPer1000Iqd: 1,
          pointsFor1000Discount: 8,
          maxDiscountPct: "0.0300",
          minInvoiceForSpin: 25000,
          raffleBudgetPct: "0.0500",
          maxLoyaltyCostPct: "0.4000",
          isActive: true,
        } });
        
        const [newSettings] = await db.select().from(loyaltySettings)
          .where(and(
            eq(loyaltySettings.userId, ctx.user.userId),
            eq(loyaltySettings.storeId, ctx.user.storeId)
          ))
          .limit(1);
        return newSettings;
      }
      return settings;
    }),

    update: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(z.object({
        pointsPer1000Iqd: z.number().min(1).optional(),
        pointsFor1000Discount: z.number().min(1).optional(),
        maxDiscountPct: z.number().min(0.01).max(0.50).optional(),
        minInvoiceForSpin: z.number().min(1000).optional(),
        raffleBudgetPct: z.number().min(0.01).max(0.20).optional(),
        maxLoyaltyCostPct: z.number().min(0.10).max(0.60).optional(),
        isActive: z.boolean().optional(),
        gameEnabled: z.boolean().optional(),
        gameDisabledMessage: z.string().optional(),
        spinLimitPerDay: z.number().min(0).max(10).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        // Check if settings exist
        const [existing] = await db.select().from(loyaltySettings)
          .where(and(
            eq(loyaltySettings.userId, ctx.user.userId),
            eq(loyaltySettings.storeId, ctx.user.storeId)
          ))
          .limit(1);

        const updateData: any = {};
        if (input.pointsPer1000Iqd !== undefined) updateData.pointsPer1000Iqd = input.pointsPer1000Iqd;
        if (input.pointsFor1000Discount !== undefined) updateData.pointsFor1000Discount = input.pointsFor1000Discount;
        if (input.maxDiscountPct !== undefined) updateData.maxDiscountPct = input.maxDiscountPct.toFixed(4);
        if (input.minInvoiceForSpin !== undefined) updateData.minInvoiceForSpin = input.minInvoiceForSpin;
        if (input.raffleBudgetPct !== undefined) updateData.raffleBudgetPct = input.raffleBudgetPct.toFixed(4);
        if (input.maxLoyaltyCostPct !== undefined) updateData.maxLoyaltyCostPct = input.maxLoyaltyCostPct.toFixed(4);
        if (input.isActive !== undefined) updateData.isActive = input.isActive;
        if (input.gameEnabled !== undefined) {
          updateData.gameEnabled = input.gameEnabled;
          // When game is disabled, invalidate the token
          if (!input.gameEnabled) {
            updateData.gameToken = null;
          }
        }
        if (input.gameDisabledMessage !== undefined) updateData.gameDisabledMessage = input.gameDisabledMessage;
        if (input.spinLimitPerDay !== undefined) updateData.spinLimitPerDay = input.spinLimitPerDay;

        if (existing && Object.keys(updateData).length > 0) {
          await db.update(loyaltySettings).set(updateData)
            .where(and(
              eq(loyaltySettings.userId, ctx.user.userId),
              eq(loyaltySettings.storeId, ctx.user.storeId)
            ));
        } else if (!existing) {
          await createLoyaltySettings({
            storeId: ctx.user.storeId,
            userId: ctx.user.userId,
            values: updateData,
            onExisting: updateData,
          });
        }
        return { success: true };
      }),

    // Generate a new game link token
    generateGameLink: protectedProcedure.use(requirePermission("gamesManage")).mutation(async ({ ctx }) => {
      const crypto = await import("crypto");
      const token = crypto.randomBytes(16).toString("hex"); // 32-char hex token

      // Check if settings exist
      const [existing] = await db.select().from(loyaltySettings)
        .where(and(
          eq(loyaltySettings.userId, ctx.user.userId),
          eq(loyaltySettings.storeId, ctx.user.storeId)
        ))
        .limit(1);

      if (existing) {
        await db.update(loyaltySettings).set({
          gameToken: token,
          gameEnabled: true,
        }).where(and(
          eq(loyaltySettings.userId, ctx.user.userId),
          eq(loyaltySettings.storeId, ctx.user.storeId)
        ));
      } else {
        await createLoyaltySettings({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          values: { gameToken: token, gameEnabled: true },
          onExisting: { gameToken: token, gameEnabled: true },
        });
      }

      return { success: true, token };
    }),

    // Get current game link info
    getGameLink: protectedProcedure.use(requirePermission("gamesView")).query(async ({ ctx }) => {
      const [settings] = await db.select({
        gameToken: loyaltySettings.gameToken,
        gameEnabled: loyaltySettings.gameEnabled,
      }).from(loyaltySettings)
        .where(and(
          eq(loyaltySettings.userId, ctx.user.userId),
          eq(loyaltySettings.storeId, ctx.user.storeId)
        ))
        .limit(1);

      return {
        token: settings?.gameToken || null,
        active: settings?.gameEnabled || false,
      };
    }),
    // TEN-05: issue a play link bound to ONE existing loyalty customer of this store.
    // The capability is an HMAC over (store, phone, expiry); it cannot be reused for another
    // phone or another store, and the store token alone no longer identifies a customer
    // once PUBLIC_GAME_REQUIRE_CUSTOMER_CAPABILITY=1.
    issueCustomerLink: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({
        phone: z.string().trim().min(7).max(24).transform((value) => value.replace(/[\s()-]/g, "")).refine((value) => /^\+?\d{7,15}$/.test(value), { message: "رقم الهاتف غير صالح" }),
        ttlHours: z.number().int().min(1).max(720).default(168),
      }))
      .mutation(async ({ input, ctx }) => {
        const [settings] = await db.select({ gameToken: loyaltySettings.gameToken, gameEnabled: loyaltySettings.gameEnabled })
          .from(loyaltySettings)
          .where(and(eq(loyaltySettings.userId, ctx.user.userId), eq(loyaltySettings.storeId, ctx.user.storeId)))
          .limit(1);
        if (!settings?.gameToken || !settings.gameEnabled) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "فعّل رابط اللعبة أولاً" });
        }
        const [customer] = await db.select({ id: loyaltyCustomers.id }).from(loyaltyCustomers)
          .where(and(eq(loyaltyCustomers.storeId, ctx.user.storeId), eq(loyaltyCustomers.phone, input.phone), legacyLoyaltyOnly()))
          .limit(1);
        if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "الزبون غير موجود في متجرك" });
        const capability = signCustomerCapability({ storeId: ctx.user.storeId, phone: input.phone, ttlMs: input.ttlHours * 3_600_000 });
        return { success: true, token: settings.gameToken, capability, expiresInHours: input.ttlHours };
      }),
  }),
  // ============ CUSTOMERS ============
  customers: router({
    list: protectedProcedure.use(requirePermission("loyaltyView")).query(async ({ ctx }) => {
      const customers = await db.select().from(loyaltyCustomers)
        .where(and(eq(loyaltyCustomers.userId, ctx.user.userId), eq(loyaltyCustomers.storeId, ctx.user.storeId))).orderBy(desc(loyaltyCustomers.totalPoints)).limit(500);
      if (!customers.length) return [];
      const profileColumn = customerDirectoryEnabled() ? sales.customerProfileId : sql<string | null>`NULL`;
      const salesData = await db.select({ customerProfileId: profileColumn, customerPhone: sales.customerPhone,
        purchaseCount: count(), totalSpent: sql<number>`COALESCE(SUM(${sales.totalPriceDinar}), 0)` })
        .from(sales).where(and(eq(sales.storeId, ctx.user.storeId), eq(sales.status, "posted")))
        .groupBy(profileColumn, sales.customerPhone);
      const refundData = await db.select({ customerProfileId: profileColumn, customerPhone: sales.customerPhone,
        refunded: sql<number>`COALESCE(SUM(${returns.refundAmountDinar}), 0)` })
        .from(returns).innerJoin(sales, and(eq(sales.id, returns.saleId), eq(sales.storeId, returns.storeId)))
        .where(and(eq(returns.storeId, ctx.user.storeId), eq(returns.status, "completed"), eq(sales.status, "posted")))
        .groupBy(profileColumn, sales.customerPhone);
      const key = (row: { customerProfileId?: string | null; customerPhone?: string | null }) =>
        row.customerProfileId ? `profile:${row.customerProfileId}` : `legacy:${row.customerPhone || ""}`;
      const totals = new Map<string, { purchaseCount: number; totalSpent: number }>();
      for (const row of salesData) {
        const prior = totals.get(key(row)) || { purchaseCount: 0, totalSpent: 0 };
        prior.purchaseCount += Number(row.purchaseCount); prior.totalSpent += Number(row.totalSpent);
        totals.set(key(row), prior);
      }
      for (const row of refundData) {
        const total = totals.get(key(row)); if (total) total.totalSpent -= Number(row.refunded);
      }
      const profileIds = customers.map(row => row.customerProfileId).filter((id): id is string => !!id);
      const profiles = customerDirectoryEnabled() && profileIds.length ? await db.select().from(storeCustomers)
        .where(and(eq(storeCustomers.storeId, ctx.user.storeId), inArray(storeCustomers.id, profileIds))) : [];
      return customers.map(customer => ({ ...customer,
        identityKind: customer.customerProfileId ? "profile" as const : "legacy_phone" as const,
        publicCode: profiles.find(profile => profile.id === customer.customerProfileId)?.publicCode || null,
        profileNote: profiles.find(profile => profile.id === customer.customerProfileId)?.note || null,
        purchaseCount: totals.get(key({ customerProfileId: customer.customerProfileId, customerPhone: customer.phone }))?.purchaseCount || 0,
        totalSpent: Math.max(0, totals.get(key({ customerProfileId: customer.customerProfileId, customerPhone: customer.phone }))?.totalSpent || 0),
      }));
    }),
    search: protectedProcedure.use(requirePermission("loyaltyView")).input(identityInput)
      .query(({ input, ctx }) => findLoyaltyCustomer(db, ctx.user.storeId, input, false, ctx.user.userId)),
    getOrCreate: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(identityInput.safeExtend({ name: z.string().trim().max(255).optional() }))
      .mutation(({ input, ctx }) => db.transaction(async tx => {
        await lockStoreFinance(ctx.user.storeId, tx);
        return enrollLoyaltyCustomer(tx, { storeId: ctx.user.storeId, userId: ctx.user.userId }, input, true);
      })),
    addPoints: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(identityInput.safeExtend({ points: z.number().int().min(1).max(2_147_483_647), reason: z.string().trim().max(500).optional() }))
      .mutation(({ input, ctx }) => db.transaction(async tx => {
        await lockStoreFinance(ctx.user.storeId, tx);
        return adjustLoyaltyPoints(tx, { storeId: ctx.user.storeId, userId: ctx.user.userId }, input, input.points, false, input.reason);
      })),
    deductPoints: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(identityInput.safeExtend({ points: z.number().int().min(1).max(2_147_483_647), reason: z.string().trim().max(500).optional() }))
      .mutation(({ input, ctx }) => db.transaction(async tx => {
        await lockStoreFinance(ctx.user.storeId, tx);
        return adjustLoyaltyPoints(tx, { storeId: ctx.user.storeId, userId: ctx.user.userId }, input, input.points, true, input.reason);
      })),
    history: protectedProcedure.use(requirePermission("loyaltyView")).input(identityInput)
      .query(async ({ input, ctx }) => {
        // Legacy audit remains readable even if its old balance row is absent.
        // Profile lookup must never fall back to that historical phone audit.
        if (input.customerProfileId && !await findLoyaltyCustomer(db, ctx.user.storeId, input, false, ctx.user.userId)) return [];
        return db.select().from(pointsTransactions).where(and(eq(pointsTransactions.storeId, ctx.user.storeId), eq(pointsTransactions.userId, ctx.user.userId),
          input.customerProfileId ? eq(pointsTransactions.customerProfileId, input.customerProfileId)
            : and(eq(pointsTransactions.customerPhone, input.phone!), legacyLoyaltyOnly(pointsTransactions.customerProfileId))))
          .orderBy(desc(pointsTransactions.createdAt)).limit(50);
      }),
  }),

  // ============ POINTS OPERATIONS (used during sales) ============
  points: router({
    // Calculate how many points a customer earns from an invoice
    calculate: protectedProcedure.use(requirePermission("loyaltyView"))
      .input(z.object({ invoiceTotal: z.number() }))
      .query(async ({ input, ctx }) => {
        const [settings] = await db.select().from(loyaltySettings)
          .where(and(
            eq(loyaltySettings.userId, ctx.user.userId),
            eq(loyaltySettings.storeId, ctx.user.storeId)
          ))
          .limit(1);

        if (!settings || !settings.isActive) return { points: 0, active: false };

        const points = Math.floor((input.invoiceTotal / 1000) * settings.pointsPer1000Iqd);
        return { points, active: true };
      }),

    // Calculate max discount allowed for an invoice
    calculateDiscount: protectedProcedure.use(requirePermission("loyaltyView"))
      .input(z.object({
        customerPhone: z.string().optional(),
        customerProfileId: z.string().trim().min(1).max(64).optional(),
        invoiceTotal: z.number(),
        invoiceProfit: z.number(),
      }))
      .query(async ({ input, ctx }) => {
        const [settings] = await db.select().from(loyaltySettings)
          .where(and(
            eq(loyaltySettings.userId, ctx.user.userId),
            eq(loyaltySettings.storeId, ctx.user.storeId)
          ))
          .limit(1);

        if (!settings || !settings.isActive) return { maxDiscount: 0, customerPoints: 0, active: false };

        const customer = await findLoyaltyCustomer(db, ctx.user.storeId, {
          customerProfileId: input.customerProfileId, phone: input.customerPhone,
        }, false, ctx.user.userId);

        if (!customer) return { maxDiscount: 0, customerPoints: 0, active: true };

        // Max by invoice percentage
        const maxByInvoice = input.invoiceTotal * parseFloat(settings.maxDiscountPct);
        // Max by customer points
        const maxByPoints = (customer.totalPoints / settings.pointsFor1000Discount) * 1000;
        // Max by profit (Auto-Guard)
        const maxByProfit = input.invoiceProfit * parseFloat(settings.maxLoyaltyCostPct);

        const maxDiscount = Math.min(maxByInvoice, maxByPoints, maxByProfit);

        return {
          maxDiscount: Math.floor(maxDiscount),
          customerPoints: customer.totalPoints,
          maxByInvoice: Math.floor(maxByInvoice),
          maxByPoints: Math.floor(maxByPoints),
          maxByProfit: Math.floor(maxByProfit),
          active: true,
        };
      }),

    // TEN-07: the legacy `award` route was retired. It accepted a caller-supplied invoice id
    // and total, so it could credit points for a foreign, missing or already-awarded invoice.
    // Purchase points are posted only by the sale flow (salesRouter), from the owned posted sale.
    // Use points as discount
    useDiscount: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(z.object({
        customerPhone: z.string().optional(),
        customerProfileId: z.string().trim().min(1).max(64).optional(),
        invoiceId: z.string(),
        discountAmount: z.number().min(1),
        invoiceTotal: z.number(),
        invoiceProfit: z.number(),
      }))
      .mutation(async ({ input, ctx }) => db.transaction(async tx => {
        assertCustomerProfileWritable(input);
        await lockStoreFinance(ctx.user.storeId, tx);
        const [settings] = await tx.select().from(loyaltySettings)
          .where(and(
            eq(loyaltySettings.userId, ctx.user.userId),
            eq(loyaltySettings.storeId, ctx.user.storeId)
          ))
          .limit(1);

        if (!settings || !settings.isActive) throw new Error("نظام الولاء غير مفعل");

        const customer = await findLoyaltyCustomer(tx, ctx.user.storeId, {
          customerProfileId: input.customerProfileId, phone: input.customerPhone,
        }, true, ctx.user.userId);

        if (!customer) throw new Error("الزبون غير موجود");

        // Validate: Auto-Guard check
        const maxByInvoice = input.invoiceTotal * parseFloat(settings.maxDiscountPct);
        const maxByPoints = (customer.totalPoints / settings.pointsFor1000Discount) * 1000;
        const maxByProfit = input.invoiceProfit * parseFloat(settings.maxLoyaltyCostPct);
        const maxDiscount = Math.min(maxByInvoice, maxByPoints, maxByProfit);

        if (input.discountAmount > maxDiscount) {
          throw new Error(`الخصم يتجاوز الحد المسموح (${Math.floor(maxDiscount).toLocaleString()} IQD)`);
        }

        // Calculate points to deduct
        const pointsToDeduct = Math.ceil((input.discountAmount / 1000) * settings.pointsFor1000Discount);

        if (pointsToDeduct > customer.totalPoints) {
          throw new Error("رصيد النقاط غير كافي");
        }

        // Deduct points
        const newTotal = customer.totalPoints - pointsToDeduct;
        await tx.update(loyaltyCustomers)
          .set({ totalPoints: newTotal })
          .where(eq(loyaltyCustomers.id, customer.id));

        // Log transaction
        await tx.insert(pointsTransactions).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          ...loyaltyAuditIdentity(customer),
          invoiceId: input.invoiceId,
          pointsAdded: 0,
          pointsDeducted: pointsToDeduct,
          reason: "discount_used",
          notes: `خصم ${input.discountAmount.toLocaleString()} IQD من فاتورة`,
        });

        return { success: true, pointsDeducted: pointsToDeduct, newTotal };
      })),
  }),

  // ============ SPIN WHEEL ============
  wheel: router({
    // Get available inventory items for prize selection
    // Mirrors inventory.listAvailable logic: phones use status-based tracking, non-phones require quantity > 0
    inventoryForPrizes: protectedProcedure.use(requirePermission("gamesView")).query(async ({ ctx }) => {
      const items = await db.select().from(inventory)
        .where(and(
          eq(inventory.storeId, ctx.user.storeId),
          eq(inventory.status, "in_stock")
        ))
        .orderBy(desc(inventory.createdAt));
      // Filter: phones only need status=in_stock, non-phones also need quantity > 0
      return items.filter(item => {
        if (item.productType !== "phone" && (item.quantity || 0) <= 0) return false;
        return true;
      });
    }),

    // Get active prizes
    prizes: protectedProcedure.use(requirePermission("gamesView")).query(async ({ ctx }) => {
      return db.select().from(wheelPrizes)
        .where(and(
          eq(wheelPrizes.userId, ctx.user.userId),
          eq(wheelPrizes.storeId, ctx.user.storeId),
        ))
        .orderBy(desc(wheelPrizes.isActive));
    }),

    // Add a prize
    addPrize: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({
        name: z.string(),
        nameAr: z.string(),
        realCost: z.number().min(0),
        probability: z.number().min(0).max(1),
        prizeType: z.enum(["nothing", "bonus_points", "discount_next", "discount_fixed", "free_item", "inventory_item"]),
        prizeValue: z.string().nullable().default("").transform(v => v ?? ""),
        inventoryId: z.string().optional(),
        color: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const inventoryId = input.inventoryId?.trim() || null;
        if (input.prizeType === "inventory_item" && !inventoryId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "يجب اختيار عنصر مخزون لجائزة المخزون" });
        }
        if (inventoryId) {
          const [inventoryItem] = await db.select({ id: inventory.id }).from(inventory)
            .where(and(
              eq(inventory.id, inventoryId),
              eq(inventory.storeId, ctx.user.storeId),
            ))
            .limit(1);
          if (!inventoryItem) {
            throw new TRPCError({ code: "NOT_FOUND", message: "عنصر جائزة المخزون غير موجود في متجرك" });
          }
        }

        await db.insert(wheelPrizes).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          name: input.name,
          nameAr: input.nameAr,
          realCost: input.realCost.toFixed(4),
          probability: input.probability.toFixed(4),
          prizeType: input.prizeType,
          prizeValue: input.prizeValue || null,
          inventoryId,
          color: input.color || "#3b82f6",
          isActive: true,
        });
        return { success: true };
      }),

    // Update a prize
    updatePrize: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({
        id: z.number(),
        name: z.string().optional(),
        nameAr: z.string().optional(),
        realCost: z.number().min(0).optional(),
        probability: z.number().min(0).max(1).optional(),
        prizeType: z.enum(["nothing", "bonus_points", "discount_next", "discount_fixed", "free_item", "inventory_item"]).optional(),
        prizeValue: z.string().nullable().optional().transform(v => v ?? ""),
        inventoryId: z.string().optional(),
        color: z.string().optional(),
        isActive: z.boolean().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const [existingPrize] = await db.select({
          prizeType: wheelPrizes.prizeType,
          inventoryId: wheelPrizes.inventoryId,
        }).from(wheelPrizes)
          .where(and(
            eq(wheelPrizes.id, input.id),
            eq(wheelPrizes.userId, ctx.user.userId),
            eq(wheelPrizes.storeId, ctx.user.storeId),
          ))
          .limit(1);
        if (!existingPrize) {
          throw new TRPCError({ code: "NOT_FOUND", message: "الجائزة غير موجودة في متجرك" });
        }

        const prizeType = input.prizeType ?? existingPrize.prizeType;
        const inventoryId = prizeType === "inventory_item"
          ? (input.inventoryId !== undefined ? input.inventoryId.trim() || null : existingPrize.inventoryId)
          : null;
        if (prizeType === "inventory_item" && !inventoryId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "يجب اختيار عنصر مخزون لجائزة المخزون" });
        }
        if (inventoryId) {
          const [inventoryItem] = await db.select({ id: inventory.id }).from(inventory)
            .where(and(
              eq(inventory.id, inventoryId),
              eq(inventory.storeId, ctx.user.storeId),
            ))
            .limit(1);
          if (!inventoryItem) {
            throw new TRPCError({ code: "NOT_FOUND", message: "عنصر جائزة المخزون غير موجود في متجرك" });
          }
        }

        const updateData: any = {};
        if (input.name !== undefined) updateData.name = input.name;
        if (input.nameAr !== undefined) updateData.nameAr = input.nameAr;
        if (input.realCost !== undefined) updateData.realCost = input.realCost.toFixed(4);
        if (input.probability !== undefined) updateData.probability = input.probability.toFixed(4);
        if (input.prizeType !== undefined) updateData.prizeType = input.prizeType;
        if (input.prizeValue !== undefined) updateData.prizeValue = input.prizeValue;
        if (input.inventoryId !== undefined || input.prizeType !== undefined) updateData.inventoryId = inventoryId;
        if (input.color !== undefined) updateData.color = input.color;
        if (input.isActive !== undefined) updateData.isActive = input.isActive;

        await db.update(wheelPrizes).set(updateData)
          .where(and(
            eq(wheelPrizes.id, input.id),
            eq(wheelPrizes.userId, ctx.user.userId),
            eq(wheelPrizes.storeId, ctx.user.storeId)
          ));
        return { success: true };
      }),

    // Delete a prize
    deletePrize: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => {
        await db.delete(wheelPrizes)
          .where(and(
            eq(wheelPrizes.id, input.id),
            eq(wheelPrizes.userId, ctx.user.userId),
            eq(wheelPrizes.storeId, ctx.user.storeId)
          ));
        return { success: true };
      }),

    // Spin the wheel (server-side random)
    spin: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({
        // Legacy client fields remain accepted for compatibility but are never
        // used for financial or customer authority.
        customerPhone: z.string().optional(),
        invoiceId: z.string(),
        invoiceTotal: z.number().optional(),
        invoiceProfit: z.number().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        return db.transaction(async (tx) => {
          // The sale row is the per-invoice mutex. spin_log lacks a unique
          // (store_id, invoice_id) constraint, so this lock plus the existing
          // row guard serializes application-level duplicate-spin attempts.
          // Migration follow-up: add a unique (store_id, invoice_id) index to
          // spin_log as a database-enforced backstop for non-router writers.
          const [settings] = await tx.select().from(loyaltySettings)
            .where(and(
              eq(loyaltySettings.userId, ctx.user.userId),
              eq(loyaltySettings.storeId, ctx.user.storeId),
            ))
            .limit(1);
          if (!settings || !settings.isActive) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "نظام الولاء غير مفعل" });
          }

          const [sale] = await tx.select().from(sales)
            .where(and(
              eq(sales.id, input.invoiceId),
              eq(sales.storeId, ctx.user.storeId),
            ))
            .limit(1)
            .for("update");
          if (!sale) {
            throw new TRPCError({ code: "NOT_FOUND", message: "الفاتورة غير موجودة في متجرك" });
          }
          if (sale.status !== "posted") {
            throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تدوير عجلة فاتورة ملغاة" });
          }
          if (sale.customerProfileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "عجلة الجوائز الهاتفية لا تدعم ملفات العملاء؛ نقاط الشراء متاحة للملف" });
          if (!sale.customerPhone) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "الفاتورة غير مرتبطة بعميل" });
          }
          if (input.customerPhone !== undefined && input.customerPhone !== sale.customerPhone) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "بيانات العميل لا تطابق الفاتورة" });
          }
          const customerPhone = sale.customerPhone;

          // Lock the customer profile as the per-customer daily-limit mutex.
          const [customer] = await tx.select().from(loyaltyCustomers)
            .where(and(
              eq(loyaltyCustomers.userId, ctx.user.userId),
              eq(loyaltyCustomers.storeId, ctx.user.storeId),
              eq(loyaltyCustomers.phone, customerPhone),
              legacyLoyaltyOnly(),
            ))
            .limit(1)
            .for("update");
          if (!customer) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "العميل غير مسجل في برنامج الولاء لهذه الفاتورة" });
          }

          const invoiceItems = await tx.select().from(saleItems)
            .where(and(
              eq(saleItems.saleId, sale.id),
              eq(saleItems.storeId, ctx.user.storeId),
            ));
          if (invoiceItems.length === 0) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "الفاتورة لا تحتوي على أصناف صالحة" });
          }

          // Sale item prices and purchase costs are immutable per-unit
          // snapshots. Derive all financial limits here, never from input.
          const itemSubtotal = invoiceItems.reduce(
            (sum, item) => sum + (item.priceDinar || 0) * Math.max(0, item.quantity || 0),
            0,
          );
          const invoiceTotal = Math.max(0, itemSubtotal - (sale.discountAmount || 0));
          const invoiceCost = invoiceItems.reduce(
            (sum, item) => sum + (item.purchaseCostDinar || 0) * Math.max(0, item.quantity || 0),
            0,
          );
          const invoiceProfit = invoiceTotal - invoiceCost;
          if (invoiceTotal < settings.minInvoiceForSpin) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `الفاتورة أقل من الحد الأدنى (${settings.minInvoiceForSpin.toLocaleString()} IQD)`,
            });
          }

          const [previousSpin] = await tx.select({ id: spinLog.id }).from(spinLog)
            .where(and(
              eq(spinLog.storeId, ctx.user.storeId),
              eq(spinLog.invoiceId, sale.id),
            ))
            .limit(1)
            .for("update");
          if (previousSpin) {
            throw new TRPCError({ code: "CONFLICT", message: "تم تدوير عجلة هذه الفاتورة مسبقاً" });
          }

          const dayStart = new Date();
          dayStart.setHours(0, 0, 0, 0);
          const [dailySpins] = await tx.select({ total: count() }).from(spinLog)
            .where(and(
              eq(spinLog.storeId, ctx.user.storeId),
              eq(spinLog.customerPhone, customerPhone),
              gte(spinLog.createdAt, dayStart),
            ));
          if (settings.spinLimitPerDay > 0 && Number(dailySpins?.total || 0) >= settings.spinLimitPerDay) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "تم الوصول إلى الحد اليومي لتدوير العجلة" });
          }

          const allActivePrizes = await tx.select().from(wheelPrizes)
            .where(and(
              eq(wheelPrizes.userId, ctx.user.userId),
              eq(wheelPrizes.storeId, ctx.user.storeId),
              eq(wheelPrizes.isActive, true),
            ));
          const inventoryPrizeIds = allActivePrizes
            .filter((prize) => prize.prizeType === "inventory_item" && prize.inventoryId)
            .map((prize) => prize.inventoryId!);
          const lockedStockItems = inventoryPrizeIds.length > 0
            ? await tx.select({
              id: inventory.id,
              quantity: inventory.quantity,
              status: inventory.status,
              productType: inventory.productType,
            }).from(inventory)
              .where(and(
                eq(inventory.storeId, ctx.user.storeId),
                inArray(inventory.id, inventoryPrizeIds),
              ))
              .for("update")
            : [];
          const stockMap = new Map(lockedStockItems.map((item) => [item.id, item]));
          const prizes = allActivePrizes.filter((prize) => {
            if (prize.prizeType !== "inventory_item" || !prize.inventoryId) return true;
            const stock = stockMap.get(prize.inventoryId);
            return Boolean(stock && stock.status === "in_stock" && (stock.productType === "phone" || stock.quantity > 0));
          });
          if (prizes.length === 0) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "لا توجد جوائز مفعلة في العجلة" });
          }

          const winner = spinWheelRandom(prizes);
          const guard = validateLoyaltyAction(
            invoiceProfit,
            parseFloat(winner.realCost),
            parseFloat(settings.maxLoyaltyCostPct),
          );
          const finalPrize = guard.allowed
            ? winner
            : prizes.find((prize) => prize.prizeType === "nothing")
              || { ...winner, nameAr: "حظ أوفر", realCost: "0", prizeType: "nothing", prizeValue: null, inventoryId: null };

          if (finalPrize.prizeType === "inventory_item" && finalPrize.inventoryId) {
            const stock = stockMap.get(finalPrize.inventoryId);
            if (!stock || stock.status !== "in_stock" || (stock.productType !== "phone" && stock.quantity <= 0)) {
              throw new TRPCError({ code: "CONFLICT", message: "جائزة المخزون لم تعد متاحة" });
            }
            const updateResult = stock.productType === "phone"
              ? await tx.update(inventory).set({ status: "sold", quantity: 0 })
                .where(and(
                  eq(inventory.id, stock.id),
                  eq(inventory.storeId, ctx.user.storeId),
                  eq(inventory.status, "in_stock"),
                ))
              : await tx.update(inventory).set({
                quantity: stock.quantity - 1,
                status: stock.quantity - 1 <= 0 ? "sold" : "in_stock",
              }).where(and(
                eq(inventory.id, stock.id),
                eq(inventory.storeId, ctx.user.storeId),
                eq(inventory.status, "in_stock"),
                gt(inventory.quantity, 0),
              ));
            const affectedRows = Number((updateResult as any)?.[0]?.affectedRows ?? (updateResult as any)?.affectedRows ?? 0);
            if (affectedRows === 0) {
              throw new TRPCError({ code: "CONFLICT", message: "جائزة المخزون لم تعد متاحة" });
            }
          }

          await tx.insert(spinLog).values({
            userId: ctx.user.userId,
            storeId: ctx.user.storeId,
            customerPhone,
            invoiceId: sale.id,
            prizeName: finalPrize.nameAr,
            prizeCost: finalPrize.realCost,
            prizeType: finalPrize.prizeType,
            prizeValue: finalPrize.prizeValue,
            isRedeemed: finalPrize.prizeType === "nothing",
          });

          if (finalPrize.prizeType === "bonus_points" && finalPrize.prizeValue) {
            const bonusPoints = parseInt(finalPrize.prizeValue, 10) || 0;
            if (bonusPoints > 0) {
              await tx.update(loyaltyCustomers).set({
                totalPoints: customer.totalPoints + bonusPoints,
                lifetimePoints: customer.lifetimePoints + bonusPoints,
              }).where(and(
                eq(loyaltyCustomers.id, customer.id),
                eq(loyaltyCustomers.storeId, ctx.user.storeId),
              ));
              await tx.insert(pointsTransactions).values({
                userId: ctx.user.userId,
                storeId: ctx.user.storeId,
                customerPhone,
                invoiceId: sale.id,
                pointsAdded: bonusPoints,
                pointsDeducted: 0,
                reason: "spin_reward",
                notes: `جائزة عجلة الحظ: ${finalPrize.nameAr}`,
              });
            }
          }

          return {
            prize: {
              id: finalPrize.id,
              name: finalPrize.nameAr,
              type: finalPrize.prizeType,
              value: finalPrize.prizeValue,
              color: finalPrize.color || "#3b82f6",
            },
            allPrizes: prizes.map((prize) => ({
              id: prize.id,
              name: prize.nameAr,
              color: prize.color,
            })),
            invoiceTotal,
            invoiceProfit,
          };
        });
      }),

    // Check if invoice qualifies for spin
    canSpin: protectedProcedure.use(requirePermission("gamesView"))
      .input(z.object({ invoiceTotal: z.number() }))
      .query(async ({ input, ctx }) => {
        const [settings] = await db.select().from(loyaltySettings)
          .where(and(
            eq(loyaltySettings.userId, ctx.user.userId),
            eq(loyaltySettings.storeId, ctx.user.storeId)
          ))
          .limit(1);

        if (!settings || !settings.isActive) return { canSpin: false, minRequired: 0 };
        return {
          canSpin: input.invoiceTotal >= settings.minInvoiceForSpin,
          minRequired: settings.minInvoiceForSpin,
        };
      }),

    // Get EV (Expected Value) for admin display
    getEV: protectedProcedure.use(requirePermission("gamesView")).query(async ({ ctx }) => {
      const prizes = await db.select().from(wheelPrizes)
        .where(and(
          eq(wheelPrizes.userId, ctx.user.userId),
          eq(wheelPrizes.storeId, ctx.user.storeId),
          eq(wheelPrizes.isActive, true)
        ));

      let ev = 0;
      let totalProbability = 0;
      for (const prize of prizes) {
        ev += parseFloat(prize.realCost) * parseFloat(prize.probability);
        totalProbability += parseFloat(prize.probability);
      }

      return {
        expectedValue: Math.round(ev),
        totalProbability: parseFloat(totalProbability.toFixed(4)),
        prizesCount: prizes.length,
      };
    }),
  }),

  // ============ RAFFLES ============
  raffles: router({
    list: protectedProcedure.use(requirePermission("gamesView")).query(async ({ ctx }) => {
            return db.select().from(raffles)
        .where(and(
          eq(raffles.userId, ctx.user.userId),
          eq(raffles.storeId, ctx.user.storeId)
        ))
        .orderBy(desc(raffles.createdAt))
        .limit(500);
    }),
    create: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({
        title: z.string(),
        prizeDescription: z.string().optional(),
        prizeCost: z.number().min(0).optional(),
        inventoryId: z.string().optional(),
        drawDate: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const inventoryId = input.inventoryId?.trim() || null;
        if (inventoryId) {
          const [inventoryItem] = await db.select({ id: inventory.id }).from(inventory)
            .where(and(
              eq(inventory.id, inventoryId),
              eq(inventory.storeId, ctx.user.storeId),
            ))
            .limit(1);
          if (!inventoryItem) {
            throw new TRPCError({ code: "NOT_FOUND", message: "عنصر جائزة السحب غير موجود في متجرك" });
          }
        }

        await db.insert(raffles).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          title: input.title,
          prizeDescription: input.prizeDescription || null,
          prizeCost: input.prizeCost?.toFixed(2) || "0",
          inventoryId,
          drawDate: input.drawDate || null,
          status: "upcoming",
        });
        return { success: true };
      }),

    // Draw a random winner from loyalty customers
    draw: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({ raffleId: z.number() }))
      .mutation(async ({ input, ctx }) => {
        return db.transaction(async (tx) => {
          const [raffle] = await tx.select().from(raffles)
            .where(and(
              eq(raffles.id, input.raffleId),
              eq(raffles.userId, ctx.user.userId),
              eq(raffles.storeId, ctx.user.storeId)
            ))
            .limit(1)
            .for("update");

          if (!raffle) throw new TRPCError({ code: "NOT_FOUND", message: "السحب غير موجود" });
          if (raffle.status === "completed") {
            return {
              success: true,
              winner: { phone: raffle.winnerPhone, name: raffle.winnerName },
              eligibleCount: 0,
              alreadyCompleted: true,
            };
          }

          let invItem: any = null;
          if (raffle.inventoryId) {
            [invItem] = await tx.select().from(inventory)
              .where(and(
                eq(inventory.id, raffle.inventoryId),
                eq(inventory.storeId, ctx.user.storeId),
              ))
              .limit(1)
              .for("update");
            if (!invItem) {
              throw new TRPCError({ code: "NOT_FOUND", message: "عنصر جائزة السحب غير موجود في متجرك" });
            }
          }

          // Get eligible customers: only those who actually purchased (have sales records)
          // lifetimePoints > 0 means they earned points from purchases
          const customers = await tx.select().from(loyaltyCustomers)
            .where(and(
              eq(loyaltyCustomers.userId, ctx.user.userId),
              eq(loyaltyCustomers.storeId, ctx.user.storeId),
              legacyLoyaltyOnly(),
            ));

          const eligible = customers.filter(c => c.lifetimePoints > 0);
          if (eligible.length === 0) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "لا يوجد زبائن مؤهلين للسحب. يجب أن يكون لديهم مشتريات سابقة." });
          }

          // Weighted random selection - customers with more points have higher chance
          const totalPoints = eligible.reduce((sum, c) => sum + c.lifetimePoints, 0);
          let random = Math.random() * totalPoints;
          let winner = eligible[0];
          for (const customer of eligible) {
            random -= customer.lifetimePoints;
            if (random <= 0) {
              winner = customer;
              break;
            }
          }

          const raffleUpdate = await tx.update(raffles).set({
            winnerPhone: winner.phone,
            winnerName: winner.name,
            status: "completed",
          }).where(and(
            eq(raffles.id, input.raffleId),
            eq(raffles.userId, ctx.user.userId),
            eq(raffles.storeId, ctx.user.storeId),
            sql`${raffles.status} <> ${"completed"}`,
          ));
          if (affectedRows(raffleUpdate) === 0) {
            const [completed] = await tx.select().from(raffles)
              .where(and(
                eq(raffles.id, input.raffleId),
                eq(raffles.userId, ctx.user.userId),
                eq(raffles.storeId, ctx.user.storeId),
              ))
              .limit(1);
            if (completed?.status === "completed") {
              return {
                success: true,
                winner: { phone: completed.winnerPhone, name: completed.winnerName },
                eligibleCount: eligible.length,
                alreadyCompleted: true,
              };
            }
            throw new TRPCError({ code: "CONFLICT", message: "تعذر إكمال السحب، حاول مرة أخرى" });
          }

          // Deduct inventory if raffle is linked to an inventory item. The source
          // row was already locked by (id, storeId), and the update keeps the same
          // tenant predicate so a legacy cross-store reference cannot be consumed.
          if (raffle.inventoryId && invItem) {
            let inventoryUpdate: unknown;
            if (invItem.productType === "phone") {
              // Phones: mark as sold directly
              inventoryUpdate = await tx.update(inventory).set({
                status: "sold",
                quantity: 0,
              }).where(and(
                eq(inventory.id, raffle.inventoryId),
                eq(inventory.storeId, ctx.user.storeId),
              ));
            } else {
              // Non-phones: decrement quantity, mark sold if depleted
              const newQty = Math.max(invItem.quantity - 1, 0);
              inventoryUpdate = await tx.update(inventory).set({
                quantity: newQty,
                status: newQty <= 0 ? "sold" : "in_stock",
              }).where(and(
                eq(inventory.id, raffle.inventoryId),
                eq(inventory.storeId, ctx.user.storeId),
              ));
            }
            if (affectedRows(inventoryUpdate) === 0) {
              throw new TRPCError({ code: "CONFLICT", message: "عنصر جائزة السحب لم يعد متاحاً" });
            }
          }

          return {
            success: true,
            winner: { phone: winner.phone, name: winner.name },
            eligibleCount: eligible.length,
          };
        });
      }),

    delete: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => {
        await db.delete(raffles)
          .where(and(
            eq(raffles.id, input.id),
            eq(raffles.userId, ctx.user.userId),
            eq(raffles.storeId, ctx.user.storeId)
          ));
        return { success: true };
      }),

    // Generate a unique raffle link token
    generateLink: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({ raffleId: z.number() }))
      .mutation(async ({ input, ctx }) => {
        const crypto = await import("crypto");
        const token = crypto.randomBytes(16).toString("hex");
        // TEN-08: a link may only be (re)generated for an upcoming or active raffle. A
        // completed raffle is immutable: reopening it would let the draw run again and
        // consume the prize and the stock a second time.
        return db.transaction(async (tx) => {
          const [raffle] = await tx.select().from(raffles)
            .where(and(
              eq(raffles.id, input.raffleId),
              eq(raffles.userId, ctx.user.userId),
              eq(raffles.storeId, ctx.user.storeId)
            ))
            .limit(1)
            .for("update");
          if (!raffle) throw new TRPCError({ code: "NOT_FOUND", message: "السحب غير موجود" });
          if (raffle.status !== "upcoming" && raffle.status !== "active") {
            throw new TRPCError({ code: "CONFLICT", message: "السحب مكتمل ولا يمكن إنشاء رابط جديد له" });
          }
          if (raffle.inventoryId) {
            const [prize] = await tx.select({ quantity: inventory.quantity, status: inventory.status })
              .from(inventory)
              .where(and(eq(inventory.id, raffle.inventoryId), eq(inventory.storeId, ctx.user.storeId)))
              .limit(1)
              .for("update");
            if (!prize || prize.status === "sold" || Number(prize.quantity ?? 0) <= 0) {
              throw new TRPCError({ code: "CONFLICT", message: "عنصر جائزة السحب لم يعد متاحاً" });
            }
          }
          await tx.update(raffles).set({
            raffleToken: token,
            status: "active",
          }).where(and(
            eq(raffles.id, input.raffleId),
            eq(raffles.userId, ctx.user.userId),
            eq(raffles.storeId, ctx.user.storeId),
            sql`${raffles.status} <> ${"completed"}`,
          ));
          return { success: true, token };
        });
      }),
  }),

  // ============ PREDICTION CONTESTS ============
  predictions: router({
    list: protectedProcedure.use(requirePermission("gamesView")).query(async ({ ctx }) => {
            return db.select().from(predictionContests)
        .where(and(
          eq(predictionContests.userId, ctx.user.userId),
          eq(predictionContests.storeId, ctx.user.storeId)
        ))
        .orderBy(desc(predictionContests.createdAt))
        .limit(500);
    }),
    create: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({
        title: z.string().min(1),
        description: z.string().optional(),
        options: z.array(z.string().min(1)).min(2).max(10),
        prizeDescription: z.string().min(1),
        prizeCost: z.number().min(0).optional(),
        inventoryId: z.string().optional(),
        deadline: z.number(), // timestamp ms
      }))
      .mutation(async ({ input, ctx }) => {
        const crypto = await import("crypto");
        const token = crypto.randomBytes(16).toString("hex");

        await db.insert(predictionContests).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          title: input.title,
          description: input.description || null,
          options: JSON.stringify(input.options),
          prizeDescription: input.prizeDescription,
          prizeCost: input.prizeCost?.toFixed(2) || "0",
          inventoryId: input.inventoryId || null,
          deadline: new Date(input.deadline),
          status: "active",
          contestToken: token,
        });

        return { success: true, token };
      }),

    // Close contest and set correct answer - auto-pick winners
    close: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({
        contestId: z.number(),
        correctOption: z.string().min(1),
      }))
      .mutation(async ({ input, ctx }) => {
        const [contest] = await db.select().from(predictionContests)
          .where(and(
            eq(predictionContests.id, input.contestId),
            eq(predictionContests.userId, ctx.user.userId),
            eq(predictionContests.storeId, ctx.user.storeId)
          ))
          .limit(1);

        if (!contest) throw new Error("المسابقة غير موجودة");
        if (contest.status === "completed") throw new Error("المسابقة مغلقة مسبقاً");

        // Mark correct answer
        await db.update(predictionContests).set({
          correctOption: input.correctOption,
          status: "completed",
          contestToken: null, // invalidate link
        }).where(eq(predictionContests.id, input.contestId));

        // Mark winners
        await db.update(predictionEntries).set({
          isWinner: true,
        }).where(and(
          eq(predictionEntries.contestId, input.contestId),
          eq(predictionEntries.selectedOption, input.correctOption)
        ));

        // Get winner count
        const [winnerCount] = await db.select({ count: count() }).from(predictionEntries)
          .where(and(
            eq(predictionEntries.contestId, input.contestId),
            eq(predictionEntries.isWinner, true)
          ));

        // Get all entries count
        const [totalCount] = await db.select({ count: count() }).from(predictionEntries)
          .where(eq(predictionEntries.contestId, input.contestId));

        return {
          success: true,
          winnersCount: winnerCount?.count || 0,
          totalEntries: totalCount?.count || 0,
        };
      }),

    // Get entries for a contest
    getEntries: protectedProcedure.use(requirePermission("gamesView"))
      .input(z.object({ contestId: z.number() }))
      .query(async ({ input, ctx }) => {
        return db.select().from(predictionEntries)
          .where(and(
            eq(predictionEntries.contestId, input.contestId),
            eq(predictionEntries.storeId, ctx.user.storeId)
          ))
          .orderBy(desc(predictionEntries.createdAt));
      }),

    delete: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => {
        await db.transaction(async (tx) => {
          const [contest] = await tx.select({ id: predictionContests.id }).from(predictionContests)
            .where(and(
              eq(predictionContests.id, input.id),
              eq(predictionContests.userId, ctx.user.userId),
              eq(predictionContests.storeId, ctx.user.storeId)
            ))
            .limit(1)
            .for("update");
          if (!contest) {
            throw new TRPCError({ code: "NOT_FOUND", message: "المسابقة غير موجودة" });
          }

          await tx.delete(predictionEntries)
            .where(and(
              eq(predictionEntries.contestId, input.id),
              eq(predictionEntries.storeId, ctx.user.storeId)
            ));
          await tx.delete(predictionContests)
            .where(and(
              eq(predictionContests.id, input.id),
              eq(predictionContests.userId, ctx.user.userId),
              eq(predictionContests.storeId, ctx.user.storeId)
            ));
        });
        return { success: true };
      }),
  }),

  // ============ DASHBOARD / STATS ============
  stats: router({
    overview: protectedProcedure.use(requirePermission("loyaltyView")).query(async ({ ctx }) => {
      // Get this month's date range
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

      // Total customers
      const [customerCount] = await db.select({ count: count() }).from(loyaltyCustomers)
        .where(and(
          eq(loyaltyCustomers.userId, ctx.user.userId),
          eq(loyaltyCustomers.storeId, ctx.user.storeId)
        ));

      // Points distributed this month
      const [pointsThisMonth] = await db.select({
        total: sql<number>`COALESCE(SUM(${pointsTransactions.pointsAdded}), 0)`
      }).from(pointsTransactions)
        .where(and(
          eq(pointsTransactions.userId, ctx.user.userId),
          eq(pointsTransactions.storeId, ctx.user.storeId),
          gte(pointsTransactions.createdAt, startOfMonth)
        ));

      // Wheel spins this month
      const [spinsThisMonth] = await db.select({ count: count() }).from(spinLog)
        .where(and(
          eq(spinLog.userId, ctx.user.userId),
          eq(spinLog.storeId, ctx.user.storeId),
          gte(spinLog.createdAt, startOfMonth)
        ));

      // Wheel cost this month
      const [wheelCostThisMonth] = await db.select({
        total: sql<number>`COALESCE(SUM(${spinLog.prizeCost}), 0)`
      }).from(spinLog)
        .where(and(
          eq(spinLog.userId, ctx.user.userId),
          eq(spinLog.storeId, ctx.user.storeId),
          gte(spinLog.createdAt, startOfMonth)
        ));

      // Points redeemed this month
      const [pointsRedeemedThisMonth] = await db.select({
        total: sql<number>`COALESCE(SUM(${pointsTransactions.pointsDeducted}), 0)`
      }).from(pointsTransactions)
        .where(and(
          eq(pointsTransactions.userId, ctx.user.userId),
          eq(pointsTransactions.storeId, ctx.user.storeId),
          eq(pointsTransactions.reason, "discount_used"),
          gte(pointsTransactions.createdAt, startOfMonth)
        ));

      // Top 10 customers by points
      const leaderboard = await db.select().from(loyaltyCustomers)
        .where(and(
          eq(loyaltyCustomers.userId, ctx.user.userId),
          eq(loyaltyCustomers.storeId, ctx.user.storeId)
        ))
        .orderBy(desc(loyaltyCustomers.totalPoints))
        .limit(10);

      return {
        totalCustomers: customerCount?.count || 0,
        pointsDistributed: pointsThisMonth?.total || 0,
        spinsCount: spinsThisMonth?.count || 0,
        wheelCost: wheelCostThisMonth?.total || 0,
        pointsRedeemed: pointsRedeemedThisMonth?.total || 0,
        leaderboard,
      };
    }),
  }),

  // ============ SEED DEFAULT PRIZES ============
  seedDefaultPrizes: protectedProcedure.use(requirePermission("gamesManage")).mutation(async ({ ctx }) => {
    // Check if prizes already exist
    const existing = await db.select().from(wheelPrizes)
      .where(and(
        eq(wheelPrizes.userId, ctx.user.userId),
        eq(wheelPrizes.storeId, ctx.user.storeId)
      ));

    if (existing.length > 0) return { success: true, message: "الجوائز موجودة مسبقاً" };

    // Default prizes based on the document
    const defaultPrizes = [
      { name: "Better Luck", nameAr: "حظ أوفر", realCost: "0.0000", probability: "0.3500", prizeType: "nothing", prizeValue: null, color: "#6b7280" },
      { name: "3 Bonus Points", nameAr: "3 نقاط إضافية", realCost: "0.0150", probability: "0.2500", prizeType: "bonus_points", prizeValue: "3", color: "#3b82f6" },
      { name: "5 Bonus Points", nameAr: "5 نقاط إضافية", realCost: "0.0250", probability: "0.1800", prizeType: "bonus_points", prizeValue: "5", color: "#8b5cf6" },
      { name: "2% Next Invoice", nameAr: "خصم 2% فاتورة قادمة", realCost: "600.0000", probability: "0.1000", prizeType: "discount_next", prizeValue: "2", color: "#f59e0b" },
      { name: "Free Screen Protector", nameAr: "سكرين حماية مجاني", realCost: "800.0000", probability: "0.0700", prizeType: "free_item", prizeValue: "screen_protector", color: "#10b981" },
      { name: "Free Charging Cable", nameAr: "كابل شحن مجاني", realCost: "1200.0000", probability: "0.0300", prizeType: "free_item", prizeValue: "charging_cable", color: "#ef4444" },
      { name: "Free Phone Case", nameAr: "جراب مجاني", realCost: "2000.0000", probability: "0.0150", prizeType: "free_item", prizeValue: "phone_case", color: "#ec4899" },
      { name: "5000 IQD Discount", nameAr: "خصم 5,000 دينار", realCost: "5000.0000", probability: "0.0050", prizeType: "discount_fixed", prizeValue: "5000", color: "#fbbf24" },
    ];

    for (const prize of defaultPrizes) {
      await db.insert(wheelPrizes).values({
        userId: ctx.user.userId,
        storeId: ctx.user.storeId,
        ...prize,
        isActive: true,
      });
    }

    return { success: true, message: "تم إضافة الجوائز الافتراضية" };
  }),
});
