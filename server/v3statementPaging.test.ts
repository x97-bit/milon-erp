import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { buildCustomerStatementPageQueries, customerStatementAggregateAudit, readCustomerStatementPage } from "./customerStatementPerformance";
import { buildCustomerStatement } from "./customerStatement";
import { buildSupplierStatementPageQueries, readSupplierStatementPage } from "./supplierStatementPerformance";
import { buildSupplierPeriodReadModel, buildSupplierPurchaseStatement } from "./supplierReadModel";
const dialect = new MySqlDialect();
const compile = (query: any) => dialect.sqlToQuery(query);
const debt = { id: "d1", currency: "IQD", totalAmount: "1000", paidAmount: "100", remainingAmount: "900", legacyOpeningTotalAmount: null };
const aggregate = { ...debt, kind: "debt", rawHistory: 2, historyCount: 2, invalidHistory: 0, historySum: "1000", paymentCount: 1, invalidPayments: 0, paymentSum: "100" };
const range = { dateFrom: "2026-12-01", dateTo: "2026-12-31", page: 0 };
function audit(sources: any, aggregates: any[], evidence: any) {
 const actual = customerStatementAggregateAudit(sources, aggregates);
 const reference = buildCustomerStatement({ ...sources, debtHistory: [], debtCollections: [], installmentHistory: [], installmentCollections: [], ...evidence });
 expect(actual).toEqual({ warnings: reference.warnings, auditStatus: reference.auditStatus });
 return actual;
}
describe("v3 bounded statement SQL and execution contract", () => {
 it("binds tenant/parent IDs and dates, bounds details at 201, and aggregates independently", () => {
  const queries = buildCustomerStatementPageQueries("store-a", { debts: [debt], installments: [] }, { ...range, page: 2 });
  const details = compile(queries.details), totals = compile(queries.totals), auditQuery = compile(queries.audit);
  expect(details.sql).toContain("LIMIT 201 OFFSET 400");
  expect(details.sql).toContain("PARTITION BY e.currency");
  expect(details.sql).toContain("ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW");
  expect(details.sql).toContain("e.id COLLATE utf8mb4_bin DESC");
  expect(details.sql).toContain("WHERE e.date IS NOT NULL AND e.date >= ? AND e.date <= ? ORDER BY");
  expect(totals.sql).not.toContain("LIMIT");
  expect(auditQuery.sql).not.toContain("LIMIT");
  expect(details.params).toContain("store-a"); expect(details.params).toContain("d1");
  expect(details.params).toContain(range.dateFrom); expect(details.params).toContain(range.dateTo);
  expect(details.sql).not.toContain("store-a");
  expect(details.sql.length).toBeLessThan(14000);
  for (const parent of ["debts d", "installments i"]) expect(details.sql).toContain(parent);
  expect(details.sql).toContain("p.currency IN ('IQD', 'USD')");
 });
 it.each([{ dateFrom: "2026-02-30" }, { dateFrom: "2026-12-02", dateTo: "2026-12-01" }, { page: -1 }, { page: 5000 }])("rejects invalid paging/period before execution: %j", input => {
  expect(() => buildCustomerStatementPageQueries("store-a", { debts: [], installments: [] }, input)).toThrow();
 });
 it.each(["default", "", " store-a"])("rejects invalid store %s", store => {
  expect(() => buildCustomerStatementPageQueries(store, { debts: [], installments: [] }, range)).toThrow();
 });
 it("executes exactly three SQL reads, returns 200 rows, preserves opening/current and lookahead", async () => {
  const queryResults = [[aggregate], [{ currency: "IQD", opening: "800", closing: "900", current: "950", increases: "200", decreases: "100", entryCount: 250 }], Array.from({ length: 201 }, (_, index) => ({ id: `debt-h${index}`, sourceId: `h${index}`, referenceId: "d1", kind: "debt", sourceKind: "history", date: "2026-12-15", currency: "IQD", delta: "1", type: "purchase", description: "حركة دين", debit: "1", credit: "0", periodRunning: String(index + 1) }))];
  const execute = vi.fn(async () => [queryResults.shift(), []]);
  const result = await readCustomerStatementPage({ execute }, "store-a", { debts: [debt], installments: [] }, range);
  expect(execute).toHaveBeenCalledTimes(3);
  expect(result.entries).toHaveLength(200); expect(result.entries[199].runningBalance).toBe(1000);
  expect(result.totalsByCurrency.IQD).toEqual({ opening: 800, closing: 900, current: 950 });
  expect(result.periodTotalsByCurrency.IQD).toEqual({ increases: 200, decreases: 100, entryCount: 250 });
  expect(result.paging.nextPage).toBe(1); expect(result.auditStatus).toBe("matched");
 });
 it("keeps page-2 running balance and decimal currencies isolated, including debt reversal description", async () => {
  const usdDebt = { ...debt, id: "u", currency: "USD", totalAmount: "0.30", paidAmount: "-0.10", remainingAmount: "0.40" };
  const id = "dpay-reversal-" + "a".repeat(40);
  const results = [[{ ...aggregate, ...usdDebt, kind: "debt", rawHistory: 1, historyCount: 1, historySum: "0.30", paymentSum: "-0.10" }], [{ currency: "USD", opening: "0.30", closing: "0.40", current: "0.40", increases: "0.10", decreases: "0", entryCount: 201 }], [{ id: "debt-payment-" + id, sourceId: id, referenceId: "u", kind: "debt", sourceKind: "payment", currency: "USD", date: "2026-12-15", delta: "0.10", debit: "0.10", credit: "0", periodRunning: "0.10", notes: JSON.stringify({ version: 1, kind: "debt_payment_reversal", reason: "تصحيح", originalPaymentId: "old" }) }]];
  const result = await readCustomerStatementPage({ execute: async () => [results.shift(), []] }, "store-a", { debts: [usdDebt], installments: [] }, { ...range, page: 1 });
  expect(result.entries[0]).toMatchObject({ runningBalance: 0.4, type: "debt_payment_reversal", description: "عكس دفعة دين · تصحيح" });
  expect(result.totalsByCurrency.IQD.current).toBe(0); expect(result.paging.nextPage).toBeNull();
 });
 it("rejects over-returned DB rows instead of quietly truncating a broken query", async () => {
  const results = [[aggregate], [], Array.from({ length: 202 }, () => ({}))];
  await expect(readCustomerStatementPage({ execute: async () => [results.shift(), []] }, "store-a", { debts: [debt], installments: [] }, range)).rejects.toThrow("STATEMENT_RESULT_INVALID");
 });
 it("reports a terminal page cap as incomplete, never complete", async () => {
  const rows = Array.from({ length: 201 }, (_, index) => ({ id: `debt-${index}`, referenceId: "d1", kind: "debt", sourceKind: "history", date: "2026-12-15", currency: "IQD", delta: "0", type: "purchase", description: "حركة", debit: "0", credit: "0", periodRunning: "0" }));
  const results = [[aggregate], [], rows];
  const result = await readCustomerStatementPage({ execute: async () => [results.shift(), []] }, "store-a", { debts: [debt], installments: [] }, { ...range, page: 4999 });
  expect(result.paging).toMatchObject({ nextPage: null, incomplete: true });
 });
 it("supplier uses exactly two reads and independent period totals including reversals", async () => {
  const query = buildSupplierStatementPageQueries("store-a", { supplierId: "s1", ...range });
  expect(compile(query.details).sql).toContain("LIMIT 201"); expect(compile(query.totals).sql).toContain("e.type = 'payment_reversal'");
  const results = [[{ currency: "USD", opening: "0.10", closing: "0.30", current: "0.40", valuationIQD: "1000", increases: "0.20", decreases: "0", entryCount: 1, purchaseQuantity: 1, purchases: "0.20", payments: "0", reversals: "0" }], [{ id: "purchase-p1", referenceId: "p1", date: "2026-12-15", currency: "USD", type: "purchase", description: "شراء", debit: "0.20", credit: "0", quantity: 1, valuationIQD: "1000", periodRunning: "0.20" }]];
  const execute = vi.fn(async () => [results.shift(), []]);
  const result = await readSupplierStatementPage({ execute }, "store-a", { supplierId: "s1", ...range }, { IQD: 0, USD: 0.1, proofId: "proof" });
  expect(execute).toHaveBeenCalledTimes(2); expect(result.entries[0].runningBalance).toBe(0.4);
  expect(result.periodTotalsByCurrency.USD.purchases).toBe(0.2); expect(result.openingProofId).toBe("proof");
 });
});
describe("v3 customer audit aggregate parity with existing reference", () => {
 const validHistory = [{ id: "h1", debtId: "d1", transactionDate: "2020-01-01", amount: "800", type: "purchase" }, { id: "h2", debtId: "d1", transactionDate: "2026-12-15", amount: "200", type: "purchase" }];
 const receipt = { payment: { id: "pay", debtId: "d1", paymentDate: "2026-12-20", amount: "100" } };
 it("retains matching evidence and signed registered paid/total/remaining gaps", () => {
  for (const changes of [{}, { paidAmount: "120" }, { totalAmount: "1100" }, { remainingAmount: "850" }]) audit({ debts: [{ ...debt, ...changes }], installments: [] }, [aggregate], { debtHistory: validHistory, debtCollections: [receipt] });
 });
 it("retains legacy undated opening and first-history marker without invented payment", () => {
  const legacy = { ...debt, legacyOpeningTotalAmount: null };
  audit({ debts: [legacy], installments: [] }, [{ ...aggregate, rawHistory: 0, historyCount: 0, historySum: "0" }], { debtCollections: [receipt] });
  const marked = { ...debt, legacyOpeningTotalAmount: "800" };
  audit({ debts: [marked], installments: [] }, [{ ...aggregate, rawHistory: 1, historyCount: 1, historySum: "200" }], { debtHistory: [validHistory[1]], debtCollections: [receipt] });
 });
 it("does not reinterpret malformed raw history as legacy, retains excluded evidence warnings", () => {
  audit({ debts: [debt], installments: [] }, [{ ...aggregate, rawHistory: 1, historyCount: 0, historySum: "0", invalidHistory: 1 }], { debtHistory: [{ ...validHistory[0], transactionDate: "2026-02-30" }], debtCollections: [receipt] });
 });
 it("preserves missing receipts warning without manufacturing a payment", () => {
  audit({ debts: [debt], installments: [] }, [{ ...aggregate, paymentCount: 0, paymentSum: "0" }], { debtHistory: validHistory });
 });
 it("preserves installment registration derived from all adjustments, negative registration and date failure", () => {
  for (const [totalPrice, startDate] of [["1000", "2020-01-01"], ["10", "2020-01-01"], ["1000", "2026-02-30"]]) {
   const installment = { id: "i1", currency: "USD", totalPrice, paidAmount: "100", remainingAmount: String(Number(totalPrice) - 100), startDate };
   audit({ debts: [], installments: [installment] }, [{ id: "i1", kind: "installment", rawHistory: 1, historyCount: 1, historySum: "200", invalidHistory: 0, paymentCount: 1, paymentSum: "100", invalidPayments: 0 }], { installmentHistory: [{ id: "a1", installmentId: "i1", amount: "200", transactionDate: "2026-12-15" }], installmentCollections: [{ payment: { id: "p1", installmentId: "i1", amount: "100", paymentDate: "2026-12-20" } }] });
  }
 });
 it("bounds malformed-history audit projections even with 100000 invalid dates", () => {
  const result = customerStatementAggregateAudit({ debts: [debt], installments: [] }, [{ ...aggregate, invalidHistory: 100000 }]);
  expect(result.auditStatus).toBe("incomplete"); expect(result.warnings.length).toBeLessThan(8);
  expect(result.warnings.some(row => row.message.includes("100000"))).toBe(true);
 });
 it("rejects missing or unexpected aggregate parents", () => {
  expect(() => customerStatementAggregateAudit({ debts: [debt], installments: [] }, [])).toThrow("STATEMENT_RESULT_INVALID");
  expect(() => customerStatementAggregateAudit({ debts: [debt], installments: [] }, [{ ...aggregate, id: "foreign" }])).toThrow("STATEMENT_RESULT_INVALID");
 });
 it("supplier compatibility preserves timeline, metadata and financial fields", () => {
  const supplier = { id: "s1", balanceUSD: "1", balanceIQD: "700" };
  const purchases = [{ id: "p1", purchaseDate: "2026-12-15", name: "جهاز", purchaseCurrency: "IQD", priceOriginal: "1000", quantity: 1 }];
  const payment = { id: "pay", paymentDate: "2026-12-20", paymentCurrency: "IQD", amountOriginal: "300", cashTransactionId: "cash1" };
  const reference = buildSupplierPurchaseStatement({ supplier, purchases, payments: [payment], reversals: [] });
  const statement: any = { entries: reference.entries, totalsByCurrency: reference.totalsByCurrency, valuation: reference.valuation, openingProofId: null, openingBalance: reference.openingBalance, closingBalance: reference.closingBalance, currentBalance: reference.currentBalance, periodTotalsByCurrency: {}, paging: { page: 0, pageSize: 200, nextPage: null, incomplete: false } };
  const result = buildSupplierPeriodReadModel(supplier, statement, [payment], []);
  expect(result.timeline).toEqual(reference.timeline); expect(result.summary).toEqual(reference.summary); expect(result.reconciliation).toEqual(reference.reconciliation);
 });
});
