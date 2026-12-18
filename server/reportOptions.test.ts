/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { Report } from "../client/src/components/statements/Report";
import { buildReportCsv, buildReportHtml, buildReportWorkbook } from "../client/src/components/statements/reportExports";
import { previousReportPeriod, reportDetailFields, reportDocumentKey, reportTemplateFlags, reportTemplateKey, selectReport, type ReportData, type ReportOptions } from "../client/src/components/statements/reportModel";
import type { Card } from "./statementDirectory";

const h = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; input: any; enabled: boolean }>,
  replies: {} as Record<string, any>, fail: new Set<string>(), wrongComparison: false, wrongPage: false,
}));
function node(path: string): any {
  return new Proxy(() => undefined, { get(_target, property) {
    if (property === "useQuery") return (input: any, options?: { enabled?: boolean }) => {
      const enabled = options?.enabled !== false;
      h.calls.push({ path, input, enabled });
      const isError = enabled && h.fail.has(path);
      let data = enabled && !isError ? h.replies[path] : undefined;
      if (typeof data === "function") data = data(input);
      return { data, isError, isLoading: false, isFetching: false, refetch: vi.fn() };
    };
    return node(path ? `${path}.${String(property)}` : String(property));
  } });
}
vi.mock("@/lib/trpc", () => ({ trpc: node("") }));
import { StatementBody } from "../client/src/components/statements/StatementBody";

const fixture = (): ReportData => ({
  title: "Custom statement", identity: "Verified account A", period: "2026-12-01 — 2026-12-03", status: "incomplete",
  warnings: ["Evidence incomplete"], notes: ["References are not balance movements"],
  summary: [{ label: "Opening", value: "123 IQD" }, { label: "Closing", value: "987 IQD" }],
  rows: [{ date: "2026-12-01", type: "Sale", description: "Hidden description", reference: "=1+1", currency: "IQD", amount: 5, balance: 999 }, { date: "2026-12-02", type: "Payment", description: "Payment details", reference: "PAY", currency: "USD", amount: -2, balance: null }],
  documents: [{ id: "same", kind: "sale", date: "2026-12-01", reference: "DOC-SALE", description: "Sale reference", iqd: 1000000, usd: null }, { id: "same", kind: "return", date: "2026-12-02", reference: "DOC-RETURN", description: "Return reference", iqd: 500000, usd: 0 }],
  comparison: { period: "2026-11-28 — 2026-11-30", status: "review", warnings: ["Prior period warning"], summary: [{ label: "Opening", value: "456 IQD" }, { label: "Closing", value: "654 IQD" }] },
});
let root: Root | undefined, container: HTMLDivElement | undefined;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear(); sessionStorage.clear(); h.calls = []; h.replies = {}; h.fail.clear(); h.wrongComparison = false; h.wrongPage = false;
});
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); root = undefined; container = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function mount(element: React.ReactElement) {
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  await act(async () => root!.render(element)); return container;
}
async function click(text: string) {
  const button = Array.from(container!.querySelectorAll("button")).find(value => value.textContent === text);
  expect(button, text).toBeDefined(); await act(async () => button!.click());
}
async function change(select: HTMLSelectElement, value: string) { await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }); }
async function check(text: string) {
  const label = Array.from(container!.querySelectorAll("label")).find(value => value.textContent === text);
  expect(label, text).toBeDefined(); await act(async () => label!.querySelector("input")!.click());
}

 describe("custom statement options and safe exports", () => {
  it("preserves original balances and separates same-ID document kinds", () => {
    const data = fixture(), before = JSON.stringify(data);
    const s = selectReport(data, { mode: "comprehensive", detailFields: ["balance"], summaryFields: [1], documentKeys: ["return:same"] });
    expect(s.detailFields).toEqual(["reference", "currency", "balance"]);
    expect(s.summary).toEqual([data.summary[1]]); expect(s.documents).toEqual([data.documents![1]]);
    expect(s.rows[0].balance).toBe(999); expect(JSON.stringify(data)).toBe(before);
    expect(reportDocumentKey(data.documents![0])).not.toBe(reportDocumentKey(data.documents![1]));
  });
  it("explicitly empty selections are empty, while mandatory fields and warnings remain", () => {
    const data = fixture(); const options: ReportOptions = { mode: "comprehensive", detailFields: [], summaryFields: [], documentKeys: [], includeComparison: false };
    const s = selectReport(data, options); expect(s.summary).toEqual([]); expect(s.documents).toEqual([]); expect(s.detailFields).toEqual(["reference", "currency"]);
    for (const output of [buildReportCsv(data, "en", options), buildReportHtml(data, "en", options)]) {
      expect(output).toContain(data.identity); expect(output).toContain("Incomplete"); expect(output).toContain(data.warnings[0]); expect(output).toContain(data.notes![0]); expect(output).toContain("Prior period warning");
      expect(output).not.toContain("DOC-SALE"); expect(output).not.toContain("123 IQD"); expect(output).not.toContain("Hidden description"); expect(output).not.toContain("456 IQD");
    }
  });
  it("keeps customized HTML, CSV and XLSX fields and document selections aligned", async () => {
    const data = fixture(), options: ReportOptions = { mode: "detailed", includeDocuments: true, detailFields: ["balance"], summaryFields: [1], documentKinds: ["return"], documentKeys: ["return:same"] };
    for (const output of [buildReportCsv(data, "en", options), buildReportHtml(data, "en", options)]) {
      expect(output).toContain("DOC-RETURN"); expect(output).not.toContain("DOC-SALE"); expect(output).toContain("987 IQD"); expect(output).toContain("654 IQD"); expect(output).not.toContain("Hidden description"); expect(output).toContain("999");
    }
    expect(buildReportCsv(data, "en", options)).toContain('"\'=1+1"');
    const wb = await buildReportWorkbook(data, "ckb", options);
    expect(wb.worksheets).toHaveLength(3); expect(wb.worksheets[1].getRow(1).cellCount).toBe(3);
    expect(wb.worksheets[1].getCell("A2").value).toBe("=1+1"); expect(wb.worksheets[1].getCell("C2").value).toBe(999); expect(wb.worksheets[1].getCell("C3").value).not.toBe(0);
    expect(wb.worksheets[2].rowCount).toBe(3); expect(wb.worksheets[2].getCell("D3").value).toBe("DOC-RETURN");
    wb.eachSheet(sheet => { expect(sheet.views[0].rightToLeft).toBe(true); sheet.eachRow(row => row.eachCell(cell => expect(cell.formula).toBeUndefined())); });
  });
  it("section flags can exclude all financial content without hiding audit context", async () => {
    const data = fixture(), options: ReportOptions = { mode: "comprehensive", includeSummary: false, includeTransactions: false, includeDocuments: false, includeComparison: false };
    const wb = await buildReportWorkbook(data, "en", options); expect(wb.worksheets).toHaveLength(1);
    const output = buildReportHtml(data, "en", options); expect(output).not.toContain("DOC-RETURN"); expect(output).not.toContain("987 IQD"); expect(output).toContain("Evidence incomplete"); expect(output).toContain("Prior period warning");
  });
  it("comparison content is escaped and no differences or new totals are computed", () => {
    const data = fixture(); data.comparison!.summary[0].label = '<img src=x onerror=alert(1)>';
    const html = buildReportHtml(data, "ar"); expect(html).not.toContain("<img"); expect(html).toContain("&lt;img"); expect(html).toContain("456 IQD");
    expect(data.summary[0].value).toBe("123 IQD");
  });
});

describe("local templates contain display flags only", () => {
  it("strictly whitelists flags and rejects identities, dates, data and IDs", () => {
    const flags = reportTemplateFlags({ mode: "comprehensive", currency: "USD", includeSummary: false, detailFields: ["balance", "evil"], summaryFields: [1, 1, -1, 2.5, 999], documentKinds: ["return", "evil"], documentKeys: ["sale:SECRET"], type: "PRIVATE", identity: "PRIVATE", rows: fixture().rows, dateFrom: "2026-12-01", __proto__: { includeTransactions: false } });
    expect(flags).toEqual({ mode: "comprehensive", currency: "USD", includeSummary: false, detailFields: ["reference", "currency", "balance"], summaryFields: [1], documentKinds: ["return"] });
    const encoded = JSON.stringify(flags); expect(encoded).not.toContain("PRIVATE"); expect(encoded).not.toContain("SECRET"); expect(encoded).not.toContain("2026-12-01");
    expect(reportTemplateFlags(null)).toEqual({}); expect(reportTemplateFlags([])).toEqual({});
  });
  it("isolates user/store/slot namespaces and disables missing or default stores", () => {
    expect(reportTemplateKey("user-a", "store-a", 1)).not.toBe(reportTemplateKey("user-b", "store-a", 1));
    expect(reportTemplateKey("user-a", "store-a", 1)).not.toBe(reportTemplateKey("user-a", "store-b", 1));
    expect(reportTemplateKey("user-a", "store-a", 1)).not.toBe(reportTemplateKey("user-a", "store-a", 2));
    for (const key of [reportTemplateKey(null, "store-a"), reportTemplateKey("user-a", null), reportTemplateKey("user-a", "default"), reportTemplateKey("user-a", " store-a"), reportTemplateKey("user-a", "store-a", 4)]) expect(key).toBeNull();
  });
  it("saves, applies and deletes a flags-only template and retains warnings", async () => {
    sessionStorage.setItem("authOpenId", "actor-a"); sessionStorage.setItem("currentStoreId", "store-a");
    await mount(createElement(Report, { data: fixture(), lang: "en" }));
    await change(container!.querySelector("select")!, "comprehensive");
    await check("Description"); await check("Opening · 123 IQD"); await check("Sale · DOC-SALE · 2026-12-01");
    await click("Save template");
    const key = reportTemplateKey("actor-a", "store-a")!, raw = localStorage.getItem(key)!;
    expect(raw).toBeTruthy(); expect(raw).not.toContain("Verified account"); expect(raw).not.toContain("123 IQD"); expect(raw).not.toContain("DOC-SALE"); expect(raw).not.toContain("2026-"); expect(raw).not.toContain("documentKeys");
    expect(container!.textContent).toContain("Template saved.");
    await change(container!.querySelector("select")!, "summary"); await click("Apply template");
    expect(container!.querySelector("select")!.value).toBe("comprehensive"); expect(container!.querySelector(".xm-report__transactions")!.textContent).not.toContain("Hidden description"); expect(container!.querySelector(".xm-report__summary")!.textContent).not.toContain("123 IQD");
    // Applying flags never persists document ID selection; all documents are selected again.
    expect(container!.querySelector(".xm-report__documents")!.textContent).toContain("DOC-SALE"); expect(container!.textContent).toContain("Evidence incomplete");
    await click("Delete template"); expect(localStorage.getItem(key)).toBeNull();
  });
  it("handles missing identity, invalid saved JSON and blocked storage access", async () => {
    await mount(createElement(Report, { data: fixture(), lang: "en" })); await click("Save template"); expect(container!.textContent).toContain("Template storage unavailable.");
    sessionStorage.setItem("authOpenId", "actor-a"); sessionStorage.setItem("currentStoreId", "store-a");
    localStorage.setItem(reportTemplateKey("actor-a", "store-a")!, "{"); await click("Apply template"); expect(container!.textContent).toContain("Template storage unavailable.");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); }); await click("Save template"); expect(container!.textContent).toContain("Template storage unavailable.");
  });
  it("locks reference/currency controls and leaves compact preview control-free", async () => {
    const el = await mount(createElement(Report, { data: fixture(), lang: "en" }));
    for (const text of ["Reference", "Currency"]) {
      const label = Array.from(el.querySelectorAll(".xm-report__check")).find(value => value.textContent === text)!;
      expect(label.querySelector("input")!.disabled).toBe(true);
    }
    await act(async () => root!.render(createElement(Report, { data: fixture(), lang: "en", compact: true })));
    expect(container!.querySelector("button")).toBeNull(); expect(container!.querySelector("input")).toBeNull();
  });
});

const card: Card = { kind: "customer", id: "profile-a", name: "Customer A", code: "C-1", iqd: 10, usd: 0, metric: "debts" };
const documents = [fixture().documents![0], fixture().documents![1]];
function seedCustomer() {
  sessionStorage.setItem("currentStoreId", "store-a");
  const main = { statementKey: "profile:profile-a", auditStatus: "matched", warnings: [], entries: [{ date: "2026-12-01", type: "debt_payment", description: "Collection", referenceId: "DEBT", currency: "IQD", debit: 0, credit: 1, runningBalance: 77 }], totalsByCurrency: { IQD: { opening: 88, closing: 77, current: 99 }, USD: { opening: 0, closing: 0, current: 0 } } };
  h.replies["accounting.statements.customer"] = (input: any) => input.dateFrom === "2026-11-28" ? { ...main, statementKey: h.wrongComparison ? "profile:foreign" : main.statementKey, warnings: [{ message: "Prior evidence warning", referenceId: "PRIOR", amount: 0, currency: "IQD" }], auditStatus: "review", totalsByCurrency: { ...main.totalsByCurrency, IQD: { opening: 55, closing: 66, current: 99 } } } : main;
  const pages: Record<number, any> = {
    0: { customerProfileId: card.id, documents: [documents[0]], sections: { sales: true, returns: true, maintenance: true }, incomplete: true, evidenceIncomplete: false, paging: { storeId: "store-a", page: 0, nextPage: 1 } },
    1: { customerProfileId: card.id, documents: [documents[1]], sections: { sales: true, returns: true, maintenance: true }, incomplete: false, evidenceIncomplete: false, paging: { storeId: "store-a", page: 1, nextPage: null } },
  };
  h.replies["statementActivity.documents"] = (input: any) => input.page === 1 && h.wrongPage ? { ...pages[1], paging: { ...pages[1].paging, storeId: "foreign" } } : pages[input.page];
}
async function dateValues(from: string, to: string) {
  const dates = container!.querySelectorAll<HTMLInputElement>('input[type="date"]');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(dates[0], from); dates[0].dispatchEvent(new Event("input", { bubbles: true }));
    setter.call(dates[1], to); dates[1].dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 260)); });
}

describe("customer period controls and guarded document pages", () => {
  it("uses a calendar-equal preceding period and rejects invalid/underflow dates", () => {
    expect(previousReportPeriod("2026-12-01", "2026-12-03")).toEqual({ dateFrom: "2026-11-28", dateTo: "2026-11-30" });
    expect(previousReportPeriod("2024-03-01", "2024-03-01")).toEqual({ dateFrom: "2024-02-29", dateTo: "2024-02-29" });
    for (const [from, to] of [["2026-02-30", "2026-03-01"], ["2026-12-03", "2026-12-01"], ["", "2026-12-01"], ["1000-01-01", "1000-01-01"]]) expect(previousReportPeriod(from, to)).toBeUndefined();
  });
  it("loads subsequent reference pages with the store guard and keeps ledger values unchanged", async () => {
    seedCustomer(); await mount(createElement(StatementBody, { card, lang: "en", compact: false }));
    expect(container!.textContent).toContain("Documents limited"); expect(container!.textContent).toContain("77 IQD");
    await click("Load next document page");
    expect(h.calls.some(call => call.path === "statementActivity.documents" && call.input.page === 1 && call.input.expectedStoreId === "store-a")).toBe(true);
    await change(container!.querySelector<HTMLSelectElement>(".xm-report__filters select")!, "comprehensive");
    expect(container!.querySelector(".xm-report__documents")!.textContent).toContain("DOC-SALE"); expect(container!.querySelector(".xm-report__documents")!.textContent).toContain("DOC-RETURN");
    expect(container!.textContent).not.toContain("Documents limited"); expect(container!.querySelector(".xm-report__transactions")!.textContent).toContain("77 IQD");
  });
  it("blocks report and exports on foreign-store pages, and compact mode never fetches documents", async () => {
    seedCustomer(); await mount(createElement(StatementBody, { card, lang: "en", compact: false })); h.wrongPage = true; await click("Load next document page");
    expect(container!.textContent).toContain("Statement unavailable. Export disabled."); expect(container!.querySelector(".xm-report")).toBeNull();
    await act(async () => root!.render(createElement(StatementBody, { card, lang: "en", compact: true })));
    expect(h.calls.filter(call => call.path === "statementActivity.documents").at(-1)!.enabled).toBe(false);
  });
  it("as-of query uses only end date and retains closing versus current labels", async () => {
    seedCustomer(); await mount(createElement(StatementBody, { card, lang: "en", compact: false }));
    await dateValues("2026-12-01", "2026-12-03"); await change(container!.querySelector<HTMLSelectElement>(".sh-dates select")!, "asOf");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 260)); });
    const last = h.calls.filter(call => call.path === "accounting.statements.customer" && call.enabled).at(-1)!;
    expect(last.input.dateFrom).toBeUndefined(); expect(last.input.dateTo).toBe("2026-12-03");
    expect(container!.textContent).toContain("As of 2026-12-03"); expect(container!.textContent).toContain("77 IQD"); expect(container!.textContent).toContain("99 IQD");
  });
  it("compares independent supplied periods and refuses mismatched comparison identities", async () => {
    seedCustomer(); await mount(createElement(StatementBody, { card, lang: "en", compact: false }));
    await dateValues("2026-12-01", "2026-12-03"); await check("Compare equal preceding period");
    expect(h.calls.some(call => call.path === "accounting.statements.customer" && call.enabled && call.input.dateFrom === "2026-11-28" && call.input.dateTo === "2026-11-30")).toBe(true);
    expect(container!.textContent).toContain("2026-11-28 — 2026-11-30"); expect(container!.textContent).toContain("66 IQD"); expect(container!.textContent).toContain("Prior evidence warning");
    h.wrongComparison = true; await act(async () => root!.render(createElement(StatementBody, { card, lang: "en", compact: false })));
    expect(container!.querySelector(".xm-report")).toBeNull(); expect(container!.textContent).toContain("Statement unavailable. Export disabled.");
  });
});

describe("isolated source and type contracts", () => {
  it("keeps paged reads opt-in, store-guarded and below the combined result cap", () => {
    const source = readFileSync(`${process.cwd()}/server/statementActivity.ts`, "utf8");
    expect(source).toContain("STATEMENT_ACTIVITY_PAGE_SOURCE_LIMIT = 150"); expect(source).toContain("input.page === undefined ? query : query.offset(offset)"); expect(source).toContain("input.expectedStoreId !== storeId"); expect(source).toContain("eq(sales.storeId, storeId)"); expect(source).toContain("eq(returns.storeId, storeId)"); expect(source).toContain("eq(repairs.storeId, storeId)");
    expect(reportDetailFields).toContain("reference"); expect(reportDetailFields).toContain("currency");
  });
  it("typechecks touched modules without emitting or executing unrelated tests", () => {
    const base = process.cwd(), paths = ["client/src/components/statements/Report.tsx", "client/src/components/statements/reportModel.ts", "client/src/components/statements/reportExports.ts", "client/src/components/statements/StatementBody.tsx", "server/statementActivity.ts"].map(path => `${base}/${path}`);
    const config = ts.readConfigFile(`${base}/tsconfig.json`, ts.sys.readFile), parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, base);
    const program = ts.createProgram(paths, { ...parsed.options, incremental: false, noEmit: true });
    const diagnostics = paths.flatMap(path => { const file = program.getSourceFile(path)!; return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]; }).map(d => `${d.file!.fileName}:${d.file!.getLineAndCharacterOfPosition(d.start ?? 0).line + 1} ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
    expect(diagnostics).toEqual([]);
  }, 60000);
});

// Router tests remain synthetic: no connection, secrets or production database.
const dbh = vi.hoisted(() => ({
  rows: new Map<any, any[]>(), columns: new Map<any, { table: any; key: string }>(), queries: [] as Array<{ table: any; offset: number; limit: number }>,
  grants: new Set(["accountingView", "salesView", "returnsView", "maintenanceView"]),
}));
vi.mock("drizzle-orm", async original => ({
  ...await original<any>(),
  eq: (column: any, value: any) => ({ op: "eq", column, value }), gte: (column: any, value: any) => ({ op: "gte", column, value }), lte: (column: any, value: any) => ({ op: "lte", column, value }),
  inArray: (column: any, value: any) => ({ op: "in", column, value }), and: (...clauses: any[]) => ({ op: "and", clauses }), desc: (column: any) => ({ column, descending: true }),
}));
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server"), t = initTRPC.context<any>().create(); return { router: t.router, protectedProcedure: t.procedure };
});
vi.mock("./permissionMiddleware", () => ({ userHasPermission: async (_user: any, key: string) => dbh.grants.has(key) }));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => true }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => true }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const value = (context: Map<any, any>, column: any): any => { const info = dbh.columns.get(column); return info ? context.get(info.table)?.[info.key] : column; };
  const matches = (context: Map<any, any>, condition: any): boolean => {
    if (!condition) return true;
    if (condition.op === "and") return condition.clauses.every((part: any) => matches(context, part));
    const actual = value(context, condition.column), expected = value(context, condition.value);
    if (condition.op === "eq") return actual != null && actual === expected;
    if (condition.op === "gte") return actual != null && actual >= expected;
    if (condition.op === "lte") return actual != null && actual <= expected;
    if (condition.op === "in") return condition.value.includes(actual);
    throw new Error("Unknown predicate");
  };
  return { schema, db: { select: (fields: any) => {
    let table: any, condition: any, limit = Infinity, offset = 0; const joins: any[] = [], order: any[] = [];
    const chain: any = {
      from: (input: any) => { table = input; return chain; }, where: (input: any) => { condition = input; return chain; },
      innerJoin: (input: any, predicate: any) => { joins.push({ table: input, condition: predicate }); return chain; },
      orderBy: (...input: any[]) => { order.push(...input); return chain; }, limit: (input: number) => { limit = input; return chain; }, offset: (input: number) => { offset = input; return chain; },
      then: (resolve: any, reject: any) => {
        dbh.queries.push({ table, offset, limit });
        let contexts = (dbh.rows.get(table) ?? []).map(row => new Map([[table, row]]));
        for (const join of joins) contexts = contexts.flatMap(context => (dbh.rows.get(join.table) ?? []).flatMap(row => { const joined = new Map(context).set(join.table, row); return matches(joined, join.condition) ? [joined] : []; }));
        contexts = contexts.filter(context => matches(context, condition));
        contexts.sort((a, b) => { for (const part of order) { const av = value(a, part.column), bv = value(b, part.column); if (av !== bv) return (av < bv ? -1 : 1) * (part.descending ? -1 : 1); } return 0; });
        return Promise.resolve(contexts.slice(offset, offset + limit).map(context => Object.fromEntries(Object.entries(fields).map(([key, column]) => [key, value(context, column)])))).then(resolve, reject);
      },
    }; return chain;
  } } };
});
import { getTableColumns } from "drizzle-orm";
import { schema } from "./db";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { statementActivityInput, statementActivityRouter } from "./statementActivity";
function seedRouter(count = 151) {
  dbh.rows.clear(); dbh.columns.clear(); dbh.queries = []; dbh.grants = new Set(["accountingView", "salesView", "returnsView", "maintenanceView"]);
  for (const table of [schema.stores, storeCustomers, schema.sales, schema.returns, schema.externalMaintenance]) { for (const [key, column] of Object.entries(getTableColumns(table))) dbh.columns.set(column, { table, key }); dbh.rows.set(table, []); }
  dbh.rows.set(schema.stores, [{ id: "store-a", isActive: true }]); dbh.rows.set(storeCustomers, [{ id: "profile-a", storeId: "store-a" }]);
  dbh.rows.set(schema.sales, Array.from({ length: count }, (_, i) => ({ id: `sale-${String(i).padStart(3, "0")}`, storeId: "store-a", customerProfileId: "profile-a", saleDate: "2026-12-01", invoiceNumber: `REF-${i}`, saleType: "cash", status: "posted", totalPriceDinar: i, totalPriceUSD: 0 })));
}
const caller = () => statementActivityRouter.createCaller({ user: { storeId: "store-a" } } as any);
describe("opt-in reference-document paging router (no database)", () => {
  it("keeps old result keys unchanged and exposes bounded subsequent pages only on opt-in", async () => {
    seedRouter(); const legacy = await caller().documents({ customerProfileId: "profile-a" });
    expect(Object.keys(legacy).sort()).toEqual(["customerProfileId", "documents", "incomplete", "sections"]);
    const first = await caller().documents({ customerProfileId: "profile-a", page: 0, expectedStoreId: "store-a" });
    expect(first.documents).toHaveLength(150); expect(first.incomplete).toBe(true); expect(first.evidenceIncomplete).toBe(false); expect(first.paging).toEqual({ storeId: "store-a", page: 0, nextPage: 1 });
    const next = await caller().documents({ customerProfileId: "profile-a", page: 1, expectedStoreId: "store-a" });
    expect(next.documents).toHaveLength(1); expect(next.paging!.nextPage).toBeNull(); expect(next.incomplete).toBe(false);
    expect(new Set([...first.documents, ...next.documents].map(reportDocumentKey)).size).toBe(151);
    expect(dbh.queries.filter(query => query.table === schema.sales).at(-1)).toMatchObject({ offset: 150, limit: 151 });
  });
  it("guards expected store before any SQL and validates bounded integer pages", async () => {
    seedRouter(); await expect(caller().documents({ customerProfileId: "profile-a", page: 1, expectedStoreId: "foreign" })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(dbh.queries).toEqual([]);
    for (const page of [-1, 0.5, 100, "1", null]) expect(statementActivityInput.safeParse({ customerProfileId: "profile-a", page }).success).toBe(false);
  });
  it("caps three sources at 450 per page and retains denied-section warnings", async () => {
    seedRouter();
    dbh.rows.set(schema.returns, Array.from({ length: 151 }, (_, i) => ({ id: `return-${i}`, storeId: "store-a", saleId: "sale-000", returnDate: "2026-12-02", status: "completed", refundAmountDinar: 10, refundAmountUSD: 0 })));
    dbh.rows.set(schema.externalMaintenance, Array.from({ length: 151 }, (_, i) => ({ id: `repair-${i}`, storeId: "store-a", customerProfileId: "profile-a", completedDate: "2026-12-03", status: "completed", chargeAmount: 20 })));
    const first = await caller().documents({ customerProfileId: "profile-a", page: 0 }); expect(first.documents).toHaveLength(450); expect(first.evidenceIncomplete).toBe(false);
    const next = await caller().documents({ customerProfileId: "profile-a", page: 1 }); expect(next.documents).toHaveLength(3); expect(next.incomplete).toBe(false);
    dbh.grants.delete("returnsView"); const denied = await caller().documents({ customerProfileId: "profile-a", page: 1 }); expect(denied.evidenceIncomplete).toBe(true); expect(denied.incomplete).toBe(true); expect(denied.documents.some(doc => doc.kind === "return")).toBe(false);
  });
  it("never discloses foreign-store or foreign-profile documents on later pages", async () => {
    seedRouter(301); dbh.rows.get(schema.sales)!.push({ ...dbh.rows.get(schema.sales)![0], id: "foreign", storeId: "foreign" }, { ...dbh.rows.get(schema.sales)![0], id: "other-profile", customerProfileId: "foreign" });
    const results = await Promise.all([0, 1, 2].map(page => caller().documents({ customerProfileId: "profile-a", page, expectedStoreId: "store-a" })));
    const all = results.flatMap(result => result.documents); expect(all).toHaveLength(301); expect(all.some(doc => ["foreign", "other-profile"].includes(doc.id))).toBe(false); expect(all.every(doc => !Object.hasOwn(doc, "balance"))).toBe(true);
  });
});
