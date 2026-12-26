import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  transaction: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  audit: vi.fn(),
  tx: {} as any,
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn(() => Promise.resolve(mocks.queue.shift() || []));
  chain.then = (resolve: any, reject: any) =>
    Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
  queryCache: {
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
  },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    accountingPeriods: {
      id: "id",
      storeId: "storeId",
      status: "status",
      periodStart: "periodStart",
      periodEnd: "periodEnd",
    },
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
  ne: vi.fn(),
  desc: vi.fn(),
  asc: vi.fn(),
  sql: Object.assign(vi.fn(), { join: vi.fn() }),
  and: vi.fn(),
  count: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
  like: vi.fn(),
  or: vi.fn(),
  inArray: vi.fn(),
  sum: vi.fn(),
  countDistinct: vi.fn(),
  isNotNull: vi.fn(),
}));

vi.mock("./financePostingService", () => ({
  assertSalesTillOpen: vi.fn(async () => ({ sessionId: "cash-a" })),
  addCashTransaction: mocks.cash,
  addJournalEntry: mocks.journal,
  requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; },
}));
vi.mock("./auth", () => ({ logAuditEvent: (...args: unknown[]) => mocks.audit(...args) }));

const { salesRouter } = await import("./salesRouter");
const { assertAccountingPeriodOpen, parseCanonicalBusinessDate } = await import("./accountingPeriodGuard");

const ownerContext = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "owner-a",
    storeId: "store-a",
    role: "store_admin" as const,
    name: "مالك المتجر",
  },
};

function saleInput(overrides: Record<string, unknown> = {}) {
  return {
    sellerName: "موظف المبيعات",
    customerName: "عميل الاختبار",
    saleDate: "2026-10-02",
    paymentMethod: "cash" as const,
    saleType: "cash" as const,
    warrantyDays: 0,
    items: [{
      inventoryId: "inventory-a",
      productType: "phone" as const,
      name: "هاتف",
      quantity: 1,
      priceDinar: 100_000,
      priceUSD: 0,
    }],
    ...overrides,
  };
}

describe("sales period remediation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.tx = {
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
    };
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue({ affectedRows: 1 });
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({ affectedRows: 1 }) });
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.transaction.mockImplementation(async (callback: any) => callback(mocks.tx));
    mocks.audit.mockResolvedValue(undefined);
  });

  it.each(["2026-2-03", "2026-02-30", "2026-13-01", "2026-01-00"]) (
    "rejects non-canonical calendar date %s before an accounting-period query",
    async (effectiveDate) => {
      expect(() => parseCanonicalBusinessDate(effectiveDate)).toThrow("YYYY-MM-DD");
      await expect(assertAccountingPeriodOpen({ storeId: "store-a", effectiveDate, executor: mocks.tx }))
        .rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(mocks.select).not.toHaveBeenCalled();
    },
  );

  it("rejects an invalid sale date and an excessive discount before opening a financial transaction", async () => {
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.create(saleInput({ saleDate: "2026-02-30" })))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create(saleInput({ discountAmount: 100_001 })))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("rejects a closed-period sale void inside its transaction with no business writes", async () => {
    mocks.queue.push([{
      id: "period-october",
      periodStart: "2026-10-01",
      periodEnd: "2026-10-31",
    }]);
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.delete({ id: "sale-a", reason: "إلغاء الفاتورة في الفترة المقفلة" }))
      .rejects.toMatchObject({ code: "CONFLICT" });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.select).toHaveBeenCalledTimes(1);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });
});
