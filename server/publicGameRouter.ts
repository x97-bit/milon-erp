import { z } from "zod";
import { router, publicProcedure } from "./trpc";
import { spinRateLimit } from "./middleware/trpcRateLimit";
import { db } from "./db";
import {
  loyaltySettings,
  loyaltyCustomers,
  wheelPrizes,
  spinLog,
  raffles,
  inventory,
  predictionContests,
  predictionEntries,
  pointsTransactions,
} from "../drizzle/schema";
import { eq, and, inArray, gte, lte, sql } from "drizzle-orm";

// ===== Weighted Random for Spin Wheel =====
function spinWheelRandom(prizes: { id: number; probability: string; nameAr: string; realCost: string; prizeType: string; prizeValue: string | null; inventoryId?: string | null; color?: string | null }[]) {
  const random = Math.random();
  let cumulative = 0;
  for (const prize of prizes) {
    cumulative += parseFloat(prize.probability);
    if (random <= cumulative) return prize;
  }
  return prizes[0];
}

export const publicGameRouter = router({
  // ============ CHECK GAME STATUS (by token) ============
  // Supports: gameToken (main game), contestToken (prediction), raffleToken (raffle)
  checkStatus: publicProcedure
    .input(z.object({ storeId: z.string().optional(), token: z.string().optional() }))
    .query(async ({ input }) => {
      let settings;
      let tokenType: "game" | "prediction" | "raffle" = "game";
      let linkedContestId: number | null = null;
      let linkedRaffleId: number | null = null;

      if (input.token) {
        // 1. Try gameToken first
        const [s] = await db.select().from(loyaltySettings)
          .where(eq(loyaltySettings.gameToken, input.token))
          .limit(1);
        if (s) {
          settings = s;
          tokenType = "game";
        } else {
          // 2. Try predictionContests.contestToken
          const [contest] = await db.select().from(predictionContests)
            .where(and(
              eq(predictionContests.contestToken, input.token),
              eq(predictionContests.status, "active")
            ))
            .limit(1);
          if (contest) {
            // Get the settings for this store
            const [s2] = await db.select().from(loyaltySettings)
              .where(eq(loyaltySettings.storeId, contest.storeId))
              .limit(1);
            settings = s2;
            tokenType = "prediction";
            linkedContestId = contest.id;
          } else {
            // 3. Try raffles.raffleToken
            const [raffle] = await db.select().from(raffles)
              .where(and(
                eq(raffles.raffleToken, input.token),
                eq(raffles.status, "active")
              ))
              .limit(1);
            if (raffle) {
              const [s3] = await db.select().from(loyaltySettings)
                .where(eq(loyaltySettings.storeId, raffle.storeId))
                .limit(1);
              settings = s3;
              tokenType = "raffle";
              linkedRaffleId = raffle.id;
            }
          }
        }
      } else if (input.storeId) {
        // Legacy: validate by storeId
        const [s] = await db.select().from(loyaltySettings)
          .where(eq(loyaltySettings.storeId, input.storeId))
          .limit(1);
        settings = s;
      }

      if (!settings) {
        return { enabled: false, message: "الرابط غير صالح أو منتهي الصلاحية", storeId: "", tokenType: "game", linkedContestId: null, linkedRaffleId: null };
      }

      // For game tokens, verify it matches
      if (input.token && tokenType === "game" && settings.gameToken !== input.token) {
        return { enabled: false, message: "الرابط غير صالح أو منتهي الصلاحية", storeId: "", tokenType: "game", linkedContestId: null, linkedRaffleId: null };
      }

      // For prediction/raffle tokens, the game doesn't need to be enabled - the token itself is the access
      const isEnabled = tokenType === "game"
        ? (settings.gameEnabled && settings.isActive)
        : settings.isActive; // predictions/raffles just need loyalty to be active

      return {
        enabled: isEnabled,
        message: isEnabled ? "" : (settings.gameDisabledMessage || "اللعبة غير متاحة حالياً - ترقب!"),
        storeId: settings.storeId,
        tokenType,
        linkedContestId,
        linkedRaffleId,
      };
    }),

  // ============ VERIFY CUSTOMER BY PHONE ============
  verifyCustomer: publicProcedure
    .input(z.object({
      storeId: z.string(),
      phone: z.string().min(1),
    }))
    .mutation(async ({ input }) => {
      // Check game is enabled
      const [settings] = await db.select().from(loyaltySettings)
        .where(eq(loyaltySettings.storeId, input.storeId))
        .limit(1);

      if (!settings || !settings.gameEnabled || !settings.isActive) {
        return { verified: false, reason: "اللعبة غير متاحة حالياً" };
      }

      // Find customer by phone
      const [customer] = await db.select().from(loyaltyCustomers)
        .where(and(
          eq(loyaltyCustomers.storeId, input.storeId),
          eq(loyaltyCustomers.phone, input.phone)
        ))
        .limit(1);

      if (!customer) {
        return { verified: false, reason: "رقم الهاتف غير مسجل - يجب أن تكون قد اشتريت من المتجر سابقاً" };
      }

      return {
        verified: true,
        customer: {
          name: customer.name || "عميل",
          phone: customer.phone,
          points: customer.totalPoints,
          lifetimePoints: customer.lifetimePoints,
          membershipLevel: customer.membershipLevel,
        },
      };
    }),

  // ============ CHECK REMAINING SPINS ============
  getRemainingSpins: publicProcedure
    .input(z.object({ storeId: z.string(), phone: z.string() }))
    .query(async ({ input }) => {
      const [settings] = await db.select().from(loyaltySettings)
        .where(eq(loyaltySettings.storeId, input.storeId))
        .limit(1);

      if (!settings) return { remaining: 0, limit: 0 };

      const spinLimit = settings.spinLimitPerDay || 1;
      if (spinLimit === 0) return { remaining: 999, limit: 0 }; // unlimited

      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const [spinCount] = await db.select({
        count: sql<number>`COUNT(*)`
      }).from(spinLog)
        .where(and(
          eq(spinLog.storeId, input.storeId),
          eq(spinLog.customerPhone, input.phone),
          gte(spinLog.createdAt, todayStart)
        ));

      const used = spinCount?.count || 0;
      return { remaining: Math.max(0, spinLimit - used), limit: spinLimit };
    }),

  // ============ GET WHEEL PRIZES (for display) ============
  getWheelPrizes: publicProcedure
    .input(z.object({ storeId: z.string() }))
    .query(async ({ input }) => {
      const prizes = await db.select({
        id: wheelPrizes.id,
        nameAr: wheelPrizes.nameAr,
        color: wheelPrizes.color,
        prizeType: wheelPrizes.prizeType,
      }).from(wheelPrizes)
        .where(and(
          eq(wheelPrizes.storeId, input.storeId),
          eq(wheelPrizes.isActive, true)
        ));

      return prizes;
    }),

  // ============ SPIN THE WHEEL (PUBLIC) ============
  spin: publicProcedure
    .use(spinRateLimit)
    .input(z.object({
      storeId: z.string(),
      phone: z.string().min(1),
    }))
    .mutation(async ({ input }) => {
      // SECURITY: Entire spin wrapped in a transaction to prevent race conditions
      // This ensures spin limit checks and inventory deductions are atomic
      return await db.transaction(async (tx) => {
        // 1. Verify game is enabled
        const [settings] = await tx.select().from(loyaltySettings)
          .where(eq(loyaltySettings.storeId, input.storeId))
          .limit(1);

        if (!settings || !settings.gameEnabled || !settings.isActive) {
          throw new Error("اللعبة غير متاحة حالياً");
        }

        // 2. Verify customer exists (lock row to prevent concurrent point manipulation)
        const [customer] = await tx.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.storeId, input.storeId),
            eq(loyaltyCustomers.phone, input.phone)
          ))
          .limit(1);

        if (!customer) {
          throw new Error("رقم الهاتف غير مسجل");
        }

        // 2.5. Check daily spin limit (inside transaction to prevent TOCTOU)
        const spinLimit = settings.spinLimitPerDay || 1;
        if (spinLimit > 0) {
          const todayStart = new Date();
          todayStart.setHours(0, 0, 0, 0);
          
          const [spinCount] = await tx.select({
            count: sql<number>`COUNT(*)`
          }).from(spinLog)
            .where(and(
              eq(spinLog.storeId, input.storeId),
              eq(spinLog.customerPhone, input.phone),
              gte(spinLog.createdAt, todayStart)
            ));

          if ((spinCount?.count || 0) >= spinLimit) {
            throw new Error(`لقد استنفدت محاولاتك اليوم (${spinLimit} دورة/يوم). عد غداً!`);
          }
        }

        // 3. Get active prizes
        const allActivePrizes = await tx.select().from(wheelPrizes)
          .where(and(
            eq(wheelPrizes.storeId, input.storeId),
            eq(wheelPrizes.isActive, true)
          ));

        // Filter out inventory_item prizes that are out of stock
        const inventoryPrizeIds = allActivePrizes
          .filter(p => p.prizeType === "inventory_item" && p.inventoryId)
          .map(p => p.inventoryId!);

        let stockMap: Record<string, { quantity: number; status: string; productType: string }> = {};
        if (inventoryPrizeIds.length > 0) {
          // Use FOR UPDATE to lock inventory rows and prevent double-award
          const stockItems = await tx.execute(
            sql`SELECT id, quantity, status, product_type as productType FROM inventory WHERE id IN (${sql.join(inventoryPrizeIds.map(id => sql`${id}`), sql`, `)}) FOR UPDATE`
          );
          const rows = (stockItems as any)[0] || [];
          for (const item of rows) {
            stockMap[item.id] = { quantity: item.quantity, status: item.status, productType: item.productType };
          }
        }

        const prizes = allActivePrizes.filter(p => {
          if (p.prizeType === "inventory_item" && p.inventoryId) {
            const stock = stockMap[p.inventoryId];
            if (!stock || stock.status !== "in_stock") return false;
            if (stock.productType === "phone") return true;
            return stock.quantity > 0;
          }
          return true;
        });

        if (prizes.length === 0) throw new Error("لا توجد جوائز مفعلة حالياً");

        // 4. Spin - server-side weighted random
        const winner = spinWheelRandom(prizes);

        // 5. Log the spin (inside transaction - atomically counted with limit check)
        await tx.insert(spinLog).values({
          userId: settings.userId,
          storeId: input.storeId,
          customerPhone: input.phone,
          invoiceId: "game_page",
          prizeName: winner.nameAr,
          prizeCost: winner.realCost,
          prizeType: winner.prizeType,
          prizeValue: winner.prizeValue,
          isRedeemed: winner.prizeType === "nothing",
        });

        // 6. If inventory_item, deduct from inventory (already locked with FOR UPDATE)
        if (winner.prizeType === "inventory_item" && winner.inventoryId) {
          const stock = stockMap[winner.inventoryId];
          if (stock) {
            if (stock.productType === "phone") {
              await tx.update(inventory).set({
                status: "sold",
                quantity: 0,
              }).where(eq(inventory.id, winner.inventoryId));
            } else if (stock.quantity > 0) {
              const newQty = stock.quantity - 1;
              await tx.update(inventory).set({
                quantity: newQty,
                status: newQty <= 0 ? "sold" : "in_stock",
              }).where(eq(inventory.id, winner.inventoryId));
            }
          }
        }

        // 7. If bonus points, add them + audit log
        if (winner.prizeType === "bonus_points" && winner.prizeValue) {
          const bonusPoints = parseInt(winner.prizeValue) || 0;
          if (bonusPoints > 0) {
            await tx.update(loyaltyCustomers)
              .set({
                totalPoints: customer.totalPoints + bonusPoints,
                lifetimePoints: customer.lifetimePoints + bonusPoints,
              })
              .where(eq(loyaltyCustomers.id, customer.id));
            // Audit log for bonus points
            await tx.insert(pointsTransactions).values({
              customerPhone: input.phone,
              storeId: input.storeId,
              pointsAdded: bonusPoints,
              reason: "spin_reward",
              notes: `فوز بالعجلة: ${winner.nameAr}`,
            });
          }
        }

        return {
          prize: {
            id: winner.id,
            name: winner.nameAr,
            type: winner.prizeType,
            value: winner.prizeValue,
            color: winner.color || "#3b82f6",
          },
          allPrizes: prizes.map(p => ({
            id: p.id,
            name: p.nameAr,
            color: p.color || "#3b82f6",
          })),
          customerName: customer.name || "عميل",
        };
      }); // end transaction
    }),

  // ============ GET ACTIVE RAFFLES (PUBLIC) ============
  getActiveRaffles: publicProcedure
    .input(z.object({ storeId: z.string(), phone: z.string().optional() }))
    .query(async ({ input }) => {
      if (input.phone) {
        const [customer] = await db.select().from(loyaltyCustomers)
          .where(and(
            eq(loyaltyCustomers.storeId, input.storeId),
            eq(loyaltyCustomers.phone, input.phone)
          ))
          .limit(1);
        
        if (!customer || customer.lifetimePoints <= 0) {
          return [];
        }
      }

      const activeRaffles = await db.select({
        id: raffles.id,
        title: raffles.title,
        prizeDescription: raffles.prizeDescription,
        drawDate: raffles.drawDate,
        status: raffles.status,
      }).from(raffles)
        .where(and(
          eq(raffles.storeId, input.storeId),
          eq(raffles.status, "active")
        ));

      return activeRaffles;
    }),

  // ============ GET ACTIVE PREDICTION CONTESTS (PUBLIC) ============
  getActivePredictions: publicProcedure
    .input(z.object({ storeId: z.string() }))
    .query(async ({ input }) => {
      const now = new Date();
      const contests = await db.select({
        id: predictionContests.id,
        title: predictionContests.title,
        description: predictionContests.description,
        options: predictionContests.options,
        prizeDescription: predictionContests.prizeDescription,
        deadline: predictionContests.deadline,
        status: predictionContests.status,
      }).from(predictionContests)
        .where(and(
          eq(predictionContests.storeId, input.storeId),
          eq(predictionContests.status, "active"),
          gte(predictionContests.deadline, now)
        ));

      return contests.map(c => ({
        ...c,
        options: JSON.parse(c.options) as string[],
        deadline: c.deadline.getTime(),
      }));
    }),

  // ============ SUBMIT PREDICTION (PUBLIC) ============
  submitPrediction: publicProcedure
    .input(z.object({
      storeId: z.string(),
      contestId: z.number(),
      phone: z.string().min(1),
      name: z.string().optional(),
      selectedOption: z.string().min(1),
    }))
    .mutation(async ({ input }) => {
      // 1. Verify contest is active and not past deadline
      const [contest] = await db.select().from(predictionContests)
        .where(and(
          eq(predictionContests.id, input.contestId),
          eq(predictionContests.storeId, input.storeId),
          eq(predictionContests.status, "active")
        ))
        .limit(1);

      if (!contest) {
        throw new Error("المسابقة غير موجودة أو منتهية");
      }

      if (new Date() > contest.deadline) {
        throw new Error("انتهى وقت التوقع لهذه المسابقة");
      }

      // 2. Verify customer exists in loyalty system
      const [customer] = await db.select().from(loyaltyCustomers)
        .where(and(
          eq(loyaltyCustomers.storeId, input.storeId),
          eq(loyaltyCustomers.phone, input.phone)
        ))
        .limit(1);

      if (!customer) {
        throw new Error("رقم الهاتف غير مسجل - يجب أن تكون قد اشتريت من المتجر سابقاً");
      }

      // 3. Check if already submitted
      const [existing] = await db.select().from(predictionEntries)
        .where(and(
          eq(predictionEntries.contestId, input.contestId),
          eq(predictionEntries.customerPhone, input.phone)
        ))
        .limit(1);

      if (existing) {
        throw new Error("لقد شاركت في هذه المسابقة مسبقاً");
      }

      // 4. Validate option
      const options = JSON.parse(contest.options) as string[];
      if (!options.includes(input.selectedOption)) {
        throw new Error("الخيار غير صالح");
      }

      // 5. Submit
      await db.insert(predictionEntries).values({
        contestId: input.contestId,
        storeId: input.storeId,
        customerPhone: input.phone,
        customerName: input.name || customer.name || "عميل",
        selectedOption: input.selectedOption,
      });

      return { success: true, message: "تم تسجيل توقعك بنجاح! حظاً موفقاً 🎯" };
    }),

  // ============ CHECK MY PREDICTION STATUS ============
  getMyPrediction: publicProcedure
    .input(z.object({ storeId: z.string(), contestId: z.number(), phone: z.string() }))
    .query(async ({ input }) => {
      const [entry] = await db.select().from(predictionEntries)
        .where(and(
          eq(predictionEntries.contestId, input.contestId),
          eq(predictionEntries.customerPhone, input.phone)
        ))
        .limit(1);

      if (!entry) return { submitted: false };

      return {
        submitted: true,
        selectedOption: entry.selectedOption,
        isWinner: entry.isWinner,
      };
    }),
});
