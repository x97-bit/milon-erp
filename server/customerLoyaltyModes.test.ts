// Batch 8 TEN-08: generating a raffle link must never reopen a completed raffle.
// The real loyaltyRouter runs against in-memory mocks; no SQL or runtime configuration.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC } from "@trpc/server";

const h = vi.hoisted(() => ({
  queue: [] as any[][],
  reads: [] as Array<{ table?: any; where?: any; locked: boolean }>,
  writes: [] as Array<{ kind: string; table: any; data?: any; where?: any }>,
}));

vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const select = () => {
    const rec: any = { locked: false };
    h.reads.push(rec);
    const c: any = {};
    for (const n of ["limit", "orderBy", "offset", "innerJoin", "leftJoin", "groupBy"]) c[n] = () => c;
    c.from = (t: any) => { rec.table = t; return c; };
    c.where = (w: any) => { rec.where = w; return c; };
    c.for = () => { rec.locked = true; return c; };
    c.then = (res: any, rej: any) => Promise.resolve(h.queue.shift() || []).then(res, rej);
    return c;
  };
  const tx = {
    select,
    insert: (table: any) => ({ values: async (data: any) => { h.writes.push({ kind: "insert", table, data }); return { affectedRows: 1 }; } }),
    update: (table: any) => ({ set: (data: any) => ({ where: async (where: any) => { h.writes.push({ kind: "update", table, data, where }); return { affectedRows: 1 }; } }) }),
    delete: (table: any) => ({ where: async (where: any) => { h.writes.push({ kind: "delete", table, where }); return { affectedRows: 1 }; } }),
  };
  return { schema, db: { ...tx, transaction: async (fn: any) => fn(tx) } };
});
vi.mock("./trpc", () => {
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, publicProcedure: t.procedure, middleware: t.middleware };
});
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));

const { loyaltyRouter } = await import("./loyaltyRouter");
const { schema } = await import("./db");
const ctx = { req: {}, res: {}, user: { userId: "owner-a", storeId: "store-a", role: "store_admin", name: "Owner A" } };
const caller = loyaltyRouter.createCaller(ctx as any);
const writesTo = (table: any, kind?: string) => h.writes.filter((w) => w.table === table && (!kind || w.kind === kind));

beforeEach(() => {
  h.queue.length = 0; h.reads.length = 0; h.writes.length = 0;
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"); vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
});
afterEach(() => vi.unstubAllEnvs());


const account = { id: 1, storeId: "store-a", userId: "owner-a", customerProfileId: "profile-a", phone: "077111", totalPoints: 100, lifetimePoints: 100, membershipLevel: "bronze" };
describe("loyalty identity-preserving degraded mode", () => {
  it.each(["enroll", "add", "deduct", "redeem"])("refuses profile %s before mutation; existing profile balances remain read-only", async operation => {
    const action = operation === "enroll" ? () => caller.customers.getOrCreate({ customerProfileId: "profile-a" })
      : operation === "add" ? () => caller.customers.addPoints({ customerProfileId: "profile-a", points: 1 })
      : operation === "deduct" ? () => caller.customers.deductPoints({ customerProfileId: "profile-a", points: 1 })
      : () => caller.points.useDiscount({ customerProfileId: "profile-a", invoiceId: "sale-a", invoiceTotal: 100000, invoiceProfit: 50000, discountAmount: 1000 });
    await expect(action()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toEqual([]);
  });
  it("retains exact-profile search and history reads while degraded", async () => {
    h.queue.push([account]); await expect(caller.customers.search({ customerProfileId: "profile-a" })).resolves.toMatchObject({ customerProfileId: "profile-a", totalPoints: 100 });
    h.queue.push([account], [{ customerProfileId: "profile-a", reason: "purchase", pointsAdded: 100 }]);
    await expect(caller.customers.history({ customerProfileId: "profile-a" })).resolves.toEqual([{ customerProfileId: "profile-a", reason: "purchase", pointsAdded: 100 }]);
    expect(h.writes).toEqual([]);
  });
  it("legacy adjustment remains allowed and does not acquire profile identity", async () => {
    h.queue.push([], [{ ...account, customerProfileId: null }]);
    await expect(caller.customers.addPoints({ phone: "077111", points: 3 })).resolves.toMatchObject({ newTotal: 103 });
    const audit = writesTo(schema.pointsTransactions, "insert")[0].data;
    expect(audit).toMatchObject({ customerPhone: "077111", pointsAdded: 3 }); expect(audit.customerProfileId).toBeUndefined();
  });
  it("OFF refuses profile search rather than falling back to shared phone", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0"); vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    await expect(caller.customers.search({ customerProfileId: "profile-a", phone: "077111" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toEqual([]);
  });
});
