import { afterEach, describe, expect, it, vi } from "vitest";
import { buildReceivablesReport, classifyReceivableDueDate, collectionPriority } from "./receivablePolicy";
import { assembleConsolidatedAccountingExport } from "./accountingExport";
import { buildConsolidatedAccountingPdfHtml } from "../client/src/utils/accountingReportExports";
import { businessDayStartUtc, isCanonicalBusinessDate } from "../shared/businessDate";

const debt = (id: string, remainingAmount: string, currency = "IQD", dueDate: string | null = "2026-12-15") => ({
  id, customerName: id, remainingAmount, totalAmount: remainingAmount, currency, dueDate,
});

afterEach(() => vi.useRealTimers());

describe("receivable policy", () => {
  it("ages at Baghdad midnight, not the server's UTC day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T20:59:59Z"));
    expect(classifyReceivableDueDate("2026-12-15")).toEqual({ daysOverdue: 0, agingBucket: "current" });
    vi.setSystemTime(new Date("2026-12-15T21:00:00Z"));
    expect(classifyReceivableDueDate("2026-12-15")).toEqual({ daysOverdue: 1, agingBucket: "overdue_1_30" });
  });

  it.each([null, "", "2026-02-30", "2026-13-01", "not-a-date", "2026-12-15T00:00:00Z"])("does not invent dates for %s", due => {
    expect(classifyReceivableDueDate(due, "2026-12-16")).toEqual({ daysOverdue: 0, agingBucket: "undated" });
  });

  it.each(["2026-02-29", "1900-02-29", "2100-02-29", "2026-04-31", "2026-00-15", "2026-12-00", "0999-12-31"])("tolerates legacy %s only on reads, without weakening strict date validation", due => {
    expect(classifyReceivableDueDate(due, "2026-12-16")).toEqual({ daysOverdue: 0, agingBucket: "undated" });
    expect(isCanonicalBusinessDate(due)).toBe(false);
    expect(() => businessDayStartUtc(due)).toThrow(RangeError);
  });

  it.each(["2000-02-29", "2024-02-29"])("retains valid leap day %s", due => {
    expect(classifyReceivableDueDate(due, `${due.slice(0, 4)}-03-01`)).toEqual({ daysOverdue: 1, agingBucket: "overdue_1_30" });
  });

  it("preserves legacy invalid dates and balances without crashing or aging them into another month", () => {
    const report = buildReceivablesReport([debt("legacy-debt", "1250", "IQD", "2026-02-30")], [{
      id: "legacy-plan", customerName: "plan", totalPrice: "20.00", remainingAmount: "12.34", currency: "USD",
      nextPaymentDate: "2026-13-01", paidMonths: 1, numberOfMonths: 3,
    }], [{ id: "delivery", name: "Delivery", pendingBalanceDinar: 250 }], "2026-12-16");

    expect(report.debts.items).toEqual([expect.objectContaining({
      id: "legacy-debt", dueDate: "2026-02-30", remaining: 1250, daysOverdue: 0, agingBucket: "undated",
    })]);
    expect(report.installments.items).toEqual([expect.objectContaining({
      id: "legacy-plan", nextPayment: "2026-13-01", remaining: 12.34, daysOverdue: 0, agingBucket: "undated",
    })]);
    expect(report.aging).toEqual({ current: 0, overdue_1_30: 0, overdue_31_60: 0, overdue_61_90: 0, overdue_90_plus: 0, undated: 1250 });
    expect(report.agingUSD).toEqual({ current: 0, overdue_1_30: 0, overdue_31_60: 0, overdue_61_90: 0, overdue_90_plus: 0, undated: 12.34 });
    expect(report.debts).toMatchObject({ total: 1250, totalUSD: 0 });
    expect(report.installments).toMatchObject({ total: 0, totalUSD: 12.34 });
    expect(report.grandTotal).toBe(1500);
    expect(report.grandTotalUSD).toBe(12.34);
    expect(report.collectionPriority).toEqual([report.debts.items[0], report.installments.items[0]]);
  });

  it.each([[0, "current"], [1, "overdue_1_30"], [30, "overdue_1_30"], [31, "overdue_31_60"], [60, "overdue_31_60"], [61, "overdue_61_90"], [90, "overdue_61_90"], [91, "overdue_90_plus"]])("handles aging boundary %s", (days, agingBucket) => {
    const due = new Date(Date.UTC(2026, 11, 16) - Number(days) * 86_400_000).toISOString().slice(0, 10);
    expect(classifyReceivableDueDate(due, "2026-12-16")).toEqual({ daysOverdue: days, agingBucket });
    expect(classifyReceivableDueDate("2026-12-17", "2026-12-16").daysOverdue).toBe(0);
  });

  it("keeps IQD/USD cents separate in every total and bucket and retains legacy fields", () => {
    const report = buildReceivablesReport([
      debt("iqd-a", "0.10"), debt("iqd-b", "0.20"), debt("usd-a", "1.11", "USD", null), debt("usd-b", "2.22", "USD", null),
    ], [{ id: "plan", customerName: "plan", totalPrice: "5.55", remainingAmount: "4.44", currency: "USD", nextPaymentDate: "2026-12-16", paidMonths: 1, numberOfMonths: 3 }], [{ id: "delivery", name: "Delivery", pendingBalanceDinar: 0.2 }], "2026-12-16");
    expect(report.debts.total).toBe(0.3);
    expect(report.debts.totalUSD).toBe(3.33);
    expect(report.installments).toMatchObject({ total: 0, totalUSD: 4.44 });
    expect(report.grandTotal).toBe(0.5);
    expect(report.grandTotalUSD).toBe(7.77);
    expect(report.aging.overdue_1_30).toBe(0.3);
    expect(report.agingUSD).toMatchObject({ current: 4.44, undated: 3.33 });
    expect(Object.keys(report).sort()).toEqual(["aging", "agingUSD", "collectionPriority", "debts", "delivery", "grandTotal", "grandTotalUSD", "installments"].sort());
    expect(report.collectionPriority).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "debt", dueDate: null, remaining: 1.11, agingBucket: "undated" }),
      expect.objectContaining({ type: "installment", nextPayment: "2026-12-16", paidMonths: 1, totalMonths: 3 }),
    ]));
  });

  it("caps the flat list without starving either currency and ranks amounts only within each currency", () => {
    const items = ["IQD", "USD"].flatMap(currency => Array.from({ length: 25 }, (_, i) => ({
      id: `${currency}-${i}`, type: "debt", currency, daysOverdue: 10, remaining: currency === "IQD" ? 1_000_000 + i : 1 + i,
    })));
    const priority = collectionPriority(items);
    expect(priority).toHaveLength(20);
    expect(priority.filter(row => row.currency === "USD")).toHaveLength(10);
    expect(priority.filter(row => row.currency === "IQD")).toHaveLength(10);
    expect(priority.slice(0, 4).map(row => row.id)).toEqual(["IQD-24", "USD-24", "IQD-23", "USD-23"]);
    expect(collectionPriority([...items].reverse())).toEqual(priority);
  });

  it("refills unused currency slots and starts with the oldest currency regardless of amount", () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ id: `iqd-${i}`, type: "debt", currency: "IQD", daysOverdue: 10, remaining: 1_000_000 }));
    const priority = collectionPriority([...items, { id: "usd", type: "installment", currency: "USD", daysOverdue: 11, remaining: 0.01 }]);
    expect(priority).toHaveLength(20);
    expect(priority[0].id).toBe("usd");
    expect(priority.filter(row => row.currency === "IQD")).toHaveLength(19);
    expect(collectionPriority([])).toEqual([]);
  });

  it("passes the real report through the legacy export contract with USD cents intact", () => {
    const receivablesReport = buildReceivablesReport([debt("usd", "120.49", "USD")], [], [], "2026-12-16");
    const exported = assembleConsolidatedAccountingExport({
      generatedAt: "2026-12-16T00:00:00Z", store: { id: "store-a", name: "a" },
      startDate: "2026-12-01", endDate: "2026-12-16", receivablesReport, accountingPeriods: [],
      report: {
        revenue: { phoneSales: 0, phoneSalesUSD: 0, accessories: 0, externalMaintenance: 0, returns: 0, total: 0 },
        costs: { phonePurchase: 0, accessories: 0, externalMaintenance: 0, expenses: 0, total: 0 },
        profit: { gross: 0, net: 0, margin: "0" },
        counts: { phoneSales: 0, accessories: 0, externalMaintenance: 0, returns: 0 }, expensesByCategory: [], dailySales: [],
      },
      cashFlowReport: { inflows: [], outflows: [], totalIn: 0, totalOut: 0, netFlow: 0, source: "direct" },
    });
    expect(exported.receivables).toBe(receivablesReport);
    expect(exported.receivables.collectionPriority[0]).toMatchObject({ id: "usd", currency: "USD", remaining: 120.49 });
    expect(exported.receivables.grandTotal).toBe(0);
    expect(buildConsolidatedAccountingPdfHtml(exported)).toContain("$120.49</td>");
  });
});
