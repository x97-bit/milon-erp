import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, sql, and } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

assertDatabaseIntegrationEnvironment();

let db: typeof import("./db")["db"];
let schema: typeof import("./db")["schema"];

describe("Accounting System", () => {
  let testExpenseId: string;
  let testSaleId: string;
  let testSaleItemId: string;
  let testInventoryId: string;
  const testDate = new Date().toISOString().split("T")[0];

  beforeAll(async () => {
    ({ db, schema } = await import("./db"));
    // Create a test inventory item with purchase cost
    testInventoryId = `test-inv-${nanoid(8)}`;
    await db.insert(schema.inventory).values({
      id: testInventoryId,
      userId: "admin",
      name: "iPhone 15 Pro",
      model: "iPhone 15 Pro",
      color: "Black",
      imei: `TEST-IMEI-${nanoid(6)}`,
      storage: "256GB",
      purchasePriceDinar: 500000,
      totalCostDinar: 520000, // includes maintenance
      maintenanceCostDinar: 20000,
      status: "in_stock",
    });
  });

  afterAll(async () => {
    // Clean up test data
    if (testExpenseId) {
      await db.delete(schema.expenses).where(eq(schema.expenses.id, testExpenseId));
    }
    if (testSaleItemId) {
      await db.delete(schema.saleItems).where(eq(schema.saleItems.id, testSaleItemId));
    }
    if (testSaleId) {
      await db.delete(schema.sales).where(eq(schema.sales.id, testSaleId));
    }
    if (testInventoryId) {
      await db.delete(schema.inventory).where(eq(schema.inventory.id, testInventoryId));
    }
  });

  it("should create an expense record", async () => {
    testExpenseId = `test-exp-${nanoid(8)}`;
    await db.insert(schema.expenses).values({
      id: testExpenseId,
      userId: "admin",
      category: "rent",
      description: "Monthly rent payment",
      amountDinar: 750000,
      expenseDate: testDate,
      paymentMethod: "cash",
    });

    const [expense] = await db
      .select()
      .from(schema.expenses)
      .where(eq(schema.expenses.id, testExpenseId));

    expect(expense).toBeDefined();
    expect(expense.category).toBe("rent");
    expect(expense.amountDinar).toBe(750000);
    expect(expense.paymentMethod).toBe("cash");
    expect(expense.expenseDate).toBe(testDate);
  });

  it("should update an expense record", async () => {
    await db
      .update(schema.expenses)
      .set({ amountDinar: 800000, description: "Updated rent" })
      .where(eq(schema.expenses.id, testExpenseId));

    const [expense] = await db
      .select()
      .from(schema.expenses)
      .where(eq(schema.expenses.id, testExpenseId));

    expect(expense.amountDinar).toBe(800000);
    expect(expense.description).toBe("Updated rent");
  });

  it("should create a sale with purchase cost tracking", async () => {
    testSaleId = `test-sale-${nanoid(8)}`;
    testSaleItemId = `test-si-${nanoid(8)}`;

    // Create sale
    await db.insert(schema.sales).values({
      id: testSaleId,
      userId: "admin",
      sellerName: "Test Seller",
      customerName: "Test Customer",
      saleDate: testDate,
      invoiceNumber: `TEST-${nanoid(4)}`,
      totalPriceDinar: 700000,
      totalPriceUSD: 0,
    });

    // Create sale item with purchase cost from inventory
    const [invItem] = await db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.id, testInventoryId));

    const purchaseCostDinar = invItem.totalCostDinar || invItem.purchasePriceDinar || 0;

    await db.insert(schema.saleItems).values({
      id: testSaleItemId,
      saleId: testSaleId,
      inventoryId: testInventoryId,
      name: "iPhone 15 Pro",
      model: "iPhone 15 Pro",
      color: "Black",
      imei: invItem.imei,
      storage: "256GB",
      priceDinar: 700000,
      priceUSD: 0,
      purchaseCostDinar,
    });

    // Mark inventory as sold
    await db
      .update(schema.inventory)
      .set({ status: "sold", saleId: testSaleId })
      .where(eq(schema.inventory.id, testInventoryId));

    // Verify sale item has purchase cost
    const [saleItem] = await db
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.id, testSaleItemId));

    expect(saleItem).toBeDefined();
    expect(saleItem.purchaseCostDinar).toBe(520000);
    expect(saleItem.priceDinar).toBe(700000);
  });

  it("should calculate profit correctly per sale item", async () => {
    const [saleItem] = await db
      .select()
      .from(schema.saleItems)
      .where(eq(schema.saleItems.id, testSaleItemId));

    const profit = (saleItem.priceDinar || 0) - (saleItem.purchaseCostDinar || 0);
    expect(profit).toBe(180000); // 700000 - 520000
  });

  it("should aggregate expenses by category", async () => {
    const result = await db
      .select({
        category: schema.expenses.category,
        total: sql<number>`SUM(${schema.expenses.amountDinar})`,
        count: sql<number>`COUNT(*)`,
      })
      .from(schema.expenses)
      .where(eq(schema.expenses.id, testExpenseId))
      .groupBy(schema.expenses.category);

    expect(result.length).toBe(1);
    expect(result[0].category).toBe("rent");
    expect(Number(result[0].total)).toBe(800000);
    expect(Number(result[0].count)).toBe(1);
  });

  it("should calculate daily financial summary", async () => {
    // Get phone sales for the test date
    const phoneSalesResult = await db
      .select({
        totalDinar: sql<number>`SUM(${schema.sales.totalPriceDinar})`,
        count: sql<number>`COUNT(*)`,
      })
      .from(schema.sales)
      .where(eq(schema.sales.id, testSaleId));

    const phoneSalesRevenue = Number(phoneSalesResult[0]?.totalDinar) || 0;
    expect(phoneSalesRevenue).toBe(700000);

    // Get costs
    const costResult = await db
      .select({
        totalCost: sql<number>`SUM(${schema.saleItems.purchaseCostDinar})`,
      })
      .from(schema.saleItems)
      .where(eq(schema.saleItems.saleId, testSaleId));

    const totalCost = Number(costResult[0]?.totalCost) || 0;
    expect(totalCost).toBe(520000);

    // Get expenses
    const expResult = await db
      .select({
        totalDinar: sql<number>`SUM(${schema.expenses.amountDinar})`,
      })
      .from(schema.expenses)
      .where(eq(schema.expenses.id, testExpenseId));

    const totalExpenses = Number(expResult[0]?.totalDinar) || 0;
    expect(totalExpenses).toBe(800000);

    // Calculate profit
    const grossProfit = phoneSalesRevenue - totalCost;
    const netProfit = grossProfit - totalExpenses;

    expect(grossProfit).toBe(180000); // 700000 - 520000
    expect(netProfit).toBe(-620000); // 180000 - 800000 (loss because rent is high)
  });

  it("should delete expense and verify removal", async () => {
    await db.delete(schema.expenses).where(eq(schema.expenses.id, testExpenseId));

    const [deleted] = await db
      .select()
      .from(schema.expenses)
      .where(eq(schema.expenses.id, testExpenseId));

    expect(deleted).toBeUndefined();
    testExpenseId = ""; // Mark as cleaned up
  });
});
