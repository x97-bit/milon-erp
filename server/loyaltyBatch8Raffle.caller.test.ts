// Batch 8 TEN-08: generating a raffle link must never reopen a completed raffle.
// The real loyaltyRouter runs against in-memory mocks; no SQL or runtime configuration.
import { beforeEach, describe, expect, it, vi } from "vitest";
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

beforeEach(() => { h.queue.length = 0; h.reads.length = 0; h.writes.length = 0; });

describe("TEN-08: raffle link generation", () => {
  it("refuses a completed raffle and writes nothing (winner and prize stay immutable)", async () => {
    h.queue.push([{ id: 7, status: "completed", inventoryId: "prize-1", winnerPhone: "07700000000" }]);
    await expect(caller.raffles.generateLink({ raffleId: 7 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toEqual([]);
  });

  it("refuses a raffle that does not belong to the store", async () => {
    h.queue.push([]);
    await expect(caller.raffles.generateLink({ raffleId: 99 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.writes).toEqual([]);
  });

  it("refuses when the linked prize is sold out or depleted", async () => {
    h.queue.push([{ id: 7, status: "active", inventoryId: "prize-1" }], [{ quantity: 0, status: "sold" }]);
    await expect(caller.raffles.generateLink({ raffleId: 7 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writesTo(schema.raffles)).toEqual([]);
  });

  it("issues a token for an upcoming raffle, reading the raffle under a row lock", async () => {
    h.queue.push([{ id: 7, status: "upcoming", inventoryId: null }]);
    const result = await caller.raffles.generateLink({ raffleId: 7 });
    expect(result.success).toBe(true);
    expect(result.token).toMatch(/^[0-9a-f]{32}$/);
    expect(h.reads[0].locked).toBe(true);
    expect(writesTo(schema.raffles, "update")).toHaveLength(1);
    expect(writesTo(schema.raffles, "update")[0].data).toMatchObject({ status: "active", raffleToken: result.token });
  });

  it("regenerates the link of an active raffle that still has prize stock", async () => {
    h.queue.push([{ id: 7, status: "active", inventoryId: "prize-1" }], [{ quantity: 2, status: "in_stock" }]);
    await expect(caller.raffles.generateLink({ raffleId: 7 })).resolves.toMatchObject({ success: true });
    expect(writesTo(schema.raffles, "update")).toHaveLength(1);
  });
});

describe("TEN-07: the legacy purchase-point award route is retired", () => {
  it("no longer exists, so a caller cannot credit points for a supplied invoice", async () => {
    expect((loyaltyRouter as any)._def.procedures["points.award"]).toBeUndefined();
    await expect((caller as any).points.award({ customerPhone: "07700000000", invoiceId: "foreign-invoice", invoiceTotal: 5_000_000 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.writes).toEqual([]);
  });
  it("the sale-owned flows (calculate, useDiscount) are still routed", () => {
    expect((loyaltyRouter as any)._def.procedures["points.calculate"]).toBeDefined();
    expect((loyaltyRouter as any)._def.procedures["points.useDiscount"]).toBeDefined();
  });
});
