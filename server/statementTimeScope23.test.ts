/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnifiedReport } from "../shared/unified";
import { UnifiedReportView } from "../client/src/components/statements/UnifiedReportView";
import { buildUnifiedPrintHtml, buildUnifiedWorkbook } from "../client/src/components/statements/unifiedReportExports";
import { initialUnifiedFilters, unifiedMetadata, type UnifiedExportSnapshot } from "../client/src/components/statements/unifiedReportModel";
import { unifiedWords, type UnifiedLanguage } from "../client/src/components/statements/unifiedReportWords";

const api = vi.hoisted(() => ({
  lang: "en" as UnifiedLanguage, report: undefined as UnifiedReport | undefined,
  complete: true, statement: vi.fn(), history: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({ trpc: { unified: {
  statement: { useQuery: (input: unknown) => {
    api.statement(input);
    return { data: api.report, isFetching: false, isError: false, refetch: vi.fn() };
  } },
  history: { useQuery: (input: { id: string; debtId: string; from?: string; to?: string }) => {
    api.history(input);
    return { isFetching: false, isError: false, data: {
      ...input, complete: api.complete, currency: "USD", direction: "receivable",
      timeZone: "Asia/Baghdad", opening: api.complete ? "100.00" : null,
      period: api.complete ? { increases: "0.00", payments: "20.00", net: "-20.00" } : null,
      closing: api.complete ? "80.00" : null,
    } };
  } },
} } }));
vi.mock("../client/src/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: api.lang }) }));
vi.mock("../client/src/components/ui/dialog", () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => createElement("div", {}, children);
  return { Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? createElement("div", { role: "dialog" }, children) : null,
    DialogContent: wrapper, DialogTitle: wrapper, DialogDescription: wrapper, DialogClose: wrapper };
});
const fixture = (): UnifiedReport => ({
  party: { id: "party-23", name: "Party", code: "P23", phone: null, kind: "person", version: 1,
    links: [{ role: "customer", sourceKey: "customer:c23", name: "Customer" }] },
  address: null, note: null, createdAt: "2026-12-01", incomplete: false, restricted: false,
  totals: [
    { currency: "IQD", receivable: "9007199254740993.00", payable: "100.00", net: "9007199254740893.00", late: "0.00", undated: "0.00", contracts: "0.00", incomplete: false },
    { currency: "USD", receivable: "60.00", payable: "10.00", net: "50.00", late: "0.00", undated: "0.00", contracts: "0.00", incomplete: false },
  ], sections: ["debt"], total: 1,
  lines: [{ key: "debt:d23", section: "debt", sourceId: "d23", ref: "D23", date: "2026-12-01", label: "Debt",
    currency: "USD", amount: "100.00", remaining: "60.00", side: "receivable", due: null, paid: "40.00", method: null, reversalOf: null, incomplete: false }],
});
let root: Root | undefined, host: HTMLDivElement | undefined;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  api.lang = "en"; api.report = fixture(); api.complete = true;
  api.statement.mockClear(); api.history.mockClear(); sessionStorage.clear();
});
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; host?.remove(); host = undefined; });
async function mount() {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root!.render(createElement(UnifiedReportView, { id: "party-23" })));
}
async function click(label: string) {
  const button = Array.from(host!.querySelectorAll("button")).find(button => button.textContent === label)!;
  await act(async () => button.click());
}
async function filterPeriod() {
  const dates = host!.querySelectorAll<HTMLInputElement>('input[type="date"]');
  for (const [index, value] of ["2026-12-01", "2026-12-02"].entries()) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(dates[index], value);
      dates[index].dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await act(async () => { host!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}

describe("account time scope 23: current claims, period activity and proven individual debt", () => {
  it.each(["ar", "en", "ckb"] as const)("keeps both current claims per currency and secondary figures collapsed: %s", async lang => {
    api.lang = lang; const l = unifiedWords(lang), before = JSON.stringify(api.report);
    await mount(); await filterPeriod();
    expect(api.statement.mock.lastCall![0]).toMatchObject({ from: "2026-12-01", to: "2026-12-02" });
    expect(host!.querySelector("article")!.dir).toBe(lang === "en" ? "ltr" : "rtl");
    const currencies = host!.querySelectorAll(".xm-unified-report__currency");
    expect(currencies).toHaveLength(2);
    currencies.forEach(currency => {
      expect(currency.querySelectorAll(":scope > dl dd")).toHaveLength(2);
      expect(currency.querySelector("details")!.open).toBe(false);
      expect(currency.querySelector("summary")!.textContent).toBe(l.additionalTotals);
    });
    expect(currencies[0].querySelector(":scope > dl")!.textContent).toContain("9007199254740993.00 IQD");
    expect(currencies[1].querySelector(":scope > dl")!.textContent).toContain("60.00 USD");
    expect(currencies[1].querySelector(":scope > dl")!.textContent).toContain("10.00 USD");
    expect(host!.textContent).toContain(l.periodScope); expect(host!.textContent).toContain(l.debtHistoryScope);
    expect(host!.querySelectorAll("caption")).toHaveLength(1);
    expect(host!.querySelector("caption")!.textContent).toBe(l.rows);
    expect(api.history).not.toHaveBeenCalled(); expect(JSON.stringify(api.report)).toBe(before);
  });

  it("opens proof only on request and keeps historical closing distinct from current account claims", async () => {
    await mount(); await filterPeriod(); await click(unifiedWords("en").details);
    expect(api.history).not.toHaveBeenCalled(); await click("Open source document");
    expect(api.history.mock.lastCall![0]).toEqual({ id: "party-23", debtId: "d23", from: "2026-12-01", to: "2026-12-02" });
    const dialog = host!.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Closing balance80.00 USD");
    expect(host!.querySelector(".xm-unified-report__summary")!.textContent).toContain("60.00 USD");
    expect(host!.querySelector(".xm-unified-report__summary")!.textContent).not.toContain("80.00 USD");
  });

  it("never substitutes a historical zero when proof is incomplete", async () => {
    api.complete = false; await mount(); await click(unifiedWords("en").details); await click("Open source document");
    const dialog = host!.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Historical balance unavailable");
    expect(dialog.textContent).not.toContain("Closing balance");
    expect(dialog.querySelector('[role="status"]')!.textContent).not.toContain("0.00 USD");
  });

  it("reports missing authorized totals rather than inserting zero claims", async () => {
    api.report!.totals = []; api.report!.incomplete = true;
    await mount();
    const summary = host!.querySelector(".xm-unified-report__summary")!;
    expect(summary.querySelectorAll("dd")).toHaveLength(0);
    expect(summary.textContent).toContain(unifiedWords("en").noTotals);
    const snapshot: UnifiedExportSnapshot = { key: "missing", report: api.report!, lang: "en", filters: initialUnifiedFilters() };
    const metadata = unifiedMetadata(snapshot.report, snapshot.filters, snapshot.lang);
    expect(metadata).toContainEqual([unifiedWords("en").noTotals]);
    expect(metadata.filter(row => row[0] === unifiedWords("en").summary)).toEqual([]);
    expect(buildUnifiedPrintHtml(snapshot)).toContain(unifiedWords("en").noTotals);
  });

  it.each(["ar", "en", "ckb"] as const)("preserves scope and literal current values in page/full print and Excel: %s", async lang => {
    const l = unifiedWords(lang);
    for (const full of [false, true]) {
      const report = fixture(); if (full) report.fullExport = true;
      const snapshot: UnifiedExportSnapshot = { key: "23", report, lang,
        filters: { ...initialUnifiedFilters(), from: "2026-12-01", to: "2026-12-02" }, ...(full ? { scope: "all-filtered" as const } : {}) };
      const metadata = unifiedMetadata(report, snapshot.filters, lang, full);
      expect(metadata).toContainEqual([l.debtHistoryScope]);
      expect(metadata).toContainEqual([l.summary, "USD", l.receivable, "60.00"]);
      expect(metadata).toContainEqual([l.summary, "USD", l.payable, "10.00"]);
      const html = buildUnifiedPrintHtml(snapshot), workbook = await buildUnifiedWorkbook(snapshot);
      for (const output of [html, JSON.stringify(workbook.model)]) {
        expect(output).toContain(l.debtHistoryScope); expect(output).toContain(l.remaining);
        expect(output).toContain(full ? l.fullPeriodScope : l.periodScope);
        expect(output).toContain("9007199254740993.00"); expect(output).not.toContain("80.00");
      }
      expect(html).toContain(`dir="${lang === "en" ? "ltr" : "rtl"}"`);
      expect(workbook.worksheets[1].getCell("H2").value).toBe("60.00");
    }
  });
});
