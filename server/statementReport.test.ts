/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { Report, type ReportData } from "../client/src/components/statements/Report";
import { buildReportCsv, buildReportHtml, buildReportWorkbook, buildReportXlsx, printReport, reportFilename, safeReportCsvCell } from "../client/src/components/statements/reportExports";
import { formatReportMoney, reportDirection, reportLabels, reportScope, selectReport } from "../client/src/components/statements/reportModel";

const fixture = (): ReportData => ({
  title: "Account statement", identity: "Customer <A>", period: "2026-12-01 — 2026-12-17", status: "review",
  warnings: ["Unverified opening balance"], summary: [{ label: "Supplied balance", value: "9,999 IQD" }],
  rows: [
    { date: "2026-12-01", type: "opening", description: "Opening", reference: "OPEN-1", currency: "IQD", amount: 100, balance: null },
    { date: "2026-12-02", type: "sale", description: "Phone", reference: "INV-2", currency: "USD", amount: 50, balance: 777 },
    { date: "2026-12-03", type: "payment", description: "Received", reference: "PAY-3", currency: "IQD", amount: -40, balance: 9999 },
    { date: "2026-12-04", type: "sale", description: "Accessory", reference: "INV-4", currency: "IQD", amount: 20, balance: 12 },
  ],
  documents: [{ id: "doc-1", kind: "sale", date: "2026-12-04", reference: "REF-ONLY", description: "Reference, never posted", iqd: 9000000, usd: null }],
  notes: ["Keep the original reference."],
});
let root: Root | undefined, container: HTMLDivElement | undefined;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); root = undefined; container = undefined; vi.restoreAllMocks(); });
async function mount(data = fixture(), compact = false, lang: "en" | "ar" | "ckb" = "en") {
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  await act(async () => root!.render(createElement(Report, { data, compact, lang })));
  return container;
}
async function change(select: HTMLSelectElement, value: string) {
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}

describe("statement report: scope and supplied accounting values", () => {
  it("preserves order, supplied balances and input without computing totals", () => {
    const data = fixture(), before = JSON.stringify(data);
    const s = selectReport(data, { currency: "IQD", type: "sale" });
    expect(s.rows).toEqual([data.rows[3]]); expect(s.rows[0].balance).toBe(12);
    expect(JSON.stringify(data)).toBe(before);
    expect(reportScope(data, "en", { currency: "IQD", type: "sale" })).toContain("1/4");
    expect(data.summary[0].value).toBe("9,999 IQD");
  });
  it("does not mix reference documents into ledger or summary; documents are unfiltered", () => {
    const data = fixture();
    expect(selectReport(data).documents).toEqual([]);
    const s = selectReport(data, { mode: "comprehensive", currency: "USD" });
    expect(s.rows).toHaveLength(1); expect(s.documents).toEqual(data.documents);
    expect(selectReport(data, { mode: "summary" }).rows).toEqual([]);
  });
  it("renders unknown rather than zero and uses an explicit sign for amounts", () => {
    expect(formatReportMoney(null, "IQD", "en")).toBe("Unknown");
    expect(formatReportMoney(NaN, "USD", "en")).toBe("Unknown");
    expect(formatReportMoney(20, "IQD", "en", true)).toBe("+20 IQD");
    expect(formatReportMoney(-40, "IQD", "en", true)).toBe("-40 IQD");
    expect(formatReportMoney(0, "USD", "en", true)).toBe("0.00 USD");
  });
  it.each(["en", "ar", "ckb"] as const)("has complete localized UI labels and direction for %s", lang => {
    const labels = reportLabels(lang);
    Object.values(labels).forEach(value => expect(value.length).toBeGreaterThan(0));
    expect(reportDirection(lang)).toBe(lang === "en" ? "ltr" : "rtl");
    const html = renderToStaticMarkup(createElement(Report, { data: fixture(), lang }));
    expect(html).toContain(`dir="${reportDirection(lang)}"`); expect(html).toContain(labels.period);
    expect(html).toContain(labels.review); expect(html).toContain(labels.unknown);
  });
});

describe("statement report: safe exports", () => {
  it("escapes all untrusted HTML, retains period, warnings, notes and references", () => {
    const data = fixture();
    data.title = '<script>alert("x")</script>'; data.rows[0].description = '<img src=x onerror="boom()">';
    data.documents![0].reference = '<svg onload="boom()">';
    const html = buildReportHtml(data, "en", { mode: "comprehensive" });
    expect(html).not.toContain("<script>"); expect(html).not.toContain("<img"); expect(html).not.toContain("<svg");
    expect(html).toContain("&lt;script&gt;"); expect(html).toContain("Content-Security-Policy");
    expect(html).toContain(data.period); expect(html).toContain(data.warnings[0]); expect(html).toContain(data.notes![0]); expect(html).toContain("INV-2");
    expect(html).toContain("Unknown"); expect(html).toContain("read-only");
  });
  it("exports selected scope without rewriting original summaries or balances", () => {
    const data = fixture(), options = { mode: "comprehensive" as const, currency: "USD" as const };
    const html = buildReportHtml(data, "en", options), csv = buildReportCsv(data, "en", options);
    for (const output of [html, csv]) {
      expect(output).toContain("Filtered rows: 1/4"); expect(output).toContain("9,999 IQD");
      expect(output).toContain("INV-2"); expect(output).not.toContain("PAY-3"); expect(output).toContain("REF-ONLY");
      expect(output).toContain(output === html ? "9,000,000 IQD" : "9000000");
    }
    expect(csv).toContain('"777"');
  });
  it.each(["=SUM(1,2)", "+cmd", "-cmd", "@SUM(1)", "  =1+1", "\t=1+1", "\r=1+1", "\n=1+1", "\u0000=1"])("neutralizes CSV formula text %j", value => {
    expect(safeReportCsvCell(value)).toMatch(/^"'/);
  });
  it("quotes commas, quotes and newlines and preserves signed numeric amounts", () => {
    expect(safeReportCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    expect(safeReportCsvCell(-40)).toBe('"-40"');
    const csv = buildReportCsv(fixture(), "en"); expect(csv.startsWith("\uFEFF")).toBe(true); expect(csv.endsWith("\r\n")).toBe(true);
  });
  it("summary view excludes detailed rows and documents but keeps metadata", () => {
    const data = fixture();
    for (const output of [buildReportHtml(data, "ckb", { mode: "summary" }), buildReportCsv(data, "ckb", { mode: "summary" })]) {
      expect(output).not.toContain("INV-2"); expect(output).not.toContain("REF-ONLY"); expect(output).toContain("9,999 IQD"); expect(output).toContain(data.period);
    }
  });
  it("creates a real XLSX and round-trips numeric amounts, unknown balances and literal formula strings", async () => {
    const data = fixture(); data.identity = "=HYPERLINK(\"evil\")"; data.rows[0].reference = "=1+1";
    const workbook = await buildReportWorkbook(data, "en", { mode: "comprehensive" });
    expect(workbook.worksheets).toHaveLength(3);
    expect(workbook.worksheets[0].getCell("B2").value).toBe(data.identity);
    expect(workbook.worksheets[1].getCell("D2").value).toBe("=1+1");
    expect(workbook.worksheets[1].getCell("G2").value).toBe("Unknown");
    expect(workbook.worksheets[1].getCell("F4").value).toBe(-40);
    workbook.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => expect(cell.formula).toBeUndefined())));
    const bytes = await buildReportXlsx(data, "en", { mode: "comprehensive" }); expect(Array.from(bytes.slice(0, 2))).toEqual([80, 75]);
    const mod = await import("exceljs"); const decoded = new (mod.default ?? mod).Workbook();
    await decoded.xlsx.load(bytes as any);
    expect(decoded.worksheets[1].getCell("D2").value).toBe("=1+1");
    expect(decoded.worksheets[1].getCell("G5").value).toBe(12);
    expect(decoded.worksheets[2].getCell("F3").value).toBe(9000000);
  });
  it("XLSX filters only ledger rows and sets RTL while preserving summaries", async () => {
    const wb = await buildReportWorkbook(fixture(), "ar", { mode: "comprehensive", currency: "USD" });
    expect(wb.worksheets[1].rowCount).toBe(2); expect(wb.worksheets[1].getCell("G2").value).toBe(777);
    expect(wb.worksheets[0].getCell("C9").value).toBe("9,999 IQD");
    expect(wb.worksheets[2].getCell("D3").value).toBe("REF-ONLY");
    expect(wb.worksheets[1].views[0].rightToLeft).toBe(true);
  });
  it("sanitizes download filenames", () => { const data = fixture(); data.title = '../bad:<name>\u0000'; expect(reportFilename(data, "xlsx")).not.toMatch(/[\\/:<>\u0000]/); });
  it("reports blocked popups rather than silently dropping PDF export", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    await expect(printReport(fixture(), "en")).rejects.toThrow(reportLabels("en").popupError);
  });
  it("prints an isolated escaped document with its opener detached", async () => {
    const write = vi.fn(), close = vi.fn(), focus = vi.fn(), print = vi.fn();
    const popup = { opener: window, closed: false, close, focus, print, document: { open: vi.fn(), write, close: vi.fn(), fonts: { ready: Promise.resolve() } } };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    await printReport(fixture(), "ar"); expect(popup.opener).toBeNull(); expect(write).toHaveBeenCalledWith(expect.stringContaining('dir="rtl"')); expect(print).toHaveBeenCalledOnce(); expect(focus).toHaveBeenCalledOnce(); expect(close).not.toHaveBeenCalled();
  });
});

describe("statement report: interactive component", () => {
  it("compact mode shows only last three rows and never renders export or filter controls", async () => {
    const el = await mount(fixture(), true);
    expect(el.querySelectorAll("tbody tr")).toHaveLength(3); expect(el.textContent).not.toContain("OPEN-1");
    expect(el.textContent).toContain("INV-2"); expect(el.textContent).toContain("9,999 IQD");
    expect(el.textContent).toContain("Preview only"); expect(el.textContent).toContain("Unverified opening balance");
    expect(el.querySelector("button")).toBeNull(); expect(el.querySelector("select")).toBeNull(); expect(el.querySelector(".xm-report__documents")).toBeNull();
  });
  it("combines filters, keeps original summary and marks scope; comprehensive documents remain read-only", async () => {
    const el = await mount(); const selects = el.querySelectorAll("select");
    await change(selects[1], "IQD"); await change(selects[2], "sale");
    expect(el.querySelectorAll(".xm-report__transactions tbody tr")).toHaveLength(1);
    expect(el.textContent).toContain("Filtered rows: 1/4"); expect(el.textContent).toContain("9,999 IQD");
    await change(selects[0], "comprehensive"); expect(el.textContent).toContain("REF-ONLY");
    expect(el.querySelector(".xm-report__documents button")).toBeNull();
    expect(el.querySelector(".xm-report__scroll")?.getAttribute("tabindex")).toBe("0");
    await change(selects[0], "summary"); expect(el.querySelector(".xm-report__transactions")).toBeNull(); expect(el.querySelector(".xm-report__documents")).toBeNull();
  });
  it("handles empty data and comprehensive view without reference documents", async () => {
    const data = fixture(); data.rows = []; data.documents = undefined; data.summary = [];
    const el = await mount(data); expect(el.textContent).toContain("No rows in this scope."); expect(el.textContent).toContain("No summary supplied.");
    await change(el.querySelector("select")!, "comprehensive"); expect(el.textContent).toContain("No reference documents supplied.");
  });
  it("surfaces a localized print failure via accessible alert", async () => {
    vi.spyOn(window, "open").mockReturnValue(null); const el = await mount();
    await act(async () => { (el.querySelector("button") as HTMLButtonElement).click(); });
    expect(el.querySelector('[role="alert"]')?.textContent).toBe(reportLabels("en").popupError);
    expect(el.querySelector("button")?.disabled).toBe(false);
  });
});

describe("statement report: isolated source contracts", () => {
  it("provides namespaced responsive, dark, keyboard and print-preview safeguards", () => {
    const css = readFileSync(`${process.cwd()}/client/src/components/statements/report.css`, "utf8");
    expect(css).toContain("max-width: 1120px"); expect(css).toContain("min-width: 0");
    expect(css).toContain("@container (max-width: 480px)"); expect(css).toContain(".dark .xm-report");
    expect(css).toContain(":focus-visible"); expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain(".xm-report--compact { display: none; }");
  });
  it("typechecks only the new report module and its helpers without emitting files", () => {
    const entry = `${process.cwd()}/client/src/components/statements/Report.tsx`;
    const program = ts.createProgram([entry], {
      noEmit: true, strict: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, types: [],
      lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    });
    const diagnostics = ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    expect(diagnostics).toEqual([]);
  }, 20000);
});
