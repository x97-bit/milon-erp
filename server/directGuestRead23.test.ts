import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const h = vi.hoisted(() => ({
  directory: true,
  workflow: false,
  permissions: new Set<string>(),
  queue: [] as (unknown[] | Error)[],
  queries: [] as {
    fields: any;
    table: any;
    where: any;
    joins: { table: any; predicate: any }[];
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
  customerDirectoryEnabled: () => h.directory,
}));
vi.mock("./customerWorkflow", () => ({
  customerWorkflowEnabled: () => h.workflow,
}));
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: {
    select: (fields: any) => {
      const q = {
        fields,
        table: undefined as any,
        where: undefined as any,
        joins: [] as { table: any; predicate: any }[],
        limit: Infinity,
      };
      const chain: any = {
        from: (table: any) => { q.table = table; return chain; },
        leftJoin: (table: any, predicate: any) => {
          q.joins.push({ table, predicate });
          return chain;
        },
        where: (predicate: any) => { q.where = predicate; return chain; },
        orderBy: () => chain,
        limit: (limit: number) => { q.limit = limit; return chain; },
        then: (resolve: any, reject: any) => {
          h.queries.push(q);
          const next = h.queue.shift();
          return (next instanceof Error ? Promise.reject(next) : Promise.resolve(next ?? []))
            .then(resolve, reject);
        },
      };
      return chain;
    },
  },
}));

import {
  directStatementsRouter,
  type DirectSaleSource,
  type DirectItemSource,
} from "./directStatements";

const storeId = "store-a";
const period = { dateFrom: "2026-12-01", dateTo: "2026-12-17" };
const installed = [{ columnName: "store_id" }, { columnName: "sale_id" }];
const dialect = new MySqlDialect();
const caller = (user: any = { userId: "u1", role: "user", storeId }) =>
  directStatementsRouter.createCaller({ user, req: {}, res: {} } as any);
const sale = (overrides: Partial<DirectSaleSource> = {}): DirectSaleSource => ({
  id: "s1", storeId, date: "2026-12-05", reference: "SN0001",
  status: "posted", type: "cash", profileId: null, validProfileId: null,
  profileCode: null, guestSaleId: "s1", iqd: 900, usd: 0, discount: 100,
  payment: "cash", debtId: null, installmentId: null, deliveryId: null,
  companyId: null, seller: "Seller", employeeId: "e1", userId: "u1",
  ...overrides,
});
const item: DirectItemSource = {
  id: "i1", storeId, saleId: "s1", name: "Phone", productType: "phone",
  quantity: 1, price: 1000, usd: 0,
};
function seed(columns: unknown[], source = sale()) {
  // Store, optional schema probe, sales, full exchanges/returns history, items.
  h.queue = [[{ id: storeId }], columns, [source], [], [], [item]];
}
const metadataQuery = () => h.queries.find((q) => q.fields.columnName);
const salesQuery = () => h.queries.find((q) => q.fields.guestSaleId);

beforeEach(() => {
  h.directory = true;
  h.workflow = false;
  h.permissions = new Set(["accountingView", "salesView", "returnsView", "maintenanceView"]);
  h.queue = [];
  h.queries = [];
});

describe("stored guest evidence with write workflow disabled", () => {
  it("reads positive stored evidence when both optional columns exist without enabling repairs or writes", async () => {
    seed(installed);
    const result = await caller().report(period);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ audience: "guest", identity: "", amount: 900 });
    expect(result.totals.netDirectIQD).toBe(900);
    expect(result.sections.repairs).toBe(false);
    expect(h.workflow).toBe(false);
    expect(h.queries.some((q) => q.fields.charge)).toBe(false);
    expect(h.queue).toHaveLength(0);
    const probe = metadataQuery()!;
    expect(dialect.sqlToQuery(probe.table).sql).toBe("information_schema.COLUMNS");
    expect(dialect.sqlToQuery(probe.where).sql).toContain("TABLE_SCHEMA = DATABASE()");
    expect(dialect.sqlToQuery(probe.where).sql).toContain("TABLE_NAME = 'customer_guest_sales'");
    expect(probe.limit).toBe(3);
    const q = salesQuery()!;
    const evidence = dialect.sqlToQuery(q.fields.guestSaleId);
    expect(evidence.sql).toContain("customer_guest_sales");
    expect(evidence.sql).toContain("`customer_guest_sales`.`store_id` = ?");
    expect(evidence.sql).toContain("`customer_guest_sales`.`sale_id` = `sales`.`id`");
    expect(evidence.params).toEqual([storeId]);
    expect(dialect.sqlToQuery(q.where).params).toContain(storeId);
    expect(q.joins).toHaveLength(1);
    const join = dialect.sqlToQuery(q.joins[0].predicate);
    expect(join.sql).toContain("`store_customers`.`id` = `sales`.`customer_profile_id`");
    expect(join.params).toEqual([storeId]);
    const service = readFileSync(new URL("./directStatements.ts", import.meta.url), "utf8");
    expect(service).not.toMatch(/\.mutation\(|db\.(insert|update|delete|transaction)\(/);
  });

  it("preserves directory-only legacy schemas without touching the missing guest table", async () => {
    seed([], sale({ guestSaleId: null }));
    const result = await caller().report(period);
    expect(dialect.sqlToQuery(salesQuery()!.fields.guestSaleId).sql).toBe("NULL");
    expect(result.rows).toHaveLength(0);
    expect(result.excluded.ambiguous).toBe(1);
    expect(result.incomplete).toBe(true);
  });

  it("rechecks optional schema on every report instead of retaining cross-request availability", async () => {
    seed(installed);
    expect((await caller().report(period)).rows[0].audience).toBe("guest");
    seed([], sale({ guestSaleId: null }));
    const legacy = await caller().report(period);
    expect(legacy.rows).toHaveLength(0);
    expect(h.queries.filter((q) => q.fields.columnName)).toHaveLength(2);
    const sales = h.queries.filter((q) => q.fields.guestSaleId);
    expect(dialect.sqlToQuery(sales[1].fields.guestSaleId).sql).toBe("NULL");
  });

  it("never promotes a missing, mismatched or conflicting proof to a guest", async () => {
    for (const source of [
      sale({ guestSaleId: null }),
      sale({ guestSaleId: "foreign-sale" }),
      sale({ profileId: "p1", validProfileId: "p1" }),
      sale({ profileId: "p1", validProfileId: null }),
      sale({ storeId: "foreign-store" }),
    ]) {
      seed(installed, source);
      const result = await caller().report(period);
      expect(result.rows).toHaveLength(0);
      expect(result.totals.netDirectIQD).toBe(0);
    }
  });

  it("keeps a verified registered sale registered instead of joining by an empty identity", async () => {
    seed(installed, sale({ profileId: "p1", validProfileId: "p1", profileCode: "CODE", guestSaleId: null }));
    const result = await caller().report(period);
    expect(result.rows[0]).toMatchObject({ audience: "registered", identity: "CODE" });
  });

  it("fails closed for partial, duplicate or malformed schema metadata before sales", async () => {
    for (const columns of [
      [{ columnName: "store_id" }],
      [{ columnName: "sale_id" }],
      [{ columnName: "store_id" }, { columnName: "store_id" }],
      [{ columnName: "unexpected" }],
      [null],
    ]) {
      h.queries = [];
      h.queue = [[{ id: storeId }], columns];
      await expect(caller().report(period)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(h.queries).toHaveLength(2);
      expect(salesQuery()).toBeUndefined();
    }
  });

  it("propagates metadata and source read errors rather than retrying as NULL or returning zero", async () => {
    for (const stage of ["metadata", "sales"] as const) {
      h.queries = [];
      const failure = new Error(`synthetic ${stage} read failure`);
      h.queue = stage === "metadata"
        ? [[{ id: storeId }], failure]
        : [[{ id: storeId }], installed, failure];
      await expect(caller().report(period)).rejects.toMatchObject({
        code: "INTERNAL_SERVER_ERROR", cause: failure,
      });
      expect(h.queries).toHaveLength(stage === "metadata" ? 2 : 3);
    }
  });

  it("does not probe or disclose guest evidence before authentication, accounting and directory gates", async () => {
    await expect(caller(null).report(period)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller({ userId: "u1", storeId: "default" }).report(period))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    h.permissions.delete("accountingView");
    await expect(caller().report(period)).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.permissions.add("accountingView");
    h.directory = false;
    await expect(caller().report(period)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.queries).toHaveLength(0);
  });

  it("does not probe optional schema for inactive stores or denied sales access", async () => {
    h.queue = [[]];
    await expect(caller().report(period)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(metadataQuery()).toBeUndefined();
    h.queries = [];
    h.permissions = new Set(["accountingView"]);
    h.queue = [[{ id: storeId }]];
    const result = await caller().report(period);
    expect(h.queries).toHaveLength(1);
    expect(result.rows).toHaveLength(0);
    expect(result.incomplete).toBe(true);
    expect(metadataQuery()).toBeUndefined();
  });

  it("retains the enabled workflow path without an additional schema probe", async () => {
    h.workflow = true;
    h.queue = [[{ id: storeId }], [sale()], [], [], [item], []];
    const result = await caller().report(period);
    expect(result.rows[0].audience).toBe("guest");
    expect(result.sections.repairs).toBe(true);
    expect(metadataQuery()).toBeUndefined();
    expect(dialect.sqlToQuery(salesQuery()!.fields.guestSaleId).sql).toContain("customer_guest_sales");
  });
});
