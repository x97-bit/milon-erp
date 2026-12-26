import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  select: vi.fn(),
  offset: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.offset = vi.fn((value: number) => {
    mocks.offset(value);
    return chain;
  });
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.selectQueue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./db", () => ({
  db: { select: mocks.select },
  schema: {
    sales: { id: "sales.id", storeId: "sales.storeId", createdAt: "sales.createdAt", status: "sales.status" },
    saleItems: { saleId: "saleItems.saleId", storeId: "saleItems.storeId" },
    returns: { saleId: "returns.saleId", storeId: "returns.storeId", status: "returns.status" },
    exchanges: { id: "exchanges.id", saleId: "exchanges.saleId", storeId: "exchanges.storeId", status: "exchanges.status", originalItemId: "exchanges.originalItemId" },
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })),
  ne: vi.fn(),
  desc: vi.fn((value) => ({ type: "desc", value })),
  asc: vi.fn((value) => ({ type: "asc", value })),
  sql: Object.assign(vi.fn(), { join: vi.fn() }),
  and: vi.fn((...args) => ({ type: "and", args })),
  count: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
  like: vi.fn(),
  or: vi.fn(),
  inArray: vi.fn((...args) => ({ type: "inArray", args })),
  sum: vi.fn(),
  countDistinct: vi.fn(),
  isNotNull: vi.fn(),
}));

const __cashMock = vi.hoisted(() => ({ cash: vi.fn() }));
vi.mock("./financePostingService", () => ({
  assertSalesTillOpen: vi.fn(async () => ({ sessionId: "cash-a" })),
  addCashTransaction: __cashMock.cash,
  addJournalEntry: vi.fn(),
  requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (__cashMock.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; },
}));

const { salesRouter } = await import("./salesRouter");

const storeOwnerContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "admin" as const, name: "مالك المتجر" },
};

function queue(...results: unknown[][]) {
  mocks.selectQueue.push(...results);
}

function sale(id: string) {
  return {
    id,
    storeId: "store-a",
    invoiceNumber: `SN-${id}`,
    sellerName: "موظف",
    customerName: "عميل",
    saleDate: "2026-09-18",
    totalPriceDinar: 1_000,
    totalPriceUSD: 0,
    status: "posted",
    createdAt: new Date("2026-09-18T10:00:00.000Z"),
  };
}

describe("sales.list active-register pagination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.selectQueue.length = 0;
    mocks.select.mockImplementation(selectChain);
  });

  it("makes record 101 reachable on the third 50-row posted-sales page", async () => {
    queue(
      [{ count: 101 }],
      [sale("sale-101")],
      [{ id: "item-101", saleId: "sale-101", storeId: "store-a", quantity: 1, returnedQuantity: 0, purchaseCostDinar: 600 }],
      [],
    );

    const result = await salesRouter.createCaller(storeOwnerContext).list({ page: 3, limit: 50 });

    expect(mocks.offset).toHaveBeenCalledWith(100);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ id: "sale-101", status: "posted", totalCost: 600, profit: 400 });
    expect(result.pagination).toEqual({ page: 3, limit: 50, total: 101, totalPages: 3, hasNext: false, hasPrev: true });
  });

  it("uses posted sales in the requesting tenant by default and never reports an empty out-of-range page", async () => {
    queue(
      [{ count: 101 }],
      [sale("sale-101")],
      [],
      [],
    );

    const result = await salesRouter.createCaller(storeOwnerContext).list({ page: 99, limit: 50 });

    expect(mocks.offset).toHaveBeenCalledWith(100);
    expect(result.pagination).toEqual({ page: 3, limit: 50, total: 101, totalPages: 3, hasNext: false, hasPrev: true });
    expect(result.items.map((row) => row.id)).toEqual(["sale-101"]);
  });

  it("returns an explicit empty-page contract instead of treating missing rows as an unpaginated register", async () => {
    queue([{ count: 0 }]);

    const result = await salesRouter.createCaller(storeOwnerContext).list({ page: 4, limit: 50 });

    expect(mocks.select).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      items: [],
      pagination: { page: 1, limit: 50, total: 0, totalPages: 0, hasNext: false, hasPrev: false },
    });
  });
});
