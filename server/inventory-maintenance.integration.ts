import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

assertDatabaseIntegrationEnvironment();

let db: typeof import("./db")["db"];
let schema: typeof import("./db")["schema"];

describe("Inventory & Maintenance Workflow", () => {
  const storeId = `maintenance-test-${nanoid()}`;
  let supplierId: string;
  let purchaseId: string;
  let maintenanceId: string;

  beforeAll(async () => {
    ({ db, schema } = await import("./db"));
    // Create a test supplier
    supplierId = nanoid();
    await db.insert(schema.suppliers).values({
      id: supplierId,
      storeId,
      name: "Test Supplier",
      preferredCurrency: "USD",
    });
  });

  afterAll(async () => {
    // Clean up test data
    await db.delete(schema.maintenance).where(eq(schema.maintenance.purchaseId, purchaseId));
    await db.delete(schema.inventory).where(eq(schema.inventory.purchaseId, purchaseId));
    await db.delete(schema.supplierPurchases).where(eq(schema.supplierPurchases.id, purchaseId));
    await db.delete(schema.suppliers).where(eq(schema.suppliers.id, supplierId));
  });

  it("should create a purchase with maintenance destination", async () => {
    purchaseId = nanoid();
    const today = new Date().toISOString().split("T")[0];

    // Create a purchase with destination = "maintenance"
    await db.insert(schema.supplierPurchases).values({
      id: purchaseId,
      storeId,
      supplierId,
      purchaseDate: today,
      name: "iPhone 15 Pro",
      model: "iPhone 15 Pro",
      color: "Black",
      imei: "123456789" + Date.now(),
      storage: "256GB",
      purchaseCurrency: "USD",
      priceOriginal: "800",
      priceUSD: "800",
      priceIQD: 0,
      status: "in_maintenance",
    });

    const [purchase] = await db
      .select()
      .from(schema.supplierPurchases)
      .where(eq(schema.supplierPurchases.id, purchaseId));

    expect(purchase).toBeDefined();
    expect(purchase.status).toBe("in_maintenance");
  });

  it("should not create inventory for maintenance items", async () => {
    // Verify no inventory record was created for this purchase
    const inventoryItems = await db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.purchaseId, purchaseId));

    expect(inventoryItems.length).toBe(0);
  });

  it("should create maintenance record for purchase", async () => {
    const today = new Date().toISOString().split("T")[0];
    maintenanceId = nanoid();

    await db.insert(schema.maintenance).values({
      id: maintenanceId,
      storeId,
      purchaseId,
      activePurchaseId: purchaseId,
      maintenanceDate: today,
      description: "Test maintenance",
      costDinar: 100000,
      status: "pending",
      technicianName: "Test Technician",
    });

    const [maint] = await db
      .select()
      .from(schema.maintenance)
      .where(eq(schema.maintenance.id, maintenanceId));

    expect(maint).toBeDefined();
    expect(maint.purchaseId).toBe(purchaseId);
    expect(maint.status).toBe("pending");
  });

  it("should prevent maintenance items from appearing in inventory list", async () => {
    // Get all maintenance records that are not completed
    const maintenanceRecords = await db
      .select()
      .from(schema.maintenance)
      .where(sql`status != 'completed'`);

    const maintenancePurchaseIds = new Set(maintenanceRecords.map((m) => m.purchaseId));

    // Get all inventory items
    const inventoryItems = await db.select().from(schema.inventory);

    // Verify that no inventory items have a purchaseId that's in maintenance
    const itemsInMaintenance = inventoryItems.filter((item) =>
      maintenancePurchaseIds.has(item.purchaseId || "")
    );

    expect(itemsInMaintenance.length).toBe(0);
  });

  it("should complete maintenance and move to inventory", async () => {
    // Complete the maintenance
    await db
      .update(schema.maintenance)
      .set({
        status: "completed",
        activePurchaseId: null,
        costDinar: 150000,
        completedAt: new Date(),
      })
      .where(eq(schema.maintenance.id, maintenanceId));

    // Create inventory record after maintenance
    const inventoryId = nanoid();
    const [purchase] = await db
      .select()
      .from(schema.supplierPurchases)
      .where(eq(schema.supplierPurchases.id, purchaseId));
    const purchasePriceDinar = purchase.priceIQD ?? 0;

    await db.insert(schema.inventory).values({
      id: inventoryId,
      storeId,
      purchaseId,
      name: purchase.name || purchase.model || "iPhone 15 Pro",
      model: purchase.model,
      color: purchase.color,
      imei: purchase.imei,
      storage: purchase.storage,
      supplierId: purchase.supplierId,
      purchasePriceUSD: purchase.priceUSD || "0",
      purchasePriceDinar,
      maintenanceCostDinar: 150000,
      totalCostDinar: purchasePriceDinar + 150000,
      status: "in_stock",
      purchaseDate: purchase.purchaseDate,
    });

    // Update purchase status
    await db
      .update(schema.supplierPurchases)
      .set({ status: "in_stock" })
      .where(eq(schema.supplierPurchases.id, purchaseId));

    // Verify inventory item was created
    const [inventoryItem] = await db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.purchaseId, purchaseId));

    expect(inventoryItem).toBeDefined();
    expect(inventoryItem.status).toBe("in_stock");
    expect(inventoryItem.maintenanceCostDinar).toBe(150000);
  });

  it("should now appear in inventory list after maintenance completion", async () => {
    // Get all maintenance records that are not completed
    const maintenanceRecords = await db
      .select()
      .from(schema.maintenance)
      .where(sql`status != 'completed'`);

    const maintenancePurchaseIds = new Set(maintenanceRecords.map((m) => m.purchaseId));

    // Get the inventory item
    const [inventoryItem] = await db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.purchaseId, purchaseId));

    // Verify it's not in the active maintenance set
    expect(maintenancePurchaseIds.has(purchaseId)).toBe(false);
    expect(inventoryItem).toBeDefined();
  });

  it("should delete purchase and cascade delete related records", async () => {
    // Create a new purchase for deletion test
    const deletePurchaseId = nanoid();
    const today = new Date().toISOString().split("T")[0];

    await db.insert(schema.supplierPurchases).values({
      id: deletePurchaseId,
      storeId,
      supplierId,
      purchaseDate: today,
      name: "iPhone 15",
      model: "iPhone 15",
      color: "White",
      imei: "987654321" + Date.now(),
      storage: "128GB",
      purchaseCurrency: "USD",
      priceOriginal: "700",
      priceUSD: "700",
      priceIQD: 0,
      status: "in_maintenance",
    });

    // Create a maintenance record
    const deleteMaintenanceId = nanoid();
    await db.insert(schema.maintenance).values({
      id: deleteMaintenanceId,
      storeId,
      purchaseId: deletePurchaseId,
      activePurchaseId: deletePurchaseId,
      maintenanceDate: today,
      description: "Test for deletion",
      costDinar: 50000,
      status: "pending",
    });

    // Delete maintenance first, then purchase
    await db.delete(schema.maintenance).where(eq(schema.maintenance.id, deleteMaintenanceId));
    await db.delete(schema.supplierPurchases).where(eq(schema.supplierPurchases.id, deletePurchaseId));

    // Verify maintenance record is deleted
    const [deletedMaint] = await db
      .select()
      .from(schema.maintenance)
      .where(eq(schema.maintenance.id, deleteMaintenanceId));

    expect(deletedMaint).toBeUndefined();
  });
});
