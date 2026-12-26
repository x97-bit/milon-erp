import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { statementUsesTiDB } from "./statementEngine";
import { createHash } from "node:crypto";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { buildCustomerStatementPageQueries } from "./customerStatementPerformance";

describe("Customer statement snapshot engine", () => {
  it.each([["8.0.42", false], ["5.7.25-TiDB-v8.5.0", true], ["8.0.11-TiDB-v8.5.0-serverless", true], ["notTiDB-v2", false]] as const)("classifies %s without a transaction retry", async (engine_version, expected) => {
    const pool = { execute: vi.fn(async () => [[{ engine_version }], []]) };
    expect(await Promise.all([statementUsesTiDB(pool), statementUsesTiDB(pool)])).toEqual([expected, expected]);
    expect(await statementUsesTiDB(pool)).toBe(expected);
    expect(pool.execute).toHaveBeenCalledTimes(1);
  });
  it("fails before the statement on probe errors; a later request can rediscover", async () => {
    const pool = { execute: vi.fn().mockRejectedValueOnce(Error("transport")).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{engine_version:"8.0.42"}]]) };
    await expect(statementUsesTiDB(pool)).rejects.toThrow("transport");
    expect(pool.execute).toHaveBeenCalledTimes(1);
    await expect(statementUsesTiDB(pool)).rejects.toThrow("Missing statement engine version");
    expect(await statementUsesTiDB(pool)).toBe(false);
  });
  it("passes only select and never retries or downgrades snapshot isolation", () => {
    const source = readFileSync(new URL("./accountingRouter.ts", import.meta.url), "utf8");
    const liveBlock = source.split("  statements: router({")[1].split("    customer: protectedProcedure")[1].split("    supplier: protectedProcedure")[0];
    // Only the reviewed bound snapshot SELECT executor extends the old adapter.
    // A pin alone is insufficient: inspect the actual executor wiring and SQL.
    function restore(source:string, index:number, after:string, before:string) {
      expect(source.slice(index,index+after.length)).toBe(after);
      return source.slice(0,index)+before+source.slice(index+after.length);
    }
    const digest = (text: string) => createHash("sha256").update(text).digest("hex");
    expect(digest(liveBlock)).toBe("3b37e8f189320c8c22f2bb965457c82e9b28141d229ccada292c0b307023ddcb");
    expect(digest(restore(liveBlock, 4364, "        const statement = input.page === undefined\n          ? await readCustomerStatementPeriod(executor, storeId, sources, input)\n          : await readCustomerStatementPage(executor, storeId, sources, input);\n", "        const statement = await readCustomerStatementPage(executor, storeId, sources, input);\n        // Old consumers receive all selected-period entries, not all history.\n        // Explicit page callers remain bounded to 200 entries and a lookahead.\n        if (input.page === undefined) {\n          let next = statement.paging.nextPage;\n          let incomplete = statement.paging.incomplete;\n          while (next !== null) {\n            const value = await readCustomerStatementPage(executor, storeId, sources, { ...input, page: next });\n            statement.entries.push(...value.entries);\n            next = value.paging.nextPage;\n            incomplete ||= value.paging.incomplete;\n          }\n          if (incomplete) throw new TRPCError({ code: \"PRECONDITION_FAILED\", message: \"STATEMENT_PERIOD_TOO_LARGE: ضيّق فترة الكشف\" });\n          statement.paging.nextPage = null;\n        }\n"))).toBe("bb18ba845921d25e7d19971b0f9f25811db04521e7c24ab359f72e92bf96cb0d");
    const exactReader = "readStatement(Object.freeze({ select: tx.select.bind(tx), execute: tx.execute.bind(tx) }))";
    expect(liveBlock.split(exactReader)).toHaveLength(2);
    expect(liveBlock).toContain("const executor = { execute: reader.execute.bind(reader) }");
    expect(liveBlock).toContain("readCustomerStatementPage(executor, storeId, sources, input)");
    expect(liveBlock).toContain("const tidb = await statementUsesTiDB(db)");
    expect(liveBlock).not.toMatch(/db\.(?:select|execute)\(/);
    let helper = readFileSync(new URL("./customerStatementPerformance.ts", import.meta.url), "utf8");
    // Check V5 exactly and reverse only the reviewed date pushdown to retain both older pins.
    expect(digest(helper)).toBe("561b84198f51fce9e1809e40bd49d712a2443828a0111036e8f6e1eff83edf28");
    expect(helper.match(/executor\.execute\(queries\.(?:audit|totals|details)\)/g)).toHaveLength(5);
    expect(helper).not.toMatch(/\.(?:insert|update|delete|transaction)\(/);
    helper = restore(helper, 9457, "    details: sql`${withDetails} SELECT e.*, GREATEST(e.delta, 0) AS debit, GREATEST(-e.delta, 0) AS credit,\n", "    details: sql`${withEvents} SELECT e.*, GREATEST(e.delta, 0) AS debit, GREATEST(-e.delta, 0) AS credit,\n");
    helper = restore(helper, 8129, "  const base = sql`WITH statement_parents AS (${parents}), statement_raw AS (${raw()}), statement_aggregates AS (${aggregates})`;\n  const withEvents = sql`${base}, statement_events AS (${events(sql`statement_raw`)})`;\n  // Full history remains necessary for registration/audit aggregates, not for\n  // detail materialization or its window. Never derive registration from only\n  // period adjustments or discard undated legacy seeds from totals.\n  const withDetails = sql`${base}, statement_detail_raw AS (${raw(true)}), statement_events AS (${events(sql`statement_detail_raw`)})`;\n", "  const base = sql`WITH statement_parents AS (${parents}), statement_raw AS (${raw}), statement_aggregates AS (${aggregates})`;\n  const withEvents = sql`${base}, statement_events AS (${events})`;\n");
    helper = restore(helper, 6740, "    FROM ${source} r JOIN statement_parents p ON p.id = r.parentId AND p.kind = r.kind\n", "    FROM statement_raw r JOIN statement_parents p ON p.id = r.parentId AND p.kind = r.kind\n");
    helper = restore(helper, 6339, "  const events = (source: SQL) => sql`SELECT CONCAT(r.kind, IF(r.sourceKind = 'payment', '-payment-', '-'), r.id) AS id,\n", "  const events = sql`SELECT CONCAT(r.kind, IF(r.sourceKind = 'payment', '-payment-', '-'), r.id) AS id,\n");
    helper = restore(helper, 4575, "    FROM installment_payments p JOIN installments i ON i.id = p.installment_id WHERE ${installmentScope}\n      ${bounds(sql`p.payment_date`, limited)}`;\n", "    FROM installment_payments p JOIN installments i ON i.id = p.installment_id WHERE ${installmentScope}`;\n");
    helper = restore(helper, 4388, "      ${bounds(sql`h.transaction_date`, limited)}\n", "");
    helper = restore(helper, 4049, "      ${bounds(sql`p.payment_date`, limited)}\n", "");
    helper = restore(helper, 3799, "      ${bounds(sql`h.transaction_date`, limited)}\n", "");
    helper = restore(helper, 3218, "  const bounds = (date: SQL, limited: boolean) => limited\n    ? sql`${period.dateFrom ? sql` AND ${date} >= ${period.dateFrom}` : sql``}${period.dateTo ? sql` AND ${date} <= ${period.dateTo}` : sql``}` : sql``;\n  const raw = (limited = false) => sql`SELECT h.id, h.debt_id AS parentId, 'debt' AS kind, h.transaction_date AS date,\n", "  const raw = sql`SELECT h.id, h.debt_id AS parentId, 'debt' AS kind, h.transaction_date AS date,\n");
    expect(digest(helper)).toBe("5e8b499a609f80b12fde2509bc0c865083c442a1e9d9763834bd9e1c38c466c1");
    expect(digest(restore(restore(restore(restore(restore(restore(helper, 15808, "\n/** Compatibility materialization of the requested period only. All reads must\n * belong to one caller-owned snapshot; aggregates are not cached across calls. */\nexport async function readCustomerStatementPeriod(executor: Executor, storeId: string, sources: Sources, period: Omit<Period, \"page\">) {\n  const queries = buildCustomerStatementPageQueries(storeId, sources, { ...period, page: 0 });\n  const [auditRows, totals] = await Promise.all([executor.execute(queries.audit).then(rowsOf), executor.execute(queries.totals).then(rowsOf)]);\n  const snapshot = { auditRows, totals };\n  const first = await readCustomerPage(executor, storeId, sources, { ...period, page: 0 }, snapshot);\n  return collectStatementPeriod(first, page => readCustomerPage(executor, storeId, sources, { ...period, page }, snapshot));\n}\n", ""), 12564, "  const [auditRows, totals, details] = await Promise.all([snapshot ? snapshot.auditRows : executor.execute(queries.audit).then(rowsOf), snapshot ? snapshot.totals : executor.execute(queries.totals).then(rowsOf), executor.execute(queries.details).then(rowsOf)]);\n", "  const [auditRows, totals, details] = await Promise.all([executor.execute(queries.audit).then(rowsOf), executor.execute(queries.totals).then(rowsOf), executor.execute(queries.details).then(rowsOf)]);\n"), 12267, "  return readCustomerPage(executor, storeId, sources, period);\n}\nasync function readCustomerPage(executor: Executor, storeId: string, sources: Sources, period: Period, snapshot?: { auditRows: any[]; totals: any[] }) {\n", ""), 9989, "    const parents = row.kind === \"debt\" ? parentIds.debt : row.kind === \"installment\" ? parentIds.installment : null;\n    if (!parents?.has(row.id) || seen.has(key)) throw new Error(\"STATEMENT_RESULT_INVALID\");\n", "    const parents = row.kind === \"debt\" ? sources.debts : row.kind === \"installment\" ? sources.installments : null;\n    if (!parents?.some(parent => parent.id === row.id) || seen.has(key)) throw new Error(\"STATEMENT_RESULT_INVALID\");\n"), 9778, "  const parentIds = { debt: new Set(sources.debts.map(row => row.id)), installment: new Set(sources.installments.map(row => row.id)) };\n", ""), 336, "import { collectStatementPeriod } from \"./v4statementPeriod\";\n", ""))).toBe("d1ff5f6d0de32aada5f60f182f569ddfc4a841758a1cde28dfc77c6639b1586e");
    expect(helper.match(/executor\.execute\(queries\.(?:audit|totals|details)\)/g)).toHaveLength(5);
    expect(liveBlock).toContain("readCustomerStatementPeriod(executor, storeId, sources, input)");
    expect(helper).not.toMatch(/\.(?:insert|update|delete|transaction)\(/);
    const queries = buildCustomerStatementPageQueries("source-proof-store", { debts: [{ id: "source-proof-debt" }], installments: [{ id: "source-proof-installment" }] } as Parameters<typeof buildCustomerStatementPageQueries>[1], { page: 2, dateFrom: "2026-12-01", dateTo: "2026-12-24" });
    expect(Object.keys(queries).sort()).toEqual(["audit", "details", "totals"]);
    const dialect = new MySqlDialect();
    for (const query of Object.values(queries)) {
      const compiled = dialect.sqlToQuery(query);
      expect(compiled.sql.trim()).toMatch(/^(?:SELECT|WITH)\b/i);
      expect(compiled.sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE|CALL|GRANT|COMMIT|ROLLBACK)\b|;/i);
      expect(compiled.params).toContain("source-proof-store");
      expect(compiled.params).toContain("source-proof-debt");
      expect(compiled.params).toContain("source-proof-installment");
    }
    for (const statement of [queries.details, queries.totals]) {
      const {sql,params}=dialect.sqlToQuery(statement);
      expect(sql).toContain('NOT EXISTS (SELECT 1 FROM debt_transactions h');
      expect(sql).toContain('JOIN debts d ON d.id = h.debt_id');
      expect(sql).toContain('AND h.debt_id = a.id');
      expect(params.filter(value=>value==='source-proof-store').length).toBeGreaterThan(1);
    }
    expect(dialect.sqlToQuery(queries.details).sql).toContain("LIMIT 201 OFFSET 400");
    const block = liveBlock.replace(exactReader, "readStatement(Object.freeze({ select: tx.select.bind(tx) }))");
    expect(block.match(/db\.transaction\(/g)).toHaveLength(1);
    expect(block).toContain("readStatement(Object.freeze({ select: tx.select.bind(tx) }))");
    expect(block).toContain('tidb ? { isolationLevel: "repeatable read" }');
    expect(block).toContain(': { isolationLevel: "repeatable read", accessMode: "read only" }');
    expect(block).not.toMatch(/\.(?:insert|delete|update|execute)\(/);
  });
});
