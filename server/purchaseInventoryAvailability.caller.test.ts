import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  inventoryRows: [] as any[],
  inventoryBatchCalls: [] as Array<{ selection: any; condition: any }>,
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  execute: vi.fn(),
  transaction: vi.fn(),
  eq: vi.fn((column: string, value: unknown) => ({ type: "eq", column, value })),
  and: vi.fn((...conditions: unknown[]) => ({ type: "and", conditions })),
  inArray: vi.fn((column: string, values: unknown[]) => ({ type: "inArray", column, values })),
  sql: vi.fn((strings: TemplateStringsArray, ...params: unknown[]) => ({ type: "sql", text: strings.join("?"), params })),
}));

function isAvailabilitySelection(selection: any) {
  return selection && typeof selection === "object" && "blockedByInternalMaintenance" in selection;
}

function selectChain(selection: any): any {
  const chain: any = {};
  let condition: any;
  const rows = () => isAvailabilitySelection(selection) ? mocks.inventoryRows : (mocks.queue.shift() || []);
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn((nextCondition) => {
    condition = nextCondition;
    if (isAvailabilitySelection(selection)) mocks.inventoryBatchCalls.push({ selection, condition });
    return chain;
  });
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.offset = vi.fn(() => Promise.resolve(rows()));
  chain.then = (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(rows()).then(resolve, reject);
  return chain;
}

const schema = {
  suppliers: { id: "suppliers.id", storeId: "suppliers.storeId", exchangeRate: "suppliers.exchangeRate", balanceUSD: "suppliers.balanceUSD", balanceIQD: "suppliers.balanceIQD", createdAt: "suppliers.createdAt" },
  stores: { id: "stores.id", exchangeRate: "stores.exchangeRate" },
  supplierPurchases: { id: "supplierPurchases.id", storeId: "supplierPurchases.storeId", supplierId: "supplierPurchases.supplierId", name: "supplierPurchases.name", model: "supplierPurchases.model", imei: "supplierPurchases.imei", createdAt: "supplierPurchases.createdAt" },
  supplierPayments: { id: "supplierPayments.id", storeId: "supplierPayments.storeId", supplierId: "supplierPayments.supplierId", createdAt: "supplierPayments.createdAt" },
  purchasePaymentTerms: { id: "purchasePaymentTerms.id", storeId: "purchasePaymentTerms.storeId", purchaseId: "purchasePaymentTerms.purchaseId" },
  inventory: {
    id: "inventory.id",
    storeId: "inventory.storeId",
    purchaseId: "inventory.purchaseId",
    salePriceDinar: "inventory.salePriceDinar",
    status: "inventory.status",
    quantity: "inventory.quantity",
    reservedQuantity: "inventory.reservedQuantity",
  },
  maintenance: { id: "maintenance.id", storeId: "maintenance.storeId", purchaseId: "maintenance.purchaseId", activePurchaseId: "maintenance.activePurchaseId", status: "maintenance.status" },
  inventoryMovements: { id: "inventoryMovements.id", storeId: "inventoryMovements.storeId", inventoryItemId: "inventoryMovements.inventoryItemId", referenceId: "inventoryMovements.referenceId", referenceType: "inventoryMovements.referenceType" },
  maintenanceParts: { maintenanceId: "maintenanceParts.maintenanceId", inventoryId: "maintenanceParts.inventoryId" },
  saleItems: { id: "saleItems.id", storeId: "saleItems.storeId", inventoryId: "saleItems.inventoryId" },
  trash: { id: "trash.id" },
  financialReversals: { id: "financialReversals.id", storeId: "financialReversals.storeId", sourceType: "financialReversals.sourceType", sourceId: "financialReversals.sourceId" },
  subscriptions: { storeId: "subscriptions.storeId" },
  auditLog: { id: "auditLog.id", storeId: "auditLog.storeId", resource: "auditLog.resource", action: "auditLog.action", resourceId: "auditLog.resourceId" },
};

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    delete: mocks.delete,
    execute: mocks.execute,
    transaction: mocks.transaction,
  },
  schema,
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("drizzle-orm", () => ({
  eq: mocks.eq,
  ne: vi.fn((a, b) => ({ type: "ne", a, b })),
  and: mocks.and,
  inArray: mocks.inArray,
  sql: mocks.sql,
  desc: vi.fn((value) => ({ type: "desc", value })),
  gte: vi.fn(),
  lte: vi.fn(),
  like: vi.fn(),
  or: vi.fn(),
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({
  auditPurchaseCreate: async ({ next }: any) => next(),
  auditPurchaseDelete: async ({ next }: any) => next(),
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: vi.fn(),
  addJournalEntry: vi.fn(),
  requireCashTransaction: vi.fn(),
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn() }));
vi.mock("./maintenanceCost", () => ({ calculatePurchaseUnitCostIQD: vi.fn() }));
vi.mock("./maintenanceWorkflow", () => ({ appendMaintenanceEvent: vi.fn() }));
vi.mock("./maintenanceAssignment", () => ({ MAINTENANCE_PRIORITIES: ["low", "normal", "high", "urgent"] }));
vi.mock("./maintenanceQueue", () => ({ assignMaintenanceTechnician: vi.fn() }));

const { getPurchaseInventoryAvailabilityEnrichment } = await import("./purchaseInventoryAvailability");
const { supplierPurchasesRouter } = await import("./supplierRouter");

const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" },
};

function purchase(id: string) {
  return Object.freeze({
    id,
    storeId: "store-a",
    supplierId: "supplier-a",
    name: "هاتف",
    quantity: 2,
    purchaseCurrency: "USD",
    priceOriginal: "500.00",
    priceUSD: "500.00",
    priceIQD: 740_000,
    exchangeRateAtPurchase: "1480.00",
    status: "in_stock",
  });
}

function queue(...items: unknown[][]) {
  mocks.queue.push(...items);
}

describe("purchase inventory availability database helper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.inventoryRows.length = 0;
    mocks.inventoryBatchCalls.length = 0;
    mocks.select.mockImplementation(selectChain);
  });

  it("uses one store-scoped requested-purchase row set and never returns foreign or raw inventory data", async () => {
    mocks.inventoryRows.push(
      { storeId: "store-a", purchaseId: "purchase-a", salePriceDinar: 10_000, status: "in_stock", quantity: 3, reservedQuantity: 1, blockedByInternalMaintenance: 0 },
      { storeId: "foreign-store", purchaseId: "purchase-a", salePriceDinar: 999_999, status: "in_stock", quantity: 99, reservedQuantity: 0, blockedByInternalMaintenance: 0 },
      { storeId: "store-a", purchaseId: "rowset-mismatch", salePriceDinar: 888_888, status: "in_stock", quantity: 88, reservedQuantity: 0, blockedByInternalMaintenance: 0 },
    );

    const result = await getPurchaseInventoryAvailabilityEnrichment("store-a", ["purchase-a", "purchase-b"]);

    expect(result.get("purchase-a")).toEqual({
      salePriceDinar: 10_000,
      inventoryAvailability: { state: "available", recordedQuantity: 3, availableQuantity: 2, linkedInventoryCount: 1 },
    });
    expect(result.get("purchase-b")).toEqual({
      salePriceDinar: 0,
      inventoryAvailability: { state: "unlinked", recordedQuantity: null, availableQuantity: null, linkedInventoryCount: 0 },
    });
    expect(result.get("purchase-a")).not.toHaveProperty("blockedByInternalMaintenance");
    expect(result.get("purchase-a")).not.toHaveProperty("inventoryId");
    expect(mocks.inventoryBatchCalls).toHaveLength(1);

    const batch = mocks.inventoryBatchCalls[0];
    expect(batch.condition.conditions).toContainEqual({ type: "eq", column: "inventory.storeId", value: "store-a" });
    expect(batch.condition.conditions).toContainEqual({ type: "inArray", column: "inventory.purchaseId", values: ["purchase-a", "purchase-b"] });
    expect(batch.selection).toEqual(expect.objectContaining({
      purchaseId: "inventory.purchaseId",
      salePriceDinar: "inventory.salePriceDinar",
      status: "inventory.status",
      quantity: "inventory.quantity",
      reservedQuantity: "inventory.reservedQuantity",
    }));
  });

  it("projects same-store active internal maintenance through SQL EXISTS without exposing the boolean", async () => {
    mocks.inventoryRows.push({
      storeId: "store-a", purchaseId: "purchase-a", salePriceDinar: 0, status: "in_stock", quantity: 1, reservedQuantity: 0, blockedByInternalMaintenance: 1,
    });

    const result = await getPurchaseInventoryAvailabilityEnrichment("store-a", ["purchase-a"]);
    expect(result.get("purchase-a")?.inventoryAvailability).toEqual({
      state: "unavailable", recordedQuantity: 1, availableQuantity: 0, linkedInventoryCount: 1,
    });
    expect(mocks.inventoryBatchCalls[0].selection).toEqual(expect.objectContaining({
      blockedByInternalMaintenance: expect.objectContaining({
        type: "sql",
        text: expect.stringContaining("availability_maintenance.status NOT IN ('completed', 'cancelled')"),
        params: expect.arrayContaining(["store-a"]),
      }),
    }));
    expect(mocks.inventoryBatchCalls[0].selection.blockedByInternalMaintenance.text)
      .toContain("availability_maintenance.purchase_id = `inventory`.`purchase_id`");
    expect(mocks.inventoryBatchCalls[0].selection.blockedByInternalMaintenance.text)
      .toContain("availability_maintenance.store_id = ?");
  });

  it("rejects an oversized batch before querying", async () => {
    await expect(getPurchaseInventoryAvailabilityEnrichment(
      "store-a",
      Array.from({ length: 201 }, (_, index) => `purchase-${index}`),
    )).rejects.toThrow(/cannot exceed 200/i);
    expect(mocks.select).not.toHaveBeenCalled();
  });
});

describe("supplier purchase read enrichment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.inventoryRows.length = 0;
    mocks.inventoryBatchCalls.length = 0;
    mocks.select.mockImplementation(selectChain);
  });

  it("enriches the paginated read without writes, raw rows, or historical money-field changes", async () => {
    const original = purchase("purchase-a");
    queue([original], [{ count: 1 }], [], []); // Legacy purchase has no payment terms or dated corrections.
    mocks.inventoryRows.push(
      { storeId: "store-a", purchaseId: "purchase-a", salePriceDinar: 250_000, status: "in_stock", quantity: 1, reservedQuantity: 0, blockedByInternalMaintenance: 0 },
      { storeId: "store-a", purchaseId: "purchase-a", salePriceDinar: 0, status: "in_stock", quantity: 1, reservedQuantity: 1, blockedByInternalMaintenance: 0 },
    );

    const result = await supplierPurchasesRouter.createCaller(context).list({ page: 1, limit: 50 });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: "purchase-a",
      purchaseCurrency: "USD",
      priceOriginal: "500.00",
      priceUSD: "500.00",
      priceIQD: 740_000,
      exchangeRateAtPurchase: "1480.00",
      paymentTerms: null,
      // Last linked-row price fallback behavior stays independent from quantity aggregation.
      salePriceDinar: 0,
      inventoryAvailability: { state: "available", recordedQuantity: 2, availableQuantity: 1, linkedInventoryCount: 2 },
    });
    expect(result.items[0]).not.toHaveProperty("blockedByInternalMaintenance");
    expect(result.items[0]).not.toHaveProperty("inventoryId");
    expect(original).toEqual(purchase("purchase-a"));
    expect(mocks.inventoryBatchCalls).toHaveLength(1);
    expect(mocks.eq).toHaveBeenCalledWith("purchasePaymentTerms.storeId", "store-a");
    expect(mocks.inArray).toHaveBeenCalledWith("purchasePaymentTerms.purchaseId", ["purchase-a"]);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("chunks an unbounded supplier history into bounded availability reads rather than one query per purchase", async () => {
    const purchases = Array.from({ length: 201 }, (_, index) => purchase(`purchase-${index}`));
    queue(purchases, [], []); // Empty batches of terms and corrections preserve legacy credit interpretation.

    const result = await supplierPurchasesRouter.createCaller(context).listBySupplier({ supplierId: "supplier-a" });
    expect(result).toHaveLength(201);
    expect(result.every(item => item.paymentTerms === null)).toBe(true);
    expect(mocks.inventoryBatchCalls).toHaveLength(2);
    expect(mocks.inventoryBatchCalls.map(({ condition }) => condition.conditions.find((entry: any) => entry.type === "inArray").values.length)).toEqual([200, 1]);
  });

  it("projects a dated correction while preserving the immutable purchase and read-only availability enrichment", async () => {
    const original = purchase("purchase-a");
    const correction = {
      id: "correction-a", storeId: "store-a", resourceId: "purchase-a", createdAt: new Date("2026-09-08T10:00:00Z"),
      details: JSON.stringify({ version: 2, storeId: "store-a", purchaseId: "purchase-a", supplierId: "supplier-a",
        effectiveDate: "2026-09-08", reason: "تصحيح فاتورة المورد", sequence: 1, currency: "USD", delta: 100,
        before: original, after: { ...original, priceOriginal: "550.00", priceUSD: "550.00", priceIQD: 814_000 },
        inventoryPolicy: "remaining_stock_only", historicalSaleCostRecalculated: false }),
    };
    queue([original], [{ count: 1 }], [], [correction]);
    mocks.inventoryRows.push({ storeId: "store-a", purchaseId: "purchase-a", salePriceDinar: 250_000,
      status: "in_stock", quantity: 2, reservedQuantity: 1, blockedByInternalMaintenance: 0 });

    const result = await supplierPurchasesRouter.createCaller(context).list({ page: 1, limit: 50 });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ priceOriginal: "550.00", priceUSD: "550.00", priceIQD: 814_000,
      exchangeRateAtPurchase: "1480.00", correctionCount: 1, correctionDate: "2026-09-08", paymentTerms: null,
      inventoryAvailability: { state: "available", recordedQuantity: 2, availableQuantity: 1, linkedInventoryCount: 1 } });
    expect(original).toEqual(purchase("purchase-a"));
    expect(mocks.eq).toHaveBeenCalledWith("auditLog.storeId", "store-a");
    expect(mocks.eq).toHaveBeenCalledWith("auditLog.resource", "supplier_purchases");
    expect(mocks.eq).toHaveBeenCalledWith("auditLog.action", "supplier_purchase_financial_correction");
    expect(mocks.inArray).toHaveBeenCalledWith("auditLog.resourceId", ["purchase-a"]);
    expect(mocks.queue).toHaveLength(0);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
