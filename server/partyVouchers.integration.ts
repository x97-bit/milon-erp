import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { nanoid } from "nanoid";
import { and, eq, inArray, sql } from "drizzle-orm";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

/** Defense in depth: checked here AND inside the pool factory before any connection. */
function authorizedDatabase(): string {
  const value = assertDatabaseIntegrationEnvironment(); const u = new URL(value);
  if (!['mysql:', 'mysql2:'].includes(u.protocol) || !["127.0.0.1", "localhost"].includes(u.hostname) || u.port !== "3306" ||
    u.pathname !== "/xm_party17_test" || decodeURIComponent(u.username) !== "xm_party17_lab" || u.search || u.hash) {
    throw new Error("Voucher tests require the specifically authorized localhost:3306/xm_party17_test database and xm_party17_lab user; no other DB is allowed.");
  }
  return value;
}
authorizedDatabase();
vi.mock("./db", async () => {
  const uri = authorizedDatabase();
  const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); const schema = await import("../drizzle/schema");
  const pool = mysql.createPool({ uri, connectionLimit: 8, timezone: "Z" });
  return { db: drizzle(pool, { schema, mode: "default" }), schema, pool,
    queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => {}), invalidate: vi.fn(async () => {}) },
    CACHE_TTL: { SUBSCRIPTION: 60000 }, metricsCollector: { recordRequest: vi.fn(), recordError: vi.fn() } };
});
const run = nanoid(8), prefix = `pv-lab-${run}-`, id = (s: string) => `${prefix}${s}`;
const storeA = id("store-a"), storeB = id("store-b"), partyA = `party:${id("party-a")}`, partyB = `party:${id("party-b")}`;
let db: (typeof import("./db"))["db"], schema: (typeof import("./db"))["schema"], pool: (typeof import("./db"))["pool"];
let vouchers: (typeof import("../drizzle/partyVouchers"))["partyVouchers"], parties: (typeof import("../drizzle/partyDirectory"))["xmParties"];
let voucherRouter: (typeof import("./partyVouchers"))["partyVouchersRouter"], cashRouter: (typeof import("./cashRegisterRouter"))["cashRegisterRouter"];
let today: string, lockStoreFinance: (typeof import("./storeFinanceLock"))["lockStoreFinance"];
const context = (storeId = storeA, role: "admin" | "user" = "admin", userId = id("owner")) => ({ req: {} as any, res: {} as any, user: { storeId, role, userId, name: "Synthetic voucher lab" } });
const caller = (storeId = storeA) => voucherRouter.createCaller(context(storeId));
const input = (key: string, overrides: Record<string, any> = {}) => ({ partyKey: partyA, idempotencyKey: id(`key-${key}`), direction: "in" as const, currency: "IQD" as const, amount: "25", effectiveDate: today, description: "Synthetic manual cash voucher", ...overrides });
async function counts() {
  const [v] = await db.select({ n: sql<number>`COUNT(*)` }).from(vouchers).where(eq(vouchers.storeId, storeA));
  const [c] = await db.select({ n: sql<number>`COUNT(*)` }).from(schema.cashRegisterTransactions).where(eq(schema.cashRegisterTransactions.storeId, storeA));
  const [j] = await db.select({ n: sql<number>`COUNT(*)` }).from(schema.journalEntries).where(eq(schema.journalEntries.storeId, storeA));
  return [Number(v.n), Number(c.n), Number(j.n)];
}
beforeAll(async () => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1"); vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  ({ db, schema, pool } = await import("./db")); ({ partyVouchers: vouchers } = await import("../drizzle/partyVouchers")); ({ xmParties: parties } = await import("../drizzle/partyDirectory"));
  ({ partyVouchersRouter: voucherRouter } = await import("./partyVouchers")); ({ cashRegisterRouter: cashRouter } = await import("./cashRegisterRouter")); ({ lockStoreFinance } = await import("./storeFinanceLock"));
  today = (await import("../shared/businessDate")).businessDate();
  // Only the authorized test database. The failure-injection constraint below is also test-only.
  await pool.query(readFileSync(new URL("../drizzle/partyVouchers.sql", import.meta.url), "utf8"));
  await db.insert(schema.stores).values([storeA, storeB].map((storeId) => ({ id: storeId, name: "Synthetic voucher lab", slug: storeId, ownerOpenId: id("owner"), isActive: true })));
  await db.insert(parties).values(["a", "b"].map((s) => ({ id: id(`party-${s}`), storeId: s === "a" ? storeA : storeB, code: id(`code-${s}`), kind: "person", name: "Synthetic party", nameKey: "synthetic party", category: "other", requestHash: id(`req-${s}`), payloadHash: id(`hash-${s}`), userId: id("owner") })));
  await db.insert(schema.cashRegisterSessions).values([storeA, storeB].map((storeId, i) => ({ id: id(`till-${i}`), storeId, openedBy: "Synthetic lab", sessionDate: today, openingBalanceIQD: 1000, openingBalanceUSD: "100.00", status: "open" })));
}, 30000);
afterAll(async () => {
  // Cleanup only this run's synthetic rows. API itself has no delete operations.
  if (db) {
    for (const table of [schema.financialReversals, vouchers, schema.cashRegisterTransactions, schema.journalEntries, schema.journalSequences, schema.accountingPeriods, schema.cashRegisterSessions, parties, schema.users, schema.userPermissions]) {
      if (table === schema.userPermissions) await db.delete(table).where(inArray(table.userId, [id("denied-view"), id("denied-manage")]));
      else await db.delete(table as any).where(inArray((table as any).storeId, [storeA, storeB]));
    }
    await db.delete(schema.stores).where(inArray(schema.stores.id, [storeA, storeB]));
  }
  if (pool) await pool.end(); vi.unstubAllEnvs();
}, 30000);

describe("party vouchers — real isolated MySQL", () => {
  it("posts linked evidence and reconciles IQD/USD independently", async () => {
    const c = caller(); const a = await c.create(input("receipt")); const b = await c.create(input("usd", { currency: "USD", amount: "0.10" }));
    expect(a.voucher.cashTransactionId).toBeTruthy(); expect(b.voucher.amount).toBe("0.10");
    const r = await c.reconciliation({ partyKey: partyA, asOf: today }); expect(r.matched).toBe(true); expect(r.totals.IQD.voucher).toBe("25"); expect(r.totals.USD.voucher).toBe("0.10");
  });
  it("serializes concurrent identical requests to exactly one cash/journal/voucher", async () => {
    const before = await counts(); const i = input("concurrent"); const result = await Promise.all(Array.from({ length: 5 }, () => caller().create(i)));
    expect(new Set(result.map((r) => r.voucher.id)).size).toBe(1); expect(result.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await counts()).toEqual(before.map((n) => n + 1));
  });
  it("rejects changed request reuse and cross-store/legacy keys", async () => {
    await caller().create(input("changed")); const before = await counts();
    await expect(caller().create(input("changed", { amount: "26" }))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().create(input("foreign", { partyKey: partyB }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().create(input("legacy", { partyKey: "legacy:same-name" }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await counts()).toEqual(before);
  });
  it("requires accountingView and accountingManage even when either permission is granted alone", async () => {
    await db.insert(schema.userPermissions).values([{ id:id("perm-view"),userId: id("denied-view"), accountingView: false, accountingManage: true }, { id:id("perm-manage"),userId: id("denied-manage"), accountingView: true, accountingManage: false }]);
    for (const s of ["denied-view", "denied-manage"]) await expect(voucherRouter.createCaller(context(storeA, "user", id(s))).create(input(s))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("rolls back cash and journal if final durable evidence insert fails; no automatic retry", async () => {
    const trigger = `pv_lab_${run.replace(/[^A-Za-z0-9]/g, "")}`;
    const failingKey = id("key-final-failure"); const before = await counts();
    await pool.query(`ALTER TABLE xm_party_vouchers ADD CONSTRAINT \`${trigger}\` CHECK (idempotency_key <> ?)`, [failingKey]);
    try { await expect(caller().create(input("final-failure"))).rejects.toThrow(); expect(await counts()).toEqual(before); }
    finally { await pool.query(`ALTER TABLE xm_party_vouchers DROP CHECK \`${trigger}\``); }
    expect(await caller().status({ partyKey: partyA, idempotencyKey: failingKey })).toEqual({ state: "not_found" });
  });
  it("preserves source and permits exactly one concurrent reversal with a DB uniqueness guard", async () => {
    const original = await caller().create(input("reverse-source")); const before = await counts();
    const requests = await Promise.allSettled(["rev-a", "rev-b"].map((key) => caller().reverse({ partyKey: partyA, voucherId: original.voucher.id, idempotencyKey: id(key), effectiveDate: today, reason: "Synthetic duplicate correction" })));
    expect(requests.filter((r) => r.status === "fulfilled")).toHaveLength(1); expect(await counts()).toEqual(before.map((n) => n + 1));
    const [source] = await db.select().from(vouchers).where(eq(vouchers.id, original.voucher.id)); expect(source.kind).toBe("receipt");
    const [reversal] = await db.select().from(vouchers).where(and(eq(vouchers.storeId, storeA), eq(vouchers.reversalOf, original.voucher.id)));
    expect(reversal.direction).toBe("out");
    await expect(db.insert(vouchers).values({ ...reversal, id: id("duplicate-reversal"), idempotencyKey: id("duplicate-reversal-key"), cashTransactionId: id("fake-cash"), journalEntryId: id("fake-journal") })).rejects.toThrow();
    const replay = await caller().reverse({ partyKey: partyA, voucherId: original.voucher.id, idempotencyKey: reversal.idempotencyKey, effectiveDate: today, reason: "Synthetic duplicate correction" }); expect(replay.replayed).toBe(true);
    await expect(caller().reverse({ partyKey: partyA, voucherId: reversal.id, idempotencyKey: id("reverse-of-reverse"), effectiveDate: today, reason: "Not permitted" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("old manual-void API rejects voucher receipts and reversals", async () => {
    const r = await caller().create(input("old-void")); const before = await counts();
    await expect(cashRouter.createCaller(context()).voidManualTransaction({ id: r.voucher.cashTransactionId, reason: "Attempt bypass" })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(await counts()).toEqual(before);
  });
  it("does not spend IQD when USD cash out lacks funds, and validates exact cents", async () => {
    const before = await counts(); await expect(caller().create(input("too-much-usd", { direction: "out", currency: "USD", amount: "100.11" }))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(await counts()).toEqual(before); const r = await caller().create(input("usd-out", { direction: "out", currency: "USD", amount: "0.30" })); expect(r.voucher.amount).toBe("0.30");
  });
  it("resolves an unknown response through status with no second cash write", async () => {
    const i = input("status"); const committed = await caller().create(i); const before = await counts();
    const r = await caller().status({ partyKey: partyA, idempotencyKey: i.idempotencyKey }); expect(r).toMatchObject({ state: "committed", voucher: { id: committed.voucher.id } }); expect(await counts()).toEqual(before);
    expect(await caller(storeB).status({ partyKey: partyB, idempotencyKey: i.idempotencyKey })).toEqual({ state: "not_found" });
  });
  it("as-of includes immutable originals and excludes later-dated reversals", async () => {
    const r = await caller().history({ partyKey: partyA, from: today, to: today, asOf: today, limit: 100, offset: 0 }); expect(r.rows.length).toBeGreaterThan(0); expect(r.rows.every((v) => v.effectiveDate === today && !v.issues.length)).toBe(true);
    const yesterday = (await import("../shared/businessDate")).addBusinessDays(today, -1);
    expect((await caller().history({ partyKey: partyA, asOf: yesterday, limit: 100, offset: 0 })).rows).toHaveLength(0);
  });
  it("rejects writes after serialized period close, but replays already committed requests", async () => {
    const i = input("period-replay"); const original = await caller().create(i); const before = await counts();
    await db.transaction(async (tx) => { await lockStoreFinance(storeA, tx); await tx.insert(schema.accountingPeriods).values({ id: id("closed-period"), storeId: storeA, periodStart: today, periodEnd: today, status: "closed", closedBy: id("owner") }); });
    try {
      await expect(caller().create(input("period-refused"))).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await caller().create(i)).toMatchObject({ replayed: true, voucher: { id: original.voucher.id } }); expect(await counts()).toEqual(before);
    } finally { await db.delete(schema.accountingPeriods).where(eq(schema.accountingPeriods.id, id("closed-period"))); }
  });
  it("serializes a close racing a post on the same store/till locks", async () => {
    let release!: () => void, signal!: () => void; const held = new Promise<void>((r) => { release = r; }); const ready = new Promise<void>((r) => { signal = r; });
    const closing = db.transaction(async (tx) => { await lockStoreFinance(storeA, tx); await tx.select().from(schema.cashRegisterSessions).where(eq(schema.cashRegisterSessions.id, id("till-0"))).for("update"); signal(); await held; await tx.update(schema.cashRegisterSessions).set({ status: "closed" }).where(eq(schema.cashRegisterSessions.id, id("till-0"))); });
    await ready; const before = await counts(); const posting = caller().create(input("close-race"));
    // Attach rejection handler immediately while the operation is blocked.
    const observed = posting.then(() => "unexpected-success", (e) => e.code); release(); await closing;
    expect(await observed).toBe("PRECONDITION_FAILED"); expect(await counts()).toEqual(before);
    await db.update(schema.cashRegisterSessions).set({ status: "open" }).where(eq(schema.cashRegisterSessions.id, id("till-0")));
  });
  it("detects altered ledger evidence without changing voucher history", async () => {
    const r = await caller().create(input("tamper-check")); await db.update(schema.cashRegisterTransactions).set({ amountIQD: 24 }).where(eq(schema.cashRegisterTransactions.id, r.voucher.cashTransactionId));
    const reconciled = await caller().reconciliation({ partyKey: partyA, asOf: today }); expect(reconciled.matched).toBe(false); expect(reconciled.issues.find((v) => v.voucherId === r.voucher.id)?.issues).toContain("cash_mismatch");
    await expect(caller().reverse({ partyKey: partyA, voucherId: r.voucher.id, idempotencyKey: id("tamper-reverse"), effectiveDate: today, reason: "Must be refused" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await db.update(schema.cashRegisterTransactions).set({ amountIQD: 25 }).where(eq(schema.cashRegisterTransactions.id, r.voucher.cashTransactionId));
  });
});
