/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnifiedLine, UnifiedReport } from "../shared/unified";
import { UnifiedReportView } from "../client/src/components/statements/UnifiedReportView";
import { buildUnifiedPrintHtml, buildUnifiedWorkbook, printUnifiedPage } from "../client/src/components/statements/unifiedReportExports";
import { initialUnifiedFilters, unifiedLineValue, unifiedMetadata, type UnifiedExportSnapshot } from "../client/src/components/statements/unifiedReportModel";
import { unifiedSections, unifiedWords, type UnifiedLanguage } from "../client/src/components/statements/unifiedReportWords";

const api = vi.hoisted(() => ({ report: undefined as UnifiedReport | undefined, lang: "en" as UnifiedLanguage, query: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { unified: { statement: { useQuery: (input: unknown) => {
  api.query(input); return { data: api.report, isFetching: false, isError: false, refetch: vi.fn() };
} } } } }));
vi.mock("../client/src/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: api.lang }) }));
vi.mock("../client/src/components/ui/dialog", () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => createElement("div", {}, children);
  return { Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? createElement("div", { role: "dialog" }, children) : null, DialogContent: wrapper, DialogTitle: wrapper, DialogDescription: wrapper, DialogClose: wrapper };
});
const line = (patch: Partial<UnifiedLine> = {}): UnifiedLine => ({ key: "voucher:v1", section: "voucher", sourceId: "v1", ref: "VOUCHER-1", date: "٢٠٢٦-١٢-٠٢", label: "Independent receipt", currency: "IQD", amount: "9007199254740993.12", remaining: null, side: null, due: null, paid: null, method: "cash", reversalOf: null, incomplete: false, ...patch });
const fixture = (): UnifiedReport => ({
  party: { id: "party-1", name: "Party", code: "P-1", phone: null, kind: "person", version: 1, links: [] },
  address: null, note: null, createdAt: "٢٠٢٦-٠١-٠١", incomplete: false, restricted: false,
  totals: [
    { currency: "IQD", receivable: "321.00", payable: "70.00", net: "251.00", late: "1.00", undated: "2.00", contracts: "3.00", incomplete: false },
    { currency: "USD", receivable: "4.50", payable: "1.00", net: "3.50", late: "0.00", undated: "0.00", contracts: "0.00", incomplete: false },
  ], lines: [line()], total: 1, sections: ["voucher", "debt"],
});
const snapshot = (lang: UnifiedLanguage, full = false): UnifiedExportSnapshot => ({
  key: "period-1", report: { ...fixture(), ...(full ? { fullExport: true as const } : {}) }, lang,
  filters: { ...initialUnifiedFilters(), from: "2026-12-01", to: "2026-12-03", section: "voucher" },
  ...(full ? { scope: "all-filtered" as const } : {}),
});
let root: Root | undefined, host: HTMLDivElement | undefined;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  api.lang = "en"; api.report = fixture(); api.query.mockClear(); sessionStorage.clear();
});
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; host?.remove(); host = undefined; vi.restoreAllMocks(); });
async function mount() {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root!.render(createElement(UnifiedReportView, { id: "party-1" })));
}
async function input(element: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("period labels: unified current totals remain independent of date-filtered rows", () => {
  it.each(["ar", "en", "ckb"] as const)("shows explicit current/not-period-closing scope and independent vouchers in actual filtered UI: %s", async lang => {
    api.lang = lang; const before = JSON.stringify(api.report), l = unifiedWords(lang);
    await mount();
    const dates = host!.querySelectorAll<HTMLInputElement>('input[type="date"]');
    dates.forEach(date => { expect(date.lang).toBe("en"); expect(date.dir).toBe("ltr"); });
    await input(dates[0], "2026-12-01"); await input(dates[1], "2026-12-03");
    await act(async () => { host!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(api.query.mock.lastCall![0]).toMatchObject({ id: "party-1", from: "2026-12-01", to: "2026-12-03" });
    expect(host!.textContent).toContain(l.summary); expect(host!.textContent).toContain(l.summaryScope); expect(host!.textContent).toContain(l.voucherScope);
    expect(host!.textContent).toContain(unifiedSections(lang).voucher);
    expect(host!.textContent).toContain("321.00 IQD"); expect(host!.textContent).toContain("4.50 USD");
    expect(host!.querySelectorAll(".xm-unified-report__currency")).toHaveLength(2);
    expect(host!.querySelector("tbody tr")!.textContent).toContain("2026-12-02");
    expect(host!.querySelector("tbody tr")!.textContent).toContain("9007199254740993.12");
    const cells = host!.querySelectorAll("tbody tr td");
    expect(cells[7].textContent).toBe(l.unavailable); expect(cells[8].textContent).toBe(l.unavailable);
    host!.querySelectorAll<HTMLElement>(".xm-unified-report__currency dd").forEach(value => expect(value.style.color).toBe("rgb(0, 0, 0)"));
    expect((cells[5] as HTMLElement).style.color).toBe("rgb(0, 0, 0)");
    expect(JSON.stringify(api.report)).toBe(before);
    const write = vi.fn(), print = vi.fn();
    const popup = { opener: window, closed: false, focus: vi.fn(), print, close: vi.fn(), document: { open: vi.fn(), write, close: vi.fn(), fonts: { ready: Promise.resolve() } } };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    const printButton = Array.from(host!.querySelectorAll("button")).find(button => button.textContent === l.print)!;
    await act(async () => printButton.click());
    expect(print).toHaveBeenCalledOnce();
    expect(write.mock.calls[0][0]).toContain("2026-12-01 — 2026-12-03");
    expect(write.mock.calls[0][0]).toContain(l.summaryScope); expect(write.mock.calls[0][0]).toContain(l.voucherScope);
    expect(write.mock.calls[0][0]).toContain("321.00"); expect(write.mock.calls[0][0]).toContain("4.50");
  });

  it.each(["ar", "en", "ckb"] as const)("preserves exact current totals and absent voucher balances in page and full Excel/print exports: %s", async lang => {
    const l = unifiedWords(lang);
    for (const full of [false, true]) {
      const s = snapshot(lang, full), before = JSON.stringify(s);
      const metadata = unifiedMetadata(s.report, s.filters, lang, full), html = buildUnifiedPrintHtml(s);
      const workbook = await buildUnifiedWorkbook(s), excel = JSON.stringify(workbook.model);
      for (const output of [JSON.stringify(metadata), html, excel]) {
        expect(output).toContain(l.summaryScope); expect(output).toContain(l.voucherScope);
        expect(output).toContain("321.00"); expect(output).toContain("4.50");
        expect(output).toContain("IQD"); expect(output).toContain("USD");
        expect(output).toContain("2026-12-01 — 2026-12-03");
      }
      expect(metadata.filter(row => row[0] === l.summary && row[2] === l.receivable)).toEqual([
        [l.summary, "IQD", l.receivable, "321.00"], [l.summary, "USD", l.receivable, "4.50"],
      ]);
      const rows = workbook.worksheets[1];
      expect(rows.getCell("A2").value).toBe("2026-12-02"); expect(rows.getCell("F2").value).toBe("9007199254740993.12");
      expect(rows.getCell("H2").value).toBe(l.unavailable); expect(rows.getCell("I2").value).toBe(l.unavailable);
      expect(html).toContain("color:#000;background:#fff");
      workbook.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => {
        expect(cell.formula).toBeUndefined(); expect(cell.font.color?.argb).toBe("FF000000"); expect(cell.numFmt).toBe("@");
      })));
      const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
      const mod = await import("exceljs"), decoded = new (mod.default ?? mod).Workbook();
      await decoded.xlsx.load(bytes as any);
      expect(decoded.worksheets[1].getCell("F2").value).toBe("9007199254740993.12");
      expect(decoded.worksheets[1].getCell("H2").value).toBe(l.unavailable);
      expect(JSON.stringify(s)).toBe(before);
      const print = vi.fn(), write = vi.fn();
      const popup = { opener: null, closed: false, focus: vi.fn(), print, close: vi.fn(), document: { open: vi.fn(), write, close: vi.fn(), fonts: { ready: Promise.resolve() } } };
      expect(await printUnifiedPage(s, () => true, popup as unknown as Window)).toBe(true);
      expect(write).toHaveBeenCalledWith(html); expect(print).toHaveBeenCalledOnce();
    }
  });

  it("never fabricates zero totals or dates when evidence is absent", async () => {
    const s = snapshot("ar"); s.report.totals = [];
    const metadata = unifiedMetadata(s.report, s.filters, s.lang), l = unifiedWords(s.lang);
    expect(metadata).toContainEqual([l.noTotals]); expect(metadata.some(row => row[0] === l.summary)).toBe(false);
    const row = line({ date: null, due: null });
    expect(unifiedLineValue(row, "date", "ar")).toBe(l.unavailable);
    expect(unifiedLineValue(row, "remaining", "ar")).toBe(l.unavailable);
    expect(unifiedLineValue(row, "due", "ar")).toBe(l.unavailable);
    expect(unifiedLineValue(line({ due: "۲۰۲۷-۰۱-۳۱", dueState: "future" }), "due", "ar")).toContain("2027-01-31");
  });
});
