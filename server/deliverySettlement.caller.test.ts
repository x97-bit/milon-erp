import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), values: vi.fn(), set: vi.fn(),
  cash: vi.fn(), journal: vi.fn(), lock: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn((mode: string) => { mocks.lock(mode); return chain; });
  chain.then = (resolve: any, reject: any) => {
    if (!mocks.queue.length) return Promise.reject(new Error("Missing synthetic delivery query result")).then(resolve, reject);
    return Promise.resolve(mocks.queue.shift()!).then(resolve, reject);
  };
  return chain;
}

vi.mock("./db", async () => ({
  db: {
    select: mocks.select, insert: mocks.insert, update: mocks.update,
    transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update })),
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: await import("../drizzle/schema"),
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined), parseCanonicalBusinessDate: (value: string) => value }));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));

const { deliveryRouter } = await import("./deliveryRouter");
const { schema } = await import("./db");
const ownerContext = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" } };
const company = { id: "company-a", storeId: "store-a", name: "شركة", pendingBalanceDinar: 50_000, pendingBalanceUSD: 0 };
const settlement = { id: "settlement-a", storeId: "store-a", deliveryCompanyId: "company-a", transactionType: "settlement", amountDinar: 20_000, amountUSD: 0, transactionDate: "2026-09-03", cashTransactionId: "cash-original", journalEntryId: "journal-original" };
function queue(...values: unknown[][]) { mocks.queue.push(...values); }
const dialect = new MySqlDialect();

function noWrites() {
  expect(mocks.values).not.toHaveBeenCalled();
  expect(mocks.set).not.toHaveBeenCalled();
  expect(mocks.journal).not.toHaveBeenCalled();
}

describe("delivery settlement integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.queue.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue({}); mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) }); mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.cash.mockResolvedValue({ id: "cash-settlement" }); mocks.journal.mockResolvedValue({ id: "journal-settlement" });
  });

  it("rejects a settlement larger than the company's own pending balance before any write", async () => {
    queue([company]);
    const caller = deliveryRouter.createCaller(ownerContext);
    await expect(caller.recordSettlement({ companyId: "company-a", amountDinar: 50_001, settlementDate: "2026-09-03" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    noWrites(); expect(mocks.cash).not.toHaveBeenCalled();
  });

  it("records an in-cash receipt and journal reference together with the balance reduction", async () => {
    queue([company]);
    const caller = deliveryRouter.createCaller(ownerContext);
    await expect(caller.recordSettlement({ companyId: "company-a", amountDinar: 20_000, settlementDate: "2026-09-03", reference: "TR-1" })).resolves.toMatchObject({ cashTransactionId: "cash-settlement", journalEntryId: "journal-settlement", remainingBalanceDinar: 30_000 });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "delivery_settlement", direction: "in", amountIQD: 20_000, referenceType: "delivery_settlement" }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "delivery_settlement", debitAmountIQD: 20_000, referenceType: "delivery_settlement" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ deliveryCompanyId: "company-a", cashTransactionId: "cash-settlement", journalEntryId: "journal-settlement" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ updatedAt: expect.any(Date) }));
    expect(mocks.values).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith(schema.deliveryCompanies);
    const balanceUpdate = mocks.set.mock.calls[0][0];
    expect(dialect.sqlToQuery(balanceUpdate.pendingBalanceDinar).params).toEqual([20_000]);
    const predicate = mocks.set.mock.results[0].value.where.mock.calls[0][0];
    expect(dialect.sqlToQuery(predicate).params).toEqual(["company-a", "store-a", 50_000]);
  });

  it("rejects a positive cash settlement when the cash session adapter returns no receipt instead of inventing journal-only success", async () => {
    queue([company]); mocks.cash.mockResolvedValueOnce(null);
    await expect(deliveryRouter.createCaller(ownerContext).recordSettlement({ companyId: "company-a", amountDinar: 20_000, settlementDate: "2026-09-03" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.cash).toHaveBeenCalledTimes(1); noWrites();
  });

  it("reverses a delivery settlement through cash, journal, and a unique financial reversal", async () => {
    queue([settlement], [], [{ ...company, pendingBalanceDinar: 30_000 }], [], []);
    const caller = deliveryRouter.createCaller(ownerContext);
    await expect(caller.voidSettlement({ id: "settlement-a", reason: "مبلغ غير صحيح", reversalDate: "2026-09-05" })).resolves.toMatchObject({ success: true, reversalCashTransactionId: "cash-settlement", reversalJournalEntryId: "journal-settlement" });
    expect(mocks.lock.mock.calls).toEqual([["update"]]);
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "delivery_settlement_reversal", direction: "out", amountIQD: 20_000, referenceType: "financial_reversal" }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "delivery_settlement_reversal", creditAmountIQD: 20_000, referenceType: "financial_reversal" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ sourceType: "delivery_settlement", sourceId: "settlement-a", sourceCashTransactionId: "cash-original", sourceJournalEntryId: "journal-original" }));
    expect(mocks.values).toHaveBeenCalledTimes(1);
    expect(mocks.insert).toHaveBeenCalledWith(schema.financialReversals);
    const update = mocks.set.mock.calls[0][0];
    expect(dialect.sqlToQuery(update.pendingBalanceDinar).params).toEqual([20_000]);
    expect(dialect.sqlToQuery(update.pendingBalanceUSD).params).toEqual([0]);
    expect(mocks.queue).toEqual([]);
  });

  it("rejects an already reversed settlement while retaining the settlement row lock and making no financial writes", async () => {
    queue([settlement], [{ id: "existing-reversal" }]);
    await expect(deliveryRouter.createCaller(ownerContext).voidSettlement({ id: settlement.id, reason: "محاولة مكررة", reversalDate: "2026-09-05" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.lock.mock.calls).toEqual([["update"]]);
    noWrites(); expect(mocks.cash).not.toHaveBeenCalled();
  });

  it("rejects a reversal before its fully populated original settlement date before any financial effect", async () => {
    queue([settlement], [], [company]);
    await expect(deliveryRouter.createCaller(ownerContext).voidSettlement({ id: settlement.id, reason: "تاريخ سابق", reversalDate: "2026-09-02" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    noWrites(); expect(mocks.cash).not.toHaveBeenCalled();
  });
});
