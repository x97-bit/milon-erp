import { readFileSync } from "node:fs";
import { describe, expect, beforeEach, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  transaction: vi.fn(),
}));

function selectChain(): any {
  let table: unknown;
  const result: any = {};
  result.from = vi.fn((value: unknown) => { table = value; return result; });
  result.where = vi.fn(() => result);
  result.limit = vi.fn(() => result);
  result.for = vi.fn(() => result);
  result.orderBy = vi.fn(() => result);
  result.groupBy = vi.fn(() => result);
  result.then = (resolve: any, reject: any) =>
    Promise.resolve(table === schema.stores ? [{ id: "store-a" }] : table === schema.accountingPeriods ? [] : mocks.queue.shift() || []).then(resolve, reject);
  return result;
}

vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, middleware: t.middleware };
});

vi.mock("./permissionMiddleware", async () => {
  const { middleware } = await import("./trpc");
  return { requirePermission: () => middleware(({ next }) => next()) };
});

vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
  and: vi.fn(),
  desc: vi.fn(),
  sql: Object.assign(vi.fn(), { raw: vi.fn() }),
  gte: vi.fn(),
  lte: vi.fn(),
  like: vi.fn(),
  or: vi.fn(),
  count: vi.fn(),
  gt: vi.fn(),
  inArray: vi.fn(),
}));

const schema = await import("../drizzle/schema");
const { loyaltyRouter } = await import("./loyaltyRouter");

const context = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "owner-a",
    storeId: "store-a",
    role: "store_admin" as const,
    name: "Owner A",
  },
};

const activeSettings = {
  userId: "owner-a",
  storeId: "store-a",
  isActive: true,
  minInvoiceForSpin: 1_000,
  maxLoyaltyCostPct: "0.4000",
  spinLimitPerDay: 1,
};

const postedSale = {
  id: "sale-a",
  storeId: "store-a",
  status: "posted",
  customerPhone: "07700000000",
  discountAmount: 0,
};

const customer = {
  id: 1,
  userId: "owner-a",
  storeId: "store-a",
  phone: "07700000000",
  totalPoints: 5,
  lifetimePoints: 5,
};

function queue(...results: unknown[][]) {
  mocks.queue.push(...results);
}

function prizeInput(inventoryId: string) {
  return {
    name: "Cable",
    nameAr: "كيبل",
    realCost: 100,
    probability: 1,
    prizeType: "inventory_item" as const,
    prizeValue: "",
    inventoryId,
  };
}

describe("loyalty financial authority", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue({ affectedRows: 1 });
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.where.mockResolvedValue({ affectedRows: 1 });
    mocks.set.mockReturnValue({ where: mocks.where });
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.transaction.mockImplementation(async (callback: any) => callback({
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
    }));
  });

  it("rejects a forged high total and profit because the quantity-aware posted item total is below the configured minimum", async () => {
    queue(
      [activeSettings],
      [postedSale],
      [customer],
      [{ saleId: "sale-a", storeId: "store-a", priceDinar: 400, purchaseCostDinar: 1, quantity: 2 }],
    );

    const caller = loyaltyRouter.createCaller(context);
    await expect(caller.wheel.spin({
      invoiceId: "sale-a",
      customerPhone: postedSale.customerPhone,
      invoiceTotal: 9_999_999,
      invoiceProfit: 9_999_999,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("rejects a foreign inventory item on both add and update before a prize write", async () => {
    const caller = loyaltyRouter.createCaller(context);

    queue([]);
    await expect(caller.wheel.addPrize(prizeInput("foreign-inventory"))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.values).not.toHaveBeenCalled();

    queue(
      [{ prizeType: "inventory_item", inventoryId: "local-inventory" }],
      [],
    );
    await expect(caller.wheel.updatePrize({ id: 7, inventoryId: "foreign-inventory" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("rejects a duplicate invoice spin before it can create another reward or stock mutation", async () => {
    queue(
      [activeSettings],
      [postedSale],
      [customer],
      [{ saleId: "sale-a", storeId: "store-a", priceDinar: 1_000, purchaseCostDinar: 100, quantity: 1 }],
      [{ id: 44 }],
    );

    const caller = loyaltyRouter.createCaller(context);
    await expect(caller.wheel.spin({ invoiceId: "sale-a" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("keeps the post-sale receipt fallback quantity-aware for a two-unit line", () => {
    const home = readFileSync(new URL("../client/src/pages/Home.tsx", import.meta.url), "utf8");
    const receiptFallback = (items: Array<{ priceDinar: number; quantity: number }>) =>
      items.reduce((sum, item) => sum + item.priceDinar * item.quantity, 0);

    expect(receiptFallback([{ priceDinar: 25_000, quantity: 2 }])).toBe(50_000);
    expect(home).toContain("sum + (item.priceDinar || 0) * (item.quantity || 1)");
    expect(home).toContain("priceDinar: invoiceTotal");
  });
});
