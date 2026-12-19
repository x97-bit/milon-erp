import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  execute: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  transaction: vi.fn(),
  periodGuard: vi.fn(),
  attribution: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  tx: {} as any,
}));

function chain(): any {
  const result: any = {};
  result.from = vi.fn(() => result);
  result.where = vi.fn(() => result);
  result.orderBy = vi.fn(() => result);
  result.limit = vi.fn(() => result);
  result.offset = vi.fn(() => result);
  result.for = vi.fn(() => result);
  result.then = (resolve: any, reject: any) =>
    Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return result;
}

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    execute: mocks.execute,
    transaction: mocks.transaction,
  },
  schema: {
    suppliers: { id: "id", storeId: "storeId", exchangeRate: "exchangeRate", balanceUSD: "balanceUSD", balanceIQD: "balanceIQD", createdAt: "createdAt" },
    stores: { id: "id", exchangeRate: "exchangeRate" },
    supplierPurchases: { id: "id", storeId: "storeId", supplierId: "supplierId", name: "name", model: "model", imei: "imei", createdAt: "createdAt" },
    supplierPayments: { id: "id", storeId: "storeId", supplierId: "supplierId", createdAt: "createdAt" },
    inventory: { id: "id", storeId: "storeId", purchaseId: "purchaseId", status: "status", imei: "imei", productType: "productType", createdAt: "createdAt" },
    inventoryMovements: { id: "id", storeId: "storeId", inventoryItemId: "inventoryItemId", referenceId: "referenceId", referenceType: "referenceType" },
    maintenance: { id: "id", storeId: "storeId", purchaseId: "purchaseId", activePurchaseId: "activePurchaseId", status: "status" },
    maintenanceParts: { maintenanceId: "maintenanceId", inventoryId: "inventoryId" },
    saleItems: { id: "id", storeId: "storeId", inventoryId: "inventoryId" },
    trash: { id: "id" },
    financialReversals: { id: "id", storeId: "storeId", sourceType: "sourceType", sourceId: "sourceId" },
    installments: { id: "id", storeId: "storeId", status: "status", createdAt: "createdAt", customerName: "customerName", remainingAmount: "remainingAmount", paidAmount: "paidAmount", paidMonths: "paidMonths" },
    installmentPayments: { id: "id", installmentId: "installmentId", createdAt: "createdAt" },
    subscriptions: { storeId: "storeId" },
    userPermissions: { userId: "userId" },
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));

vi.mock("drizzle-orm", () => {
  const sql: any = vi.fn();
  sql.join = vi.fn();
  return {
    eq: vi.fn(), and: vi.fn(), or: vi.fn(), desc: vi.fn(), gte: vi.fn(), lte: vi.fn(), like: vi.fn(), inArray: vi.fn(), count: vi.fn(), sql,
  };
});
vi.mock("./middleware/auditTrail", () => ({
  auditPurchaseCreate: async ({ next }: any) => next(),
  auditPurchaseDelete: async ({ next }: any) => next(),
  auditInventoryCreate: async ({ next }: any) => next(),
  auditInventoryUpdate: async ({ next }: any) => next(),
  auditInventoryDelete: async ({ next }: any) => next(),
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: mocks.periodGuard }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: mocks.attribution }));
vi.mock("./cashRegisterRouter", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
vi.mock("./maintenanceCost", () => ({ calculatePurchaseUnitCostIQD: vi.fn(() => 0) }));
vi.mock("./maintenanceWorkflow", () => ({ appendMaintenanceEvent: vi.fn() }));
vi.mock("./maintenanceAssignment", () => ({ MAINTENANCE_PRIORITIES: ["low", "normal", "high", "urgent"] }));
vi.mock("./maintenanceQueue", () => ({ assignMaintenanceTechnician: vi.fn() }));

const { inventoryRouter } = await import("./inventoryRouter");
const { supplierPurchasesRouter } = await import("./supplierRouter");
const { installmentsInlineRouter } = await import("./installmentsInlineRouter");

const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" },
};

const inventoryInput = {
  productType: "accessory" as const,
  name: "قطعة",
  quantity: 1,
  minQuantity: 0,
  purchasePricePerUnit: 0,
  purchasePriceDinar: 0,
  purchasePriceUSD: 0,
  salePriceDinar: 0,
  salePriceUSD: 0,
};

const purchaseInput = {
  supplierId: "supplier-a",
  purchaseDate: "2026-10-02",
  productType: "accessory" as const,
  name: "قطعة",
  quantity: 1,
  purchaseCurrency: "IQD" as const,
  priceOriginal: 0,
};

function queue(...items: unknown[][]) {
  mocks.queue.push(...items);
}

describe("supply integrity remediation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.tx = { select: mocks.select, insert: mocks.insert, update: mocks.update, execute: mocks.execute };
    mocks.transaction.mockImplementation(async (callback: any) => callback(mocks.tx));
    mocks.select.mockImplementation(chain);
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.set.mockReturnValue({ where: mocks.where });
    mocks.values.mockResolvedValue({ affectedRows: 1 });
    mocks.where.mockResolvedValue({ affectedRows: 1 });
    mocks.execute.mockResolvedValue({ affectedRows: 1 });
    mocks.periodGuard.mockResolvedValue(undefined);
    mocks.attribution.mockResolvedValue({ userId: "owner-a", employeeId: null });
    mocks.cash.mockResolvedValue({ id: "cash-a" });
    mocks.journal.mockResolvedValue({ id: "journal-a" });
  });

  it("rejects fractional or negative inventory quantities and non-finite or negative inventory amounts before database work", async () => {
    const caller = inventoryRouter.createCaller(context);
    for (const invalid of [
      { quantity: 1.5 },
      { quantity: -1 },
      { purchasePriceUSD: Infinity },
      { salePriceDinar: -1 },
    ]) {
      await expect(caller.create({ ...inventoryInput, ...invalid })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects invalid supplier purchase quantity and amount inputs before opening the financial transaction", async () => {
    const caller = supplierPurchasesRouter.createCaller(context);
    await expect(caller.create({ ...purchaseInput, quantity: 1.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create({ ...purchaseInput, priceOriginal: -0.01 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create({ ...purchaseInput, priceOriginal: Infinity })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("rejects posted purchase quantity changes before updating stock, supplier balances, or journals", async () => {
    queue([{
      id: "purchase-a", storeId: "store-a", supplierId: "supplier-a", purchaseDate: "2026-10-02",
      purchaseCurrency: "IQD", priceOriginal: "100", quantity: 1, exchangeRateAtPurchase: "1",
    }]);
    const caller = supplierPurchasesRouter.createCaller(context);
    await expect(caller.update({ id: "purchase-a", data: { quantity: 2 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.periodGuard).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("records an atomic tenant-scoped inventory movement for a valid quantity addition", async () => {
    queue([{
      id: "inventory-a", storeId: "store-a", productType: "accessory", name: "قطعة", quantity: 4, status: "in_stock", imei: null,
    }]);
    const caller = inventoryRouter.createCaller(context);
    await expect(caller.addStock({ id: "inventory-a", quantity: 3 })).resolves.toMatchObject({ success: true, newQuantity: 7 });
    expect(mocks.update).toHaveBeenCalled();
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a", inventoryItemId: "inventory-a", movementType: "adjustment", quantity: 3,
      referenceType: "adjustment", referenceId: "inventory-a", performedByUserId: "owner-a",
    }));
  });

  it("stores the regular USD installment in exact cents and rejects third-decimal USD inputs without writes", async () => {
    const caller = installmentsInlineRouter.createCaller(context);
    await expect(caller.create({
      customerName: "عميل", itemDescription: "هاتف", currency: "USD", totalPrice: 100, downPayment: 0,
      numberOfMonths: 3, startDate: "2026-10-02",
    })).resolves.toHaveProperty("id");
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({
      currency: "USD", totalPrice: "100.00", monthlyPayment: "33.34", remainingAmount: "100.00",
    }));

    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.transaction.mockImplementation(async (callback: any) => callback(mocks.tx));
    mocks.select.mockImplementation(chain);
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.set.mockReturnValue({ where: mocks.where });
    mocks.values.mockResolvedValue({ affectedRows: 1 });
    mocks.where.mockResolvedValue({ affectedRows: 1 });
    mocks.cash.mockResolvedValue({ id: "cash-a" });
    mocks.journal.mockResolvedValue({ id: "journal-a" });
    mocks.periodGuard.mockResolvedValue(undefined);
    queue([{
      id: "installment-usd", storeId: "store-a", customerName: "عميل", currency: "USD", status: "active",
      totalPrice: "100.00", downPayment: "0.00", paidAmount: "99.99", remainingAmount: "0.01", paidMonths: 2,
    }]);
    await expect(caller.addPayment({
      installmentId: "installment-usd", amount: 0.01, paymentDate: "2026-10-03", paymentMethod: "card",
    })).resolves.toMatchObject({ success: true, newStatus: "completed" });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({
      paidAmount: "100.00", remainingAmount: "0.00", status: "completed",
    }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ amount: "0.01" }));

    vi.clearAllMocks();
    await expect(caller.create({
      customerName: "عميل", itemDescription: "هاتف", currency: "USD", totalPrice: 100.001, downPayment: 0,
      numberOfMonths: 3, startDate: "2026-10-02",
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
