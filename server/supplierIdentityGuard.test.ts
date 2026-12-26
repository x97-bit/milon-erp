import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql-proxy";

// No real DB module, pool, auth provider or financial side effects are loaded.
// Real router, input schemas, lookup helpers, SQL expressions and store-lock
// helper run against the transaction executor below.
const h = vi.hoisted(() => ({ transaction: vi.fn(), outside: vi.fn() }));
vi.mock("./db", async () => ({
  db: { transaction: h.transaction, select: h.outside, insert: h.outside, update: h.outside },
  schema: await import("../drizzle/schema"),
  queryCache: { get: async () => undefined, set: async () => undefined },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({
  logAuditEvent: async () => undefined, credentialVersion: () => "synthetic",
  credentialsMatch: () => true, isSessionActive: async () => true,
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: () => { throw new Error("Unexpected financial write"); },
  requireCashTransaction: () => { throw new Error("Unexpected financial write"); },
  addJournalEntry: () => { throw new Error("Unexpected financial write"); },
}));
vi.mock("./middleware/auditTrail", () => ({ auditPurchaseCreate: ({ next }: any) => next() }));

import * as schema from "../drizzle/schema";
import { suppliersListRouter } from "./supplierRouter";
import { assertSupplierIdentityAvailable, SUPPLIER_IDENTITY_PAGE_SIZE } from "./supplierIdentityGuard";

const dialect = new MySqlDialect();
const sqlQuery = (where: any) => dialect.sqlToQuery(where);
type Row = { id: string; storeId: string; name: string; phone?: string | null; [key: string]: any };
type Read = { tx: number; table: any; fields: any; hint: any; where?: any; order?: any; limit?: number; locked: boolean; rows?: number };
let rows: Row[];
let reads: Read[];
let writes: Array<{ tx: number; kind: string; data: any; where?: any }>;
let events: string[];
let tails: Map<string, Promise<void>>;
let txSequence: number;
let pauseNextInsert: (() => Promise<void>) | undefined;
let pauseNextUpdate: (() => Promise<void>) | undefined;
let pageFault: "repeat" | "fail" | undefined;
let firstPage: Row[] | undefined;
const context = (storeId = "store-a") => ({ req: {} as any, res: {} as any,
  user: { userId: "synthetic-owner", storeId, role: "store_admin" as const, name: "Synthetic Owner" } });
const caller = (storeId = "store-a") => suppliersListRouter.createCaller(context(storeId));
const seed = (extra: Partial<Row> = {}): Row => ({
  id: "supplier-old", storeId: "store-a", name: "أَحـمد   عَلَى", phone: "+964 770 123 4567",
  preferredCurrency: "IQD", balanceUSD: "42.25", balanceIQD: 5000, ...extra,
});
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
};

function transactionExecutor(tx: number, releases: Array<() => void>, pending: Array<() => void>) {
  return {
    select(fields: any) {
      const record: Read = { tx, table: undefined, fields, hint: undefined, locked: false };
      reads.push(record);
      const q: any = {
        from(table: any, hint: any) { record.table = table; record.hint = hint; return q; },
        where(where: any) { record.where = where; return q; },
        orderBy(order: any) { record.order = order; return q; },
        limit(limit: number) { record.limit = limit; return q; },
        for(mode: string) { expect(mode).toBe("update"); record.locked = true; return q; },
        then(resolve: any, reject: any) {
          return (async () => {
            const compiled = sqlQuery(record.where);
            if (record.table === schema.stores) {
              expect(record.locked).toBe(true);
              const storeId = compiled.params[0] as string;
              const previous = tails.get(storeId) ?? Promise.resolve();
              const held = deferred();
              tails.set(storeId, previous.then(() => held.promise));
              events.push(`${tx}:wait:${storeId}`);
              await previous;
              releases.push(held.resolve);
              events.push(`${tx}:lock:${storeId}`);
              return [{ id: storeId }];
            }
            expect(record.table).toBe(schema.suppliers);
            expect(record.locked).toBe(true);
            expect(events.some(event => event.startsWith(`${tx}:lock:`))).toBe(true);
            let result: Row[];
            if (record.limit === 1) {
              const [id, storeId] = compiled.params;
              result = rows.filter(row => row.id === id && row.storeId === storeId);
            } else {
              expect(record.hint).toBeUndefined();
              expect(sqlQuery(record.order).sql).toBe("`suppliers`.`id` asc");
              const [storeId, cursor] = compiled.params as [string, string | undefined];
              if (cursor !== undefined && pageFault === "fail") throw new Error("Synthetic page read failed");
              result = cursor !== undefined && pageFault === "repeat" ? firstPage!
                : rows.filter(row => row.storeId === storeId && (cursor === undefined || row.id > cursor))
                  .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
            }
            expect(record.limit).toBeGreaterThan(0);
            result = result.slice(0, record.limit);
            if (record.limit === SUPPLIER_IDENTITY_PAGE_SIZE && !firstPage) firstPage = result;
            record.rows = result.length;
            events.push(`${tx}:read`);
            return result.map(row => ({ ...row }));
          })().then(resolve, reject);
        },
      };
      return q;
    },
    insert(table: any) {
      expect(table).toBe(schema.suppliers);
      return { values: async (data: any) => {
        const pause = pauseNextInsert;
        pauseNextInsert = undefined;
        if (pause) await pause();
        events.push(`${tx}:insert`);
        writes.push({ tx, kind: "insert", data });
        pending.push(() => rows.push({ ...data }));
      } };
    },
    update(table: any) {
      expect(table).toBe(schema.suppliers);
      return { set: (data: any) => ({ where: async (where: any) => {
        const pause = pauseNextUpdate;
        pauseNextUpdate = undefined;
        if (pause) await pause();
        events.push(`${tx}:update`);
        writes.push({ tx, kind: "update", data, where });
        const [id, storeId] = sqlQuery(where).params;
        pending.push(() => {
          const row = rows.find(row => row.id === id && row.storeId === storeId);
          if (row) Object.assign(row, Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)));
        });
      } }) };
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  rows = []; reads = []; writes = []; events = []; tails = new Map(); txSequence = 0;
  pauseNextInsert = undefined; pauseNextUpdate = undefined;
  pageFault = undefined; firstPage = undefined;
  h.outside.mockImplementation(() => { throw new Error("Supplier write escaped its transaction"); });
  h.transaction.mockImplementation(async (callback: any) => {
    const tx = ++txSequence;
    const releases: Array<() => void> = [], pending: Array<() => void> = [];
    try {
      const result = await callback(transactionExecutor(tx, releases, pending));
      pending.forEach(commit => commit());
      events.push(`${tx}:commit`);
      return result;
    } finally {
      releases.forEach(release => release());
    }
  });
});

describe("active supplier create duplicate guard", () => {
  it.each([
    ["  احمد علي  ", "07701234567"],
    ["احمد\tعلي", "٠٠٩٦٤٧٧٠١٢٣٤٥٦٧"],
    ["احمد علي", "۹۶۴۷۷۰۱۲۳۴۵۶۷"],
    ["احمد علي", "7701234567"],
    ["احمد علي", "(0770) 123-4567"],
  ])("rejects equivalent shared name/phone keys without changing records: %s / %s", async (name, phone) => {
    rows.push(seed());
    const original = structuredClone(rows);
    await expect(caller().create({ name, phone })).rejects.toMatchObject({
      code: "CONFLICT", message: expect.stringContaining("افتح سجل المورد الموجود أو صحّح"),
    });
    expect(rows).toEqual(original);
    expect(writes).toEqual([]);
    expect(h.outside).not.toHaveBeenCalled();
  });

  it("compares case, whitespace and NFC with the shared name helper", async () => {
    rows.push(seed({ name: "Café   SUPPLY", phone: "07701234567" }));
    await expect(caller().create({ name: "  Cafe\u0301 supply ", phone: "+964 770 123 4567" }))
      .rejects.toMatchObject({ code: "CONFLICT" });
  });

  it.each([null, undefined, "", "   "])("treats both absent phones as duplicates, including stored %s", async phone => {
    rows.push(seed({ phone }));
    for (const proposed of [undefined, "", "   "]) {
      await expect(caller().create({ name: "احمد علي", phone: proposed })).rejects.toMatchObject({ code: "CONFLICT" });
    }
    expect(writes).toEqual([]);
  });

  it.each([
    { name: "احمد علي", phone: "07709999999" },
    { name: "مورد آخر", phone: "07701234567" },
    { name: "احمد علي" },
  ])("allows a shared name alone or shared phone alone: %j", async input => {
    rows.push(seed());
    const result = await caller().create(input);
    expect(result).toEqual({ id: expect.any(String) });
    expect(result.id).not.toBe("supplier-old");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(seed());
    expect(writes.map(write => write.kind)).toEqual(["insert"]);
  });

  it("allows the same identity in an unrelated tenant, independent of user id", async () => {
    rows.push(seed({ storeId: "store-b" }));
    await caller().create({ name: "احمد علي", phone: "07701234567" });
    expect(rows.map(row => row.storeId)).toEqual(["store-b", "store-a"]);
  });

  it("does not conflate unparseable historical contact text with an absent or different contact", async () => {
    rows.push(seed({ phone: "اتصال بالمكتب" }));
    await caller().create({ name: "احمد علي" });
    await caller().create({ name: "احمد علي", phone: "رقم بديل" });
    await expect(caller().create({ name: "احمد علي", phone: "اتصال بالمكتب" }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(rows).toHaveLength(3);
  });

  it("preserves create payload display values, contact fields and currency without adding financial fields", async () => {
    const input = { name: "أَحـمد   عَلَى", phone: "+964 770 123 4567", email: "a@example.test",
      address: "بغداد", notes: "ملاحظة", preferredCurrency: "IQD" as const };
    const result = await caller().create({ ...input, balanceUSD: "999", balanceIQD: 999 } as any);
    expect(writes).toEqual([{ tx: 1, kind: "insert", data: {
      id: result.id, userId: "synthetic-owner", storeId: "store-a", ...input,
    } }]);
    expect(h.outside).not.toHaveBeenCalled();
  });
});

describe("supplier update identity guard", () => {
  it.each([
    { name: "احمد علي" },
    { phone: "07701234567" },
    { name: "احمد علي", phone: "+964 770 123 4567" },
  ])("merges partial identity edits with the locked current row: %j", async data => {
    const current = seed({ id: "editing", name: data.name ? "مورد آخر" : "احمد علي",
      phone: data.phone ? "07709999999" : "07701234567" });
    rows.push(seed(), current);
    await expect(caller().update({ id: "editing", data })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(rows[1]).toEqual(current);
    expect(writes).toEqual([]);
  });

  it("rejects an edit clearing the phone into an existing same-name absent-phone identity", async () => {
    rows.push(seed({ phone: null }), seed({ id: "editing" }));
    await expect(caller().update({ id: "editing", data: { phone: "" } })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writes).toEqual([]);
  });

  it("allows historical duplicates and formatting-only identity edits, preserving balances", async () => {
    rows.push(seed(), seed({ id: "editing" }));
    const data = { name: "احمد علي", phone: "07701234567", notes: "ملاحظة معدلة" };
    await expect(caller().update({ id: "editing", data })).resolves.toEqual({ success: true });
    expect(rows[1]).toEqual({ ...seed({ id: "editing" }), ...data });
    expect(writes[0].data).toEqual(data);
    expect(writes[0].data).not.toHaveProperty("preferredCurrency");
    expect(reads.filter(read => read.table === schema.suppliers)).toHaveLength(1);
  });

  it("allows unchanged historical duplicates with two absent phones", async () => {
    rows.push(seed({ phone: null }), seed({ id: "editing", phone: "" }));
    await caller().update({ id: "editing", data: { name: "احمد علي", phone: "", address: "بغداد" } });
    expect(rows[1]).toEqual(seed({ id: "editing", name: "احمد علي", phone: "", address: "بغداد" }));
    expect(reads.filter(read => read.table === schema.suppliers)).toHaveLength(1);
  });

  it("allows non-identity edits above 500 suppliers without resetting currency or finances", async () => {
    rows.push(seed(), ...Array.from({ length: 601 }, (_, i) => seed({ id: `historical-${i}` })));
    await caller().update({ id: "supplier-old", data: { notes: "ملاحظة", email: "edit@example.test" } });
    expect(rows[0]).toEqual({ ...seed(), notes: "ملاحظة", email: "edit@example.test" });
    expect(reads.filter(read => read.table === schema.suppliers)).toHaveLength(1);
  });

  it("allows a distinct edited identity, excludes its own global PK and keeps the store predicate on the write", async () => {
    rows.push(seed());
    await caller().update({ id: "supplier-old", data: { phone: "07709999999", preferredCurrency: "USD" } });
    expect(rows[0]).toEqual(seed({ phone: "07709999999", preferredCurrency: "USD" }));
    expect(sqlQuery(writes[0].where).params).toEqual(["supplier-old", "store-a"]);
    expect(reads[0]).toMatchObject({ table: schema.stores, limit: 1, locked: true });
    expect(reads[1]).toMatchObject({ table: schema.suppliers, limit: 1, locked: true });
    expect(sqlQuery(reads[1].where).params).toEqual(["supplier-old", "store-a"]);
  });

  it("preserves missing/foreign-id no-op responses and never edits another tenant", async () => {
    rows.push(seed({ storeId: "store-b" }));
    for (const id of ["supplier-old", "missing"]) {
      await expect(caller().update({ id, data: { name: "اسم آخر" } })).resolves.toEqual({ success: true });
    }
    expect(rows).toEqual([seed({ storeId: "store-b" })]);
    expect(reads.filter(read => read.table === schema.suppliers)).toHaveLength(2);
  });

  it("ignores another tenant's duplicate target identity on update", async () => {
    rows.push(seed({ storeId: "store-b" }), seed({ id: "editing", name: "مورد آخر" }));
    await caller().update({ id: "editing", data: { name: "احمد علي" } });
    expect(rows[1].name).toBe("احمد علي");
  });
});

describe("bounded store-index keyset pages and transaction serialization", () => {
  const fill = (count: number) => {
    rows.push(...Array.from({ length: count }, (_, i) => seed({ id: `unrelated-${String(i).padStart(5, "0")}`, name: `Supplier ${i}` })));
  };

  it("compiles bounded keyset SQL using the existing index shape without hard-coded index hints", async () => {
    const queries: Array<{ sql: string; params: any[] }> = [];
    const tx = drizzle(async (sql, params) => {
      queries.push({ sql, params });
      if (queries.length === 2) {
        return { rows: Array.from({ length: SUPPLIER_IDENTITY_PAGE_SIZE }, (_, i) =>
          [`id-${String(i).padStart(5, "0")}`, "store-a", `Supplier ${i}`, null]) };
      }
      return { rows: [] };
    });
    await assertSupplierIdentityAvailable(tx, "store-a", { name: "مورد", phone: "07701234567" });
    expect(queries).toHaveLength(3);
    expect(queries[0].sql).toMatch(/from `stores` where `stores`.`id` = \? limit \? for update$/);
    expect(queries[0].params).toEqual(["store-a", 1]);
    expect(queries[1].sql).toMatch(/from `suppliers` where `suppliers`.`store_id` = \? order by `suppliers`.`id` asc limit \? for update$/);
    expect(queries[1].params).toEqual(["store-a", SUPPLIER_IDENTITY_PAGE_SIZE]);
    expect(queries[2].sql).toMatch(/where \(`suppliers`.`store_id` = \? and `suppliers`.`id` > \?\) order by `suppliers`.`id` asc limit \? for update$/);
    expect(queries[2].params).toEqual(["store-a", "id-00249", SUPPLIER_IDENTITY_PAGE_SIZE]);
    for (const query of queries) expect(query.sql).not.toMatch(/force index|use index|offset|replace\(|lower\(/i);
  });

  it("allows a valid create above 500 suppliers with bounded tenant keyset pages and only identity columns", async () => {
    fill(601);
    await caller().create({ name: "مورد جديد", phone: "07709999999" });
    const pages = reads.filter(read => read.table === schema.suppliers);
    expect(pages.map(page => page.rows)).toEqual([250, 250, 101]);
    for (const page of pages) {
      expect(page).toMatchObject({ limit: SUPPLIER_IDENTITY_PAGE_SIZE, locked: true });
      expect(Object.keys(page.fields).sort()).toEqual(["id", "name", "phone", "storeId"]);
      expect(page.hint).toBeUndefined();
    }
    expect(pages.map(page => sqlQuery(page.where).params)).toEqual([
      ["store-a"], ["store-a", "unrelated-00249"], ["store-a", "unrelated-00499"],
    ]);
    expect(rows).toHaveLength(602);
    expect(writes).toHaveLength(1);
  });

  it("rejects a normalized duplicate after the first 500 suppliers without per-row reads", async () => {
    fill(601);
    rows.push(seed({ id: "z-late-duplicate", name: "مورد جديد" }));
    await expect(caller().create({ name: "مورد جديد", phone: "07701234567" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(writes).toEqual([]);
    expect(reads).toHaveLength(4);
    expect(reads.slice(1).map(read => read.rows)).toEqual([250, 250, 102]);
  });

  it("allows a valid identity-changing edit above 500 suppliers", async () => {
    fill(601);
    await caller().update({ id: "unrelated-00000", data: { name: "مورد جديد" } });
    expect(rows[0].name).toBe("مورد جديد");
    expect(writes).toHaveLength(1);
    expect(reads).toHaveLength(5);
  });

  it("rejects an edit converging on a late duplicate", async () => {
    fill(601);
    rows.push(seed({ id: "z-late-duplicate", name: "مورد جديد" }));
    await expect(caller().update({ id: "unrelated-00000", data: { name: "مورد جديد" } }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(writes).toEqual([]);
  });

  it.each(["repeat", "fail"] as const)("fails closed if a subsequent page cannot make progress: %s", async fault => {
    fill(501);
    pageFault = fault;
    await expect(caller().create({ name: "مورد جديد", phone: "07709999999" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED", message: expect.stringContaining("لم يتم الحفظ"),
    });
    expect(writes).toEqual([]);
    expect(reads).toHaveLength(3);
  });

  it("checks one final empty page at an exact page boundary", async () => {
    fill(SUPPLIER_IDENTITY_PAGE_SIZE * 2);
    await caller().create({ name: "مورد جديد" });
    expect(reads.slice(1).map(read => read.rows)).toEqual([250, 250, 0]);
  });

  it("serializes concurrent equivalent creates: only the committed predecessor survives", async () => {
    const entered = deferred(), release = deferred();
    pauseNextInsert = async () => { entered.resolve(); await release.promise; };
    const first = caller().create({ name: "أَحـمد عَلَى", phone: "+964 770 123 4567" });
    await entered.promise;
    const second = caller().create({ name: "احمد علي", phone: "07701234567" });
    const settled = Promise.allSettled([first, second]);
    await vi.waitFor(() => expect(events).toContain("2:wait:store-a"));
    expect(events).not.toContain("2:read");
    release.resolve();
    const result = await settled;
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
    expect(rows).toHaveLength(1);
    expect(events.indexOf("1:commit")).toBeLessThan(events.indexOf("2:lock:store-a"));
    expect(writes).toHaveLength(1);
  });

  it("serializes a create racing an edit to the same identity", async () => {
    rows.push(seed({ id: "editing", name: "مورد آخر", phone: "07709999999" }));
    const entered = deferred(), release = deferred();
    pauseNextInsert = async () => { entered.resolve(); await release.promise; };
    const first = caller().create({ name: "احمد علي", phone: "07701234567" });
    await entered.promise;
    const edit = caller().update({ id: "editing", data: { name: "أَحـمد عَلَى", phone: "+964 770 123 4567" } });
    const settled = Promise.allSettled([first, edit]);
    await vi.waitFor(() => expect(events).toContain("2:wait:store-a"));
    expect(reads.filter(read => read.tx === 2 && read.table === schema.suppliers)).toHaveLength(0);
    release.resolve();
    const result = await settled;
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
    expect(rows.find(row => row.id === "editing")!.name).toBe("مورد آخر");
    expect(writes).toHaveLength(1);
  });

  it("serializes two edits converging on the same identity", async () => {
    rows.push(seed({ id: "editing-a", name: "أول" }), seed({ id: "editing-b", name: "ثان" }));
    const entered = deferred(), release = deferred();
    pauseNextUpdate = async () => { entered.resolve(); await release.promise; };
    const first = caller().update({ id: "editing-a", data: { name: "احمد علي" } });
    await entered.promise;
    const second = caller().update({ id: "editing-b", data: { name: "أَحـمد عَلَى" } });
    const settled = Promise.allSettled([first, second]);
    await vi.waitFor(() => expect(events).toContain("2:wait:store-a"));
    expect(events).not.toContain("2:read");
    release.resolve();
    const result = await settled;
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
    expect(rows[1].name).toBe("ثان");
    expect(writes).toHaveLength(1);
  });

  it("does not serialize unrelated tenants behind a blocked supplier insert", async () => {
    const entered = deferred(), release = deferred();
    pauseNextInsert = async () => { entered.resolve(); await release.promise; };
    const first = caller().create({ name: "مورد", phone: "07701234567" });
    await entered.promise;
    try {
      await caller("store-b").create({ name: "مورد", phone: "07701234567" });
      expect(events).toContain("2:commit");
      expect(events).not.toContain("1:commit");
    } finally {
      release.resolve();
      await first;
    }
    expect(rows).toHaveLength(2);
  });

  it("remains wired through the genuine runtime supplier router", () => {
    const root = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    const runtime = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(root).toContain('from "./supplierRouter"');
    expect(root).toContain("suppliers: suppliersListRouter");
    expect(runtime).toContain('import { appRouter } from "./routers"');
  });
});
