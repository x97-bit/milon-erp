import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), values: vi.fn(), set: vi.fn(),
  cash: vi.fn(), journal: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./db", () => ({
  db: {
    select: mocks.select, insert: mocks.insert, update: mocks.update,
    transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update })),
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    deliveryCompanies: { id: "id", storeId: "storeId", isActive: "isActive", createdAt: "createdAt", pendingBalanceDinar: "pendingBalanceDinar", pendingBalanceUSD: "pendingBalanceUSD", updatedAt: "updatedAt" },
    deliveryTransactions: { id: "id", storeId: "storeId", deliveryCompanyId: "deliveryCompanyId", transactionType: "transactionType", cashTransactionId: "cashTransactionId", journalEntryId: "journalEntryId", createdAt: "createdAt" },
    financialReversals: { id: "id", storeId: "storeId", sourceType: "sourceType", sourceId: "sourceId" },
    subscriptions: { storeId: "storeId" },
  },
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn((...args) => ({ type: "eq", args })), and: vi.fn((...args) => ({ type: "and", args })), desc: vi.fn(), gte: vi.fn((...args) => ({ type: "gte", args })), sql: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined), parseCanonicalBusinessDate: (value: string) => value }));
vi.mock("./cashRegisterRouter", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));

const { deliveryRouter } = await import("./deliveryRouter");
const ownerContext = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" } };
function queue(...values: unknown[][]) { mocks.queue.push(...values); }

describe("delivery settlement integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.queue.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue({}); mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) }); mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.cash.mockResolvedValue({ id: "cash-settlement" }); mocks.journal.mockResolvedValue({ id: "journal-settlement" });
  });

  it("rejects a settlement larger than the company's own pending balance before any write", async () => {
    queue([{ id: "company-a", storeId: "store-a", name: "شركة", pendingBalanceDinar: 50_000 }]);
    const caller = deliveryRouter.createCaller(ownerContext);
    await expect(caller.recordSettlement({ companyId: "company-a", amountDinar: 50_001, settlementDate: "2026-09-03" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled(); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("records an in-cash receipt and journal reference together with the balance reduction", async () => {
    queue([{ id: "company-a", storeId: "store-a", name: "شركة", pendingBalanceDinar: 50_000 }]);
    const caller = deliveryRouter.createCaller(ownerContext);
    await expect(caller.recordSettlement({ companyId: "company-a", amountDinar: 20_000, settlementDate: "2026-09-03", reference: "TR-1" })).resolves.toMatchObject({ cashTransactionId: "cash-settlement", journalEntryId: "journal-settlement", remainingBalanceDinar: 30_000 });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "delivery_settlement", direction: "in", amountIQD: 20_000, referenceType: "delivery_settlement" }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "delivery_settlement", debitAmountIQD: 20_000, referenceType: "delivery_settlement" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ deliveryCompanyId: "company-a", cashTransactionId: "cash-settlement", journalEntryId: "journal-settlement" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ updatedAt: expect.any(Date) }));
  });

  it("reverses a delivery settlement through cash, journal, and a unique financial reversal", async () => {
    queue(
      [{ id: "settlement-a", storeId: "store-a", deliveryCompanyId: "company-a", transactionType: "settlement", amountDinar: 20_000, amountUSD: 0, cashTransactionId: "cash-original", journalEntryId: "journal-original" }],
      [],
      [{ id: "company-a", storeId: "store-a", name: "شركة", pendingBalanceDinar: 30_000, pendingBalanceUSD: 0 }],
    );
    const caller = deliveryRouter.createCaller(ownerContext);
    await expect(caller.voidSettlement({ id: "settlement-a", reason: "مبلغ غير صحيح", reversalDate: "2026-09-05" })).resolves.toMatchObject({ success: true, reversalCashTransactionId: "cash-settlement", reversalJournalEntryId: "journal-settlement" });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "delivery_settlement_reversal", direction: "out", amountIQD: 20_000, referenceType: "financial_reversal" }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "delivery_settlement_reversal", creditAmountIQD: 20_000, referenceType: "financial_reversal" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ sourceType: "delivery_settlement", sourceId: "settlement-a", sourceCashTransactionId: "cash-original", sourceJournalEntryId: "journal-original" }));
  });
});
