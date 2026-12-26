/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import type { UnifiedLine, UnifiedReport } from "../shared/unified";
import type { Tx } from "./unifiedDirectory";
import type { TRPCContext } from "./trpc";
import { readStatement, statementSchema } from "./unifiedStatement";
import { UnifiedReportView } from "../client/src/components/statements/UnifiedReportView";
import { buildUnifiedPrintHtml, buildUnifiedWorkbook, downloadUnifiedExcel, unifiedExportFilename } from "../client/src/components/statements/unifiedReportExports";
import { initialUnifiedFilters, verifiedUnifiedFullReport, type UnifiedExportSnapshot } from "../client/src/components/statements/unifiedReportModel";

const state = vi.hoisted(() => ({
  data: undefined as UnifiedReport | undefined, fetching: false,
  fetch: vi.fn<(input: unknown) => Promise<UnifiedReport>>(), utils: vi.fn(),
  authorized: vi.fn(), byId: vi.fn(), requireParty: vi.fn(),
  download: vi.fn(), current: undefined as (() => boolean) | undefined,
  release: undefined as ((report: UnifiedReport) => void) | undefined,
}));
vi.mock("./unifiedDirectory", async () => {
  const { z } = await import("zod");
  return {
    identityId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    pagination: { q: z.string().trim().max(140).default(""), page: z.number().int().min(1).max(1000000).default(1), limit: z.number().int().min(1).max(50).default(20) },
    authorized: state.authorized, byId: state.byId,
    rows: async (tx: Tx, query: SQL) => (await tx.execute(query))[0],
  };
});
vi.mock("./partyAccess", () => ({ requireParty: state.requireParty, partyDenied: () => { throw Error("DENIED"); } }));
vi.mock("./unifieddocs", () => ({ docs: () => [] }));
vi.mock("./unifiedclaims", () => ({ claims: () => [] }));
vi.mock("./unifiedsup", () => ({ sup: () => [] }));
vi.mock("./unifiedcourier", () => ({ courier: () => [] }));
vi.mock("../client/src/lib/trpc", () => ({ trpc: {
  useUtils: () => { state.utils(); return { unified: { statement: { fetch: state.fetch } } }; },
  unified: { statement: { useQuery: () => ({ data: state.data, isFetching: state.fetching, isError: false, refetch: vi.fn() }) } },
} }));
vi.mock("../client/src/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: "en" }) }));
vi.mock("../client/src/components/ui/dialog", () => ({ Dialog: () => null, DialogClose: () => null, DialogContent: () => null, DialogDescription: () => null, DialogTitle: () => null }));
vi.mock("../client/src/components/statements/unifiedReportExports", async importOriginal => {
  const actual = await importOriginal<typeof import("../client/src/components/statements/unifiedReportExports")>();
  return { ...actual, downloadUnifiedExcel: vi.fn(async (snapshot: UnifiedExportSnapshot, current: () => boolean) => { state.download(snapshot); state.current = current; return current(); }) };
});
const line = (i: number): UnifiedLine => ({ key: `document:${i}`, section: "document", sourceId: `${i}`, ref: `DOC-${i}`, date: "2026-12-01", label: "<script>literal</script>", currency: null, amount: null, remaining: null, side: null, due: null, paid: null, method: null, reversalOf: null, incomplete: false });
const report = (count = 31): UnifiedReport => ({ fullExport: true, party: { id: "party-1", code: "P-1", name: "Name", phone: null, kind: "person", version: 2, links: [] }, address: null, note: null, createdAt: "2026-12-01", totals: [], total: count, lines: Array.from({ length: count }, (_, i) => line(i)), sections: ["document"], incomplete: false, restricted: true });
const snapshot = (value = report()): UnifiedExportSnapshot => ({ key: "key", report: value, filters: initialUnifiedFilters(), lang: "en", scope: "all-filtered" });
let host: HTMLDivElement | undefined, root: Root | undefined;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks(); sessionStorage.clear(); state.fetching = false; state.release = undefined; state.current = undefined;
  state.data = { ...report(), fullExport: undefined, lines: [line(0)] };
  state.fetch.mockImplementation(async () => report());
  state.authorized.mockResolvedValue({ storeId: "SYNTHETIC-STORE", rights: { phone: false, write: false, can: { debt: false, sale: false, maintenance: false, installment: false, supplier: false, delivery: false, voucher: false } } });
  state.byId.mockResolvedValue(report().party); state.requireParty.mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => { root?.unmount(); }); root = undefined; host?.remove(); host = undefined; vi.restoreAllMocks(); });
async function mount(id = "party-1") {
  if (!host) { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); }
  await act(async () => root!.render(createElement(UnifiedReportView, { id })));
}
function button(text: string) { return Array.from(host!.querySelectorAll("button")).find(b => b.textContent === text)!; }
async function click(text: string) { await act(async () => button(text).click()); }
const dialect = new MySqlDialect();
function transaction(count: number, selected = count) {
  const execute = vi.fn().mockResolvedValueOnce([[{ address: null, note: null, createdAt: "2026-12-01" }]])
    .mockResolvedValueOnce([[{ currency: null, n: String(count), bad: 0, known: 0, deliveryNet: null }]])
    .mockResolvedValueOnce([Array.from({ length: selected }, (_, i) => ({ ...line(i), copies: 1 }))]);
  return { tx: { execute } as unknown as Tx, execute };
}
const ctx = {} as TRPCContext;
describe("single-snapshot bounded server export", () => {
  it.each([false, "true", 1, null])("strictly rejects non-literal fullExport %s", fullExport => {
    expect(statementSchema.safeParse({ id: "party-1", fullExport }).success).toBe(false);
  });
  it("rejects unbounded limits, extra keys and non-first full pages", () => {
    for (const patch of [{ limit: 5000 }, { page: 2 }, { unknown: true }]) expect(statementSchema.safeParse({ id: "party-1", fullExport: true, ...patch }).success).toBe(false);
  });
  it("refuses oversize after count, before selecting any rows", async () => {
    const { tx, execute } = transaction(5001, 0);
    await expect(readStatement(tx, ctx, statementSchema.parse({ id: "party-1", fullExport: true }))).rejects.toThrow("UNIFIED_EXPORT_TOO_LARGE");
    expect(execute).toHaveBeenCalledTimes(2); expect(state.authorized).toHaveBeenCalledWith(tx, ctx); expect(state.requireParty).toHaveBeenCalledWith(tx, ctx, "party:party-1", false);
  });
  it("selects exactly one bounded 5,000-row result and preserves filters", async () => {
    const { tx, execute } = transaction(5000);
    const value = await readStatement(tx, ctx, statementSchema.parse({ id: "party-1", fullExport: true, limit: 30, q: "DOC", section: "document", from: "2026-12-01", to: "2026-12-21" }));
    expect(value.lines).toHaveLength(5000); expect(value.fullExport).toBe(true); expect(execute).toHaveBeenCalledTimes(3);
    const query = dialect.sqlToQuery(execute.mock.calls[2][0] as SQL);
    expect(query.sql).toMatch(/LIMIT \? OFFSET \?$/); expect(query.params.slice(-2)).toEqual([5000, 0]);
    expect(query.params).toContain("%doc%"); expect(query.params).toContain("document"); expect(query.params).toContain("2026-12-21");
  });
  it("keeps ordinary current-page SQL limited and offset on the server", async () => {
    const { tx, execute } = transaction(65, 30);
    const value = await readStatement(tx, ctx, statementSchema.parse({ id: "party-1", page: 2, limit: 30 }));
    expect(value.lines).toHaveLength(30); expect(value.fullExport).toBeUndefined();
    expect(dialect.sqlToQuery(execute.mock.calls[2][0] as SQL).params.slice(-2)).toEqual([30, 30]);
  });
  it("fails closed on mismatched full row count or unauthorized sections", async () => {
    const incomplete = transaction(31, 30);
    await expect(readStatement(incomplete.tx, ctx, statementSchema.parse({ id: "party-1", fullExport: true }))).rejects.toThrow("Conflicting financial evidence");
    const denied = transaction(31);
    await expect(readStatement(denied.tx, ctx, statementSchema.parse({ id: "party-1", fullExport: true, section: "sale" }))).rejects.toThrow("DENIED");
    expect(denied.execute).toHaveBeenCalledTimes(1);
  });
});
describe("full-filter scope, freshness and popup policy", () => {
  it("writes more than one page with explicit full-snapshot scope and safe literal strings", async () => {
    const s = snapshot(); const workbook = await buildUnifiedWorkbook(s);
    expect(workbook.worksheets[1].rowCount).toBe(32);
    expect(buildUnifiedPrintHtml(s)).toContain("All filtered rows · single snapshot");
    expect(buildUnifiedPrintHtml(s)).not.toContain("this page only"); expect(buildUnifiedPrintHtml(s)).not.toContain("<script>");
    expect(unifiedExportFilename(s)).toBe("unified-party-1-all-filtered.xlsx");
    expect(unifiedExportFilename({ ...s, scope: undefined })).toBe("unified-party-1-page-1.xlsx");
  });
  it("refuses incomplete, oversize, changed identity/version and hidden rows", () => {
    const s = snapshot(); expect(verifiedUnifiedFullReport(report(), s)).toBe(true);
    expect(verifiedUnifiedFullReport({ ...report(), fullExport: undefined }, s)).toBe(false);
    expect(verifiedUnifiedFullReport({ ...report(), total: 32 }, s)).toBe(false);
    expect(verifiedUnifiedFullReport({ ...report(), total: 5001 }, s)).toBe(false);
    expect(verifiedUnifiedFullReport({ ...report(), party: { ...report().party, version: 3 } }, s)).toBe(false);
    expect(verifiedUnifiedFullReport({ ...report(), party: { ...report().party, id: "party-2" } }, s)).toBe(false);
    expect(verifiedUnifiedFullReport({ ...report(), lines: [{ ...line(0), section: "sale" }] }, snapshot(report(1)))).toBe(false);
  });
  it("leaves page buttons first and never requires utilities before an explicit action", async () => {
    await mount(); expect(state.utils).not.toHaveBeenCalled();
    expect(Array.from(host!.querySelectorAll("button")).slice(0, 2).map(b => b.textContent)).toEqual(["Print current page / PDF", "Excel · current page"]);
    await click("Excel · all filtered rows"); expect(state.fetch).toHaveBeenCalledTimes(1);
    expect(state.fetch.mock.calls[0][0]).toEqual({ id: "party-1", page: 1, limit: 30, fullExport: true });
    expect(state.download.mock.calls[0][0].report.lines).toHaveLength(31);
  });
  it("invalidates a pending request when filters change", async () => {
    state.fetch.mockImplementation(() => new Promise(resolve => { state.release = resolve; }));
    await mount(); await click("Excel · all filtered rows"); await click("Next");
    await act(async () => { state.release!(report()); }); expect(downloadUnifiedExcel).not.toHaveBeenCalled();
  });
  it("invalidates a pending request when store changes", async () => {
    state.fetch.mockImplementation(() => new Promise(resolve => { state.release = resolve; }));
    await mount(); await click("Excel · all filtered rows"); sessionStorage.setItem("currentStoreId", "another-store");
    await act(async () => { state.release!(report()); }); expect(state.download).not.toHaveBeenCalled();
  });
  it("invalidates a pending request on unmount", async () => {
    state.fetch.mockImplementation(() => new Promise(resolve => { state.release = resolve; }));
    await mount(); await click("Excel · all filtered rows");
    await act(async () => { root!.unmount(); }); root = undefined;
    await act(async () => { state.release!(report()); }); expect(state.download).not.toHaveBeenCalled();
  });
  it("invalidates a pending request during refresh, even when the earlier report returns", async () => {
    state.fetch.mockImplementation(() => new Promise(resolve => { state.release = resolve; }));
    await mount(); await click("Excel · all filtered rows");
    state.fetching = true; await mount(); state.fetching = false; await mount();
    await act(async () => { state.release!(report()); }); expect(state.download).not.toHaveBeenCalled();
  });
  it("refuses changed permitted sections returned by the full snapshot", async () => {
    state.fetch.mockResolvedValueOnce({ ...report(), sections: ["document", "sale"] });
    await mount(); await click("Excel · all filtered rows"); expect(state.download).not.toHaveBeenCalled();
    expect(host!.textContent).toContain("Export could not be completed");
  });
  it("refuses known oversize without fetching and reports server oversize clearly", async () => {
    state.data!.total = 5001; await mount(); await click("Excel · all filtered rows"); expect(state.fetch).not.toHaveBeenCalled(); expect(host!.textContent).toContain("Narrow the filters");
    state.data!.total = 31; await mount(); state.fetch.mockRejectedValueOnce(Error("UNIFIED_EXPORT_TOO_LARGE"));
    await click("Excel · all filtered rows"); expect(host!.textContent).toContain("Narrow the filters");
  });
  it("reserves the print popup synchronously, before fetching, and blocks cleanly", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await mount(); await click("Print all filtered rows / PDF"); expect(open).toHaveBeenCalledOnce(); expect(state.fetch).not.toHaveBeenCalled(); expect(host!.textContent).toContain("Allow popups");
  });
  it("closes reserved popup after stale asynchronous response without printing", async () => {
    state.fetch.mockImplementation(() => new Promise(resolve => { state.release = resolve; }));
    const popup = { opener: "parent" as unknown, closed: false, close: vi.fn(), print: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    await mount(); await click("Print all filtered rows / PDF"); expect(popup.opener).toBeNull(); expect(state.fetch).toHaveBeenCalledOnce();
    await mount("party-2"); await act(async () => { state.release!(report()); });
    expect(popup.close).toHaveBeenCalled(); expect(popup.print).not.toHaveBeenCalled();
  });
  it("prints all rows through a synchronously reserved popup without closing a successful print", async () => {
    const popup = { opener: "parent" as unknown, closed: false, close: vi.fn(), focus: vi.fn(), print: vi.fn(),
      document: { open: vi.fn(), write: vi.fn(), close: vi.fn(), fonts: { ready: Promise.resolve() } } };
    vi.spyOn(window, "open").mockImplementation(() => {
      expect(state.fetch).not.toHaveBeenCalled(); return popup as unknown as Window;
    });
    await mount(); await click("Print all filtered rows / PDF");
    expect(popup.document.write.mock.calls[0][0]).toContain("DOC-30");
    expect(popup.print).toHaveBeenCalledOnce(); expect(popup.close).not.toHaveBeenCalled();
  });

});
