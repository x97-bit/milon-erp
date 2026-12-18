// TEN-09 / TEN-10 (Batch 8): store hard delete uses one reviewed graph, in one transaction per store.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { is } from "drizzle-orm";
import { getTableConfig, MySqlTable } from "drizzle-orm/mysql-core";
import * as schema from "../drizzle/schema";
import * as attendanceCorrections from "../drizzle/attendanceCorrectionsSchema";
import * as fullDay from "../drizzle/attendanceFullDayApprovalsSchema";
import * as customerPurchases from "../drizzle/customerPurchasesSchema";
import * as paymentTerms from "../drizzle/purchasePaymentTermsSchema";
import * as partyDirectory from "../drizzle/partyDirectory";
import * as partyVouchers from "../drizzle/partyVouchers";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const dialect = new MySqlDialect();
const render = (q: any) => dialect.sqlToQuery(q);

const state = vi.hoisted(() => ({
  txCount: 0, statements: [] as string[], failAt: -1 as number, committed: [] as string[][], locks: 0,
}));

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => { state.locks++; } }));

import { STORE_DELETE_PLAN, STORE_DELETE_RETAINED, hardDeleteStoreData, plannedTables, stepStatement } from "./storeHardDelete";
import { PROTECTED_STORE_RETENTION } from "./deletionRetention";

function allTables(): { name: string; cols: string[] }[] {
  const out = new Map<string, string[]>();
  for (const mod of [schema, attendanceCorrections, fullDay, customerPurchases, paymentTerms, partyDirectory, partyVouchers] as any[]) {
    for (const v of Object.values(mod)) {
      if (is(v as any, MySqlTable)) {
        const cfg = getTableConfig(v as any);
        out.set(cfg.name, cfg.columns.map((c) => c.name));
      }
    }
  }
  return [...out.entries()].map(([name, cols]) => ({ name, cols }));
}

describe("TEN-10 deletion graph is complete", () => {
  it("every schema table is either in the plan or explicitly retained with a reason", () => {
    const planned = new Set(plannedTables());
    const missing = allTables().map((t) => t.name).filter((n) => !planned.has(n) && !(n in STORE_DELETE_RETAINED));
    expect(missing).toEqual([]);
  });

  it("every store-scoped table is deleted or explicitly protected by the transactional retention fence", () => {
    const planned = new Set(plannedTables());
    const missing = allTables().filter((t) => t.cols.includes("store_id") && !planned.has(t.name) && !(t.name in PROTECTED_STORE_RETENTION)).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it("domain-independent retained tables have no store_id; protected retention is never part of the deletion graph", () => {
    const byName = new Map(allTables().map((t) => [t.name, t.cols]));
    for (const [name, reason] of Object.entries(STORE_DELETE_RETAINED)) {
      expect(byName.has(name), name).toBe(true);
      expect(reason.trim().length, name).toBeGreaterThan(10);
      if (!(name in PROTECTED_STORE_RETENTION)) expect(byName.get(name)!.includes("store_id"), name).toBe(false);
      expect(plannedTables()).not.toContain(name);
    }
  });

  it("every planned table and column exists in the schema", () => {
    const byName = new Map(allTables().map((t) => [t.name, t.cols]));
    for (const step of STORE_DELETE_PLAN) {
      expect(byName.has(step.table), step.table).toBe(true);
      const cols = byName.get(step.table)!;
      if (step.kind === "store") expect(cols, `${step.table}.${step.column}`).toContain(step.column || "store_id");
      else {
        expect(cols, `${step.table}.${step.column}`).toContain(step.column);
        const parent = byName.get(step.parentTable)!;
        expect(parent, step.parentTable).toBeTruthy();
        expect(parent, `${step.parentTable}.${step.parentKey}`).toContain(step.parentKey);
        expect(parent, `${step.parentTable}.${step.parentColumn}`).toContain(step.parentColumn || "store_id");
      }
    }
  });

  it("no table appears twice, and children are removed before their parents; the store row is last", () => {
    const names = plannedTables();
    expect(new Set(names).size).toBe(names.length);
    expect(names[names.length - 1]).toBe("stores");
    const index = (n: string) => names.indexOf(n);
    for (const step of STORE_DELETE_PLAN) {
      if (step.kind === "child") expect(index(step.table), `${step.table} before ${step.parentTable}`).toBeLessThan(index(step.parentTable));
    }
    const before: [string, string][] = [
      ["maintenance_estimate_items", "maintenance_estimates"], ["maintenance_estimates", "maintenance_diagnoses"],
      ["maintenance_sla_alerts", "external_maintenance"], ["maintenance_tracking_accesses", "maintenance_tracking_sessions"],
      ["delivery_transactions", "delivery_companies"], ["cash_register_transactions", "cash_register_sessions"],
      ["attendance_punches", "attendance_devices"], ["attendance_punches", "hr_employees"], ["hr_employees", "hr_departments"],
      ["sale_items", "sales"], ["debts", "users"], ["spin_log", "loyalty_customers"],
    ];
    for (const [a, b] of before) expect(index(a), `${a} < ${b}`).toBeLessThan(index(b));
  });

  it("user permissions are removed through the users of this store only", () => {
    const step = STORE_DELETE_PLAN.find((s) => s.table === "user_permissions")!;
    const q = render(stepStatement(step, "store-A"));
    expect(q.sql).toContain("`user_permissions`");
    expect(q.sql).toContain("`openId`");
    expect(q.sql).toContain("`users`");
    expect(q.params).toEqual(["store-A"]);
  });

  it("every statement is parameterised on the store id and cannot be widened", () => {
    for (const step of STORE_DELETE_PLAN) {
      const q = render(stepStatement(step, "store-A"));
      expect(q.params, step.table).toEqual(["store-A"]);
      expect(q.sql, step.table).toMatch(/^delete from/i);
      expect(q.sql, step.table).toMatch(/where/i);
    }
  });

  it.each(["table", "column", "parentTable", "parentKey", "parentColumn"] as const)(
    "rejects an unsafe %s identifier before building SQL", (field) => {
      const base = { kind: "child" as const, table: "synthetic_children", column: "parent_id", parentTable: "synthetic_parents", parentKey: "id", parentColumn: "store_id" };
      for (const unsafe of ["stores; DELETE FROM users", "store_id` OR 1=1 --", "stores.name", "", "123bad", "store name", "store\nname"]) {
        expect(() => stepStatement({ ...base, [field]: unsafe }, "store-synthetic")).toThrow("Unsafe identifier");
      }
    },
  );

  it.each(["table", "column"] as const)("rejects unsafe direct-store %s identifiers", (field) => {
    expect(() => stepStatement({ kind: "store", table: "stores", column: "id", [field]: "unsafe`;--" }, "store-synthetic"))
      .toThrow("Unsafe identifier");
  });

  it("hostile store ids remain bound values in every deletion step", () => {
    const target = "synthetic-' OR 1=1; --";
    for (const step of STORE_DELETE_PLAN) {
      const query = render(stepStatement(step, target));
      expect(query.params, step.table).toEqual([target]);
      expect(query.sql, step.table).not.toContain(target);
    }
  });
});

describe("TEN-09 execution", () => {
  beforeEach(() => { state.statements = []; state.failAt = -1; state.txCount = 0; state.locks = 0; });

  it("hardDeleteStoreData runs the entire plan in order and returns a trace", async () => {
    const tx = { execute: vi.fn(async (query: any) => render(query).sql.startsWith("SELECT") ? [[], []] : [{ affectedRows: 2 }]) };
    const trace = await hardDeleteStoreData(tx, "store-A");
    expect(tx.execute).toHaveBeenCalledTimes(STORE_DELETE_PLAN.length + 1);
    expect(render(tx.execute.mock.calls[0][0]).sql).toContain("information_schema.COLUMNS");
    expect(trace.map((t) => t.table)).toEqual(plannedTables());
    expect(trace[0].affectedRows).toBe(2);
  });

  it("an error part-way propagates so the surrounding transaction rolls back", async () => {
    let n = 0;
    const tx = { execute: vi.fn(async (query: any) => { if (++n === 5) throw new Error("synthetic failure"); return render(query).sql.startsWith("SELECT") ? [[], []] : [{ affectedRows: 0 }]; }) };
    await expect(hardDeleteStoreData(tx, "store-A")).rejects.toThrow("synthetic failure");
    expect(tx.execute).toHaveBeenCalledTimes(5);
  });

  it("partial optional schema stops before the first DELETE, even with flags OFF", async () => {
    const tx = { execute: vi.fn(async () => [[{ name: "renewal_requests", columnName: "id" }], []]) };
    await expect(hardDeleteStoreData(tx, "store-A")).rejects.toThrow("RETENTION_SCHEMA_INCOMPLETE");
    expect(tx.execute).toHaveBeenCalledTimes(1);
    expect(tx.execute.mock.calls.every(([query]) => !render(query).sql.match(/^delete/i))).toBe(true);
  });
});

describe("TEN-09 router wiring", () => {
  const src = readFileSync("server/superAdminRouter.ts", "utf8");
  it("single and bulk hard delete both use the shared graph inside db.transaction, after the finance lock", () => {
    const single = src.slice(src.indexOf("deleteStore: superAdminProcedure"), src.indexOf("bulkDeleteStores: superAdminProcedure"));
    const bulk = src.slice(src.indexOf("bulkDeleteStores: superAdminProcedure"), src.indexOf("// ==================== USER CRUD"));
    for (const part of [single, bulk]) {
      expect(part).toContain("db.transaction");
      expect(part).toContain("lockStoreFinance(storeId, tx)");
      expect(part).toContain("hardDeleteStoreData(tx, storeId)");
      expect(part).not.toMatch(/DELETE FROM/);
      expect(part).not.toMatch(/db\.execute\(sql`DELETE/);
    }
  });
  it("bulk keeps reporting failedStoreIds and does not invalidate failed stores", () => {
    const bulk = src.slice(src.indexOf("bulkDeleteStores: superAdminProcedure"), src.indexOf("// ==================== USER CRUD"));
    expect(bulk).toContain("failedStoreIds.push(storeId)");
    expect(bulk).toContain("successfulStoreIds.push(storeId)");
    expect(bulk).toContain("for (const storeId of successfulStoreIds)");
    expect(bulk).toContain("invalidateDeletedStoreAccess(storeId)");
  });
});
