import { describe, expect, it } from "vitest";
import { businessDate } from "../shared/businessDate";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

// This is a real write test, never a production smoke test. It is opt-in even
// within the database integration suite and restricted to this local lab.
const enabled = process.env.RUN_LOCAL_FINANCIAL_RACE === "1";
if (enabled) {
  assertDatabaseIntegrationEnvironment();
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== "127.0.0.1" || url.port !== "3307" || url.pathname !== "/milon_current_test") {
    throw new Error("The financial race test requires the dedicated local MySQL lab at 127.0.0.1:3307/milon_current_test.");
  }
}

const integration = enabled ? describe : describe.skip;

integration("cash sale concurrency on isolated MySQL 8", () => {
  it("sells a single available unit once and posts exactly one cash and journal entry", async () => {
    const { db, schema } = await import("./db");
    const { salesRouter } = await import("./salesRouter");
    const storeId = `race-${nanoid(12)}`;
    const itemId = `race-item-${nanoid(12)}`;
    const sessionId = `race-cash-${nanoid(12)}`;
    const saleDate = businessDate();
    const userId = `race-owner-${nanoid(8)}`;

    // Synthetic fixture stays in the dedicated lab for post-run reconciliation.
    await db.insert(schema.inventory).values({
      id: itemId,
      storeId,
      userId,
      productType: "accessory",
      name: "LAB concurrency fixture",
      quantity: 1,
      status: "in_stock",
      salePriceDinar: 15_000,
      totalCostDinar: 10_000,
    });
    await db.insert(schema.cashRegisterSessions).values({
      id: sessionId,
      storeId,
      sessionDate: saleDate,
      openedBy: "LAB",
      status: "open",
      openingBalanceIQD: 0,
    });

    const caller = salesRouter.createCaller({
      req: {} as any,
      res: {} as any,
      user: { userId, storeId, role: "store_admin", name: "LAB owner" },
    });
    const input = {
      sellerName: "LAB owner",
      customerName: "LAB customer",
      saleDate,
      paymentMethod: "cash" as const,
      saleType: "cash" as const,
      items: [{ inventoryId: itemId, productType: "accessory" as const, name: "LAB concurrency fixture", quantity: 1, priceDinar: 15_000, priceUSD: 0 }],
    };

    const outcomes = await Promise.allSettled([caller.create(input), caller.create(input)]);
    const success = outcomes.filter((item) => item.status === "fulfilled");
    const failures = outcomes.filter((item) => item.status === "rejected");
    const [stock] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, itemId));
    const sales = await db.select().from(schema.sales).where(eq(schema.sales.storeId, storeId));
    const items = await db.select().from(schema.saleItems).where(eq(schema.saleItems.storeId, storeId));
    const cash = await db.select().from(schema.cashRegisterTransactions)
      .where(and(eq(schema.cashRegisterTransactions.storeId, storeId), eq(schema.cashRegisterTransactions.referenceType, "sale")));
    const journal = await db.select().from(schema.journalEntries)
      .where(and(eq(schema.journalEntries.storeId, storeId), eq(schema.journalEntries.referenceType, "sale")));
    const movements = await db.select().from(schema.inventoryMovements)
      .where(and(eq(schema.inventoryMovements.storeId, storeId), eq(schema.inventoryMovements.referenceType, "sale")));

    expect(success, JSON.stringify(outcomes.map((o) => o.status === "rejected" ? String(o.reason?.message ?? o.reason) : "fulfilled"))).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(stock?.quantity).toBe(0);
    expect(stock?.status).toBe("sold");
    expect(sales).toHaveLength(1);
    expect(items).toHaveLength(1);
    expect(cash).toHaveLength(1);
    expect(cash[0].amountIQD).toBe(15_000);
    expect(journal).toHaveLength(1);
    expect(journal[0].debitAmountIQD).toBe(15_000);
    expect(movements).toHaveLength(1);
  }, 25_000);

  it("accepts two simultaneous sales of different items with unique invoices and complete postings", async () => {
    const { db, schema } = await import("./db");
    const { salesRouter } = await import("./salesRouter");
    const storeId = `parallel-${nanoid(12)}`;
    const sessionId = `parallel-cash-${nanoid(12)}`;
    const saleDate = businessDate();
    const userId = `parallel-owner-${nanoid(8)}`;
    const itemIds = [`parallel-item-${nanoid(12)}`, `parallel-item-${nanoid(12)}`];
    for (const id of itemIds) {
      await db.insert(schema.inventory).values({ id, storeId, userId, productType: "accessory", name: "LAB parallel item", quantity: 1, status: "in_stock", totalCostDinar: 10_000 });
    }
    await db.insert(schema.cashRegisterSessions).values({ id: sessionId, storeId, sessionDate: saleDate, openedBy: "LAB", status: "open", openingBalanceIQD: 0 });
    const caller = salesRouter.createCaller({
      req: {} as any,
      res: {} as any,
      user: { userId, storeId, role: "store_admin", name: "LAB owner" },
    });
    const makeInput = (id: string) => ({
      sellerName: "LAB owner", customerName: "LAB customer", saleDate,
      paymentMethod: "cash" as const, saleType: "cash" as const,
      items: [{ inventoryId: id, productType: "accessory" as const, name: "LAB parallel item", quantity: 1, priceDinar: 15_000, priceUSD: 0 }],
    });
    const outcomes = await Promise.allSettled(itemIds.map((id) => caller.create(makeInput(id))));
    expect(outcomes.filter((o) => o.status === "fulfilled"), JSON.stringify(outcomes.map((o) => o.status === "rejected" ? String(o.reason?.message ?? o.reason) : "fulfilled"))).toHaveLength(2);
    const sales = await db.select().from(schema.sales).where(eq(schema.sales.storeId, storeId));
    const cash = await db.select().from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId, storeId), eq(schema.cashRegisterTransactions.referenceType, "sale")));
    const journal = await db.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId, storeId), eq(schema.journalEntries.referenceType, "sale")));
    expect(new Set(sales.map((s) => s.invoiceNumber)).size).toBe(2);
    expect(sales).toHaveLength(2);
    expect(cash).toHaveLength(2);
    expect(journal).toHaveLength(2);
  }, 25_000);
});
