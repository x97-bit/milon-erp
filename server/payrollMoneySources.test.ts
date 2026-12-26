import { describe, expect, it } from "vitest";
import { buildDailyMoneyReport, sourceKey, type DailyMoneyInput, type JournalRowInput } from "../shared/dailyMoney";
import { withPayrollEventMoneySources } from "./hrPayrollMoneySources";
const day = "2026-10-24";
const payment = (id: string, sequenceNumber: number, method: string): JournalRowInput => ({ id, userId: "owner", employeeId: null, entryType: "payroll_payment", entryDate: day, sequenceNumber, description: `صرف راتب عن 10/2026${method}`, debitAmountIQD: 0, creditAmountIQD: 200000, debitAmountUSD: 0, creditAmountUSD: 0, referenceType: "payroll", referenceId: "p", relatedParty: "موظف", createdAt: day + "T12:00:00Z" });
const input = (journalDay: JournalRowInput[], extra: Partial<DailyMoneyInput> = {}): DailyMoneyInput => ({ date: day, today: day, generatedAt: day + "T13:00:00Z", storeName: "test", tillDay: [], journalDay, journalForTill: [], tillForJournal: [], sources: { [sourceKey("payroll", "p")]: { method: "cash", reference: "WRONG-LATEST" } }, sessions: [], sessionTotals: [], names: {}, deferred: [], truncated: { till: false, journal: false }, ...extra });
describe("immutable payroll money source", () => {
  it("keeps bank reference after reversal clears or repayment changes the mutable row", () => {
    const base = input([payment("bank-old", 1, " — تحويل بنكي: TRX-ORIGINAL")]);
    for (const source of [{ method: null }, { method: "cash", reference: "WRONG-LATEST" }]) {
      const report = buildDailyMoneyReport(withPayrollEventMoneySources({ ...base, sources: { [sourceKey("payroll", "p")]: source } }));
      expect(report.movements).toHaveLength(1);
      expect(report.movements[0]).toMatchObject({ method: "bank_transfer", reference: "TRX-ORIGINAL", channel: "non_cash", amountIQD: 200000 });
      expect(report.checks.some(c => c.code === "unknown_payment_method")).toBe(false);
    }
    expect(base.journalDay[0].referenceType).toBe("payroll");
  });
  it("pairs cash exactly once with its own journal while another payment stays noncash", () => {
    const report = buildDailyMoneyReport(withPayrollEventMoneySources(input([payment("cash", 1, " — نقدي"), payment("bank", 2, " — تحويل بنكي: BANK-2")], {
      tillDay: [{ id: "cash-row", sessionId: "session", userId: "owner", employeeId: null, transactionType: "payroll_payment", direction: "out", amountIQD: 200000, amountUSD: 0, currency: "IQD", referenceType: "payroll", referenceId: "p", description: "cash", notes: null, createdAt: day + "T12:00:00Z" }],
    })));
    expect(report.movements).toHaveLength(2);
    expect(report.totals.cash.outIQD).toBe(200000); expect(report.totals.nonCash.outIQD).toBe(200000); expect(report.totals.all.outIQD).toBe(400000);
    expect(report.movements.find(m => m.id === "cash-row")?.journalNumber).toBe(1);
    expect(report.movements.find(m => m.source === "journal")?.reference).toBe("BANK-2");
  });
  it("never hides the original bank payment by matching a later cash repayment counterpart", () => {
    const original = payment("bank-old", 1, " — تحويل بنكي: ORIGINAL");
    const later = { ...payment("cash-new", 3, " — نقدي"), entryDate: "2026-12-24", createdAt: "2026-12-24T12:00:00Z" };
    const report = buildDailyMoneyReport(withPayrollEventMoneySources(input([original], {
      journalForTill: [original, later],
      tillForJournal: [{ id: "cash-later", sessionId: "session", userId: "owner", employeeId: null, transactionType: "payroll_payment", direction: "out", amountIQD: 200000, amountUSD: 0, currency: "IQD", referenceType: "payroll", referenceId: "p", description: "cash", notes: null, createdAt: later.createdAt }],
    })));
    expect(report.movements).toHaveLength(1);
    expect(report.movements[0]).toMatchObject({ method: "bank_transfer", reference: "ORIGINAL", amountIQD: 200000 });
    expect(report.totals.nonCash.outIQD).toBe(200000);
  });
  it("does not use the current payroll row to guess an undocumented legacy channel", () => {
    const report = buildDailyMoneyReport(withPayrollEventMoneySources(input([payment("legacy", 1, "")] )));
    expect(report.movements[0].method).toBe("unknown"); expect(report.movements[0].reference).toBeNull();
  });
  it("ignores zero cash full-setoff journal without inventing movement", () => {
    const report = buildDailyMoneyReport(withPayrollEventMoneySources(input([{ ...payment("setoff", 1, " — نقدي"), creditAmountIQD: 0 }])));
    expect(report.movements).toEqual([]); expect(report.totals.all.outIQD).toBe(0);
  });
});
