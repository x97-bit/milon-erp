import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildDailyMoneyReport,
  moneyTypeLabel,
  sourceKey,
  type DailyMoneyInput,
  type JournalRowInput,
  type TillRowInput,
} from "../shared/dailyMoney";
import { buildCustomerStatement } from "./customerStatement";

// Pure builders and read-only client checks: no router, database or browser.
const DAY = "2026-12-16";
const REVERSAL_ID = `dpay-reversal-${"a".repeat(40)}`;

function journal(overrides: Partial<JournalRowInput> = {}): JournalRowInput {
  return {
    id: "journal-reversal",
    userId: "test-owner",
    sequenceNumber: 1,
    entryDate: DAY,
    entryType: "debt_collection_reversal",
    description: "عكس تحصيل دين",
    debitAmountIQD: 0,
    creditAmountIQD: 25000,
    debitAmountUSD: 0,
    creditAmountUSD: 0,
    referenceType: "debt_payment",
    referenceId: REVERSAL_ID,
    createdAt: `${DAY}T07:00:00.000Z`,
    ...overrides,
  };
}

function daily(overrides: Partial<DailyMoneyInput> = {}): DailyMoneyInput {
  return {
    date: DAY,
    today: DAY,
    generatedAt: `${DAY}T08:00:00.000Z`,
    storeName: "متجر اختبار",
    tillDay: [],
    journalDay: [],
    journalForTill: [],
    tillForJournal: [],
    sources: {},
    sessions: [],
    sessionTotals: [],
    names: {},
    deferred: [],
    truncated: { till: false, journal: false },
    ...overrides,
  };
}

function statement(overrides: Partial<Parameters<typeof buildCustomerStatement>[0]> = {}) {
  return buildCustomerStatement({
    debts: [{ id: "debt-iqd", currency: "IQD", totalAmount: "100000" }],
    installments: [],
    debtHistory: [{ id: "opened", debtId: "debt-iqd", transactionDate: "2026-12-01", type: "purchase", amount: "100000" }],
    debtCollections: [],
    installmentHistory: [],
    installmentCollections: [],
    ...overrides,
  });
}

function payment(id: string, amount: string, overrides: Record<string, unknown> = {}) {
  return { payment: { id, amount, debtId: "debt-iqd", paymentDate: DAY, ...overrides } };
}

const reversalTypes = ["debt_collection_reversal", "debt_repayment_reversal"] as const;

describe("debt reversal daily money reporting", () => {
  it.each(reversalTypes)("preserves card and transfer methods for %s", entryType => {
    for (const method of ["card", "transfer", "bank_transfer", "electronic"]) {
      const row = journal({
        entryType,
        debitAmountIQD: entryType === "debt_repayment_reversal" ? 25000 : 0,
        creditAmountIQD: entryType === "debt_collection_reversal" ? 25000 : 0,
      });
      const report = buildDailyMoneyReport(daily({
        journalDay: [row],
        sources: { [sourceKey("debt_payment", REVERSAL_ID)]: { method: ` ${method} ` } },
      }));
      const direction = entryType === "debt_collection_reversal" ? "out" : "in";
      expect(report.movements).toHaveLength(1);
      expect(report.movements[0]).toMatchObject({ method, channel: "non_cash", category: "reversals", direction });
      expect(report.byMethod).toEqual([expect.objectContaining({ method, direction, amountIQD: 25000, count: 1 })]);
      expect(report.totals.nonCash).toMatchObject({ count: 1, netIQD: direction === "out" ? -25000 : 25000 });
      expect(report.totals.cash.count).toBe(0);
      expect(report.totals.outsideTill.count).toBe(0);
    }
  });

  it("uses the type-specific receipt method before a generic source", () => {
    const key = sourceKey("debt_payment", REVERSAL_ID);
    const report = buildDailyMoneyReport(daily({
      journalDay: [journal()],
      sources: { [key]: { method: "cash" }, [`debt_collection_reversal@${key}`]: { method: "card" } },
    }));
    expect(report.movements[0]).toMatchObject({ method: "card", methodLabel: "بطاقة", channel: "non_cash" });
  });

  it.each(reversalTypes)("counts matched cash %s once and retains its label", entryType => {
    const direction = entryType === "debt_collection_reversal" ? "out" : "in";
    const till: TillRowInput = {
      id: "cash-reversal", sessionId: "test-session", userId: "test-owner",
      transactionType: entryType, direction, amountIQD: 25000, amountUSD: 0,
      referenceType: "debt_payment", referenceId: REVERSAL_ID, createdAt: `${DAY}T07:00:00.000Z`,
    };
    const report = buildDailyMoneyReport(daily({
      tillDay: [till],
      journalDay: [journal({ entryType, debitAmountIQD: direction === "in" ? 25000 : 0, creditAmountIQD: direction === "out" ? 25000 : 0 })],
      sources: { [sourceKey("debt_payment", REVERSAL_ID)]: { method: "cash" } },
    }));
    expect(report.movements).toHaveLength(1);
    expect(report.movements[0]).toMatchObject({ source: "till", method: "cash", channel: "cash", typeLabel: moneyTypeLabel(entryType) });
    expect(report.totals.cash.count).toBe(1);
    expect(report.totals.all.count).toBe(1);
    expect(report.checks.some(check => check.code === "till_without_journal")).toBe(false);
  });

  it("flags receipt cash without a till row and a missing receipt method", () => {
    const cash = buildDailyMoneyReport(daily({
      journalDay: [journal()],
      sources: { [sourceKey("debt_payment", REVERSAL_ID)]: { method: "cash" } },
    }));
    expect(cash.movements[0]).toMatchObject({ method: "cash", channel: "cash_outside_till" });
    expect(cash.totals.outsideTill.outIQD).toBe(25000);
    expect(cash.checks).toContainEqual(expect.objectContaining({ code: "cash_outside_till" }));
    const unknown = buildDailyMoneyReport(daily({ journalDay: [journal()] }));
    expect(unknown.movements[0]).toMatchObject({ method: "unknown", channel: "non_cash" });
    expect(unknown.checks).toContainEqual(expect.objectContaining({ code: "unknown_method" }));
  });

  it("preserves cash-flag behavior for all other reversal cases", () => {
    for (const entryType of ["supplier_payment_reversal", "payroll_payment_reversal", ...reversalTypes]) {
      for (const reversalHasCash of [false, true]) {
        const report = buildDailyMoneyReport(daily({
          journalDay: [journal({ entryType, referenceType: "financial_reversal", referenceId: "financial-1" })],
          sources: { [sourceKey("financial_reversal", "financial-1")]: { method: "card", reversalHasCash } },
        }));
        expect(report.movements[0]).toMatchObject({
          method: reversalHasCash ? "cash" : "non_cash",
          channel: reversalHasCash ? "cash_outside_till" : "non_cash",
        });
      }
    }
    const unrelated = buildDailyMoneyReport(daily({
      journalDay: [journal({ entryType: "supplier_payment_reversal" })],
      sources: { [sourceKey("debt_payment", REVERSAL_ID)]: { method: "card" } },
    }));
    expect(unrelated.movements[0].method).toBe("non_cash");
  });
});

describe("customer debt reversal statements", () => {
  it("distinguishes a genuine reversal from an overpayment refund without changing balances", () => {
    const report = statement({ debtCollections: [
      payment("receipt-original", "25000", { paymentDate: "2026-12-15" }),
      payment(REVERSAL_ID, "-25000", { notes: "Internal evidence must not appear as customer copy" }),
      payment("overpayment-refund", "-5000"),
    ] });
    const reversal = report.entries.find(row => row.id === `debt-payment-${REVERSAL_ID}`)!;
    expect(reversal).toMatchObject({ type: "debt_payment_reversal", description: "عكس دفعة دين", debit: 25000, credit: 0, currency: "IQD", runningBalance: 100000 });
    expect(report.entries.find(row => row.id === "debt-payment-overpayment-refund")).toMatchObject({ type: "debt_refund", description: "رد دفعة زائدة", debit: 5000, credit: 0 });
    expect(report.totalsByCurrency.IQD).toEqual({ opening: 0, closing: 105000, current: 105000 });
  });

  it.each(["dpay-reversal-refund", `dpay-reversal-${"a".repeat(39)}`, `dpay-reversal-${"g".repeat(40)}`])("does not mistake %s for a genuine reversal", id => {
    const report = statement({ debtCollections: [payment(id, "-5000")] });
    expect(report.entries.find(row => row.id === `debt-payment-${id}`)).toMatchObject({ type: "debt_refund", description: "رد دفعة زائدة" });
  });

  it("retains positive and replacement receipts as debt payments", () => {
    const replacementId = `dpay-replacement-${"b".repeat(40)}`;
    const report = statement({ debtCollections: [payment(REVERSAL_ID, "5000"), payment(replacementId, "10000")] });
    expect(report.entries.filter(row => row.type === "debt_payment")).toHaveLength(2);
    expect(report.entries.find(row => row.id === `debt-payment-${replacementId}`)).toMatchObject({ description: "دفعة بديلة", debit: 0, credit: 10000 });
  });

  it("keeps USD reversals and date cutoffs independent of IQD", () => {
    const report = statement({
      debts: [{ id: "debt-iqd", currency: "IQD" }, { id: "debt-usd", currency: "USD" }],
      debtHistory: [
        { id: "opened-iqd", debtId: "debt-iqd", transactionDate: "2026-12-01", type: "purchase", amount: "100000" },
        { id: "opened-usd", debtId: "debt-usd", transactionDate: "2026-12-01", type: "purchase", amount: "100.50" },
      ],
      debtCollections: [payment(REVERSAL_ID, "-25.75", { debtId: "debt-usd" })],
      dateFrom: DAY,
      dateTo: DAY,
    });
    expect(report.entries).toHaveLength(1);
    expect(report.entries[0]).toMatchObject({ type: "debt_payment_reversal", currency: "USD", debit: 25.75, credit: 0, runningBalance: 126.25 });
    expect(report.totalsByCurrency.USD).toEqual({ opening: 100.5, closing: 126.25, current: 126.25 });
    expect(report.totalsByCurrency.IQD).toEqual({ opening: 100000, closing: 100000, current: 100000 });
  });
});

describe("localized debt reporting and customer export wiring", () => {
  it("provides Arabic daily money labels and both cash-register locales", () => {
    const cashPage = readFileSync(new URL("../client/src/pages/CashRegister.tsx", import.meta.url), "utf8");
    for (const [type, ar, en] of [
      ["debt_collection_reversal", "عكس تحصيل دين", "Debt collection reversal"],
      ["debt_repayment_reversal", "عكس سداد دين علينا", "Debt repayment reversal"],
    ]) {
      expect(moneyTypeLabel(type)).toBe(ar);
      expect(cashPage).toContain(`${type}: "${ar}"`);
      expect(cashPage).toContain(`${type}: "${en}"`);
    }
  });

  it("labels genuine reversals and uses signed amounts in both customer exports only", () => {
    const page = readFileSync(new URL("../client/src/pages/AccountStatements.tsx", import.meta.url), "utf8");
    const customer = page.slice(page.indexOf("export function CustomerStatement"), page.indexOf("// ===== SUPPLIER STATEMENT"));
    expect(customer).toContain('type === "debt_payment_reversal"');
    expect(customer).toContain('text("عكس دفعة دين", "Debt payment reversal")');
    expect(customer).toContain('`${transaction.debit > 0 ? "+" : "−"}${statementMoney(transactionAmount(transaction), transaction.currency)}`');
    const pdf = customer.slice(customer.indexOf("const handleExportPDF"), customer.indexOf("const handleExportExcel"));
    const csv = customer.slice(customer.indexOf("const handleExportExcel"), customer.indexOf("  return ("));
    for (const exported of [pdf, csv]) {
      expect(exported).toContain("signedTransactionMoney(t)");
      expect(exported).not.toContain("statementMoney(transactionAmount(t), t.currency)");
    }
    expect(page.slice(page.indexOf("// ===== SUPPLIER STATEMENT"))).not.toContain("signedTransactionMoney");
    expect(customer).not.toContain("omits the reference and amount-direction sign");
  });
});
