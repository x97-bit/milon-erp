import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const enabled = process.env.RUN_LOCAL_LOYALTY_TEST === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== "127.0.0.1" || url.port !== "3307" || url.pathname !== "/milon_current_test") {
    throw new Error("Loyalty migration verification requires the dedicated migrated local MySQL lab.");
  }
}

(enabled ? describe : describe.skip)("loyalty settings on migrated local MySQL 8", () => {
  it("retains the legacy row, creates a distinct store row, and handles simultaneous first reads", async () => {
    const { db, pool, schema } = await import("./db");
    const { loyaltyRouter } = await import("./loyaltyRouter");
    const [idColumns] = await pool.query("SHOW COLUMNS FROM loyalty_settings LIKE 'id'");
    expect((idColumns as Array<{ Extra: string }>)[0]?.Extra).not.toContain("auto_increment");
    const original = await db.select().from(schema.loyaltySettings)
      .where(and(eq(schema.loyaltySettings.storeId, "lab-store-one"), eq(schema.loyaltySettings.userId, "lab-owner-one")));
    expect(original).toHaveLength(1);
    expect(original[0].id).toBe(1);

    const storeId = `loyalty-lab-${nanoid(12)}`;
    const userId = `loyalty-owner-${nanoid(8)}`;
    const caller = loyaltyRouter.createCaller({
      req: {} as any,
      res: {} as any,
      user: { userId, storeId, role: "store_admin", name: "LAB owner" },
    });
    const results = await Promise.all([caller.settings.get(), caller.settings.get()]);
    expect(results[0].id).toBe(results[1].id);
    expect(results[0].id).toBeGreaterThan(1);
    const rows = await db.select().from(schema.loyaltySettings)
      .where(and(eq(schema.loyaltySettings.storeId, storeId), eq(schema.loyaltySettings.userId, userId)));
    expect(rows).toHaveLength(1);
    await expect(caller.settings.update({ pointsPer1000Iqd: 3 })).resolves.toEqual({ success: true });
    await expect(caller.settings.update({})).resolves.toEqual({ success: true });
    expect((await caller.settings.get()).pointsPer1000Iqd).toBe(3);
    const link = await caller.settings.generateGameLink();
    expect(link.token).toMatch(/^[a-f0-9]{32}$/);
    expect((await caller.settings.getGameLink()).token).toBe(link.token);

    const [stillOriginal] = await db.select().from(schema.loyaltySettings)
      .where(eq(schema.loyaltySettings.id, 1));
    expect(stillOriginal.storeId).toBe("lab-store-one");
    expect(stillOriginal.pointsPer1000Iqd).toBe(1);
  }, 15_000);
});
