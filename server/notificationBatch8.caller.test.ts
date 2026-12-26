// Batch 8 TEN-03 / TEN-04: notification audience and policy authority.
// The real notificationRouter runs against in-memory mocks; no SQL or runtime configuration.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC, TRPCError } from "@trpc/server";

const h = vi.hoisted(() => ({
  perms: new Set<string>(),
  reads: [] as Array<{ table?: any; where?: any; lock?: string }>,
  writes: [] as Array<{ kind: string; table: any; data?: any; where?: any }>,
  queue: [] as any[][],
  transactions: 0,
}));

vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const chain = () => {
    const rec: any = {};
    h.reads.push(rec);
    const c: any = {};
    for (const n of ["limit", "orderBy", "offset", "innerJoin", "leftJoin", "groupBy"]) c[n] = () => c;
    c.from = (t: any) => { rec.table = t; return c; };
    c.where = (w: any) => { rec.where = w; return c; };
    c.for = (lock: string) => { rec.lock = lock; return c; };
    c.then = (res: any, rej: any) => Promise.resolve(h.queue.shift() || []).then(res, rej);
    return c;
  };
  const db = {
    select: chain,
    insert: (table: any) => ({ values: async (data: any) => { h.writes.push({ kind: "insert", table, data }); } }),
    update: (table: any) => ({ set: (data: any) => ({ where: async (where: any) => { h.writes.push({ kind: "update", table, data, where }); } }) }),
    delete: (table: any) => ({ where: async (where: any) => { h.writes.push({ kind: "delete", table, where }); } }),
    transaction: async (execute: (tx: any) => Promise<unknown>) => { h.transactions++; return execute(db); },
  };
  return { schema, db };
});
vi.mock("./trpc", () => {
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, publicProcedure: t.procedure, middleware: t.middleware };
});
vi.mock("./permissionMiddleware", async () => {
  const { middleware } = await import("./trpc");
  const adminClass = (r?: string) => r === "admin" || r === "store_admin" || r === "root";
  return {
    userHasPermission: async (user: any, p: string) => adminClass(user?.role) || h.perms.has(p),
    requirePermission: (...keys: string[]) => middleware(async ({ ctx, next }: any) => {
      if (adminClass(ctx.user?.role) || keys.every((k) => h.perms.has(k))) return next({ ctx });
      throw new TRPCError({ code: "FORBIDDEN" });
    }),
  };
});

const { notificationRouter } = await import("./notificationRouter");
const { schema } = await import("./db");

const employee = { userId: "emp-1", storeId: "store-1", role: "user", name: "Synthetic Employee" };
const owner = { userId: "owner-1", storeId: "store-1", role: "store_admin", name: "Synthetic Owner" };
const callerFor = (user: any) => notificationRouter.createCaller({ req: {}, res: {}, user } as any);

/** Every string bound anywhere in a drizzle where-clause. */
function boundStrings(node: any, out: string[] = [], seen = new Set<any>(), depth = 0): string[] {
  if (node == null || depth > 60) return out;
  if (typeof node === "string") { out.push(node); return out; }
  if (typeof node !== "object" || seen.has(node)) return out;
  seen.add(node);
  if (Array.isArray(node)) { for (const i of node) boundStrings(i, out, seen, depth + 1); return out; }
  if (node.constructor?.name === "MySqlTable" || ("_" in node && node._?.columns)) return out;
  if (Array.isArray(node.queryChunks)) boundStrings(node.queryChunks, out, seen, depth + 1);
  if ("value" in node && node.constructor?.name === "Param") boundStrings(node.value, out, seen, depth + 1);
  return out;
}
const lastWhere = () => boundStrings(h.reads[h.reads.length - 1].where);

beforeEach(() => { h.perms.clear(); h.reads.length = 0; h.writes.length = 0; h.queue.length = 0; h.transactions = 0; });

describe("TEN-03: broadcast notifications are filtered by the reader's domain permission", () => {
  const financeTypes = ["installment_overdue", "debt_overdue", "cash_register_difference", "daily_summary", "subscription_expiring"];

  it("an employee with no domain permission can read none of the broadcast domain types (list)", async () => {
    await callerFor(employee).list();
    const strings = lastWhere();
    for (const type of [...financeTypes, "low_stock", "warranty_expiring", "maintenance_ready"]) expect(strings).not.toContain(type);
    expect(strings).toContain("emp-1");
  });

  it("grants exactly the types of the permissions the employee holds", async () => {
    h.perms.add("debtsView");
    await callerFor(employee).list();
    const strings = lastWhere();
    expect(strings).toContain("debt_overdue");
    expect(strings).not.toContain("installment_overdue");
    expect(strings).not.toContain("cash_register_difference");
  });

  it("the unread counters use the same audience as the list", async () => {
    await callerFor(employee).unreadCount();
    expect(lastWhere()).not.toContain("debt_overdue");
    await callerFor(employee).unreadByCategory();
    expect(lastWhere()).not.toContain("installment_overdue");
    h.perms.add("installmentsView");
    await callerFor(employee).unreadCount();
    expect(lastWhere()).toContain("installment_overdue");
  });

  it("mark-read and mark-all-read cannot touch a notification the employee may not read", async () => {
    await callerFor(employee).markRead({ id: "n1" });
    expect(boundStrings(h.writes[0].where)).not.toContain("debt_overdue");
    await callerFor(employee).markAllRead();
    expect(boundStrings(h.writes[1].where)).not.toContain("cash_register_difference");
  });

  it("support previews are bound to the ticket opener, never to a domain permission", async () => {
    await callerFor(employee).list();
    const strings = lastWhere();
    expect(strings).toContain("support");
    expect(strings).not.toContain("support_reply");
  });

  it("the owner is not restricted by a type list", async () => {
    await callerFor(owner).list();
    const strings = lastWhere();
    expect(strings).not.toContain("debt_overdue");
    expect(strings).not.toContain("emp-1");
    expect(strings).toContain("store-1");
  });
});

describe("TEN-04: preferences and store-wide cleanup need settings authority", () => {
  it("an employee without settingsAccess cannot change the store notification policy", async () => {
    await expect(callerFor(employee).updatePreferences({ debtOverdue: false })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.writes).toEqual([]);
    expect(h.transactions).toBe(0);
  });

  it("an employee with settingsAccess, and the owner, can", async () => {
    h.perms.add("settingsAccess");
    h.queue.push([{ id: "store-1" }], [], [{ id: "store-1" }], [{ id: "prefs-1", storeId: "store-1" }]);
    await expect(callerFor(employee).updatePreferences({ debtOverdue: false })).resolves.toEqual({ success: true });
    await expect(callerFor(owner).updatePreferences({ lowStock: false })).resolves.toEqual({ success: true });
    expect(h.transactions).toBe(2);
    const locks = h.reads.filter(read => read.table === schema.stores);
    expect(locks).toHaveLength(2);
    for (const read of locks) { expect(read.lock).toBe("update"); expect(boundStrings(read.where)).toContain("store-1"); }
    expect(h.writes).toHaveLength(2);
    expect(h.writes[0]).toMatchObject({ kind: "insert", table: schema.notificationPreferences, data: { storeId: "store-1", debtOverdue: false } });
    expect(h.writes[1]).toMatchObject({ kind: "update", table: schema.notificationPreferences, data: { lowStock: false } });
    expect(boundStrings(h.writes[1].where)).toEqual(expect.arrayContaining(["prefs-1", "store-1"]));
    expect(h.queue).toHaveLength(0);
  });

  it("rejects a missing store before inserting preferences, then permits a full valid store fixture", async () => {
    h.queue.push([]);
    await expect(callerFor(owner).updatePreferences({ lowStock: false })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.writes).toEqual([]);
    expect(h.reads[0].lock).toBe("update");
    h.queue.push([{ id: "store-1" }], []);
    await expect(callerFor(owner).updatePreferences({ lowStock: false })).resolves.toEqual({ success: true });
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]).toMatchObject({ kind: "insert", table: schema.notificationPreferences, data: { storeId: "store-1", lowStock: false } });
  });

  it("an employee without settingsAccess can only clean notifications addressed to themselves", async () => {
    await callerFor(employee).deleteOld({ olderThanDays: 30 });
    const del = h.writes.find((w) => w.kind === "delete" && w.table === schema.storeNotifications)!;
    expect(boundStrings(del.where)).toContain("emp-1");
  });

  it("settings authority cleans store-wide (no recipient restriction)", async () => {
    await callerFor(owner).deleteOld({ olderThanDays: 30 });
    const del = h.writes.find((w) => w.kind === "delete")!;
    const strings = boundStrings(del.where);
    expect(strings).toContain("store-1");
    expect(strings).not.toContain("owner-1");
  });
});
