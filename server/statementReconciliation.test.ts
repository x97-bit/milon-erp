import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildCustomerStatement } from "./customerStatement";
import { calculateFinancialStatement } from "../shared/financialStatementCalculations";

type Input = Parameters<typeof buildCustomerStatement>[0];
const empty: Input = { debts: [], installments: [], debtHistory: [], debtCollections: [], installmentHistory: [], installmentCollections: [] };
const debt = (id = "d", extra: any = {}) => ({ id, currency: "USD", totalAmount: "100.50", paidAmount: "20.25", remainingAmount: "80.25", ...extra });
const charge = (id = "h", extra: any = {}) => ({ id, debtId: "d", type: "purchase", transactionDate: "2026-12-01", amount: "100.50", ...extra });
const receipt = (id = "p", extra: any = {}) => ({ payment: { id, debtId: "d", paymentDate: "2026-12-02", amount: "20.25", ...extra } });
const complete = (extra: Partial<Input> = {}): Input => ({ ...empty, debts: [debt()], debtHistory: [charge()], debtCollections: [receipt()], ...extra });

function singleDebt(extra: any = {}) {
  return calculateFinancialStatement({
    kind: "debt", id: "d", title: "", storeName: "", storePhone: null, storeAddress: null,
    partyName: "", partyPhone: null, description: null, direction: "receivable", currency: "USD",
    status: "active", issuedAt: "", registeredTotal: "100.50", registeredPaid: "20.25", currentBalance: "80.25",
    period: {}, schedule: null, reconcileRegisteredTotalWithTotalChanges: true, reconcileRegisteredPaidWithPayments: true,
    movements: [
      { id: "h", date: "2026-12-01", amount: "100.50", description: "", kind: "totalChange" },
      { id: "p", date: "2026-12-02", amount: "-20.25", description: "", kind: "payment" },
    ], ...extra,
  });
}

describe("shared customer statement reconciliation", () => {
  it("matches complete debt evidence with single-debt precision and period semantics", () => {
    const period = { dateFrom: "2026-12-02", dateTo: "2026-12-02" };
    const customer = buildCustomerStatement(complete(period));
    const single = singleDebt({ period });
    expect(customer.auditStatus).toBe("matched");
    expect(customer.warnings).toEqual([]);
    expect(customer.totalsByCurrency.USD).toEqual({ opening: single.openingBalance, closing: single.closingBalance, current: single.currentBalance });
    expect(customer.entries.map(row => row.runningBalance)).toEqual(single.rows.map(row => row.balance));
    expect(customer.currentBalance).toBe(0);
  });

  it("confirms per-record mismatches rather than allowing one debt to cancel another", () => {
    const report = buildCustomerStatement(complete({
      debts: [debt("d", { remainingAmount: "70.25" }), debt("other", { remainingAmount: "90.25" })],
      debtHistory: [charge(), charge("other-h", { debtId: "other" })],
      debtCollections: [receipt(), receipt("other-p", { debtId: "other" })],
    }));
    expect(report.auditStatus).toBe("review");
    expect(report.warnings.filter(row => row.code === "remaining_evidence_mismatch").map(row => row.referenceId)).toEqual(["d", "other"]);
    expect(report.totalsByCurrency.USD.current).toBe(160.5);
    expect(report.entries).toHaveLength(4);
  });

  it("checks both registered total and paid evidence without adding balancing rows", () => {
    const report = buildCustomerStatement(complete({ debts: [debt("d", { totalAmount: "110.50", paidAmount: "30.25" })] }));
    expect(report.auditStatus).toBe("review");
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "registered_total_evidence_mismatch", amount: 10 }),
      expect.objectContaining({ code: "debt_paid_evidence_mismatch", amount: 10 }),
    ]));
    expect(report.entries).toHaveLength(2);
    expect(report.totalsByCurrency.USD.current).toBe(80.25);
    expect(singleDebt({ registeredTotal: "110.50", registeredPaid: "30.25" }).warnings).toHaveLength(2);
  });

  it("fails closed when paid or remaining record fields are absent", () => {
    for (const field of ["paidAmount", "remainingAmount", "totalAmount"]) {
      const report = buildCustomerStatement(complete({ debts: [debt("d", { [field]: undefined })] }));
      expect(report.auditStatus).toBe("incomplete");
      expect(report.warnings).toContainEqual(expect.objectContaining({ code: "incomplete_evidence", referenceId: "d" }));
    }
  });

  it("reports missing paid receipts as incomplete instead of inventing a receipt", () => {
    const report = buildCustomerStatement(complete({ debtCollections: [] }));
    expect(report.auditStatus).toBe("incomplete");
    expect(report.entries).toHaveLength(1);
    expect(report.totalsByCurrency.USD.current).toBe(100.5);
  });

  it("keeps captured legacy openings after later changes", () => {
    const report = buildCustomerStatement(complete({
      debts: [debt("d", { totalAmount: "150.50", remainingAmount: "130.25", legacyOpeningTotalAmount: "100.50" })],
      debtHistory: [charge("addition", { amount: "50" })],
    }));
    expect(report.auditStatus).toBe("legacy");
    expect(report.totalsByCurrency.USD).toEqual({ opening: 100.5, closing: 130.25, current: 130.25 });
    expect(report.warnings).toEqual([expect.objectContaining({ code: "legacy_opening", amount: 100.5 })]);
    expect(report.entries).toHaveLength(2);
  });

  it("uses unmarked no-history total only as an undated legacy opening", () => {
    const report = buildCustomerStatement(complete({ debtHistory: [] }));
    expect(report.auditStatus).toBe("legacy");
    expect(report.entries.map(row => row.type)).toEqual(["debt_payment"]);
    expect(report.totalsByCurrency.USD.opening).toBe(100.5);
  });

  it("does not hide a confirmed discrepancy behind the legacy classification", () => {
    const report = buildCustomerStatement(complete({ debtHistory: [], debts: [debt("d", { remainingAmount: "70" })] }));
    expect(report.auditStatus).toBe("review");
    expect(report.warnings).toContainEqual(expect.objectContaining({ code: "legacy_opening" }));
    expect(report.warnings).toContainEqual(expect.objectContaining({ code: "remaining_evidence_mismatch" }));
  });

  it.each(["2026-02-30", "2026-12-01T00:00Z"])("excludes bad evidence dates %s and never turns them into legacy", date => {
    const report = buildCustomerStatement(complete({ debtHistory: [charge("bad", { transactionDate: date })] }));
    expect(report.auditStatus).toBe("incomplete");
    expect(report.entries).toHaveLength(1);
    expect(report.warnings.some(row => row.code === "legacy_opening")).toBe(false);
  });

  it.each(["NaN", "1.234", Infinity, undefined])("excludes invalid source amount %s", amount => {
    const report = buildCustomerStatement(complete({ debtCollections: [receipt("bad", { amount })] }));
    expect(report.auditStatus).toBe("incomplete");
    expect(report.entries).toHaveLength(1);
    expect(report.totalsByCurrency.USD.current).toBe(100.5);
  });

  it("reports duplicate history identifiers as ambiguous without arbitrary selection", () => {
    const report = buildCustomerStatement(complete({ debtHistory: [charge(), charge("h", { amount: "999" })] }));
    expect(report.auditStatus).toBe("review");
    expect(report.warnings).toContainEqual(expect.objectContaining({ code: "ambiguous_duplicate", referenceId: "d" }));
    expect(report.entries).toHaveLength(1);
    expect(report.warnings.some(row => row.code === "registered_total_evidence_mismatch")).toBe(false);
  });

  it("distinguishes ambiguous duplicate receipts from wholly missing receipts", () => {
    const report = buildCustomerStatement(complete({ debtCollections: [receipt(), receipt()] }));
    expect(report.auditStatus).toBe("review");
    expect(report.entries).toHaveLength(1);
    expect(report.warnings).toContainEqual(expect.objectContaining({ code: "ambiguous_duplicate", currency: "USD" }));
    expect(report.warnings.some(row => row.code === "incomplete_evidence")).toBe(false);
  });

  it("does not normalize an unsupported currency into an apparently matched IQD account", () => {
    const report = buildCustomerStatement(complete({ debts: [debt("d", { currency: "EUR" })] }));
    expect(report.auditStatus).toBe("incomplete");
    expect(report.entries).toEqual([]);
    expect(report.totalsByCurrency.IQD.current).toBe(0);
  });

  it("keeps a legacy warning but fails closed when its payment evidence is missing", () => {
    const report = buildCustomerStatement(complete({ debtHistory: [], debtCollections: [] }));
    expect(report.auditStatus).toBe("incomplete");
    expect(report.warnings).toContainEqual(expect.objectContaining({ code: "legacy_opening", amount: 100.5 }));
    expect(report.entries).toEqual([]);
    expect(report.totalsByCurrency.USD.current).toBe(100.5);
  });

  it("checks mismatches outside the visible period and keeps full-history current", () => {
    const report = buildCustomerStatement(complete({ dateTo: "2026-12-01", debts: [debt("d", { remainingAmount: "70" })] }));
    expect(report.auditStatus).toBe("review");
    expect(report.entries).toHaveLength(1);
    expect(report.totalsByCurrency.USD).toEqual({ opening: 0, closing: 100.5, current: 80.25 });
  });

  it("does not confuse equal legitimate receipts with duplicate source IDs", () => {
    const report = buildCustomerStatement(complete({
      debts: [debt("d", { paidAmount: "40.50", remainingAmount: "60" })],
      debtCollections: [receipt(), receipt("second")],
    }));
    expect(report.auditStatus).toBe("matched");
    expect(report.entries).toHaveLength(3);
  });

  it("rejects orphan and conflicting currency evidence without mixing IQD and USD", () => {
    const report = buildCustomerStatement(complete({ debtCollections: [
      receipt("orphan", { debtId: "foreign" }),
      { ...receipt("wrong"), debt: { id: "d", currency: "IQD" } },
    ] }));
    expect(report.auditStatus).toBe("incomplete");
    expect(report.entries).toHaveLength(1);
    expect(report.totalsByCurrency.IQD.current).toBe(0);
    expect(report.totalsByCurrency.USD.current).toBe(100.5);
  });

  it("keeps exact cents separately in both currencies, including fractional historical IQD", () => {
    const report = buildCustomerStatement({ ...empty,
      debts: [debt("d", { currency: "IQD", totalAmount: "0.30", paidAmount: "0", remainingAmount: "0.30" }), debt("usd", { totalAmount: "0.30", paidAmount: "0", remainingAmount: "0.30" })],
      debtHistory: [charge("a", { amount: "0.10" }), charge("b", { amount: "0.20" }), charge("c", { debtId: "usd", amount: "0.30" })],
    });
    expect(report.auditStatus).toBe("matched");
    expect(report.totalsByCurrency.IQD.current).toBe(0.3);
    expect(report.totalsByCurrency.USD.current).toBe(0.3);
  });

  it("retains payment reversal debits and replacement credits with signed evidence", () => {
    const reversalId = `dpay-reversal-${"a".repeat(40)}`;
    const report = buildCustomerStatement(complete({ debtCollections: [
      receipt(), receipt(reversalId, { amount: "-20.25", paymentDate: "2026-12-03" }),
      receipt(`dpay-replacement-${"b".repeat(40)}`, { paymentDate: "2026-12-04" }),
    ] }));
    expect(report.auditStatus).toBe("matched");
    expect(report.entries.find(row => row.id === `debt-payment-${reversalId}`)).toMatchObject({ type: "debt_payment_reversal", debit: 20.25, credit: 0 });
    expect(report.totalsByCurrency.USD.current).toBe(80.25);
  });

  it("reconciles installment registration, returns and persisted month-zero exactly once", () => {
    const report = buildCustomerStatement({ ...empty,
      installments: [{ id: "i", currency: "USD", totalPrice: "90.50", paidAmount: "20.25", remainingAmount: "70.25", downPayment: "20.25", startDate: "2026-12-01" }],
      installmentHistory: [{ id: "return", installmentId: "i", transactionDate: "2026-12-03", type: "return", amount: "-10" }],
      installmentCollections: [{ payment: { id: "zero", installmentId: "i", paymentDate: "2026-12-01", amount: "20.25", monthNumber: 0 } }],
    });
    expect(report.auditStatus).toBe("matched");
    expect(report.warnings).toEqual([]);
    expect(report.entries.map(row => [row.type, row.debit, row.credit])).toEqual([
      ["installment_opened", 100.5, 0], ["installment_payment", 0, 20.25], ["return", 0, 10],
    ]);
    expect(report.totalsByCurrency.USD.current).toBe(70.25);
  });

  it("maintains the established installment warning fields without balancing payments", () => {
    const report = buildCustomerStatement({ ...empty,
      installments: [{ id: "i", currency: "USD", totalPrice: "100", paidAmount: "30", remainingAmount: "70", startDate: "2026-12-01" }],
      installmentCollections: [{ payment: { id: "p", installmentId: "i", paymentDate: "2026-12-02", amount: "20" } }],
    });
    expect(report.auditStatus).toBe("review");
    expect(report.warnings).toContainEqual(expect.objectContaining({ code: "installment_paid_evidence_mismatch", currency: "USD", amount: 10, referenceId: "i", message: expect.any(String) }));
    expect(report.entries).toHaveLength(2);
    expect(report.totalsByCurrency.USD.current).toBe(80);
  });

  it("fails closed for an invalid or negative derived registration without synthesizing one", () => {
    for (const startDate of ["2026-02-30", "2026-12-01"]) {
      const report = buildCustomerStatement({ ...empty,
        installments: [{ id: "i", currency: "USD", totalPrice: "10", paidAmount: "0", remainingAmount: "10", startDate }],
        installmentHistory: [{ id: "change", installmentId: "i", type: "adjustment", transactionDate: "2026-12-03", amount: "20" }],
      });
      expect(report.auditStatus).toBe("incomplete");
      expect(report.entries.some(row => row.type === "installment_opened")).toBe(false);
    }
  });

  it.each([
    { dateFrom: "2026-02-30" }, { dateTo: "2026-2-01" }, { dateFrom: "2026-12-03", dateTo: "2026-12-01" },
  ])("rejects invalid statement periods before calculating %j", period => {
    expect(() => buildCustomerStatement(complete(period))).toThrow();
  });

  it("pins the customer router snapshot, required record fields and identity-only scoping", () => {
    const router = readFileSync(new URL("./accountingRouter.ts", import.meta.url), "utf8");
    const block = router.slice(router.indexOf("    customer: protectedProcedure", router.indexOf("  statements: router({")), router.indexOf("    supplier: protectedProcedure", router.indexOf("  statements: router({")));
    expect(block).toContain('isolationLevel: "repeatable read", accessMode: "read only"');
    expect(block).not.toContain("withConsistentSnapshot");
    expect(block).toContain("paidAmount: debts.paidAmount, remainingAmount: debts.remainingAmount");
    expect(block).toContain("loadIdentityStatementInstallments(storeId, input.customerProfileId, customerName, reader)");
    expect(block).toContain("isCanonicalFinancialDate(value)");
    expect(block).toContain("value.dateFrom > value.dateTo");
    expect(block).not.toContain("customerPhone");
    const directory = readFileSync(new URL("./customerStatementDirectory.ts", import.meta.url), "utf8");
    const helper = directory.slice(directory.indexOf("export async function loadIdentityStatementInstallments"),directory.indexOf("/** Five"));
    expect(helper).toContain("await reader.select(");
    expect(helper).toContain("installmentStatementProfile(row) === (customerProfileId ?? null)");
  });
});
