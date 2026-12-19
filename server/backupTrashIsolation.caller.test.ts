import { beforeEach, describe, expect, it, vi } from "vitest";

const storeLockSpy = vi.hoisted(() => vi.fn(async () => undefined));
const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  execute: vi.fn(),
  transaction: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  eq: vi.fn((...args: unknown[]) => ({ type: "eq", args })),
  and: vi.fn((...args: unknown[]) => ({ type: "and", args })),
  sql: vi.fn(() => ({ type: "sql" })),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  // limit() stays awaitable and also offers .for("update"), because trash restore now reads its row under a lock.
  chain.limit = vi.fn(() => {
    const result: any = Promise.resolve(mocks.queue.shift() || []);
    result.for = vi.fn(() => result);
    return result;
  });
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

const table = (name: string) => ({ id: `${name}.id`, storeId: `${name}.storeId` });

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
    trash: table("trash"),
    inventory: table("inventory"),
    maintenance: table("maintenance"),
    supplierPurchases: { ...table("supplierPurchases"), status: "supplierPurchases.status" },
    suppliers: table("suppliers"),
    sales: table("sales"),
    saleItems: table("saleItems"),
    supplierPayments: table("supplierPayments"),
    customerPurchases: table("customerPurchases"),
    purchasePaymentTerms: table("purchasePaymentTerms"),
    externalMaintenance: table("externalMaintenance"),
    returns: table("returns"),
    exchanges: table("exchanges"),
    settings: table("settings"),
    // DBP-10 (Batch 9): evidence tables read by the clear-existing guard.
    cashRegisterTransactions: table("cashRegisterTransactions"),
    journalEntries: table("journalEntries"),
    debts: table("debts"),
    installments: table("installments"),
    financialReversals: table("financialReversals"),
    subscriptions: { storeId: "subscriptions.storeId" },
    users: { openId: "users.openId", storeId: "users.storeId" },
    userPermissions: { userId: "userPermissions.userId" },
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));

vi.mock("drizzle-orm", () => ({
  eq: mocks.eq,
  and: mocks.and,
  desc: vi.fn((value) => ({ type: "desc", value })),
  sql: Object.assign(mocks.sql, { join: vi.fn((...args: unknown[]) => ({ type: "sqlJoin", args })) }),
  gte: vi.fn(),
  lte: vi.fn(),
  like: vi.fn(),
  or: vi.fn(),
  count: vi.fn(),
  inArray: vi.fn(),
}));
vi.mock("./auth", () => ({ logAuditEvent: vi.fn() }));
// The store-first lock (PUR-07 lock order) is asserted as a call; its row read is not part of this queue.
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: storeLockSpy }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn(async () => ({ userId: "owner-a", employeeId: null })) }));
vi.mock("./middleware/auditTrail", () => ({
  auditBackupExport: (opts: any) => opts.next(),
  auditBackupImport: (opts: any) => opts.next(),
}));

const { trashRouter, backupDataRouter } = await import("./backupRouter");

const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Store A Owner" },
};

function queue(...rows: unknown[][]) {
  mocks.queue.push(...rows);
}

function callerStoreRows() {
  return [
    { id: "supplier-1", storeId: "foreign-store" },
    { id: "purchase-1", storeId: "foreign-store", supplierId: "supplier-1" },
    { id: "payment-1", storeId: "foreign-store", supplierId: "supplier-1" },
    { id: "inventory-1", storeId: "foreign-store" },
    { id: "maintenance-1", storeId: "foreign-store", purchaseId: "purchase-1" },
    { id: "sale-1", storeId: "foreign-store" },
    { id: "sale-item-1", storeId: "foreign-store", saleId: "sale-1", inventoryId: "inventory-1" },
    { id: "external-maintenance-1", storeId: "foreign-store" },
    { id: "return-1", storeId: "foreign-store", saleId: "sale-1", saleItemId: "sale-item-1" },
    { id: "exchange-1", storeId: "foreign-store", saleId: "sale-1", originalItemId: "sale-item-1" },
    { id: "setting-1", storeId: "foreign-store" },
  ];
}

describe("backup and trash tenant isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockReset().mockResolvedValue({});
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: mocks.where.mockResolvedValue({}) });
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.remove.mockImplementation(() => ({ where: vi.fn().mockResolvedValue({}) }));
    mocks.execute.mockResolvedValue([[], []]);
    mocks.transaction.mockImplementation(async (callback: any) => callback({
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
      delete: mocks.remove,
      execute: mocks.execute,
    }));
  });

  it("returns NOT_FOUND for a foreign or missing trash ID without mutating it", async () => {
    queue([]);
    await expect(trashRouter.createCaller(context).restore({ trashId: "trash-foreign", userId: "ignored" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });

    queue([]);
    await expect(trashRouter.createCaller(context).permanentDelete("trash-missing"))
      .rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.and).toHaveBeenCalledWith(
      expect.objectContaining({ args: ["trash.id", "trash-foreign"] }),
      expect.objectContaining({ args: ["trash.storeId", "store-a"] }),
    );
  });

  it("refuses incomplete legacy and foreign-store supplier snapshots rather than reassigning them", async () => {
    queue([{
      id: "trash-a",
      storeId: "store-a",
      itemType: "supplier_purchase",
      itemData: JSON.stringify({ id: "purchase-a", storeId: "foreign-store", supplierId: "supplier-a", quantity: 1, priceOriginal: 10 }),
      relatedData: JSON.stringify({
        maintenance: [{ id: "maintenance-a", storeId: "foreign-store", purchaseId: "purchase-a" }],
        inventory: [{ id: "inventory-a", storeId: "foreign-store" }],
      }),
    }]);

    await expect(trashRouter.createCaller(context).restore({ trashId: "trash-a", userId: "ignored" }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(storeLockSpy).toHaveBeenCalledWith("store-a", expect.anything());
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("forces the caller store on every imported row in a single transaction", async () => {
    const [suppliers, supplierPurchases, supplierPayments, inventory, maintenance, sales, saleItems, externalMaintenance, returns, exchanges, settings] = callerStoreRows();

    await expect(backupDataRouter.createCaller(context).import({
      data: {
        suppliers: [suppliers], supplierPurchases: [supplierPurchases], supplierPayments: [supplierPayments],
        inventory: [inventory], maintenance: [maintenance], sales: [sales], saleItems: [saleItems],
        externalMaintenance: [externalMaintenance], returns: [returns], exchanges: [exchanges], settings: [settings],
      },
      clearExisting: false,
    })).resolves.toMatchObject({ success: true, imported: { suppliers: 1, settings: 1 } });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.values).toHaveBeenCalledTimes(11);
    for (const [row] of mocks.values.mock.calls) {
      expect(row).toMatchObject({ storeId: "store-a" });
      expect(row.storeId).not.toBe("foreign-store");
    }
  });

  it("scopes expired-trash cleanup to the caller store", async () => {
    await expect(trashRouter.createCaller(context).cleanupExpired()).resolves.toEqual({ success: true });

    expect(mocks.remove).toHaveBeenCalledWith(expect.objectContaining({ id: "trash.id", storeId: "trash.storeId" }));
    expect(mocks.and).toHaveBeenCalledWith(
      expect.objectContaining({ args: ["trash.storeId", "store-a"] }),
      expect.objectContaining({ type: "sql" }),
    );
  });

  it("propagates restore and import row failures so transactions can roll back", async () => {
    queue([{
      id: "trash-a", storeId: "store-a", itemType: "inventory",
      itemData: JSON.stringify({ id: "inventory-a", storeId: "foreign-store" }), relatedData: null,
    }]);
    mocks.values.mockRejectedValueOnce(new Error("restore write failed"));

    await expect(trashRouter.createCaller(context).restore({ trashId: "trash-a", userId: "ignored" }))
      .rejects.toThrow("restore write failed");
    expect(mocks.remove).not.toHaveBeenCalled();

    mocks.values.mockRejectedValueOnce(new Error("import write failed"));
    await expect(backupDataRouter.createCaller(context).import({
      data: { suppliers: [{ id: "supplier-a", storeId: "foreign-store" }] },
      clearExisting: true,
    })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });

    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ id: "supplier-a", storeId: "store-a" }));
  });

  it("imports payment terms with caller-store scope and clears only that store's terms", async () => {
    const paymentTermsContext = { ...context, user: { ...context.user, userId: "terms-import-owner-a" } };
    await expect(backupDataRouter.createCaller(paymentTermsContext).import({
      data: {
        suppliers: [{ id: "supplier-a", storeId: "foreign-store" }],
        supplierPurchases: [{ id: "purchase-a", storeId: "foreign-store", supplierId: "supplier-a" }],
        purchasePaymentTerms: [{ id: "terms-a", storeId: "foreign-store", purchaseId: "purchase-a", sourceType: "supplier", method: "credit", currency: "IQD", totalAmount: "500000", paidNow: "0" }],
      },
      clearExisting: true,
    })).resolves.toMatchObject({ success: true, imported: { purchasePaymentTerms: 1 } });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.remove).toHaveBeenCalledWith(table("purchasePaymentTerms"));
    expect(mocks.eq).toHaveBeenCalledWith("purchasePaymentTerms.storeId", "store-a");
    expect(mocks.insert).toHaveBeenCalledWith(table("purchasePaymentTerms"));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ id: "terms-a", storeId: "store-a", purchaseId: "purchase-a" }));
  });

  it("propagates a payment-terms import write failure within the transaction", async () => {
    // TEN-02: the parent rows travel in the file, so the terms row is the third write (supplier, purchase, terms).
    mocks.values.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("payment terms write failed"));
    const paymentTermsContext = { ...context, user: { ...context.user, userId: "terms-import-failure-owner-a" } };
    await expect(backupDataRouter.createCaller(paymentTermsContext).import({
      data: {
        suppliers: [{ id: "supplier-a", storeId: "foreign-store" }],
        supplierPurchases: [{ id: "purchase-a", storeId: "foreign-store", supplierId: "supplier-a" }],
        purchasePaymentTerms: [{ id: "terms-a", storeId: "foreign-store", purchaseId: "purchase-a" }],
      },
      clearExisting: false,
    })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ id: "terms-a", storeId: "store-a" }));
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it.each(["attendance_full_day_approvals", "attendanceFullDayApprovals"])(
    "rejects partial restore of %s before any clearing or transaction",
    async (key) => {
      const isolatedContext = {
        ...context,
        user: { ...context.user, userId: `full-day-backup-${key}` },
      };
      await expect(backupDataRouter.createCaller(isolatedContext).import({
        data: { [key]: [{ id: "approval-a", storeId: "store-a" }] },
        clearExisting: true,
      } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(mocks.transaction).not.toHaveBeenCalled();
      expect(mocks.remove).not.toHaveBeenCalled();
      expect(mocks.values).not.toHaveBeenCalled();
    },
  );
});
