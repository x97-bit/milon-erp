import { describe, expect, it } from "vitest";
import {
  DEBT_DIRECTION_LABELS,
  debtPaymentMoneyType,
  normalizeDebtDirection,
  summarizeDebts,
} from "../shared/debtDirection";
import { buildDailyMoneyReport, moneyCategoryFor, moneyTypeLabel, DEFERRED_KIND_LABELS, type DailyMoneyInput } from "../shared/dailyMoney";

describe("debt direction (لنا / علينا)", () => {
  it("treats rows without a direction as debts owed to the store", () => {
    expect(normalizeDebtDirection(undefined)).toBe("receivable");
    expect(normalizeDebtDirection(null)).toBe("receivable");
    expect(normalizeDebtDirection("anything")).toBe("receivable");
    expect(normalizeDebtDirection("payable")).toBe("payable");
  });

  it("collecting brings money in, repaying takes it out", () => {
    expect(debtPaymentMoneyType("receivable")).toBe("debt_collection");
    expect(debtPaymentMoneyType("payable")).toBe("debt_repayment");
    expect(DEBT_DIRECTION_LABELS.receivable.short).toBe("لنا");
    expect(DEBT_DIRECTION_LABELS.payable.short).toBe("علينا");
  });

  it("sums each direction and currency separately and nets لنا − علينا per currency", () => {
    const summary = summarizeDebts([
      { direction: "receivable", currency: "IQD", status: "active", totalAmount: "450000.00", paidAmount: "50000.00", remainingAmount: "400000.00" },
      { direction: null, currency: "IQD", status: "paid", totalAmount: "0.10", paidAmount: "0.10", remainingAmount: "0.00" },
      { direction: "receivable", currency: "USD", status: "active", totalAmount: "100.25", paidAmount: "0", remainingAmount: "100.25" },
      { direction: "payable", currency: "IQD", status: "active", totalAmount: "600000.00", paidAmount: "100000.00", remainingAmount: "500000.00" },
      { direction: "payable", currency: "USD", status: "active", totalAmount: "40.10", paidAmount: "0.20", remainingAmount: "39.90" },
    ]);
    expect(summary.receivable).toMatchObject({ count: 3, active: 2, paid: 1, remainingIQD: 400000, remainingUSD: 100.25, totalIQD: 450000.1 });
    expect(summary.payable).toMatchObject({ count: 2, active: 2, paid: 0, remainingIQD: 500000, paidIQD: 100000, remainingUSD: 39.9 });
    // We owe 100,000 IQD more than we are owed, but are owed 60.35 USD net.
    expect(summary.netIQD).toBe(-100000);
    expect(summary.netUSD).toBe(60.35);
  });

  it("returns zeros for an empty store", () => {
    const summary = summarizeDebts([]);
    expect(summary.netIQD).toBe(0);
    expect(summary.payable.count).toBe(0);
    expect(summary.receivable.remainingUSD).toBe(0);
  });
});

describe("daily money report with debts we owe", () => {
  const DAY = "2026-10-21";
  const base: DailyMoneyInput = {
    date: DAY,
    today: DAY,
    generatedAt: "2026-10-21T10:00:00.000Z",
    storeName: "متجر اختبار",
    tillDay: [],
    journalDay: [],
    journalForTill: [],
    tillForJournal: [],
    sources: {},
    sessions: [],
    sessionTotals: [],
    names: { "u:owner": "صاحب المتجر" },
    deferred: [],
    truncated: { till: false, journal: false },
  };

  it("classifies a repayment as its own outgoing category", () => {
    expect(moneyCategoryFor("debt_repayment")).toBe("debtRepayments");
    expect(moneyCategoryFor("debt_collection")).not.toBe("debtRepayments");
    expect(moneyTypeLabel("debt_repayment")).toBe("سداد دين علينا");
    expect(DEFERRED_KIND_LABELS.manual_payable).toBe("دين علينا جديد");
  });

  it("counts a cash repayment as money out of the till, once", () => {
    const report = buildDailyMoneyReport({
      ...base,
      tillDay: [{
        id: "ct-r", sessionId: "s-1", userId: "owner", employeeId: null, transactionType: "debt_repayment", direction: "out",
        amountIQD: 125000, amountUSD: 0, currency: "IQD", referenceType: "debt_payment", referenceId: "dp-r",
        description: "سداد دين علينا إلى محل الأمين", notes: null, createdAt: "2026-10-21T08:00:00.000Z",
      }],
      journalForTill: [{
        id: "je-r", userId: "owner", employeeId: null, sequenceNumber: 9, entryDate: DAY, entryType: "debt_repayment",
        description: "سداد دين علينا", debitAmountIQD: 0, creditAmountIQD: 125000, debitAmountUSD: 0, creditAmountUSD: 0,
        referenceType: "debt_payment", referenceId: "dp-r", relatedParty: "محل الأمين", createdAt: "2026-10-21T08:00:00.000Z",
      }],
    } as DailyMoneyInput);
    expect(report.totals.cash.outIQD).toBe(125000);
    expect(report.totals.cash.inIQD).toBe(0);
    expect(report.movements).toHaveLength(1);
    expect(report.byCategory.find((c) => c.category === "debtRepayments" && c.direction === "out")?.amountIQD).toBe(125000);
  });
});
