import { describe, expect, it, vi } from "vitest";
import { drizzle, MySql2Session, MySql2Transaction } from "drizzle-orm/mysql2";
import { createTableRelationsHelpers, extractTablesRelationalConfig, getTableColumns, sql } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import * as schema from "../drizzle/schema";
import { operationReceipts } from "../drizzle/operationReceipts";
import { businessDate } from "../shared/businessDate";
import { createFinancePostingService } from "./financePostingService";
import { createTransactionOwner } from "./v6GTransactionOwner";
import { assertPostingTransaction } from "./v6GFinanceOwnership";
import { withOperation, readOperation } from "./operationReceipt";
import type { DatabaseExecutor, TransactionExecutor } from "./financePostingExecutor";

// Test-only transport: real Drizzle sessions/statements, controlled checkout and
// durable snapshots. This is not a real SQL concurrency/locking qualification.
function fixture(options: { fail?: RegExp; error?: Error; rollbackFails?: boolean; releaseFails?: boolean; factoryFails?: boolean; openTill?: boolean; receiptUpdateRows?: number; commitAcknowledgementLost?: boolean } = {}) {
  type State = { receipts: Array<Record<string, any>>; journals: unknown[][]; cash: unknown[][]; counter: number };
  let committed: State = { receipts: [], journals: [], cash: [], counter: 5 };
  const events: string[] = [], connections: any[] = [];
  const original = options.error ?? Object.assign(new Error("injected transaction failure"), { code: "ER_LOCK_DEADLOCK", errno: 1213 });
  const tables = extractTablesRelationalConfig(schema, createTableRelationsHelpers);
  const relational = { fullSchema: schema, schema: tables.tables, tableNamesMap: tables.tableNamesMap };
  const dialect = new MySqlDialect();
  let lock: Promise<void> = Promise.resolve();
  const pool: any = {
    getConnection: vi.fn(async () => {
      const index = connections.length;
      let local: State = structuredClone(committed), unlock: (() => void) | undefined;
      const savepoints = new Map<string, State>();
      const finish = () => { unlock?.(); unlock = undefined; };
      const connection = {
        query: vi.fn(async (query: string | { sql: string }, params: unknown[] = []) => {
          const text = typeof query === "string" ? query : query.sql;
          events.push(`${index}:${text}`);
          if (text === "rollback" && options.rollbackFails) throw new Error("rollback cleanup failed");
          if (options.fail?.test(text)) throw original;
          if (text === "begin" || text.startsWith("start transaction")) local = structuredClone(committed);
          if (text.startsWith("savepoint ")) savepoints.set(text.slice(10), structuredClone(local));
          if (text.startsWith("rollback to savepoint ")) local = structuredClone(savepoints.get(text.slice(22))!);
          if (text.startsWith("release savepoint ")) savepoints.delete(text.slice(18));
          if (text === "commit") { committed = structuredClone(local); finish(); }
          if (text === "commit" && options.commitAcknowledgementLost) {
            options.commitAcknowledgementLost = false;
            throw original;
          }
          if (text === "rollback") finish();
          if (/^insert into `xm_operation_receipts`/i.test(text)) {
            const previous = lock;
            lock = new Promise<void>(resolve => { unlock = resolve; });
            await previous;
            // Simulate the unique-row wait seeing its owner's committed receipt.
            local = structuredClone(committed);
            const columns = text.match(/\(([^)]+)\) values/i)![1].split(",").map(value => value.trim().replaceAll("`", ""));
            const values = text.match(/ values \(([^)]+)\)/i)![1].split(",").map(value => value.trim());
            let parameter = 0;
            const raw = Object.fromEntries(columns.map((name, i) => [name, values[i] === "?" ? params[parameter++] : null]));
            const row = Object.fromEntries(Object.entries(getTableColumns(operationReceipts)).map(([key, column]) => [key, raw[column.name]]));
            if (!local.receipts.some(prior => prior.storeId === row.storeId && prior.kind === row.kind && prior.requestId === row.requestId)) local.receipts.push(row);
          }
          if (/from `xm_operation_receipts`/i.test(text)) {
            const row = local.receipts.find(receipt => receipt.storeId === params[0] && receipt.kind === params[1] && receipt.requestId === params[2]);
            return [row ? [Object.keys(getTableColumns(operationReceipts)).map(key => row[key] ?? null)] : [], []];
          }
          if (/^update `xm_operation_receipts`/i.test(text)) {
            const row = local.receipts.find(receipt => receipt.id === params[4] && receipt.result === null);
            const affectedRows = options.receiptUpdateRows ?? (row ? 1 : 0);
            if (row && affectedRows === 1) row.result = params[0];
            return [{ affectedRows }, []];
          }
          if (/^select MAX/i.test(text)) return [[[local.counter]], []];
          if (/^INSERT INTO journal_sequences/i.test(text)) local.counter += 1;
          if (/^select `last_sequence`/i.test(text)) return [[[local.counter]], []];
          if (/^insert into `journal_entries`/i.test(text)) local.journals.push([...params]);
          if (/^insert into `cash_register_transactions`/i.test(text)) local.cash.push([...params]);
          if (/from `cash_register_sessions`/i.test(text)) {
            const row: Record<string, unknown> = { id: "till-1", storeId: "store-1", status: "open", sessionDate: businessDate(), openingBalanceIQD: 0, openingBalanceUSD: "0" };
            return [options.openTill ? [Object.keys(getTableColumns(schema.cashRegisterSessions)).map(key => row[key] ?? null)] : [], []];
          }
          if (/^select /i.test(text)) return [[], []];
          return [{ affectedRows: 1 }, []];
        }),
        release: vi.fn(() => { events.push(`${index}:release`); if (options.releaseFails) throw new Error("release cleanup failed"); }),
        destroy: vi.fn(() => { events.push(`${index}:destroy`); finish(); }),
      };
      connections.push(connection);
      return connection;
    }),
    query: vi.fn(() => { throw new Error("AUTOCOMMIT_ESCAPE"); }),
  };
  const db = drizzle(pool, { schema, mode: "default" }) as DatabaseExecutor;
  db.transaction = createTransactionOwner({
    getConnection: () => pool.getConnection(),
    createTransaction: connection => {
      if (options.factoryFails) throw original;
      return new MySql2Transaction(dialect, new MySql2Session(connection, dialect, relational, { mode: "default" }), relational, 0, "default") as TransactionExecutor;
    },
  });
  const storeLock = vi.fn(async (storeId: string, tx: TransactionExecutor) => { await tx.execute(sql`SELECT ${storeId} AS store_finance_lock FOR UPDATE`); });
  const service = createFinancePostingService({ db, schema, lockStoreFinance: storeLock, resolveOperationalAttribution: vi.fn(async () => ({ employeeId: null, userId: "actor-1" })), assertAccountingPeriodOpen: vi.fn(async () => undefined), parseCanonicalBusinessDate: value => value });
  return { db, pool, service, storeLock, connections, events, original, state: () => committed };
}
const actor = { storeId: "store-1", userId: "actor-1" };
const input = { requestId: "transaction:receipt:001", amountIQD: 100 };
const journal = { ...actor, entryType: "expense", description: "source preserved", debitAmountIQD: 100, referenceType: "expense", referenceId: "source-original", entryDate: "2026-11-15" };
const cash = { ...actor, transactionType: "expense", direction: "out" as const, amountIQD: 100, referenceType: "expense", referenceId: "source-original" };

async function command(f: ReturnType<typeof fixture>, execute: (tx: TransactionExecutor) => Promise<unknown>) {
  return f.db.transaction(async tx => {
    await f.storeLock(actor.storeId, tx);
    return withOperation(tx, actor, "expenses.create", input, () => execute(tx));
  });
}

describe("XM-14-04 transaction owner and connection cleanup", () => {
  it("commits once and releases the sole owning connection", async () => {
    const f = fixture();
    expect(await f.db.transaction(async tx => { assertPostingTransaction(tx, f.db); return "done"; })).toBe("done");
    expect(f.events).toEqual(["0:begin", "0:commit", "0:release"]);
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
    expect(f.pool.query).not.toHaveBeenCalled();
  });
  it.each([/^begin$/, /^set transaction/, /^start transaction/])("discards setup failures, preserves original error and never runs callback: %s", async fail => {
    const f = fixture({ fail }), run = vi.fn();
    const config = fail.source === "^begin$" ? undefined : { isolationLevel: "serializable" as const, withConsistentSnapshot: true, accessMode: "read write" as const };
    await expect(f.db.transaction(run, config)).rejects.toMatchObject({ cause: f.original });
    expect(run).not.toHaveBeenCalled();
    expect(f.events).not.toContain("0:commit");
    expect(f.connections[0].destroy).toHaveBeenCalledOnce();
    expect(f.connections[0].release).not.toHaveBeenCalled();
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
  });
  it("destroys checkout when transaction construction fails", async () => {
    const f = fixture({ factoryFails: true });
    await expect(f.db.transaction(vi.fn())).rejects.toBe(f.original);
    expect(f.events).toEqual(["0:destroy"]);
  });
  it("does not mask original failure when rollback also fails", async () => {
    const f = fixture({ rollbackFails: true });
    await expect(f.db.transaction(async () => { throw f.original; })).rejects.toBe(f.original);
    expect(f.events).toEqual(["0:begin", "0:rollback", "0:destroy"]);
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
  });
  it("propagates uncertain COMMIT without replay and discards its session even after rollback", async () => {
    const f = fixture({ fail: /^commit$/ }), run = vi.fn(async () => "result");
    await expect(f.db.transaction(run)).rejects.toMatchObject({ cause: f.original });
    expect(run).toHaveBeenCalledOnce();
    expect(f.events).toEqual(["0:begin", "0:commit", "0:rollback", "0:destroy"]);
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
  });
  it("does not turn a committed result into a retry invitation on release failure", async () => {
    const f = fixture({ releaseFails: true });
    expect(await f.db.transaction(async () => "committed-result")).toBe("committed-result");
    expect(f.events).toEqual(["0:begin", "0:commit", "0:release", "0:destroy"]);
  });
  it("rejects unsafe runtime transaction options before checkout", async () => {
    const f = fixture();
    await expect(f.db.transaction(vi.fn(), { isolationLevel: "serializable; DROP TABLE stores" } as any)).rejects.toThrow("INVALID_TRANSACTION_CONFIGURATION");
    expect(f.pool.getConnection).not.toHaveBeenCalled();
  });
  it("preserves supported isolation, snapshot and access mode", async () => {
    const f = fixture();
    await f.db.transaction(async () => undefined, { isolationLevel: "repeatable read", withConsistentSnapshot: true, accessMode: "read only" });
    expect(f.events).toEqual(["0:set transaction isolation level repeatable read", "0:start transaction with consistent snapshot read only", "0:commit", "0:release"]);
  });
  it("keeps concurrent transactions on separate checkouts with no ambient executor", async () => {
    const f = fixture(); let ready = 0, open!: () => void;
    const gate = new Promise<void>(resolve => { open = resolve; });
    const seen: TransactionExecutor[] = [];
    await Promise.all([0, 1].map(() => f.db.transaction(async tx => { seen.push(tx); ready++; if (ready === 2) open(); await gate; assertPostingTransaction(tx, f.db); })));
    expect(seen[0]).not.toBe(seen[1]);
    expect(f.pool.getConnection).toHaveBeenCalledTimes(2);
    for (const connection of f.connections) expect(connection.release).toHaveBeenCalledOnce();
    expect(f.pool.query).not.toHaveBeenCalled();
  });
  it("retains caller savepoints on the same connection, never another transaction", async () => {
    const f = fixture();
    await f.db.transaction(tx => tx.transaction(async nested => { assertPostingTransaction(nested, f.db); return "nested"; }));
    expect(f.events).toEqual(["0:begin", "0:savepoint sp1", "0:release savepoint sp1", "0:commit", "0:release"]);
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
  });
  it("rolls back a failed nested operation even if swallowed inside the savepoint, but preserves caller recovery", async () => {
    const f = fixture({ openTill: true, fail: /^insert into `journal_entries`/i });
    await f.db.transaction(async tx => {
      await expect(tx.transaction(async nested => {
        await f.service.addCashTransaction({ ...cash, executor: nested });
        try { await f.service.addJournalEntry({ ...journal, executor: nested }); } catch { /* Nested callback cannot claim success. */ }
      })).rejects.toMatchObject({ cause: f.original });
      assertPostingTransaction(tx, f.db);
      return "caller-recovered";
    });
    expect(f.state()).toEqual({ receipts: [], cash: [], journals: [], counter: 5 });
    expect(f.events).toContain("0:rollback to savepoint sp1");
    expect(f.events.slice(-2)).toEqual(["0:commit", "0:release"]);
    expect(f.pool.getConnection).toHaveBeenCalledOnce();
  });
  it("expires nested executors when their savepoint ends", async () => {
    const f = fixture(); let expired!: TransactionExecutor;
    await f.db.transaction(async tx => {
      await tx.transaction(async nested => { expired = nested; });
      expect(() => assertPostingTransaction(expired, f.db)).toThrow();
      assertPostingTransaction(tx, f.db);
    });
    await expect(f.service.addJournalEntry({ ...journal, executor: expired })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(f.state().journals).toHaveLength(0);
  });
  it("preserves original nested failure and rolls back parent when savepoint rollback fails", async () => {
    const f = fixture({ fail: /^rollback to savepoint/ }), original = new Error("source effect failed");
    await expect(f.db.transaction(async tx => {
      await expect(tx.transaction(async () => { throw original; })).rejects.toBe(original);
      return "must-not-commit";
    })).rejects.toBe(original);
    expect(f.events).not.toContain("0:commit"); expect(f.events.slice(-2)).toEqual(["0:rollback", "0:release"]);
  });
  it("prevents parent commit after savepoint release failure even if caller catches it", async () => {
    const f = fixture({ fail: /^release savepoint/ });
    await expect(f.db.transaction(async tx => {
      try { await tx.transaction(async () => "nested result"); } catch { /* Parent cannot claim successful recovery. */ }
      return "must-not-commit";
    })).rejects.toMatchObject({ cause: f.original });
    expect(f.events).not.toContain("0:commit"); expect(f.pool.getConnection).toHaveBeenCalledOnce();
  });
});

describe("XM-14-04 atomic posting and operation receipt recovery", () => {
  it("rejects a pooled receipt before autocommit, including keyless legacy operations", async () => {
    const pool = { getConnection: vi.fn(), query: vi.fn() }, db = drizzle(pool as any);
    for (const request of [input, { amountIQD: 100 }]) {
      const run = vi.fn();
      await expect(withOperation(db as any, actor, "expenses.create", request, run)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(run).not.toHaveBeenCalled();
    }
    expect(pool.getConnection).not.toHaveBeenCalled(); expect(pool.query).not.toHaveBeenCalled();
  });
  it("posts cash, journal and typed receipt on one caller transaction in store/till/counter order", async () => {
    const f = fixture({ openTill: true });
    const result = await command(f, async tx => {
      const movement = await f.service.addCashTransaction({ ...cash, executor: tx });
      const entry = await f.service.addJournalEntry({ ...journal, executor: tx });
      return { movement, entry, date: new Date("2026-11-15T00:00:00Z"), units: 123n };
    });
    expect(f.state().cash).toHaveLength(1); expect(f.state().journals).toHaveLength(1); expect(f.state().receipts).toHaveLength(1);
    expect(f.state().journals[0]).toContain(journal.referenceId); expect(f.state().journals[0]).toContain(journal.entryDate);
    expect(f.pool.getConnection).toHaveBeenCalledOnce(); expect(f.pool.query).not.toHaveBeenCalled();
    const store = f.events.findIndex(value => value.includes("store_finance_lock"));
    const receipt = f.events.findIndex(value => value.includes("insert into `xm_operation_receipts`"));
    const till = f.events.findIndex(value => value.includes("from `cash_register_sessions`"));
    const counter = f.events.findIndex(value => value.includes("INSERT INTO journal_sequences"));
    expect(store).toBeLessThan(receipt); expect(receipt).toBeLessThan(till); expect(till).toBeLessThan(counter);
    expect(await command(f, async () => { throw new Error("replay executed business effects"); })).toEqual(result);
    expect(f.state().cash).toHaveLength(1); expect(f.state().journals).toHaveLength(1);
    const status = await f.db.transaction(tx => readOperation(tx, actor, "expenses.create", input.requestId));
    expect(status).toEqual({ state: "committed", result });
  });
  it.each([/^insert into `cash_register_transactions`/i, /^insert into `journal_entries`/i, /^update `xm_operation_receipts`/i])("rolls back every dependent effect and receipt at failure boundary %s with no retry", async fail => {
    const f = fixture({ openTill: true, fail });
    await expect(command(f, async tx => {
      await f.service.addCashTransaction({ ...cash, executor: tx });
      return f.service.addJournalEntry({ ...journal, executor: tx });
    })).rejects.toMatchObject({ cause: f.original });
    expect(f.state()).toEqual({ receipts: [], cash: [], journals: [], counter: 5 });
    expect(f.events.slice(-2)).toEqual(["0:rollback", "0:release"]);
    expect(f.events).not.toContain("0:commit"); expect(f.pool.getConnection).toHaveBeenCalledOnce();
  });
  it("cannot commit an incomplete document after a caller swallows journal failure", async () => {
    const f = fixture({ openTill: true, fail: /^insert into `journal_entries`/i });
    await expect(f.db.transaction(async tx => {
      await f.service.addCashTransaction({ ...cash, executor: tx });
      try { await f.service.addJournalEntry({ ...journal, executor: tx }); } catch { /* Legacy caller swallowing an error. */ }
      return { misleadingSuccess: true };
    })).rejects.toMatchObject({ cause: f.original });
    expect(f.state()).toEqual({ receipts: [], cash: [], journals: [], counter: 5 });
    expect(f.events).not.toContain("0:commit");
  });
  it("cannot commit effects after a caller swallows receipt finalization failure", async () => {
    const f = fixture({ receiptUpdateRows: 0 });
    await expect(f.db.transaction(async tx => {
      try { await withOperation(tx, actor, "expenses.create", input, () => f.service.addJournalEntry({ ...journal, executor: tx })); } catch { /* Swallowed, but transaction is rollback-only. */ }
      return "not-a-success";
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.state()).toEqual({ receipts: [], cash: [], journals: [], counter: 5 });
    expect(f.events).not.toContain("0:commit");
  });
  it("rejects expired executor reuse before dependent reads or writes", async () => {
    const f = fixture(); let expired!: TransactionExecutor;
    await f.db.transaction(async tx => { expired = tx; });
    const length = f.events.length;
    await expect(f.service.addJournalEntry({ ...journal, executor: expired })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(withOperation(expired, actor, "expenses.create", input, vi.fn())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(f.events).toHaveLength(length); expect(f.pool.getConnection).toHaveBeenCalledOnce();
  });
  it("serializes concurrent identical receipt requests into one financial effect and one result", async () => {
    const f = fixture(), execute = vi.fn((tx: TransactionExecutor) => f.service.addJournalEntry({ ...journal, executor: tx }));
    const [first, second] = await Promise.all([command(f, execute), command(f, execute)]);
    expect(second).toEqual(first); expect(execute).toHaveBeenCalledOnce();
    expect(f.state().journals).toHaveLength(1); expect(f.state().receipts).toHaveLength(1);
    expect(f.pool.getConnection).toHaveBeenCalledTimes(2); expect(f.pool.query).not.toHaveBeenCalled();
  });
  it("keeps changed intent or another actor from replaying a committed receipt", async () => {
    const f = fixture();
    await command(f, tx => f.service.addJournalEntry({ ...journal, executor: tx }));
    const execute = vi.fn();
    await expect(f.db.transaction(tx => withOperation(tx, actor, "expenses.create", { ...input, amountIQD: 101 }, execute))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(f.db.transaction(tx => withOperation(tx, { ...actor, userId: "actor-other" }, "expenses.create", input, execute))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(execute).not.toHaveBeenCalled(); expect(f.state().journals).toHaveLength(1);
  });
  it("preserves legacy no-executor journal compatibility with exactly one owned transaction", async () => {
    const f = fixture();
    await f.service.addJournalEntry(journal);
    expect(f.pool.getConnection).toHaveBeenCalledOnce(); expect(f.pool.query).not.toHaveBeenCalled();
    expect(f.events[0]).toBe("0:begin"); expect(f.events[1]).toContain("store_finance_lock");
    expect(f.events.slice(-2)).toEqual(["0:commit", "0:release"]); expect(f.state().journals).toHaveLength(1);
  });
  it("recovers an uncertain commit through its original receipt without a second financial effect", async () => {
    const f = fixture({ commitAcknowledgementLost: true });
    const execute = vi.fn((tx: TransactionExecutor) => f.service.addJournalEntry({ ...journal, executor: tx }));
    await expect(command(f, execute)).rejects.toMatchObject({ cause: f.original });
    expect(f.state().journals).toHaveLength(1); expect(f.state().receipts).toHaveLength(1);
    expect(f.connections[0].destroy).toHaveBeenCalledOnce(); expect(f.pool.getConnection).toHaveBeenCalledOnce();
    const recovered = await command(f, execute);
    expect(recovered).toMatchObject({ id: expect.any(String), sequenceNumber: 6 });
    expect(execute).toHaveBeenCalledOnce(); expect(f.state().journals).toHaveLength(1);
    expect(f.pool.getConnection).toHaveBeenCalledTimes(2);
  });
  it("permits deliberate same-request retry after confirmed rollback with no partial document", async () => {
    const options = { fail: /^insert into `journal_entries`/i as RegExp | undefined };
    const f = fixture(options), execute = vi.fn((tx: TransactionExecutor) => f.service.addJournalEntry({ ...journal, executor: tx }));
    await expect(command(f, execute)).rejects.toMatchObject({ cause: f.original });
    expect(f.state().receipts).toHaveLength(0); expect(f.state().journals).toHaveLength(0);
    options.fail = undefined;
    const result = await command(f, execute);
    expect(result).toMatchObject({ sequenceNumber: 6 }); expect(execute).toHaveBeenCalledTimes(2);
    expect(f.state().receipts).toHaveLength(1); expect(f.state().journals).toHaveLength(1);
    expect(await command(f, execute)).toEqual(result); expect(execute).toHaveBeenCalledTimes(2);
  });
});
