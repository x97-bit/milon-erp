import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { buildCustomerStatement } from "./customerStatement";
import { buildSupplierStatement } from "./supplierStatement";
import { buildCustomerStatementPageQueries, readCustomerStatementPeriod, readCustomerStatementPage } from "./customerStatementPerformance";
import { buildSupplierStatementPageQueries, readSupplierStatementPeriod, readSupplierStatementPage, supplierStatementEventSql } from "./supplierStatementPerformance";
import { customerStatementSqlResult, supplierStatementSqlResult, statementQuery } from "./statementSqlTransport.mock";
import { collectStatementPeriod } from "./v4statementPeriod";
import { V5_RANGES, v5Fixture, v5Parity, v5ExportParity } from "../scripts/remediation/v2/v5speed.mts";

const store = "a1234abcd", fixture = v5Fixture(store, 401), dialect = new MySqlDialect();
const referenceCustomer = (range: any) => buildCustomerStatement({ ...fixture.customerInput, ...range });
const referenceSupplier = (range: any) => buildSupplierStatement({ ...fixture.supplierInput, ...range, opening: fixture.opening });

describe("XM-15-02 synthetic adapter and export-data parity (not a DB benchmark)", () => {
  it.each(V5_RANGES)("$name preserves complete history totals, corrections, reversal dating, precision and all pages", async ({ name: _name, ...range }) => {
    const customerExecute = vi.fn(async q => [customerStatementSqlResult(q, fixture.customerInput), []]);
    const supplierExecute = vi.fn(async q => [supplierStatementSqlResult(q, fixture.supplierInput), []]);
    const customer = await readCustomerStatementPeriod({ execute: customerExecute }, store, fixture.sources, range);
    const supplier = await readSupplierStatementPeriod({ execute: supplierExecute }, store, { supplierId: fixture.supplierId, ...range }, fixture.opening);
    const cr = referenceCustomer(range), sr = referenceSupplier(range);
    v5Parity(customer, cr); v5Parity(supplier, sr);
    expect(customer.entries.length).toBeGreaterThan(200); expect(supplier.entries.length).toBeGreaterThan(200);
    expect(customerExecute).toHaveBeenCalledTimes(2 + Math.ceil(customer.entries.length / 200));
    expect(supplierExecute).toHaveBeenCalledTimes(1 + Math.ceil(supplier.entries.length / 200));
    expect(customerExecute.mock.calls.filter(([q]) => statementQuery(q).sql.endsWith("SELECT * FROM statement_aggregates"))).toHaveLength(1);
    expect(supplierExecute.mock.calls.filter(([q]) => statementQuery(q).sql.includes("AS entryCount"))).toHaveLength(1);
    expect(customer.totalsByCurrency.IQD.current - customer.totalsByCurrency.IQD.closing).toBe(100);
    expect(supplier.totalsByCurrency.USD.current).not.toBe(supplier.totalsByCurrency.USD.closing);
    expect(supplier.entries.some(e => e.date < range.dateFrom || e.date > range.dateTo)).toBe(false);
    expect(customer.entries.some(e => e.date < range.dateFrom || e.date > range.dateTo)).toBe(false);
    const pages: any[] = [];
    for (let page = 0; page < Math.ceil(sr.entries.length / 200); page++) {
      const result = await readSupplierStatementPage({ execute: supplierExecute }, store, { supplierId: fixture.supplierId, ...range, page }, fixture.opening);
      expect(result.entries).toEqual(sr.entries.slice(page * 200, page * 200 + 200));
      expect(result.totalsByCurrency).toEqual(sr.totalsByCurrency); pages.push(...result.entries);
    }
    expect(pages).toEqual(sr.entries); expect(new Set(pages.map(e => e.id)).size).toBe(pages.length);
    // Actual production workbook serialization/readback stays in memory. PDF
    // acceptance here is print-HTML/data parity only, never binary rendering.
    const ce = await v5ExportParity(customer, cr, "customer", range, true);
    const se = await v5ExportParity(supplier, sr, "supplier", range, true);
    expect(ce.xlsxBytes).toBeGreaterThan(1000); expect(se.xlsxBytes).toBeGreaterThan(1000);
    expect(ce.rows).toBe(cr.entries.length); expect(se.rows).toBe(sr.entries.length);
    expect(ce.pdf).toContain("no browser");
  }, 20000);

  it("detail source predicates are bounded before window/UNION materialization; totals and audit retain full history", () => {
    const range = V5_RANGES[0];
    const supplier = buildSupplierStatementPageQueries(store, { supplierId: fixture.supplierId, dateFrom: range.dateFrom, dateTo: range.dateTo, page: 2 });
    const customer = buildCustomerStatementPageQueries(store, fixture.sources, { ...range, page: 2 });
    const sd = dialect.sqlToQuery(supplier.details), st = dialect.sqlToQuery(supplier.totals);
    for (const date of ["p.purchase_date", "pay.payment_date", "r.reversal_date", "JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.effectiveDate'))"]) {
      expect(sd.sql).toContain(`${date} >= ?`); expect(sd.sql).toContain(`${date} <= ?`);
      expect(st.sql).not.toContain(`${date} >= ?`); expect(st.sql).not.toContain(`${date} <= ?`);
    }
    expect(sd.sql).not.toContain("p.purchase_date >= ? AND r.reversal_date");
    expect(sd.params.filter(p => p === range.dateFrom)).toHaveLength(5);
    expect(st.sql).toContain("SUM(e.debit - e.credit)");
    const cd = dialect.sqlToQuery(customer.details).sql, ct = dialect.sqlToQuery(customer.totals).sql, ca = dialect.sqlToQuery(customer.audit).sql;
    const limited = cd.split("statement_detail_raw AS (")[1].split("statement_events AS (")[0];
    for (const date of ["h.transaction_date", "p.payment_date"]) {
      expect(limited).toContain(`${date} >= ?`); expect(limited).toContain(`${date} <= ?`);
      expect(ct).not.toContain(`${date} >= ?`); expect(ca).not.toContain(`${date} >= ?`);
    }
    expect(cd).toContain("FROM statement_detail_raw r");
    expect(cd).toContain("a.total - a.historySum"); expect(cd).toContain("NOT EXISTS (SELECT 1 FROM debt_transactions");
    expect(ct).toContain("e.date IS NULL OR");
    for (const q of [...Object.values(customer), ...Object.values(supplier)]) {
      const compiled = dialect.sqlToQuery(q);
      expect(compiled.params).toContain(store); expect(compiled.sql).not.toMatch(/;|\b(INSERT|ALTER|DROP|CREATE|DELETE|UPDATE)\b/i);
      expect(compiled.params).not.toContain("b1234abcd");
    }
    for (const text of [sd.sql, cd]) {
      expect(text).toMatch(/LIMIT 201\s+OFFSET 400/); expect(text).toContain("PARTITION BY e.currency");
      expect(text).toContain("e.id COLLATE utf8mb4_bin DESC"); expect(text).toContain("ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW");
    }
  });
  it("rejects unsafe periods, pages and tenant context before executing SQL", async () => {
    const execute = vi.fn();
    for (const storeId of ["", "default", " store-a", "store-a "]) {
      await expect(readSupplierStatementPeriod({ execute }, storeId, { supplierId: fixture.supplierId })).rejects.toThrow("STATEMENT_STORE_REQUIRED");
      await expect(readCustomerStatementPeriod({ execute }, storeId, fixture.sources, {})).rejects.toThrow("STATEMENT_STORE_REQUIRED");
    }
    expect(() => supplierStatementEventSql(store, fixture.supplierId, { dateFrom: "2026-02-30" })).toThrow();
    for (const range of [{ dateFrom: "2026-02-30" }, { dateFrom: "2026-12-31", dateTo: "2026-01-01" }]) {
      await expect(readSupplierStatementPeriod({ execute }, store, { supplierId: fixture.supplierId, ...range })).rejects.toThrow();
      await expect(readCustomerStatementPeriod({ execute }, store, fixture.sources, range)).rejects.toThrow();
    }
    await expect(readCustomerStatementPage({ execute }, store, fixture.sources, { page: 5000 })).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
  it("checks independent fixed SQL projections rather than only a reference-backed transport", async () => {
    const customer = await readCustomerStatementPage({ execute: vi.fn(async q => {
      const text = statementQuery(q).sql;
      if (text.endsWith("SELECT * FROM statement_aggregates")) return [[{ id: "d", kind: "debt", currency: "USD", rawHistory: 2, historyCount: 2, invalidHistory: 0, historySum: "0.30", paymentCount: 1, invalidPayments: 0, paymentSum: "0.10" }], []];
      if (text.includes("AS entryCount")) return [[{ currency: "USD", opening: "0.10", closing: "0.20", current: "0.30", increases: "0.20", decreases: "0.10", entryCount: 2 }], []];
      return [[{ id: "debt-h", date: "2026-12-15", currency: "USD", kind: "debt", sourceKind: "history", sourceId: "h", type: "purchase", description: "Small purchase", referenceId: "d", delta: "0.20", debit: "0.20", credit: "0", periodRunning: "0.20" }, { id: "debt-payment-p", date: "2026-12-20", currency: "USD", kind: "debt", sourceKind: "payment", sourceId: "p", type: "payment", referenceId: "d", delta: "-0.10", debit: "0", credit: "0.10", periodRunning: "0.10" }], []];
    }) }, store, { debts: [{ id: "d", currency: "USD", totalAmount: "0.30", paidAmount: "0.10", remainingAmount: "0.20" }], installments: [] }, V5_RANGES[0]);
    expect(customer.entries.map(r => r.runningBalance)).toEqual([0.30, 0.20]); expect(customer.totalsByCurrency.USD).toEqual({ opening: 0.10, closing: 0.20, current: 0.30 });
    expect(customer.auditStatus).toBe("matched"); expect(customer.warnings).toEqual([]);
  });
});

function firstPage() {
  return { entries: [{ id: "a", currency: "IQD" }], totalsByCurrency: { IQD: { opening: 1, closing: 2, current: 3 }, USD: { opening: 0, closing: 0, current: 0 } }, warnings: [], paging: { page: 0, pageSize: 200, nextPage: 1 as number | null, incomplete: false }, periodTotalsByCurrency: { IQD: { entryCount: 2 }, USD: { entryCount: 0 } } };
}
const lastPage = () => ({ ...firstPage(), entries: [{ id: "b", currency: "IQD" }], paging: { page: 1, pageSize: 200, nextPage: null, incomplete: false } });
describe("XM-15-02 complete-period fail-closed contracts", () => {
  it("accepts exact sequential pages and preserves immutable totals", async () => {
    const first = firstPage(), result = await collectStatementPeriod(first, async () => lastPage());
    expect(result.entries.map(r => r.id)).toEqual(["a", "b"]); expect(first.entries).toHaveLength(1);
  });
  it.each([NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER, 1000001])("rejects invalid/impossible entry counts %s without requesting extra pages", async count => {
    const first = firstPage(); first.periodTotalsByCurrency.IQD.entryCount = count;
    const next = vi.fn(async () => lastPage());
    // Safe but above the known million-row paging capacity is rejected too.
    await expect(collectStatementPeriod(first, next)).rejects.toThrow("STATEMENT_RESULT_INVALID");
  });
  it.each([
    { entries: [] }, { entries: [{ id: "a", currency: "IQD" }] }, { entries: [{ id: "b", currency: "USD" }] },
    { entries: [{ id: "", currency: "IQD" }] }, { warnings: [{ code: "changed" }] },
    { periodTotalsByCurrency: { IQD: { entryCount: 1 }, USD: { entryCount: 1 } } },
    { totalsByCurrency: { ...firstPage().totalsByCurrency, IQD: { opening: 1, closing: 9, current: 3 } } },
    { paging: { page: 1, pageSize: 200, nextPage: 3, incomplete: false } },
  ])("rejects duplicates, per-currency gaps or summary/page drift: %j", async change => {
    await expect(collectStatementPeriod(firstPage(), async () => ({ ...lastPage(), ...change }) as any)).rejects.toThrow("STATEMENT_RESULT_INVALID");
  });
  it("detects mutation of the first page while a subsequent read is pending", async () => {
    const first = firstPage();
    await expect(collectStatementPeriod(first, async () => { first.totalsByCurrency.IQD.current = 99; return { ...lastPage(), totalsByCurrency: first.totalsByCurrency }; })).rejects.toThrow("STATEMENT_RESULT_INVALID");
  });
  it.each([
    { entries: [] }, { paging: { page: 0, pageSize: 201, nextPage: 1, incomplete: false } },
    { paging: { page: 0, nextPage: 1, incomplete: true } }, { paging: { page: 0, nextPage: 5000, incomplete: false } },
    { paging: { page: 0, nextPage: 1, incomplete: "false" } }, { entries: Array.from({ length: 201 }, (_, i) => ({ id: String(i) })) },
  ])("rejects malformed or nonprogressing first pages before reading: %j", async change => {
    const next = vi.fn(async () => lastPage());
    await expect(collectStatementPeriod({ ...firstPage(), ...change } as any, next)).rejects.toThrow("STATEMENT_RESULT_INVALID"); expect(next).not.toHaveBeenCalled();
  });
  it("terminal cap remains a purposeful error rather than a partial export", async () => {
    await expect(collectStatementPeriod({ ...firstPage(), paging: { page: 0, nextPage: null, incomplete: true } }, vi.fn())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});
