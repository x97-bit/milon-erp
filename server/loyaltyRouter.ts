import { z } from "zod";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { db } from "./db";
import {
  loyaltySettings,
  loyaltyCustomers,
  pointsTransactions,
  spinLog,
  wheelPrizes,
  raffles,
  sales,
  saleItems,
  inventory,
  predictionContests,
  predictionEntries,
} from "../drizzle/schema";
import { eq, and, desc, sql, gte, lte, like, or, count, inArray } from "drizzle-orm";

// ===== Auto-Guard: Zero-Loss Validation =====
function validateLoyaltyAction(invoiceProfit: number, actionCost: number, maxLoyaltyCostPct: number) {
  const maxCost = invoiceProfit * maxLoyaltyCostPct;
  if (actionCost > maxCost) {
    return { allowed: false, reason: "يتجاوز الميزانية المسموحة", maxAllowed: maxCost };
  }
  return { allowed: true, maxAllowed: maxCost };
}

// ===== Weighted Random for Spin Wheel =====
function spinWheelRandom(prizes: { id: number; probability: string; nameAr: string; realCost: string; prizeType: string; prizeValue: string | null }[]) {
  const random = Math.random();
  let cumulative = 0;
  for (const prize of prizes) {
    cumulative += parseFloat(prize.probability);
    if (random <= cumulative) return prize;
  }
  return prizes[0]; // fallback
}

// ===== Calculate Membership Level =====
function getMembershipLevel(lifetimePoints: number): string {
  if (lifetimePoints >= 500000) return "gold";
  if (lifetimePoints >= 200000) return "silver";
  return "bronze";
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
        // Create default settings
        await db.insert(loyaltySettings).values({
          id: 1,
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          pointsPer1000Iqd: 1,
          pointsFor1000Discount: 8,
          maxDiscountPct: "0.0300",
          minInvoiceForSpin: 25000,
          raffleBudgetPct: "0.0500",
          maxLoyaltyCostPct: "0.4000",
          isActive: true,
        });
        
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

        if (existing) {
          await db.update(loyaltySettings).set(updateData)
            .where(and(
              eq(loyaltySettings.userId, ctx.user.userId),
              eq(loyaltySettings.storeId, ctx.user.storeId)
            ));
        } else {
          await db.insert(loyaltySettings).values({
            id: 1,
            userId: ctx.user.userId,
            storeId: ctx.user.storeId,
            ...updateData,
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
        await db.insert(loyaltySettings).values({
          id: 1,
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          gameToken: token,
          gameEnabled: true,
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
  }),

  // ============ CUSTOMERS ============
  customers: router({
    list: protectedProcedure.use(requirePermission("loyaltyView")).query(async ({ ctx }) => {
      // Get loyalty customers
      const customers = await db.select().from(loyaltyCustomers)
        .where(and(
          eq(loyaltyCustomers.userId, ctx.user.userId),
          eq(loyaltyCustomers.storeId, ctx.user.storeId)
        ))
        .orderBy(desc(loyaltyCustomers.totalPoints))
        .limit(500);

      // Enrich with sales data (purchase count and total)
      if (customers.length === 0) return [];
      const phones = customers.map(c => c.phone);
      const salesData = await db.select({
        customerPhone: sales.customerPhone,
        purchaseCount: count(),
        totalSpent: sql<number>`COALESCE(SUM(${sales.totalPriceDinar}), 0)`,
      }).from(sales)
        .where(and(
          eq(sales.storeId, ctx.user.storeId),
          inArray(sales.customerPhone, phones)
        ))
        .groupBy(sales.customerPhone);

      const salesMap: Record<string, { purchaseCount: number; totalSpent: number }> = {};
      salesData.forEach(s => {
        if (s.customerPhone) salesMap[s.customerPhone] = { purchaseCount: s.purchaseCount, totalSpent: s.totalSpent };
      });

      return customers.map(c => ({
        ...c,
        purchaseCount: salesMap[c.phone]?.purchaseCount || 0,
        totalSpent: salesMap[c.phone]?.totalSpent || 0,
      }));
    }),

    search: protectedProcedure.use(requirePermission("loyaltyView"))
      .input(z.object({ phone: z.string() }))
      .query(async ({ input, ctx }) => {
        const [customer] = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.userId, ctx.user.userId),
            eq(loyaltyCustomers.storeId, ctx.user.storeId),
            eq(loyaltyCustomers.phone, input.phone)
          ))
          .limit(1);
        return customer || null;
      }),

    getOrCreate: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(z.object({ phone: z.string(), name: z.string().optional() }))
      .mutation(async ({ input, ctx }) => {
        const [existing] = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.userId, ctx.user.userId),
            eq(loyaltyCustomers.storeId, ctx.user.storeId),
            eq(loyaltyCustomers.phone, input.phone)
          ))
          .limit(1);

        if (existing) {
          // Update name and last visit
          if (input.name && input.name !== existing.name) {
            await db.update(loyaltyCustomers)
              .set({ name: input.name, lastVisit: new Date() })
              .where(eq(loyaltyCustomers.id, existing.id));
          } else {
            await db.update(loyaltyCustomers)
              .set({ lastVisit: new Date() })
              .where(eq(loyaltyCustomers.id, existing.id));
          }
          return { ...existing, name: input.name || existing.name };
        }

        // Create new customer
        await db.insert(loyaltyCustomers).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          phone: input.phone,
          name: input.name || null,
          totalPoints: 0,
          lifetimePoints: 0,
          membershipLevel: "bronze",
        });

        const [newCustomer] = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.userId, ctx.user.userId),
            eq(loyaltyCustomers.storeId, ctx.user.storeId),
            eq(loyaltyCustomers.phone, input.phone)
          ))
          .limit(1);
        return newCustomer;
      }),

    addPoints: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(z.object({
        phone: z.string(),
        points: z.number().min(1),
        reason: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const [customer] = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.userId, ctx.user.userId),
            eq(loyaltyCustomers.storeId, ctx.user.storeId),
            eq(loyaltyCustomers.phone, input.phone)
          ))
          .limit(1);

        if (!customer) throw new Error("الزبون غير موجود");

        const newTotal = customer.totalPoints + input.points;
        const newLifetime = customer.lifetimePoints + input.points;
        const newLevel = getMembershipLevel(newLifetime);

        await db.update(loyaltyCustomers)
          .set({ totalPoints: newTotal, lifetimePoints: newLifetime, membershipLevel: newLevel })
          .where(eq(loyaltyCustomers.id, customer.id));

        // Log transaction
        await db.insert(pointsTransactions).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          customerPhone: input.phone,
          pointsAdded: input.points,
          pointsDeducted: 0,
          reason: "manual_add",
          notes: input.reason || "إضافة يدوية",
        });

        return { success: true, newTotal, newLevel };
      }),

    deductPoints: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(z.object({
        phone: z.string(),
        points: z.number().min(1),
        reason: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const [customer] = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.userId, ctx.user.userId),
            eq(loyaltyCustomers.storeId, ctx.user.storeId),
            eq(loyaltyCustomers.phone, input.phone)
          ))
          .limit(1);

        if (!customer) throw new Error("الزبون غير موجود");
        if (customer.totalPoints < input.points) throw new Error("رصيد النقاط غير كافي");

        const newTotal = customer.totalPoints - input.points;

        await db.update(loyaltyCustomers)
          .set({ totalPoints: newTotal })
          .where(eq(loyaltyCustomers.id, customer.id));

        // Log transaction
        await db.insert(pointsTransactions).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          customerPhone: input.phone,
          pointsAdded: 0,
          pointsDeducted: input.points,
          reason: "manual_deduct",
          notes: input.reason || "خصم يدوي",
        });

        return { success: true, newTotal };
      }),

    history: protectedProcedure.use(requirePermission("loyaltyView"))
      .input(z.object({ phone: z.string() }))
      .query(async ({ input, ctx }) => {
        return db.select().from(pointsTransactions)
          .where(and(
            eq(pointsTransactions.userId, ctx.user.userId),
            eq(pointsTransactions.storeId, ctx.user.storeId),
            eq(pointsTransactions.customerPhone, input.phone)
          ))
          .orderBy(desc(pointsTransactions.createdAt))
          .limit(50);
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
        customerPhone: z.string(),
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

        const [customer] = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.userId, ctx.user.userId),
            eq(loyaltyCustomers.storeId, ctx.user.storeId),
            eq(loyaltyCustomers.phone, input.customerPhone)
          ))
          .limit(1);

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

    // Award points after a sale
    award: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(z.object({
        customerPhone: z.string(),
        customerName: z.string().optional(),
        invoiceId: z.string(),
        invoiceTotal: z.number(),
      }))
      .mutation(async ({ input, ctx }) => {
        const [settings] = await db.select().from(loyaltySettings)
          .where(and(
            eq(loyaltySettings.userId, ctx.user.userId),
            eq(loyaltySettings.storeId, ctx.user.storeId)
          ))
          .limit(1);

        if (!settings || !settings.isActive) return { points: 0, awarded: false };

        const points = Math.floor((input.invoiceTotal / 1000) * settings.pointsPer1000Iqd);
        if (points <= 0) return { points: 0, awarded: false };

        // Get or create customer
        let [customer] = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.userId, ctx.user.userId),
            eq(loyaltyCustomers.storeId, ctx.user.storeId),
            eq(loyaltyCustomers.phone, input.customerPhone)
          ))
          .limit(1);

        if (!customer) {
          await db.insert(loyaltyCustomers).values({
            userId: ctx.user.userId,
            storeId: ctx.user.storeId,
            phone: input.customerPhone,
            name: input.customerName || null,
            totalPoints: 0,
            lifetimePoints: 0,
            membershipLevel: "bronze",
          });
          [customer] = await db.select().from(loyaltyCustomers)
            .where(and(
              eq(loyaltyCustomers.userId, ctx.user.userId),
              eq(loyaltyCustomers.storeId, ctx.user.storeId),
              eq(loyaltyCustomers.phone, input.customerPhone)
            ))
            .limit(1);
        }

        const newTotal = customer.totalPoints + points;
        const newLifetime = customer.lifetimePoints + points;
        const newLevel = getMembershipLevel(newLifetime);

        await db.update(loyaltyCustomers)
          .set({ totalPoints: newTotal, lifetimePoints: newLifetime, membershipLevel: newLevel, lastVisit: new Date() })
          .where(eq(loyaltyCustomers.id, customer.id));

        // Log transaction
        await db.insert(pointsTransactions).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          customerPhone: input.customerPhone,
          invoiceId: input.invoiceId,
          pointsAdded: points,
          pointsDeducted: 0,
          reason: "purchase",
          notes: `نقاط مكتسبة من فاتورة ${input.invoiceTotal.toLocaleString()} IQD`,
        });

        return { points, awarded: true, newTotal, newLevel };
      }),

    // Use points as discount
    useDiscount: protectedProcedure.use(requirePermission("loyaltyManage"))
      .input(z.object({
        customerPhone: z.string(),
        invoiceId: z.string(),
        discountAmount: z.number().min(1),
        invoiceTotal: z.number(),
        invoiceProfit: z.number(),
      }))
      .mutation(async ({ input, ctx }) => {
        const [settings] = await db.select().from(loyaltySettings)
          .where(and(
            eq(loyaltySettings.userId, ctx.user.userId),
            eq(loyaltySettings.storeId, ctx.user.storeId)
          ))
          .limit(1);

        if (!settings || !settings.isActive) throw new Error("نظام الولاء غير مفعل");

        const [customer] = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.userId, ctx.user.userId),
            eq(loyaltyCustomers.storeId, ctx.user.storeId),
            eq(loyaltyCustomers.phone, input.customerPhone)
          ))
          .limit(1);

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
        await db.update(loyaltyCustomers)
          .set({ totalPoints: newTotal })
          .where(eq(loyaltyCustomers.id, customer.id));

        // Log transaction
        await db.insert(pointsTransactions).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          customerPhone: input.customerPhone,
          invoiceId: input.invoiceId,
          pointsAdded: 0,
          pointsDeducted: pointsToDeduct,
          reason: "discount_used",
          notes: `خصم ${input.discountAmount.toLocaleString()} IQD من فاتورة`,
        });

        return { success: true, pointsDeducted: pointsToDeduct, newTotal };
      }),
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
        await db.insert(wheelPrizes).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          name: input.name,
          nameAr: input.nameAr,
          realCost: input.realCost.toFixed(4),
          probability: input.probability.toFixed(4),
          prizeType: input.prizeType,
          prizeValue: input.prizeValue || null,
          inventoryId: input.inventoryId || null,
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
        const updateData: any = {};
        if (input.name !== undefined) updateData.name = input.name;
        if (input.nameAr !== undefined) updateData.nameAr = input.nameAr;
        if (input.realCost !== undefined) updateData.realCost = input.realCost.toFixed(4);
        if (input.probability !== undefined) updateData.probability = input.probability.toFixed(4);
        if (input.prizeType !== undefined) updateData.prizeType = input.prizeType;
        if (input.prizeValue !== undefined) updateData.prizeValue = input.prizeValue;
        if (input.inventoryId !== undefined) updateData.inventoryId = input.inventoryId;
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
        customerPhone: z.string(),
        invoiceId: z.string(),
        invoiceTotal: z.number(),
        invoiceProfit: z.number(),
      }))
      .mutation(async ({ input, ctx }) => {
        const [settings] = await db.select().from(loyaltySettings)
          .where(and(
            eq(loyaltySettings.userId, ctx.user.userId),
            eq(loyaltySettings.storeId, ctx.user.storeId)
          ))
          .limit(1);

        if (!settings || !settings.isActive) throw new Error("نظام الولاء غير مفعل");
        if (input.invoiceTotal < settings.minInvoiceForSpin) {
          throw new Error(`الفاتورة أقل من الحد الأدنى (${settings.minInvoiceForSpin.toLocaleString()} IQD)`);
        }

        // Get active prizes
        const allActivePrizes = await db.select().from(wheelPrizes)
          .where(and(
            eq(wheelPrizes.userId, ctx.user.userId),
            eq(wheelPrizes.storeId, ctx.user.storeId),
            eq(wheelPrizes.isActive, true)
          ));

        // Filter out inventory_item prizes that are out of stock
        const inventoryPrizeIds = allActivePrizes
          .filter(p => p.prizeType === "inventory_item" && p.inventoryId)
          .map(p => p.inventoryId!);

        let stockMap: Record<string, { quantity: number; status: string; productType: string }> = {};
        if (inventoryPrizeIds.length > 0) {
          const stockItems = await db.select({
            id: inventory.id,
            quantity: inventory.quantity,
            status: inventory.status,
            productType: inventory.productType,
          }).from(inventory)
            .where(inArray(inventory.id, inventoryPrizeIds));
          stockItems.forEach(item => {
            stockMap[item.id] = { quantity: item.quantity, status: item.status, productType: item.productType };
          });
        }

        // Only include prizes that have stock (or are not inventory-linked)
        const prizes = allActivePrizes.filter(p => {
          if (p.prizeType === "inventory_item" && p.inventoryId) {
            const stock = stockMap[p.inventoryId];
            if (!stock || stock.status !== "in_stock") return false;
            // Phones: available if status is in_stock
            if (stock.productType === "phone") return true;
            // Non-phones: need quantity > 0
            return stock.quantity > 0;
          }
          return true;
        });

        if (prizes.length === 0) throw new Error("لا توجد جوائز مفعلة في العجلة");

        // Server-side weighted random
        const winner = spinWheelRandom(prizes);

        // Auto-Guard: validate cost against profit
        const prizeCost = parseFloat(winner.realCost);
        const guard = validateLoyaltyAction(input.invoiceProfit, prizeCost, parseFloat(settings.maxLoyaltyCostPct));

        // If prize cost exceeds budget, fallback to "nothing"
        let finalPrize = winner;
        if (!guard.allowed) {
          const nothingPrize = prizes.find(p => p.prizeType === "nothing");
          if (nothingPrize) finalPrize = nothingPrize;
          else finalPrize = { ...winner, nameAr: "حظ أوفر", realCost: "0", prizeType: "nothing", prizeValue: null };
        }

        // Log the spin
        await db.insert(spinLog).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          customerPhone: input.customerPhone,
          invoiceId: input.invoiceId,
          prizeName: finalPrize.nameAr,
          prizeCost: finalPrize.realCost,
          prizeType: finalPrize.prizeType,
          prizeValue: finalPrize.prizeValue,
          isRedeemed: finalPrize.prizeType === "nothing",
        });

        // If inventory_item, deduct from inventory
        if (finalPrize.prizeType === "inventory_item" && (finalPrize as any).inventoryId) {
          const invId = (finalPrize as any).inventoryId as string;
          const [invItem] = await db.select().from(inventory)
            .where(eq(inventory.id, invId)).limit(1);
          if (invItem) {
            if (invItem.productType === "phone") {
              // Phones: mark as sold directly
              await db.update(inventory).set({
                status: "sold",
                quantity: 0,
              }).where(eq(inventory.id, invId));
            } else if (invItem.quantity > 0) {
              // Non-phones: decrement quantity, mark sold if depleted
              const newQty = invItem.quantity - 1;
              await db.update(inventory).set({
                quantity: newQty,
                status: newQty <= 0 ? "sold" : "in_stock",
              }).where(eq(inventory.id, invId));
            }
          }
        }

        // If bonus points, add them
        if (finalPrize.prizeType === "bonus_points" && finalPrize.prizeValue) {
          const bonusPoints = parseInt(finalPrize.prizeValue) || 0;
          if (bonusPoints > 0) {
            const [customer] = await db.select().from(loyaltyCustomers)
              .where(and(
                eq(loyaltyCustomers.userId, ctx.user.userId),
                eq(loyaltyCustomers.storeId, ctx.user.storeId),
                eq(loyaltyCustomers.phone, input.customerPhone)
              ))
              .limit(1);

            if (customer) {
              await db.update(loyaltyCustomers)
                .set({
                  totalPoints: customer.totalPoints + bonusPoints,
                  lifetimePoints: customer.lifetimePoints + bonusPoints,
                })
                .where(eq(loyaltyCustomers.id, customer.id));

              await db.insert(pointsTransactions).values({
                userId: ctx.user.userId,
                storeId: ctx.user.storeId,
                customerPhone: input.customerPhone,
                invoiceId: input.invoiceId,
                pointsAdded: bonusPoints,
                pointsDeducted: 0,
                reason: "spin_reward",
                notes: `جائزة عجلة الحظ: ${finalPrize.nameAr}`,
              });
            }
          }
        }

        return {
          prize: {
            id: finalPrize.id,
            name: finalPrize.nameAr,
            type: finalPrize.prizeType,
            value: finalPrize.prizeValue,
            color: (finalPrize as any).color || "#3b82f6",
          },
          allPrizes: prizes.map(p => ({
            id: p.id,
            name: p.nameAr,
            color: p.color,
          })),
        };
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
        await db.insert(raffles).values({
          userId: ctx.user.userId,
          storeId: ctx.user.storeId,
          title: input.title,
          prizeDescription: input.prizeDescription || null,
          prizeCost: input.prizeCost?.toFixed(2) || "0",
          inventoryId: input.inventoryId || null,
          drawDate: input.drawDate || null,
          status: "upcoming",
        });
        return { success: true };
      }),

    // Draw a random winner from loyalty customers
    draw: protectedProcedure.use(requirePermission("gamesManage"))
      .input(z.object({ raffleId: z.number() }))
      .mutation(async ({ input, ctx }) => {
        const [raffle] = await db.select().from(raffles)
          .where(and(
            eq(raffles.id, input.raffleId),
            eq(raffles.userId, ctx.user.userId),
            eq(raffles.storeId, ctx.user.storeId)
          ))
          .limit(1);

        if (!raffle) throw new Error("السحب غير موجود");
        if (raffle.status === "completed") throw new Error("تم إجراء السحب مسبقاً");  // upcoming and active are both drawable

        // Get eligible customers: only those who actually purchased (have sales records)
        // lifetimePoints > 0 means they earned points from purchases
        const customers = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.userId, ctx.user.userId),
            eq(loyaltyCustomers.storeId, ctx.user.storeId),
          ));

        const eligible = customers.filter(c => c.lifetimePoints > 0);
        if (eligible.length === 0) throw new Error("لا يوجد زبائن مؤهلين للسحب. يجب أن يكون لديهم مشتريات سابقة.");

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

        // Update raffle
        await db.update(raffles).set({
          winnerPhone: winner.phone,
          winnerName: winner.name,
          status: "completed",
        }).where(eq(raffles.id, input.raffleId));

        // Deduct inventory if raffle is linked to an inventory item
        if (raffle.inventoryId) {
          const [invItem] = await db.select().from(inventory)
            .where(eq(inventory.id, raffle.inventoryId)).limit(1);
          if (invItem) {
            if (invItem.productType === "phone") {
              // Phones: mark as sold directly
              await db.update(inventory).set({
                status: "sold",
                quantity: 0,
              }).where(eq(inventory.id, raffle.inventoryId));
            } else {
              // Non-phones: decrement quantity, mark sold if depleted
              const newQty = Math.max(invItem.quantity - 1, 0);
              await db.update(inventory).set({
                quantity: newQty,
                status: newQty <= 0 ? "sold" : "in_stock",
              }).where(eq(inventory.id, raffle.inventoryId));
            }
          }
        }

        return {
          success: true,
          winner: { phone: winner.phone, name: winner.name },
          eligibleCount: eligible.length,
        };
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

        await db.update(raffles).set({
          raffleToken: token,
          status: "active",
        }).where(and(
          eq(raffles.id, input.raffleId),
          eq(raffles.userId, ctx.user.userId),
          eq(raffles.storeId, ctx.user.storeId)
        ));

        return { success: true, token };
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
        await db.delete(predictionEntries)
          .where(eq(predictionEntries.contestId, input.id));
        await db.delete(predictionContests)
          .where(and(
            eq(predictionContests.id, input.id),
            eq(predictionContests.userId, ctx.user.userId),
            eq(predictionContests.storeId, ctx.user.storeId)
          ));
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
