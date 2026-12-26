import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const state = vi.hoisted(() => ({ grants: new Set<string>(), queries: [] as Array<{ sql: string; params: unknown[] }>,
  transactions: [] as unknown[], count: 501, version: "1", principal: 0, short: false, fail: false }));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./permissionMiddleware", () => ({ requirePermission: (...keys: string[]) => async ({ next }: any) => {
  const { TRPCError } = await import("@trpc/server");
  if (keys.some(key => !state.grants.has(key))) throw new TRPCError({ code: "FORBIDDEN" });
  return next();
} }));
vi.mock("./db", () => ({ db: {
  execute: vi.fn(async (query: any) => {
    const parsed = new MySqlDialect().sqlToQuery(query);
    state.queries.push(parsed);
    if (state.fail) throw new Error("synthetic bridge read failure");
    if (parsed.sql.includes("fingerprint_rows")) return [[{ source: parsed.params[0],
      rowCount: parsed.params[0] === "sales" ? state.count : 0, h0: state.version, h1: "2", h2: "3", h3: "4" }], []];
    if (parsed.sql.startsWith("SELECT COUNT(*) AS salesCount")) return [[{ salesCount: state.count,
      totalDinar: state.count * 100, totalUSD: 12.5 }], []];
    if (parsed.sql.startsWith("SELECT s.id,")) {
      const limit = Number(parsed.sql.match(/LIMIT (\d+)/)?.[1]);
      const offset = Number(parsed.sql.match(/OFFSET (\d+)/)?.[1] ?? 0);
      return [Array.from({ length: Math.max(0, Math.min(limit, state.count - offset) - (state.short ? 1 : 0)) }, (_, n) => ({
        id: String(state.count - offset - n), saleDate: "2026-12-01", invoiceNumber: `INV-${state.count - offset - n}`,
        totalDinar: 100, totalUSD: 0, costDinar: 60, netRevenueDinar: 100, profitDinar: 40,
      })), []];
    }
    return [[], []];
  }),
  transaction: vi.fn(async (callback: any, config: unknown) => {
    state.transactions.push(config);
    const { db } = await import("./db");
    return callback({ execute: db.execute });
  }),
} }));

import { reportsRouter } from "./reportsRouter";
import { collectSalesExport1218, verifySalesExport1218 } from "@/utils/reportsSalesExport1218";
const range = { startDate: "2026-12-01", endDate: "2026-12-18" };
const caller = (storeId = "bridge-tenant", principal = String(state.principal)) => reportsRouter.createCaller({
  req: {} as any, res: {} as any, user: { userId: `bridge-${principal}`, storeId, role: "user", name: "Synthetic" },
} as any);
const detailQueries = () => state.queries.filter(q => q.sql.startsWith("SELECT s.id,"));
const aggregateQueries = () => state.queries.filter(q => !q.sql.includes("fingerprint_rows") && !q.sql.startsWith("SELECT s.id,"));
beforeEach(() => {
  state.grants = new Set(["reportsView", "salesView"]); state.queries = []; state.transactions = [];
  state.count = 501; state.version = "1"; state.principal++; state.short = false; state.fail = false;
});

describe("XM-15-03 wired reports.sales versioned export", () => {
  it.each([0, 500, 501, 10_000])("exports %i invoices with seven aggregate executes total and no verifyOnly detail", async count => {
    state.count = count;
    const fetch = (request: any) => caller().sales(request);
    const complete = await collectSalesExport1218(range, fetch);
    await verifySalesExport1218(complete, range, fetch);
    const pages = Math.max(1, Math.ceil(count / 500));
    expect(complete.rows).toHaveLength(count);
    expect(new Set(complete.rows.map(row => row.id)).size).toBe(count);
    expect(complete.summary.salesCount).toBe(count);
    expect(aggregateQueries()).toHaveLength(7);
    expect(detailQueries()).toHaveLength(pages);
    expect(state.queries).toHaveLength((pages + 2) * 4 + 7 + pages);
    expect(state.transactions).toHaveLength(pages + 2);
    for (const config of state.transactions) expect(config).toEqual({ isolationLevel: "repeatable read", accessMode: "read only" });
    for (const query of state.queries) {
      expect(query.params).toContain("bridge-tenant"); expect(query.params).toContain(range.startDate); expect(query.params).toContain(range.endDate);
    }
    for (const query of detailQueries()) {
      expect(query.sql).toContain("AND s.id IN (SELECT page.id FROM (");
      expect(query.sql).toContain("AND r.saleId IN (SELECT page.id FROM (");
      expect(query.sql).toMatch(/LIMIT 501 OFFSET \d+$/);
      expect(query.sql).toContain("SUM(lineGross) OVER (PARTITION BY invoiceId)");
    }
    expect(complete).toHaveProperty("diagnostics.revenueBasis", "stored_invoice_total_cumulative_integer_allocation");
    expect(complete).toHaveProperty("reconciliation.externalReturnProfitImpactDinar", 0);
    if (count) expect(complete.rows[0]).toMatchObject({ costDinar: 60, netRevenueDinar: 100, profitDinar: 40 });
    if (count === 10_000) console.info("XM-15-03 mock executor: 22 requests, 88 fingerprint + 7 aggregate + 20 detail = 115 execute calls; no real SQL timing");
  });
  it("preserves screen limit and avoids export cache/fingerprints for old callers", async () => {
    state.count = 1205;
    const data = await caller().sales(range);
    expect(data.rows).toHaveLength(1000); expect(data.truncated).toBe(true); expect(data.exportPage).toBeUndefined();
    expect(state.transactions).toHaveLength(0); expect(state.queries).toHaveLength(8);
    expect(detailQueries()[0].sql).toMatch(/LIMIT 1001$/);
  });
  it("revalidates before cache reuse, isolates principal and returns private aggregate copies", async () => {
    const first = await caller().sales({ ...range, exportPage: { offset: 0 } });
    first.summary.salesCount = -1;
    state.queries = [];
    const verified = await caller().sales({ ...range, exportPage: { offset: 0, snapshot: first.exportPage!.snapshot, verifyOnly: true } });
    expect(verified.summary.salesCount).toBe(501); expect(state.queries).toHaveLength(4); expect(verified.rows).toEqual([]);
    state.queries = [];
    await caller("bridge-tenant", "other").sales({ ...range, exportPage: { offset: 0, snapshot: first.exportPage!.snapshot, verifyOnly: true } });
    expect(state.queries).toHaveLength(11); expect(detailQueries()).toHaveLength(0);
    state.version = "9"; state.queries = [];
    await expect(caller().sales({ ...range, exportPage: { offset: 500, snapshot: first.exportPage!.snapshot } })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.queries).toHaveLength(4);
  });
  it.each(["reportsView", "salesView"])("retains %s permission before every cache access", async missing => {
    const first = await caller().sales({ ...range, exportPage: { offset: 0 } });
    state.grants.delete(missing); state.queries = [];
    await expect(caller().sales({ ...range, exportPage: { offset: 0, snapshot: first.exportPage!.snapshot, verifyOnly: true } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.queries).toHaveLength(0);
  });
  it("rejects >10000, short reads and executor failures without a partial export", async () => {
    state.count = 10001;
    await expect(caller().sales({ exportPage: { offset: 0 } })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(state.queries).toHaveLength(4);
    state.count = 501; state.short = true;
    await expect(collectSalesExport1218(range, request => caller().sales(request))).rejects.toThrow("INCOMPLETE");
    state.fail = true;
    await expect(caller().sales({ exportPage: { offset: 0 } })).rejects.toThrow("synthetic bridge read failure");
  });
});
