import { describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { getTableColumns, sql } from "drizzle-orm";
import type { Pool } from "mysql2";
import * as schema from "../drizzle/schema";
import { businessDate } from "../shared/businessDate";
import { createDatabaseOwner } from "./v6GDatabaseOwner";
import { assertPostingTransaction } from "./v6GFinanceOwnership";
import { configureUtcConnectionCheckout, lazyInfrastructure } from "./dbInitialization";
import type { DatabaseExecutor, TransactionExecutor } from "./financePostingExecutor";

vi.mock("./db", () => { throw new Error("financial import initialized database"); });
vi.mock("./trpc", () => { throw new Error("financial import initialized transport"); });
vi.mock("./infrastructure/redis", () => { throw new Error("financial import initialized Redis"); });
import { createFinancePostingService } from "./financePostingService";

function fixture(failure?: Error, openTill = false) {
  const events: string[] = [];
  const connections: Array<{ query: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> }> = [];
  const pool = {
    getConnection: vi.fn(async () => {
      const owner = connections.length;
      const connection = {
        query: vi.fn(async (query: string | { sql: string }) => {
          const text = typeof query === "string" ? query : query.sql;
          events.push(`${owner}:${text}`);
          if (/^select MAX/i.test(text)) return [[[5]], []];
          if (/^select `last_sequence`/i.test(text)) return [[[6]], []];
          if (/from `cash_register_sessions`/i.test(text) && openTill) {
            const session: Record<string, unknown> = { id: "till-A", storeId: "A", sessionDate: businessDate(), status: "open", openingBalanceIQD: 500, openingBalanceUSD: "0.30" };
            return [[Object.keys(getTableColumns(schema.cashRegisterSessions)).map(key => session[key] ?? null)], []];
          }
          if (/^select /i.test(text)) return [[], []];
          if (failure && /^insert into `(?:journal_entries|cash_register_transactions)`/i.test(text)) throw failure;
          return [{ affectedRows: 1 }, []];
        }),
        release: vi.fn(() => { events.push(`${owner}:release`); }),
      };
      connections.push(connection);
      return connection;
    }),
    query: vi.fn(() => { throw new Error("pooled autocommit escape"); }),
  };
  const db = drizzle(pool as any, { schema, mode: "default" }) as DatabaseExecutor;
  const lock = vi.fn(async (storeId: string, executor: TransactionExecutor) => {
    await executor.execute(sql`SELECT ${storeId} AS store_finance_lock FOR UPDATE`);
  });
  const attribution = vi.fn(async ({ userId }: { userId: string }) => ({ userId, employeeId: null }));
  const period = vi.fn(async () => undefined);
  const parseDate = vi.fn((value: string) => value);
  const service = createFinancePostingService({ db, schema, lockStoreFinance: lock, resolveOperationalAttribution: attribution, assertAccountingPeriodOpen: period, parseCanonicalBusinessDate: parseDate });
  return { service, db, pool, connections, events, lock, attribution, period, parseDate };
}
const journal = { storeId: "A", userId: "actor-A", entryType: "test", description: "original source", debitAmountIQD: 100, entryDate: "2025-01-02", referenceId: "original-operation", referenceType: "expense" };

describe("V6 G live financial transaction ownership", () => {
  it("imports the service and factories without database, transport or Redis initialization", () => {
    expect(createFinancePostingService).toBeTypeOf("function");
    expect(createDatabaseOwner).toBeTypeOf("function");
  });
  it.each([undefined, null, {}, { rollback: true }])("rejects a nontransaction capability without executing it: %s", executor => {
    const f = fixture();
    expect(() => assertPostingTransaction(executor, f.db)).toThrow();
    expect(f.pool.getConnection).not.toHaveBeenCalled();
    expect(f.pool.query).not.toHaveBeenCalled();
  });
  it("rejects pooled locking and sequence calls before checking out any connection", async () => {
    const f = fixture();
    await expect(f.service.getActiveSession("A", f.db as unknown as TransactionExecutor, { lock: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(f.service.assertSalesTillOpen("A", f.db as unknown as TransactionExecutor)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(f.service.reserveJournalSequence("A", f.db as unknown as TransactionExecutor)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(f.pool.getConnection).not.toHaveBeenCalled();
    expect(f.lock).not.toHaveBeenCalled();
  });
  it("rejects alternate autocommit executors passed by untyped write callers", async () => {
    const f = fixture(), executor = { select: vi.fn(), insert: vi.fn() } as unknown as TransactionExecutor;
    await expect(f.service.addJournalEntry({ ...journal, executor })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(f.service.addCashTransaction({ storeId: "A", userId: "actor-A", transactionType: "test", direction: "in", amountIQD: 1, executor })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(executor.select).not.toHaveBeenCalled();
    expect(executor.insert).not.toHaveBeenCalled();
    expect(f.pool.getConnection).not.toHaveBeenCalled();
  });
  it("legacy journal owns exactly one real Drizzle transaction and preserves source history", async () => {
    const f = fixture();
    const result = await f.service.addJournalEntry(journal);
    expect(result).toMatchObject({ id: expect.any(String), sequenceNumber: 6 });
    expect(f.events[0]).toBe("0:begin");
    expect(f.events[1]).toContain("store_finance_lock FOR UPDATE");
    expect(f.events.slice(-2)).toEqual(["0:commit", "0:release"]);
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
    expect(f.pool.query).not.toHaveBeenCalled();
    expect(f.parseDate).toHaveBeenCalledWith(journal.entryDate);
    const insert = f.connections[0].query.mock.calls.find(call => /^insert into `journal_entries`/i.test(call[0].sql ?? call[0]));
    expect(insert).toBeDefined();
    expect(insert![1]).toContain(journal.referenceId);
    expect(insert![1]).toContain(journal.entryDate);
  });
  it("two concurrent explicit transactions retain distinct connections and never nest/reacquire store locks", async () => {
    const f = fixture();
    let ready = 0, release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await Promise.all(["A", "B"].map(storeId => f.db.transaction(async tx => {
      assertPostingTransaction(tx, f.db);
      ready += 1;
      if (ready === 2) release();
      await gate;
      await f.service.addJournalEntry({ ...journal, storeId, executor: tx });
    })));
    expect(f.pool.getConnection).toHaveBeenCalledTimes(2);
    expect(f.lock).not.toHaveBeenCalled();
    const executors = f.attribution.mock.calls.map(call => (call[0] as any).executor);
    expect(executors[0]).not.toBe(executors[1]);
    for (const connection of f.connections) {
      const texts = connection.query.mock.calls.map(call => call[0].sql ?? call[0]);
      expect(texts[0]).toBe("begin");
      expect(texts.at(-1)).toBe("commit");
      expect(texts.filter(text => /^insert into `journal_entries`/i.test(text))).toHaveLength(1);
      expect(connection.release).toHaveBeenCalledOnce();
    }
    expect(f.pool.query).not.toHaveBeenCalled();
  });
  it("journal insertion failure rolls back and releases the owning connection, never commits", async () => {
    const failure = new Error("injected journal failure"), f = fixture(failure);
    await expect(f.service.addJournalEntry(journal)).rejects.toThrow();
    expect(f.events.some(event => event.endsWith(":commit"))).toBe(false);
    expect(f.events.slice(-2)).toEqual(["0:rollback", "0:release"]);
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
    expect(f.connections[0].release).toHaveBeenCalledOnce();
  });
  it("closed till rejects the whole real transaction before cash insert or period mutation", async () => {
    const f = fixture();
    await expect(f.service.requireCashTransaction({ storeId: "A", userId: "actor-A", transactionType: "receipt", direction: "in", amountIQD: 1 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(f.events[1]).toContain("store_finance_lock FOR UPDATE");
    expect(f.events[2]).toContain("for update");
    expect(f.events.slice(-2)).toEqual(["0:rollback", "0:release"]);
    expect(f.events.join(" ")).not.toContain("insert into `cash_register_transactions`");
    expect(f.period).not.toHaveBeenCalled();
  });
  it("cash and journal remain on one caller-owned transaction with store/till/counter lock ordering", async () => {
    const f = fixture(undefined, true);
    await f.db.transaction(async tx => {
      const cash = await f.service.requireCashTransaction({ storeId: "A", userId: "actor-A", transactionType: "receipt", direction: "in", amountIQD: 100, amountUSD: 0.30, currency: "USD", referenceType: journal.referenceType, referenceId: journal.referenceId, executor: tx });
      expect(cash).toMatchObject({ id: expect.any(String), sessionId: "till-A" });
      await f.service.addJournalEntry({ ...journal, executor: tx });
      expect(f.period).toHaveBeenCalledWith(expect.objectContaining({ storeId: "A", effectiveDate: businessDate(), executor: tx }));
      expect(f.attribution.mock.calls.every(call => (call[0] as any).executor === tx)).toBe(true);
    });
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
    expect(f.lock).toHaveBeenCalledOnce();
    expect(f.events[1]).toContain("store_finance_lock FOR UPDATE");
    const till = f.events.findIndex(event => event.includes("from `cash_register_sessions`"));
    const counter = f.events.findIndex(event => event.includes("INSERT INTO journal_sequences"));
    expect(till).toBeGreaterThan(1); expect(counter).toBeGreaterThan(till);
    expect(f.events.slice(-2)).toEqual(["0:commit", "0:release"]);
    const cashWrite = f.connections[0].query.mock.calls.find(call => /^insert into `cash_register_transactions`/i.test(call[0].sql ?? call[0]));
    expect(cashWrite).toBeDefined();
    expect(cashWrite![1]).toContain("till-A");
    expect(cashWrite![1]).toContain(journal.referenceId);
    expect(cashWrite![1]).toContain("0.3");
    expect(f.pool.query).not.toHaveBeenCalled();
  });
  it("cash insertion failure rolls back its owning connection without a journal or commit", async () => {
    const f = fixture(new Error("cash insert refusal"), true);
    await expect(f.service.addCashTransaction({ storeId: "A", userId: "actor-A", transactionType: "receipt", direction: "out", amountIQD: 100 })).rejects.toThrow();
    expect(f.events.slice(-2)).toEqual(["0:rollback", "0:release"]);
    expect(f.events.some(event => event.endsWith(":commit"))).toBe(false);
    expect(f.events.join(" ")).not.toContain("INSERT INTO journal_sequences");
    expect(f.connections[0].release).toHaveBeenCalledOnce();
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
  });
  it("existing pooled write compatibility creates one owned transaction rather than autocommit", async () => {
    const f = fixture();
    await f.service.addJournalEntry({ ...journal, executor: f.db as unknown as TransactionExecutor });
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
    expect(f.pool.query).not.toHaveBeenCalled();
  });
});

describe("V6 G database resource lifetime and UTC readiness", () => {
  it("construction is inactive and shares one pool/database with stable facades", async () => {
    const resource = { end: vi.fn(async () => undefined), query: vi.fn() };
    const createPool = vi.fn(() => resource), createDatabase = vi.fn(pool => ({ pool }));
    const owner = createDatabaseOwner({ createPool, createDatabase, closePool: pool => pool.end() });
    const pool = lazyInfrastructure(owner.getPool, { end: owner.end });
    const db = lazyInfrastructure(owner.getDatabase);
    expect(await Promise.resolve(pool)).toBe(pool);
    expect(await Promise.resolve(db)).toBe(db);
    expect(createPool).not.toHaveBeenCalled();
    expect(owner.getDatabase()).toBe(owner.getDatabase());
    expect(owner.getPool()).toBe(resource);
    expect(createPool).toHaveBeenCalledOnce();
    expect(createDatabase).toHaveBeenCalledTimes(1);
    expect(createDatabase).toHaveBeenCalledWith(resource);
    expect(db.pool).toBe(resource);
  });
  it("an unused shutdown starts no resources and disallows later initialization", async () => {
    const createPool = vi.fn(() => ({})), createDatabase = vi.fn(() => ({})), closePool = vi.fn(async () => undefined);
    const owner = createDatabaseOwner({ createPool, createDatabase, closePool });
    const first = owner.end();
    expect(owner.end()).toBe(first);
    await first;
    expect(createPool).not.toHaveBeenCalled();
    expect(createDatabase).not.toHaveBeenCalled();
    expect(closePool).not.toHaveBeenCalled();
    expect(owner.getPool).toThrow("DATABASE_INFRASTRUCTURE_CLOSED");
    expect(owner.getDatabase).toThrow("DATABASE_INFRASTRUCTURE_CLOSED");
  });
  it("concurrent shutdowns share exactly one close and cannot reuse a closed database", async () => {
    const resource = {}, closePool = vi.fn(async () => undefined);
    const owner = createDatabaseOwner({ createPool: () => resource, createDatabase: pool => ({ pool }), closePool });
    owner.getDatabase();
    const first = owner.end(), second = owner.end();
    expect(second).toBe(first);
    expect(owner.getDatabase).toThrow("DATABASE_INFRASTRUCTURE_CLOSED");
    await Promise.all([first, second]);
    expect(closePool).toHaveBeenCalledTimes(1);
    expect(closePool).toHaveBeenCalledWith(resource);
  });
  it("pool and database construction failures remain retryable without duplicating an initialized pool", () => {
    const failure = new Error("construction failure"), resource = {};
    const createPool = vi.fn(() => resource).mockImplementationOnce(() => { throw failure; });
    const createDatabase = vi.fn(pool => ({ pool })).mockImplementationOnce(() => { throw failure; });
    const owner = createDatabaseOwner({ createPool, createDatabase, closePool: async () => undefined });
    expect(owner.getDatabase).toThrow(failure);
    expect(owner.getDatabase).toThrow(failure);
    expect(owner.getDatabase()).toEqual({ pool: resource });
    expect(createPool).toHaveBeenCalledTimes(2);
    expect(createDatabase).toHaveBeenCalledTimes(2);
  });
  it("failed shutdown retains the original failure for concurrent callers", async () => {
    const failure = new Error("close failure"), closePool = vi.fn(() => { throw failure; });
    const owner = createDatabaseOwner({ createPool: () => ({}), createDatabase: () => ({}), closePool });
    owner.getPool();
    const first = owner.end();
    await expect(first).rejects.toBe(failure);
    expect(owner.end()).toBe(first);
    await expect(owner.end()).rejects.toBe(failure);
    expect(closePool).toHaveBeenCalledOnce();
  });
  it("UTC readiness remains per-connection under interleaved checkouts and discards only the failed connection", () => {
    const setup: Array<(error: Error | null) => void> = [];
    const connections = [0, 1].map(() => ({ query: vi.fn((_sql, done) => { setup.push(done); }), destroy: vi.fn() }));
    let next = 0;
    const core = { getConnection: (callback: (error: Error | null, connection: unknown) => void) => callback(null, connections[next++]) };
    configureUtcConnectionCheckout(core as unknown as Pick<Pool, "getConnection">);
    const first = vi.fn(), second = vi.fn(), failure = new Error("UTC setup refused");
    core.getConnection(first); core.getConnection(second);
    expect(first).not.toHaveBeenCalled(); expect(second).not.toHaveBeenCalled();
    setup[1](null); setup[0](failure); setup[0](null);
    expect(second.mock.calls).toEqual([[null, connections[1]]]);
    expect(first.mock.calls).toEqual([[failure, connections[0]]]);
    expect(connections[0].destroy).toHaveBeenCalledOnce();
    expect(connections[1].destroy).not.toHaveBeenCalled();
    for (const connection of connections) expect(connection.query).toHaveBeenCalledWith("SET SESSION time_zone = '+00:00'", expect.any(Function));
  });
});
