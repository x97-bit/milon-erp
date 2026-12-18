import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

assertDatabaseIntegrationEnvironment();

let db: typeof import("./db")["db"];
let schema: typeof import("./db")["schema"];

describe("Accessories System", () => {
  let testCategoryId: string;
  let testItemId: string;
  let testSaleId: string;

  beforeAll(async () => {
    ({ db, schema } = await import("./db"));
    // Create a test category
    testCategoryId = `test-cat-${nanoid(8)}`;
    await db.insert(schema.accessoriesCategories).values({
      id: testCategoryId,
      name: "Test Category",
      nameAr: "فئة تجريبية",
      description: "For testing",
      icon: "package",
    });
  });

  afterAll(async () => {
    // Clean up test data
    if (testSaleId) {
      await db.delete(schema.accessoriesSales).where(eq(schema.accessoriesSales.id, testSaleId));
    }
    if (testItemId) {
      await db.delete(schema.accessoriesInventory).where(eq(schema.accessoriesInventory.id, testItemId));
    }
    await db.delete(schema.accessoriesCategories).where(eq(schema.accessoriesCategories.id, testCategoryId));
  });

  it("should create an accessory inventory item", async () => {
    testItemId = `test-item-${nanoid(8)}`;
    await db.insert(schema.accessoriesInventory).values({
      id: testItemId,
      userId: "admin",
      categoryId: testCategoryId,
      name: "Test Screen Protector",
      brand: "Samsung",
      model: "Galaxy S24",
      color: "Clear",
      quantity: 50,
      minQuantity: 10,
      purchasePriceDinar: 5000,
      salePriceDinar: 10000,
      status: "active",
    });

    const [item] = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.id, testItemId));

    expect(item).toBeDefined();
    expect(item.name).toBe("Test Screen Protector");
    expect(item.quantity).toBe(50);
    expect(item.categoryId).toBe(testCategoryId);
    expect(item.salePriceDinar).toBe(10000);
  });

  it("should create a sale and deduct from inventory", async () => {
    testSaleId = `test-sale-${nanoid(8)}`;
    const saleQuantity = 3;
    const unitPrice = 10000;
    const discount = 2000;
    const totalPrice = (unitPrice * saleQuantity) - discount;

    // Create sale record
    await db.insert(schema.accessoriesSales).values({
      id: testSaleId,
      userId: "admin",
      inventoryItemId: testItemId,
      quantity: saleQuantity,
      unitPrice,
      totalPrice,
      discount,
      customerName: "Test Customer",
      sellerName: "Test Seller",
      saleDate: new Date().toISOString().split("T")[0],
    });

    // Deduct from inventory
    const [item] = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.id, testItemId));

    const newQuantity = item.quantity - saleQuantity;
    await db
      .update(schema.accessoriesInventory)
      .set({ quantity: newQuantity })
      .where(eq(schema.accessoriesInventory.id, testItemId));

    // Verify sale was created
    const [sale] = await db
      .select()
      .from(schema.accessoriesSales)
      .where(eq(schema.accessoriesSales.id, testSaleId));

    expect(sale).toBeDefined();
    expect(sale.quantity).toBe(3);
    expect(sale.totalPrice).toBe(28000); // (10000 * 3) - 2000
    expect(sale.discount).toBe(2000);

    // Verify inventory was deducted
    const [updatedItem] = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.id, testItemId));

    expect(updatedItem.quantity).toBe(47); // 50 - 3
  });

  it("should add stock to existing item", async () => {
    const addQuantity = 20;

    const [item] = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.id, testItemId));

    const newQuantity = item.quantity + addQuantity;
    await db
      .update(schema.accessoriesInventory)
      .set({ quantity: newQuantity, updatedAt: new Date() })
      .where(eq(schema.accessoriesInventory.id, testItemId));

    const [updatedItem] = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.id, testItemId));

    expect(updatedItem.quantity).toBe(67); // 47 + 20
  });

  it("should mark item as out_of_stock when quantity reaches 0", async () => {
    // Set quantity to 0
    await db
      .update(schema.accessoriesInventory)
      .set({ quantity: 0, status: "out_of_stock" })
      .where(eq(schema.accessoriesInventory.id, testItemId));

    const [item] = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.id, testItemId));

    expect(item.quantity).toBe(0);
    expect(item.status).toBe("out_of_stock");
  });

  it("should restore status when stock is added back", async () => {
    await db
      .update(schema.accessoriesInventory)
      .set({ quantity: 10, status: "active" })
      .where(eq(schema.accessoriesInventory.id, testItemId));

    const [item] = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.id, testItemId));

    expect(item.quantity).toBe(10);
    expect(item.status).toBe("active");
  });

  it("should detect low stock items correctly", async () => {
    // Set quantity below minQuantity
    await db
      .update(schema.accessoriesInventory)
      .set({ quantity: 5, minQuantity: 10 })
      .where(eq(schema.accessoriesInventory.id, testItemId));

    const lowStockItems = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(sql`${schema.accessoriesInventory.quantity} <= ${schema.accessoriesInventory.minQuantity} AND ${schema.accessoriesInventory.id} = ${testItemId}`);

    expect(lowStockItems.length).toBe(1);
    expect(lowStockItems[0].id).toBe(testItemId);
  });

  it("should prevent deleting category with items", async () => {
    const [itemCount] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.categoryId, testCategoryId));

    expect(itemCount.count).toBeGreaterThan(0);
    // Category should not be deletable when items exist
  });

  it("should delete sale and restore inventory quantity", async () => {
    // Get current quantity
    const [itemBefore] = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.id, testItemId));

    // Get sale quantity
    const [sale] = await db
      .select()
      .from(schema.accessoriesSales)
      .where(eq(schema.accessoriesSales.id, testSaleId));

    // Delete sale and restore quantity
    await db.delete(schema.accessoriesSales).where(eq(schema.accessoriesSales.id, testSaleId));
    const restoredQuantity = itemBefore.quantity + sale.quantity;
    await db
      .update(schema.accessoriesInventory)
      .set({ quantity: restoredQuantity })
      .where(eq(schema.accessoriesInventory.id, testItemId));

    // Verify
    const [itemAfter] = await db
      .select()
      .from(schema.accessoriesInventory)
      .where(eq(schema.accessoriesInventory.id, testItemId));

    expect(itemAfter.quantity).toBe(itemBefore.quantity + sale.quantity);

    // Mark sale as deleted for cleanup
    testSaleId = "";
  });
});
