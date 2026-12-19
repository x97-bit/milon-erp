import { z } from "zod";
import { router, publicProcedure } from "./trpc";
import { publicCapabilityRateLimit, spinCustomerRateLimit, spinRateLimit } from "./middleware/trpcRateLimit";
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
import { eq, and, gte, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { legacyLoyaltyOnly } from "./customerLoyalty";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { customerCapabilitySatisfied } from "./publicGameCapability";
const tokenSchema = z.string().trim().min(16).max(128);
// TEN-05: optional customer-bound capability, required when PUBLIC_GAME_REQUIRE_CUSTOMER_CAPABILITY=1.
const capabilitySchema = z.string().trim().max(200).optional();
const phoneSchema = z.string().trim().min(7).max(24).transform(value => value.replace(/[\s()-]/g, "")).refine(
  value => /^\+?\d{7,15}$/.test(value),
  { message: "رقم الهاتف غير صالح" },
);

type PublicTokenType = "game" | "prediction" | "raffle";
type QueryExecutor = Pick<typeof db, "select">;

async function resolvePublicGameContext(executor: QueryExecutor, token: string) {
  const [gameSettings] = await executor.select().from(loyaltySettings)
    .where(eq(loyaltySettings.gameToken, token))
    .limit(1);
  if (gameSettings) {
    return { settings: gameSettings, tokenType: "game" as const, linkedContestId: null, linkedRaffleId: null };
  }

  const [contest] = await executor.select().from(predictionContests)
    .where(and(eq(predictionContests.contestToken, token), eq(predictionContests.status, "active")))
    .limit(1);
  if (contest) {
    const [settings] = await executor.select().from(loyaltySettings)
      .where(eq(loyaltySettings.storeId, contest.storeId))
      .limit(1);
    if (settings) {
      return { settings, tokenType: "prediction" as const, linkedContestId: contest.id, linkedRaffleId: null };
    }
  }

  const [raffle] = await executor.select().from(raffles)
    .where(and(eq(raffles.raffleToken, token), eq(raffles.status, "active")))
    .limit(1);
  if (raffle) {
    const [settings] = await executor.select().from(loyaltySettings)
      .where(eq(loyaltySettings.storeId, raffle.storeId))
      .limit(1);
    if (settings) {
      return { settings, tokenType: "raffle" as const, linkedContestId: null, linkedRaffleId: raffle.id };
    }
  }

  return null;
}

function isContextEnabled(context: Awaited<ReturnType<typeof resolvePublicGameContext>>) {
  if (!context) return false;
  if (!context.settings.isActive) return false;
  return context.tokenType !== "game" || context.settings.gameEnabled;
}

function requireEnabledContext(
  context: Awaited<ReturnType<typeof resolvePublicGameContext>>,
  allowedTypes?: PublicTokenType[],
) {
  if (!isContextEnabled(context) || (allowedTypes && !allowedTypes.includes(context!.tokenType))) {
    throw new TRPCError({ code: "NOT_FOUND", message: "الرابط غير صالح أو منتهي الصلاحية" });
  }
  return context!;
}

/** TEN-05: a phone number alone never authenticates a customer when enforcement is on. */
function requireCustomerCapability(capability: string | undefined, storeId: string, phone: string) {
  if (!customerCapabilitySatisfied(capability, storeId, phone)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "الرابط غير صالح أو منتهي الصلاحية" });
  }
}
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
  checkStatus: publicProcedure
    .use(publicCapabilityRateLimit)
    .input(z.object({ token: tokenSchema }))
    .query(async ({ input }) => {
      const context = await resolvePublicGameContext(db, input.token);
      if (!context) {
        return { enabled: false, message: "الرابط غير صالح أو منتهي الصلاحية", tokenType: "game" as const, linkedContestId: null, linkedRaffleId: null };
      }
      const enabled = isContextEnabled(context);
      return {
        enabled,
        message: enabled ? "" : (context.settings.gameDisabledMessage || "اللعبة غير متاحة حالياً - ترقب!"),
        tokenType: context.tokenType,
        linkedContestId: context.linkedContestId,
        linkedRaffleId: context.linkedRaffleId,
      };
    }),

  verifyCustomer: publicProcedure
    .use(publicCapabilityRateLimit)
    .input(z.object({ token: tokenSchema, phone: phoneSchema, capability: capabilitySchema }))
    .mutation(async ({ input }) => {
      const context = requireEnabledContext(await resolvePublicGameContext(db, input.token));
      requireCustomerCapability(input.capability, context.settings.storeId, input.phone);
      const [customer] = await db.select({ id: loyaltyCustomers.id }).from(loyaltyCustomers)
        .where(and(eq(loyaltyCustomers.storeId, context.settings.storeId), eq(loyaltyCustomers.phone, input.phone), legacyLoyaltyOnly()))
        .limit(1);
      if (!customer) {
        return { verified: false, reason: "تعذر التحقق من الأهلية" };
      }
      // Public verification intentionally returns eligibility only, never profile or balance data.
      return { verified: true };
    }),

  getRemainingSpins: publicProcedure
    .use(publicCapabilityRateLimit)
    .input(z.object({ token: tokenSchema, phone: phoneSchema, capability: capabilitySchema }))
    .query(async ({ input }) => {
      const context = requireEnabledContext(await resolvePublicGameContext(db, input.token), ["game"]);
      requireCustomerCapability(input.capability, context.settings.storeId, input.phone);
      const spinLimit = context.settings.spinLimitPerDay ?? 1;
      if (spinLimit === 0) return { remaining: 999, limit: 0 };
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const [spinCount] = await db.select({ count: sql<number>`COUNT(*)` }).from(spinLog)
        .where(and(
          eq(spinLog.storeId, context.settings.storeId),
          eq(spinLog.customerPhone, input.phone),
          gte(spinLog.createdAt, todayStart),
        ));
      const used = Number(spinCount?.count) || 0;
      return { remaining: Math.max(0, spinLimit - used), limit: spinLimit };
    }),

  getWheelPrizes: publicProcedure
    .use(publicCapabilityRateLimit)
    .input(z.object({ token: tokenSchema }))
    .query(async ({ input }) => {
      const context = requireEnabledContext(await resolvePublicGameContext(db, input.token), ["game"]);
      return db.select({
        id: wheelPrizes.id,
        nameAr: wheelPrizes.nameAr,
        color: wheelPrizes.color,
        prizeType: wheelPrizes.prizeType,
      }).from(wheelPrizes).where(and(
        eq(wheelPrizes.storeId, context.settings.storeId),
        eq(wheelPrizes.isActive, true),
      ));
    }),

  spin: publicProcedure
    .use(publicCapabilityRateLimit)
    .use(spinRateLimit)
    .use(spinCustomerRateLimit)
    .input(z.object({ token: tokenSchema, phone: phoneSchema, capability: capabilitySchema }))
    .mutation(async ({ input }) => db.transaction(async (tx) => {
      const context = requireEnabledContext(await resolvePublicGameContext(tx, input.token), ["game"]);
      const storeId = context.settings.storeId;
      requireCustomerCapability(input.capability, storeId, input.phone);
      const customerRows = await tx.execute(sql`
        SELECT id, user_id AS userId, name, total_points AS totalPoints,
               lifetime_points AS lifetimePoints
        FROM loyalty_customers
        WHERE store_id = ${storeId} AND phone = ${input.phone}
          ${customerDirectoryEnabled() ? sql`AND customer_profile_id IS NULL` : sql``}
        LIMIT 1 FOR UPDATE
      `);
      const customer = ((customerRows as any)[0] || [])[0] as {
        id: number; userId: string; name: string | null; totalPoints: number; lifetimePoints: number;
      } | undefined;
      if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "تعذر التحقق من الأهلية" });

      const spinLimit = context.settings.spinLimitPerDay ?? 1;
      if (spinLimit > 0) {
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        // resolvePublicGameContext already established an RR snapshot before
        // we locked the customer. Use a current locking read for the limit;
        // otherwise a waiting second spin may count the old snapshot.
        const [spinCount] = await tx.select({ count: sql<number>`COUNT(*)` }).from(spinLog)
          .where(and(eq(spinLog.storeId, storeId), eq(spinLog.customerPhone, input.phone), gte(spinLog.createdAt, todayStart)))
          .for("update");
        if ((Number(spinCount?.count) || 0) >= spinLimit) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `لقد استنفدت محاولاتك اليوم (${spinLimit} دورة/يوم). عد غداً!` });
        }
      }

      const allActivePrizes = await tx.select().from(wheelPrizes)
        .where(and(eq(wheelPrizes.storeId, storeId), eq(wheelPrizes.isActive, true)));
      const inventoryPrizeIds = allActivePrizes
        .filter(prize => prize.prizeType === "inventory_item" && prize.inventoryId)
        .map(prize => prize.inventoryId!);

      const stockMap: Record<string, { quantity: number; status: string; productType: string }> = {};
      if (inventoryPrizeIds.length > 0) {
        const stockItems = await tx.execute(sql`
          SELECT id, quantity, status, product_type AS productType
          FROM inventory
          WHERE store_id = ${storeId}
            AND id IN (${sql.join(inventoryPrizeIds.map(id => sql`${id}`), sql`, `)})
          FOR UPDATE
        `);
        for (const item of ((stockItems as any)[0] || [])) {
          stockMap[item.id] = { quantity: item.quantity, status: item.status, productType: item.productType };
        }
      }

      const prizes = allActivePrizes.filter(prize => {
        if (prize.prizeType !== "inventory_item" || !prize.inventoryId) return true;
        const stock = stockMap[prize.inventoryId];
        if (!stock || stock.status !== "in_stock") return false;
        return stock.productType === "phone" || stock.quantity > 0;
      });
      if (prizes.length === 0) throw new TRPCError({ code: "CONFLICT", message: "لا توجد جوائز مفعلة حالياً" });
      const winner = spinWheelRandom(prizes);

      await tx.insert(spinLog).values({
        userId: context.settings.userId,
        storeId,
        customerPhone: input.phone,
        invoiceId: "game_page",
        prizeName: winner.nameAr,
        prizeCost: winner.realCost,
        prizeType: winner.prizeType,
        prizeValue: winner.prizeValue,
        isRedeemed: winner.prizeType === "nothing",
      });

      if (winner.prizeType === "inventory_item" && winner.inventoryId) {
        const stock = stockMap[winner.inventoryId];
        if (!stock) throw new TRPCError({ code: "CONFLICT", message: "الجائزة لم تعد متاحة" });
        if (stock.productType === "phone") {
          await tx.update(inventory).set({ status: "sold", quantity: 0 }).where(and(
            eq(inventory.id, winner.inventoryId), eq(inventory.storeId, storeId), eq(inventory.status, "in_stock"),
          ));
        } else {
          const nextQuantity = stock.quantity - 1;
          if (nextQuantity < 0) throw new TRPCError({ code: "CONFLICT", message: "الجائزة لم تعد متاحة" });
          await tx.update(inventory).set({ quantity: nextQuantity, status: nextQuantity === 0 ? "sold" : "in_stock" }).where(and(
            eq(inventory.id, winner.inventoryId), eq(inventory.storeId, storeId), eq(inventory.status, "in_stock"),
          ));
        }
      }

      if (winner.prizeType === "bonus_points" && winner.prizeValue) {
        const bonusPoints = Number.parseInt(winner.prizeValue, 10) || 0;
        if (bonusPoints > 0) {
          await tx.update(loyaltyCustomers).set({
            totalPoints: customer.totalPoints + bonusPoints,
            lifetimePoints: customer.lifetimePoints + bonusPoints,
          }).where(and(eq(loyaltyCustomers.id, customer.id), eq(loyaltyCustomers.storeId, storeId)));
          await tx.insert(pointsTransactions).values({
            userId: context.settings.userId,
            customerPhone: input.phone,
            storeId,
            pointsAdded: bonusPoints,
            reason: "spin_reward",
            notes: `فوز بالعجلة: ${winner.nameAr}`,
          });
        }
      }

      return {
        prize: { id: winner.id, name: winner.nameAr, type: winner.prizeType, value: winner.prizeValue, color: winner.color || "#3b82f6" },
        allPrizes: prizes.map(prize => ({ id: prize.id, name: prize.nameAr, color: prize.color || "#3b82f6" })),
      };
    })),

  getActiveRaffles: publicProcedure
    .use(publicCapabilityRateLimit)
    .input(z.object({ token: tokenSchema, phone: phoneSchema.optional(), capability: capabilitySchema }))
    .query(async ({ input }) => {
      const context = requireEnabledContext(await resolvePublicGameContext(db, input.token), ["game", "raffle"]);
      if (input.phone) {
        requireCustomerCapability(input.capability, context.settings.storeId, input.phone);
        const [customer] = await db.select({ lifetimePoints: loyaltyCustomers.lifetimePoints }).from(loyaltyCustomers)
          .where(and(eq(loyaltyCustomers.storeId, context.settings.storeId), eq(loyaltyCustomers.phone, input.phone), legacyLoyaltyOnly())).limit(1);
        if (!customer || customer.lifetimePoints <= 0) return [];
      }
      const conditions = [eq(raffles.storeId, context.settings.storeId), eq(raffles.status, "active")];
      if (context.tokenType === "raffle" && context.linkedRaffleId !== null) conditions.push(eq(raffles.id, context.linkedRaffleId));
      return db.select({ id: raffles.id, title: raffles.title, prizeDescription: raffles.prizeDescription, drawDate: raffles.drawDate, status: raffles.status })
        .from(raffles).where(and(...conditions));
    }),

  getActivePredictions: publicProcedure
    .use(publicCapabilityRateLimit)
    .input(z.object({ token: tokenSchema }))
    .query(async ({ input }) => {
      const context = requireEnabledContext(await resolvePublicGameContext(db, input.token), ["game", "prediction"]);
      const now = new Date();
      const conditions = [
        eq(predictionContests.storeId, context.settings.storeId),
        eq(predictionContests.status, "active"),
        gte(predictionContests.deadline, now),
      ];
      if (context.tokenType === "prediction" && context.linkedContestId !== null) conditions.push(eq(predictionContests.id, context.linkedContestId));
      const contests = await db.select({
        id: predictionContests.id, title: predictionContests.title, description: predictionContests.description,
        options: predictionContests.options, prizeDescription: predictionContests.prizeDescription,
        deadline: predictionContests.deadline, status: predictionContests.status,
      }).from(predictionContests).where(and(...conditions));
      return contests.map(contest => ({ ...contest, options: JSON.parse(contest.options) as string[], deadline: contest.deadline.getTime() }));
    }),

  submitPrediction: publicProcedure
    .use(publicCapabilityRateLimit)
    .input(z.object({ token: tokenSchema, contestId: z.number().int().positive(), phone: phoneSchema, selectedOption: z.string().trim().min(1).max(200), capability: capabilitySchema }))
    .mutation(async ({ input }) => db.transaction(async tx => {
      const context = requireEnabledContext(await resolvePublicGameContext(tx, input.token), ["game", "prediction"]);
      requireCustomerCapability(input.capability, context.settings.storeId, input.phone);
      if (context.tokenType === "prediction" && context.linkedContestId !== input.contestId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "المسابقة غير موجودة أو منتهية" });
      }
      const [contest] = await tx.select().from(predictionContests).where(and(
        eq(predictionContests.id, input.contestId),
        eq(predictionContests.storeId, context.settings.storeId),
        eq(predictionContests.status, "active"),
      )).limit(1);
      if (!contest || new Date() > contest.deadline) throw new TRPCError({ code: "NOT_FOUND", message: "المسابقة غير موجودة أو منتهية" });
      const [customer] = await tx.select({ name: loyaltyCustomers.name }).from(loyaltyCustomers).where(and(
        eq(loyaltyCustomers.storeId, context.settings.storeId), eq(loyaltyCustomers.phone, input.phone), legacyLoyaltyOnly(),
      )).limit(1);
      if (!customer) throw new TRPCError({ code: "NOT_FOUND", message: "تعذر التحقق من الأهلية" });
      const [existing] = await tx.select({ id: predictionEntries.id }).from(predictionEntries).where(and(
        eq(predictionEntries.contestId, input.contestId), eq(predictionEntries.storeId, context.settings.storeId),
        eq(predictionEntries.customerPhone, input.phone),
      )).limit(1);
      if (existing) throw new TRPCError({ code: "CONFLICT", message: "لقد شاركت في هذه المسابقة مسبقاً" });
      const options = JSON.parse(contest.options) as string[];
      if (!options.includes(input.selectedOption)) throw new TRPCError({ code: "BAD_REQUEST", message: "الخيار غير صالح" });
      await tx.insert(predictionEntries).values({
        contestId: input.contestId,
        storeId: context.settings.storeId,
        customerPhone: input.phone,
        customerName: customer.name || "عميل",
        selectedOption: input.selectedOption,
      });
      return { success: true, message: "تم تسجيل توقعك بنجاح! حظاً موفقاً" };
    })),

  getMyPrediction: publicProcedure
    .use(publicCapabilityRateLimit)
    .input(z.object({ token: tokenSchema, contestId: z.number().int().positive(), phone: phoneSchema, capability: capabilitySchema }))
    .query(async ({ input }) => {
      const context = requireEnabledContext(await resolvePublicGameContext(db, input.token), ["game", "prediction"]);
      requireCustomerCapability(input.capability, context.settings.storeId, input.phone);
      if (context.tokenType === "prediction" && context.linkedContestId !== input.contestId) return { submitted: false };
      const [entry] = await db.select().from(predictionEntries).where(and(
        eq(predictionEntries.contestId, input.contestId),
        eq(predictionEntries.storeId, context.settings.storeId),
        eq(predictionEntries.customerPhone, input.phone),
      )).limit(1);
      if (!entry) return { submitted: false };
      return { submitted: true, selectedOption: entry.selectedOption, isWinner: entry.isWinner };
    }),
});
