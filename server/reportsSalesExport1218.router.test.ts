import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const state = vi.hoisted(() => ({
  grants: new Set<string>(), queries: [] as Array<{ sql: string; params: unknown[] }>,
  transactions: [] as unknown[], count: 1205, fingerprint: "1", fail: false,
}));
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
  if (keys.some((key) => !state.grants.has(key))) throw new TRPCError({ code: "FORBIDDEN" });
  return next();
} }));
vi.mock("./db", () => ({ db: {
  execute: vi.fn(async (query: any) => {
    const parsed = new MySqlDialect().sqlToQuery(query);
    state.queries.push({ sql: parsed.sql, params: parsed.params });
    if (state.fail) throw new Error("synthetic read failure");
    if (parsed.sql.includes("fingerprint_rows")) {
      const source = parsed.params[0];
      return [[{ source, rowCount: source === "sales" ? state.count : 0, h0: state.fingerprint, h1: "2", h2: "3", h3: "4" }], []];
    }
    if (parsed.sql.startsWith("SELECT COUNT(*) AS salesCount")) return [[{ salesCount: state.count, totalDinar: state.count * 100, totalUSD: 12.5 }], []];
    if (parsed.sql.startsWith("SELECT s.id,")) {
      const limit = Number(parsed.sql.match(/LIMIT (\d+)/)?.[1]);
      const offset = Number(parsed.sql.match(/OFFSET (\d+)/)?.[1] ?? 0);
      return [Array.from({ length: Math.min(limit, Math.max(0, state.count - offset)) }, (_, n) => ({
        id: String(state.count - offset - n).padStart(6, "0"), saleDate: "2026-12-01", invoiceNumber: `INV-${state.count - offset - n}`,
        totalDinar: 100, totalUSD: 0,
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

import { reportsRouter, salesReportInput1218 } from "./reportsRouter";
import { collectSalesExport1218 } from "@/utils/reportsSalesExport1218";
const caller = (storeId = "tenant-a") => reportsRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: "u1", role: "user", storeId, name: "Synthetic" } } as any);
const range = { startDate: "2026-12-01", endDate: "2026-12-18" };
beforeEach(() => { state.grants = new Set(["reportsView", "salesView"]); state.queries = []; state.transactions = []; state.count = 1205; state.fingerprint = "1"; state.fail = false; });

describe("sales export 1218 synthetic router", () => {
  it("keeps the screen capped at 1000 + one lookahead, stable ID tie-break, no transaction", async () => {
    const data = await caller().sales(range);
    expect(data.rows).toHaveLength(1000);
    expect(data.summary.salesCount).toBe(1205);
    expect(data.truncated).toBe(true);
    expect(data.exportPage).toBeUndefined();
    expect(state.transactions).toHaveLength(0);
    expect(state.queries.find((q) => q.sql.startsWith("SELECT s.id,"))?.sql).toMatch(/ORDER BY s.saleDate DESC, s.createdAt DESC, s.id DESC\s+LIMIT 1001$/);
    expect(state.queries).toHaveLength(8);
  });
  it("exports >1000 exactly once per row via 501-row bounded SQL pages, filters tenant and dates everywhere", async () => {
    const result = await collectSalesExport1218(range, (request) => caller().sales(request));
    expect(result.rows).toHaveLength(1205);
    expect(new Set(result.rows.map((r) => r.id)).size).toBe(1205);
    expect(result.rows[0].id).toBe("001205");
    expect(result.rows.at(-1)?.id).toBe("000001");
    expect(result.summary.salesCount).toBe(1205);
    expect(result.truncated).toBe(false);
    expect(result.exportPage?.verified).toBe(true);
    const details = state.queries.filter((q) => q.sql.startsWith("SELECT s.id,"));
    expect(details.map((q) => q.sql.match(/LIMIT (\d+) OFFSET (\d+)/)?.slice(1))).toEqual([["501", "0"], ["501", "500"], ["501", "1000"]]);
    // verifyOnly must re-read the four source fingerprints, never any detail query, even LIMIT 0.
    expect(state.queries.filter(q=>q.sql.includes("fingerprint_rows"))).toHaveLength(16);
    expect(state.queries.slice(-4).every(q=>q.sql.includes("fingerprint_rows"))).toBe(true);
    expect(details).toHaveLength(3);
    for (const query of state.queries) {
      expect(query.params).toContain("tenant-a");
      expect(query.params).toContain(range.startDate);
      expect(query.params).toContain(range.endDate);
    }
    expect(state.transactions).toHaveLength(4);
    for (const config of state.transactions) expect(config).toEqual({ isolationLevel: "repeatable read", accessMode: "read only" });
  });
  it.each(["reportsView", "salesView"])("requires %s for export and runs no DB query on denial", async (missing) => {
    state.grants.delete(missing);
    await expect(caller().sales({ ...range, exportPage: { offset: 0 } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.queries).toHaveLength(0);
    expect(state.transactions).toHaveLength(0);
  });
  it("rejects changed contents even with unchanged count/totals before any detail is returned", async () => {
    const first = await caller().sales({ ...range, exportPage: { offset: 0 } });
    state.fingerprint = "9";
    state.queries = [];
    await expect(caller().sales({ ...range, exportPage: { offset: 500, snapshot: first.exportPage!.snapshot } })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.queries).toHaveLength(4);
    expect(state.queries.some((q) => q.sql.startsWith("SELECT s.id,"))).toBe(false);
  });
  it("binds snapshots to tenant AND exact date range", async () => {
    const first = await caller().sales({ ...range, exportPage: { offset: 0 } });
    await expect(caller("tenant-b").sales({ ...range, exportPage: { offset: 500, snapshot: first.exportPage!.snapshot } })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().sales({ ...range, endDate: "2026-12-17", exportPage: { offset: 500, snapshot: first.exportPage!.snapshot } })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("refuses an oversized export before any detail or summary fetch", async () => {
    state.count = 10001;
    await expect(caller().sales({ exportPage: { offset: 0 } })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(state.queries).toHaveLength(4);
  });
  it("propagates SQL failure rather than producing zero/full-looking totals", async () => {
    state.fail = true;
    await expect(caller().sales({ ...range, exportPage: { offset: 0 } })).rejects.toThrow("synthetic read failure");
    expect(state.queries).toHaveLength(4);
  });
  it.each([
    { exportPage: { offset: -1 } }, { exportPage: { offset: 1 } }, { exportPage: { offset: 500 } },
    { exportPage: { offset: 10500, snapshot: "a".repeat(64) } }, { exportPage: { offset: 0, limit: 100000 } },
    { exportPage: { offset: 0, snapshot: "bad" } }, { exportPage: { offset: 0, verifyOnly: true } },
    { exportPage: { offset: 500, snapshot: "a".repeat(64), verifyOnly: true } },
    { startDate: "2026-12-18", endDate: "2026-12-01" }, { storeId: "tenant-b" },
  ])("rejects malformed paging and range input before DB access: %j", async (input) => {
    expect(salesReportInput1218.safeParse(input).success).toBe(false);
    await expect(caller().sales(input as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.queries).toHaveLength(0);
  });
  it("fingerprints all output-affecting source values, with bounded decimal digest aggregates", async () => {
    await caller().sales({ ...range, exportPage: { offset: 0 } });
    const fingerprints = state.queries.filter((q) => q.sql.includes("fingerprint_rows"));
    expect(fingerprints).toHaveLength(4);
    for (const q of fingerprints) {
      expect(q.sql).toContain("SHA2(CAST(JSON_ARRAY(");
      expect(q.sql).toContain("DECIMAL(65, 0)");
      expect(q.sql).not.toContain("GROUP_CONCAT");
    }
    expect(fingerprints[0].sql).toContain("s.customerName");
    expect(fingerprints[1].sql).toContain("si.purchase_cost_dinar");
    expect(fingerprints[2].sql).toContain("si.purchase_cost_dinar");
    expect(fingerprints[3].sql).toContain("ex.originalItemId");
  });
});
