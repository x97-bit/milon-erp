import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import ts from "typescript";

const state = vi.hoisted(() => ({ grants: new Set<string>(), queries: [] as { sql: string; params: unknown[] }[], transactions: [] as unknown[], purchases: 0, returns: 0, exchanges: 0, items: 0, slow: 0, counts: 0, maintenance: 0, changed: false, saleFacts: false, missing: false }));
vi.mock("./trpc", async () => { const { initTRPC } = await import("@trpc/server"); const t = initTRPC.context<any>().create(); return { router: t.router, protectedProcedure: t.procedure }; });
vi.mock("./permissionMiddleware", () => ({ requirePermission: (...keys: string[]) => async ({ next }: any) => { const { TRPCError } = await import("@trpc/server"); if (keys.some(k => !state.grants.has(k))) throw new TRPCError({ code: "FORBIDDEN" }); return next(); } }));
vi.mock("./db", () => ({ db: {
  execute: vi.fn(async (query: any) => {
    const q = new MySqlDialect().sqlToQuery(query); state.queries.push(q);
    const limit = Number(q.sql.match(/LIMIT (\d+)\s*$/)?.[1] ?? 0);
    const rows = (count: number, prefix: string, extra: object = {}) => Array.from({ length: Math.min(count, limit) }, (_, i) => ({ id: `${prefix}-${String(i).padStart(5, '0')}`, name: state.changed ? 'changed' : 'fixture', productType: 'phone', purchaseCurrency: 'IQD', quantity: 1, idleDays: 61, lastActivity: '2026-10-01', ...extra }));
    if (q.sql.startsWith('SELECT sp.id,')) return [rows(state.purchases, 'p', { purchaseDate: '2026-12-01', total: 100, unitPrice: 100 }), []];
    if (q.sql.startsWith('SELECT r.id,')) return [rows(state.returns, 'r', { returnDate: '2026-12-01', refundDinar: 100 }), []];
    if (q.sql.startsWith('SELECT e.id,')) return [rows(state.exchanges, 'e'), []];
    if (q.sql.startsWith('SELECT * FROM (')) return [rows(state.slow, 's'), []];
    if (q.sql.startsWith('SELECT mv.id,')) return [rows(state.counts, 'c'), []];
    if (q.sql.startsWith('SELECT i.id,')) return [rows(q.sql.includes("i.status = 'in_maintenance'") ? state.maintenance : state.items, 'i'), []];
    if (q.sql.startsWith('SELECT COUNT(*) AS total FROM (')) return [[{ total: state.slow }], []];
    if (q.sql.startsWith('SELECT COUNT(*) AS itemsCount')) return [[{ itemsCount: state.items }], []];
    if (q.sql.startsWith('SELECT COUNT(*) AS salesCount')) return [[{ salesCount: state.saleFacts ? 1 : 0, totalDinar: state.saleFacts ? 200000 : 0 }], []];
    if (state.saleFacts && q.sql.includes('AS soldRevenueDinar')) return [[{ itemsSold: 1, soldRevenueDinar: 200000, soldCostDinar: 120000, previousFormulaRevenueDinar: 200000, missingCostCount: state.missing ? 1 : 0 }], []];
    if (state.saleFacts && q.sql.startsWith('SELECT COUNT(*) AS returnsCount')) return [[{ returnsCount: 1, refundDinar: 100000, returnedQuantity: 1, returnedCostDinar: 60000, externalReturnedQuantity: 1, externalRefundDinar: 100000, externalReturnedCostDinar: 60000 }], []];
    return [[], []];
  }),
  transaction: vi.fn(async (callback: any, config: unknown) => { state.transactions.push(config); const { db } = await import('./db'); return callback(db); }),
} }));

import { reportsRouter, completeReportRangeInput, stockReportInput } from './reportsRouter';
import { completeReportExport } from './reportsCompleteExport';
import { collectCompleteReport, verifyCompleteReport } from '@/utils/reportsCompleteExport';
import { discountFactorFor, discountFactorSqlText, discountStateFor, invalidDiscountSqlText } from './discountFactor';
import { reportAllocatedSaleItems } from './reportsRevenueAllocation';
import { buildAccountingItemBreakdown } from './accountingItemCategories';
import { buildSalesDocument, buildStockDocument, buildReturnsDocument } from '@/utils/reportsHubDocuments';
import { buildReportSheets, buildReportPdfHtml } from '@/utils/reportsHubExports';
const range = { startDate: '2026-12-01', endDate: '2026-12-24' };
const ctx = { req: {} as any, res: {} as any, user: { storeId: 'tenant-a', userId: 'u', role: 'user', name: 'Fixture' } } as any;
const docCtx = { text: (ar: string, en: string) => en, storeName: 'Synthetic', periodLabel: 'December', generatedAt: 'fixed' };
beforeEach(() => { state.grants = new Set(['reportsView', 'salesView', 'purchasesView', 'returnsView', 'inventoryView']); state.queries = []; state.transactions = []; state.purchases = state.returns = state.exchanges = state.items = state.slow = state.counts = state.maintenance = 0; state.changed = state.saleFacts = state.missing = false; });
const caller = () => reportsRouter.createCaller(ctx);

describe('reports complete export preserves authorization, tenant, range and all source limits', () => {
  it.each([1000, 1001, 10000])('exports all %i purchases with a fresh bounded read and final verification', async count => {
    state.purchases = count;
    const fetch = (request: any) => caller().purchases(request);
    const data = await collectCompleteReport(range, fetch);
    expect(data.rows).toHaveLength(count); expect(data.truncated).toBe(false);
    await verifyCompleteReport(data, range, fetch);
    expect(state.transactions).toEqual(Array(2).fill({ isolationLevel: 'repeatable read', accessMode: 'read only' }));
    for (const q of state.queries) { expect(q.params).toContain('tenant-a'); if (q.sql.startsWith('SELECT sp.id,')) { expect(q.params).toContain(range.startDate); expect(q.params).toContain(range.endDate); expect(q.sql).toMatch(/sp.id DESC\s+LIMIT 10001$/); } }
  });
  it('keeps normal screen at 1000 and refuses 10001 purchases without a partial response', async () => {
    state.purchases = 10001;
    const screen = await caller().purchases(range); expect(screen.rows).toHaveLength(1000); expect(screen.truncated).toBe(true);
    await expect(caller().purchases({ ...range, completeExport: {} })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
  it.each(['returns', 'exchanges'] as const)('independently completes %s at 1001 and rejects 10001', async key => {
    state[key] = 1001;
    const data = await caller().returns({ ...range, completeExport: {} }); expect(data[key]).toHaveLength(1001); expect(data.truncated).toBe(false);
    const doc = buildReturnsDocument(data, docCtx); expect(doc.tables[key === 'returns' ? 1 : 2].rows).toHaveLength(1001);
    state[key] = 10001; await expect(caller().returns({ ...range, completeExport: {} })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
  it.each(['items', 'slow', 'counts', 'maintenance'] as const)('stock %s is bounded at 10000 and rejects 10001', async key => {
    state[key] = 10000;
    const data = await caller().stock({ ...range, productType: 'phone', source: 'manual', completeExport: {} });
    expect(data.completeExport).toBeTruthy(); expect(data.truncated || data.itemsTruncated || data.slowTruncated || data.maintenanceTruncated).toBe(false);
    state[key] = 10001; await expect(caller().stock({ ...range, completeExport: {} })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
  it('rejects changed values even when counts and dates stay the same', async () => {
    state.purchases = 1; const fetch = (request: any) => caller().purchases(request);
    const data = await collectCompleteReport(range, fetch); state.changed = true;
    await expect(verifyCompleteReport(data, range, fetch)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it.each(['purchases', 'returns', 'stock'] as const)('%s export denies either permission before transaction/SQL', async name => {
    const domain = name === 'stock' ? 'inventoryView' : `${name}View`;
    for (const permission of ['reportsView', domain]) {
      state.grants.delete(permission); await expect((caller()[name] as any)({ completeExport: {} })).rejects.toMatchObject({ code: 'FORBIDDEN' }); state.grants.add(permission);
    }
    expect(state.queries).toHaveLength(0); expect(state.transactions).toHaveLength(0);
  });
  it('strict inputs do not accept tenant injection, invalid dates or unknown stock filters', () => {
    expect(completeReportRangeInput.safeParse({ ...range, storeId: 'other' }).success).toBe(false);
    expect(completeReportRangeInput.safeParse({ startDate: '2026-02-30', completeExport: {} }).success).toBe(false);
    expect(stockReportInput.safeParse({ productType: 'bogus', completeExport: {} }).success).toBe(false);
    expect(stockReportInput.safeParse({ source: 'bogus', completeExport: {} }).success).toBe(false);
  });
  it('binds complete snapshots to tenant and selected filter scope', () => {
    const data = { truncated: false, rows: [{ id: 'a', amount: 10 }] };
    const a = completeReportExport('a', range, data, {});
    expect(completeReportExport('b', range, data, {}).completeExport!.snapshot).not.toBe(a.completeExport!.snapshot);
    expect(() => completeReportExport('a', { ...range, productType: 'phone' }, data, { snapshot: a.completeExport!.snapshot })).toThrow('REPORT_EXPORT_CHANGED');
  });
});

describe('slow inventory explicit screen scope and complete export', () => {
  it.each([199, 200, 201])('%i slow rows carry complete totals and explicit oldest limit', async count => {
    state.slow = count; const data = await caller().stock({ productType: 'phone', source: 'manual' });
    expect(data.summary.slowCount).toBe(count); expect(data.slowItems).toHaveLength(Math.min(200, count)); expect(data.slowTruncated).toBe(count > 200);
    const doc = buildStockDocument(data, docCtx); const table = doc.tables.find(t => t.title === 'Slow moving')!;
    expect(table.note).toContain(count > 200 ? 'Oldest 200 of 201' : 'Complete slow-moving');
    const q = state.queries.find(q => q.sql.startsWith('SELECT * FROM ('))!;
    expect(q.sql).toMatch(/ORDER BY slow.idleDays DESC, slow.id ASC\s+LIMIT 201/);
    expect(q.params).toContain('phone'); expect(q.sql).toContain('inventory_manual_entries'); expect(q.params).toContain(60);
    expect(buildReportSheets(doc).some((s: any) => JSON.stringify(s).includes(count > 200 ? 'Oldest 200 of 201' : 'Complete slow-moving'))).toBe(true);
  });
});

describe('sales event reconciliation, unknown cost and read-only diagnostics', () => {
  it('reconciles external return profit and units inside screen, Excel and PDF document', async () => {
    state.saleFacts = true; const data = await caller().sales(range);
    expect(data.summary).toMatchObject({ profitDinar: 40000, itemsSold: 0, costDinar: 60000 });
    expect(data.reconciliation.invoiceRowsProfitDinar + data.reconciliation.externalReturnProfitImpactDinar).toBe(data.summary.profitDinar);
    expect(data.reconciliation.invoiceRowsItems - data.reconciliation.externalReturnedQuantity).toBe(data.summary.itemsSold);
    const doc = buildSalesDocument(data, docCtx); const bridge = doc.tables.find(t => t.title.includes('reconciliation bridge'))!;
    expect(bridge.rows.map(r => r.slice(1))).toEqual([[1,80000],[-1,-40000],[0,40000]]);
    // Renderer contract requires complete sales proof; zero detail fixture remains intentional.
    doc.salesExport1218 = { snapshot: 'a'.repeat(64), rowCount: 0 };
    expect(buildReportPdfHtml(doc)).toContain('In-period returns of invoices outside the period');
    expect(JSON.stringify(buildReportSheets(doc))).toContain('40000');
    expect(state.queries.every(q => !/\b(UPDATE|DELETE|INSERT)\b/.test(q.sql))).toBe(true);
  });
  it('does not call known contribution final profit when required cost is null', async () => {
    state.saleFacts = state.missing = true; const data = await caller().sales(range);
    expect(data.summary.profitStatus).toBe('incomplete'); expect(data.summary.finalProfitDinar).toBeNull(); expect(data.diagnostics.missingCostCount).toBe(1);
    expect(buildSalesDocument(data, docCtx).metrics[3].value).toContain('Incomplete');
  });
});

describe('allocation SQL contract and accounting shadow comparisons', () => {
  const query = new MySqlDialect().sqlToQuery(reportAllocatedSaleItems('tenant-a', sql` AND s.saleDate >= ${range.startDate}`));
  it('uses stored totals, fixed item order, integer DIV and tenant-scoped active lines', () => {
    expect(query.sql).toContain('COALESCE(s.totalPriceDinar, 0) AS invoiceRevenue');
    expect(query.sql).toContain('ORDER BY BINARY itemId ROWS UNBOUNDED PRECEDING'); expect(query.sql).toContain('DIV (allocationBase * 2)');
    expect(query.sql).toContain("ex.status = 'completed'"); expect(query.sql).toContain('si.store_id = s.store_id'); expect(query.params.filter(p => p === 'tenant-a')).toHaveLength(2);
    expect(query.sql).toContain("ELSE 'invoice_adjustment'");
  });
  it.each([
    { total: 210, prices: [100,50], costs: [20,10], expectedProfit: 180 },
    { total: 2, prices: [1,1,1], costs: [0,0,0], expectedProfit: 2 },
    { total: 110000, prices: [120000], costs: [70000], expectedProfit: 40000 },
    { total: 200, prices: [0,0], costs: [0,0], expectedProfit: 200 },
    { total: 99, prices: [], costs: [], expectedProfit: 99 },
  ])('preserves invoice total and compares accounting for $total / $prices', ({ total, prices, costs, expectedProfit }) => {
    const rows = prices.length ? prices.map((priceDinar, i) => ({ invoiceId: 'one', invoiceRevenue: total, itemId: `i${i}`, quantity: 1, priceDinar, purchaseCostDinar: costs[i], productType: i === 0 ? 'phone' : 'accessory' })) : [{ invoiceId: 'one', invoiceRevenue: total }];
    const reference = buildAccountingItemBreakdown(rows, [], []);
    // Evaluate the exact integer arithmetic emitted by the production SQL, not
    // a floating-point approximation of the previous discount formula.
    const base = prices.reduce((a,b) => a+b,0); let position = 0; let allocated = 0;
    const share = (gross: number) => base ? Math.sign(total) * Number((BigInt(gross)*BigInt(Math.abs(total))*2n+BigInt(base))/(BigInt(base)*2n)) : 0;
    for (const price of prices) { allocated += share(position+price)-share(position); position += price; }
    if (base === 0) allocated += total;
    expect(allocated).toBe(reference.totals.grossRevenue); expect(allocated-costs.reduce((a,b)=>a+b,0)).toBe(expectedProfit);
  });
  it.each([
    { subtotalDinar: 100, totalPriceDinar: 100, discountAmount: 0 },
    { subtotalDinar: 100, totalPriceDinar: 0, discountAmount: 100 },
    { subtotalDinar: null, totalPriceDinar: 70, discountAmount: 30 },
    { subtotalDinar: 0, totalPriceDinar: 70, discountAmount: 30 },
    { subtotalDinar: 100, totalPriceDinar: 0, discountAmount: 150 },
    { subtotalDinar: 0, totalPriceDinar: -30, discountAmount: 30 },
  ])('discount adapter is clamped and invalid legacy input is separately flagged: %j', sale => {
    const factor = discountFactorFor(sale); expect(factor).toBeGreaterThanOrEqual(0); expect(factor).toBeLessThanOrEqual(1);
    expect(discountFactorSqlText('s')).toContain('GREATEST(0, 1 -'); expect(invalidDiscountSqlText('s')).toContain('s.discountAmount');
    if (sale.discountAmount === 150) { expect(factor).toBe(0); expect(discountStateFor(sale).invalid).toBe(true); }
  });
  it('alias adapters reject untrusted identifiers', () => { expect(() => discountFactorSqlText('bad.alias')).toThrow('INVALID_SQL_ALIAS'); });
});

describe('legacy dashboard callback uses authoritative full summary, never available inventory', () => {
  const source = readFileSync(new URL('../client/src/pages/Dashboard.tsx', import.meta.url), 'utf8');
  const file = ts.createSourceFile('Dashboard.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback = '';
  function visit(node: ts.Node) { if (ts.isVariableDeclaration(node) && node.name.getText(file) === 'profitData' && node.initializer && ts.isCallExpression(node.initializer)) callback = node.initializer.arguments[0].getText(file); ts.forEachChild(node, visit); }
  visit(file);
  const evaluate = (authoritativeReport: any) => new Function('authoritativeReport', `const project = ${ts.transpile(callback, { target: ts.ScriptTarget.ES2022 })}; return project();`)(authoritativeReport);
  it('reads 180000 profit and 600000 net snapshot cost despite >100 invoices and no inventory', () => {
    const output = evaluate({ summary: { salesCount: 120, profitStatus: 'complete', profitDinar: 180000, costDinar: 600000, marginPercent: 23.08 }, rows: [], topItems: [] });
    expect(output.totalProfitDinar).toBe(180000); expect(output.totalCostDinar).toBe(600000); expect(source).not.toContain('inventory.listAvailable'); expect(source).toContain('trpc.reports.sales.useQuery');
  });
  it('missing metadata/read failure and unknown cost are not zero-profit assertions', () => {
    expect(evaluate(undefined).totalProfitDinar).toBeNull(); expect(evaluate({ summary: { profitStatus: 'incomplete' } }).totalProfitDinar).toBeNull();
    expect(source).toContain('!salesReportQuery.isError'); expect(source).toContain('USD profit unavailable'); expect(source).toContain('canView("reports") && canView("sales")');
  });
});
