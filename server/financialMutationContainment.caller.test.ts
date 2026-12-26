import { businessDate } from "../shared/businessDate";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const queue: unknown[][] = [];
  const select = vi.fn();
  const insert = vi.fn();
  const update = vi.fn();
  const remove = vi.fn();
  const values = vi.fn();
  const set = vi.fn();
  const execute = vi.fn();
  const transaction = vi.fn();
  const lock = vi.fn();
  const cash = vi.fn();
  const journal = vi.fn();
  const periodGuard = vi.fn();
  return { queue, select, insert, update, remove, values, set, execute, transaction, lock, cash, journal, periodGuard };
});

function chain(): any {
  const result: any = {};
  result.from = vi.fn(() => result);
  result.where = vi.fn(() => result);
  result.orderBy = vi.fn(() => result);
  result.offset = vi.fn(() => result);
  result.limit = vi.fn(() => result);
  result.for = mocks.lock;
  result.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return result;
}

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    delete: mocks.remove,
    execute: mocks.execute,
    transaction: mocks.transaction,
  },
  schema: {
    subscriptions: { storeId: "storeId" },
    accessoriesSales: { storeId: "storeId", saleDate: "saleDate", customerName: "customerName", sellerName: "sellerName", createdAt: "createdAt" },
    accessoriesInventory: { id: "id", storeId: "storeId" },
    debts: { id: "id", storeId: "storeId", paidAmount: "paidAmount", totalAmount: "totalAmount", remainingAmount: "remainingAmount", legacyOpeningTotalAmount: "legacyOpeningTotalAmount", status: "status", updatedAt: "updatedAt", createdAt: "createdAt" },
    debtPayments: { id: "id", debtId: "debtId", createdAt: "createdAt" },
    debtTransactions: { id: "id", debtId: "debtId", createdAt: "createdAt" },
    accountingPeriods: { id: "id", periodStart: "periodStart", periodEnd: "periodEnd", storeId: "storeId", status: "status" },
    supplierPurchases: { id: "id", storeId: "storeId", purchaseDate: "purchaseDate", status: "status", supplierId: "supplierId", purchaseCurrency: "purchaseCurrency", priceOriginal: "priceOriginal", priceUSD: "priceUSD", quantity: "quantity" },
    purchasePaymentTerms: { id: "terms.id", storeId: "terms.storeId", purchaseId: "terms.purchaseId" },
    maintenance: { id: "id", storeId: "storeId", purchaseId: "purchaseId", activePurchaseId: "activePurchaseId" },
    inventory: { id: "id", storeId: "storeId", purchaseId: "purchaseId" },
    inventoryMovements: { id: "id", storeId: "storeId", referenceId: "referenceId", inventoryItemId: "inventoryItemId" },
    saleItems: { id: "id", storeId: "storeId", inventoryId: "inventoryId" },
    trash: { id: "id" },
    suppliers: { id: "id", storeId: "storeId" },
    auditLog: { id: "audit.id", storeId: "audit.storeId", resource: "audit.resource", action: "audit.action", resourceId: "audit.resourceId" },
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  metricsCollector: {},
}));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
  and: vi.fn(),
  desc: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
  like: vi.fn(),
  or: vi.fn(),
  inArray: vi.fn(),
  sql: Object.assign(vi.fn(), { join: vi.fn() }),
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: mocks.periodGuard }));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
vi.mock("./middleware/auditTrail", () => ({ auditPurchaseCreate: (opts: any) => opts.next(), auditPurchaseDelete: (opts: any) => opts.next() }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn() }));
vi.mock("./maintenanceWorkflow", () => ({ appendMaintenanceEvent: vi.fn() }));
vi.mock("./maintenanceQueue", () => ({ assignMaintenanceTechnician: vi.fn() }));
vi.mock("./maintenanceCost", () => ({ calculatePurchaseUnitCostIQD: vi.fn() }));

const { accessoriesRouter } = await import("./accessoriesRouter");
const { debtRouter } = await import("./debtRouter");
const { supplierPurchasesRouter } = await import("./supplierRouter");

const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" },
};

const tx = {
  select: mocks.select,
  insert: mocks.insert,
  update: mocks.update,
  delete: mocks.remove,
  execute: mocks.execute,
};
const queue = (...items: unknown[][]) => mocks.queue.push(...items);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queue.length = 0;
  mocks.select.mockImplementation(chain);
  mocks.values.mockResolvedValue([{ affectedRows: 1 }]);
  mocks.insert.mockImplementation(() => ({ values: mocks.values }));
  mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) });
  mocks.update.mockImplementation(() => ({ set: mocks.set }));
  mocks.remove.mockImplementation(() => ({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) }));
  mocks.execute.mockResolvedValue([]);
  mocks.transaction.mockImplementation(async (callback: any) => callback(tx));
  mocks.lock.mockImplementation(() => Promise.resolve(mocks.queue.shift() || []));
  mocks.periodGuard.mockResolvedValue(undefined);
  mocks.cash.mockResolvedValue({ id: "cash-1", sessionId: "session-a" });
  mocks.journal.mockResolvedValue({ id: "journal-1" });
});

describe("legacy financial mutation containment", () => {
  it("freezes deprecated accessory sales create and delete without touching legacy tables", async () => {
    const caller = accessoriesRouter.createCaller(context);
    await expect(caller.sales.create({ inventoryItemId: "accessory-1", quantity: 1, unitPrice: 5_000, saleDate: "2026-09-18" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.sales.delete({ id: "legacy-sale-1" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("freezes direct debt, payment edit, and payment delete paths for auditable reversal", async () => {
    const caller = debtRouter.createCaller(context);
    await expect(caller.delete("debt-1")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.editPayment({ paymentId: "payment-1", debtId: "debt-1", amount: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.deletePayment({ paymentId: "payment-1", debtId: "debt-1" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("posts an IQD cash collection, lock and period validation with the transaction executor", async () => {
    queue(
      [{ id: "debt-1", storeId: "store-a", customerName: "عميل", currency: "IQD", totalAmount: "100000", paidAmount: "25000" }],
      [{ id: "session-a", storeId: "store-a", sessionDate: businessDate() }],
    );
    await expect(debtRouter.createCaller(context).recordPayment({ debtId: "debt-1", amount: 25_000, paymentDate: "2026-09-18", paymentMethod: "cash" }))
      .resolves.toMatchObject({ newStatus: "active", cashTransactionId: "cash-1", journalEntryId: "journal-1", effectiveDate: "2026-09-18", settlementDate: businessDate(), sessionId: "session-a" });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.periodGuard).toHaveBeenCalledWith({ storeId: "store-a", effectiveDate: "2026-09-18", executor: tx });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ debtId: "debt-1", amount: "25000.00", paymentMethod: "cash" }));
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ amountIQD: 25_000, amountUSD: 0, currency: "IQD", executor: tx }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ debitAmountIQD: 25_000, debitAmountUSD: 0, entryDate: "2026-09-18", executor: tx }));
  });

  it("posts USD transfer collection to journal only and consistently passes the transaction executor", async () => {
    queue([{ id: "debt-usd", storeId: "store-a", customerName: "Customer", currency: "USD", totalAmount: "100", paidAmount: "0" }]);
    await expect(debtRouter.createCaller(context).recordPayment({ debtId: "debt-usd", amount: 40, paymentDate: "2026-09-18", paymentMethod: "transfer" }))
      .resolves.toMatchObject({ newStatus: "active", cashTransactionId: null, journalEntryId: "journal-1", effectiveDate: "2026-09-18", settlementDate: null, sessionId: null });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ debitAmountIQD: 0, debitAmountUSD: 40, executor: tx }));
  });

  it("rejects a debt overpayment before payment, balance, cash, or journal writes", async () => {
    queue([{ id: "debt-1", storeId: "store-a", customerName: "عميل", currency: "IQD", totalAmount: "100", paidAmount: "90" }]);
    await expect(debtRouter.createCaller(context).recordPayment({ debtId: "debt-1", amount: 11, paymentDate: "2026-09-18", paymentMethod: "cash" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("serializes a cumulative debt purchase and updates its same-store balance in one open-period transaction", async () => {
    queue(
      [{ id: "debt-1", storeId: "store-a", currency: "IQD", totalAmount: "100.00", paidAmount: "25.00", legacyOpeningTotalAmount: null }],
      [],
    );
    await expect(debtRouter.createCaller(context).addTransaction({
      debtId: "debt-1",
      amount: 50,
      description: "شراء إضافي",
      transactionDate: "2026-09-18",
    })).resolves.toMatchObject({ newTotal: 150, newRemaining: 125 });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.periodGuard).toHaveBeenCalledWith({ storeId: "store-a", effectiveDate: "2026-09-18", executor: tx });
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ debtId: "debt-1", amount: "50.00" }));
    expect(mocks.lock).toHaveBeenCalledTimes(2);
    expect(mocks.lock).toHaveBeenNthCalledWith(1, "update");
    expect(mocks.lock).toHaveBeenNthCalledWith(2, "update");
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({
      totalAmount: "150.00",
      remainingAmount: "125.00",
      legacyOpeningTotalAmount: "100.00",
      status: "active",
    }));
  });

  it("rejects a sold purchase after its period guard and before destructive writes", async () => {
    // No dated corrections or payment-terms row; exercise both real evidence loaders before the historical guard.
    queue([], [{ id: "purchase-1", storeId: "store-a", purchaseDate: "2026-09-18", status: "sold" }], [], []);
    await expect(supplierPurchasesRouter.createCaller(context).delete("purchase-1")).rejects.toMatchObject({ code: "BAD_REQUEST", message: "لا يمكن حذف شراء مباع. استخدم إجراء عكس موثق للحفاظ على التاريخ التشغيلي." });
    expect(mocks.periodGuard).toHaveBeenCalledWith({ storeId: "store-a", effectiveDate: "2026-09-18", executor: tx });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("rejects maintenance-linked, movement-linked, and sale-item-linked purchases instead of cascading history", async () => {
    queue([], [{ id: "purchase-maint", storeId: "store-a", purchaseDate: "2026-09-18", status: "in_stock" }], [], [], [{ id: "maintenance-1" }]);
    await expect(supplierPurchasesRouter.createCaller(context).delete("purchase-maint")).rejects.toMatchObject({ code: "BAD_REQUEST", message: "لا يمكن حذف شراء مرتبط بسجل صيانة. استخدم إجراء عكس موثق للحفاظ على التاريخ التشغيلي." });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();

    vi.clearAllMocks(); mocks.queue.length = 0; mocks.select.mockImplementation(chain);
    mocks.periodGuard.mockResolvedValue(undefined); mocks.transaction.mockImplementation(async (callback: any) => callback(tx));
    queue([], [{ id: "purchase-move", storeId: "store-a", purchaseDate: "2026-09-18", status: "in_stock" }], [], [], [], [{ id: "move-1" }]);
    await expect(supplierPurchasesRouter.createCaller(context).delete("purchase-move")).rejects.toMatchObject({ code: "BAD_REQUEST", message: "لا يمكن حذف شراء مرتبط بحركات مخزون. استخدم إجراء عكس موثق للحفاظ على التاريخ التشغيلي." });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();

    vi.clearAllMocks(); mocks.queue.length = 0; mocks.select.mockImplementation(chain);
    mocks.periodGuard.mockResolvedValue(undefined); mocks.transaction.mockImplementation(async (callback: any) => callback(tx));
    queue([{ id: "inventory-1" }], [{ id: "purchase-sale", storeId: "store-a", purchaseDate: "2026-09-18", status: "in_stock" }], [], [], [], [], [{ id: "sale-item-1" }]);
    await expect(supplierPurchasesRouter.createCaller(context).delete("purchase-sale")).rejects.toMatchObject({ code: "BAD_REQUEST", message: "لا يمكن حذف شراء مرتبط بعنصر مبيعات. استخدم إجراء عكس موثق للحفاظ على التاريخ التشغيلي." });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
  });
});
