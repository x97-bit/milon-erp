import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addBusinessDays, businessDate } from "@shared/businessDate";
import { debtAgingBucket, debtCreatedDay, debtDueDay, matchesDebtAgingFilters, summarizeDebtAging } from "./DebtAgingModel";

const presentation = vi.hoisted(() => ({ locale: "en" }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: presentation.locale }) }));
import { DebtAgingReport, debtAgingLabel } from "./DebtAgingReport";

const today = "2026-12-16";
const row = { direction: "receivable", currency: "IQD", remainingAmount: "0.10", paidAmount: "0.20", status: "active", createdAt: "2026-12-15T21:00:00Z" };
const filters = { aging: "all" as const, today, dateBasis: "created" as const, from: "", to: "" };

beforeEach(() => { presentation.locale = "en"; });

describe("Debt aging calendar and buckets", () => {
  it("uses Baghdad midnight rather than the UTC calendar", () => {
    expect(businessDate(new Date("2026-12-15T20:59:59Z"))).toBe("2026-12-15");
    expect(debtCreatedDay("2026-12-15T21:00:00Z")).toBe(today);
    expect(debtCreatedDay(new Date("2026-12-15T21:00:00Z"))).toBe(today);
    expect(debtCreatedDay("2026-12-16")).toBe(today);
    expect(debtCreatedDay("invalid")).toBe("");
    expect(debtCreatedDay(null)).toBe("");
  });
  it.each([
    [-1, "not_due"], [0, "today"], [1, "1_7"], [7, "1_7"],
    [8, "8_30"], [30, "8_30"], [31, "31_60"], [60, "31_60"],
    [61, "61_90"], [90, "61_90"], [91, "over_90"],
  ] as const)("classifies %i days overdue as %s", (days, bucket) => {
    expect(debtAgingBucket({ ...row, dueDate: addBusinessDays(today, -days) }, today)).toBe(bucket);
  });
  it("does not invent due dates or infer settlement from missing amounts", () => {
    for (const dueDate of [undefined, null, "", "invalid", "2026-02-30", "2026-12-16T00:00:00Z"]) {
      expect(debtDueDay(dueDate)).toBe("");
      expect(debtAgingBucket({ ...row, dueDate }, today)).toBe("no_due");
    }
    expect(debtAgingBucket({ status: "paid", dueDate: "2026-01-01" }, today)).toBe("paid");
    expect(debtAgingBucket({ status: "active", remainingAmount: "0", dueDate: today }, today)).toBe("today");
    expect(debtDueDay("2028-02-29")).toBe("2028-02-29");
  });
});

describe("Debt aging filters and totals", () => {
  it("uses inclusive creation-day or due-day bounds and rejects undated rows when bounded", () => {
    expect(matchesDebtAgingFilters(row, { ...filters, from: today, to: today })).toBe(true);
    expect(matchesDebtAgingFilters(row, { ...filters, dateBasis: "due", from: today })).toBe(false);
    expect(matchesDebtAgingFilters({ ...row, dueDate: today }, { ...filters, dateBasis: "due", from: today, to: today })).toBe(true);
    expect(matchesDebtAgingFilters(row, { ...filters, from: "2026-12-17", to: today })).toBe(false);
    expect(matchesDebtAgingFilters(row, { ...filters, aging: "no_due" })).toBe(true);
    expect(matchesDebtAgingFilters(row, { ...filters, aging: "paid" })).toBe(false);
    expect(matchesDebtAgingFilters({ ...row, status: "paid" }, { ...filters, aging: "paid" })).toBe(true);
  });
  it("keeps direction and currency independent, sums decimals exactly, and reads only recorded aggregates", () => {
    const result = summarizeDebtAging([
      row, row, row,
      { ...row, direction: "payable", currency: "USD", remainingAmount: "9.50", paidAmount: "2.25", dueDate: today },
      { ...row, direction: "payable", currency: "IQD", remainingAmount: "0", paidAmount: "500", status: "paid" },
      { direction: null, currency: "USD", remainingAmount: "2", status: "active" },
    ], today);
    expect(result.total.count).toBe(6);
    expect(result.total.receivable).toEqual({ remainingIQD: 0.3, paidIQD: 0.6, remainingUSD: 2, paidUSD: 0 });
    expect(result.total.payable).toEqual({ remainingIQD: 0, paidIQD: 500, remainingUSD: 9.5, paidUSD: 2.25 });
    expect(result.buckets.no_due.count).toBe(4);
    expect(result.buckets.today.count).toBe(1);
    expect(result.buckets.paid.count).toBe(1);
    expect(result.buckets.paid.payable.paidIQD).toBe(500);
  });
  it("does not turn unsupported currency into IQD or missing payments into total minus remaining", () => {
    const result = summarizeDebtAging([{ currency: "EUR", remainingAmount: "99" }, { currency: "IQD", remainingAmount: "NaN", paidAmount: "Infinity" }], today);
    expect(result.unsupportedCurrencies).toBe(1);
    expect(result.total.receivable).toEqual({ remainingIQD: 0, remainingUSD: 0, paidIQD: 0, paidUSD: 0 });
  });
  it("summarizes only supplied filtered rows", () => {
    const rows = [{ ...row, dueDate: today }, { ...row, dueDate: "2026-12-01" }];
    const selected = rows.filter(item => matchesDebtAgingFilters(item, { ...filters, aging: "today" }));
    expect(summarizeDebtAging(selected, today).total.count).toBe(1);
    expect(summarizeDebtAging(selected, today).total.receivable.remainingIQD).toBe(0.1);
  });
});

describe("compact aging report", () => {
  it.each([
    ["en", "Debt aging · current results", "No due date", "Settled"],
    ["ar", "تقرير أعمار الديون · النتائج الحالية", "بلا موعد استحقاق", "مسدد"],
    ["ckb", "ڕاپۆرتی تەمەنی قەرز · ئەنجامەکانی ئێستا", "بێ بەرواری شایستەبوون", "دراوەتەوە"],
  ])("renders explicit %s copy, separate currency lines, and a closed disclosure", (locale, title, noDue, paid) => {
    presentation.locale = locale;
    const html = renderToStaticMarkup(React.createElement(DebtAgingReport, { rows: [row], today }));
    expect(html).toContain(title);
    expect(html).toContain(noDue);
    expect(html).toContain(paid);
    expect(html).toContain("0.1 IQD");
    expect(html).toContain("0.00 USD");
    expect(html).toContain('data-aging-bucket="total"');
    expect(html).toContain('scope="col"');
    expect(html).not.toContain(" open=");
    expect(debtAgingLabel("today", locale)).toBeTruthy();
  });
  it("renders an explicit empty-results status", () => {
    const html = renderToStaticMarkup(React.createElement(DebtAgingReport, { rows: [], today, busy: true }));
    expect(html).toContain("No accounts match the filters");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('role="status"');
  });
});
