/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FinancialStatement } from "../shared/financialStatement";
import type { Card } from "./statementDirectory";
import { Report } from "../client/src/components/statements/Report";
import { buildReportCsv, buildReportHtml, buildReportWorkbook, printReport } from "../client/src/components/statements/reportExports";
import { formatReportMoney, reportLabels, reportSummaryScope, selectReport, type ReportLanguage } from "../client/src/components/statements/reportModel";
import { englishStatementDate } from "../client/src/components/statements/words";

const api = vi.hoisted(() => ({ replies: {} as Record<string, unknown>, calls: [] as Array<{ path: string; input: any }> }));
function endpoint(path: string): any {
  return new Proxy(() => undefined, { get(_target, property) {
    if (property === "useQuery") return (input: unknown, options?: { enabled?: boolean }) => {
      api.calls.push({ path, input });
      const reply = api.replies[path];
      return { data: options?.enabled === false ? undefined : typeof reply === "function" ? reply(input) : reply, isFetching: false, isError: false, refetch: vi.fn() };
    };
    return endpoint(path ? `${path}.${String(property)}` : String(property));
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: endpoint("") }));
import { recordReport, StatementBody } from "../client/src/components/statements/StatementBody";

const contract = (currency: "IQD" | "USD" = "IQD"): FinancialStatement => ({
  kind: "installment", id: "contract-1", title: "Contract", storeName: "Store", storePhone: null, storeAddress: null,
  partyName: "Party", partyPhone: null, description: null, direction: "receivable", currency, status: "active", issuedAt: "2026-12-21",
  period: { dateFrom: "2026-12-01", dateTo: "2026-12-03" }, openingBalance: 900, periodIncreases: 100, periodDecreases: 200,
  closingBalance: 800, currentBalance: 321, registeredTotal: 1234, registeredPaid: 913, warnings: [],
  rows: [{ id: "payment-1", date: "٢٠٢٦-١٢-٠٢", description: "Actual collection", reference: "COLLECT-1", increase: 0, decrease: 200, balance: 800, paymentMethod: "cash", notes: null }],
  schedule: { startDate: "٢٠٢٦-٠١-٣١", numberOfMonths: 7, monthlyPayment: 123.45, downPayment: 54.25, nextPaymentDate: "۲۰۲۷-۰۱-۳۱" },
});
const planLabels = {
  ar: ["تاريخ بداية العقد", "عدد الأشهر", "القسط الشهري", "الدفعة المقدمة", "موعد القسط القادم"],
  en: ["Contract start date", "Months", "Monthly payment", "Down payment", "Next due date"],
  ckb: ["بەرواری دەستپێکی گرێبەست", "مانگ", "قیستی مانگانە", "پێشەکی", "بەرواری قیستی داهاتوو"],
};
let root: Root | undefined, host: HTMLDivElement | undefined;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  api.replies = {}; api.calls = []; sessionStorage.clear();
});
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; host?.remove(); host = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function mount(card: Card, lang: ReportLanguage) {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root!.render(createElement(StatementBody, { card, lang, compact: false })));
  return host;
}

function popup() {
  const value = { opener: window as unknown, closed: false, focus: vi.fn(), print: vi.fn(), close: vi.fn(), document: { open: vi.fn(), write: vi.fn(), close: vi.fn(), fonts: { ready: Promise.resolve() } } };
  vi.spyOn(window, "open").mockReturnValue(value as unknown as Window);
  return value;
}

describe("period labels: authoritative normal reports and complete contract plan", () => {
  it.each(["ar", "en", "ckb"] as const)("retains all plan fields and distinct balances in screen, Excel, CSV and actual print/PDF path: %s", async lang => {
    for (const currency of ["IQD", "USD"] as const) {
      const source = contract(currency), before = JSON.stringify(source), l = reportLabels(lang);
      const data = recordReport(source, lang, "2026-12-01 — 2026-12-03");
      expect(data.summary[3]).toEqual({ label: l.periodClosing, value: `800${currency === "USD" ? ".00" : ""} ${currency}` });
      expect(data.summary[4]).toEqual({ label: l.currentBalance, value: `321${currency === "USD" ? ".00" : ""} ${currency}` });
      expect(data.rows[0]).toMatchObject({ amount: -200, balance: 800, currency });
      expect(selectReport(data, { type: "no rows" }).rows).toEqual([]);
      expect(selectReport(data, { type: "no rows" }).summary).toEqual(data.summary);
      const screen = renderToStaticMarkup(createElement(Report, { data, lang }));
      const csv = buildReportCsv(data, lang), print = buildReportHtml(data, lang);
      const workbook = await buildReportWorkbook(data, lang);
      const excel = JSON.stringify(workbook.model);
      for (const output of [screen, csv, print, excel]) {
        for (const label of planLabels[lang]) expect(output).toContain(label);
        expect(output).toContain(l.periodClosing); expect(output).toContain(l.currentBalance);
        expect(output).toContain("2026-01-31"); expect(output).toContain("2027-01-31"); expect(output).toContain("2026-12-02");
        expect(output).toContain(`123.45 ${currency}`); expect(output).toContain(`54.25 ${currency}`);
        expect(output).not.toMatch(/[٠-٩۰-۹]/);
      }
      expect(screen).toContain("color:#000"); expect(screen).not.toContain("xm-report__decrease");
      expect(print).toContain("color:#000;background:#fff");
      workbook.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => {
        expect(cell.font.color?.argb).toBe("FF000000"); expect(cell.formula).toBeUndefined();
      })));
      const window = popup(); await printReport(data, lang);
      expect(window.document.write).toHaveBeenCalledWith(print); expect(window.print).toHaveBeenCalledOnce(); expect(window.opener).toBeNull();
      vi.restoreAllMocks();
      expect(JSON.stringify(source)).toBe(before);
    }
  });

  it.each(["ar", "en", "ckb"] as const)("uses unavailable, not a fabricated next due date or absent plan: %s", lang => {
    const source = contract(); source.schedule!.nextPaymentDate = null; source.schedule!.downPayment = 0;
    const data = recordReport(source, lang, "All dates");
    expect(data.notes!.find(note => note.startsWith(planLabels[lang][4]))).toBe(`${planLabels[lang][4]}: ${reportLabels(lang).unknown}`);
    expect(data.notes!.find(note => note.startsWith(planLabels[lang][3]))).toBe(`${planLabels[lang][3]}: 0 IQD`);
    source.schedule = null;
    expect(recordReport(source, lang, "All dates").notes).toEqual([]);
    source.kind = "debt";
    expect(recordReport(source, lang, "All dates").notes).toEqual([]);
  });

  it("shows the retained contract fields through StatementBody rather than only a helper", async () => {
    const source = contract(); api.replies["installments.statement"] = (input: { dateFrom?: string; dateTo?: string }) => ({ ...source, period: { dateFrom: input.dateFrom ?? null, dateTo: input.dateTo ?? null } });
    await mount({ kind: "installment", id: source.id, name: "Party", code: "C-1", iqd: 321, usd: 0, metric: "contract" }, "ar");
    expect(host!.querySelector(".xm-report__notes")?.textContent).toContain("2026-01-31");
    expect(host!.querySelector(".xm-report__notes")?.textContent).toContain("2027-01-31");
    expect(host!.querySelector(".xm-report__notes")?.textContent).toContain("54.25 IQD");
    expect(host!.textContent).toContain("الرصيد الحالي"); expect(host!.textContent).toContain("إقفال الفترة");
    host!.querySelectorAll<HTMLInputElement>('input[type="date"]').forEach(input => { expect(input.lang).toBe("en"); expect(input.dir).toBe("ltr"); });
    const window = popup();
    const print = Array.from(host!.querySelectorAll("button")).find(button => button.textContent === reportLabels("ar").print)!;
    await act(async () => print.click());
    expect(window.print).toHaveBeenCalledOnce(); expect(window.document.write.mock.calls[0][0]).toContain("2027-01-31");
    expect(window.document.write.mock.calls[0][0]).toContain("الدفعة المقدمة");
  });

  it.each(["customer", "supplier"] as const)("labels ledger closing/current separately without altering either currency: %s", async kind => {
    const entries = [
      { id: "iqd-movement-1", date: "2026-12-02", type: "debt_payment", description: "Collection", referenceId: "IQD-ENTRY", currency: "IQD", debit: 0, credit: 200, runningBalance: 800 },
      { id: "usd-movement-1", date: "2026-12-02", type: "purchase", description: "Purchase", referenceId: "USD-ENTRY", currency: "USD", debit: 2, credit: 0, runningBalance: 27, quantity: 1 },
    ];
    const ledger = { entries, totalsByCurrency: { IQD: { opening: 1000, closing: 800, current: 321 }, USD: { opening: 25, closing: 27, current: 4.5 } } };
    api.replies[`accounting.statements.${kind}`] = kind === "customer" ? { ...ledger, statementKey: "legacy:Party", warnings: [], auditStatus: "matched" } : { ...ledger, supplier: { id: "party-1" } };
    const card: Card = { kind, id: "party-1", name: "Party", code: "P-1", iqd: 321, usd: 4.5, metric: "debts", ...(kind === "customer" ? { legacyName: "Party" } : {}) };
    await mount(card, "ar");
    const pairs = Array.from(host!.querySelectorAll(".xm-report__summary dl > div")).map(node => [node.querySelector("dt")!.textContent, node.querySelector("dd")!.textContent]);
    expect(pairs).toContainEqual(["إقفال الفترة", "800 IQD"]); expect(pairs).toContainEqual(["الرصيد الحالي", "321 IQD"]);
    expect(pairs).toContainEqual(["إقفال الفترة", "27.00 USD"]); expect(pairs).toContainEqual(["الرصيد الحالي", "4.50 USD"]);
    const window = popup(); const print = Array.from(host!.querySelectorAll("button")).find(button => button.textContent === reportLabels("ar").print)!;
    await act(async () => print.click());
    expect(window.document.write.mock.calls[0][0]).toContain("إقفال الفترة"); expect(window.document.write.mock.calls[0][0]).toContain("الرصيد الحالي");
  });

  it("normalizes date digits only and does not reinterpret dates or arbitrary account content", () => {
    expect(englishStatementDate("٢٠٢٦-١٢-٠٢ ۲۰۲۷-۰۱-۳۱")).toBe("2026-12-02 2027-01-31");
    expect(englishStatementDate("unknown date")).toBe("unknown date");
    const source = contract(), data = recordReport(source, "en", "Filtered period");
    expect(reportSummaryScope(data, "en")).toContain("Current balance covers all dates");
    expect(reportSummaryScope({ ...data, balanceScope: undefined }, "en")).toBe(reportLabels("en").summaryScope);
    expect(formatReportMoney(null, "IQD", "ar")).toBe(reportLabels("ar").unknown);
  });
});
