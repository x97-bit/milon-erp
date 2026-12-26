import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  reads: [] as Array<{ table: unknown; predicate?: unknown; lock?: string }>,
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  transaction: vi.fn(),
  lockStoreFinance: vi.fn(async () => undefined),
}));

function selectChain(fields?: {id?: unknown; saleItemId?: unknown}): any {
  const read: { table: unknown; predicate?: unknown; lock?: string } = { table: undefined };
  const consume = () => {
    if (read.table === schema.warranties && fields?.id === schema.warranties.id && fields?.saleItemId === schema.warranties.saleItemId && read.lock === 'update') {
      mocks.reads.push({ ...read });
      return []; // No prior warranty reimbursement in these fixtures.
    }
    if (!mocks.queue.length) throw new Error("Unexpected select: missing financial fixture");
    mocks.reads.push({ ...read });
    return mocks.queue.shift()!;
  };
  const chain: any = {};
  chain.from = vi.fn((table) => { read.table = table; return chain; });
  chain.where = vi.fn((predicate) => { read.predicate = predicate; return chain; });
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn((lock) => { read.lock = lock; return Promise.resolve(consume()); });
  chain.then = (resolve: any, reject: any) => Promise.resolve().then(consume).then(resolve, reject);
  return chain;
}

// SQL lock contention is covered by the real-SQL suite; assert caller lock ordering here.
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: mocks.lockStoreFinance }));
vi.mock("./db", () => ({
  db: {
    select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.remove,
    transaction: mocks.transaction,
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    sales: { id: "id", storeId: "storeId", invoiceNumber: "invoiceNumber" },
    saleItems: { id: "id", saleId: "saleId", storeId: "storeId", status: "status" },
    inventory: { id: "id", storeId: "storeId", status: "status" },
    supplierPurchases: { id: "id", storeId: "storeId" }, inventoryMovements: { id: "id" },
    maintenance: { storeId: "storeId", purchaseId: "purchaseId", status: "status" },
    returns: { id: "id", storeId: "storeId", saleId: "saleId", saleItemId: "saleItemId", status: "status", createdAt: "createdAt" },
    exchanges: { id: "id", storeId: "storeId", saleId: "saleId", status: "status", createdAt: "createdAt" },
    debts: { id: "id", storeId: "storeId" }, debtTransactions: { id: "id" },
    installments: { id: "id", storeId: "storeId" }, deliveryCompanies: { id: "id", storeId: "storeId" }, deliveryTransactions: { id: "id" },
    installmentTransactions: { id: "id" },
    installmentPayments: { id: "id", installmentId: "installmentId" },
    cashRegisterTransactions: { id: "id", storeId: "storeId", referenceType: "referenceType", referenceId: "referenceId" },
    accountingPeriods: { id: "id", storeId: "storeId", status: "status", periodStart: "periodStart", periodEnd: "periodEnd" },
    warranties: { id: "id", storeId: "storeId", saleId: "saleId", saleItemId: "saleItemId", status: "status" },
    loyaltyCustomers: { id: "id", storeId: "storeId", phone: "phone" }, pointsTransactions: { id: "id", storeId: "storeId", invoiceId: "invoiceId" },
    subscriptions: { storeId: "storeId" },
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })), and: vi.fn((...args) => ({ type: "and", args })), ne: vi.fn((...args) => ({ type: "ne", args })),
  gte: vi.fn((...args) => ({ type: "gte", args })), lte: vi.fn((...args) => ({ type: "lte", args })),
  inArray: vi.fn((...args) => ({ type: "inArray", args })),
  desc: vi.fn((value) => ({ type: "desc", value })), sql: Object.assign(vi.fn(), { join: vi.fn() }),
}));

// Keep both accounting guards and canonical date parsing real, including closed history.
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));

const { returnsRouter, exchangesRouter } = await import("./returnsRouter");
const { schema } = await import("./db");

const ownerContext = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" } };
const sale = { id: "sale-a", storeId: "store-a", invoiceNumber: "SN0001", saleDate: "2026-09-01", customerName: "عميل", saleType: "cash", paymentMethod: "cash", totalPriceDinar: 50_000, totalPriceUSD: 0, subtotalDinar: 50_000 };
const item = { id: "item-a", saleId: "sale-a", storeId: "store-a", inventoryId: "inv-a", productType: "phone", quantity: 1, returnedQuantity: 0, priceDinar: 50_000, priceUSD: 0, name: "هاتف", status: "sold" };
const pendingReturn = { id: "return-a", storeId: "store-a", saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", quantity: 1, refundAmountDinar: 50_000, refundAmountUSD: 0, status: "pending" };
const receipt = { id: "receipt-a", storeId: "store-a", referenceType: "sale", referenceId: "sale-a", direction: "in", amountIQD: 50_000, amountUSD: 0 };

function queue(...items: unknown[][]) { mocks.queue.push(...items); }
function expectFinanceLock() {
  expect(mocks.transaction).toHaveBeenCalledTimes(1);
  expect(mocks.lockStoreFinance).toHaveBeenCalledWith("store-a", expect.objectContaining({ select: mocks.select, update: mocks.update }));
  expect(mocks.lockStoreFinance.mock.invocationCallOrder[0]).toBeLessThan(mocks.select.mock.invocationCallOrder[0]);
}
function expectReceiptLock() {
  expect(mocks.reads).toContainEqual({
    table: schema.cashRegisterTransactions,
    predicate: { type: "and", args: [
      { type: "eq", args: ["storeId", "store-a"] },
      { type: "eq", args: ["referenceType", "sale"] },
      { type: "inArray", args: ["referenceId", ["sale-a"]] },
    ] },
    lock: "update",
  });
}
function expectNoFinancialEffects() {
  expect(mocks.set).not.toHaveBeenCalled();
  expect(mocks.cash).not.toHaveBeenCalled();
  expect(mocks.journal).not.toHaveBeenCalled();
}

// Each return reads its pending row, effective period, locked source rows,
// historical period, prior item returns, complete invoice history, then receipts.
// Posting evidence also captures warranty/account state before and after effects.
function queueCashReturn(receipts: unknown[] = [receipt], inventory: unknown[] = [{ id: "inv-a", storeId: "store-a", status: "sold", purchaseId: null }]) {
  queue([sale], [item], [pendingReturn], [], [sale], [item], [], [], [item], [], [], receipts);
  if (inventory.length) queue([], inventory, []);
}

describe("atomic returns and exchanges", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.reads.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.transaction.mockImplementation(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.remove }));
    mocks.values.mockResolvedValue({});
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({}) });
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.remove.mockImplementation(() => ({ where: vi.fn().mockResolvedValue({}) }));
    mocks.cash.mockResolvedValue({ id: "cash-return" });
    mocks.journal.mockResolvedValue({ id: "journal-return" });
  });

  afterEach(() => {
    expect(mocks.queue).toEqual([]);
  });

  it("refuses a return for a sale outside the caller store before any write", async () => {
    queue([]);
    const caller = returnsRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-b", saleItemId: "item-b", returnDate: "2026-09-03", quantity: 1, status: "completed" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.values).not.toHaveBeenCalled();
    expectNoFinancialEffects();
    expectFinanceLock();
    expect(mocks.reads[0]).toMatchObject({ lock: "update", predicate: { type: "and", args: [{ type: "eq", args: ["id", "sale-b"] }, { type: "eq", args: ["storeId", "store-a"] }] } });
  });

  it("rejects a USD refund larger than the sold unit value before inventory or finance writes", async () => {
    const caller = returnsRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", refundAmountUSD: 101, quantity: 1, status: "completed" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // USD settlement is unsupported: refuse it even before a transaction or read.
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expectNoFinancialEffects();
  });

  it("restores stock and writes cash plus journal trace together for a completed cash return", async () => {
    queueCashReturn();
    const caller = returnsRouter.createCaller(ownerContext);
    const result = await caller.create({ saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", refundAmountDinar: 50_000, quantity: 1, status: "completed" });
    expect(result).toMatchObject({ status: "completed", effects: { cashTransactionId: "cash-return", journalEntryId: "journal-return", cashRefund: 50_000 } });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "return", destination: "inventory", quantity: 1 }));
    expect(mocks.cash).toHaveBeenCalledTimes(1);
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "return", referenceId: pendingReturn.id, direction: "out", amountIQD: 50_000, storeId: "store-a" }));
    expect(mocks.journal).toHaveBeenCalledTimes(1);
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "return", referenceId: pendingReturn.id, creditAmountIQD: 50_000, entryDate: "2026-09-03" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "voided" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "in_stock", saleId: null }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "returned", returnedQuantity: 1 }));
    expectFinanceLock();
    expectReceiptLock();
    const posting = mocks.values.mock.calls.find(([value]) => value.postingJson)?.[0];
    expect(posting).toMatchObject({ storeId: "store-a", returnId: pendingReturn.id });
    expect(JSON.parse(posting.postingJson)).toMatchObject({ version: 1, amount: 50_000, quantity: 1, inventoryId: item.inventoryId, effects: result.effects });
  });

  it("rejects an exchange when the selected replacement is not available in the caller store", async () => {
    queue([], [sale], [item], [], [item], [], [], [receipt], []);
    const caller = exchangesRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", originalItemId: "item-a", newInventoryId: "foreign-replacement", exchangeDate: "2026-09-03", priceDifferenceDinar: 0, status: "completed" })).rejects.toMatchObject({ code: "BAD_REQUEST", message: "الصنف البديل غير متاح في مخزون متجرك" });
    expect(mocks.values).not.toHaveBeenCalled();
    expectNoFinancialEffects();
    expectFinanceLock();
    expectReceiptLock();
    expect(mocks.reads.at(-1)).toMatchObject({ table: schema.inventory, lock: "update", predicate: { type: "and", args: [{ type: "eq", args: ["id", "foreign-replacement"] }, expect.objectContaining({ type: "and", args: expect.arrayContaining([{ type: "eq", args: ["storeId", "store-a"] }]) })] } });
  });

  it("rejects an exchange price difference that exceeds the original item value", async () => {
    queue([], [sale], [item], [], [item], [], []);
    const caller = exchangesRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", originalItemId: "item-a", newInventoryId: "inv-replacement", exchangeDate: "2026-09-03", priceDifferenceDinar: -50_001, status: "completed" })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("50000 IQD") });
    expect(mocks.values).not.toHaveBeenCalled();
    expectNoFinancialEffects();
    expectFinanceLock();
  });

  it("writes the exchange price difference as one referenced cash and journal effect", async () => {
    const original = { ...item, inventoryId: "inv-original", name: "الهاتف القديم" };
    const replacement = { id: "inv-replacement", storeId: "store-a", productType: "phone", quantity: 1, name: "الهاتف البديل", purchaseId: "purchase-replacement", purchasePriceDinar: 40_000, totalCostDinar: 40_000, model: null, color: null, imei: null, storage: null, status: "in_stock" };
    queue([], [sale], [original], [], [original], [], [], [receipt], [replacement], [{ id: "inv-original", storeId: "store-a", purchaseId: null }]);
    const caller = exchangesRouter.createCaller(ownerContext);
    const result = await caller.create({ saleId: "sale-a", originalItemId: "item-a", newInventoryId: "inv-replacement", exchangeDate: "2026-09-03", priceDifferenceDinar: 5_000, status: "completed" });
    expect(result).toMatchObject({ id: expect.any(String), newItemId: expect.any(String) });
    expect(mocks.cash).toHaveBeenCalledTimes(1);
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "exchange_adjustment", direction: "in", amountIQD: 5_000, referenceType: "exchange", referenceId: result.id }));
    expect(mocks.journal).toHaveBeenCalledTimes(1);
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "exchange_adjustment", debitAmountIQD: 5_000, creditAmountIQD: 0, referenceType: "exchange", referenceId: result.id }));
    // Preserve the evidenced 50,000 sale and add only the 5,000 top-up.
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ totalPriceDinar: 55_000, subtotalDinar: 55_000 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ id: result.newItemId, inventoryId: replacement.id, priceDinar: 55_000, quantity: 1 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ id: result.id, originalItemId: item.id, newItemId: result.newItemId, priceDifferenceDinar: 5_000, status: "completed" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "sold" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "returned", returnedQuantity: 1 }));
    expectFinanceLock();
    expectReceiptLock();
  });

  it("adds a signed installment-history reversal when an installment sale is returned", async () => {
    const installmentSale = { ...sale, saleType: "installment", linkedInstallmentId: "inst-a", totalPriceDinar: 40_000, subtotalDinar: 40_000 };
    const installmentItem = { ...item, priceDinar: 40_000 };
    const installmentReturn = { ...pendingReturn, refundAmountDinar: 40_000 };
    const installment = { id: "inst-a", storeId: "store-a", currency: "IQD", status: "active", totalPrice: "40000", paidAmount: "0", remainingAmount: "40000", notes: null };
    const settledInstallment = { ...installment, totalPrice: "0", remainingAmount: "0", status: "cancelled", nextPaymentDate: null };
    const reversalCharge = { id: "return-charge", installmentId: installment.id, saleId: sale.id, returnId: installmentReturn.id, type: "return", amount: "-40000" };
    queue([installmentSale], [installmentItem], [installmentReturn], [], [installmentSale], [installmentItem], [], [], [installmentItem], [], [], [installment], []);
    queue([installment], [], [], [], [{ id: "inv-a", storeId: "store-a", purchaseId: null }], [installment]);
    queue([settledInstallment], [], [reversalCharge], []);
    const caller = returnsRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", refundAmountDinar: 40_000, quantity: 1, status: "completed" })).resolves.toMatchObject({ status: "completed", effects: { cashRefund: 0, cashTransactionId: null, journalEntryId: "journal-return" } });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ installmentId: "inst-a", type: "return", amount: "-40000", saleId: "sale-a", returnId: installmentReturn.id }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ totalPrice: "0", paidAmount: "0", remainingAmount: "0", status: "cancelled", nextPaymentDate: null }));
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ creditAmountIQD: 40_000, referenceType: "return", entryDate: "2026-09-03" }));
    expectFinanceLock();
    expect(mocks.reads).toContainEqual(expect.objectContaining({ table: schema.installmentPayments, lock: "update" }));
    const posting = mocks.values.mock.calls.find(([value]) => value.postingJson)?.[0];
    expect(posting).toMatchObject({ storeId: "store-a", returnId: installmentReturn.id });
    expect(JSON.parse(posting.postingJson)).toMatchObject({ before: { account: installment }, after: { account: settledInstallment }, charges: [reversalCharge], amount: 40_000, quantity: 1 });
  });

  it("rejects a return without sufficient receipts before stock or financial effects", async () => {
    queueCashReturn([{ ...receipt, amountIQD: 49_999 }], []);
    const caller = returnsRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", refundAmountDinar: 50_000, quantity: 1, status: "completed" })).rejects.toMatchObject({ code: "CONFLICT" });
    // Only the provisional return was inserted; rejection propagates out of the transaction.
    expect(mocks.values).toHaveBeenCalledTimes(1);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ status: "pending" }));
    expectNoFinancialEffects();
    await expect(mocks.transaction.mock.results[0].value).rejects.toMatchObject({ code: "CONFLICT" });
    expectFinanceLock();
    expectReceiptLock();
  });

  it("rejects a return that would restate a closed historical period", async () => {
    queue([sale], [item], [pendingReturn], [], [sale], [item], [{ id: "period-a", periodStart: "2026-09-01", periodEnd: "2026-09-02" }]);
    const caller = returnsRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-09-03", refundAmountDinar: 50_000, quantity: 1, status: "completed" })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("2026-09-01") });
    expect(mocks.values).toHaveBeenCalledTimes(1);
    expectNoFinancialEffects();
    await expect(mocks.transaction.mock.results[0].value).rejects.toMatchObject({ code: "CONFLICT" });
    expectFinanceLock();
    expect(mocks.reads.at(-1)).toMatchObject({ table: schema.accountingPeriods, predicate: { type: "and", args: [
      { type: "eq", args: ["storeId", "store-a"] }, { type: "eq", args: ["status", "closed"] },
      { type: "lte", args: ["periodStart", "2026-09-03"] }, { type: "gte", args: ["periodEnd", "2026-09-01"] },
    ] } });
  });

  it("rejects an exchange across a closed historical period before any write", async () => {
    queue([], [sale], [item], [{ id: "period-a", periodStart: "2026-09-01", periodEnd: "2026-09-02" }]);
    const caller = exchangesRouter.createCaller(ownerContext);
    await expect(caller.create({ saleId: "sale-a", originalItemId: "item-a", newInventoryId: "inv-replacement", exchangeDate: "2026-09-03", priceDifferenceDinar: 5_000, status: "completed" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.values).not.toHaveBeenCalled();
    expectNoFinancialEffects();
    await expect(mocks.transaction.mock.results[0].value).rejects.toMatchObject({ code: "CONFLICT" });
    expectFinanceLock();
  });
});
