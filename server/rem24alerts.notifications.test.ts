import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { initTRPC, TRPCError } from "@trpc/server";

const h = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>,
  locks: [] as string[],
  writes: [] as { table: string; tx: boolean; kind: string }[],
  reads: [] as { table: string; tx: boolean }[],
  tail: Promise.resolve() as Promise<unknown>,
  failInsert: false,
}));
vi.mock("drizzle-orm", async original => {
  const actual = await original<typeof import("drizzle-orm")>();
  const op = (op: string) => (...args: any[]) => ({ op, args });
  return { ...actual, eq: op("eq"), and: op("and"), or: op("or"), gt: op("gt"),
    gte: op("gte"), lt: op("lt"), lte: op("lte"), isNull: op("isNull"),
    sql: (strings: TemplateStringsArray, ...args: any[]) => ({ op: "sql", strings: [...strings], args }) };
});
vi.mock("./db", async () => {
  const { getTableName } = await import("drizzle-orm");
  const tableName = (table: any) => table.table ?? getTableName(table);
  const columns: Record<string, string[]> = {
    stores: ["id", "name", "isActive"],
    installments: ["storeId", "status", "remainingAmount", "nextPaymentDate"],
    inventory: ["storeId", "status", "quantity", "minQuantity"],
    debts: ["storeId", "status", "remainingAmount", "dueDate"],
    warranties: ["storeId", "status", "endDate"],
    subscriptions: ["storeId", "status", "endDate"],
    notificationPreferences: ["id", "storeId"],
    storeNotifications: ["id", "storeId", "type", "relatedEntityId", "relatedEntityType", "createdAt"],
    sales: ["storeId", "status", "saleDate", "totalPriceDinar", "totalPriceUSD"],
  };
  const schema = Object.fromEntries(Object.entries(columns).map(([table, cols]) => [table,
    Object.fromEntries([["table", table], ...cols.map(field => [field, { column: field, table }])])
  ]));
  function val(expression: any, row: any): any {
    if (expression?.column) return row[expression.column];
    if (expression?.table && expression?.name) {
      const field = ({ store_id: "storeId", operation_type: "kind", request_id: "requestId", actor_id: "actorId", result_json: "result" } as Record<string, string>)[expression.name] ?? expression.name;
      return row[field];
    }
    if (expression?.op === "sql") {
      const text = expression.strings.join("?");
      if (text.startsWith("CASE WHEN")) {
        const minimum = val(expression.args[0], row);
        return minimum > 0 ? minimum : expression.args[2];
      }
    }
    return expression;
  }
  function matches(expr: any, row: any): boolean {
    if (!expr) return true;
    if (expr.op === "and") return expr.args.every((e: any) => matches(e, row));
    if (expr.op === "or") return expr.args.some((e: any) => matches(e, row));
    if (expr.op === "isNull") return val(expr.args[0], row) == null;
    if (expr.op === "sql") {
      const text = expr.strings.join("?");
      const a = val(expr.args[0], row), b = val(expr.args[1], row);
      if (text.includes("IS NOT NULL")) return a != null;
      if (text.includes("<=")) return a <= b;
      if (text.includes(">=")) return a >= b;
      throw new Error(`Unsupported SQL predicate ${text}`);
    }
    const a = val(expr.args[0], row), b = val(expr.args[1], row);
    if (a == null || b == null) return false;
    if (expr.op === "eq") return a === b;
    if (expr.op === "gt") return Number(a) > Number(b);
    if (expr.op === "gte") return a >= b;
    if (expr.op === "lt") return a < b;
    if (expr.op === "lte") return a <= b;
    throw new Error(`Unsupported expression ${expr.op}`);
  }
  function executor(tx: boolean): any {
    return {
      select(projection?: any) {
        let table = "", predicate: any, limit = Infinity, locked = false;
        const c: any = {
          from(t: any) { table = tableName(t); return c; },
          where(w: any) { predicate = w; return c; },
          limit(n: number) { limit = n; return c; },
          for(mode: string) { if (mode !== "update" || !tx) throw new Error("Invalid lock"); locked = true; return c; },
          then(resolve: any, reject: any) {
            return Promise.resolve().then(() => {
              h.reads.push({ table, tx });
              const rows = (h.rows[table] || []).filter(row => matches(predicate, row));
              if (locked) h.locks.push(...rows.map(row => row.id));
              if (projection?.count?.op === "sql") {
                const result: any = { count: rows.length };
                for (const [key, expression] of Object.entries<any>(projection)) {
                  if (key === "count") continue;
                  const column = expression.args[0].column;
                  result[key] = String(rows.reduce((sum, row) => sum + Number(row[column] || 0), 0));
                }
                return [result];
              }
              return rows.slice(0, limit).map(row => projection
                ? Object.fromEntries(Object.entries<any>(projection).map(([key, expression]) => [key, val(expression, row)])) : { ...row });
            }).then(resolve, reject);
          },
        };
        return c;
      },
      insert(t: any) { return { values: (row: any) => {
        const table = tableName(t);
        const insert = async (ignoreDuplicate = false) => {
          if (h.failInsert && table === "storeNotifications") throw new Error("synthetic insert failure");
          h.writes.push({ table, tx, kind: "insert" });
          const rows = h.rows[table] ||= [];
          if (ignoreDuplicate && rows.some(r => r.storeId === row.storeId && r.kind === row.kind && r.requestId === row.requestId)) return;
          rows.push({ result: null, createdAt: new Date(), isRead: false, readAt: null, ...row });
        };
        return { then: (resolve: any, reject: any) => insert().then(resolve, reject), onDuplicateKeyUpdate: async () => insert(true) };
      } }; },
      update(t: any) { return { set: (patch: any) => ({ where: async (predicate: any) => {
        const table = tableName(t);
        h.writes.push({ table, tx, kind: "update" });
        let affectedRows = 0;
        for (const row of h.rows[table] || []) if (matches(predicate, row)) { Object.assign(row, patch); affectedRows++; }
        return [{ affectedRows }];
      } }) }; },
    };
  }
  const db = executor(false);
  db.transaction = (callback: any) => {
    const work = h.tail.then(async () => {
      const before = structuredClone(h.rows);
      try { return await callback(executor(true)); }
      catch (error) { h.rows = before; throw error; }
    });
    h.tail = work.catch(() => {});
    return work;
  };
  return { db, schema };
});
vi.mock("./trpc", () => {
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, middleware: t.middleware };
});
vi.mock("./permissionMiddleware", async () => {
  const { middleware } = await import("./trpc");
  return {
    requirePermission: (permission: string) => middleware(async ({ ctx, next }: any) => {
      if (ctx.user.role === "store_admin" || ctx.user.permissions?.includes(permission)) return next({ ctx });
      throw new TRPCError({ code: "FORBIDDEN" });
    }),
    userHasPermission: async () => false,
  };
});
vi.mock("./notificationAudience", () => ({ notificationAudienceCondition: async () => undefined }));
const { notificationCheckHandler } = await import("./scheduledNotificationCheck");
const { notificationRouter } = await import("./notificationRouter");
const { overdueBusinessDays, notificationThresholds, effectiveLowStockThreshold, overdueDueDateCutoff } = await import("./notificationPolicy");
const { addBusinessDays } = await import("../shared/businessDate");

function preferences(storeId = "s1", patch: any = {}) {
  return { id: `prefs-${storeId}`, storeId, installmentOverdue: false, lowStock: false,
    warrantyExpiring: false, debtOverdue: false, subscriptionExpiring: false, dailySummary: false,
    lowStockThreshold: 5, installmentOverdueDays: 1, debtOverdueDays: 7, ...patch };
}
function notes(type?: string) { return (h.rows.storeNotifications || []).filter(row => !type || row.type === type); }
function sale(id: string, amount = 100, storeId = "s1", patch: any = {}) {
  return { id, storeId, status: "posted", saleDate: "2026-12-24", totalPriceDinar: amount, totalPriceUSD: 2, ...patch };
}
async function run() {
  const res = { statusCode: 200, data: null as any, status(code: number) { this.statusCode = code; return this; }, json(data: any) { this.data = data; } };
  await notificationCheckHandler({} as any, res as any);
  return res;
}
function caller(role = "store_admin", permissions: string[] = []) {
  return notificationRouter.createCaller({ req: {}, res: {}, user: { userId: "u1", storeId: "s1", role, permissions } } as any);
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-24T07:00:00Z"));
  h.rows = { stores: [{ id: "s1", name: "متجر", isActive: true }], notificationPreferences: [preferences()] };
  h.locks = []; h.reads = []; h.writes = []; h.failInsert = false; h.tail = Promise.resolve();
  vi.spyOn(console, "log").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("XM-02-03 actual scheduled handler policy", () => {
  it.each([0, 1, 7])("applies configured delay %i at 0/1/6/7/8 Baghdad days", async delay => {
    h.rows.notificationPreferences = [preferences("s1", { installmentOverdue: true, debtOverdue: true, installmentOverdueDays: delay, debtOverdueDays: delay })];
    const records = [0, 1, 6, 7, 8].map(days => ({ id: `r${days}`, storeId: "s1", customerName: "عميل", status: "active", remainingAmount: "100", currency: "IQD", nextPaymentDate: addBusinessDays("2026-12-24", -days), dueDate: addBusinessDays("2026-12-24", -days) }));
    h.rows.installments = records; h.rows.debts = records;
    expect((await run()).statusCode).toBe(200);
    const expected = [0, 1, 6, 7, 8].filter(d => d >= Math.max(1, delay)).map(d => `r${d}`);
    for (const type of ["installment_overdue", "debt_overdue"]) expect(notes(type).map(n => n.relatedEntityId)).toEqual(expected);
    await run(); expect(notes()).toHaveLength(expected.length * 2);
    expect(notes().every(n => n.message.includes(`${Number(n.relatedEntityId.slice(1))} يوم`))).toBe(true);
  });
  it("uses general threshold for zero/null; positive per-product minimum wins and includes equality", async () => {
    h.rows.notificationPreferences = [preferences("s1", { lowStock: true, lowStockThreshold: 99 })];
    h.rows.inventory = [
      ["inherit-zero", 2, 0], ["inherit-null", 99, null], ["product-equal", 3, 3],
      ["product-wins", 4, 3], ["above-general", 100, 0],
    ].map(([name, quantity, minQuantity]) => ({ id: name, name, quantity, minQuantity, status: "in_stock", storeId: "s1" }));
    await run();
    expect(notes("low_stock")[0].message).toBe("inherit-zero، inherit-null، product-equal");
    await run(); expect(notes("low_stock")).toHaveLength(1);
  });
  it("supports general zero as out-of-stock only without suppressing product-specific limits", async () => {
    h.rows.notificationPreferences = [preferences("s1", { lowStock: true, lowStockThreshold: 0 })];
    h.rows.inventory = [
      { storeId: "s1", name: "empty", quantity: 0, minQuantity: 0, status: "in_stock" },
      { storeId: "s1", name: "positive", quantity: 1, minQuantity: 0, status: "in_stock" },
      { storeId: "s1", name: "product", quantity: 1, minQuantity: 1, status: "in_stock" },
    ];
    await run(); expect(notes("low_stock")[0].message).toBe("empty، product"); expect(notes("low_stock")[0].priority).toBe("high");
  });
  it("isolates two stores with distinct policies and skips inactive stores", async () => {
    h.rows.stores.push({ id: "s2", isActive: true }, { id: "off", isActive: false });
    h.rows.notificationPreferences = [preferences("s1", { debtOverdue: true, debtOverdueDays: 7 }), preferences("s2", { debtOverdue: true, debtOverdueDays: 1 }), preferences("off", { debtOverdue: true })];
    h.rows.debts = ["s1", "s2", "off"].map(storeId => ({ id: storeId, storeId, status: "active", dueDate: "2026-12-23", remainingAmount: "100" }));
    await run(); expect(notes().map(n => n.storeId)).toEqual(["s2"]); expect(h.locks).toEqual(["s1", "s2"]);
  });
  it("does not alert disabled types, paid balances, future/due-today dates or inactive contracts", async () => {
    h.rows.notificationPreferences = [preferences("s1", { installmentOverdue: true, debtOverdue: true, debtOverdueDays: 0 })];
    h.rows.debts = [
      { id: "paid", remainingAmount: "0", status: "active", dueDate: "2026-12-01" },
      { id: "today", remainingAmount: "100", status: "active", dueDate: "2026-12-24" },
      { id: "inactive", remainingAmount: "100", status: "paid", dueDate: "2026-12-01" },
      { id: "null", remainingAmount: "100", status: "active", dueDate: null },
    ].map(row => ({ storeId: "s1", ...row }));
    h.rows.inventory = [{ storeId: "s1", status: "in_stock", quantity: 0, minQuantity: 1 }];
    await run(); expect(notes()).toHaveLength(0);
  });
  it("deduplicates at Baghdad midnight, including the 21:00–00:00 UTC interval", async () => {
    vi.setSystemTime(new Date("2026-12-24T21:15:00Z"));
    h.rows.notificationPreferences = [preferences("s1", { debtOverdue: true, debtOverdueDays: 1 })];
    h.rows.debts = [{ id: "debt", storeId: "s1", status: "active", remainingAmount: "1", dueDate: "2026-12-24" }];
    await run(); vi.setSystemTime(new Date("2026-12-25T00:15:00Z")); await run();
    expect(notes()).toHaveLength(1); expect(notes()[0].message).toContain("1 يوم");
    vi.setSystemTime(new Date("2026-12-25T21:01:00Z")); await run(); expect(notes()).toHaveLength(2);
  });
  it("normalizes legacy invalid values without losing intentional zero", () => {
    expect(notificationThresholds({ lowStockThreshold: 0, installmentOverdueDays: -1, debtOverdueDays: 1.5 })).toEqual({ lowStockThreshold: 0, installmentOverdueDays: 1, debtOverdueDays: 7 });
    expect(effectiveLowStockThreshold(3, 99)).toBe(3); expect(effectiveLowStockThreshold(null, 99)).toBe(99);
    expect(overdueBusinessDays("2026-12-23", "2026-12-24")).toBe(1);
    expect(overdueDueDateCutoff("2026-12-24", 2_147_483_647)).toBe("0000-00-00");
  });
  it("preserves default-on behavior when no preference record exists", async () => {
    h.rows.notificationPreferences = [];
    h.rows.inventory = [{ storeId: "s1", name: "default-minimum", quantity: 5, minQuantity: 0, status: "in_stock" }];
    await run(); expect(notes("low_stock")[0].message).toBe("default-minimum");
    expect(await caller().getPreferences()).toMatchObject({ installmentOverdueDays: 1, debtOverdueDays: 7, lowStockThreshold: 5, dailySummary: true });
  });
  it("preserves warranty and subscription alerts while using transactional writes and Baghdad deduplication", async () => {
    h.rows.notificationPreferences = [preferences("s1", { warrantyExpiring: true, subscriptionExpiring: true })];
    h.rows.warranties = [{ id: "w", storeId: "s1", status: "active", endDate: "2026-12-26", customerName: "عميل", deviceName: "جهاز" }];
    h.rows.subscriptions = [{ id: "sub", storeId: "s1", status: "active", endDate: new Date("2026-12-26T07:00:00Z"), plan: "pro" }];
    await run(); await run();
    expect(notes("warranty_expiring")).toHaveLength(1); expect(notes("warranty_expiring")[0].message).toContain("2 يوم");
    expect(notes("subscription_expiring")).toHaveLength(1); expect(h.writes.every(write => write.tx)).toBe(true);
  });
});

describe("XM-02-04 refreshed daily snapshot", () => {
  beforeEach(() => { h.rows.notificationPreferences = [preferences("s1", { dailySummary: true })]; });
  it("first check without sales followed by sale creates snapshot, then includes later sales and USD", async () => {
    expect((await run()).data.notificationsGenerated).toBe(0);
    h.rows.sales = [sale("one")]; await run();
    const id = notes()[0].id;
    h.rows.sales.push(sale("two", 200), sale("void", 900, "s1", { status: "cancelled" }), sale("foreign", 5000, "s2"));
    vi.setSystemTime(new Date("2026-12-24T20:00:00Z"));
    const res = await run();
    expect(res.data).toMatchObject({ success: true, notificationsGenerated: 0, notificationsUpdated: 1 });
    expect(notes()).toHaveLength(1); expect(notes()[0]).toMatchObject({ id, relatedEntityId: "2026-12-24", relatedEntityType: "business_date" });
    expect(notes()[0].title).toContain("2 عملية"); expect(notes()[0].message).toContain("300 د.ع | $4");
    expect(notes()[0].message).toContain("23:00:00 بتوقيت بغداد"); expect(notes()[0].message).toContain("ليست إقفالاً");
    expect(h.writes.every(write => write.tx)).toBe(true);
    expect(h.reads.filter(read => read.table !== "stores").every(read => read.tx)).toBe(true);
  });
  it("cancellations refresh to zero and preserve read state and identity", async () => {
    h.rows.sales = [sale("one")]; await run(); const note = notes()[0]; note.isRead = true; note.readAt = new Date();
    h.rows.sales[0].status = "cancelled"; await run();
    expect(notes()).toHaveLength(1); expect(notes()[0]).toMatchObject({ id: note.id, isRead: true, readAt: note.readAt });
    expect(notes()[0].title).toContain("0 عملية"); expect(notes()[0].message).toContain("0 د.ع | $0");
  });
  it("concurrent checks use locked transactions and create only one notification", async () => {
    h.rows.sales = [sale("one")];
    const responses = await Promise.all([run(), run()]);
    expect(responses.every(res => res.data.success)).toBe(true);
    expect(notes()).toHaveLength(1); expect(h.locks).toEqual(["s1", "s1"]);
    expect(responses.map(res => res.data.notificationsGenerated).sort()).toEqual([0, 1]);
  });
  it("upgrades an unkeyed same-Baghdad-day legacy summary instead of duplicating it", async () => {
    h.rows.sales = [sale("one", 300)];
    h.rows.storeNotifications = [{ id: "legacy", storeId: "s1", type: "daily_summary", relatedEntityId: null, createdAt: new Date("2026-12-23T22:00:00Z"), message: "old 100", isRead: true }];
    await run(); expect(notes()).toHaveLength(1); expect(notes()[0]).toMatchObject({ id: "legacy", relatedEntityId: "2026-12-24", isRead: true }); expect(notes()[0].message).toContain("300 د.ع");
  });
  it("never rewrites a previous-day or another-store summary", async () => {
    h.rows.sales = [sale("one")];
    h.rows.storeNotifications = [
      { id: "old", storeId: "s1", type: "daily_summary", relatedEntityId: null, createdAt: new Date("2026-12-23T20:59:59Z"), message: "historical" },
      { id: "foreign", storeId: "s2", type: "daily_summary", relatedEntityId: "2026-12-24", relatedEntityType: "business_date", createdAt: new Date(), message: "foreign" },
    ];
    await run();
    expect(notes()).toHaveLength(3); expect(notes().slice(0, 2).map(note => note.message)).toEqual(["historical", "foreign"]);
  });
  it("starts a new Baghdad day and leaves the prior dated snapshot unchanged on later checks", async () => {
    h.rows.sales = [sale("old")]; await run(); const prior = { ...notes()[0] };
    vi.setSystemTime(new Date("2026-12-24T21:00:00Z"));
    h.rows.sales.push(sale("new", 200, "s1", { saleDate: "2026-12-25" })); await run(); await run();
    expect(notes()).toHaveLength(2); expect(notes()[0]).toEqual(prior); expect(notes()[1].relatedEntityId).toBe("2026-12-25");
  });
  it("disabled summary neither creates nor refreshes a prior snapshot", async () => {
    h.rows.sales = [sale("one")]; await run(); const old = { ...notes()[0] };
    h.rows.notificationPreferences[0].dailySummary = false; h.rows.sales.push(sale("two")); await run();
    expect(notes()).toEqual([old]);
  });
  it("returns explicit failure on unperformed insert and rolls back, then retry succeeds once", async () => {
    h.rows.sales = [sale("one")]; h.failInsert = true;
    const failed = await run(); expect(failed.statusCode).toBe(500); expect(failed.data.success).toBe(false); expect(notes()).toHaveLength(0);
    h.failInsert = false; await run(); await run(); expect(notes()).toHaveLength(1);
  });
});

describe("threshold preferences API compatibility and permissions", () => {
  it("persists and reads all thresholds including zero through the real caller", async () => {
    await expect(caller().updatePreferences({ lowStockThreshold: 99, installmentOverdueDays: 0, debtOverdueDays: 7 })).resolves.toEqual({ success: true });
    expect(await caller().getPreferences()).toMatchObject({ lowStockThreshold: 99, installmentOverdueDays: 0, debtOverdueDays: 7 });
    expect(h.rows.notificationPreferences[0].storeId).toBe("s1");
  });
  it("requires settingsAccess and rejects fractions, negatives and int overflow before writing", async () => {
    await expect(caller("user").updatePreferences({ debtOverdueDays: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const value of [-1, 1.5, 2_147_483_648, NaN, Infinity]) await expect(caller().updatePreferences({ debtOverdueDays: value })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toHaveLength(0);
    await expect(caller("user", ["settingsAccess"]).updatePreferences({ debtOverdueDays: 0 })).resolves.toEqual({ success: true });
  });
  it("uses the shared keyed receipt atomically; replay never reapplies an obsolete preference edit", async () => {
    const input = { requestId: "alerts:save:001", lowStockThreshold: 99 };
    await caller().updatePreferences(input);
    const receipt = h.rows.xm_operation_receipts[0];
    expect(receipt).toMatchObject({ storeId: "s1", kind: "storeNotifications.updatePreferences", requestId: input.requestId, actorId: "u1" });
    expect(JSON.parse(receipt.result)).toEqual({ value: { success: true } });
    h.rows.notificationPreferences[0].lowStockThreshold = 22;
    const updates = h.writes.filter(w => w.table === "notificationPreferences").length;
    await expect(caller().updatePreferences(input)).resolves.toEqual({ success: true });
    expect(h.rows.notificationPreferences[0].lowStockThreshold).toBe(22);
    expect(h.writes.filter(w => w.table === "notificationPreferences")).toHaveLength(updates);
    await expect(caller().updatePreferences({ ...input, lowStockThreshold: 100 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes.every(write => write.tx)).toBe(true);
  });
  it("serializes first-time preference saves without creating duplicate policy rows", async () => {
    h.rows.notificationPreferences = [];
    await Promise.all([caller().updatePreferences({ lowStockThreshold: 5 }), caller().updatePreferences({ debtOverdueDays: 8 })]);
    expect(h.rows.notificationPreferences).toHaveLength(1);
    expect(h.rows.notificationPreferences[0]).toMatchObject({ storeId: "s1", lowStockThreshold: 5, debtOverdueDays: 8 });
  });
});
