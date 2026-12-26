import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";

const state = vi.hoisted(() => ({
  warranties: [] as any[], stores: [] as any[],
  events: [] as any[], failWrite: false,
  tail: Promise.resolve(),
}));

// Only the database boundary is replaced; the production router, Zod input,
// business calendar and real Drizzle predicates execute. No database is opened.
vi.mock("./db", async () => {
  const schema = await vi.importActual<any>("../drizzle/schema");
  const dialect = new MySqlDialect();
  function executor(transactional: boolean): any {
    return {
      select: () => {
        let table: any;
        let predicate: any;
        const rows = () => {
          const name = getTableName(table);
          const { params } = dialect.sqlToQuery(predicate);
          state.events.push({ kind: "read", name, params, transactional });
          if (name === "warranties") {
            return state.warranties.filter(w => params.length === 1
              ? w.warrantyNumber === params[0]
              : w.id === params[0] && w.storeId === params[1]).map(w => ({ ...w }));
          }
          if (name === "stores") return state.stores.filter(s => s.id === params[0]);
          throw new Error(`Unexpected table: ${name}`);
        };
        const chain: any = {
          from: (next: any) => { table = next; return chain; },
          where: (next: any) => { predicate = next; return chain; },
          limit: () => Promise.resolve(rows()),
          for: (mode: string) => {
            state.events.push({ kind: "lock", mode, transactional });
            return Promise.resolve(rows());
          },
          then: (resolve: any, reject: any) => Promise.resolve(rows()).then(resolve, reject),
        };
        return chain;
      },
      update: (table: any) => ({ set: (values: any) => ({ where: async (predicate: any) => {
        const { params } = dialect.sqlToQuery(predicate);
        state.events.push({ kind: "write", name: getTableName(table), params, values, transactional });
        if (state.failWrite) throw new Error("Synthetic write rejection");
        for (const row of state.warranties) {
          if (row.id === params[0] && row.storeId === params[1]) Object.assign(row, values);
        }
      } }) }),
    };
  }
  const db = {
    ...executor(false),
    // Deterministic transactional fake: serializes snapshots and rolls back
    // rejected writes. This is not evidence of a live MySQL lock schedule.
    transaction: async (callback: any) => {
      const prior = state.tail;
      let release!: () => void;
      state.tail = new Promise<void>(resolve => { release = resolve; });
      await prior;
      const snapshot = state.warranties.map(row => ({ ...row }));
      state.events.push({ kind: "begin" });
      try {
        const result = await callback(executor(true));
        state.events.push({ kind: "commit" });
        return result;
      } catch (error) {
        state.warranties = snapshot;
        state.events.push({ kind: "rollback" });
        throw error;
      } finally { release(); }
    },
  };
  return { db, schema, queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60_000 } };
});
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn() }));

import { db } from "./db";
import { warrantyRouter } from "./warrantyRouter";
import { warrantyVerifyHandler } from "./warrantyVerify";
import { signWarrantyVerifyKey } from "./warrantyVerifyKey";

const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Synthetic owner" } };
const input = { warrantyId: "w-a", additionalDays: 7, reason: "Synthetic extension" };
function row(overrides: any = {}) {
  return { id: "w-a", storeId: "store-a", warrantyNumber: "WR-2026-0001", saleId: "sale-a", saleItemId: "item-a", status: "active", warrantyType: "screen", startDate: "2026-12-01", endDate: "2026-12-21", durationDays: 20, notes: "Original note", ...overrides };
}
async function verify(key?: string) {
  let body: any;
  const res: any = { status: vi.fn(() => res), json: vi.fn(value => { body = value; return res; }) };
  await warrantyVerifyHandler({ params: { warrantyNumber: "WR-2026-0001" }, query: key ? { k: key } : {} } as any, res);
  return body;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T21:05:00Z")); // Baghdad: December 21, 00:05.
  vi.stubEnv("JWT_SECRET", "synthetic-warranty-release-secret");
  vi.stubEnv("WARRANTY_VERIFY_REQUIRE_KEY", "0");
  state.warranties = [row()];
  state.stores = [{ id: "store-a", name: "Synthetic A" }, { id: "store-b", name: "Synthetic B" }];
  state.events = [];
  state.failWrite = false;
  state.tail = Promise.resolve();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("release1221 warranty Baghdad verification", () => {
  it("expires yesterday at Baghdad midnight while the UTC date is still yesterday", async () => {
    state.warranties[0].endDate = "2026-12-20";
    const result = await verify();
    expect(result.warranty).toMatchObject({ status: "expired", daysRemaining: 0, isActive: false });
    expect(state.events.some(event => event.kind === "write")).toBe(false);
  });
  it("keeps the end date itself eligible through the Baghdad business day", async () => {
    expect((await verify()).warranty).toMatchObject({ status: "active", daysRemaining: 0, isActive: true });
    vi.setSystemTime(new Date("2026-12-21T20:59:59Z"));
    expect((await verify()).warranty.isActive).toBe(true);
    vi.setSystemTime(new Date("2026-12-21T21:00:00Z"));
    expect((await verify()).warranty).toMatchObject({ status: "expired", daysRemaining: 0, isActive: false });
  });
  it("counts tomorrow as one Baghdad day and preserves signed QR store isolation", async () => {
    state.warranties.push(row({ id: "w-b", storeId: "store-b", endDate: "2026-12-22" }));
    const key = signWarrantyVerifyKey("store-b", "WR-2026-0001")!;
    const result = await verify(key);
    expect(result.warranty).toMatchObject({ daysRemaining: 1, isActive: true });
    expect(result.store).toEqual({ name: "Synthetic B" });
    expect(result.warranty).not.toHaveProperty("saleId");
    expect((await verify()).verified).toBe(false);
  });
  it.each(["voided", "claimed", "expired", "returned"])("does not call a %s warranty active even when its end date is future", async status => {
    state.warranties[0] = row({ status, endDate: "2027-01-01" });
    expect((await verify()).warranty).toMatchObject({ status, isActive: false });
  });
});

describe("release1221 transaction-protected warranty extension", () => {
  it("extends an eligible end-today warranty from its existing end, retaining status and note", async () => {
    expect(await warrantyRouter.createCaller(context).extend(input)).toEqual({ newEndDate: "2026-12-28", newDuration: 27 });
    expect(state.warranties[0]).toMatchObject({ status: "active", endDate: "2026-12-28", durationDays: 27, notes: "Original note\n[تمديد: +7 يوم - Synthetic extension]" });
    expect(state.events.filter(e => e.kind === "lock")).toEqual([{ kind: "lock", mode: "update", transactional: true }]);
    expect(state.events.find(e => e.kind === "write")).toMatchObject({ transactional: true, params: ["w-a", "store-a"] });
    expect(state.events.find(e => e.kind === "write").values).not.toHaveProperty("status");
  });
  it.each(["voided", "claimed", "expired", "returned"])("rejects %s without changing its audit history or dates", async status => {
    state.warranties[0].status = status;
    const original = { ...state.warranties[0] };
    await expect(warrantyRouter.createCaller(context).extend(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.warranties[0]).toEqual(original);
    expect(state.events.some(e => e.kind === "write")).toBe(false);
  });
  it("rejects stale active status that expired in Baghdad before UTC midnight", async () => {
    state.warranties[0].endDate = "2026-12-20";
    await expect(warrantyRouter.createCaller(context).extend(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.events.some(e => e.kind === "write")).toBe(false);
  });
  it("cannot extend another store's warranty", async () => {
    state.warranties[0].storeId = "store-b";
    await expect(warrantyRouter.createCaller(context).extend(input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.events.some(e => e.kind === "write")).toBe(false);
    expect(state.events.find(e => e.kind === "read").params).toEqual(["w-a", "store-a"]);
  });
  it("rejects fractional days before opening any transaction", async () => {
    await expect(warrantyRouter.createCaller(context).extend({ ...input, additionalDays: 1.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.events).toEqual([]);
  });
  it("retains both extensions and audit notes when requests overlap", async () => {
    await Promise.all([warrantyRouter.createCaller(context).extend(input), warrantyRouter.createCaller(context).extend({ ...input, additionalDays: 14, reason: "Second synthetic extension" })]);
    expect(state.warranties[0]).toMatchObject({ endDate: "2027-01-11", durationDays: 41 });
    expect(state.warranties[0].notes).toContain("Synthetic extension");
    expect(state.warranties[0].notes).toContain("Second synthetic extension");
    expect(state.events.filter(e => e.kind === "commit")).toHaveLength(2);
  });
  it("observes a committed return's voided state instead of reviving it", async () => {
    const returned = db.transaction(async () => { state.warranties[0].status = "voided"; });
    const extension = warrantyRouter.createCaller(context).extend(input);
    await returned;
    await expect(extension).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.warranties[0].status).toBe("voided");
    expect(state.events.some(e => e.kind === "write")).toBe(false);
  });
  it("rolls back and reports a rejected write rather than claiming success", async () => {
    const original = { ...state.warranties[0] };
    state.failWrite = true;
    await expect(warrantyRouter.createCaller(context).extend(input)).rejects.toThrow("Synthetic write rejection");
    expect(state.warranties[0]).toEqual(original);
    expect(state.events.at(-1).kind).toBe("rollback");
  });
});
