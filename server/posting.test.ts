import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

vi.mock("./db", () => { throw new Error("posting import initialized the database/cache"); });
vi.mock("./trpc", () => { throw new Error("posting import initialized transport"); });
vi.mock("./cashRegisterRouter", () => { throw new Error("posting import initialized the cash router"); });
vi.mock("./infrastructure/redis", () => { throw new Error("posting import initialized Redis"); });

import { createFinancePostingService, describeSalesTill } from "./financePostingService";
import { createStoreFinanceLock, lockStoreFinance } from "./storeFinanceLock";
import { parseCanonicalBusinessDate, assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { resolveOperationalAttribution } from "./operationalAttribution";
import * as schema from "../drizzle/schema";

const root = resolve(import.meta.dirname, "..");
describe("XM-14-04 independent typed posting boundary", () => {
  it("imports service and lock factories with no database, transport or Redis evaluation", () => {
    expect(createFinancePostingService).toBeTypeOf("function");
    expect(createStoreFinanceLock).toBeTypeOf("function");
    expect(lockStoreFinance).toBeTypeOf("function");
    expect(resolveOperationalAttribution).toBeTypeOf("function");
    expect(parseCanonicalBusinessDate("2026-12-24")).toBe("2026-12-24");
    expect(() => parseCanonicalBusinessDate("2026-02-30")).toThrow();
    expect(describeSalesTill(null, "2026-12-24").state).toBe("closed");
    expect(describeSalesTill({ id: "future", sessionDate: "2026-12-25" }, "2026-12-24").state).toBe("stale");
  });

  it("rejects an invalid posting date before attempting database initialization", async () => {
    await expect(assertAccountingPeriodOpen({ storeId: "tenant", effectiveDate: "2026-02-30" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("all active posting consumers depend on the service, not the transport router", () => {
    const violations: string[] = [];
    for (const file of readdirSync(resolve(root, "server"))) {
      if (!file.endsWith(".ts") || /\.(test|integration)\.ts$/.test(file) || ["routers.ts", "cashRegisterRouter.ts"].includes(file)) continue;
      const ast = ts.createSourceFile(file, readFileSync(resolve(root, "server", file), "utf8"), ts.ScriptTarget.Latest, true);
      function walk(node: ts.Node) {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === "./cashRegisterRouter") violations.push(file);
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "./cashRegisterRouter") violations.push(file);
        ts.forEachChild(node, walk);
      }
      walk(ast);
    }
    expect(violations).toEqual([]);
    const router = readFileSync(resolve(root, "server/cashRegisterRouter.ts"), "utf8");
    expect(router).toContain('export { reserveJournalSequence, assertSalesTillOpen, getLiveTillBalance, addJournalEntry, addCashTransaction, requireCashTransaction, describeSalesTill, SALES_TILL_CLOSED_MESSAGE, salesTillStaleMessage, CASH_REGISTER_CLOSED_MESSAGE, cashTillStaleMessage } from "./financePostingService"');
  });

  it("TypeScript rejects pooled executors for posting, sequence reservation, locks and partial writes", () => {
    const name = resolve(root, "server/__posting_contract__.ts");
    const source = `
      import { db } from "./db";
      import { addJournalEntry, addCashTransaction, reserveJournalSequence, assertSalesTillOpen } from "./financePostingService";
      import { lockStoreFinance } from "./storeFinanceLock";
      import { loadPartialSaleState, runPartialSaleTransaction } from "./partialSaleSettlement";
      import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
      const journal = { storeId: "s", userId: "u", entryType: "test", description: "test" };
      const cash = { storeId: "s", userId: "u", transactionType: "test", direction: "in" as const, amountIQD: 1 };
      // @ts-expect-error pooled connection is not a transaction
      addJournalEntry({ ...journal, executor: db });
      // @ts-expect-error pooled connection is not a transaction
      addCashTransaction({ ...cash, executor: db });
      // @ts-expect-error pooled connection cannot retain the counter lock
      reserveJournalSequence("s", db);
      // @ts-expect-error pooled connection cannot retain the till lock
      assertSalesTillOpen("s", db);
      // @ts-expect-error pooled connection cannot retain the store lock
      lockStoreFinance("s", db);
      // @ts-expect-error partial settlement requires a transaction
      loadPartialSaleState(db, { sale: {}, storeId: "s" });
      // @ts-expect-error period lock requires a transaction, not a pooled executor
      assertAccountingPeriodOpen({ storeId: "s", effectiveDate: "2026-12-24", executor: db });
      db.transaction(async tx => {
        await addJournalEntry({ ...journal, executor: tx });
        await addCashTransaction({ ...cash, executor: tx });
        await reserveJournalSequence("s", tx);
        await assertSalesTillOpen("s", tx);
        await lockStoreFinance("s", tx);
        await loadPartialSaleState(tx, { sale: {}, storeId: "s" });
      });
      runPartialSaleTransaction(db, async tx => { await addJournalEntry({ ...journal, executor: tx }); });
    `;
    const config = ts.readConfigFile(resolve(root, "tsconfig.json"), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
    const options = { ...parsed.options, incremental: false, noEmit: true };
    const host = ts.createCompilerHost(options);
    const get = host.getSourceFile.bind(host);
    host.getSourceFile = (file, languageVersion, onError, shouldCreateNewSourceFile) => file === name ? ts.createSourceFile(file, source, languageVersion, true) : get(file, languageVersion, onError, shouldCreateNewSourceFile);
    const program = ts.createProgram([name], options, host);
    const diagnostics = program.getSemanticDiagnostics(program.getSourceFile(name));
    expect(diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n"))).toEqual([]);
  }, 30000);

  it("the injected store lock is a tenant-scoped FOR UPDATE read on the caller's executor", async () => {
    const events: string[] = [];
    const query: any = { from: (table: any) => { expect(table).toBe(schema.stores); events.push("stores"); return query; }, where: () => { events.push("where"); return query; }, limit: (n: number) => { expect(n).toBe(1); return query; }, for: async (mode: string) => { events.push(mode); return [{ id: "tenant" }]; } };
    const tx: any = { select: () => query };
    await createStoreFinanceLock(schema)("tenant", tx);
    expect(events).toEqual(["stores", "where", "update"]);
  });
});
