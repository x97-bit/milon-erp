import { describe, expect, it } from "vitest";
import {
  buildDailyMoneyReport,
  sourceKey,
  type DailyMoneyInput,
  type JournalRowInput,
  type SessionInput,
  type TillRowInput,
} from "../shared/dailyMoney";

const DAY = "2026-10-18";
let seq = 100;

function till(partial: Partial<TillRowInput> & Pick<TillRowInput, "id" | "transactionType" | "direction">): TillRowInput {
  return {
    sessionId: "s-today",
    userId: "owner-open-id",
    employeeId: null,
    amountIQD: 0,
    amountUSD: 0,
    currency: "IQD",
    referenceType: null,
    referenceId: null,
    description: null,
    notes: null,
    createdAt: "2026-10-18T07:00:00.000Z",
    ...partial,
  };
}

function je(partial: Partial<JournalRowInput> & Pick<JournalRowInput, "id" | "entryType">): JournalRowInput {
  seq += 1;
  return {
    userId: "owner-open-id",
    employeeId: null,
    sequenceNumber: seq,
    entryDate: DAY,
    description: partial.entryType,
    debitAmountIQD: 0,
    creditAmountIQD: 0,
    debitAmountUSD: 0,
    creditAmountUSD: 0,
    referenceType: null,
    referenceId: null,
    relatedParty: null,
    createdAt: "2026-10-18T07:00:00.000Z",
    ...partial,
  };
}

function session(partial: Partial<SessionInput> & Pick<SessionInput, "id">): SessionInput {
  return {
    sessionDate: DAY,
    status: "open",
    openedBy: "owner",
    openedByUserId: "owner-open-id",
    openingBalanceIQD: 0,
    openingBalanceUSD: 0,
    openedAt: "2026-10-18T05:00:00.000Z",
    closedAt: null,
    ...partial,
  };
}

function input(partial: Partial<DailyMoneyInput>): DailyMoneyInput {
  return {
    date: DAY,
    today: DAY,
    generatedAt: "2026-10-18T10:00:00.000Z",
    storeName: "متجر اختبار",
    tillDay: [],
    journalDay: [],
    journalForTill: [],
    tillForJournal: [],
    sources: {},
    sessions: [],
    sessionTotals: [],
    names: { "u:owner-open-id": "صاحب المتجر", "e:emp-1": "علي" },
    deferred: [],
    truncated: { till: false, journal: false },
    ...partial,
  };
}

describe("buildDailyMoneyReport", () => {
  it("counts a cash sale once even though it has a till row and a journal entry", () => {
    const report = buildDailyMoneyReport(input({
      tillDay: [till({ id: "ct-1", transactionType: "sale", direction: "in", amountIQD: 250000, referenceType: "sale", referenceId: "sale-1", employeeId: "emp-1" })],
      journalDay: [je({ id: "je-1", entryType: "sale", debitAmountIQD: 250000, referenceType: "sale", referenceId: "sale-1" })],
      sources: { [sourceKey("sale", "sale-1")]: { method: "cash", saleType: "cash", reference: "فاتورة 7", party: "زبون" } },
    }));
    expect(report.movements).toHaveLength(1);
    const [m] = report.movements;
    expect(m).toMatchObject({ channel: "cash", direction: "in", amountIQD: 250000, journalNumber: expect.any(Number), reference: "فاتورة 7", actor: "علي" });
    expect(report.totals.cash.inIQD).toBe(250000);
    expect(report.totals.nonCash.count).toBe(0);
    expect(report.totals.all.netIQD).toBe(250000);
    expect(report.checks.map((c) => c.code)).not.toContain("till_without_journal");
  });

  it("puts an electronic sale under non-cash money with its transfer reference", () => {
    const report = buildDailyMoneyReport(input({
      journalDay: [je({ id: "je-2", entryType: "sale", debitAmountIQD: 900000, referenceType: "sale", referenceId: "sale-2" })],
      sources: { [sourceKey("sale", "sale-2")]: { method: "electronic", saleType: "cash", reference: "فاتورة 8 · مرجع ZC-1" } },
    }));
    expect(report.movements[0]).toMatchObject({ channel: "non_cash", method: "electronic", methodLabel: "دفع إلكتروني", reference: "فاتورة 8 · مرجع ZC-1" });
    expect(report.totals.nonCash.inIQD).toBe(900000);
    expect(report.totals.cash.inIQD).toBe(0);
  });

  it("never adds credit, installment or delivery sales to money totals", () => {
    const report = buildDailyMoneyReport(input({
      journalDay: [
        je({ id: "je-c", entryType: "sale", debitAmountIQD: 400000, referenceType: "sale", referenceId: "credit-sale" }),
        je({ id: "je-i", entryType: "sale", debitAmountIQD: 600000, referenceType: "sale", referenceId: "inst-sale" }),
        je({ id: "je-d", entryType: "sale", debitAmountIQD: 150000, referenceType: "sale", referenceId: "dlv-sale" }),
      ],
      sources: {
        [sourceKey("sale", "credit-sale")]: { method: "cash", saleType: "credit" },
        [sourceKey("sale", "inst-sale")]: { method: "cash", saleType: "installment" },
        [sourceKey("sale", "dlv-sale")]: { method: "cash", saleType: "delivery" },
      },
      deferred: [
        { id: "debt:1", kind: "credit_sale", amountIQD: 400000, amountUSD: 0, party: "أحمد", reference: "فاتورة 9" },
        { id: "adv:1", kind: "employee_advance", amountIQD: 50000, amountUSD: 0, party: "علي" },
      ],
    }));
    expect(report.movements).toHaveLength(0);
    expect(report.totals.all.count).toBe(0);
    expect(report.deferred.map((d) => d.kindLabel)).toEqual(["بيع بالدين", "سلفة موظف معتمدة"]);
    // Advances are flagged, not counted as obligations to collect.
    expect(report.deferredTotals).toEqual({ IQD: 400000, USD: 0, count: 1 });
    expect(report.checks.find((c) => c.code === "employee_advance")).toMatchObject({ count: 1, amountIQD: 50000 });
  });

  it("counts cash on the day it entered the till when the payment was back-dated", () => {
    const tillRow = till({ id: "ct-3", transactionType: "debt_collection", direction: "in", amountIQD: 75000, referenceType: "debt_payment", referenceId: "dp-1" });
    const backDated = je({ id: "je-3", entryType: "debt_collection", entryDate: "2026-10-15", debitAmountIQD: 75000, referenceType: "debt_payment", referenceId: "dp-1" });
    const today = buildDailyMoneyReport(input({ tillDay: [tillRow], journalForTill: [backDated] }));
    expect(today.totals.cash.inIQD).toBe(75000);
    expect(today.movements[0]).toMatchObject({ dateMismatch: true, journalDate: "2026-10-15" });
    expect(today.checks.find((c) => c.code === "date_mismatch")?.count).toBe(1);

    // The journal day does not count the same money again.
    const journalDay = buildDailyMoneyReport(input({ date: "2026-10-15", journalDay: [backDated], tillForJournal: [tillRow] }));
    expect(journalDay.movements).toHaveLength(0);
    expect(journalDay.checks.find((c) => c.code === "date_mismatch")?.count).toBe(1);
  });

  it("matches deposits and withdrawals by their till id and totals withdrawals separately", () => {
    const report = buildDailyMoneyReport(input({
      tillDay: [
        till({ id: "ct-w", transactionType: "withdrawal", direction: "out", amountIQD: 100000, amountUSD: 20, description: "سحب المالك" }),
        till({ id: "ct-d", transactionType: "deposit", direction: "in", amountIQD: 30000 }),
      ],
      journalDay: [
        je({ id: "je-w", entryType: "withdrawal", creditAmountIQD: 100000, creditAmountUSD: 20, referenceType: "cash_transaction", referenceId: "ct-w" }),
        je({ id: "je-d", entryType: "deposit", debitAmountIQD: 30000, referenceType: "cash_transaction", referenceId: "ct-d" }),
      ],
    }));
    expect(report.movements).toHaveLength(2);
    expect(report.totals.withdrawals).toEqual({ IQD: 100000, USD: 20, count: 1 });
    expect(report.totals.deposits).toEqual({ IQD: 30000, USD: 0, count: 1 });
    expect(report.totals.cash).toMatchObject({ inIQD: 30000, outIQD: 100000, outUSD: 20, netIQD: -70000, netUSD: -20 });
    expect(report.byCategory.find((c) => c.category === "owner" && c.direction === "out")?.amountIQD).toBe(100000);
  });

  it("uses the till amount for a void refund and lists a no-cash void as an adjustment", () => {
    const report = buildDailyMoneyReport(input({
      tillDay: [till({ id: "ct-v", transactionType: "sale_void", direction: "out", amountIQD: 50000, referenceType: "sale_void", referenceId: "void-1" })],
      journalDay: [
        je({ id: "je-v", entryType: "sale_void", creditAmountIQD: 80000, referenceType: "sale_void", referenceId: "void-1" }),
        je({ id: "je-v2", entryType: "sale_void", creditAmountIQD: 120000, referenceType: "sale_void", referenceId: "void-2", relatedParty: "سامر" }),
      ],
    }));
    expect(report.movements).toHaveLength(1);
    expect(report.movements[0]).toMatchObject({ type: "sale_void", amountIQD: 50000, direction: "out", category: "refunds" });
    expect(report.adjustments).toHaveLength(1);
    expect(report.adjustments[0]).toMatchObject({ amountIQD: 120000, party: "سامر", typeLabel: "إلغاء فاتورة" });
    expect(report.totals.all.outIQD).toBe(50000);
  });

  it("matches a return refund till row with its sale_return journal entry", () => {
    const report = buildDailyMoneyReport(input({
      tillDay: [till({ id: "ct-r", transactionType: "return_refund", direction: "out", amountIQD: 40000, referenceType: "return", referenceId: "ret-1" })],
      journalDay: [je({ id: "je-r", entryType: "sale_return", creditAmountIQD: 40000, referenceType: "return", referenceId: "ret-1" })],
    }));
    expect(report.movements).toHaveLength(1);
    expect(report.movements[0]).toMatchObject({ type: "sale_return", typeLabel: "استرداد مرتجع", journalNumber: expect.any(Number) });
    expect(report.adjustments).toHaveLength(0);
  });

  it("classifies card expenses as non-cash and flags legacy cash entries without a till row", () => {
    const report = buildDailyMoneyReport(input({
      journalDay: [
        je({ id: "je-e1", entryType: "expense", creditAmountIQD: 35000, referenceType: "expense", referenceId: "exp-1" }),
        je({ id: "je-e2", entryType: "expense", creditAmountIQD: 10000, referenceType: "expense", referenceId: "exp-2" }),
      ],
      sources: {
        [sourceKey("expense", "exp-1")]: { method: "card", party: "إيجار" },
        [sourceKey("expense", "exp-2")]: { method: "cash", party: "ضيافة" },
      },
    }));
    expect(report.movements.map((m) => m.channel).sort()).toEqual(["cash_outside_till", "non_cash"]);
    expect(report.totals.nonCash.outIQD).toBe(35000);
    expect(report.totals.outsideTill.outIQD).toBe(10000);
    expect(report.totals.cash.outIQD).toBe(0);
    expect(report.checks.find((c) => c.code === "cash_outside_till")).toMatchObject({ count: 1, amountIQD: 10000, severity: "warning" });
  });

  it("flags till rows without a journal entry but still counts them as cash", () => {
    const report = buildDailyMoneyReport(input({
      tillDay: [till({ id: "ct-x", transactionType: "maintenance_collection", direction: "in", amountIQD: 20000, referenceType: "external_maintenance", referenceId: "em-1" })],
    }));
    expect(report.totals.cash.inIQD).toBe(20000);
    expect(report.movements[0].typeLabel).toBe("تحصيل صيانة");
    expect(report.checks.find((c) => c.code === "till_without_journal")).toMatchObject({ count: 1, amountIQD: 20000 });
  });

  it("reads deposit and refund methods separately for the same part request", () => {
    const key = sourceKey("maintenance_part_request", "pr-1");
    const report = buildDailyMoneyReport(input({
      journalDay: [
        je({ id: "je-p1", entryType: "maintenance_part_deposit", debitAmountIQD: 15000, referenceType: "maintenance_part_request", referenceId: "pr-1" }),
        je({ id: "je-p2", entryType: "maintenance_part_deposit_refund", creditAmountIQD: 15000, referenceType: "maintenance_part_request", referenceId: "pr-1" }),
      ],
      sources: {
        [`maintenance_part_deposit@${key}`]: { method: "electronic" },
        [`maintenance_part_deposit_refund@${key}`]: { method: "cash" },
      },
    }));
    const byType = Object.fromEntries(report.movements.map((m) => [m.type, m.channel]));
    expect(byType).toEqual({ maintenance_part_deposit: "non_cash", maintenance_part_deposit_refund: "cash_outside_till" });
  });

  it("treats reversals by whether they moved till cash", () => {
    const report = buildDailyMoneyReport(input({
      journalDay: [
        je({ id: "je-rv1", entryType: "supplier_payment_reversal", debitAmountIQD: 60000, referenceType: "financial_reversal", referenceId: "rv-1" }),
        je({ id: "je-rv2", entryType: "payroll_payment_reversal", debitAmountUSD: "150.50", referenceType: "financial_reversal", referenceId: "rv-2" }),
      ],
      sources: {
        [sourceKey("financial_reversal", "rv-1")]: { reversalHasCash: false },
        [sourceKey("financial_reversal", "rv-2")]: { reversalHasCash: false },
      },
    }));
    expect(report.movements.every((m) => m.channel === "non_cash" && m.category === "reversals")).toBe(true);
    expect(report.totals.nonCash.inUSD).toBe(150.5);
    expect(report.totals.nonCash.inIQD).toBe(60000);
  });

  it("ignores till count bookkeeping and zero-value trace entries", () => {
    const report = buildDailyMoneyReport(input({
      journalDay: [
        je({ id: "je-o", entryType: "cash_register_open", debitAmountIQD: 500000, referenceType: "cash_session", referenceId: "s-today" }),
        je({ id: "je-m0", entryType: "maintenance", debitAmountIQD: 0, referenceType: "external_maintenance", referenceId: "em-credit" }),
      ],
    }));
    expect(report.movements).toHaveLength(0);
    expect(report.adjustments).toHaveLength(0);
  });

  it("reconciles today's till sessions and flags differences and stale sessions", () => {
    const report = buildDailyMoneyReport(input({
      tillDay: [
        till({ id: "ct-a", transactionType: "sale", direction: "in", amountIQD: 200000, amountUSD: 10 }),
        till({ id: "ct-b", transactionType: "expense", direction: "out", amountIQD: 25000 }),
      ],
      sessions: [
        session({ id: "s-today", status: "closed", openingBalanceIQD: 100000, openingBalanceUSD: 5, closingBalanceIQD: 270000, closingBalanceUSD: 15, differenceIQD: -5000, differenceUSD: 0, closedBy: "علي", closedByEmployeeId: "emp-1", closedAt: "2026-10-18T18:00:00.000Z" }),
        session({ id: "s-old", sessionDate: "2026-10-16", status: "open", openingBalanceIQD: 40000, openedAt: "2026-10-16T05:00:00.000Z" }),
        session({ id: "s-unrelated", sessionDate: "2026-10-10", status: "closed" }),
      ],
      sessionTotals: [
        { sessionId: "s-today", inIQD: "200000", outIQD: "25000", inUSD: "10", outUSD: "0", count: 2 },
        { sessionId: "s-old", inIQD: 10000, outIQD: 0, inUSD: 0, outUSD: 0, count: 1 },
      ],
    }));
    expect(report.sessions.map((s) => s.id)).toEqual(["s-old", "s-today"]);
    const today = report.sessions.find((s) => s.id === "s-today")!;
    expect(today).toMatchObject({ expectedIQD: 275000, expectedUSD: 15, countedIQD: 270000, differenceIQD: -5000, closedBy: "علي", stale: false, dayTransactionsCount: 2 });
    expect(report.sessions.find((s) => s.id === "s-old")).toMatchObject({ stale: true, expectedIQD: 50000, status: "open" });
    expect(report.cashReconciliation).toMatchObject({ openingIQD: 100000, inIQD: 200000, outIQD: 25000, expectedIQD: 275000, expectedUSD: 15, countedIQD: 270000, differenceIQD: -5000, allClosed: true, sessionsCount: 1 });
    const codes = report.checks.map((c) => c.code);
    expect(codes).toContain("session_difference");
    expect(codes).toContain("stale_session");
    expect(report.checks.find((c) => c.code === "session_difference")?.title).toContain("عجز");
  });

  it("chains several sessions of one day instead of adding every opening balance", () => {
    // Session 1: opens 100,000, sells 50,000, counted 145,000 (short 5,000).
    // Session 2: reopens with 150,000 (5,000 more than counted), pays 20,000, counted 130,000 (exact).
    const report = buildDailyMoneyReport(input({
      tillDay: [
        till({ id: "ct-1", sessionId: "s-1", transactionType: "sale", direction: "in", amountIQD: 50000 }),
        till({ id: "ct-2", sessionId: "s-2", transactionType: "expense", direction: "out", amountIQD: 20000, createdAt: "2026-10-18T12:00:00.000Z" }),
      ],
      sessions: [
        session({ id: "s-1", status: "closed", openingBalanceIQD: 100000, closingBalanceIQD: 145000, differenceIQD: -5000, openedAt: "2026-10-18T05:00:00.000Z", closedAt: "2026-10-18T09:00:00.000Z" }),
        session({ id: "s-2", status: "closed", openingBalanceIQD: 150000, closingBalanceIQD: 130000, differenceIQD: 0, openedAt: "2026-10-18T10:00:00.000Z", closedAt: "2026-10-18T15:00:00.000Z" }),
      ],
      sessionTotals: [
        { sessionId: "s-1", inIQD: 50000, outIQD: 0, inUSD: 0, outUSD: 0, count: 1 },
        { sessionId: "s-2", inIQD: 0, outIQD: 20000, inUSD: 0, outUSD: 0, count: 1 },
      ],
    }));
    const rec = report.cashReconciliation;
    expect(rec.openingIQD).toBe(100000); // not 250,000
    expect(rec.openingGapsIQD).toBe(5000);
    expect(rec.expectedIQD).toBe(135000); // 100,000 + 50,000 − 20,000 + 5,000
    expect(rec.countedIQD).toBe(130000); // last count, not the sum of both counts
    expect(rec.differenceIQD).toBe(-5000);
    expect(rec.countedIQD! - rec.expectedIQD).toBe(rec.differenceIQD);
    expect(rec.sessionsCount).toBe(2);
  });

  it("marks an open today's session as provisional and a day without till as such", () => {
    const open = buildDailyMoneyReport(input({ sessions: [session({ id: "s-today" })], sessionTotals: [] }));
    expect(open.cashReconciliation.allClosed).toBe(false);
    expect(open.cashReconciliation.countedIQD).toBeNull();
    expect(open.checks.map((c) => c.code)).toContain("open_session");

    const none = buildDailyMoneyReport(input({ date: "2026-10-12" }));
    expect(none.isToday).toBe(false);
    expect(none.checks.map((c) => c.code)).toEqual(["no_session"]);
  });

  it("orders movements by time and reports a truncated day", () => {
    const report = buildDailyMoneyReport(input({
      tillDay: [
        till({ id: "late", transactionType: "deposit", direction: "in", amountIQD: 1, createdAt: "2026-10-18T15:00:00.000Z" }),
        till({ id: "early", transactionType: "deposit", direction: "in", amountIQD: 2, createdAt: "2026-10-18T06:00:00.000Z" }),
      ],
      truncated: { till: true, journal: false },
    }));
    expect(report.movements.map((m) => m.id)).toEqual(["early", "late"]);
    expect(report.truncated).toBe(true);
    expect(report.checks.find((c) => c.code === "truncated")?.severity).toBe("warning");
  });
});
