import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { readCustomerStatementPage, readCustomerStatementPeriod, buildCustomerStatementPageQueries } from "./customerStatementPerformance";
import { readSupplierStatementPage, readSupplierStatementPeriod, buildSupplierStatementPageQueries } from "./supplierStatementPerformance";
import { buildCustomerStatement } from "./customerStatement";
import { buildSupplierStatement } from "./supplierStatement";
import { buildSupplierPeriodReadModel } from "./supplierReadModel";
import { customerStatementSqlResult, supplierStatementSqlResult, statementQuery } from "./statementSqlTransport.mock";
import { collectStatementPeriod } from "./v4statementPeriod";

const range = { dateFrom: "2026-12-01", dateTo: "2026-12-31" };
const stamp = new Date("2026-12-15T09:00:00Z");
function customerFixture(count: number) {
  const history = Array.from({ length: count }, (_, i) => ({ id: `h${String(i).padStart(5, "0")}`, debtId: i % 2 ? "u" : "q", type: "purchase", amount: i % 2 ? "0.25" : "1000", transactionDate: "2026-12-15", createdAt: stamp }));
  const debts = [{ id: "q", currency: "IQD", totalAmount: String(Math.ceil(count / 2) * 1000 + 500), paidAmount: "100", remainingAmount: String(Math.ceil(count / 2) * 1000 + 400) }, { id: "u", currency: "USD", totalAmount: String(Math.floor(count / 2) * 0.25 + 0.1), paidAmount: "0", remainingAmount: String(Math.floor(count / 2) * 0.25 + 0.1) }];
  const input = { debts, installments: [], debtHistory: [{ id: "before-q", debtId: "q", amount: "500", type: "purchase", transactionDate: "2019-12-31" }, { id: "before-u", debtId: "u", amount: "0.10", type: "purchase", transactionDate: "2020-01-01" }, ...history], debtCollections: [{ payment: { id: "pay", debtId: "q", amount: "100", paymentDate: "2026-12-20" } }, { payment: { id: "future-reversal", debtId: "q", amount: "-100", paymentDate: "2027-01-01" } }], installmentHistory: [], installmentCollections: [] };
  return { input, sources: { debts, installments: [] } };
}
function supplierFixture(count: number) {
  return { purchases: [{ id: "old", name: "سابق", purchaseDate: "2019-01-01", purchaseCurrency: "IQD", priceOriginal: "500", quantity: 1 }, ...Array.from({ length: count }, (_, i) => ({ id: `p${String(i).padStart(5, "0")}`, name: "شراء", purchaseDate: "2026-12-15", purchaseCurrency: i % 2 ? "USD" : "IQD", priceOriginal: i % 2 ? "0.25" : "1000", quantity: 1, createdAt: stamp }))], payments: [{ id: "pay", paymentCurrency: "IQD", amountOriginal: "100", paymentDate: "2026-12-20" }], reversals: [{ payment: { id: "pay", paymentCurrency: "IQD", amountOriginal: "100" }, reversal: { id: "reverse", reversalDate: "2027-01-01", reason: "عكس لاحق" } }] };
}

describe("v4 statement period adapters", () => {
  it.each([0, 199, 200, 201, 1001])("customer %i same-time movements preserve full precision, history and all pages with one audit and total read", async count => {
    const { input, sources } = customerFixture(count);
    const execute = vi.fn(async query => [customerStatementSqlResult(query, input), []]);
    const actual = await readCustomerStatementPeriod({ execute }, "store-a", sources, range);
    const reference = buildCustomerStatement({ ...input, ...range });
    expect(actual.entries).toEqual(reference.entries);
    expect(actual.totalsByCurrency).toEqual(reference.totalsByCurrency);
    expect(actual.warnings).toEqual(reference.warnings);
    expect(actual.auditStatus).toBe(reference.auditStatus);
    expect(actual.paging).toMatchObject({ nextPage: null, incomplete: false });
    expect(execute).toHaveBeenCalledTimes(2 + Math.ceil((count + 1) / 200));
    expect(execute.mock.calls.filter(([q]) => statementQuery(q).sql.endsWith("SELECT * FROM statement_aggregates"))).toHaveLength(1);
    expect(execute.mock.calls.filter(([q]) => statementQuery(q).sql.includes("AS entryCount"))).toHaveLength(1);
    expect(actual.totalsByCurrency.IQD.current - actual.totalsByCurrency.IQD.closing).toBe(100);
  });
  it.each([0, 199, 200, 201, 1001])("supplier %i same-time movements retain original currencies, approved opening and later reversal with one total read", async count => {
    const input = supplierFixture(count), opening = { IQD: 25, USD: 0.1, proofId: "approved" };
    const execute = vi.fn(async query => [supplierStatementSqlResult(query, input), []]);
    const actual = await readSupplierStatementPeriod({ execute }, "store-a", { supplierId: "s1", ...range }, opening);
    const reference = buildSupplierStatement({ ...input, ...range, opening });
    expect(actual.entries).toEqual(reference.entries);
    expect(actual.totalsByCurrency).toEqual(reference.totalsByCurrency);
    expect(actual.valuation).toEqual(reference.valuation);
    expect(actual.openingProofId).toBe("approved");
    expect(execute).toHaveBeenCalledTimes(1 + Math.ceil((count + 1) / 200));
    expect(actual.totalsByCurrency.IQD.current - actual.totalsByCurrency.IQD.closing).toBe(100);
    const model = buildSupplierPeriodReadModel({ id: "s1", balanceIQD: 0, balanceUSD: 0 }, actual, input.payments, input.reversals.map(r => ({ ...r.reversal, sourceId: "pay" })));
    expect(model.summary.purchaseCount).toBe(count);
    expect(model.summary.paymentCount).toBe(1);
    expect(model.summary.totalPaidIQD).toBe(100);
    expect(model.timeline.find(r => r.type === "payment")?.reversal?.id).toBe("reverse");
  });
  it("supplier first-page summary is full-period rather than a page subtotal", async () => {
    const input = supplierFixture(401), execute = vi.fn(async query => [supplierStatementSqlResult(query, input), []]);
    const page = await readSupplierStatementPage({ execute }, "store-a", { supplierId: "s1", ...range, page: 0 });
    const model = buildSupplierPeriodReadModel({ id: "s1" }, page, [], []);
    expect(model.entries).toHaveLength(200); expect(model.summary.purchaseCount).toBe(401);
    expect(model.summary.totalPurchasesUSD).toBe(50); expect(model.summary.totalPurchasesIQD).toBe(201000);
    expect(model.summary.totalPaidIQD).toBe(100); expect(page.paging.nextPage).toBe(1);
  });
  it("customer explicit pages still execute their own aggregates, never a cache from another request", async () => {
    const { input, sources } = customerFixture(201), execute = vi.fn(async query => [customerStatementSqlResult(query, input), []]);
    await readCustomerStatementPage({ execute }, "store-a", sources, { ...range, page: 0 });
    await readCustomerStatementPage({ execute }, "store-a", sources, { ...range, page: 1 });
    expect(execute).toHaveBeenCalledTimes(6);
  });
  it("both builders preserve scoped bound SQL, total ordering and one-row lookahead", () => {
    const dialect = new MySqlDialect();
    const customer = buildCustomerStatementPageQueries("store-a", { debts: [{ id: "d1" }], installments: [{ id: "i1" }] }, { ...range, page: 2 });
    const supplier = buildSupplierStatementPageQueries("store-a", { supplierId: "s1", ...range, page: 2 });
    for (const builder of [customer, supplier]) for (const query of Object.values(builder)) {
      const compiled = dialect.sqlToQuery(query);
      expect(compiled.sql).toMatch(/^(WITH|SELECT)/); expect(compiled.params).toContain("store-a");
      expect(compiled.sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|CALL|COMMIT)\b|;/);
    }
    for (const q of [customer.details, supplier.details]) {
      const text = dialect.sqlToQuery(q).sql;
      expect(text).toContain("LIMIT 201"); expect(text).toContain("OFFSET 400");
      expect(text).toContain("e.occurredAt ASC, e.sourceOrder ASC"); expect(text).toContain("e.id COLLATE utf8mb4_bin DESC");
      expect(text).toContain("PARTITION BY e.currency");
    }
  });
  const first = { entries: [{ id: "a" }], paging: { page: 0, nextPage: 1 as number | null, incomplete: false }, periodTotalsByCurrency: { IQD: { entryCount: 2 }, USD: { entryCount: 0 } } };
  it("rejects duplicate movement identities rather than dropping coverage", async () => {
    await expect(collectStatementPeriod(first, async () => ({ ...first, paging: { page: 1, nextPage: null, incomplete: false } }))).rejects.toThrow("STATEMENT_RESULT_INVALID");
  });
  it("rejects count gaps and terminal cap instead of emitting a complete export", async () => {
    await expect(collectStatementPeriod({ ...first, paging: { page: 0, nextPage: null, incomplete: false } }, vi.fn())).rejects.toThrow("STATEMENT_RESULT_INVALID");
    await expect(collectStatementPeriod({ ...first, paging: { page: 0, nextPage: null, incomplete: true } }, vi.fn())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
  it("rejects nonsequential next-page contracts before reading", async () => {
    const read = vi.fn();
    await expect(collectStatementPeriod({ ...first, paging: { ...first.paging, nextPage: 7 } }, read)).rejects.toThrow("STATEMENT_RESULT_INVALID");
    expect(read).not.toHaveBeenCalled();
  });
});
