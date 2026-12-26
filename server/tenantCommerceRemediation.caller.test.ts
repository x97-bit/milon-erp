import { beforeEach, describe, expect, it, vi } from "vitest";

type Predicate = { type: string; field?: string; value?: unknown; conditions?: Predicate[] };

type Write = { table: string; values?: unknown; predicate?: Predicate };

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  inserts: [] as Write[],
  updates: [] as Write[],
  deletes: [] as Write[],
  selects: [] as { table: string; predicate?: Predicate; lock?: string }[],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  transaction: vi.fn(),
}));

const table = (name: string, fields: string[]) => Object.assign(
  Object.fromEntries(fields.map((field) => [field, `${name}.${field}`])),
  { __tableName: name },
);

const schema = {
  stores: table("stores", ["id"]),
  accountingPeriods: table("accountingPeriods", ["id", "storeId", "status", "periodStart", "periodEnd"]),
  accessoriesCategories: table("accessoriesCategories", ["id", "storeId", "name", "nameAr", "description", "icon"]),
  accessoriesInventory: table("accessoriesInventory", ["id", "storeId", "categoryId", "createdAt", "name", "brand", "model", "barcode", "status", "quantity", "minQuantity"]),
  accessoriesSales: table("accessoriesSales", ["id", "storeId", "saleDate", "createdAt", "customerName", "sellerName"]),
  productCategories: table("productCategories", ["id", "storeId", "type", "createdAt", "name", "nameAr", "description", "icon"]),
};

function tableName(value: { __tableName?: string } | string): string {
  return typeof value === "string" ? value : value.__tableName || "";
}

function selectChain(): any {
  const result: any = {};
  let selectedTable = "";
  let predicate: Predicate | undefined;
  result.from = vi.fn((target: { __tableName?: string } | string) => {
    selectedTable = tableName(target);
    return result;
  });
  result.where = vi.fn((nextPredicate: Predicate) => {
    predicate = nextPredicate;
    mocks.selects.push({ table: selectedTable, predicate });
    return result;
  });
  result.orderBy = vi.fn(() => result);
  result.groupBy = vi.fn(() => result);
  result.limit = vi.fn(() => result);
  result.for = vi.fn((lock: string) => {
    const read = mocks.selects.at(-1);
    if (read) read.lock = lock;
    return result;
  });
  result.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return result;
}

function containsEquality(predicate: Predicate | undefined, field: string, value: unknown): boolean {
  if (!predicate) return false;
  if (predicate.type === "eq") return predicate.field === field && predicate.value === value;
  return (predicate.conditions || []).some((condition) => containsEquality(condition, field, value));
}

vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, middleware: t.middleware };
});

vi.mock("./permissionMiddleware", async () => {
  const { middleware } = await import("./trpc");
  return {
    requirePermission: (permission: string) => middleware(async ({ ctx, next }: any) => {
      if (ctx.user?.deniedPermissions?.includes(permission)) {
        const { TRPCError } = await import("@trpc/server");
        throw new TRPCError({ code: "FORBIDDEN", message: `denied:${permission}` });
      }
      return next();
    }),
  };
});

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    delete: mocks.delete,
    transaction: mocks.transaction,
  },
  schema,
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((field: unknown, value: unknown): Predicate => ({ type: "eq", field: String(field), value })),
  and: vi.fn((...conditions: Predicate[]): Predicate => ({ type: "and", conditions })),
  desc: vi.fn(),
  sql: Object.assign(vi.fn((): Predicate => ({ type: "sql" })), { raw: vi.fn() }),
  gte: vi.fn((): Predicate => ({ type: "gte" })),
  lte: vi.fn((): Predicate => ({ type: "lte" })),
  like: vi.fn((): Predicate => ({ type: "like" })),
  or: vi.fn((...conditions: Predicate[]): Predicate => ({ type: "or", conditions })),
  count: vi.fn(() => ({ type: "count" })),
  gt: vi.fn((): Predicate => ({ type: "gt" })),
  inArray: vi.fn((): Predicate => ({ type: "in" })),
}));

const { loyaltyRouter } = await import("./loyaltyRouter");
const { accessoriesRouter } = await import("./accessoriesRouter");
const { productCategoriesRouter } = await import("./settingsRouter");

const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك أ" },
};

function setupDatabase() {
  mocks.select.mockImplementation(selectChain);
  mocks.insert.mockImplementation((target: { __tableName?: string } | string) => ({
    values: vi.fn(async (values: unknown) => {
      mocks.inserts.push({ table: tableName(target), values });
      return { affectedRows: 1 };
    }),
  }));
  mocks.update.mockImplementation((target: { __tableName?: string } | string) => ({
    set: vi.fn((values: unknown) => ({
      where: vi.fn(async (predicate: Predicate) => {
        mocks.updates.push({ table: tableName(target), values, predicate });
        return { affectedRows: 1 };
      }),
    })),
  }));
  mocks.delete.mockImplementation((target: { __tableName?: string } | string) => ({
    where: vi.fn(async (predicate: Predicate) => {
      mocks.deletes.push({ table: tableName(target), predicate });
      return { affectedRows: 1 };
    }),
  }));
  mocks.transaction.mockImplementation(async (callback: (tx: any) => unknown) => callback({
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    delete: mocks.delete,
  }));
}

describe("tenant commerce remediation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.inserts.length = 0;
    mocks.updates.length = 0;
    mocks.deletes.length = 0;
    mocks.selects.length = 0;
    setupDatabase();
  });

  it("rejects a foreign inventory source before raffle creation", async () => {
    mocks.queue.push([]);

    await expect(loyaltyRouter.createCaller(context).raffles.create({
      title: "سحب آمن",
      inventoryId: "inventory-b",
    })).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.inserts).toHaveLength(0);
  });

  it("serializes concurrent draws and returns the persisted winner without another stock mutation", async () => {
    mocks.queue.push(
      [{ id: "store-a" }],
      [{ id: 7, userId: "owner-a", storeId: "store-a", status: "upcoming", inventoryId: null }],
      [{ id: "store-a" }], [],
      [{ phone: "07700000000", name: "الفائز", lifetimePoints: 10 }],
      [{ id: "store-a" }],
      [{ id: 7, userId: "owner-a", storeId: "store-a", status: "completed", winnerPhone: "07700000000", winnerName: "الفائز" }],
    );

    // Model the database's SELECT ... FOR UPDATE behavior: the second transaction
    // cannot load the raffle until the first one commits its completed winner.
    let previousTransaction = Promise.resolve();
    mocks.transaction.mockImplementation((callback: (tx: any) => unknown) => {
      const run = previousTransaction.then(() => callback({
        select: mocks.select,
        insert: mocks.insert,
        update: mocks.update,
        delete: mocks.delete,
      }));
      previousTransaction = run.then(() => undefined, () => undefined);
      return run;
    });

    const caller = loyaltyRouter.createCaller(context);
    const [first, second] = await Promise.all([
      caller.raffles.draw({ raffleId: 7 }),
      caller.raffles.draw({ raffleId: 7 }),
    ]);

    expect(first).toMatchObject({ success: true, winner: { phone: "07700000000", name: "الفائز" } });
    expect(second).toMatchObject({ success: true, winner: { phone: "07700000000", name: "الفائز" }, alreadyCompleted: true });
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.selects.filter(read => read.table === "stores")).toHaveLength(3);
    expect(mocks.selects.filter(read => read.table === "stores").every(read => read.lock === "update")).toBe(true);
    expect(mocks.selects.filter(read => read.lock === "update")).toHaveLength(5);
    expect(mocks.queue).toEqual([]);
  });

  it("does not delete entries before proving prediction-contest ownership", async () => {
    mocks.queue.push([]);

    await expect(loyaltyRouter.createCaller(context).predictions.delete({ id: 99 }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.deletes).toHaveLength(0);
  });

  it("keeps accessory sales statistics scoped to the caller store and permission-gated", async () => {
    const deniedCaller = accessoriesRouter.createCaller({
      ...context,
      user: { ...context.user, role: "user" as const, deniedPermissions: ["accessoriesView"] },
    } as any);
    await expect(deniedCaller.sales.stats()).rejects.toMatchObject({ code: "FORBIDDEN" });

    mocks.queue.push([{ count: 2, revenue: 50_000, totalQuantity: 3 }]);
    await expect(accessoriesRouter.createCaller(context).sales.stats()).resolves.toEqual({
      totalSales: 2,
      totalRevenue: 50_000,
      totalQuantity: 3,
    });

    const statsPredicate = mocks.selects.find((select) => select.table === "accessoriesSales")?.predicate;
    expect(containsEquality(statsPredicate, "accessoriesSales.storeId", "store-a")).toBe(true);
  });

  it("writes product categories with the caller store and applies the same tenant predicate to list, update, and delete", async () => {
    const caller = productCategoriesRouter.createCaller(context);

    await caller.create({ name: "كفر", type: "accessory" });
    expect(mocks.inserts).toContainEqual(expect.objectContaining({
      table: "productCategories",
      values: expect.objectContaining({ storeId: "store-a", name: "كفر" }),
    }));

    mocks.queue.push([]);
    await caller.listByType("accessory");
    await caller.update({ id: "category-b", data: { name: "معدل" } });
    await caller.delete("category-b");

    const productPredicates = [
      ...mocks.selects.filter((select) => select.table === "productCategories").map((select) => select.predicate),
      ...mocks.updates.filter((write) => write.table === "productCategories").map((write) => write.predicate),
      ...mocks.deletes.filter((write) => write.table === "productCategories").map((write) => write.predicate),
    ];
    expect(productPredicates).toHaveLength(3);
    for (const predicate of productPredicates) {
      expect(containsEquality(predicate, "productCategories.storeId", "store-a")).toBe(true);
    }
  });

  it("rejects a foreign legacy accessory category before creating inventory under it", async () => {
    mocks.queue.push([{ id: "store-a" }], [], []);

    await expect(accessoriesRouter.createCaller(context).inventory.create({
      categoryId: "category-b",
      name: "شاحن",
      quantity: 1,
      purchasePriceDinar: 1_000,
      salePriceDinar: 2_000,
    })).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.inserts).toHaveLength(0);
    expect(mocks.queue).toEqual([]);
  });
});
