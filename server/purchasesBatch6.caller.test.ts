// Batch 6 (inventory, purchases, IMEI) caller tests. In-memory executor mocks only; no SQL, storage or runtime configuration.
import { beforeEach, describe, expect, it, vi } from "vitest";

// No SQL connections, auth providers, storage calls or runtime configuration.
// Tests exercise the real routers/schema with synthetic DB and cash executors.
const h = vi.hoisted(() => ({
  queue: [] as any[][],
  writes: [] as { kind: string; table?: any; data?: any }[],
  reads: [] as { table?: any; locked: boolean; where?: any }[],
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), remove: vi.fn(), execute: vi.fn(),
  guard: vi.fn(),
  operationReceipt: undefined as any,
}));
vi.mock("./db", async () => ({
  db: {
    select: h.select, insert: h.insert, update: h.update, delete: h.remove, execute: h.execute,
    transaction: async (fn: any) => fn({ select: h.select, insert: h.insert, update: h.update, delete: h.remove, execute: h.execute }),
  },
  schema: await import("../drizzle/schema"),
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({
  logAuditEvent: async () => undefined,
  credentialVersion: () => "synthetic", credentialsMatch: () => true, isSessionActive: async () => true,
}));
vi.mock("./accountingPeriodGuard", async (importOriginal) => ({
  ...await importOriginal<typeof import("./accountingPeriodGuard")>(),
  assertAccountingPeriodOpen: h.guard,
}));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: async ({ userId }: any) => ({ userId, employeeId: null }) }));
vi.mock("./financePostingService", () => ({
  addCashTransaction: async () => ({ id: "cash-test", sessionId: "session-test" }),
  requireCashTransaction: async () => ({ id: "cash-test", sessionId: "session-test" }),
  addJournalEntry: async () => ({ id: "journal-test", sequenceNumber: 1 }),
}));
vi.mock("./middleware/auditTrail", () => {
  const pass = ({ next }: any) => next();
  return { auditPurchaseCreate: pass, auditPurchaseDelete: pass, auditInventoryCreate: pass, auditInventoryUpdate: pass, auditInventoryDelete: pass, auditBackupExport: pass, auditBackupImport: pass };
});
vi.mock("./middleware/trpcRateLimit", () => ({ exportRateLimit: ({ next }: any) => next(), bulkOperationRateLimit: ({ next }: any) => next() }));

import { supplierPurchasesRouter, supplierPaymentsRouter, suppliersListRouter } from "./supplierRouter";
import { inventoryRouter } from "./inventoryRouter";
import { accessoriesRouter } from "./accessoriesRouter";
import { trashRouter, backupDataRouter } from "./backupRouter";
import * as schema from "../drizzle/schema";
import { operationReceipts } from "../drizzle/operationReceipts";

const ctx = { req: {} as any, res: {} as any, user: { userId: "synthetic-owner", storeId: "pur-synthetic-store", role: "store_admin" as const, name: "Synthetic Owner" } };
const queue = (...rows: any[][]) => h.queue.push(...rows);
const purchase = { id: "purchase-test", storeId: ctx.user.storeId, supplierId: "supplier-test", name: "Device", productType: "phone", quantity: 1, purchaseDate: "2026-11-25", purchaseCurrency: "IQD", priceOriginal: "1000.00", priceUSD: "0.00", exchangeRateAtPurchase: "1", status: "in_stock" };

function selectChain(): any {
  const record: any = { locked: false };
  h.reads.push(record);
  const c: any = {};
  for (const method of ["orderBy", "offset", "limit", "innerJoin", "leftJoin"]) c[method] = () => c;
  c.from = (table: any) => { record.table = table; return c; };
  c.where = (where: any) => { record.where = where; return c; };
  c.for = () => { record.locked = true; return c; };
  c.then = (resolve: any, reject: any) => {
    // Finance mutexes can be acquired again inside a guarded operation. They
    // must not consume the queued supplier, exchange-rate or purchase read.
    const explicitStoreLock = h.queue[0]?.length === 1 && h.queue[0][0]?.id === ctx.user.storeId;
    const rows = record.table === operationReceipts ? [h.operationReceipt]
      : record.table === schema.stores && record.locked && !explicitStoreLock ? [{ id: ctx.user.storeId }]
      : (h.queue.shift() || []);
    return Promise.resolve(rows).then(resolve, reject);
  };
  return c;
}

beforeEach(() => {
  vi.clearAllMocks(); h.queue.length = 0; h.writes.length = 0; h.reads.length = 0;
  h.operationReceipt = undefined;
  h.select.mockImplementation(selectChain);
  h.insert.mockImplementation((table: any) => ({ values: (data: any) => {
    h.writes.push({ kind: "insert", table, data });
    if (table === operationReceipts) h.operationReceipt = { ...data, result: null };
    const result: any = Promise.resolve([{ affectedRows: 1 }]);
    result.onDuplicateKeyUpdate = () => result;
    return result;
  } }));
  h.update.mockImplementation((table: any) => ({ set: (data: any) => ({ where: async () => { h.writes.push({ kind: "update", table, data }); return [{ affectedRows: 1 }]; } }) }));
  h.remove.mockImplementation((table: any) => ({ where: async () => { h.writes.push({ kind: "delete", table }); return [{ affectedRows: 1 }]; } }));
  h.execute.mockImplementation(async (data: any) => { h.writes.push({ kind: "execute", data }); return [{ affectedRows: 1 }]; });
  h.guard.mockResolvedValue(undefined);
});

describe("PUR-05 stock count locks the baseline and respects reservations", () => {
  const row = (extra: Record<string, unknown> = {}) => ({ id: "inventory-test", productType: "accessory", name: "Cover", quantity: 10, totalCostDinar: 1000, reservedQuantity: 0, status: "in_stock", ...extra });
  it("reads the item under a row lock before computing the difference", async () => {
    queue([row()]);
    await inventoryRouter.createCaller(ctx).stockCount({ id: "inventory-test", physicalQuantity: 12, countDate: "2026-11-25" });
    expect(h.reads.find((r) => r.table === schema.inventory)?.locked).toBe(true);
  });
  it("refuses a count below the quantity reserved for maintenance and writes nothing", async () => {
    queue([row({ reservedQuantity: 5 })]);
    await expect(inventoryRouter.createCaller(ctx).stockCount({ id: "inventory-test", physicalQuantity: 2, countDate: "2026-11-25" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("accepts a count equal to the reserved quantity and records the movement", async () => {
    queue([row({ reservedQuantity: 5 })]);
    await expect(inventoryRouter.createCaller(ctx).stockCount({ id: "inventory-test", physicalQuantity: 5, countDate: "2026-11-25" })).resolves.toMatchObject({ difference: -5 });
    expect(h.writes.some((w) => w.kind === "insert" && w.table === schema.inventoryMovements)).toBe(true);
  });
});

describe("PUR-09 legacy accessory add-stock is atomic", () => {
  const add = (input: Record<string, unknown>) => accessoriesRouter.createCaller(ctx).inventory.addStock({ id: "accessory-test", quantity: 5, ...input } as any);
  it("reads the row under a lock and increments inside the database", async () => {
    queue([{ id: "accessory-test", quantity: 10, purchasePriceDinar: 1000, status: "active" }]);
    await expect(add({})).resolves.toMatchObject({ success: true, newQuantity: 15 });
    expect(h.reads.find((r) => r.table === schema.accessoriesInventory)?.locked).toBe(true);
    const write = h.writes.find((w) => w.kind === "update" && w.table === schema.accessoriesInventory)!;
    expect(typeof write.data.quantity).toBe("object"); // a SQL expression, not a number computed from the stale read
  });
  it("reactivates an out-of-stock item", async () => {
    queue([{ id: "accessory-test", quantity: 0, purchasePriceDinar: 1000, status: "out_of_stock" }]);
    await add({});
    expect(h.writes.find((w) => w.kind === "update")!.data.status).toBe("active");
  });
  it("rejects fractions, zero and totals beyond the INT range, and writes nothing", async () => {
    await expect(add({ quantity: 1.5 })).rejects.toThrow();
    await expect(add({ quantity: 0 })).rejects.toThrow();
    queue([{ id: "accessory-test", quantity: 2_147_483_000, status: "active" }]);
    await expect(add({ quantity: 1000 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("a missing or foreign-store item is NOT_FOUND", async () => {
    queue([]);
    await expect(add({})).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.writes).toEqual([]);
  });
});

describe("PUR-04 purchase and supplier-payment money is exact", () => {
  const base = { supplierId: "supplier-test", purchaseDate: "2026-11-25", productType: "accessory", name: "Cover", quantity: 1 } as const;
  const create = (extra: Record<string, unknown>) => supplierPurchasesRouter.createCaller(ctx).create({ ...base, ...extra } as any);
  const pay = (extra: Record<string, unknown>) => supplierPaymentsRouter.createCaller(ctx).create({ supplierId: "supplier-test", paymentDate: "2026-11-25", paymentCurrency: "USD", amountOriginal: 10, paymentMethod: "cash", ...extra } as any);

  it("rejects fractional IQD on a purchase without payment terms", async () => {
    queue([{ id: "supplier-test", name: "Supplier" }], [{ exchangeRate: "1500" }]);
    await expect(create({ purchaseCurrency: "IQD", priceOriginal: 1000.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("rejects sub-cent USD on a purchase without payment terms", async () => {
    queue([{ id: "supplier-test", name: "Supplier" }], [{ exchangeRate: "1500" }]);
    await expect(create({ purchaseCurrency: "USD", priceOriginal: 12.345 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("rejects an IQD total beyond the INT range", async () => {
    queue([{ id: "supplier-test", name: "Supplier" }], [{ exchangeRate: "1500" }]);
    await expect(create({ purchaseCurrency: "IQD", priceOriginal: 2_000_000_000, quantity: 2 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("rejects a fractional preset sale price instead of letting the INT column round it", async () => {
    queue([{ id: "supplier-test", name: "Supplier" }], [{ exchangeRate: "1500" }]);
    await expect(create({ purchaseCurrency: "USD", priceOriginal: 10, salePriceUSD: 12.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("rejects a sub-cent standalone supplier payment and an IQD fraction", async () => {
    queue([{ id: "supplier-test", name: "Supplier", balanceUSD: "100", balanceIQD: 5000 }]);
    await expect(pay({ amountOriginal: 1.005, paymentMethod: "bank_transfer", reference: "TRX-SYNTHETIC" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    queue([{ id: "supplier-test", name: "Supplier", balanceUSD: "100", balanceIQD: 5000 }]);
    await expect(pay({ paymentCurrency: "IQD", amountOriginal: 100.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
});

describe("PUR-06 inventory cost edits keep the cost sales consume consistent", () => {
  const standalone = { id: "inventory-test", productType: "accessory", name: "Cover", purchaseId: null, quantity: 10, purchaseCurrency: "IQD", purchasePriceDinar: 1000, maintenanceCostDinar: 500, totalCostDinar: 1500, status: "in_stock" };
  const edit = (data: Record<string, unknown>, route: "update" | "updateWithSync" = "updateWithSync") => (inventoryRouter.createCaller(ctx) as any)[route]({ id: "inventory-test", data });

  for (const route of ["update", "updateWithSync"] as const) {
    it(`${route}: a standalone item's cost edit rewrites totalCostDinar = price + maintenance under a row lock`, async () => {
      queue([standalone], [standalone]);
      await edit({ purchasePriceDinar: 2000 }, route);
      expect(h.reads.find((r) => r.table === schema.inventory)?.locked).toBe(true);
      const write = h.writes.find((w) => w.kind === "update" && w.table === schema.inventory)!;
      expect(write.data).toMatchObject({ purchasePriceDinar: 2000, totalCostDinar: 2500 });
    });
    it(`${route}: a purchase-linked item's cost edit is refused and writes nothing`, async () => {
      queue([{ ...standalone, purchaseId: "purchase-test" }], [{ ...standalone, purchaseId: "purchase-test" }]);
      await expect(edit({ purchasePriceDinar: 2000 }, route)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(h.writes).toEqual([]);
    });
  }
  it("rejects fractional dinar or sub-cent USD costs and a total beyond INT", async () => {
    // Fractions and sub-cent values are now refused before the row is even read, so no row is queued for them.
    await expect(edit({ purchasePriceDinar: 1000.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(edit({ purchasePriceUSD: 1.005 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.reads).toEqual([]);
    queue([{ ...standalone, maintenanceCostDinar: 2_000_000_000 }], [{ ...standalone, maintenanceCostDinar: 2_000_000_000 }]);
    await expect(edit({ purchasePriceDinar: 1_000_000_000 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("an edit that does not touch cost uses only the preflight lock and leaves totalCostDinar alone", async () => {
    queue([standalone]);
    await edit({ notes: "synthetic" });
    const write = h.writes.find((w) => w.kind === "update" && w.table === schema.inventory)!;
    expect(write.data).not.toHaveProperty("totalCostDinar");
    expect(h.reads.filter((r) => r.table === schema.inventory && r.locked)).toHaveLength(1);
  });
});

describe("PUR-08 a supplier with history or a balance cannot be deleted", () => {
  const del = () => suppliersListRouter.createCaller(ctx).delete("supplier-test");
  const clean = { id: "supplier-test", storeId: ctx.user.storeId, balanceUSD: "0.00", balanceIQD: 0 };
  const noHistory = () => [[clean], [], [], [], [], []];
  it("deletes a supplier with no balance and no history under a row lock", async () => {
    queue(...noHistory());
    await expect(del()).resolves.toEqual({ success: true });
    expect(h.reads[0].locked).toBe(true);
    expect(h.writes.filter((w) => w.kind === "delete").length).toBe(1);
  });
  it("refuses while a USD or IQD balance is outstanding", async () => {
    queue([{ ...clean, balanceUSD: "10.00" }]);
    await expect(del()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    queue([{ ...clean, balanceIQD: -500 }]);
    await expect(del()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  for (const [index, label] of ["purchases", "payments", "inventory items", "legacy accessories", "maintenance part requests"].entries()) {
    it(`refuses when ${label} still reference the supplier`, async () => {
      const rows: any[][] = noHistory();
      rows[index + 1] = [{ id: "row-test" }];
      queue(...rows);
      await expect(del()).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(h.writes).toEqual([]);
    });
  }
  it("a missing or foreign-store supplier is NOT_FOUND", async () => {
    queue([]);
    await expect(del()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.writes).toEqual([]);
  });
});

describe("PUR-03 / PUR-10 one active device identity per store", () => {
  // Every guarded write reads, in order: the store lock row, active inventory, active purchases.
  const lock = [{ id: ctx.user.storeId }];
  const phone = { productType: "phone" as const, name: "iPhone", color: "Black" };
  const createInv = (imei: string) => inventoryRouter.createCaller(ctx).create({ ...phone, imei } as any);
  const insertedInventory = () => h.writes.filter((w) => w.kind === "insert" && w.table === schema.inventory);

  it("inventory create refuses an IMEI that is active in the store and writes nothing", async () => {
    queue(lock, [{ imei: "356000000000001" }]);
    await expect(createInv("356000000000001")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(insertedInventory()).toEqual([]);
  });
  it("inventory create refuses an IMEI held by an open supplier purchase", async () => {
    queue(lock, [], [{ imei: "356000000000001" }]);
    await expect(createInv("356000000000001")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(insertedInventory()).toEqual([]);
  });
  it("inventory create takes the store lock before checking, and stores the IMEI without spaces", async () => {
    queue(lock, [], []);
    await createInv(" 3560 0000 0000 002 ");
    expect(h.reads[0].locked).toBe(true);
    expect(h.reads[0].table).toBe(schema.stores);
    expect(insertedInventory()[0].data.imei).toBe("356000000000002");
  });
  it("inventory update refuses moving an item onto an IMEI active on another item", async () => {
    queue([{ imei: "111", productType: "phone", quantity: 1, status: "in_stock", purchaseId: null }], [{ imei: "111", purchaseId: null }], lock, [{ imei: "222" }]);
    await expect(inventoryRouter.createCaller(ctx).update({ id: "inventory-test", data: { imei: "2 2 2" } } as any)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toEqual([]);
  });
  it("inventory update accepts an unchanged IMEI without a store lock and normalizes a changed one", async () => {
    queue([{ imei: "3560 1", productType: "phone", quantity: 1, status: "in_stock", purchaseId: null }], [{ imei: "3560 1", purchaseId: null }]);
    await inventoryRouter.createCaller(ctx).update({ id: "inventory-test", data: { imei: "35601" } } as any);
    expect(h.reads.some((r) => r.table === schema.stores)).toBe(false);
    queue([{ imei: "111", productType: "phone", quantity: 1, status: "in_stock", purchaseId: null }], [{ imei: "111", purchaseId: null }], lock, [], []);
    await inventoryRouter.createCaller(ctx).update({ id: "inventory-test", data: { imei: " 9 9 9 " } } as any);
    expect(h.writes.filter((w) => w.kind === "update" && w.table === schema.inventory).pop()!.data.imei).toBe("999");
  });
  it("bulk import refuses the same IMEI twice once spaces are ignored, before any read or write", async () => {
    await expect(inventoryRouter.createCaller(ctx).createBulk({ items: [{ ...phone, imei: "12 34" }, { ...phone, imei: "1234" }] } as any)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toEqual([]);
  });
  it("supplier purchase create refuses an active IMEI, and accepts one that only exists in sold history (PUR-10)", async () => {
    const supplier = [{ id: "supplier-test", name: "Supplier" }], store = [{ exchangeRate: "1500" }];
    const create = () => supplierPurchasesRouter.createCaller(ctx).create({ supplierId: "supplier-test", purchaseDate: "2026-11-25", productType: "phone", name: "iPhone", quantity: 1, purchaseCurrency: "USD", priceOriginal: 100, imei: "356 0000 0000 0003" } as any);
    queue(supplier, store, lock, [{ imei: "356000000000003" }]);
    await expect(create()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toEqual([]);
    // Sold or returned rows are not "active", so the guard's active-status filters return nothing.
    queue(supplier, store, lock, [], []);
    await expect(create()).resolves.toHaveProperty("id");
    expect(h.writes.find((w) => w.kind === "insert" && w.table === schema.supplierPurchases)!.data.imei).toBe("356000000000003");
  });
  it("trash restore refuses to bring back a device whose IMEI is active again", async () => {
    const trash = { id: "trash-test", storeId: ctx.user.storeId, itemType: "inventory", itemData: JSON.stringify({ id: "inventory-old", productType: "phone", name: "iPhone", imei: "356 0000 0000 0004", status: "in_stock" }), relatedData: null };
    queue(lock, [trash], lock, [{ imei: "356000000000004" }]);
    await expect(trashRouter.createCaller(ctx).restore({ trashId: "trash-test", userId: ctx.user.userId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toEqual([]);
  });
});

describe("PUR-07 inventory trash restore brings back the archived maintenance graph", () => {
  const device = { id: "device-test", storeId: ctx.user.storeId, productType: "phone", name: "iPhone", totalCostDinar: 350_000, quantity: 1, imei: null, status: "in_maintenance", createdAt: "2026-11-20T10:00:00.000Z", updatedAt: "2026-11-21T10:00:00.000Z" };
  const job = { id: "maint-test", storeId: ctx.user.storeId, inventoryId: "device-test", purchaseId: null, status: "in_progress", startedAt: "2026-11-21T09:00:00.000Z", completedAt: null, createdAt: "2026-11-21T08:00:00.000Z" };
  const part = { id: "part-row", maintenanceId: "maint-test", inventoryId: "stock-test", partName: "Screen", quantity: 2, costDinar: 5000, createdAt: "2026-11-21T09:30:00.000Z" };
  const consumption = { id: "move-use", storeId: ctx.user.storeId, inventoryItemId: "stock-test", movementType: "out", quantity: 2, referenceType: "maintenance", referenceId: "maint-test" };
  const deviceMove = { id: "move-device", storeId: ctx.user.storeId, inventoryItemId: "device-test", movementType: "in", quantity: 1, referenceType: "manual", referenceId: null };
  const event = { id: "event-test", storeId: ctx.user.storeId, maintenanceType: "internal", maintenanceId: "maint-test", eventType: "part_added", metadata: "{\"q\":2}", createdAt: "2026-11-21T09:30:00.000Z" };
  const cleanup = { id: "move-cleanup", storeId: ctx.user.storeId, inventoryItemId: "stock-test", movementType: "in", quantity: 2, referenceType: "inventory_deletion_cleanup", referenceId: "device-test" };
  const stock = { id: "stock-test", storeId: ctx.user.storeId, productType: "spare_part", name: "Screen", totalCostDinar: 5000, status: "in_stock", quantity: 7, reservedQuantity: 0 };
  const bundle = (extra: Record<string, unknown> = {}) => ({ maintenance: [job], parts: [part], movements: [consumption, deviceMove], events: [event], returnedParts: [{ partId: "part-row", inventoryId: "stock-test", quantity: 2, movementId: "move-cleanup" }], ...extra });
  const trashRow = (related: unknown) => ({ id: "trash-test", storeId: ctx.user.storeId, itemType: "inventory", itemData: JSON.stringify(device), relatedData: related === null ? null : JSON.stringify(related) });
  const restore = () => trashRouter.createCaller(ctx).restore({ trashId: "trash-test", userId: "ignored" });
  const inserts = (table: any) => h.writes.filter((w) => w.kind === "insert" && w.table === table).map((w) => w.data);
  const updates = (table: any) => h.writes.filter((w) => w.kind === "update" && w.table === table).map((w) => w.data);
  const lock = [{ id: ctx.user.storeId }];
  // Read order: store lock -> trash (locked) -> linked stock rows by id -> cleanup movements -> saved movements by id.
  const happyQueue = () => queue(lock, [trashRow(bundle())], [stock], [cleanup], [{ ...deviceMove, inventoryItemId: null }], [{ ...consumption, referenceType: "maintenance_archived" }]);

  it("restores maintenance, parts and events with original ids and real Date timestamps", async () => {
    happyQueue();
    await expect(restore()).resolves.toMatchObject({ success: true, itemType: "inventory" });
    expect(h.reads[1].locked).toBe(true);
    const [restoredDevice] = inserts(schema.inventory);
    expect(restoredDevice.createdAt).toBeInstanceOf(Date);
    const [restoredJob] = inserts(schema.maintenance);
    expect(restoredJob).toMatchObject({ id: "maint-test", status: "in_progress", storeId: ctx.user.storeId });
    expect(restoredJob.startedAt).toBeInstanceOf(Date);
    expect(restoredJob.completedAt).toBeNull();
    expect(inserts(schema.maintenanceParts)).toEqual([expect.objectContaining({ id: "part-row", quantity: 2 })]);
    expect(inserts(schema.maintenanceParts)[0]).not.toHaveProperty("storeId");
    expect(inserts(schema.maintenanceEvents)).toEqual([expect.objectContaining({ id: "event-test", metadata: "{\"q\":2}" })]);
    expect(h.writes.at(-1)).toMatchObject({ kind: "delete", table: schema.trash });
  });
  it("re-links surviving movements instead of duplicating them and consumes returned parts once with a new out movement", async () => {
    happyQueue();
    await restore();
    const movementInserts = inserts(schema.inventoryMovements);
    expect(movementInserts.map((m) => m.id)).not.toContain("move-use");
    expect(movementInserts.map((m) => m.id)).not.toContain("move-device");
    expect(movementInserts).toEqual([expect.objectContaining({ movementType: "out", quantity: 2, inventoryItemId: "stock-test", referenceType: "inventory_restore", referenceId: "device-test" })]);
    expect(updates(schema.inventoryMovements)).toEqual(expect.arrayContaining([{ referenceType: "maintenance" }, { inventoryItemId: "device-test" }]));
    expect(updates(schema.inventory)).toEqual([{ quantity: 5 }]);
  });
  it("refuses when the returned part is no longer available and leaves the trash row", async () => {
    queue(lock, [trashRow(bundle())], [{ ...stock, quantity: 3, reservedQuantity: 2 }]);
    await expect(restore()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toEqual([]);
  });
  it("refuses an older object snapshot that cannot prove which parts went back to stock", async () => {
    const { returnedParts: _omit, ...old } = bundle();
    queue(lock, [trashRow(old)]);
    await expect(restore()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toEqual([]);
  });
  it("an older object snapshot of completed maintenance restores without touching stock", async () => {
    const { returnedParts: _omit, ...old } = bundle({ maintenance: [{ ...job, status: "completed" }] });
    queue(lock, [trashRow(old)], [stock], [{ ...deviceMove, inventoryItemId: null }], [{ ...consumption, referenceType: "maintenance_archived" }]);
    await expect(restore()).resolves.toMatchObject({ success: true });
    expect(updates(schema.inventory)).toEqual([]);
    expect(inserts(schema.maintenance)).toHaveLength(1);
  });
  it("rejects graph rows that do not belong to the device, and an invalid timestamp", async () => {
    queue(lock, [trashRow(bundle({ maintenance: [{ ...job, inventoryId: "other-device" }] }))]);
    await expect(restore()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    queue(lock, [trashRow(bundle({ events: [{ ...event, maintenanceType: "external" }] }))]);
    await expect(restore()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    queue(lock, [trashRow({ ...bundle(), maintenance: [{ ...job, startedAt: "not-a-date" }] })]);
    await expect(restore()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("still restores the legacy array snapshot and a device-only snapshot", async () => {
    queue(lock, [trashRow([job])]);
    await expect(restore()).resolves.toMatchObject({ success: true });
    expect(inserts(schema.maintenance)).toEqual([expect.objectContaining({ id: "maint-test" })]);
    h.writes.length = 0;
    queue(lock, [trashRow(null)]);
    await expect(restore()).resolves.toMatchObject({ success: true });
    expect(inserts(schema.inventory)).toHaveLength(1);
  });
  it("inventory delete records the exact parts it returned to stock", async () => {
    queue(lock, [{ ...device, purchaseId: null }], [], [job], [part], [consumption, deviceMove], [event], [stock]);
    await inventoryRouter.createCaller(ctx).delete("device-test");
    const trash = inserts(schema.trash)[0];
    const cleanupWrite = inserts(schema.inventoryMovements).find((m) => m.referenceType === "inventory_deletion_cleanup")!;
    expect(JSON.parse(trash.relatedData).returnedParts).toEqual([{ partId: "part-row", inventoryId: "stock-test", quantity: 2, movementId: cleanupWrite.id }]);
    expect(JSON.parse(trash.relatedData).skippedParts).toEqual([]);
    expect(h.reads[0].table).toBe(schema.stores);
    expect(h.reads[0].locked).toBe(true);
  });

  describe("review hardening: a malformed or unprovable snapshot issues no domain write", () => {
    const refused = async (related: unknown, code: string, ...reads: any[][]) => {
      h.writes.length = 0;
      queue(lock, [trashRow(related)], ...reads);
      await expect(restore()).rejects.toMatchObject({ code });
      expect(h.writes).toEqual([]);
    };
    it("refuses an empty or partial manifest that leaves an active external part unexplained", async () => {
      await refused(bundle({ returnedParts: [] }), "CONFLICT");
      const second = { ...part, id: "part-two", inventoryId: "stock-two" };
      await refused(bundle({ parts: [part, second] }), "CONFLICT");
    });
    it("accepts an explicit skipped part (stock row was missing at delete) without consuming it", async () => {
      const second = { ...part, id: "part-two", inventoryId: "stock-gone", quantity: 1 };
      queue(lock, [trashRow(bundle({ parts: [part, second], skippedParts: [{ partId: "part-two" }] }))],
        [], [stock], [cleanup], [{ ...deviceMove, inventoryItemId: null }], [{ ...consumption, referenceType: "maintenance_archived" }]);
      await expect(restore()).resolves.toMatchObject({ success: true });
      expect(updates(schema.inventory)).toEqual([{ quantity: 5 }]);
    });
    it("rejects manifest entries for completed maintenance, the device itself, or empty ids", async () => {
      await refused(bundle({ maintenance: [{ ...job, status: "completed" }] }), "BAD_REQUEST");
      await refused(bundle({ parts: [{ ...part, inventoryId: "device-test" }], returnedParts: [{ partId: "part-row", inventoryId: "device-test", quantity: 2, movementId: "move-cleanup" }] }), "BAD_REQUEST");
      await refused(bundle({ returnedParts: [{ partId: "part-row", inventoryId: "stock-test", quantity: 2, movementId: "" }] }), "BAD_REQUEST");
    });
    it("rejects non-integer, negative, string and oversized quantities", async () => {
      for (const quantity of [1.5, -1, "2", Number.NaN, 2147483648]) {
        await refused(bundle({ parts: [{ ...part, quantity }], returnedParts: [{ partId: "part-row", inventoryId: "stock-test", quantity, movementId: "move-cleanup" }] }), "BAD_REQUEST");
      }
    });
    it("refuses corrupt live stock quantities and reservations instead of coercing them", async () => {
      await refused(bundle(), "CONFLICT", [{ ...stock, quantity: "7" }]);
      await refused(bundle(), "CONFLICT", [{ ...stock, reservedQuantity: -5 }]);
      await refused(bundle(), "CONFLICT", [{ ...stock, quantity: 3, reservedQuantity: 4 }]);
    });
    it("refuses stock that moved to another store, vanished, or stopped being a spare part", async () => {
      await refused(bundle(), "CONFLICT", [{ ...stock, storeId: "other-store" }]);
      await refused(bundle(), "CONFLICT", []);
      await refused(bundle(), "CONFLICT", [{ ...stock, productType: "phone" }]);
    });
    it("refuses a completed part that points at a foreign item, and a missing movement with a vanished link", async () => {
      const done = { ...job, status: "completed" };
      await refused(bundle({ maintenance: [done], returnedParts: [], movements: [] }), "CONFLICT", [{ ...stock, storeId: "other-store" }]);
      const lone = { id: "move-lost", storeId: ctx.user.storeId, inventoryItemId: "stock-gone", movementType: "out", quantity: 1, referenceType: "maintenance", referenceId: "maint-test" };
      await refused(bundle({ movements: [lone] }), "CONFLICT", []);
    });
    it("refuses a surviving movement whose reference id changed, for ordinary and archived types", async () => {
      await refused(bundle(), "CONFLICT", [stock], [cleanup], [{ ...deviceMove, inventoryItemId: null, referenceId: "somewhere-else" }]);
      await refused(bundle(), "CONFLICT", [stock], [cleanup], [{ ...deviceMove, inventoryItemId: null }], [{ ...consumption, referenceType: "maintenance_archived", referenceId: "other-maint" }]);
    });
    it("refuses an invalid timestamp in any row class and an Invalid Date, before any write", async () => {
      await refused(bundle({ events: [{ ...event, createdAt: "garbage" }] }), "BAD_REQUEST");
      await refused(bundle({ parts: [{ ...part, createdAt: {} }] }), "BAD_REQUEST");
      await refused(bundle({ movements: [{ ...consumption, createdAt: "garbage" }, deviceMove] }), "BAD_REQUEST");
      const { reviveTimestamps } = await import("./inventoryTrashRestore");
      expect(() => reviveTimestamps({ createdAt: new Date("nope") }, ["createdAt"])).toThrow();
    });
    it("refuses a legacy snapshot whose maintenance belongs to another device", async () => {
      await refused([{ ...job, inventoryId: "other-device" }], "BAD_REQUEST");
    });
    it("takes the store lock before the trash row", async () => {
      happyQueue();
      await restore();
      expect(h.reads[0].table).toBe(schema.stores);
      expect(h.reads[0].locked).toBe(true);
      expect(h.reads[1].table).toBe(schema.trash);
    });
  });
  describe("review hardening: inventory delete validates before it writes", () => {
    it("refuses a part quantity that is not a positive integer or would overflow the stock, before any write", async () => {
      queue(lock, [{ ...device, purchaseId: null }], [], [job], [{ ...part, quantity: 1.5 }], [consumption], [event]);
      await expect(inventoryRouter.createCaller(ctx).delete("device-test")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(h.writes).toEqual([]);
      queue(lock, [{ ...device, purchaseId: null }], [], [job], [part], [consumption], [event], [{ ...stock, quantity: 2147483647 }]);
      await expect(inventoryRouter.createCaller(ctx).delete("device-test")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(h.writes).toEqual([]);
    });
    it("records a part whose stock row is missing as skipped, and locks parts in id order", async () => {
      const a = { ...part, id: "part-a", inventoryId: "stock-b" }, b = { ...part, id: "part-b", inventoryId: "stock-a" };
      queue(lock, [{ ...device, purchaseId: null }], [], [job], [a, b], [], [event], [{ ...stock, id: "stock-a" }], []);
      await inventoryRouter.createCaller(ctx).delete("device-test");
      const related = JSON.parse(inserts(schema.trash)[0].relatedData);
      expect(related.returnedParts.map((e: any) => e.inventoryId)).toEqual(["stock-a"]);
      expect(related.skippedParts).toEqual([{ partId: "part-a" }]);
    });
  });
});

describe("PUR-04 review hardening: every persisted amount must fit and be representable", () => {
  const base = { supplierId: "supplier-test", purchaseDate: "2026-11-25", productType: "accessory", name: "Cover", quantity: 1 } as const;
  const create = (extra: Record<string, unknown>) => supplierPurchasesRouter.createCaller(ctx).create({ ...base, ...extra } as any);
  const supplier = (extra: Record<string, unknown> = {}) => ({ id: "supplier-test", name: "Supplier", balanceUSD: "0.00", balanceIQD: 0, ...extra });

  it("refuses a USD price above the DECIMAL(10,2) column range (the column, not DECIMAL(12,2), stores priceUSD)", async () => {
    queue([supplier()], [{ exchangeRate: "1500" }]);
    await expect(create({ purchaseCurrency: "USD", priceOriginal: 100_000_000 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("refuses a USD price whose derived IQD cost does not fit the INT column", async () => {
    queue([supplier()], [{ exchangeRate: "1500" }]);
    await expect(create({ purchaseCurrency: "USD", priceOriginal: 2_000_000 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("refuses a purchase that would push the supplier balance beyond its column", async () => {
    queue([supplier({ balanceIQD: 2_147_000_000 })], [{ exchangeRate: "1500" }]);
    await expect(create({ purchaseCurrency: "IQD", priceOriginal: 1_000_000 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("has no rounding tolerance: 1.0000001 USD is not a whole cent", async () => {
    queue([supplier()], [{ exchangeRate: "1500" }]);
    await expect(create({ purchaseCurrency: "USD", priceOriginal: 1.0000001 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("still accepts an ordinary two-decimal USD price", async () => {
    queue([supplier()], [{ exchangeRate: "1500" }], [], []);
    await expect(create({ purchaseCurrency: "USD", priceOriginal: 12.34 })).resolves.toMatchObject({ remaining: 12.34 });
  });
  it("inventory create and bulk refuse a fractional INT sale price and a sub-cent USD cost before any write", async () => {
    const item = { name: "Cover", productType: "accessory", quantity: 1, minQuantity: 0, purchasePriceDinar: 1000, salePriceDinar: 2000, purchasePriceUSD: 0, salePriceUSD: 0 };
    const caller = inventoryRouter.createCaller(ctx);
    await expect(caller.create({ ...item, salePriceDinar: 2000.5 } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create({ ...item, purchasePriceUSD: 1.005 } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create({ ...item, salePriceDinar: 3_000_000_000 } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.createBulk({ items: [item, { ...item, salePriceUSD: 9.5 }] } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("inventory update refuses a fractional sale price and an oversized cost", async () => {
    const caller = inventoryRouter.createCaller(ctx);
    await expect(caller.update({ id: "inventory-test", data: { salePriceDinar: 10.5 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.updateWithSync({ id: "inventory-test", data: { salePriceUSD: 10.5 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
});

describe("PUR-06 review hardening: every cost edit resyncs the cost sales consume", () => {
  const standalone = { id: "inventory-test", productType: "accessory", name: "Cover", purchaseId: null, quantity: 10, purchaseCurrency: "IQD", purchasePriceDinar: 1000, maintenanceCostDinar: 500, totalCostDinar: 9, status: "in_stock" };
  const edit = (data: Record<string, unknown>, route: "update" | "updateWithSync" = "update") => (inventoryRouter.createCaller(ctx) as any)[route]({ id: "inventory-test", data });

  it("a per-unit-only edit still locks the row and rewrites totalCostDinar from the stored cost", async () => {
    queue([standalone], [standalone]);
    await edit({ purchasePricePerUnit: 5 });
    expect(h.reads.find((r) => r.table === schema.inventory)?.locked).toBe(true);
    expect(h.writes.find((w) => w.kind === "update" && w.table === schema.inventory)!.data).toMatchObject({ totalCostDinar: 1500 });
  });
  it("a USD-only edit rewrites totalCostDinar", async () => {
    queue([standalone], [standalone]);
    await edit({ purchasePriceUSD: 3.5 });
    expect(h.writes.find((w) => w.kind === "update" && w.table === schema.inventory)!.data).toMatchObject({ totalCostDinar: 1500 });
  });
  it("a currency-only edit of a purchase-linked item is refused (the currency changes what the cost means)", async () => {
    queue([{ ...standalone, purchaseId: "purchase-test" }], [{ ...standalone, purchaseId: "purchase-test" }]);
    await expect(edit({ purchaseCurrency: "USD" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("a negative, fractional or oversized stored maintenance cost is refused, not truncated or clamped", async () => {
    for (const maintenanceCostDinar of [-5, 12.5, "abc"]) {
      queue([{ ...standalone, maintenanceCostDinar }], [{ ...standalone, maintenanceCostDinar }]);
      await expect(edit({ purchasePriceDinar: 2000 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
    expect(h.writes).toEqual([]);
  });
  it("updateWithSync keeps the inventory write and the sale-item sync in one transaction", async () => {
    const tx = vi.fn();
    const original = (await import("./db")).db.transaction;
    const spy = vi.spyOn((await import("./db")).db, "transaction").mockImplementation(async (fn: any) => { tx(); return original(fn); });
    queue([{ ...standalone, purchaseId: null }], [{ id: "sale-item-1" }]);
    await edit({ name: "Renamed" }, "updateWithSync");
    expect(tx).toHaveBeenCalledTimes(1);
    expect(h.writes.filter((w) => w.kind === "update").map((w) => w.table)).toEqual([schema.inventory, schema.saleItems]);
    spy.mockRestore();
  });
});

describe("PUR-04 review hardening: USD conversion respects immutable purchase currency", () => {
  it("rejects switching a posted IQD purchase into USD without rewriting its snapshot", async () => {
    const iqdPurchase = { ...purchase, purchaseCurrency: "IQD", priceOriginal: "1000.00", exchangeRateAtPurchase: "1", imei: null };
    queue([{ id: ctx.user.storeId }], [iqdPurchase], [], []);
    await expect(supplierPurchasesRouter.createCaller(ctx).update({ id: "purchase-test", requestId: "currency-correction-1", correctionReason: "تصحيح عملة فاتورة المورد", correctionDate: "2026-11-26", data: { purchaseCurrency: "USD", priceOriginal: 10 } }))
      .rejects.toMatchObject({ code: "BAD_REQUEST", message: "لا تُحوّل عملة شراء مسجل؛ استخدم تسوية عملات مستقلة حفاظاً على الدفعات والتاريخ" });
    expect(h.writes.filter(w => w.table !== operationReceipts)).toEqual([]);
    expect(iqdPurchase).toMatchObject({ purchaseCurrency: "IQD", priceOriginal: "1000.00", exchangeRateAtPurchase: "1" });
    expect(h.queue).toHaveLength(0);
  });
  it("rejects an otherwise documented correction without a stable operation reference before writes", async () => {
    queue([{ id: ctx.user.storeId }], [purchase], [], []);
    await expect(supplierPurchasesRouter.createCaller(ctx).update({ id: purchase.id, correctionReason: "تصحيح سعر فاتورة المورد", correctionDate: "2026-11-26", data: { priceOriginal: 1100 } }))
      .rejects.toMatchObject({ code: "BAD_REQUEST", message: "التصحيح المالي يحتاج مرجع عملية ثابتاً؛ حدّث التطبيق" });
    expect(h.writes).toEqual([]);
  });
  it("prices a new USD purchase at the store's current rate rather than an IQD snapshot of 1", async () => {
    queue([{ id: "supplier-test", storeId: ctx.user.storeId, balanceUSD: "0", balanceIQD: 0 }], [{ exchangeRate: "1500" }], [], []);
    await supplierPurchasesRouter.createCaller(ctx).create({ supplierId: "supplier-test", purchaseDate: "2026-11-25", productType: "accessory", name: "Cover", quantity: 1, purchaseCurrency: "USD", priceOriginal: 10 });
    const source = h.writes.find(w => w.kind === "insert" && w.table === schema.supplierPurchases)!.data;
    expect(source).toMatchObject({ priceIQD: 15000, exchangeRateAtPurchase: "1500" });
  });
});

describe("PUR-03 / PUR-10: returning a sold device cannot recreate a second active identity", () => {
  const sold = { id: "inventory-sold", storeId: ctx.user.storeId, productType: "phone", imei: "350000000000001", purchaseId: "purchase-old", status: "sold", quantity: 1 };
  const restock = async () => {
    const { restoreInventoryForSaleItem } = await import("./returnsRouter");
    return restoreInventoryForSaleItem(
      { select: h.select, insert: h.insert, update: h.update, delete: h.remove, execute: h.execute } as any,
      { saleItem: { inventoryId: "inventory-sold", productType: "phone", imei: "350000000000001", name: "Phone" }, storeId: ctx.user.storeId, userId: "synthetic-owner", quantity: 1, referenceId: "return-test", referenceType: "return", movementDate: "2026-11-26", notes: "synthetic" } as any,
    );
  };
  it("is refused with CONFLICT when the same IMEI is active in another row, and writes nothing", async () => {
    // locked stock row, store lock, active inventory holding the IMEI.
    queue([sold], [{ id: ctx.user.storeId }], [{ id: "inventory-new", status: "in_stock" }], []);
    await expect(restock()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toEqual([]);
  });
  it("puts the device back in stock when the IMEI is free", async () => {
    queue([sold], [{ id: ctx.user.storeId }], [], []);
    await restock();
    expect(h.writes.find((w) => w.kind === "update" && w.table === schema.inventory)!.data).toMatchObject({ status: "in_stock" });
  });
});

describe("PUR-03: backup import cannot create duplicate active IMEIs", () => {
  const lockRow = [{ id: ctx.user.storeId }];
  const inv = (id: string, imei: string, extra: Record<string, unknown> = {}) => ({ id, productType: "phone", name: "Phone", imei, status: "in_stock", purchaseId: null, ...extra });
  const run = (data: Record<string, unknown>, clearExisting = false) => backupDataRouter.createCaller(ctx).import({ data, clearExisting } as any);
  it("refuses a file that holds the same active IMEI on two stock rows, before any row is written", async () => {
    await expect(run({ inventory: [inv("a", "350 000 000 000 001"), inv("b", "350000000000001")] })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes.filter((w) => w.kind === "insert")).toEqual([]);
  });
  it("refuses an imported active IMEI that is already active in the store", async () => {
    queue(lockRow, lockRow, [{ imei: "350000000000002" }]);
    await expect(run({ inventory: [inv("a", "350000000000002")] })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes.filter((w) => w.kind === "insert")).toEqual([]);
  });
  it("accepts the normal pair: one open purchase and the stock row it created", async () => {
    queue(lockRow, [], []);
    const result = await run({ supplierPurchases: [{ id: "p1", supplierId: "__customer__", imei: "350000000000003", status: "in_stock" }], inventory: [inv("a", "350000000000003", { purchaseId: "p1" })] });
    expect(result).toMatchObject({ success: true });
    expect(h.writes.filter((w) => w.kind === "insert")).toHaveLength(2);
  });
  it("lets sold devices and repeated history through", async () => {
    await run({ inventory: [inv("a", "350000000000004", { status: "sold" }), inv("b", "350000000000004", { status: "sold" }), inv("c", "350000000000004")] });
    expect(h.writes.filter((w) => w.kind === "insert")).toHaveLength(3);
  });
});
