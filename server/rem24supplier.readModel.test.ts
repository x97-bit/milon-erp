import { describe, expect, it } from "vitest";
import { buildSupplierPurchaseStatement, supplierPaymentHistory } from "./supplierReadModel";
import { buildSupplierStatement } from "./supplierStatement";
import { supplierPaymentTotals } from "../client/src/lib/supplierPaymentHistory";
const day = "2026-12-10";
const purchases = [{ id: "p", name: "synthetic", purchaseDate: day, purchaseCurrency: "IQD", priceOriginal: "100", quantity: 1, createdAt: "2026-12-10T10:00:00Z" }];
const payments = [{ id: "a", paymentDate: day, paymentCurrency: "IQD", amountOriginal: "40", cashTransactionId: "cash-a", createdAt: "2026-12-10T09:00:00Z" }];
const reversal = { id: "r", sourceId: "a", reversalDate: "2026-12-11", reason: "synthetic error", createdAt: "2026-12-11T09:00:00Z" };
describe("one supplier event projection", () => {
  it.each([150, 30, -20])("exposes stored %s mismatch rather than inventing an opening component", stored => {
    const args = { purchases, payments, reversals: [], supplier: { balanceIQD: stored, balanceUSD: 0 } };
    const actual = buildSupplierPurchaseStatement(args); const canonical = buildSupplierStatement(args);
    expect(actual.entries).toEqual(canonical.entries); expect(actual.totalsByCurrency).toEqual(canonical.totalsByCurrency);
    expect(actual.summary.openingBalanceIQD).toBe(0); expect(actual.summary.closingBalanceIQD).toBe(60); expect(actual.summary.currentBalanceIQD).toBe(60);
    expect(actual.reconciliation.IQD).toEqual({ stored, rebuilt: 60, difference: stored - 60 });
    expect(actual.timeline.map(row => row.runningBalanceIQD)).toEqual([-40, 60]);
  });
  it("keeps a later reversal outside the selected period and exposes current status without losing original cash link", () => {
    const actual = buildSupplierPurchaseStatement({ purchases, payments, reversals: [{ reversal, payment: payments[0] }], supplier: { balanceIQD: 100 }, dateFrom: day, dateTo: day });
    expect(actual.summary.closingBalanceIQD).toBe(60); expect(actual.summary.currentBalanceIQD).toBe(100);
    expect(actual.summary.netPaidIQD).toBe(40); expect(actual.summary.totalReversedIQD).toBe(0);
    expect(actual.timeline[0]).toMatchObject({ referenceId: "a", cashTransactionId: "cash-a", reversal: { id: "r" } });
    const later = buildSupplierPurchaseStatement({ purchases, payments, reversals: [{ reversal, payment: payments[0] }], supplier: { balanceIQD: 100 }, dateFrom: "2026-12-11", dateTo: "2026-12-11" });
    expect(later.summary.openingBalanceIQD).toBe(60); expect(later.summary.closingBalanceIQD).toBe(100); expect(later.summary.netPaidIQD).toBe(-40);
  });
  it("keeps mixed currencies separate including USD cents and informational IQD valuation", () => {
    const actual = buildSupplierPurchaseStatement({ purchases: [...purchases, { ...purchases[0], id: "usd", purchaseCurrency: "USD", priceOriginal: "1.15", quantity: 3, priceIQD: 1725 }], payments: [], reversals: [], supplier: { balanceIQD: 100, balanceUSD: "3.45" } });
    expect(actual.summary.closingBalanceUSD).toBe(3.45); expect(actual.summary.closingBalanceIQD).toBe(100);
    expect(actual.valuation.usdPurchasesRecordedIQD).toBe(5175); expect(actual.reconciliation.USD.difference).toBe(0);
  });
  it.each([null, "invalid", "2026-12-10"])("uses canonical deterministic fallback for missing/invalid createdAt %s", createdAt => {
    const args = { purchases: purchases.map(row => ({ ...row, createdAt })), payments: payments.map(row => ({ ...row, createdAt })), reversals: [], supplier: {} };
    const actual = buildSupplierPurchaseStatement(args); expect(actual.entries).toEqual(buildSupplierStatement(args).entries);
    expect(actual.timeline.map(row => row.type)).toEqual(["purchase", "payment"]);
  });
});
describe("supplier payment history is original/reversed/net, not supplier-preference arithmetic", () => {
  it("keeps original payment rows and links reversal while separating both currencies", () => {
    const input = [payments[0], { id: "usd", paymentCurrency: "USD", amountOriginal: "1.15" }, { id: "usd2", paymentCurrency: "USD", amountOriginal: "2.30" }];
    const history = supplierPaymentHistory(input, [reversal]);
    expect(history).toHaveLength(3); expect(history[0].status).toBe("reversed"); expect(history[0].reversal).toEqual(reversal); expect(history[1].status).toBe("active");
    expect(supplierPaymentTotals(history)).toEqual({ IQD: { original: 40, reversed: 40, net: 0 }, USD: { original: 3.45, reversed: 0, net: 3.45 } });
    expect(input[0]).not.toHaveProperty("reversal");
  });
});
