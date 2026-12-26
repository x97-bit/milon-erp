/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnifiedLine, UnifiedReport } from "../shared/unified";
import { UnifiedReportView } from "../client/src/components/statements/UnifiedReportView";
import { buildUnifiedPrintHtml, buildUnifiedWorkbook, downloadUnifiedExcel, printUnifiedPage } from "../client/src/components/statements/unifiedReportExports";
import { initialUnifiedFilters, permittedUnifiedLines, unifiedLineValue, unifiedRequestKey, validUnifiedPeriod, verifiedUnifiedReport, withFreshUnifiedExport, type UnifiedExportSnapshot } from "../client/src/components/statements/unifiedReportModel";
import { unifiedWords } from "../client/src/components/statements/unifiedReportWords";

const state = vi.hoisted(() => ({ data: undefined as UnifiedReport | undefined, fetching: false, error: false, locale: "en" as "en" | "ar" | "ckb", query: vi.fn(), refetch: vi.fn(), exportCheck: undefined as (() => boolean) | undefined, release: undefined as (() => void) | undefined }));
vi.mock("../client/src/lib/trpc", () => ({ trpc: { unified: { statement: { useQuery: (input: unknown, options: unknown) => {
  state.query(input, options); return { data: state.data, isFetching: state.fetching, isError: state.error, refetch: state.refetch };
} } } } }));
vi.mock("../client/src/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale }) }));
vi.mock("../client/src/components/ui/dialog", async () => {
  const React = await import("react");
  const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement("div", {}, children);
  return { Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? React.createElement("div", { role: "dialog" }, children) : null, DialogContent: wrapper, DialogTitle: wrapper, DialogDescription: wrapper, DialogClose: wrapper };
});
vi.mock("../client/src/components/statements/unifiedReportExports", async importOriginal => {
  const actual = await importOriginal<typeof import("../client/src/components/statements/unifiedReportExports")>();
  return { ...actual, downloadUnifiedExcel: vi.fn(async (_snapshot: unknown, current: () => boolean) => {
    state.exportCheck = current;
    await new Promise<void>(resolve => { state.release = resolve; });
    return current();
  }) };
});
const line = (section: UnifiedLine["section"] = "sale", key = "sale:1"): UnifiedLine => ({ key, section, sourceId: "doc-1", ref: "INV-1", date: "2026-12-01", label: "Allowed row", currency: "IQD", amount: "9007199254740993.12", remaining: "40", side: "receivable", due: null, paid: "20", method: null, reversalOf: null, incomplete: false });
const fixture = (id = "party-1"): UnifiedReport => ({ party: { id, name: `Name ${id}`, code: "P-1", phone: null, kind: "person", version: 2, links: [{ role: "customer", sourceKey: "customer:c1", name: "Customer one" }] }, address: null, note: "Read-only", createdAt: "2026-12-01", totals: [{ currency: "IQD", receivable: "123456", payable: "456", net: "123000", late: "100", undated: "200", contracts: "300", incomplete: false }, { currency: "USD", receivable: "10.50", payable: "1.00", net: "9.50", late: "0", undated: "0", contracts: "0", incomplete: false }], lines: [line()], total: 65, sections: ["sale", "debt"], incomplete: false, restricted: false });
const snapshot = (report = fixture()): UnifiedExportSnapshot => ({ key: "request", report, filters: initialUnifiedFilters(), lang: "en" });
let root: Root | undefined, host: HTMLDivElement | undefined;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.data = fixture(); state.fetching = false; state.error = false; state.locale = "en"; state.query.mockClear(); state.exportCheck = undefined; state.release = undefined; sessionStorage.clear();
});
afterEach(async () => { await act(async () => { state.release?.(); root?.unmount(); }); root = undefined; host?.remove(); host = undefined; vi.clearAllMocks(); });
async function mount(id = "party-1") {
  if (!host) { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); }
  await act(async () => root!.render(createElement(UnifiedReportView, { id })));
  return host;
}
function button(label: string) { return Array.from(host!.querySelectorAll("button")).find(element => element.textContent === label)!; }
async function click(element: HTMLElement) { await act(async () => element.click()); }

describe("unified profile: identity, sections and switching", () => {
  it("renders current dual summaries without deriving them from rows; uses one-based server paging", async () => {
    await mount();
    expect(host!.textContent).toContain("123456 IQD"); expect(host!.textContent).toContain("10.50 USD");
    expect(host!.textContent).toContain("independent of row filters"); expect(host!.textContent).toContain("Page 1 of 3");
    expect(state.query.mock.lastCall![0]).toEqual({ id: "party-1", page: 1, limit: 30 });
    expect(state.query.mock.lastCall![1]).toMatchObject({ placeholderData: undefined, retry: false });
    await click(button("Next")); expect(state.query.mock.lastCall![0]).toMatchObject({ page: 2, limit: 30 });
    await click(button("Debts")); expect(state.query.mock.lastCall![0]).toMatchObject({ section: "debt", page: 1 });
    expect(host!.textContent).toContain("123456 IQD"); expect(host!.textContent).not.toContain("INV-1");
  });
  it("hides unauthorized sections and rows and opens only permitted row details", async () => {
    state.data!.lines.push({ ...line("purchase", "purchase:2"), ref: "SECRET-PURCHASE" });
    await mount(); expect(host!.textContent).not.toContain("Purchases"); expect(host!.textContent).not.toContain("SECRET-PURCHASE");
    await click(button("Document details")); expect(host!.querySelector('[role="dialog"]')?.textContent).toContain("doc-1");
    expect(host!.querySelector('[role="dialog"]')?.textContent).toContain("not the full original document");
  });
  it("immediately suppresses previous identity details and exports when id switches, even without a key", async () => {
    await mount(); await click(button("Document details")); await mount("party-2");
    expect(host!.textContent).not.toContain("Name party-1"); expect(host!.querySelector('[role="dialog"]')).toBeNull();
    expect(button("Excel · current page").disabled).toBe(true); expect(host!.textContent).toContain("identity could not be verified");
    state.data = fixture("party-2"); await mount("party-2");
    expect(host!.textContent).toContain("Name party-2"); expect(button("Excel · current page").disabled).toBe(false);
    expect(state.query.mock.lastCall![0]).toMatchObject({ id: "party-2", page: 1 });
  });
  it("disables exports for fetching, failures and changed stores", async () => {
    await mount(); state.fetching = true; await mount(); expect(button("Excel · current page").disabled).toBe(true); expect(host!.textContent).not.toContain("INV-1");
    state.fetching = false; state.error = true; await mount(); expect(button("Excel · current page").disabled).toBe(true);
    state.error = false; sessionStorage.setItem("currentStoreId", "another-store"); await mount(); expect(button("Excel · current page").disabled).toBe(true);
  });
  it("invalidates an in-flight export after identity switch and unmount", async () => {
    await mount(); await click(button("Excel · current page")); expect(downloadUnifiedExcel).toHaveBeenCalledTimes(1);
    expect(state.exportCheck?.()).toBe(true); state.data = fixture("party-2"); await mount("party-2"); expect(state.exportCheck?.()).toBe(false);
    await act(async () => { state.release?.(); });
    await click(button("Excel · current page")); expect(state.exportCheck?.()).toBe(true);
    await act(async () => root!.unmount()); root = undefined; expect(state.exportCheck?.()).toBe(false);
  });
  it("does not resurrect an earlier export when switching away and back to the same report object", async () => {
    const original = state.data!; await mount(); await click(button("Excel · current page"));
    const oldCheck = state.exportCheck!; expect(oldCheck()).toBe(true);
    state.data = fixture("party-2"); await mount("party-2"); state.data = original; await mount();
    expect(oldCheck()).toBe(false);
  });
  it.each(["ar", "en", "ckb"] as const)("uses localized labels and direction for %s", async lang => {
    state.locale = lang; state.data!.incomplete = true; state.data!.restricted = true; await mount();
    expect(host!.querySelector("article")?.getAttribute("dir")).toBe(lang === "en" ? "ltr" : "rtl");
    expect(host!.textContent).toContain(unifiedWords(lang).incomplete); expect(host!.textContent).toContain(unifiedWords(lang).restricted);
  });
});

describe("unified profile: isolated export helpers", () => {
  it("validates canonical dates, identities and request keys", () => {
    expect(validUnifiedPeriod("2026-02-29")).toBe(false); expect(validUnifiedPeriod("2024-02-29", "2024-03-01")).toBe(true);
    expect(validUnifiedPeriod("2026-12-20", "2026-12-01")).toBe(false); expect(validUnifiedPeriod("12/01/2026")).toBe(false);
    expect(verifiedUnifiedReport(fixture(), "party-2")).toBe(false);
    expect(unifiedRequestKey("party-1", initialUnifiedFilters(), "en")).not.toBe(unifiedRequestKey("party-2", initialUnifiedFilters(), "en"));
    expect(unifiedLineValue(line(), "amount", "en")).toBe("9007199254740993.12"); expect(unifiedLineValue(line(), "due", "en")).toBe("Unavailable");
  });
  it("exports no more than 30 permitted current-page rows and never fetches later pages", async () => {
    const report = fixture(); report.lines = Array.from({ length: 35 }, (_, i) => ({ ...line("sale", `sale:${i}`), ref: `INV-${i}` }));
    report.lines.unshift({ ...line("purchase"), ref: "FORBIDDEN" });
    expect(permittedUnifiedLines(report, initialUnifiedFilters())).toHaveLength(30);
    const workbook = await buildUnifiedWorkbook(snapshot(report));
    expect(workbook.worksheets).toHaveLength(2); expect(workbook.worksheets[1].rowCount).toBe(31);
    expect(JSON.stringify(workbook.model)).not.toContain("FORBIDDEN"); expect(JSON.stringify(workbook.model)).not.toContain("INV-30");
    expect(JSON.stringify(workbook.model)).toContain("123456"); expect(state.query).not.toHaveBeenCalled();
  });
  it("writes real XLSX with literal formula-like strings, exact decimal text and RTL", async () => {
    const s = snapshot(); s.lang = "ckb"; s.report.party.name = '=HYPERLINK("evil")'; s.report.lines[0].ref = "\t=1+1";
    const workbook = await buildUnifiedWorkbook(s);
    expect(workbook.worksheets[0].getCell("B2").value).toBe(s.report.party.name);
    expect(workbook.worksheets[1].getCell("B2").value).toBe("\t=1+1"); expect(workbook.worksheets[1].getCell("F2").value).toBe("9007199254740993.12");
    workbook.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => expect(cell.formula).toBeUndefined())));
    expect(workbook.worksheets[1].views[0].rightToLeft).toBe(true);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer()); expect(Array.from(bytes.slice(0, 2))).toEqual([80, 75]);
  });
  it("escapes print HTML and labels current totals and current-page-only scope", () => {
    const s = snapshot(); s.report.party.name = '<img src=x onerror="boom()">'; s.report.lines[0].label = "<script>bad()</script>"; s.report.incomplete = true; s.report.restricted = true;
    const html = buildUnifiedPrintHtml(s);
    expect(html).not.toContain("<img"); expect(html).not.toContain("<script>"); expect(html).toContain("&lt;img"); expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("this page only"); expect(html).toContain("Current overall totals"); expect(html).toContain("Incomplete evidence"); expect(html).toContain("hidden by permissions");
  });
  it("closes a pending print window if identity changes while fonts load", async () => {
    let resolve!: () => void, current = true;
    const popup = { opener: "parent" as unknown, closed: false, focus: vi.fn(), print: vi.fn(), close: vi.fn(), document: { open: vi.fn(), write: vi.fn(), close: vi.fn(), fonts: { ready: new Promise<void>(r => { resolve = r; }) } } };
    const open = vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    try {
      const pending = printUnifiedPage(snapshot(), () => current); expect(popup.opener).toBeNull();
      current = false; resolve(); expect(await pending).toBe(false); expect(popup.close).toHaveBeenCalledOnce(); expect(popup.print).not.toHaveBeenCalled();
    } finally { open.mockRestore(); }
  });
  it("rechecks freshness after async serialization and suppresses stale delivery", async () => {
    let current = true, resolve!: (value: string) => void; const deliver = vi.fn();
    const pending = withFreshUnifiedExport(snapshot(), () => current, () => new Promise<string>(r => { resolve = r; }), deliver);
    current = false; resolve("old bytes"); expect(await pending).toBe(false); expect(deliver).not.toHaveBeenCalled();
    const prepare = vi.fn(async () => "bytes"); expect(await withFreshUnifiedExport(snapshot(), () => false, prepare, deliver)).toBe(false); expect(prepare).not.toHaveBeenCalled();
    expect(await withFreshUnifiedExport(snapshot(), () => true, prepare, deliver)).toBe(true); expect(deliver).toHaveBeenCalledWith("bytes");
  });
});
