import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const h = vi.hoisted(() => ({
  permissions: new Set<string>(),
  enabled: true,
  workflow: true,
  queue: [] as any[][],
  queries: [] as {
    fields: any;
    table: any;
    where: any;
    joins: any[];
    limit: number;
  }[],
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return {
    router: t.router,
    protectedProcedure: t.procedure.use(({ ctx, next }) => {
      if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
      return next({ ctx });
    }),
  };
});
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: async (_: unknown, key: string) => h.permissions.has(key),
}));
vi.mock("./customerProfileGate", () => ({
  customerDirectoryEnabled: () => h.enabled,
}));
vi.mock("./customerWorkflow", () => ({
  customerWorkflowEnabled: () => h.workflow,
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return {
    schema,
    db: {
      select: (fields: any) => {
        const q = {
          fields,
          table: undefined as any,
          where: undefined as any,
          joins: [] as any[],
          limit: Infinity,
        };
        const chain: any = {
          from: (v: any) => {
            q.table = v;
            return chain;
          },
          leftJoin: (table: any, predicate: any) => {
            q.joins.push({ table, predicate });
            return chain;
          },
          where: (v: any) => {
            q.where = v;
            return chain;
          },
          orderBy: () => chain,
          limit: (v: number) => {
            q.limit = v;
            return chain;
          },
          then: (resolve: any, reject: any) => {
            h.queries.push(q);
            return Promise.resolve(h.queue.shift() ?? []).then(resolve, reject);
          },
        };
        return chain;
      },
    },
  };
});
import {
  buildDirectStatement,
  directStatementsRouter,
  directStatementsInput,
  directDate,
  DIRECT_SOURCE_LIMIT,
  type DirectSources,
  type DirectSaleSource,
  type DirectSections,
  type DirectChangeSource,
  type DirectItemSource,
} from "./directStatements";
import { businessDate } from "../shared/businessDate";
const storeId = "store-a",
  from = "2026-12-01",
  to = "2026-12-17";
const sections: DirectSections = {
  sales: true,
  returns: true,
  repairs: true,
  delivery: true,
  costs: true,
};
function sale(overrides: Partial<DirectSaleSource> = {}): DirectSaleSource {
  return {
    id: "s1",
    storeId,
    date: "2026-12-05",
    reference: "SN0001",
    status: "posted",
    type: "cash",
    profileId: null,
    validProfileId: null,
    profileCode: null,
    guestSaleId: "s1",
    iqd: 900,
    usd: 0,
    discount: 100,
    payment: "cash",
    debtId: null,
    installmentId: null,
    deliveryId: null,
    companyId: null,
    seller: "Seller",
    employeeId: "e1",
    userId: "u1",
    ...overrides,
  };
}
function item(overrides: Partial<DirectItemSource> = {}): DirectItemSource {
  return {
    id: "i1",
    storeId,
    saleId: "s1",
    name: "Phone",
    productType: "phone",
    quantity: 1,
    price: 1000,
    usd: 0,
    cost: 300,
    ...overrides,
  };
}
function change(
  overrides: Partial<DirectChangeSource> = {},
): DirectChangeSource {
  return {
    id: "r1",
    storeId,
    saleId: "s1",
    itemId: "i1",
    date: "2026-12-10",
    status: "completed",
    iqd: 400,
    usd: 0,
    quantity: 1,
    ...overrides,
  };
}
const sources = (overrides: Partial<DirectSources> = {}): DirectSources => ({
  sales: [sale()],
  returns: [],
  exchanges: [],
  items: [item()],
  repairs: [],
  ...overrides,
});
const build = (
  v: Partial<DirectSources> = {},
  grants = sections,
  start = from,
  end = to,
) => buildDirectStatement(sources(v), storeId, start, end, grants);
const caller = (user: any = { userId: "u1", role: "user", storeId }) =>
  directStatementsRouter.createCaller({ req: {}, res: {}, user } as any);
beforeEach(() => {
  h.permissions = new Set([
    "accountingView",
    "salesView",
    "returnsView",
    "maintenanceView",
    "purchasesView",
    "reportsView",
  ]);
  h.enabled = true;
  h.workflow = true;
  h.queue = [];
  h.queries = [];
});
describe("read-only direct source accounting", () => {
  it("accepts only positive guest evidence and separates registered direct without double counting", () => {
    const a = build();
    expect(a.totals.netDirectIQD).toBe(900);
    expect(a.rows[0].audience).toBe("guest");
    const registered = sale({
      profileId: "p1",
      validProfileId: "p1",
      profileCode: "FULL-CODE",
      guestSaleId: null,
    });
    expect(build({ sales: [registered] }).rows[0].identity).toBe("FULL-CODE");
    for (const s of [
      sale({ guestSaleId: null }),
      sale({ profileId: "p1", validProfileId: "p1" }),
      sale({ profileId: "p1", validProfileId: null, guestSaleId: null }),
    ]) {
      const r = build({ sales: [s] });
      expect(r.rows).toHaveLength(0);
      expect(r.excluded.ambiguous).toBe(1);
    }
  });
  it("subtracts a completed resolved refund once, on actual change day", () => {
    const r = build({
      returns: [
        change(),
        change(),
        change({ id: "pending", status: "pending" }),
      ],
    });
    expect(r.totals).toMatchObject({
      originalSalesIQD: 900,
      returnsIQD: 400,
      netDirectIQD: 500,
      returnCount: 1,
    });
    expect(r.rows.find((r) => r.kind === "return")).toMatchObject({
      date: "2026-12-10",
      amount: -400,
      direction: "out",
    });
    expect(
      build({ returns: [change()] }, sections, "2026-12-10", "2026-12-10")
        .totals.netDirectIQD,
    ).toBe(-400);
    expect(
      build({ returns: [change()] }, sections, "2026-12-05", "2026-12-05")
        .totals.netDirectIQD,
    ).toBe(900);
  });
  it("keeps zero refund zero and does not derive a refund from price/returnedQuantity", () => {
    const r = build({ returns: [change({ iqd: 0 })] });
    expect(r.totals.netDirectIQD).toBe(900);
    expect(r.totals.returnCount).toBe(1);
    expect(r.rows.find((r) => r.kind === "return")?.amount).toBe(0);
  });
  it("recovers original SN from revised SE using ALL exchanges, not a period slice", () => {
    const ex = change({
      id: "x1",
      iqd: 200,
      originalItemId: "i1",
      newItemId: "i2",
      date: "2026-12-15",
    });
    const v = {
      sales: [sale({ reference: "SE0001", iqd: 1100 })],
      exchanges: [ex],
      items: [item(), item({ id: "i2", price: 1200 })],
    };
    const r = build(v);
    expect(r.totals).toMatchObject({
      originalSalesIQD: 900,
      exchangeDeltaIQD: 200,
      netDirectIQD: 1100,
      saleCount: 1,
      exchangeCount: 1,
    });
    expect(r.rows.every((row) => row.originalReference === "SN0001")).toBe(
      true,
    );
    expect(
      build(v, sections, "2026-12-05", "2026-12-05").totals.netDirectIQD,
    ).toBe(900);
    expect(
      build(v, sections, "2026-12-15", "2026-12-15").totals.netDirectIQD,
    ).toBe(200);
    expect(r.products[0]).toMatchObject({
      units: 1,
      grossIQD: 1000,
      costIQD: 300,
    });
  });
  it("supports consecutive and negative exchange differences without extra sales", () => {
    const r = build({
      sales: [sale({ reference: "SE0001", iqd: 1000 })],
      exchanges: [
        change({ id: "x1", iqd: 200, originalItemId: "i1", newItemId: "i2" }),
        change({
          id: "x2",
          iqd: -100,
          originalItemId: "i2",
          newItemId: "i3",
          date: "2026-12-12",
        }),
      ],
      items: [
        item(),
        item({ id: "i2", price: 1200 }),
        item({ id: "i3", price: 1100 }),
      ],
    });
    expect(r.totals).toMatchObject({
      saleCount: 1,
      originalSalesIQD: 900,
      exchangeDeltaIQD: 100,
      netDirectIQD: 1000,
    });
  });
  it("excludes SE with missing history and edited/clamped totals rather than inventing an original", () => {
    expect(build({ sales: [sale({ reference: "SE0001" })] }).rows).toHaveLength(
      0,
    );
    const r = build({ sales: [sale({ iqd: 800 })] });
    expect(r.rows).toHaveLength(0);
    expect(r.excluded.revision).toBe(1);
    const denied = build(
      { sales: [sale({ reference: "SE0001" })] },
      { ...sections, returns: false },
    );
    expect(denied.warnings).toContain("revisionUnavailable");
  });
  it("excludes USD, null currency fields and never converts or combines them", () => {
    expect(build({ sales: [sale({ usd: 100 })] }).totals.netDirectIQD).toBe(0);
    expect(build({ sales: [sale({ usd: null })] }).warnings).toContain(
      "usdExcluded",
    );
    expect(build({ items: [item({ usd: 1 })] }).rows).toHaveLength(0);
    expect(build({ returns: [change({ usd: 1 })] }).totals.netDirectIQD).toBe(
      900,
    );
  });
  it("isolates store, ignores voided sales, non-completed changes and invalid source dates", () => {
    expect(build({ sales: [sale({ storeId: "other" })] }).rows).toHaveLength(0);
    expect(build({ sales: [sale({ status: "voided" })] }).rows).toHaveLength(0);
    expect(
      build({
        returns: [
          change({ storeId: "other" }),
          change({ status: "cancelled" }),
          change({ date: "2026-02-30" }),
          change({ date: "2026-12-04" }),
        ],
      }).totals.netDirectIQD,
    ).toBe(900);
  });
  it("classifies electronic direct cash-type sales and rejects unknown payment", () => {
    const r = build({
      sales: [sale({ payment: "transfer" })],
      returns: [change()],
    });
    expect(r.totals).toMatchObject({ cashNetIQD: 0, electronicNetIQD: 500 });
    expect(build({ sales: [sale({ payment: null })] }).rows).toHaveLength(0);
  });
  it("never counts financed or delivery values as direct income", () => {
    for (const type of ["credit", "partial", "installment", "delivery"]) {
      const r = build({
        sales: [
          sale({
            type,
            profileId: "p1",
            validProfileId: "p1",
            guestSaleId: null,
            companyId: type === "delivery" ? "carrier" : null,
          }),
        ],
        returns: [change()],
      });
      expect(r.totals.netDirectIQD).toBe(0);
      expect(r.rows.every((row) => !row.affectsDirectNet)).toBe(true);
      expect(
        r.rows.every(
          (row) => row.channel === "uncollected" && row.direction === "neutral",
        ),
      ).toBe(true);
      if (type === "delivery")
        expect(r.totals).toMatchObject({
          deliveryCount: 1,
          deliveryInvoiceIQD: 900,
        });
    }
    expect(
      build({ sales: [sale({ debtId: "debt" })] }).totals.netDirectIQD,
    ).toBe(0);
  });
  it("keeps repair charges separate, actual completion day, no receipt inference", () => {
    const repair = {
      id: "m1",
      storeId,
      profileId: "p1",
      validProfileId: "p1",
      profileCode: "CODE",
      date: "2026-12-12",
      status: "delivered",
      charge: 2000,
    };
    const r = build({
      repairs: [
        repair,
        { ...repair, id: "m2", status: "received" },
        { ...repair, id: "m3", profileId: null },
      ],
    });
    expect(r.totals).toMatchObject({
      netDirectIQD: 900,
      repairCount: 1,
      repairChargesIQD: 2000,
    });
    expect(r.rows.find((row) => row.kind === "repair")).toMatchObject({
      date: "2026-12-12",
      channel: "unknown",
      affectsDirectNet: false,
      direction: "neutral",
    });
  });
  it("respects per-source grants and never emits costs without permission", () => {
    const r = build(
      {},
      { ...sections, costs: false, repairs: false, returns: false },
    );
    expect(r.products[0]).not.toHaveProperty("costIQD");
    expect(r.incomplete).toBe(true);
    expect(
      build({}, { ...sections, sales: false, returns: false, delivery: false })
        .rows,
    ).toHaveLength(0);
  });
  it("attributes net to original seller and product analysis to original items only", () => {
    const r = build({ returns: [change()] });
    expect(r.employees[0]).toMatchObject({ key: "e1", sales: 1, netIQD: 500 });
    expect(r.products[0]).toMatchObject({
      units: 1,
      invoices: 1,
      grossIQD: 1000,
    });
  });
});
describe("typed read-only API", () => {
  it("validates strict canonical dates and uses Baghdad midnight", () => {
    expect(directDate("2026-02-30")).toBe(false);
    expect(directDate("2024-02-29")).toBe(true);
    expect(
      directStatementsInput.safeParse({ dateFrom: "2026-12-18", dateTo: to })
        .success,
    ).toBe(false);
    expect(directStatementsInput.safeParse({ storeId }).success).toBe(false);
    expect(businessDate(new Date("2026-12-16T21:01:00Z"))).toBe("2026-12-17");
  });
  it("rejects unauthenticated, default-store, accounting denied and disabled deployments before source queries", async () => {
    await expect(caller(null).report({})).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      caller({ userId: "u", storeId: "default" }).report({}),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.permissions.delete("accountingView");
    await expect(caller().report({})).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    h.permissions.add("accountingView");
    h.enabled = false;
    await expect(caller().report({})).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(h.queries).toHaveLength(0);
  });
  it("rejects inactive stores and excessive periods", async () => {
    h.queue = [[]];
    await expect(
      caller().report({ dateFrom: from, dateTo: to }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.queue = [[{ id: storeId }]];
    await expect(
      caller().report({ dateFrom: "2024-01-01", dateTo: to }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("source-denied response does not query disallowed tables or disclose zero as complete", async () => {
    h.permissions = new Set(["accountingView"]);
    h.queue = [[{ id: storeId }]];
    const r = await caller().report({ dateFrom: from, dateTo: to });
    expect(h.queries).toHaveLength(1);
    expect(r.rows).toEqual([]);
    expect(r.incomplete).toBe(true);
    expect(r.sections.costs).toBe(false);
  });
  it("joins same-store identities, selects original exchange history and omits cost projections", async () => {
    h.permissions.delete("purchasesView");
    h.queue = [
      [{ id: storeId }],
      [sale()],
      [change()],
      [],
      [item({ cost: undefined })],
      [],
    ];
    const r = await caller().report({ dateFrom: from, dateTo: to });
    expect(r.totals.netDirectIQD).toBe(500);
    const dialect = new MySqlDialect();
    for (const q of h.queries) {
      const compiled = dialect.sqlToQuery(q.where);
      expect(compiled.params).toContain(storeId);
    }
    const saleQuery = h.queries.find((q) => q.fields.guestSaleId);
    expect(saleQuery?.joins).toHaveLength(1);
    expect(dialect.sqlToQuery(saleQuery!.fields.guestSaleId).sql).toContain(
      "customer_guest_sales",
    );
    const exchangeQuery = h.queries.find((q) => q.fields.originalItemId);
    const x = dialect.sqlToQuery(exchangeQuery!.where);
    expect(x.params).not.toContain(from);
    expect(x.params).not.toContain(to);
    expect(
      h.queries.find((q) => q.fields.productType)?.fields,
    ).not.toHaveProperty("cost");
  });
  it("does not query guest/repair workflow schema when workflow is disabled", async () => {
    h.workflow = false;
    h.queue = [[{ id: storeId }], [], []];
    await caller().report({ dateFrom: from, dateTo: to });
    const q = h.queries.find((q) => q.fields.guestSaleId)!;
    expect(new MySqlDialect().sqlToQuery(q.fields.guestSaleId).sql).toBe(
      "NULL",
    );
    expect(h.queries.some((q) => q.fields.charge)).toBe(false);
  });
  it("fails closed on source truncation rather than exporting partial totals", async () => {
    h.queue = [
      [{ id: storeId }],
      Array.from({ length: DIRECT_SOURCE_LIMIT + 1 }, () => sale()),
    ];
    await expect(
      caller().report({ dateFrom: from, dateTo: to }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
  it("only exposes a query, no writes, and UI uses typed report/export, full filtered export and pagination", () => {
    const server = readFileSync(
      new URL("./directStatements.ts", import.meta.url),
      "utf8",
    );
    expect(server).not.toMatch(
      /\.mutation\(|db\.(insert|update|delete|transaction)\(/,
    );
    const client = readFileSync(
      new URL(
        "../client/src/components/statements/DirectStatement.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    expect(client).toContain("trpc.directStatements.report.useQuery");
    expect(client).toContain("rows: filtered.map");
    expect(client.replace(/\s/g, "")).toContain("filtered.slice((currentPage-1)*pageSize");
    expect(client).toContain("downloadReportExcel");
    expect(client).not.toMatch(/as any|\.useMutation\(/);
  });
});
