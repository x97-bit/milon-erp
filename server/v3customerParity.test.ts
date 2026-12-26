import { describe, expect, it } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { buildCustomerStatement } from "./customerStatement";
import { buildCustomerStatementPageQueries } from "./customerStatementPerformance";

const period = { dateFrom: "2026-12-01", dateTo: "2026-12-31" };
const debt = { id: "d", currency: "IQD", totalAmount: "1000", paidAmount: "100", remainingAmount: "900", legacyOpeningTotalAmount: null };
const input = { debts: [debt], installments: [], debtHistory: [], debtCollections: [], installmentHistory: [], installmentCollections: [] };
const dialect = new MySqlDialect();

describe("v3 customer raw-history/legacy parity regression", () => {
  it("matches the exact 140-movement speed fixture without registered-total seeds", () => {
    const debts = [
      { ...debt, id: "debt-0", totalAmount: "70000", paidAmount: "3000", remainingAmount: "67000" },
      { ...debt, id: "debt-1", currency: "USD", totalAmount: "87.50", paidAmount: "10.25", remainingAmount: "77.25" },
    ];
    const debtHistory = Array.from({ length: 140 }, (_, index) => ({ id: `dh${index}`, debtId: `debt-${index % 2}`, type: "purchase", amount: index % 2 ? "1.25" : "1000", transactionDate: index >= 110 ? "2026-12-15" : `202${index % 6}-01-15` }));
    const debtCollections = [
      { payment: { id: "before", debtId: "debt-0", amount: "5000", paymentDate: "2019-12-31" } },
      { payment: { id: "recent", debtId: "debt-1", amount: "10.25", paymentDate: "2026-12-20" } },
      { payment: { id: "after", debtId: "debt-0", amount: "-2000", paymentDate: "2027-01-01" } },
    ];
    const reference = buildCustomerStatement({ ...input, debts, debtHistory, debtCollections, ...period });
    expect(reference.totalsByCurrency).toEqual({ IQD: { opening: 50000, closing: 65000, current: 67000 }, USD: { opening: 68.75, closing: 77.25, current: 77.25 } });
    expect(reference.entries).toHaveLength(31);
    expect(reference.warnings).toEqual([]);
    expect(reference.auditStatus).toBe("matched");
    const totals = dialect.sqlToQuery(buildCustomerStatementPageQueries("store-a", { debts, installments: [] }, period).totals);
    expect(totals.sql).toContain("a.marker IS NOT NULL OR NOT EXISTS (SELECT 1 FROM debt_transactions h");
    expect(totals.sql).not.toContain("a.rawHistory = 0");
  });

  it("scopes raw history presence to the parent and tenant independently of aggregate/date filters", () => {
    const queries = buildCustomerStatementPageQueries("store-a", { debts: [debt], installments: [] }, period);
    for (const query of [queries.totals, queries.details]) {
      const compiled = dialect.sqlToQuery(query);
      const presence = compiled.sql.match(/NOT EXISTS \((SELECT 1 FROM debt_transactions h[\s\S]*?h\.debt_id = a\.id)\)/)?.[1];
      expect(presence).toBeDefined();
      expect(presence).toContain("JOIN debts d ON d.id = h.debt_id");
      expect(presence).toContain("d.store_id = ? AND d.direction = 'receivable' AND d.id IN (?)");
      expect(presence).not.toMatch(/transaction_date|REGEXP|historyCount|rawHistory/);
      expect(compiled.params.filter(value => value === "store-a").length).toBeGreaterThan(1);
    }
  });

  it("does not invent an opening from malformed raw history", () => {
    const reference = buildCustomerStatement({ ...input, debtHistory: [{ id: "bad", debtId: "d", amount: "1000", transactionDate: "2026-02-30" }], ...period });
    expect(reference.totalsByCurrency.IQD).toEqual({ opening: 0, closing: 0, current: 0 });
    expect(reference.auditStatus).toBe("incomplete");
    expect(reference.warnings.some(row => row.code === "legacy_opening")).toBe(false);
  });

  it("retains genuinely history-free undated legacy opening rather than dating it from createdAt", () => {
    const reference = buildCustomerStatement({ ...input, debts: [{ ...debt, createdAt: new Date("2027-01-01T00:00:00Z") }], ...period });
    expect(reference.totalsByCurrency.IQD).toEqual({ opening: 1000, closing: 1000, current: 1000 });
    expect(reference.entries).toEqual([]);
    expect(reference.warnings.some(row => row.code === "legacy_opening" && row.amount === 1000)).toBe(true);
  });

  it("keeps explicit marker plus dated history, including future movements", () => {
    const reference = buildCustomerStatement({ ...input, debts: [{ ...debt, legacyOpeningTotalAmount: "800" }], debtHistory: [
      { id: "recent", debtId: "d", amount: "100", transactionDate: "2026-12-15", type: "purchase" },
      { id: "future", debtId: "d", amount: "100", transactionDate: "2027-01-01", type: "purchase" },
    ], ...period });
    expect(reference.totalsByCurrency.IQD).toEqual({ opening: 800, closing: 900, current: 1000 });
    expect(reference.entries).toHaveLength(1);
    expect(reference.entries[0].runningBalance).toBe(900);
  });

  it("derives installment registration from all valid history and its own start date", () => {
    const reference = buildCustomerStatement({ ...input, debts: [], installments: [{ id: "i", currency: "USD", totalPrice: "100", paidAmount: "0", remainingAmount: "100", startDate: "2020-01-01" }], installmentHistory: [
      { id: "recent", installmentId: "i", amount: "10", transactionDate: "2026-12-15", type: "adjustment" },
      { id: "future", installmentId: "i", amount: "20", transactionDate: "2027-01-01", type: "adjustment" },
      { id: "bad", installmentId: "i", amount: "999", transactionDate: "2026-02-30", type: "adjustment" },
    ], ...period });
    expect(reference.totalsByCurrency.USD).toEqual({ opening: 70, closing: 80, current: 100 });
    expect(reference.entries).toHaveLength(1);
  });
});
