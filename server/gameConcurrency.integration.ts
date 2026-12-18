import { randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const enabled = process.env.RUN_LOCAL_GAME_RACE === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== "127.0.0.1" || url.port !== "3307" || url.pathname !== "/milon_current_test") {
    throw new Error("Game race tests require the dedicated local synthetic MySQL database.");
  }
}

(enabled ? describe : describe.skip)("public game spin limit on isolated MySQL 8", () => {
  it("commits only one spin for simultaneous requests from the same customer", async () => {
    const { db, schema } = await import("./db");
    const { publicGameRouter } = await import("./publicGameRouter");
    const storeId = `game-race-${nanoid(12)}`;
    const userId = `game-owner-${nanoid(8)}`;
    const token = nanoid(32);
    const phone = "07700000001";
    await db.insert(schema.loyaltySettings).values({
      id: randomInt(100_000, 2_000_000_000), storeId, userId, isActive: true,
      gameEnabled: true, spinLimitPerDay: 1, gameToken: token,
    });
    await db.insert(schema.loyaltyCustomers).values({ storeId, userId, phone, name: "LAB customer" });
    await db.insert(schema.wheelPrizes).values({
      storeId, userId, name: "No award", nameAr: "لا شيء", realCost: "0.0000",
      probability: "1.0000", prizeType: "nothing", isActive: true,
    });
    const caller = publicGameRouter.createCaller({ req: {} as any, res: {} as any, user: null });
    const outcomes = await Promise.allSettled([caller.spin({ token, phone }), caller.spin({ token, phone })]);
    expect(outcomes.filter((o) => o.status === "fulfilled"), JSON.stringify(outcomes.map((o) => o.status === "rejected" ? String(o.reason?.message ?? o.reason) : "fulfilled"))).toHaveLength(1);
    expect(outcomes.filter((o) => o.status === "rejected")).toHaveLength(1);
    const spins = await db.select().from(schema.spinLog)
      .where(and(eq(schema.spinLog.storeId, storeId), eq(schema.spinLog.customerPhone, phone)));
    expect(spins).toHaveLength(1);

    await db.update(schema.loyaltySettings).set({ spinLimitPerDay: 0 })
      .where(eq(schema.loyaltySettings.storeId, storeId));
    await expect(caller.getRemainingSpins({ token, phone })).resolves.toMatchObject({ limit: 0 });
    await caller.spin({ token, phone });
    await caller.spin({ token, phone });
    const unlimitedSpins = await db.select().from(schema.spinLog)
      .where(and(eq(schema.spinLog.storeId, storeId), eq(schema.spinLog.customerPhone, phone)));
    expect(unlimitedSpins).toHaveLength(3);
  }, 25_000);
});
