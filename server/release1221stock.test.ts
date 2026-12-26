import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountingPeriods, stores } from "../drizzle/schema";
import { rem24InventoryLedger } from "../drizzle/rem24inventory";

type Predicate = { kind: string; field?: string; value?: unknown; conditions?: Predicate[] };
type Row = Record<string, any>;
const state = vi.hoisted(() => ({
  inventory: [] as Row[], categories: [] as Row[], permissions: [] as Row[],
  reads: [] as { table: string; predicate: Predicate; locked: boolean }[],
  writes: [] as { table: string; data: Row; predicate: Predicate }[],
  postings: [] as Row[], periods: [] as Row[],
  insert: vi.fn(), tail: Promise.resolve(),
  onStoreLock: undefined as undefined | (() => Promise<void>),
}));
const fields = (table: string, names: string[]) => Object.assign(Object.fromEntries(names.map(name => [name, `${table}.${name}`])), { table });
const schema = {
  stores, accountingPeriods,
  accessoriesInventory: fields("inventory", ["id", "storeId", "quantity", "categoryId", "name", "createdAt", "brand", "model", "barcode", "status", "minQuantity"]),
  accessoriesCategories: fields("categories", ["id", "storeId", "name"]),
  accessoriesSales: fields("sales", ["id", "storeId", "saleDate", "createdAt"]),
  userPermissions: fields("permissions", ["userId"]),
};
function matches(row: Row, predicate: Predicate): boolean {
  if (predicate.kind === "and") return predicate.conditions!.every(p => matches(row, p));
  if (predicate.kind === "eq") return row[predicate.field!.split(".")[1]] === predicate.value;
  if (predicate.kind === "lte") return row[predicate.field!.split(".")[1]] <= predicate.value!;
  if (predicate.kind === "gte") return row[predicate.field!.split(".")[1]] >= predicate.value!;
  throw new Error(`Unsupported test predicate: ${predicate.kind}`);
}
function rows(table: string): Row[] {
  if (table === "inventory") return state.inventory;
  if (table === "categories") return state.categories;
  if (table === "permissions") return state.permissions;
  if (table === "stores") return [{ id: "store-a" }, { id: "store-b" }];
  if (table === "periods") return state.periods;
  throw new Error(`Unexpected table access: ${table}`);
}
function fieldName(field: any): string {
  if (typeof field === "string") return field;
  const table = field.table === stores ? "stores" : field.table === accountingPeriods ? "periods" : "unknown";
  return `${table}.${field.name.replace(/_([a-z])/g, (_: string, letter: string) => letter.toUpperCase())}`;
}
function select(projection?: Row): any {
  let table = "", predicate: Predicate, locked = false;
  const query: any = {
    from: (target: any) => { table = target === stores ? "stores" : target === accountingPeriods ? "periods" : target.table; return query; },
    where: (value: Predicate) => { predicate = value; return query; },
    limit: () => query,
    for: (mode: string) => { expect(mode).toBe("update"); locked = true; return query; },
    then: (resolve: any, reject: any) => Promise.resolve().then(async () => {
      // A closing transaction may hold this lock before our period check starts.
      if (table === "stores" && locked) await state.onStoreLock?.();
      state.reads.push({ table, predicate, locked });
      return rows(table).filter(row => matches(row, predicate)).map(row => projection
        ? Object.fromEntries(Object.entries(projection).map(([key, field]) => [key, row[fieldName(field).split(".")[1]]]))
        : { ...row });
    }).then(resolve, reject),
  };
  return query;
}
const database = {
  select,
  insert: state.insert,
  update: (target: { table: string }) => ({ set: (data: Row) => ({ where: async (predicate: Predicate) => {
    expect(target.table).toBe("inventory");
    const matching = rows(target.table).filter(row => matches(row, predicate));
    state.writes.push({ table: target.table, data, predicate });
    for (const row of matching) {
      for (const [key, value] of Object.entries(data)) row[key] = key === "quantity" && typeof value === "object" && value?.kind === "increment"
        ? row.quantity + value.delta : value;
    }
    return [{ affectedRows: matching.length }];
  } }) }),
  transaction: (callback: (tx: any) => unknown) => {
    // Model committed SELECT FOR UPDATE serialization, not a live database.
    const operation = state.tail.then(async () => {
      const snapshot = state.inventory.map(row => ({ ...row }));
      const writesBefore = state.writes.length, postingsBefore = state.postings.length;
      try { return await callback(database); }
      catch (error) { state.inventory = snapshot; state.writes.length = writesBefore; state.postings.length = postingsBefore; throw error; }
    });
    state.tail = operation.then(() => undefined, () => undefined);
    return operation;
  },
};
vi.mock("./db", () => ({ db: database, schema }));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  const protectedProcedure = t.procedure.use(t.middleware(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next();
  }));
  return { router: t.router, protectedProcedure, middleware: t.middleware };
});
vi.mock("drizzle-orm", async importOriginal => ({
  ...await importOriginal<typeof import("drizzle-orm")>(),
  eq: (field: any, value: unknown) => ({ kind: "eq", field: fieldName(field), value }),
  lte: (field: any, value: unknown) => ({ kind: "lte", field: fieldName(field), value }),
  gte: (field: any, value: unknown) => ({ kind: "gte", field: fieldName(field), value }),
  and: (...conditions: Predicate[]) => ({ kind: "and", conditions }),
  desc: vi.fn(), like: vi.fn(), or: vi.fn(),
  sql: (_strings: TemplateStringsArray, _field: string, delta: number) => ({ kind: "increment", delta }),
}));
const { accessoriesRouter } = await import("./accessoriesRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Synthetic owner" } };
const caller = () => accessoriesRouter.createCaller(context);
const current = () => state.inventory.find(row => row.id === "item-a")!;
function expectOnlyStockLedger(count: number) {
  expect(state.insert).toHaveBeenCalledTimes(count);
  expect(state.insert.mock.calls.every(([table]) => table === rem24InventoryLedger)).toBe(true);
  expect(state.postings).toHaveLength(count);
  for (const posting of state.postings) {
    expect(posting).toMatchObject({ storeId: "store-a", inventoryIdentity: "legacy_accessory:item-a", trackingType: "quantity", sourceType: "legacy_accessory", sourceDocument: "item-a", currency: "IQD" });
    expect(posting.signedDelta).toBe(posting.quantityAfter - posting.quantityBefore);
    expect(posting.valuationDeltaDinar).toBe(String(posting.signedDelta * posting.unitCostDinar));
  }
}

beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache();
  state.tail = Promise.resolve(); state.reads = []; state.writes = []; state.postings = []; state.periods = [];
  state.onStoreLock = undefined;
  state.inventory = [
    { id: "item-a", storeId: "store-a", categoryId: "category-a", name: "Original", quantity: 5, status: "active", purchasePriceDinar: 100 },
    { id: "item-b", storeId: "store-b", categoryId: "category-b", name: "Foreign", quantity: 9, status: "active", purchasePriceDinar: 200 },
  ];
  state.categories = [{ id: "category-a", storeId: "store-a" }, { id: "category-b", storeId: "store-b" }];
  state.permissions = [];
  state.insert.mockImplementation(table => {
    if (table !== rem24InventoryLedger) throw new Error("Financial/history inserts forbidden in these stock controls");
    return { values: vi.fn(async data => { state.postings.push(data); return { affectedRows: 1 }; }) };
  });
});

describe("release1221 accessory metadata and guarded stock controls", () => {
  it("keeps 5 + 2 = 7 when a name opened at quantity 5 is saved, with no financial writes", async () => {
    const opened = { ...current() };
    await caller().inventory.addStock({ id: opened.id, quantity: 2 });
    await caller().inventory.update({ id: opened.id, name: "Renamed", notes: "Metadata only" });
    expect(current()).toMatchObject({ name: "Renamed", notes: "Metadata only", quantity: 7 });
    expect(state.writes[1].data).not.toHaveProperty("quantity");
    expect(state.writes).toHaveLength(2); expectOnlyStockLedger(1);
    expect(state.postings[0]).toMatchObject({ quantityBefore: 5, quantityAfter: 7, signedDelta: 2, valuationDeltaDinar: "200" });
  });
  it("serializes concurrent additions and metadata without replacing any committed stock", async () => {
    await Promise.all([
      caller().inventory.addStock({ id: "item-a", quantity: 2 }),
      caller().inventory.update({ id: "item-a", name: "Concurrent name" }),
      caller().inventory.addStock({ id: "item-a", quantity: 3 }),
    ]);
    expect(current()).toMatchObject({ quantity: 10, name: "Concurrent name" });
    expect(state.reads.filter(read => read.table === "inventory").every(read => read.locked)).toBe(true);
    expectOnlyStockLedger(2);
    expect(state.postings.map(row => [row.quantityBefore, row.quantityAfter])).toEqual([[5, 7], [7, 10]]);
    expect(state.reads.filter(read => read.table === "stores")).toHaveLength(3);
    expect(state.reads.filter(read => read.table === "stores").every(read => read.locked)).toBe(true);
  });
  it("takes one store lock before the period check and item lock on each unkeyed legacy writer", async () => {
    await caller().inventory.addStock({ id: "item-a", quantity: 2 });
    await caller().inventory.update({ id: "item-a", name: "Guarded metadata" });
    await caller().inventory.stockCount({ id: "item-a", expectedQuantity: 7, quantity: 6 });
    expect(state.reads.map(read => [read.table, read.locked])).toEqual([
      ["stores", true], ["periods", false], ["inventory", true],
      ["stores", true], ["periods", false], ["inventory", true],
      ["stores", true], ["periods", false], ["inventory", true],
    ]);
    expect(current()).toMatchObject({ quantity: 6, name: "Guarded metadata" });
    expectOnlyStockLedger(2);
  });
  it("rechecks the period after waiting for a competing close's store lock, with no TOCTOU writes", async () => {
    let entered!: () => void, unlock!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    const released = new Promise<void>(resolve => { unlock = resolve; });
    state.onStoreLock = async () => { entered(); await released; };
    const addition = caller().inventory.addStock({ id: "item-a", quantity: 2 });
    // Attach the rejection assertion before permitting the simulated close to commit.
    const rejected = expect(addition).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("مقفلة") });
    await waiting;
    expect(state.reads).toEqual([]); expect(state.writes).toEqual([]);
    state.periods = [{ id: "period-a", storeId: "store-a", status: "closed", periodStart: "1000-01-01", periodEnd: "9999-12-31" }];
    unlock();
    await rejected;
    expect(state.reads.map(read => [read.table, read.locked])).toEqual([["stores", true], ["periods", false]]);
    expect(current()).toMatchObject({ quantity: 5, name: "Original" });
    expect(state.writes).toEqual([]); expectOnlyStockLedger(0);
  });
  it("explicitly refuses legacy quantity payloads, including unchanged and zero, without partial metadata writes", async () => {
    await caller().inventory.addStock({ id: "item-a", quantity: 2 });
    state.writes = [];
    for (const quantity of [5, 7, 0]) {
      await expect(caller().inventory.update({ id: "item-a", name: "Must not save", quantity }))
        .rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("تعديل الوصف") });
    }
    expect(current()).toMatchObject({ quantity: 7, name: "Original" }); expect(state.writes).toEqual([]);
  });
  it("preserves explicit increasing and decreasing physical corrections and does not write unchanged counts", async () => {
    await expect(caller().inventory.stockCount({ id: "item-a", expectedQuantity: 5, quantity: 8 })).resolves.toMatchObject({ newQuantity: 8, difference: 3 });
    await expect(caller().inventory.stockCount({ id: "item-a", expectedQuantity: 8, quantity: 2 })).resolves.toMatchObject({ newQuantity: 2, difference: -6 });
    await expect(caller().inventory.stockCount({ id: "item-a", expectedQuantity: 2, quantity: 2 })).resolves.toMatchObject({ difference: 0 });
    expect(current().quantity).toBe(2); expect(state.writes).toHaveLength(2);
    expect(state.reads.filter(read => read.table === "inventory").every(read => read.locked)).toBe(true);
    expectOnlyStockLedger(3);
    expect(state.postings.map(row => [row.quantityBefore, row.quantityAfter, row.signedDelta])).toEqual([[5, 8, 3], [8, 2, -6], [2, 2, 0]]);
  });
  it("rejects a stale count after adding stock and a duplicate old-baseline correction", async () => {
    await caller().inventory.addStock({ id: "item-a", quantity: 2 }); state.writes = [];
    await expect(caller().inventory.stockCount({ id: "item-a", expectedQuantity: 5, quantity: 1 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(current().quantity).toBe(7); expect(state.writes).toEqual([]);
    const count = { id: "item-a", expectedQuantity: 7, quantity: 6 };
    const results = await Promise.allSettled([caller().inventory.stockCount(count), caller().inventory.stockCount(count)]);
    expect(results.map(result => result.status)).toEqual(["fulfilled", "rejected"]);
    expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ code: "CONFLICT" });
    expect(current().quantity).toBe(6); expect(state.writes).toHaveLength(1);
  });
  it("updates only stock-derived active/out-of-stock statuses while retaining an inactive status", async () => {
    await caller().inventory.stockCount({ id: "item-a", expectedQuantity: 5, quantity: 0 });
    expect(current().status).toBe("out_of_stock");
    await caller().inventory.stockCount({ id: "item-a", expectedQuantity: 0, quantity: 1 });
    expect(current().status).toBe("active");
    current().status = "inactive";
    await caller().inventory.stockCount({ id: "item-a", expectedQuantity: 1, quantity: 0 });
    expect(current().status).toBe("inactive");
  });
  it("refuses missing and other-store inventory or category targets without any writes", async () => {
    for (const id of ["missing", "item-b"]) {
      await expect(caller().inventory.update({ id, name: "Wrong store" })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(caller().inventory.stockCount({ id, expectedQuantity: 9, quantity: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    await expect(caller().inventory.update({ id: "item-a", name: "Wrong category", categoryId: "category-b" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(current()).toMatchObject({ name: "Original", quantity: 5 });
    expect(state.inventory[1].quantity).toBe(9); expect(state.writes).toEqual([]);
    expect(state.reads.filter(read => read.table !== "permissions" && read.table !== "stores").every(read => read.predicate.conditions?.some(p => p.field?.endsWith(".storeId") && p.value === "store-a"))).toBe(true);
    expect(state.reads.filter(read => read.table === "stores").every(read => read.locked && read.predicate.field === "stores.id" && read.predicate.value === "store-a")).toBe(true);
    expectOnlyStockLedger(0);
  });
  it("uses the existing accessoriesManage permission for metadata and physical counts", async () => {
    state.permissions = [{ userId: "employee-a", accessoriesView: true, accessoriesManage: false }];
    const employee = accessoriesRouter.createCaller({ ...context, user: { ...context.user, userId: "employee-a", role: "user" } } as any);
    await expect(employee.inventory.update({ id: "item-a", name: "Denied" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employee.inventory.stockCount({ id: "item-a", expectedQuantity: 5, quantity: 0 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.writes).toEqual([]);
    state.permissions[0].accessoriesManage = true; clearPermissionsCache();
    await expect(employee.inventory.stockCount({ id: "item-a", expectedQuantity: 5, quantity: 4 })).resolves.toMatchObject({ newQuantity: 4 });
  });
  it.each([-1, 1.5, 2_147_483_648, Infinity, NaN])("rejects unrepresentable count %s and expected quantities before writes", async quantity => {
    await expect(caller().inventory.stockCount({ id: "item-a", expectedQuantity: 5, quantity })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().inventory.stockCount({ id: "item-a", expectedQuantity: quantity, quantity: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.reads).toEqual([]); expect(state.writes).toEqual([]);
  });
  it("retains atomic add-stock overflow protection and creation's initial quantity", async () => {
    current().quantity = 2_147_483_647;
    await expect(caller().inventory.addStock({ id: "item-a", quantity: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toEqual([]);
    const insertStockLedger = state.insert.getMockImplementation()!;
    state.insert.mockImplementation(table => table === schema.accessoriesInventory ? { values: vi.fn().mockResolvedValue({}) } : insertStockLedger(table));
    await caller().inventory.create({ categoryId: "category-a", name: "Initial stock", quantity: 5, purchasePriceDinar: 100, salePriceDinar: 200 });
    expect(state.insert.mock.results[0].value.values).toHaveBeenCalledWith(expect.objectContaining({ quantity: 5, storeId: "store-a" }));
    expect(state.insert.mock.calls.map(([table]) => table)).toEqual([schema.accessoriesInventory, rem24InventoryLedger]);
    expect(state.postings).toHaveLength(1);
    expect(state.postings[0]).toMatchObject({ eventType: "opening", quantityBefore: 0, quantityAfter: 5, signedDelta: 5, unitCostDinar: 100, valuationDeltaDinar: "500" });
  });

  it("rejects an incomplete legacy cost atomically and still adds fully valued stock successfully", async () => {
    delete current().purchasePriceDinar;
    await expect(caller().inventory.addStock({ id: "item-a", quantity: 2 })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("أثر القيمة") });
    expect(current().quantity).toBe(5); expect(state.writes).toEqual([]); expectOnlyStockLedger(0);
    current().purchasePriceDinar = 100;
    await expect(caller().inventory.addStock({ id: "item-a", quantity: 2 })).resolves.toMatchObject({ newQuantity: 7 });
    expect(current().quantity).toBe(7); expect(state.writes).toHaveLength(1); expectOnlyStockLedger(1);
    expect(state.postings[0]).toMatchObject({ quantityBefore: 5, quantityAfter: 7, valuationDeltaDinar: "200" });
  });

  it("blocks stock and metadata in a closed period without blocking another store's open period", async () => {
    state.periods = [{ id: "period-a", storeId: "store-a", status: "closed", periodStart: "1000-01-01", periodEnd: "9999-12-31" }];
    await expect(caller().inventory.addStock({ id: "item-a", quantity: 2 })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("مقفلة") });
    await expect(caller().inventory.update({ id: "item-a", name: "Blocked" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(current()).toMatchObject({ quantity: 5, name: "Original" });
    expect(state.writes).toEqual([]); expectOnlyStockLedger(0);
    state.periods[0].storeId = "store-b";
    await expect(caller().inventory.addStock({ id: "item-a", quantity: 2 })).resolves.toMatchObject({ newQuantity: 7 });
    expect(current().quantity).toBe(7); expectOnlyStockLedger(1);
  });
});
