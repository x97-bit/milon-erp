import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: {
    select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.remove,
    transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.remove })),
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    sales: { id: "id", storeId: "storeId", invoiceNumber: "invoiceNumber" },
    saleItems: { id: "id", saleId: "saleId", storeId: "storeId", status: "status" },
    inventory: { id: "id", storeId: "storeId", status: "status" },
    supplierPurchases: { id: "id" }, inventoryMovements: { id: "id" },
    returns: { id: "id", storeId: "storeId", saleId: "saleId", saleItemId: "saleItemId", status: "status", createdAt: "createdAt" },
    exchanges: { id: "id", storeId: "storeId", saleId: "saleId", createdAt: "createdAt" },
    debts: { id: "id", storeId: "storeId" }, debtTransactions: { id: "id" },
    installments: { id: "id", storeId: "storeId" }, deliveryCompanies: { id: "id", storeId: "storeId" }, deliveryTransactions: { id: "id" },
    installmentTransactions: { id: "id" },
    warranties: { id: "id", storeId: "storeId", saleId: "saleId", saleItemId: "saleItemId", status: "status" },
    loyaltyCustomers: { id: "id", storeId: "storeId", phone: "phone" }, pointsTransactions: { id: "id", storeId: "storeId", invoiceId: "invoiceId" },
    subscriptions: { storeId: "storeId" },
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })), and: vi.fn((...args) => ({ type: "and", args })), ne: vi.fn((...args) => ({ type: "ne", args })),
  desc: vi.fn((value) => ({ type: "desc", value })), sql: Object.assign(vi.fn(), { join: vi.fn() }),
}));

vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined) }));
vi.mock("./cashRegisterRouter", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));

const { returnsRouter, exchangesRouter } = await import("./returnsRouter");

const ownerContext = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" } };

function queue(...items: unknown[][]) { mocks.queue.push(...items); }

describe("atomic returns and exchanges", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue({});
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({}) });
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.remove.mockImplementation(() => ({ where: vi.fn().mockResolvedValue({}) }));
    mocks.cash.mockResolvedValue({ id: "cash-return" });
    mocks.journal.mockResolvedValue({ id: "journal-return" });
  });

  it("refuses a return for a sale outside the caller store before any write", async () => {
    queue([]);
    const caller = returnsRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-b", saleItemId: "item-b", returnDate: "2026-09-03", quantity: 1, status: "completed" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("rejects a USD refund larger than the sold unit value before inventory or finance writes", async () => {
    const sale = { id: "sale-a", storeId: "store-a", invoiceNumber: "SN0001", customerName: "عميل", saleType: "cash", paymentMethod: "cash" };
    const item = { id: "item-a", saleId: "sale-a", storeId: "store-a", inventoryId: "inv-a", productType: "phone", quantity: 1, returnedQuantity: 0, priceDinar: 0, priceUSD: 100, name: "هاتف", status: "sold" };
    const pendingReturn = { id: expect.any(String), storeId: "store-a", saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", quantity: 1, refundAmountDinar: 0, refundAmountUSD: 101, status: "pending" };
    queue([sale], [item], [pendingReturn], [sale], [item], []);
    const caller = returnsRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", refundAmountUSD: 101, quantity: 1, status: "completed" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
  });

  it("restores stock and writes cash plus journal trace together for a completed cash return", async () => {
    const sale = { id: "sale-a", storeId: "store-a", invoiceNumber: "SN0001", customerName: "عميل", saleType: "cash", paymentMethod: "cash", totalPriceDinar: 50_000 };
    const item = { id: "item-a", saleId: "sale-a", storeId: "store-a", inventoryId: "inv-a", productType: "phone", quantity: 1, priceDinar: 50_000, name: "هاتف", status: "sold" };
    const pendingReturn = { id: expect.any(String), storeId: "store-a", saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", quantity: 1, refundAmountDinar: 50_000, status: "pending" };
    // select order: invoice items, completed exchanges, other completed refunds (RET-01 net allocation)
    queue([sale], [item], [pendingReturn], [sale], [item], [], [item], [], [], [{ id: "inv-a", storeId: "store-a", status: "sold", purchaseId: null }], [item], [pendingReturn]);
    const caller = returnsRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", refundAmountDinar: 50_000, quantity: 1, status: "completed" })).resolves.toMatchObject({ status: "completed", effects: { cashTransactionId: "cash-return", journalEntryId: "journal-return" } });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "return", destination: "inventory" }));
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "return", direction: "out" }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "return", creditAmountIQD: 50_000 }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "voided" }));
  });

  it("rejects an exchange when the selected replacement is not available in the caller store", async () => {
    queue(
      [{ id: "sale-a", storeId: "store-a", invoiceNumber: "SN0001" }],
      [{ id: "item-a", saleId: "sale-a", storeId: "store-a", inventoryId: "inv-a", productType: "phone", quantity: 1, status: "sold" }],
      [],
    );
    const caller = exchangesRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", originalItemId: "item-a", newInventoryId: "foreign-replacement", exchangeDate: "2026-09-03", priceDifferenceDinar: 0, status: "completed" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("rejects an exchange price difference that exceeds the original item value", async () => {
    queue(
      [{ id: "sale-a", storeId: "store-a", invoiceNumber: "SN0001" }],
      [{ id: "item-a", saleId: "sale-a", storeId: "store-a", inventoryId: "inv-a", productType: "phone", quantity: 1, priceDinar: 50_000, priceUSD: 0, status: "sold" }],
    );
    const caller = exchangesRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", originalItemId: "item-a", newInventoryId: "inv-replacement", exchangeDate: "2026-09-03", priceDifferenceDinar: -50_001, status: "completed" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("writes the exchange price difference as one referenced cash and journal effect", async () => {
    const sale = { id: "sale-a", storeId: "store-a", invoiceNumber: "SN0001", customerName: "عميل", saleType: "cash", paymentMethod: "cash" };
    const original = { id: "item-a", saleId: "sale-a", storeId: "store-a", inventoryId: "inv-original", productType: "phone", quantity: 1, priceDinar: 50_000, priceUSD: 0, name: "الهاتف القديم", status: "sold" };
    const replacement = { id: "inv-replacement", storeId: "store-a", productType: "phone", quantity: 1, name: "الهاتف البديل", purchaseId: "purchase-replacement", purchasePriceDinar: 40_000, totalCostDinar: 40_000, model: null, color: null, imei: null, storage: null, status: "in_stock" };
    queue([sale], [original], [replacement], [{ id: "inv-original", storeId: "store-a", purchaseId: null }], [original, { id: "new-item", storeId: "store-a", priceDinar: 55_000, status: "sold" }]);
    const caller = exchangesRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", originalItemId: "item-a", newInventoryId: "inv-replacement", exchangeDate: "2026-09-03", priceDifferenceDinar: 5_000, status: "completed" })).resolves.toMatchObject({ newItemId: expect.any(String) });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "exchange_adjustment", direction: "in", amountIQD: 5_000, referenceType: "exchange" }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "exchange_adjustment", debitAmountIQD: 5_000, referenceType: "exchange" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ totalPriceDinar: 5_000, subtotalDinar: 5_000 }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "sold" }));
  });

  it("adds a signed installment-history reversal when an installment sale is returned", async () => {
    const sale = { id: "sale-a", storeId: "store-a", invoiceNumber: "SN0001", customerName: "عميل", saleType: "installment", paymentMethod: "cash", linkedInstallmentId: "inst-a", totalPriceDinar: 40_000, totalPriceUSD: 0, subtotalDinar: 40_000 };
    const item = { id: "item-a", saleId: "sale-a", storeId: "store-a", inventoryId: "inv-a", productType: "phone", quantity: 1, returnedQuantity: 0, priceDinar: 40_000, name: "هاتف", status: "sold" };
    const pendingReturn = { id: expect.any(String), storeId: "store-a", saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", quantity: 1, refundAmountDinar: 40_000, refundAmountUSD: 0, status: "pending" };
    queue([sale], [item], [pendingReturn], [sale], [item], [], [item], [], [], [{ id: "inv-a", storeId: "store-a", purchaseId: null }], [{ id: "inst-a", storeId: "store-a", totalPrice: "40000", paidAmount: "0", notes: null }]);
    const caller = returnsRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", refundAmountDinar: 40_000, quantity: 1, status: "completed" })).resolves.toMatchObject({ status: "completed" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ installmentId: "inst-a", type: "return", amount: "-40000", saleId: "sale-a" }));
  });
});
