/**
 * Native, mounted-router acceptance. No business logic is mocked. The db module
 * is replaced ONLY with the real source schema + Drizzle on an exact gated local
 * mysql2 pool, with a no-op cache. Driver fault substitution issues failing DML
 * to MySQL (no DDL) to prove rollback after earlier transaction effects.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { randomUUID, createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname } from "node:path";

const lab = vi.hoisted(() => ({
  enabled: process.env.RUN_LOCAL_INTERNAL_MAINTENANCE_TEST === "1",
  fault: null as null | { table: string; maintenanceId: string },
  faultHits: 0,
  faultCodes: [] as string[],
  connections: [] as number[],
  race: false,
  arrivals: 0,
  release: undefined as undefined | (() => void),
  barrier: undefined as undefined | Promise<void>,
  statements: [] as { connection: number; operation: string; table: string }[],
}));

function assertTarget() {
  const env = process.env;
  let target: URL;
  try { target = new URL(env.DATABASE_URL || ""); } catch { throw new Error("Missing isolated SQL acceptance target"); }
  if (env.NODE_ENV !== "test" || env.RUN_DB_INTEGRATION !== "1" ||
    target.protocol !== "mysql:" || target.hostname !== "127.0.0.1" || target.port !== "3307" ||
    target.pathname !== "/milon_internal_maintenance_20261115_test" || target.search || target.hash) {
    throw new Error("Internal maintenance SQL requires its exact isolated loopback test target");
  }
}
if (lab.enabled) assertTarget();

vi.mock("./db", async () => {
  // Repeat safety gate inside the factory BEFORE createPool. Never import server/db.
  const env = process.env;
  let target: URL;
  try { target = new URL(env.DATABASE_URL || ""); } catch { throw new Error("Missing isolated SQL target"); }
  if (!lab.enabled || env.NODE_ENV !== "test" || env.RUN_DB_INTEGRATION !== "1" ||
    target.protocol !== "mysql:" || target.hostname !== "127.0.0.1" || target.port !== "3307" ||
    target.pathname !== "/milon_internal_maintenance_20261115_test" || target.search || target.hash) {
    throw new Error("Refusing to construct a pool outside the designated local maintenance lab");
  }
  const mysql = await import("mysql2/promise");
  const { drizzle } = await import("drizzle-orm/mysql2");
  const schema = await import("../drizzle/schema");
  const pool = mysql.createPool({ uri: env.DATABASE_URL, connectionLimit: 8, waitForConnections: true,
    connectTimeout: 5000, enableKeepAlive: true });
  const getConnection = pool.getConnection.bind(pool);
  pool.getConnection = async () => {
    const connection = await getConnection();
    const id = connection.threadId;
    lab.connections.push(id);
    // Wrapping the REAL driver, not Drizzle or any application helper.
    if (!(connection as any).__maintenanceInstrumented) {
      (connection as any).__maintenanceInstrumented = true;
      for (const method of ["query", "execute"] as const) {
        const original = (connection[method] as any).bind(connection);
        (connection as any)[method] = async (statement: any, values?: any[]) => {
          const text = typeof statement === "string" ? statement : statement?.sql || "";
          const match = text.match(/^\s*(select|insert|update|delete)\b[\s\S]*?(?:from|into|update)\s+`?([a-z_]+)`?/i);
          if (match) lab.statements.push({ connection: id, operation: match[1].toLowerCase(), table: match[2] });
          if (lab.fault && /^\s*insert\s+into\s+/i.test(text) &&
            text.includes(`\`${lab.fault.table}\``) && values?.includes(lab.fault.maintenanceId)) {
            lab.faultHits++;
            try {
              // Actual failing INSERT is rejected by MySQL, inside the live transaction.
              return await original(`INSERT INTO \`${lab.fault.table}\` (\`__synthetic_missing_column__\`) VALUES (?)`, ["synthetic"]);
            } catch (error: any) { lab.faultCodes.push(error.code); throw error; }
          }
          return original(statement, values);
        };
      }
    }
    if (lab.race) { if (++lab.arrivals === 2) lab.release?.(); await lab.barrier; }
    return connection;
  };
  const db = drizzle(pool, { schema, mode: "default" });
  return { db, schema, pool,
    queryCache: { get: async () => null, set: async () => undefined, invalidate: async () => undefined,
      clear: async () => undefined, getStats: () => ({}) },
    CACHE_TTL: { SUBSCRIPTION: 60_000, STATS: 30_000, LIST: 10_000 },
    metricsCollector: { recordRequest() {}, recordError() {}, getStats: () => ({}), reset() {} },
  };
});

const root = "/home/ubuntu/milon-internal-maintenance-20261115";
const prefix = `ICC-${randomUUID().slice(0, 10)}`;
const stores = [`${prefix}-a`, `${prefix}-b`];
const owner = `${prefix}-owner`;
const denied = `${prefix}-denied`;
const supplierIds = stores.map((_, index) => `${prefix}-supplier-${index}`);
const json = (value: unknown) => JSON.stringify(value);
const hash = (value: unknown) => createHash("sha256").update(json(value)).digest("hex");
const id = (tag: string) => `${prefix}-${tag}-${randomUUID().slice(0, 6)}`;
const INT_MAX = 2_147_483_647;

// Headers deliberately omitted: the repository's documented internal createCaller
// contract, proven by maintenanceGetById/attendancePolicy integrations. Permissions,
// subscription, SQL attribution and every business guard remain the real modules.
describe.skipIf(!lab.enabled)("internal-maintenance completion — native isolated MySQL", () => {
  let db: any, schema: any, pool: any, appRouter: any, clearPermissionsCache: any;
  let currentBefore: any;
  let firstFailureSaved = false;
  const results: any[] = [];
  const req = { socket: { remoteAddress: "127.0.0.1" }, get: () => undefined };
  const caller = (storeId = stores[0], user: any = { userId: owner, storeId, role: "store_admin", name: "Synthetic owner" }) =>
    appRouter.createCaller({ req, res: {}, user });
  const own = (table: any, rowId: string) => db.select().from(table).where(eq(table.id, rowId)).limit(1).then((rows: any[]) => rows[0]);
  const update = (table: any, rowId: string, values: any) => db.update(table).set(values).where(eq(table.id, rowId));
  const linked = (purchaseId: string) => db.select().from(schema.inventory).where(and(eq(schema.inventory.purchaseId, purchaseId), eq(schema.inventory.storeId, stores[0])));
  const complete = (maintenanceId: string, laborCostDinar = 30_000) => caller().maintenance.complete({ maintenanceId, laborCostDinar });
  const start = (maintenanceId: string) => caller().maintenance.update({ id: maintenanceId, data: { status: "in_progress" } });
  const send = (purchaseId: string, storeId = stores[0]) => caller(storeId).supplierPurchases.sendToMaintenance({ purchaseId, maintenanceDate: "2026-11-15", description: "Synthetic repair cycle" });

  async function purchase(destination: "inventory" | "maintenance" = "maintenance", options: any = {}) {
    const storeId = options.storeId || stores[0];
    const result = await caller(storeId).supplierPurchases.create({ supplierId: supplierIds[stores.indexOf(storeId)],
      purchaseDate: "2026-11-15", productType: "phone", name: id("phone"), model: "Synthetic phone", color: "black", storage: "128GB",
      imei: options.imei === undefined ? id("imei") : options.imei, quantity: 1,
      purchaseCurrency: "USD", priceOriginal: 500, salePriceDinar: 900_000, destination });
    // Audit middleware fires asynchronously; drain its already-issued SQL before snapshots.
    await pool.query("SELECT 1");
    return result;
  }
  async function existing(options: any = {}) {
    const created = await purchase("inventory", options);
    const result = await send(created.id, options.storeId || stores[0]);
    if (options.start !== false) await start(result.maintenanceId);
    return { ...created, maintenanceId: result.maintenanceId };
  }
  async function ready(options: any = {}) {
    const result = await purchase("maintenance", options);
    await start(result.maintenanceId);
    return result;
  }
  async function partStock(quantity = 5, cost = 20_000) {
    const inventoryId = id("spare");
    await db.insert(schema.inventory).values({ id: inventoryId, storeId: stores[0], userId: owner, productType: "spare_part",
      name: "Synthetic spare", quantity, purchaseCurrency: "IQD", purchasePriceDinar: cost, totalCostDinar: cost, status: "in_stock" });
    return inventoryId;
  }
  async function snapshot() {
    const tables: any = {};
    for (const name of ["supplierPurchases", "inventory", "maintenance", "inventoryMovements", "maintenanceEvents", "suppliers", "accountingPeriods", "trash"]) {
      tables[name] = await db.select().from(schema[name]).where(inArray(schema[name].storeId, stores)).orderBy(schema[name].id);
    }
    const maintenanceIds = tables.maintenance.map((row: any) => row.id);
    tables.maintenanceParts = maintenanceIds.length ? await db.select().from(schema.maintenanceParts)
      .where(inArray(schema.maintenanceParts.maintenanceId, maintenanceIds)).orderBy(schema.maintenanceParts.id) : [];
    return tables;
  }
  async function rejectedUnchanged(operation: () => Promise<any>, code?: string) {
    const before = await snapshot();
    const failure = await operation().then(() => null, (error: any) => error);
    expect(failure, "must reject rather than mutate invalid fixture").toBeTruthy();
    if (code) expect(failure).toMatchObject({ code });
    else expect(["CONFLICT", "NOT_FOUND", "BAD_REQUEST", "PRECONDITION_FAILED", "FORBIDDEN"]).toContain(failure.code);
    expect(await snapshot()).toEqual(before);
  }
  function evidencePath() {
    const path = process.env.INTERNAL_MAINTENANCE_SQL_EVIDENCE;
    if (!path || dirname(path) !== root || !path.includes("sql-icc-")) throw new Error("Missing designated unique SQL evidence file");
    return path;
  }
  async function race(operations: (() => Promise<any>)[]) {
    const cursor = lab.connections.length;
    lab.arrivals = 0; lab.race = true; lab.barrier = new Promise(resolve => { lab.release = resolve; });
    const timer = setTimeout(() => lab.release?.(), 10_000);
    try {
      const outcomes = await Promise.allSettled(operations.map(operation => operation()));
      const connections = lab.connections.slice(cursor, cursor + 2);
      expect(new Set(connections).size, "two concurrent physical SQL connections").toBe(2);
      return outcomes;
    } finally { clearTimeout(timer); lab.release?.(); lab.race = false; lab.barrier = undefined; }
  }
  async function oneEffect(maintenanceId: string, purchaseId: string) {
    const record = await own(schema.maintenance, maintenanceId);
    expect(record.status).toBe("completed"); expect(record.activePurchaseId).toBeNull();
    expect(await linked(purchaseId)).toHaveLength(1);
    const events = await db.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.maintenanceId, maintenanceId), eq(schema.maintenanceEvents.eventType, "completed")));
    const movements = await db.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.referenceId, maintenanceId), eq(schema.inventoryMovements.source, "maintenance"), eq(schema.inventoryMovements.productType, "phone")));
    expect(events).toHaveLength(1); expect(movements).toHaveLength(1);
    expect(movements[0].inventoryItemId).toBe(record.inventoryId);
    return own(schema.inventory, record.inventoryId);
  }

  beforeAll(async () => {
    assertTarget();
    ({ db, schema, pool } = await import("./db"));
    ({ appRouter } = await import("./routers"));
    ({ clearPermissionsCache } = await import("./permissionMiddleware"));
    const { maintenanceListRouter } = await import("./maintenanceRouter");
    const { supplierPurchasesRouter } = await import("./supplierRouter");
    expect(appRouter._def.procedures["maintenance.complete"]).toBe(maintenanceListRouter._def.procedures.complete);
    expect(appRouter._def.procedures["supplierPurchases.sendToMaintenance"]).toBe(supplierPurchasesRouter._def.procedures.sendToMaintenance);
    const [identity] = await pool.query("SELECT DATABASE() AS name, @@port AS port");
    expect(identity[0].name).toBe("milon_internal_maintenance_20261115_test");
    await db.insert(schema.stores).values(stores.map(storeId => ({ id: storeId, name: "Synthetic SQL acceptance", slug: storeId.toLowerCase(), ownerOpenId: owner, exchangeRate: "1480" })));
    await db.insert(schema.users).values([{ openId: owner, storeId: stores[0], displayName: "Synthetic owner", role: "store_admin", isActive: true },
      { openId: denied, storeId: stores[0], displayName: "Synthetic denied", role: "user", isActive: true }]);
    await db.insert(schema.userPermissions).values({ id: id("permission"), userId: denied, maintenanceComplete: false, maintenanceParts: false, purchasesManage: false });
    await db.insert(schema.suppliers).values(stores.map((storeId, index) => ({ id: supplierIds[index], storeId, userId: owner, name: "Synthetic supplier" })));
    console.info(`SQL_ACCEPTANCE_SYNTHETIC_PREFIX=${prefix}`);
  }, 90_000);

  beforeEach(async () => { currentBefore = await snapshot(); });
  afterEach(async context => {
    lab.fault = null;
    const state = context.task.result?.state || "unknown";
    const after = await snapshot();
    const entry = { name: context.task.name, state, beforeHash: hash(currentBefore), afterHash: hash(after) };
    results.push(entry);
    if (state === "fail" && !firstFailureSaved) {
      firstFailureSaved = true;
      writeFileSync(evidencePath().replace(/\.json$/, "-first-failure.json"), json({ prefix, case: context.task.name,
        errors: context.task.result?.errors?.map(error => ({ name: error.name, message: error.message })), before: currentBefore, after }) + "\n", { mode: 0o600 });
    }
    writeFileSync(evidencePath(), JSON.stringify({ target: "mysql:127.0.0.1:3307/milon_internal_maintenance_20261115_test", prefix,
      cases: results, sqlStatements: lab.statements, connectionIds: [...new Set(lab.connections)], faultHits: lab.faultHits,
      faultCodes: lab.faultCodes, productionContacted: false, ddlExecuted: false }, null, 2) + "\n", { mode: 0o600 });
  });

  afterAll(async () => {
    lab.release?.(); lab.race = false; lab.fault = null;
    if (!db) return;
    try {
      assertTarget(); clearPermissionsCache?.(denied);
      const maintenanceRows = await db.select({ id: schema.maintenance.id }).from(schema.maintenance).where(inArray(schema.maintenance.storeId, stores));
      if (maintenanceRows.length) await db.delete(schema.maintenanceParts).where(inArray(schema.maintenanceParts.maintenanceId, maintenanceRows.map((row: any) => row.id)));
      for (const name of ["maintenanceEvents", "inventoryMovements", "maintenance", "inventory", "supplierPurchases", "suppliers", "auditLog", "accountingPeriods", "trash", "users"])
        await db.delete(schema[name]).where(inArray(schema[name].storeId, stores));
      await db.delete(schema.userPermissions).where(eq(schema.userPermissions.userId, denied));
      await db.delete(schema.stores).where(inArray(schema.stores.id, stores));
      console.info(`SQL_ACCEPTANCE_FIXTURE_CLEANUP_OK=${prefix}`);
    } finally { await pool.end(); }
  }, 60_000);

  it("purchase → start → completion creates exactly one phone with cost, event, movement and availability", async () => {
    const p = await ready();
    const result = await complete(p.maintenanceId);
    const item = await oneEffect(p.maintenanceId, p.id);
    expect(result.inventoryId).toBe(item.id);
    expect(item).toMatchObject({ quantity: 1, status: "in_stock", itemStatus: "ready", purchasePriceDinar: 500 * 1480,
      maintenanceCostDinar: 30_000, laborCost: 30_000, partsCost: 0, totalCostDinar: 500 * 1480 + 30_000 });
    expect((await caller().inventory.list({ search: item.name })).items.map((row: any) => row.id)).toContain(item.id);
    expect((await caller().inventory.listAvailable()).map((row: any) => row.id)).toContain(item.id);
    expect(await caller().inventory.summary({ search: item.name })).toMatchObject({ totalItems: 1, phones: 1 });
  });

  it("ordinary pending maintenance must start first and changes nothing on rejected completion", async () => {
    const p = await purchase(); await rejectedUnchanged(() => complete(p.maintenanceId), "CONFLICT");
  });

  it("send → pending → native start update → complete restores the exact stock identity and lifecycle", async () => {
    const p = await existing({ start: false });
    expect(await own(schema.maintenance, p.maintenanceId)).toMatchObject({ status: "pending", inventoryId: p.inventoryId });
    expect(await own(schema.inventory, p.inventoryId)).toMatchObject({ status: "in_maintenance", itemStatus: "in_maintenance", quantity: 1 });
    await rejectedUnchanged(() => complete(p.maintenanceId), "CONFLICT");
    await start(p.maintenanceId);
    expect(await own(schema.maintenance, p.maintenanceId)).toMatchObject({ status: "in_progress", startedAt: expect.any(Date) });
    expect((await complete(p.maintenanceId)).inventoryId).toBe(p.inventoryId);
    expect(await oneEffect(p.maintenanceId, p.id)).toMatchObject({ status: "in_stock", itemStatus: "ready", quantity: 1 });
  });

  it("legacy existing in-stock maintenance lifecycle reuses stock without incrementing quantity", async () => {
    const p = await existing(); await update(schema.inventory, p.inventoryId, { status: "in_stock" });
    expect((await complete(p.maintenanceId)).inventoryId).toBe(p.inventoryId);
    expect(await oneEffect(p.maintenanceId, p.id)).toMatchObject({ status: "in_stock", itemStatus: "ready", quantity: 1 });
  });

  it("native cancellation restores existing stock status and preserves original cost and quantity", async () => {
    const p = await existing(); const before = await own(schema.inventory, p.inventoryId);
    await caller().maintenance.delete({ id: p.maintenanceId, reason: "Synthetic acceptance cancellation" });
    const after = await own(schema.inventory, p.inventoryId);
    expect(after).toMatchObject({ status: "in_stock", itemStatus: "ready", quantity: before.quantity,
      purchasePriceDinar: before.purchasePriceDinar, totalCostDinar: before.totalCostDinar, maintenanceCostDinar: before.maintenanceCostDinar });
    expect(await own(schema.maintenance, p.maintenanceId)).toMatchObject({
      status: "cancelled", activePurchaseId: null, inventoryId: p.inventoryId, purchaseId: p.id,
    });
    const history = await caller().maintenance.history({ id: p.maintenanceId });
    expect(history.filter((event: any) => event.eventType === "cancelled")).toEqual([
      expect.objectContaining({ fromStatus: "in_progress", toStatus: "cancelled",
        reason: "Synthetic acceptance cancellation", performedByUserId: owner }),
    ]);
    expect(history.some((event: any) => event.eventType === "status_changed")).toBe(true);
    const archive = await db.select().from(schema.trash).where(and(
      eq(schema.trash.storeId, stores[0]), eq(schema.trash.originalId, p.maintenanceId),
    ));
    expect(archive).toHaveLength(1);
    expect(JSON.parse(archive[0].itemData)).toMatchObject({ id: p.maintenanceId, status: "in_progress", purchaseId: p.id });
    const cancelledSnapshot = await snapshot();
    await expect(caller().maintenance.delete({ id: p.maintenanceId, reason: "Synthetic acceptance cancellation" }))
      .resolves.toMatchObject({ success: true, alreadyCancelled: true });
    expect(await snapshot()).toEqual(cancelledSnapshot);
    await rejectedUnchanged(() => complete(p.maintenanceId), "CONFLICT");
    expect((await caller().inventory.listAvailable()).map((row: any) => row.id)).toContain(p.inventoryId);
    expect((await caller().inventory.list({ search: after.name })).items.map((row: any) => row.id)).toEqual([p.inventoryId]);
    expect(await caller().inventory.summary({ search: after.name })).toMatchObject({ totalItems: 1, phones: 1 });
    expect((await caller().inventory.availableByIds({ ids: [p.inventoryId] })).map((row: any) => row.id)).toEqual([p.inventoryId]);
    const { replacementInventoryConditions } = await import('./replacementInventory');
    const { getPurchaseInventoryAvailabilityEnrichment } = await import('./purchaseInventoryAvailability');
    const replacement = () => db.select({id:schema.inventory.id}).from(schema.inventory).where(and(
      eq(schema.inventory.id, p.inventoryId), replacementInventoryConditions(stores[0]),
    ));
    const available = async () => (await getPurchaseInventoryAvailabilityEnrichment(stores[0], [p.id])).get(p.id)?.inventoryAvailability.availableQuantity;
    expect(await available()).toBe(1);
    expect(await replacement()).toEqual([{id:p.inventoryId}]);
    const next = await send(p.id);
    expect(await available()).toBe(0);
    expect(await replacement()).toEqual([]);
    expect(next.maintenanceId).not.toBe(p.maintenanceId);
    expect(await own(schema.maintenance, p.maintenanceId)).toMatchObject({ status: "cancelled", activePurchaseId: null });
    expect((await caller().inventory.listAvailable()).map((row: any) => row.id)).not.toContain(p.inventoryId);
    expect((await caller().inventory.list({ search: after.name })).items).toHaveLength(0);
    expect(await caller().inventory.summary({ search: after.name })).toMatchObject({ totalItems: 0, phones: 0 });
    expect(await caller().inventory.availableByIds({ ids: [p.inventoryId] })).toEqual([]);
  });

  it("native cancellation never resurrects a previously sold linked device or its purchase", async () => {
    const p = await existing();
    await update(schema.inventory, p.inventoryId, { status: "sold", saleId: "synthetic-prior-sale" });
    await update(schema.supplierPurchases, p.id, { status: "sold" });
    const beforeItem = await own(schema.inventory, p.inventoryId); const beforePurchase = await own(schema.supplierPurchases, p.id);
    const result = await caller().maintenance.delete({ id: p.maintenanceId, reason: "Synthetic sold-device cancellation" }).then(() => "cancelled", (error: any) => error.code);
    expect(["cancelled", "CONFLICT", "PRECONDITION_FAILED"]).toContain(result);
    const afterItem = await own(schema.inventory, p.inventoryId);
    expect({ ...afterItem, itemStatus: beforeItem.itemStatus }).toEqual(beforeItem);
    expect(await own(schema.supplierPurchases, p.id)).toEqual(beforePurchase);
  });

  it("existing same-IMEI device reuses its ID, aggregates this cycle once, preserves protected metadata and purchase values, and becomes visible", async () => {
    const p = await purchase("inventory");
    await update(schema.inventory, p.inventoryId, { partsCost: 10_000, laborCost: 5_000, maintenanceCostDinar: 15_000,
      totalCostDinar: 500 * 1480 + 15_000, sku: "synthetic-sku", barcode: "synthetic-barcode", category: "synthetic-category",
      imageUrl: "https://synthetic.invalid/image", notes: "protected synthetic note", minQuantity: 7, salePriceUSD: 650,
      purchasePricePerUnit: "501.25", purchasePriceOriginal: "499.75", purchasePriceUSD: "498.50", exchangeRateAtPurchase: "1479.50" });
    const sent = await send(p.id); await start(sent.maintenanceId);
    const inventoryBefore = await own(schema.inventory, p.inventoryId);
    const purchaseBefore = await own(schema.supplierPurchases, p.id);
    expect(inventoryBefore).toMatchObject({ status: "in_maintenance", itemStatus: "in_maintenance", quantity: 1 });
    expect(purchaseBefore.status).toBe("in_maintenance");
    const spare = await partStock();
    await caller().maintenance.addPart({ maintenanceId: sent.maintenanceId, inventoryId: spare, quantity: 2 });
    expect((await caller().inventory.list({ search: inventoryBefore.name })).items).toHaveLength(0);
    expect((await caller().inventory.summary({ search: inventoryBefore.name })).totalItems).toBe(0);
    expect((await caller().inventory.listAvailable()).some((row: any) => row.id === p.inventoryId)).toBe(false);
    const result = await complete(sent.maintenanceId);
    expect(result.inventoryId).toBe(p.inventoryId);
    const item = await oneEffect(sent.maintenanceId, p.id);
    const mutable = new Set(["status", "itemStatus", "maintenanceCostDinar", "partsCost", "laborCost", "totalCostDinar", "updatedAt"]);
    for (const key of Object.keys(inventoryBefore)) if (!mutable.has(key)) expect(item[key], `protected inventory.${key}`).toEqual(inventoryBefore[key]);
    expect(item).toMatchObject({ partsCost: 10_000 + 20_000 * 2, laborCost: 5_000 + 30_000,
      maintenanceCostDinar: 15_000 + 20_000 * 2 + 30_000, totalCostDinar: inventoryBefore.totalCostDinar + 20_000 * 2 + 30_000, status: "in_stock", itemStatus: "ready" });
    const purchaseAfter = await own(schema.supplierPurchases, p.id);
    expect({ ...purchaseAfter, status: purchaseBefore.status }).toEqual(purchaseBefore);
    expect((await own(schema.inventory, spare)).quantity).toBe(5 - 2);
    expect((await caller().inventory.list({ search: item.name })).items.map((row: any) => row.id)).toEqual([p.inventoryId]);
    expect((await caller().inventory.listAvailable()).map((row: any) => row.id)).toContain(p.inventoryId);
    expect(await caller().inventory.summary({ search: item.name })).toMatchObject({ totalItems: 1, phones: 1 });
    await rejectedUnchanged(() => complete(sent.maintenanceId), "CONFLICT");
  });

  it("legacy null explicit link finds and reuses the unique same-purchase inventory row", async () => {
    const p = await existing(); await update(schema.maintenance, p.maintenanceId, { inventoryId: null });
    expect((await complete(p.maintenanceId)).inventoryId).toBe(p.inventoryId); await oneEffect(p.maintenanceId, p.id);
  });

  it("unknown historic cost divergence is preserved exactly rather than recomputed from purchase or components", async () => {
    const p = await existing();
    await update(schema.inventory, p.inventoryId, { purchasePriceDinar: 700_000, partsCost: 7_000, laborCost: 11_000,
      maintenanceCostDinar: 91_000, totalCostDinar: 850_000, exchangeRateAtPurchase: "1400" });
    const spare = await partStock(5, 13_000);
    await caller().maintenance.addPart({ maintenanceId: p.maintenanceId, inventoryId: spare, quantity: 2 });
    await complete(p.maintenanceId, 17_000);
    expect(await oneEffect(p.maintenanceId, p.id)).toMatchObject({ purchasePriceDinar: 700_000, exchangeRateAtPurchase: "1400.00",
      partsCost: 7_000 + 13_000 * 2, laborCost: 11_000 + 17_000,
      maintenanceCostDinar: 91_000 + 13_000 * 2 + 17_000, totalCostDinar: 850_000 + 13_000 * 2 + 17_000 });
  });

  it("completed cycle refuses add, remove and labor/status update without changing the cost snapshot", async () => {
    const p = await ready(); const spare = await partStock();
    const part = await caller().maintenance.addPart({ maintenanceId: p.maintenanceId, inventoryId: spare, quantity: 1 });
    await complete(p.maintenanceId);
    await rejectedUnchanged(() => caller().maintenance.addPart({ maintenanceId: p.maintenanceId, inventoryId: spare, quantity: 1 }));
    await rejectedUnchanged(() => caller().maintenance.removePart({ partId: part.id }));
    await rejectedUnchanged(() => caller().maintenance.update({ id: p.maintenanceId, data: { costDinar: 99_000 } }));
    await rejectedUnchanged(() => caller().maintenance.update({ id: p.maintenanceId, data: { status: "in_progress" } }));
  });

  it("part-add respects reserved quantity and rejects strict/fractional quantity inputs unchanged", async () => {
    const p = await ready(); const spare = await partStock(5);
    await update(schema.inventory, spare, { reservedQuantity: 4 });
    await rejectedUnchanged(() => caller().maintenance.addPart({ maintenanceId: p.maintenanceId, inventoryId: spare, quantity: 2 }));
    for (const extra of [{ quantity: 0.5 }, { quantity: 0 }, { quantity: 1, storeId: stores[1] }])
      await rejectedUnchanged(() => caller().maintenance.addPart({ maintenanceId: p.maintenanceId, inventoryId: spare, ...extra }), "BAD_REQUEST");
  });

  it("same-store unrelated inventory with duplicate IMEI rejects unchanged", async () => {
    const p = await ready(); const row = await own(schema.supplierPurchases, p.id);
    await db.insert(schema.inventory).values({ id: id("duplicate"), storeId: stores[0], name: "Synthetic foreign purchase duplicate", productType: "phone", quantity: 1, imei: row.imei, purchaseId: id("other-purchase") });
    await rejectedUnchanged(() => complete(p.maintenanceId), "CONFLICT");
  });

  it("another tenant's identical IMEI does not block owned completion or leak into owned inventory", async () => {
    const imei = id("tenant-imei"); const foreign = await purchase("inventory", { storeId: stores[1], imei });
    const before = await own(schema.inventory, foreign.inventoryId); const p = await ready({ imei });
    await complete(p.maintenanceId); await oneEffect(p.maintenanceId, p.id);
    expect(await own(schema.inventory, foreign.inventoryId)).toEqual(before);
  });

  for (const mode of ["new", "existing"] as const) it(`blank-IMEI ${mode} completion replay never inserts or reapplies costs`, async () => {
    const p = mode === "new" ? await ready({ imei: "" }) : await existing({ imei: "" });
    const result = await complete(p.maintenanceId);
    if (mode === "existing") expect(result.inventoryId).toBe(p.inventoryId);
    await oneEffect(p.maintenanceId, p.id); await rejectedUnchanged(() => complete(p.maintenanceId), "CONFLICT");
  });

  for (const mode of ["new", "existing"] as const) it(`two physical SQL connections completing ${mode} blank-IMEI repair have exactly one effect`, async () => {
    const p = mode === "new" ? await ready({ imei: "" }) : await existing({ imei: "" });
    const outcomes = await race([() => complete(p.maintenanceId), () => complete(p.maintenanceId)]);
    expect(outcomes.filter(row => row.status === "fulfilled")).toHaveLength(1);
    const failures = outcomes.filter((row): row is PromiseRejectedResult => row.status === "rejected");
    expect(failures).toHaveLength(1); expect(failures[0].reason).toMatchObject({ code: "CONFLICT" });
    const item = await oneEffect(p.maintenanceId, p.id); expect(item.maintenanceCostDinar).toBe(30_000);
  }, 30_000);

  it("absent and other-tenant maintenance IDs reject generically with no SQL effects", async () => {
    const foreign = await purchase("maintenance", { storeId: stores[1] });
    for (const maintenanceId of [id("missing"), foreign.maintenanceId]) await rejectedUnchanged(() => complete(maintenanceId), "NOT_FOUND");
  });

  for (const mode of ["missing", "other-tenant"] as const) it(`${mode} purchase link rejects unchanged`, async () => {
    const p = await ready(); const other = mode === "other-tenant" ? await purchase("inventory", { storeId: stores[1] }) : { id: id("missing-purchase") };
    await update(schema.maintenance, p.maintenanceId, { purchaseId: other.id });
    await rejectedUnchanged(() => complete(p.maintenanceId));
  });

  for (const mode of ["missing", "other-tenant", "other-purchase"] as const) it(`${mode} explicit inventory link rejects unchanged`, async () => {
    const p = await ready();
    const other = mode === "missing" ? { inventoryId: id("missing-inventory") } : await purchase("inventory", mode === "other-tenant" ? { storeId: stores[1] } : {});
    await update(schema.maintenance, p.maintenanceId, { inventoryId: other.inventoryId });
    await rejectedUnchanged(() => complete(p.maintenanceId));
  });

  it("ambiguous multiple same-purchase inventory rows reject completion unchanged", async () => {
    const p = await existing({ imei: "" });
    await db.insert(schema.inventory).values({ id: id("ambiguous"), storeId: stores[0], name: "Synthetic ambiguous", purchaseId: p.id, quantity: 1, productType: "phone" });
    await rejectedUnchanged(() => complete(p.maintenanceId));
  });

  const unsafeInventory = [
    ["sold", { status: "sold" }], ["reserved status", { status: "reserved" }], ["reserved quantity", { reservedQuantity: 1 }],
    ["zero quantity", { quantity: 0 }], ["multiple quantity", { quantity: 2 }], ["non-phone", { productType: "accessory" }],
    ["sale link", { saleId: "synthetic-sale-reference" }],
  ] as const;
  for (const [name, changes] of unsafeInventory) it(`existing inventory ${name} rejects completion without changing any fixture`, async () => {
    const p = await existing(); await update(schema.inventory, p.inventoryId, changes);
    await rejectedUnchanged(() => complete(p.maintenanceId));
  });

  for (const [name, changes] of [["sold", { status: "sold" }], ["non-phone", { productType: "accessory" }], ["multiple quantity", { quantity: 2 }]] as const)
    it(`owned purchase ${name} rejects completion unchanged`, async () => {
      const p = await ready(); await update(schema.supplierPurchases, p.id, changes); await rejectedUnchanged(() => complete(p.maintenanceId));
    });

  it("paused in-progress completion preserves original policy and excludes ongoing pause from labor minutes", async () => {
    const p = await ready(); const now = Date.now();
    await update(schema.maintenance, p.maintenanceId, { startedAt: new Date(now - 60 * 60_000), pausedAt: new Date(now - 40 * 60_000), totalPausedMinutes: 5 });
    await complete(p.maintenanceId); await oneEffect(p.maintenanceId, p.id);
    const finished = await own(schema.maintenance, p.maintenanceId);
    expect(finished).toMatchObject({ status: "completed", pausedAt: null, totalPausedMinutes: 5 });
    expect(finished.laborMinutes).toBe((60 - 40) - 5);
  });
  it("cancelled maintenance cannot complete and preserves stock and costs", async () => {
    const p = await ready(); await update(schema.maintenance, p.maintenanceId, { status: "cancelled", activePurchaseId: null });
    await rejectedUnchanged(() => complete(p.maintenanceId), "CONFLICT");
  });

  const invalidInputs = [
    ["client store scope", { storeId: "synthetic-foreign-store" }], ["unexpected inventory override", { inventoryId: "synthetic-client-inventory" }],
    ["negative labor", { laborCostDinar: -1 }], ["nonfinite labor", { laborCostDinar: Infinity }],
    ["signed integer overflow labor", { laborCostDinar: INT_MAX + 1 }], ["blank maintenance ID", { maintenanceId: "" }],
  ] as const;
  for (const [name, extra] of invalidInputs) it(`strict complete payload rejects ${name} unchanged`, async () => {
    const p = await ready(); await rejectedUnchanged(() => caller().maintenance.complete({ maintenanceId: p.maintenanceId, laborCostDinar: 30_000, ...extra }), "BAD_REQUEST");
  });

  it("cumulative stored inventory cost overflow rejects the whole cycle unchanged", async () => {
    const p = await existing(); await update(schema.inventory, p.inventoryId, { maintenanceCostDinar: INT_MAX, laborCost: INT_MAX, totalCostDinar: INT_MAX });
    await rejectedUnchanged(() => complete(p.maintenanceId));
  });

  it("parts multiplication overflow rejects the whole cycle unchanged", async () => {
    const p = await ready(); const spare = await partStock();
    await db.insert(schema.maintenanceParts).values({ id: id("overflow-part"), maintenanceId: p.maintenanceId, inventoryId: spare, partName: "Synthetic overflow part", quantity: 2, costDinar: INT_MAX });
    await rejectedUnchanged(() => complete(p.maintenanceId));
  });

  it("closed current financial period blocks completion unchanged", async () => {
    const p = await ready(); const periodId = id("closed-period");
    await db.insert(schema.accountingPeriods).values({ id: periodId, storeId: stores[0], periodStart: "2026-01-01", periodEnd: "2099-12-31", status: "closed" });
    try { await rejectedUnchanged(() => complete(p.maintenanceId), "CONFLICT"); }
    finally { await db.delete(schema.accountingPeriods).where(eq(schema.accountingPeriods.id, periodId)); }
  });

  it("closed financial period blocks sending an owned purchase to maintenance unchanged", async () => {
    const p = await purchase("inventory"); const periodId = id("closed-send");
    await db.insert(schema.accountingPeriods).values({ id: periodId, storeId: stores[0], periodStart: "2026-01-01", periodEnd: "2099-12-31", status: "closed" });
    try { await rejectedUnchanged(() => send(p.id), "CONFLICT"); }
    finally { await db.delete(schema.accountingPeriods).where(eq(schema.accountingPeriods.id, periodId)); }
  });

  for (const [name, changes] of unsafeInventory) it(`sendToMaintenance rejects inventory ${name} unchanged`, async () => {
    const p = await purchase("inventory"); await update(schema.inventory, p.inventoryId, changes);
    await rejectedUnchanged(() => send(p.id));
  });

  it("sendToMaintenance rejects ambiguous inventory links unchanged", async () => {
    const p = await purchase("inventory", { imei: "" });
    await db.insert(schema.inventory).values({ id: id("duplicate-link"), storeId: stores[0], purchaseId: p.id, name: "Synthetic duplicate link", quantity: 1, productType: "phone" });
    await rejectedUnchanged(() => send(p.id));
  });

  it("sendToMaintenance duplicate active cycle rejects unchanged", async () => {
    const p = await existing(); await rejectedUnchanged(() => send(p.id), "CONFLICT");
  });

  it("sendToMaintenance cannot invent replacement stock for a dangling normal purchase", async () => {
    const p = await purchase("inventory");
    await db.delete(schema.inventory).where(eq(schema.inventory.id, p.inventoryId));
    await rejectedUnchanged(() => send(p.id), "CONFLICT");
  });

  it("sendToMaintenance permits no stock only for the documented pending_maintenance source", async () => {
    const p = await purchase("inventory");
    await db.delete(schema.inventory).where(eq(schema.inventory.id, p.inventoryId));
    await update(schema.supplierPurchases, p.id, { status: "pending_maintenance" });
    const sent = await send(p.id); await start(sent.maintenanceId);
    await complete(sent.maintenanceId);
    expect(await oneEffect(sent.maintenanceId, p.id)).toMatchObject({ quantity: 1, status: "in_stock" });
  });

  it("native permissions and unauthenticated contract deny completion, send and parts without writes", async () => {
    const p = await ready(); const spare = await partStock();
    clearPermissionsCache(denied);
    const employee = caller(stores[0], { userId: denied, storeId: stores[0], role: "user", name: "Synthetic denied" });
    await rejectedUnchanged(() => employee.maintenance.complete({ maintenanceId: p.maintenanceId, laborCostDinar: 30_000 }), "FORBIDDEN");
    await rejectedUnchanged(() => employee.supplierPurchases.sendToMaintenance({ purchaseId: p.id, maintenanceDate: "2026-11-15" }), "FORBIDDEN");
    await rejectedUnchanged(() => employee.maintenance.addPart({ maintenanceId: p.maintenanceId, inventoryId: spare, quantity: 1 }), "FORBIDDEN");
    await rejectedUnchanged(() => caller(stores[0], null).maintenance.complete({ maintenanceId: p.maintenanceId, laborCostDinar: 30_000 }), "NOT_FOUND");
  });

  for (const table of ["inventory_movements", "maintenance_events"] as const) for (const mode of ["new", "existing"] as const)
    it(`actual SQL ${table} insert failure rolls back ${mode} stock, costs, purchase and maintenance status`, async () => {
      const p = mode === "new" ? await ready() : await existing();
      const before = await snapshot(); const hits = lab.faultHits;
      lab.fault = { table, maintenanceId: p.maintenanceId };
      try { await expect(complete(p.maintenanceId)).rejects.toBeTruthy(); }
      finally { lab.fault = null; }
      expect(lab.faultHits).toBe(hits + 1); expect(lab.faultCodes.at(-1)).toBe("ER_BAD_FIELD_ERROR");
      expect(await snapshot()).toEqual(before);
      expect((await own(schema.maintenance, p.maintenanceId)).status).toBe("in_progress");
    });

  it("part-add versus completion on two SQL connections either includes the committed part or rejects its late addition", async () => {
    const p = await ready(); const spare = await partStock();
    const outcomes = await race([() => caller().maintenance.addPart({ maintenanceId: p.maintenanceId, inventoryId: spare, quantity: 1 }), () => complete(p.maintenanceId)]);
    expect(outcomes[1].status).toBe("fulfilled");
    const item = await oneEffect(p.maintenanceId, p.id);
    if (outcomes[0].status === "fulfilled") {
      expect(item.partsCost).toBe(20_000); expect(item.maintenanceCostDinar).toBe(20_000 + 30_000);
      expect((await own(schema.inventory, spare)).quantity).toBe(5 - 1);
    } else {
      expect(["CONFLICT", "BAD_REQUEST"]).toContain(outcomes[0].reason.code);
      expect(item.partsCost).toBe(0); expect((await own(schema.inventory, spare)).quantity).toBe(5);
    }
  }, 30_000);

  it("part-remove versus completion on two SQL connections either removes first or leaves the cost and consumption intact", async () => {
    const p = await ready(); const spare = await partStock();
    const part = await caller().maintenance.addPart({ maintenanceId: p.maintenanceId, inventoryId: spare, quantity: 1 });
    const outcomes = await race([() => caller().maintenance.removePart({ partId: part.id }), () => complete(p.maintenanceId)]);
    expect(outcomes[1].status).toBe("fulfilled");
    const item = await oneEffect(p.maintenanceId, p.id);
    if (outcomes[0].status === "fulfilled") {
      expect(item.partsCost).toBe(0); expect(item.maintenanceCostDinar).toBe(30_000); expect((await own(schema.inventory, spare)).quantity).toBe(5);
    } else {
      expect(["CONFLICT", "BAD_REQUEST"]).toContain(outcomes[0].reason.code);
      expect(item.partsCost).toBe(20_000); expect((await own(schema.inventory, spare)).quantity).toBe(5 - 1);
    }
  }, 30_000);
});
