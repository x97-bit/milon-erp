import { describe, expect, it } from "vitest";
import { buildCustomerStatement } from "./customerStatement";

const date = "2026-10-21";
const base = {
  debts: [{ id: "d", currency: "IQD", totalAmount: 60000 }],
  debtHistory: [{ id: "z", type: "purchase", debtId: "d", transactionDate: date, amount: 60000, createdAt: new Date(`${date}T08:00Z`) }],
  debtCollections: [{ payment: { id: "a", debtId: "d", paymentDate: date, amount: 20000, createdAt: `${date}T09:00Z` } }],
  installments: [], installmentCollections: [], installmentHistory: [],
};
describe("customer statement movement chronology", () => {
  it("uses the posting time, not lexicographic IDs, without exposing private sort keys", () => {
    const report = buildCustomerStatement(base);
    expect(report.entries.map(row => row.runningBalance)).toEqual([60000, 40000]);
    expect(report.entries[0]).not.toHaveProperty("createdAt");
    expect(report.totalsByCurrency.IQD.closing).toBe(40000);
  });
  it("does not reorder a genuinely earlier payment after a later charge", () => {
    const report = buildCustomerStatement({ ...base, debtCollections: [{ payment: { ...base.debtCollections[0].payment, createdAt: `${date}T07:00Z` } }] });
    expect(report.entries.map(row => row.runningBalance)).toEqual([-20000, 40000]);
  });
  it("orders a tied contract before its down payment and preserves per-currency closing balances", () => {
    const createdAt = new Date(`${date}T07:00Z`);
    const report = buildCustomerStatement({ ...base,
      installments: [{ id: "z", startDate: date, currency: "USD", totalPrice: 50.25, paidAmount: 10, createdAt }],
      installmentCollections: [{ payment: { id: "a", installmentId: "z", paymentDate: date, amount: 10, createdAt } }],
    });
    expect(report.entries.filter(row => row.currency === "USD").map(row => row.runningBalance)).toEqual([50.25, 40.25]);
    expect(report.totalsByCurrency).toMatchObject({ IQD: { current: 40000 }, USD: { current: 40.25 } });
  });
  it("keeps a reversal after the original receipt on a timestamp tie", () => {
    const payment = base.debtCollections[0].payment;
    const report = buildCustomerStatement({ ...base, debtCollections: [
      { payment: { ...payment, id: `dpay-reversal-${"f".repeat(40)}`, amount: -20000 } },
      { payment: { ...payment, id: "z" } },
    ] });
    expect(report.entries.map(row => row.runningBalance)).toEqual([60000, 40000, 60000]);
  });
});
