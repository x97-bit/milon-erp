import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { businessDate } from "../shared/businessDate";
import * as schema from "../drizzle/schema";

vi.mock("./db", () => { throw new Error("pure posting imported infrastructure"); });
vi.mock("./trpc", () => { throw new Error("pure posting imported transport"); });
vi.mock("./cashRegisterRouter", () => { throw new Error("pure posting imported router"); });
vi.mock("./infrastructure/redis", () => { throw new Error("pure posting imported Redis"); });
vi.mock("./storeFinanceLock", () => { throw new Error("injected posting loaded default lock"); });
vi.mock("./operationalAttribution", () => { throw new Error("injected posting loaded default attribution"); });
vi.mock("./accountingPeriodGuard", () => { throw new Error("injected posting loaded default period guard"); });

import * as posting from "./financePostingService";
import type { DatabaseExecutor, TransactionExecutor } from "./financePostingExecutor";

type PoolIsNotTransaction = DatabaseExecutor extends TransactionExecutor ? never : true;
const poolIsNotTransaction: PoolIsNotTransaction = true;
const root = resolve(import.meta.dirname, "..");
const dialect = new MySqlDialect();

// Compile-only contracts for the parent's focused semantic check, never executed.
function executorContracts(db: DatabaseExecutor, tx: TransactionExecutor) {
  posting.getActiveSession("A", db);
  posting.getActiveSession("A", db, { lock: false });
  posting.getActiveSession("A", tx, { lock: true });
  posting.addCashTransaction({ storeId: "A", userId: "u", transactionType: "receipt", direction: "in", amountIQD: 1, executor: tx });
  // @ts-expect-error pooled/autocommit reads cannot retain a till lock
  posting.getActiveSession("A", db, { lock: true });
  // @ts-expect-error locking reads require an explicit transaction
  posting.getActiveSession("A", undefined, { lock: true });
  // @ts-expect-error pooled/autocommit executor is not a posting transaction
  posting.addCashTransaction({ storeId: "A", userId: "u", transactionType: "receipt", direction: "in", amountIQD: 1, executor: db });
}

function fixture(options: { session?: null | { id: string; sessionDate: string }; sequence?: number; missingCounter?: boolean; insertError?: Error } = {}) {
  const events: string[] = [];
  const writes: Array<{ table: string; values: Record<string, unknown> }> = [];
  const filters: Array<{ table: string; sql: string; params: unknown[] }> = [];
  const session = options.session === undefined ? { id: "till-A", sessionDate: businessDate() } : options.session;
  const transaction = {
    select: vi.fn(() => {
      let tableName = "";
      const builder = {
        from: (table: Parameters<typeof getTableName>[0]) => { tableName = getTableName(table); events.push(`read:${tableName}`); return builder; },
        where: (condition: Parameters<typeof dialect.sqlToQuery>[0]) => { const query = dialect.sqlToQuery(condition); filters.push({ table: tableName, sql: query.sql, params: query.params }); return builder; },
        orderBy: () => builder,
        limit: () => builder,
        for: (lock: string) => { events.push(`lock:${tableName}:${lock}`); return builder; },
        then: (onFulfilled: (rows: unknown[]) => unknown, onRejected?: (error: unknown) => unknown) => {
          const rows = tableName === "cash_register_sessions" ? (session ? [session] : []) : tableName === "journal_entries" ? [{ seq: 5 }] : tableName === "journal_sequences" ? [{ lastSequence: options.sequence ?? 6 }] : [];
          return Promise.resolve(rows).then(onFulfilled, onRejected);
        },
      };
      return builder;
    }),
    insert: vi.fn((table: Parameters<typeof getTableName>[0]) => ({ values: async (values: Record<string, unknown>) => {
      const name = getTableName(table);
      events.push(`insert:${name}`);
      if (options.insertError) throw options.insertError;
      writes.push({ table: name, values });
      return [{ affectedRows: 1 }];
    } })),
    update: vi.fn((table: Parameters<typeof getTableName>[0]) => ({ set: (values: Record<string, unknown>) => ({ where: async () => {
      events.push(`update:${getTableName(table)}`);
      writes.push({ table: getTableName(table), values });
    } }) })),
    execute: vi.fn(async () => {
      events.push("reserve:sequence");
      if (options.missingCounter) throw Object.assign(new Error("missing counter"), { code: "ER_NO_SUCH_TABLE" });
      return [{ affectedRows: 1 }];
    }),
    rollback: vi.fn(() => { throw new Error("rollback"); }),
  };
  const tx = transaction as unknown as TransactionExecutor;
  const startTransaction = vi.fn(async (callback: (executor: TransactionExecutor) => Promise<unknown>) => {
    events.push("begin");
    try { const result = await callback(tx); events.push("commit"); return result; }
    catch (error) { events.push("rollback"); throw error; }
  });
  const db = { transaction: startTransaction } as unknown as DatabaseExecutor;
  const lock = vi.fn(async (storeId: string, executor: TransactionExecutor) => { expect(executor).toBe(tx); events.push(`store:${storeId}`); });
  const attribution = vi.fn(async (params: { storeId: string; userId: string; executor?: unknown }) => {
    expect(params.executor).toBe(tx); events.push(`attribution:${params.storeId}`);
    return { userId: params.userId, employeeId: "employee-A" };
  });
  const period = vi.fn(async (params: { storeId: string; effectiveDate: string; executor?: unknown }) => {
    expect(params.executor).toBe(tx); events.push(`period:${params.storeId}:${params.effectiveDate}`);
  });
  const parseDate = vi.fn((value: string) => value);
  const service = posting.createFinancePostingService({ db, schema, lockStoreFinance: lock, resolveOperationalAttribution: attribution, assertAccountingPeriodOpen: period, parseCanonicalBusinessDate: parseDate });
  return { service, tx, db, transaction, startTransaction, events, writes, filters, lock, attribution, period, parseDate };
}
const cash = { storeId: "A", userId: "actor-A", transactionType: "receipt", direction: "in" as const, amountIQD: 100, amountUSD: 0.30, currency: "USD", referenceType: "debt", referenceId: "stable-operation-A", description: "historic source" };
const journal = { storeId: "A", userId: "actor-A", entryType: "receipt", description: "historic source", debitAmountIQD: 100, debitAmountUSD: 0.30, entryDate: "2025-01-02", referenceType: "debt", referenceId: "stable-operation-A" };

describe("XM-14-04 transaction boundary and active consumers", () => {
  it("imports pure service and messages without infrastructure or default adapters", () => {
    expect(poolIsNotTransaction).toBe(true);
    expect(executorContracts).toBeTypeOf("function");
    expect(posting.createFinancePostingService).toBeTypeOf("function");
    expect(posting.describeSalesTill(null).state).toBe("closed");
    expect(posting.CASH_REGISTER_CLOSED_MESSAGE).toContain("القاصة");
  });

  it("uses an injected cash transaction exclusively, preserving store/till order, attribution and stable references", async () => {
    const f = fixture();
    const result = await f.service.addCashTransaction({ ...cash, executor: f.tx });
    expect(f.startTransaction).not.toHaveBeenCalled();
    expect(f.events).toEqual(["store:A", "read:cash_register_sessions", "lock:cash_register_sessions:update", "attribution:A", `period:A:${businessDate()}`, "insert:cash_register_transactions"]);
    expect(f.filters[0]).toMatchObject({ table: "cash_register_sessions", params: ["A", "open"] });
    expect(f.writes).toEqual([{ table: "cash_register_transactions", values: expect.objectContaining({ ...cash, id: result.id, sessionId: "till-A", employeeId: "employee-A", amountUSD: "0.3" }) }]);
    expect(result.id).toBeTruthy();
    expect(result.sessionId).toBe("till-A");
  });

  it("legacy cash calls own exactly one transaction and propagate failures without committing", async () => {
    const f = fixture();
    await f.service.requireCashTransaction(cash);
    expect(f.startTransaction).toHaveBeenCalledTimes(1);
    expect(f.events[0]).toBe("begin");
    expect(f.events.at(-1)).toBe("commit");
    const failure = new Error("insert failed");
    const broken = fixture({ insertError: failure });
    await expect(broken.service.addCashTransaction(cash)).rejects.toBe(failure);
    expect(broken.startTransaction).toHaveBeenCalledTimes(1);
    expect(broken.events.at(-1)).toBe("rollback");
    expect(broken.events).not.toContain("commit");
    expect(broken.writes).toEqual([]);
  });

  it("journal legacy ownership locks the store before the counter and retains historical dates and operation IDs", async () => {
    const f = fixture();
    const result = await f.service.addJournalEntry(journal);
    expect(f.startTransaction).toHaveBeenCalledTimes(1);
    expect(f.events).toEqual(["begin", "store:A", "attribution:A", "read:journal_entries", "reserve:sequence", "read:journal_sequences", "insert:journal_entries", "commit"]);
    expect(f.filters.map(filter => filter.params)).toEqual([["A"], ["A"]]);
    expect(f.parseDate).toHaveBeenCalledWith("2025-01-02");
    expect(f.writes[0].values).toMatchObject({ ...journal, id: result.id, sequenceNumber: 6, employeeId: "employee-A", debitAmountUSD: "0.3", creditAmountIQD: 0, creditAmountUSD: "0" });
    expect(result.sequenceNumber).toBe(6);
  });

  it("caller-owned journal never starts/nests transactions or reacquires earlier locks after the till", async () => {
    const f = fixture({ sequence: 4 });
    await f.service.addJournalEntry({ ...journal, executor: f.tx });
    expect(f.startTransaction).not.toHaveBeenCalled();
    expect(f.lock).not.toHaveBeenCalled();
    expect(f.events).toEqual(["attribution:A", "read:journal_entries", "reserve:sequence", "read:journal_sequences", "update:journal_sequences", "insert:journal_entries"]);
    expect(f.writes[0]).toMatchObject({ table: "journal_sequences", values: { lastSequence: 6 } });
    expect(f.writes[1].values.sequenceNumber).toBe(6);
  });

  it("preserves the existing missing-counter deploy fallback without changing schema or references", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const f = fixture({ missingCounter: true });
      const result = await f.service.addJournalEntry({ ...journal, executor: f.tx });
      expect(result.sequenceNumber).toBe(6);
      expect(f.writes[0].values).toMatchObject({ entryDate: "2025-01-02", referenceId: "stable-operation-A", sequenceNumber: 6 });
      expect(f.transaction.update).not.toHaveBeenCalled();
      expect(f.startTransaction).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally { warn.mockRestore(); }
  });

  it.each([null, { id: "old-till", sessionDate: "2020-01-01" }])("rejects unavailable/current-day tills atomically: %s", async session => {
    const f = fixture({ session });
    await expect(f.service.addCashTransaction(cash)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(f.writes).toEqual([]);
    expect(f.events.at(-1)).toBe("rollback");
    expect(f.period).not.toHaveBeenCalled();
  });

  it.each([{ amountIQD: 0.5 }, { amountUSD: 1.005 }, { currency: "EUR" }])("rejects invalid money before locks or inserts: %s", async invalid => {
    const f = fixture();
    await expect(f.service.addCashTransaction({ ...cash, ...invalid, executor: f.tx })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(f.events).toEqual([]);
    expect(f.writes).toEqual([]);
    expect(f.startTransaction).not.toHaveBeenCalled();
  });

  it("verifies every production import/re-export against the service and typed executor exports, not a fixed allowlist", () => {
    const failures: string[] = [];
    const consumers: string[] = [];
    const executorAst = ts.createSourceFile("financePostingExecutor.ts", readFileSync(resolve(root, "server/financePostingExecutor.ts"), "utf8"), ts.ScriptTarget.Latest, true);
    const executorExports = new Set(executorAst.statements.filter(ts.isTypeAliasDeclaration).map(node => node.name.text));
    const serviceAst = ts.createSourceFile("financePostingService.ts", readFileSync(resolve(root, "server/financePostingService.ts"), "utf8"), ts.ScriptTarget.Latest, true);
    const serviceExports = new Set([...Object.keys(posting), "FinancePostingDependencies", ...executorExports]);
    function scan(directory: string) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const file = resolve(directory, entry.name);
        if (entry.isDirectory()) { scan(file); continue; }
        if (!entry.name.endsWith(".ts") || /\.(?:test|integration|lab|d)\.ts$/.test(entry.name)) continue;
        const ast = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        for (const node of ast.statements) {
          if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue;
          const target = node.moduleSpecifier.text.split("/").at(-1);
          const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
          const names = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) ? bindings.elements.map(binding => (binding.propertyName ?? binding.name).text) : [];
          if (target === "financePostingService" || target === "financePostingExecutor") {
            consumers.push(file);
            const allowed = target === "financePostingService" ? serviceExports : executorExports;
            for (const name of names) if (!allowed.has(name)) failures.push(`${entry.name}: missing ${name}`);
          }
          if (target === "cashRegisterRouter" && names.some(name => serviceExports.has(name))) failures.push(`${entry.name}: posting through transport`);
        }
      }
    }
    scan(resolve(root, "server"));
    expect(consumers.length).toBeGreaterThan(20);
    expect(failures).toEqual([]);
    for (const node of executorAst.statements) {
      if (ts.isImportDeclaration(node)) expect(node.importClause?.isTypeOnly).toBe(true);
    }
    expect(executorAst.statements.filter(ts.isImportDeclaration).map(node => (node.moduleSpecifier as ts.StringLiteral).text)).not.toContain("./db");
    expect(serviceAst.statements.filter(ts.isImportDeclaration).map(node => (node.moduleSpecifier as ts.StringLiteral).text)).not.toContain("./db");
  });
});
