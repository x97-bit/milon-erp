import { describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { inspect } from "node:util";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { lazyInfrastructure } from "./dbInitialization";
import { selectOnlySnapshot } from "./v4infraReadSnapshot";
import type { DatabaseExecutor, SelectExecutor, TransactionExecutor } from "./financePostingExecutor";
import * as schema from "../drizzle/schema";

// Parent's semantic check must validate these as well as the runtime tests.
function capabilityContracts(db: DatabaseExecutor, tx: TransactionExecutor, reader: SelectExecutor) {
  const read = selectOnlySnapshot(tx);
  read.select().from(schema.stores);
  // @ts-expect-error a pooled executor cannot claim transaction ownership
  selectOnlySnapshot(db);
  // @ts-expect-error the projection cannot write
  reader.insert(schema.stores);
  // @ts-expect-error the projection cannot execute unclassified raw SQL
  reader.execute(sql`DELETE FROM stores`);
  // @ts-expect-error the projection cannot nest a transaction
  reader.transaction(async () => undefined);
  // @ts-expect-error the SELECT method is immutable
  reader.select = tx.select;
}

describe("v4infra lazy facades", () => {
  it("keeps import/Promise/string/inspect metadata inactive, including has and descriptor lookups", async () => {
    const initialize = vi.fn(() => ({ value: 42 }));
    const facade = lazyInfrastructure(initialize);
    expect(await Promise.resolve(facade)).toBe(facade);
    expect(Object.prototype.toString.call(facade)).toBe("[object Object]");
    expect(inspect(facade)).toBeTypeOf("string");
    for (const key of ["then", Symbol.toStringTag, Symbol.for("nodejs.util.inspect.custom")]) {
      expect(Reflect.get(facade, key)).toBeUndefined();
      expect(Reflect.has(facade, key)).toBe(false);
      expect(Reflect.getOwnPropertyDescriptor(facade, key)).toBeUndefined();
    }
    expect(initialize).not.toHaveBeenCalled();
    expect(facade.value).toBe(42);
    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it("keeps unused shutdown introspection and execution inactive", async () => {
    const end = vi.fn(async () => undefined);
    const initialize = vi.fn(() => ({ end, query: vi.fn() }));
    const facade = lazyInfrastructure(initialize, { end });
    expect("end" in facade).toBe(true);
    expect(Object.getOwnPropertyDescriptor(facade, "end")?.value).toBe(end);
    await facade.end();
    expect(end).toHaveBeenCalledOnce();
    expect(initialize).not.toHaveBeenCalled();
  });

  it("binds prototype methods and accessors to each actual instance, with stable detached methods", () => {
    class Resource {
      constructor(public value: number) {}
      read() { return this.value; }
      get twice() { return this.value * 2; }
      set twice(value: number) { this.value = value / 2; }
    }
    const first = new Resource(2), second = new Resource(8);
    let current = first;
    const facade = lazyInfrastructure(() => current);
    const detachedFirst = facade.read;
    expect(facade.read).toBe(detachedFirst);
    expect(detachedFirst()).toBe(2);
    expect(facade.twice).toBe(4);
    facade.twice = 10;
    expect(first.value).toBe(5);
    current = second; // identical prototype method, different connection owner
    expect(facade.read).not.toBe(detachedFirst);
    expect(facade.read()).toBe(8);
    expect(detachedFirst()).toBe(5);
    expect(Object.getPrototypeOf(facade)).toBe(Resource.prototype);
  });

  it("does not poison retries or lose forwarded nonconfigurable property descriptors", () => {
    const target = Object.defineProperty({ value: 7 }, "fixed", { value: 11, enumerable: true });
    const failure = new Error("construction failed");
    const initialize = vi.fn(() => target).mockImplementationOnce(() => { throw failure; });
    const facade = lazyInfrastructure(initialize);
    expect(() => facade.value).toThrow(failure);
    expect(facade.value).toBe(7);
    expect(Object.keys(facade)).toEqual(["value", "fixed"]);
    expect(Object.getOwnPropertyDescriptor(facade, "fixed")).toMatchObject({ value: 11, configurable: true });
    expect(Reflect.preventExtensions(facade)).toBe(false);
    expect(Object.keys(facade)).toEqual(["value", "fixed"]);
  });
});

describe("v4infra SELECT-only snapshot ownership", () => {
  it("provides one frozen bound capability, not a writable transaction object", () => {
    const write = vi.fn(() => { throw new Error("forbidden write"); });
    const tx = { owner: "tx-A", select() { return this.owner; }, insert: write, update: write, execute: write, transaction: write };
    const reader = selectOnlySnapshot(tx as unknown as TransactionExecutor);
    expect(capabilityContracts).toBeTypeOf("function");
    expect(Object.keys(reader)).toEqual(["select"]);
    expect(Object.isFrozen(reader)).toBe(true);
    expect(reader).not.toBe(tx);
    const detached = reader.select;
    expect(detached()).toBe("tx-A");
    expect(Reflect.set(reader, "select", write)).toBe(false);
    expect(Reflect.set(reader, "execute", write)).toBe(false);
    for (const key of ["insert", "update", "delete", "execute", "transaction", "rollback", "$client"]) expect(Reflect.get(reader, key)).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });

  it.each([false, true])("real Drizzle snapshot preserves SELECT-only SQL, cleanup and %s rollback", async failed => {
    const events: string[] = [];
    const failure = new Error("projection failed");
    const connection = {
      query: vi.fn(async (query: string | { sql: string }) => {
        const text = typeof query === "string" ? query : query.sql;
        events.push(text);
        return [[], []];
      }),
      release: vi.fn(() => { events.push("release"); }),
    };
    const pool = {
      getConnection: vi.fn(async () => { events.push("checkout"); return connection; }),
      query: vi.fn(() => { throw new Error("autocommit escape"); }),
    };
    const database = drizzle(pool as any, { schema, mode: "default" });
    const run = database.transaction(async tx => {
      const reader = selectOnlySnapshot(tx);
      await reader.select({ id: schema.stores.id }).from(schema.stores).limit(1);
      await reader.select({ id: schema.auditLog.id }).from(schema.auditLog).limit(1);
      if (failed) throw failure;
      return "complete";
    }, { isolationLevel: "repeatable read" });
    if (failed) await expect(run).rejects.toBe(failure);
    else await expect(run).resolves.toBe("complete");
    expect(events.slice(0, 3)).toEqual(["checkout", "set transaction isolation level repeatable read", "begin"]);
    expect(events.slice(3, -2).every(text => /^select /i.test(text) && !/for update/i.test(text))).toBe(true);
    expect(events.slice(3, -2)).toHaveLength(2);
    expect(events.slice(-2)).toEqual([failed ? "rollback" : "commit", "release"]);
    expect(events.join(" ")).not.toMatch(/start transaction read only/i);
    expect(pool.query).not.toHaveBeenCalled();
    expect(pool.getConnection).toHaveBeenCalledOnce();
    expect(connection.release).toHaveBeenCalledOnce();
  });

  it("active audit callback accesses tx only to build the capability and has no locking or raw SQL escape", () => {
    const source = readFileSync(new URL("./auditReadB4.ts", import.meta.url), "utf8");
    const ast = ts.createSourceFile("auditReadB4.ts", source, ts.ScriptTarget.Latest, true);
    const transactionCalls: ts.CallExpression[] = [];
    function collect(node: ts.Node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.getText(ast) === "database.transaction") transactionCalls.push(node);
      ts.forEachChild(node, collect);
    }
    collect(ast);
    expect(transactionCalls).toHaveLength(1);
    const callback = transactionCalls[0].arguments[0];
    const txReferences: string[] = [];
    const escapes: string[] = [];
    function check(node: ts.Node) {
      if (ts.isIdentifier(node) && node.text === "tx" && !ts.isParameter(node.parent)) txReferences.push(node.parent.getText(ast));
      if (ts.isPropertyAccessExpression(node) && ["insert", "update", "delete", "execute", "for", "transaction", "$client"].includes(node.name.text)) escapes.push(node.getText(ast));
      ts.forEachChild(node, check);
    }
    check(callback);
    expect(txReferences).toEqual(["selectOnlySnapshot(tx)"]);
    expect(escapes).toEqual([]);
    expect(transactionCalls[0].arguments[1].getText(ast)).toBe('{ isolationLevel: "repeatable read" }');
  });
});
