import { businessDate } from "../shared/businessDate";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  execute: vi.fn(async () => [{ affectedRows: 1 }]),
  assertAccountingPeriodOpen: vi.fn(async () => undefined),
  parseCanonicalBusinessDate: vi.fn(),
}));
function chain(): any {
  const result: any = {};
  result.from = vi.fn(() => result); result.where = vi.fn(() => result); result.orderBy = vi.fn(() => result); result.groupBy = vi.fn(() => result); result.for = vi.fn(() => result);
  result.limit = vi.fn(() => result);
  result.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return result;
}
vi.mock("./db", () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: vi.fn(async (callback: any) => callback({ rollback: (): never => { throw new Error("synthetic transaction rolled back"); }, select: mocks.select, insert: mocks.insert, update: mocks.update, execute: mocks.execute })) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    stores: { id: "id" },
    cashRegisterSessions: { id: "id", storeId: "storeId", status: "status", openedAt: "openedAt", sessionDate: "sessionDate" },
    cashRegisterTransactions: { id: "id", storeId: "storeId", sessionId: "sessionId", direction: "direction", amountIQD: "amountIQD", amountUSD: "amountUSD", currency: "currency", transactionType: "transactionType", referenceType: "referenceType", referenceId: "referenceId", createdAt: "createdAt" },
    journalEntries: { id: "id", storeId: "storeId", sequenceNumber: "sequenceNumber", entryDate: "entryDate", entryType: "entryType", referenceType: "referenceType", referenceId: "referenceId", debitAmountIQD: "debitAmountIQD", creditAmountIQD: "creditAmountIQD" },
    journalSequences: { storeId: "storeId", lastSequence: "lastSequence", updatedAt: "updatedAt" },
    financialReversals: { id: "id", storeId: "storeId", sourceType: "sourceType", sourceId: "sourceId" },
    subscriptions: { storeId: "storeId" },
  },
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), and: vi.fn(), desc: vi.fn(), sum: vi.fn(), count: vi.fn(), sql: vi.fn((parts: TemplateStringsArray | string) => typeof parts === "string" ? parts : parts.join("?")), gte: vi.fn(), lte: vi.fn() }));
vi.mock("./accountingPeriodGuard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./accountingPeriodGuard")>();
  mocks.parseCanonicalBusinessDate.mockImplementation(actual.parseCanonicalBusinessDate);
  return {
    ...actual,
    assertAccountingPeriodOpen: mocks.assertAccountingPeriodOpen,
    parseCanonicalBusinessDate: mocks.parseCanonicalBusinessDate,
  };
});
const { cashRegisterRouter } = await import("./cashRegisterRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };
const openSession = { get sessionDate() { return businessDate(); }, id: "cash-a", storeId: "store-a", status: "open", openingBalanceIQD: 10_000, openingBalanceUSD: "0" };
function queue(...values: unknown[][]) { mocks.queue.push(...values); }

describe("cash register atomic operations", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.queue.length = 0; mocks.select.mockImplementation(chain);
    mocks.values.mockResolvedValue({}); mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({ affectedRows: 1 }) }); mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.execute.mockResolvedValue([{ affectedRows: 1 }]);
  });

  it("refuses an empty deposit payload before opening any cash or journal writes", async () => {
    const caller = cashRegisterRouter.createCaller(context);
    await expect(caller.deposit({ amountIQD: 0, amountUSD: 0, description: "اختبار" })).rejects.toBeTruthy();
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("writes deposit cash movement and its linked journal entry in one transaction", async () => {
    queue([{ id: "store-a" }], [openSession], [openSession], [{ seq: 3 }], [{ lastSequence: 4 }]);
    const caller = cashRegisterRouter.createCaller(context);
    await expect(caller.deposit({ amountIQD: 5_000, description: "إيداع اختبار" })).resolves.toMatchObject({ success: true, sessionId: "cash-a", cashTransactionId: expect.any(String), journalEntryId: expect.any(String) });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "deposit", direction: "in", amountIQD: 5_000 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ entryType: "deposit", referenceType: "cash_transaction" }));
    expect(mocks.assertAccountingPeriodOpen).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a",
      effectiveDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      executor: expect.anything(),
    }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ entryType: "deposit", entryDate: openSession.sessionDate }));
    expect(mocks.queue).toHaveLength(0);
  });

  it("writes withdrawal cash movement and its linked journal entry in one transaction", async () => {
    queue([{ id: "store-a" }], [openSession], [openSession], [{ seq: 4 }], [{ lastSequence: 5 }]);
    const caller = cashRegisterRouter.createCaller(context);
    await expect(caller.withdraw({ amountIQD: 3_000, description: "سحب اختبار" })).resolves.toMatchObject({ success: true, sessionId: "cash-a" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "withdrawal", direction: "out", amountIQD: 3_000 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ entryType: "withdrawal", referenceType: "cash_transaction" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ entryType: "withdrawal", entryDate: openSession.sessionDate }));
    expect(mocks.queue).toHaveLength(0);
  });

  it("reverses a manual deposit rather than deleting the source cash movement", async () => {
    queue(
      [{ id: "manual-a", storeId: "store-a", transactionType: "deposit", direction: "in", amountIQD: 5_000, amountUSD: "0", currency: "IQD", referenceType: "manual" }],
      [],
      [{ id: "journal-original" }],
      [{ id: "store-a" }],
      [openSession],
      [{ seq: 6 }],
      [{ lastSequence: 7 }],
    );
    const caller = cashRegisterRouter.createCaller(context);
    await expect(caller.voidManualTransaction({ id: "manual-a", reason: "قيد مكرر", reversalDate: "2026-09-05" })).resolves.toMatchObject({ success: true, reversalCashTransactionId: expect.any(String), reversalJournalEntryId: expect.any(String) });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "deposit_reversal", direction: "out", referenceType: "financial_reversal" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ entryType: "deposit_reversal", creditAmountIQD: 5_000, referenceType: "financial_reversal" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ sourceType: "cash_transaction", sourceId: "manual-a", sourceCashTransactionId: "manual-a", sourceJournalEntryId: "journal-original" }));
    expect(mocks.parseCanonicalBusinessDate).toHaveBeenCalledWith("2026-09-05");
    expect(mocks.assertAccountingPeriodOpen).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a",
      effectiveDate: "2026-09-05",
      executor: expect.anything(),
    }));
  });
});
