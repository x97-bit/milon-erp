import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queue: [] as unknown[][], select: vi.fn(), insert: vi.fn(), update: vi.fn(), values: vi.fn(), set: vi.fn() }));
function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain); chain.where = vi.fn(() => chain); chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}
function writeChain(fn: any): any { fn.mockImplementation(() => ({ values: mocks.values.mockResolvedValue(undefined), set: mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }) })); }

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update })) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    accountingPeriods: { id: "id", storeId: "storeId", periodStart: "periodStart", periodEnd: "periodEnd", status: "status", periodStartDate: "periodStart", periodEndDate: "periodEnd" },
    sales: { storeId: "storeId", status: "status", saleDate: "saleDate", totalPriceDinar: "totalPriceDinar" },
    cashRegisterSessions: { storeId: "storeId", status: "status", sessionDate: "sessionDate", differenceIQD: "differenceIQD" },
    financialReversals: { storeId: "storeId", reversalDate: "reversalDate" },
    subscriptions: { storeId: "storeId" },
  },
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn(), and: vi.fn(), desc: vi.fn(), sql: Object.assign(vi.fn(), { join: vi.fn() }), between: vi.fn(), sum: vi.fn(), count: vi.fn(), gte: vi.fn(), lte: vi.fn() }));
const __cashMock = vi.hoisted(() => ({ cash: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: __cashMock.cash, addJournalEntry: vi.fn(), requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (__cashMock.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));

const { accountingRouter } = await import("./accountingRouter");
const ownerContext = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" } };

describe("accounting period close and reopen", () => {
  beforeEach(() => { mocks.queue.length = 0; vi.clearAllMocks(); mocks.select.mockImplementation(selectChain); writeChain(mocks.insert); writeChain(mocks.update); });

  it("closes a valid period with a reconciliation summary", async () => {
    mocks.queue.push([], [{ total: 125000, count: 3 }], [{ difference: 0, count: 1 }], [{ count: 2 }]);
    const caller = accountingRouter.createCaller(ownerContext);
    await expect(caller.periods.close({ periodStart: "2026-09-01", periodEnd: "2026-09-30", closingNotes: "تسوية شهرية" })).resolves.toMatchObject({ reconciliation: expect.stringContaining("3 فاتورة") });
    expect(mocks.insert).toHaveBeenCalled();
  });

  it("rejects closing an already closed period", async () => {
    mocks.queue.push([{ id: "period-a", status: "closed" }]);
    const caller = accountingRouter.createCaller(ownerContext);
    await expect(caller.periods.close({ periodStart: "2026-09-01", periodEnd: "2026-09-30" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("reopens a closed period only with a documented reason", async () => {
    mocks.queue.push([{ id: "period-a", status: "closed" }]);
    const caller = accountingRouter.createCaller(ownerContext);
    await expect(caller.periods.reopen({ id: "period-a", reason: "تصحيح فاتورة موثق" })).resolves.toEqual({ success: true });
    expect(mocks.update).toHaveBeenCalled();
  });

});
