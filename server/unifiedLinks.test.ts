import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName, SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const h = vi.hoisted(() => ({
  on: true, rows: {} as Record<string, any[]>, writes: [] as { table: string; row?: any; op: string }[],
  queries: [] as { table: string; sql: string; params: unknown[]; locked: boolean }[],
  permissions: {} as Record<string, boolean>, permissionCalls: [] as string[],
  raw: [] as any[], fail: "", tail: Promise.resolve(),
}));
const dialect = new MySqlDialect();
// Evaluate only Drizzle predicate nodes used by these isolated callers. Unsupported
// expressions fail the test instead of silently pretending the database matched.
function evaluate(node: any, row: any): any {
  if (node?.table && typeof node.name === "string") return row[Object.entries(getTableColumns(node.table)).find(([, col]) => col === node)?.[0] || node.name];
  if (node && Object.hasOwn(node, "value")) return node.value;
  if (Array.isArray(node)) return node.map(x => evaluate(x, row));
  if (node?.queryChunks) {
    const chunks = node.queryChunks;
    const strings = chunks.filter((x: any) => Array.isArray(x?.value)).map((x: any) => x.value.join("")).join("");
    const args = chunks.filter((x: any) => !Array.isArray(x?.value)).map((x: any) => evaluate(x, row));
    if (strings === "NOT EXISTS (SELECT 1 FROM xm_party_links cl WHERE cl.store_id= AND cl.source_key=CONCAT('customer:',))") {
      return !h.rows.xm_party_links.some(l => l.storeId === args[0] && l.sourceKey === `customer:${row.id}`);
    }
    if (strings === "`store_customers`.`id`") return row.id;
    if (/JSON_UNQUOTE|JSON_EXTRACT/.test(strings)) {
      const details = JSON.parse(row.details);
      return strings.includes("$.version") ? details.version === args.at(-1) : details.sourceKey === args.at(-1);
    }
    if (strings.includes(" in ")) return (args[1] as any[]).includes(args[0]);
    if (strings.includes(" and ")) return args.every(Boolean);
    if (strings.includes(" or ")) return args.some(Boolean);
    if (strings.includes(" <> ")) return args[0] !== args[1];
    if (strings.includes(" = ")) return args[0] === args[1];
    if (args.length === 1) return args[0];
    throw new Error(`Unsupported synthetic predicate: ${strings}`);
  }
  return node;
}
function select(fields?: any): any {
  let table = "", predicate: any, offset = 0, limit = Infinity, locked = false, ordered = false;
  const q: any = {};
  q.from = (t: any) => { table = getTableName(t); return q; };
  q.where = (p: any) => { predicate = p; return q; };
  q.limit = (n: number) => { limit = n; return q; };
  q.offset = (n: number) => { offset = n; return q; };
  q.orderBy = () => { ordered = true; return q; };
  q.leftJoin = () => q;
  q.for = () => { locked = true; return q; };
  q.then = (resolve: any, reject: any) => Promise.resolve().then(() => {
    const query = predicate ? dialect.sqlToQuery(predicate) : { sql: "", params: [] };
    h.queries.push({ table, ...query, locked });
    let rows = [...(h.rows[table] || [])];
    // History's legacy SQL hides sensitive source keys before pagination.
    if (query.sql.includes("NOT REGEXP")) rows = rows.filter(row => !/^(employee|delivery):/.test(JSON.parse(row.details).sourceKey || ""));
    const simplePredicate = query.sql.includes("NOT REGEXP") ? undefined : predicate;
    if (simplePredicate) rows = rows.filter(row => evaluate(simplePredicate, row));
    if (ordered) rows.reverse();
    rows = rows.slice(offset, offset + limit);
    return fields ? rows.map(row => Object.fromEntries(Object.entries(fields).map(([key, col]) => [key, evaluate(col, row)]))) : rows.map(row => ({ ...row }));
  }).then(resolve, reject);
  return q;
}
const executor = {
  select,
  insert: (t: any) => ({ values: async (row: any) => {
    const table = getTableName(t);
    if (h.fail === table) throw new Error("Synthetic write failure");
    if (table === "xm_party_links" && h.rows[table].some(r => r.storeId === row.storeId && (r.sourceKey === row.sourceKey || r.partyId === row.partyId && r.role === row.role))) throw new Error("Synthetic unique ownership fence");
    h.rows[table] ||= [];
    h.rows[table].push({ ...row }); h.writes.push({ table, row, op: "insert" });
  } }),
  update: (t: any) => ({ set: (data: any) => ({ where: async (predicate: any) => {
    const table = getTableName(t); h.rows[table].filter(row => evaluate(predicate, row)).forEach(row => Object.assign(row, data));
    h.writes.push({ table, row: data, op: "update" });
  } }) }),
  delete: (t: any) => ({ where: async (predicate: any) => {
    const table = getTableName(t); h.rows[table] = h.rows[table].filter(row => !evaluate(predicate, row)); h.writes.push({ table, op: "delete" });
  } }),
  execute: async (query: SQL) => { h.raw.push(dialect.sqlToQuery(query)); if (h.fail === "raw") throw new Error("Synthetic raw failure"); return [{}]; },
};
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema"), db: {
  select: (fields?: any) => select(fields),
  transaction: async (fn: any) => {
    // Simulates the pre-existing store-row write lock, not real MySQL execution.
    const previous = h.tail; let release!: () => void;
    h.tail = new Promise<void>(resolve => { release = resolve; }); await previous;
    const before = structuredClone(h.rows), start = h.writes.length, rawStart = h.raw.length;
    try { return await fn(executor); }
    catch (error) { h.rows = before; h.writes.splice(start); h.raw.splice(rawStart); throw error; }
    finally { release(); }
  },
} }));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./permissionMiddleware", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server"); const t = initTRPC.context<any>().create();
  return {
    userHasPermission: async (_user: any, key: string) => { h.permissionCalls.push(key); return h.permissions[key] === true; },
    requirePermission: (...keys: string[]) => t.middleware(({ ctx, next }) => {
      if (!keys.every(key => h.permissions[key])) throw new TRPCError({ code: "FORBIDDEN" }); return next({ ctx });
    }),
  };
});
vi.mock("./customerProfileGate", () => ({ customerDirectoryWritesEnabled: () => true }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => true }));
vi.mock("./unifiedGate", () => ({ isUnifiedOn: () => h.on }));
const { partyDirectoryRouter } = await import("./partyDirectory");
const { requireParty } = await import("./partyAccess");
const { PARTY_DIRECTORY_BACKUP_TABLES, assessPartyBackupShape, validatePartySnapshot, validatePartyRestoreTarget, partyBackupColumns, partyRestoreColumns } = await import("./backupPartyDirectory");
const ctx = { req: {} as any, res: {} as any, user: { userId: "actor-a", storeId: "store-a", role: "user" as const, name: "Test" } };
const caller = () => partyDirectoryRouter.createCaller(ctx);
const input = (sourceKey = "delivery:d-a") => ({ id: "p-a", version: 1, sourceKey, expectedName: "Source", confirmed: true as const });
const party = (id = "p-a", storeId = "store-a") => ({ id, storeId, name: "Party", kind: "company", archived: false, version: 1, code: "A-SYNTHETIC" });
beforeEach(() => {
  h.on = true; h.fail = ""; h.writes = []; h.raw = []; h.queries = []; h.permissionCalls = []; h.tail = Promise.resolve();
  h.permissions = Object.fromEntries(["accountingView", "accountingManage", "salesView", "salesAdd", "suppliersView", "suppliersManage", "purchasesView", "hrEmployeesView", "hrEmployeesManage", "hrPayrollView", "hrAdvancesView", "hrRewardsView"].map(key => [key, true]));
  h.rows = {
    stores: [{ id: "store-a", isActive: true }], xm_parties: [party(), party("p-b")], xm_party_links: [], xm_party_events: [], xm_party_docs: [],
    delivery_companies: [{ id: "d-a", storeId: "store-a", name: "Source", isActive: true, pendingBalanceDinar: 123 }],
    hr_employees: [{ id: "e-a", storeId: "store-a", name: "Source", isArchived: false, salary: "987" }],
    suppliers: [{ id: "s-a", storeId: "store-a", name: "Source" }], store_customers: [{ id: "c-a", storeId: "store-a", name: "Source" }],
  };
});

describe("unified existing-source links", () => {
  it.each(["delivery:d-a", "employee:e-a", "customer:c-a", "supplier:s-a"])("links %s with only link/version/audit writes", async source => {
    const originals = structuredClone([h.rows.delivery_companies, h.rows.hr_employees, h.rows.suppliers, h.rows.store_customers]);
    expect(await caller().link(input(source))).toEqual({ id: "p-a" });
    expect(h.rows.xm_party_links).toHaveLength(1);
    expect(h.writes.map(w => w.table)).toEqual(["xm_party_links", "xm_parties", "xm_party_events"]);
    expect([h.rows.delivery_companies, h.rows.hr_employees, h.rows.suppliers, h.rows.store_customers]).toEqual(originals);
    expect(h.queries.find(q => q.table === "stores")?.locked).toBe(true);
    expect(h.queries.filter(q => ["xm_party_links", source.startsWith("delivery:") ? "delivery_companies" : "hr_employees"].includes(q.table)).some(q => q.locked)).toBe(true);
  });
  it("rejects delivery on a person and changing a linked company to a person", async () => {
    h.rows.xm_parties[0].kind = "person";
    await expect(caller().link(input())).rejects.toMatchObject({ code: "CONFLICT", message: "DELIVERY_REQUIRES_COMPANY" });
    h.rows.xm_parties[0].kind = "company"; await caller().link(input());
    await expect(caller().edit({ id: "p-a", version: 2, kind: "person", name: "Party", category: "general" })).rejects.toMatchObject({ message: "DELIVERY_REQUIRES_COMPANY" });
  });
  it.each(["hrEmployeesView", "hrEmployeesManage", "hrPayrollView", "hrAdvancesView", "hrRewardsView"])("rejects employee links without explicit %s", async key => {
    h.permissions[key] = false;
    await expect(caller().link(input("employee:e-a"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.writes).toEqual([]);
  });
  it.each(["delivery:d-a", "employee:e-a"])("denies new %s link and unlink when OFF", async source => {
    h.on = false;
    await expect(caller().link(input(source))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().unlink(input(source))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const { expectedName: _unused, ...unlink } = input(source);
    await expect(caller().unlink(unlink)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.writes).toEqual([]);
  });
  it.each(["customer:c-a", "supplier:s-a"])("preserves old %s linking and unlinking when OFF", async source => {
    h.on = false; await caller().link(input(source));
    const { expectedName: _unused, ...unlink } = input(source);
    await caller().unlink({ ...unlink, version: 2 }); expect(h.rows.xm_party_links).toEqual([]);
  });
  it("rejects foreign/missing/inactive sources and changed source names", async () => {
    h.rows.delivery_companies[0].storeId = "store-b";
    await expect(caller().link(input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.rows.delivery_companies[0].storeId = "store-a"; h.rows.delivery_companies[0].isActive = false;
    await expect(caller().link(input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.rows.delivery_companies[0].isActive = true;
    await expect(caller().link({ ...input(), expectedName: "Changed" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toEqual([]);
  });
  it("replays the same link without version/audit duplication and prevents different ownership", async () => {
    await caller().link(input()); expect(await caller().link(input())).toEqual({ id: "p-a" });
    expect(h.rows.xm_party_events).toHaveLength(1); expect(h.rows.xm_parties[0].version).toBe(2);
    await expect(caller().link({ ...input(), id: "p-b" })).rejects.toMatchObject({ code: "CONFLICT" });
    h.rows.delivery_companies.push({ ...h.rows.delivery_companies[0], id: "d-b" });
    await expect(caller().link({ ...input("delivery:d-b"), version: 2 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().link({ ...input(), version: 100 })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("serializes synthetic concurrent claims and duplicate requests", async () => {
    const results = await Promise.allSettled([caller().link(input()), caller().link({ ...input(), id: "p-b" })]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1); expect(h.rows.xm_party_links).toHaveLength(1);
    h.rows.xm_party_links = []; h.rows.xm_party_events = []; h.rows.xm_parties[0].version = 1;
    expect(await Promise.all([caller().link(input()), caller().link(input())])).toHaveLength(2);
    expect(h.rows.xm_party_links).toHaveLength(1); expect(h.rows.xm_party_events).toHaveLength(1);
  });
  it("unlinks inactive employee sources with explicit HR rights and replays once without financial writes", async () => {
    await caller().link(input("employee:e-a")); h.rows.hr_employees[0].isArchived = true;
    const unlink = { id: "p-a", version: 2, sourceKey: "employee:e-a", confirmed: true as const };
    h.permissions.hrEmployeesManage = false;
    await expect(caller().unlink(unlink)).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.permissions.hrEmployeesManage = true;
    await caller().unlink(unlink); await caller().unlink(unlink);
    expect(h.rows.xm_party_links).toEqual([]); expect(h.rows.xm_party_events).toHaveLength(2);
    expect(h.rows.xm_parties[0].version).toBe(3); expect(h.rows.hr_employees[0].salary).toBe("987");
    await expect(caller().unlink({ ...unlink, version: 1 })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("rolls back link and version if audit insertion fails", async () => {
    h.fail = "xm_party_events";
    await expect(caller().link(input())).rejects.toThrow("Synthetic write failure");
    expect(h.rows.xm_party_links).toEqual([]); expect(h.rows.xm_parties[0].version).toBe(1); expect(h.writes).toEqual([]);
  });
});

describe("legacy detail and sensitive paths", () => {
  it.each([true, false])("requires HR reads through party aliases including detail/history, ON=%s", async on => {
    await caller().link(input("employee:e-a")); h.on = on; h.permissions.hrEmployeesView = false;
    h.rows.xm_parties[0].nameKey = "party";
    await expect(caller().check({ name: "Party" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().detail({ key: "party:p-a" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(requireParty(executor as any, ctx, "party:p-a", false)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().attach({ key: "party:p-a", kind: "note", note: "Private", requestId: "11111111-1111-4111-8111-111111111111" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().archive({ id: "p-a", code: "A-SYNTHETIC", reason: "Restricted role test", confirmed: true, version: 2, archived: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("hides new role audit records even from authorized legacy detail", async () => {
    await caller().link(input());
    const result = await caller().detail({ key: "party:p-a" });
    expect(result.log).toEqual([]); expect(result.profile).not.toHaveProperty("email"); expect(result.profile).not.toHaveProperty("secondaryPhone");
    expect(h.queries.find(q => q.table === "xm_party_events" && q.sql.includes("NOT REGEXP"))?.params).toContain("store-a");
  });
});

describe("optional create contacts", () => {
  const create = () => ({ kind: "person" as const, name: "New person", category: "general", requestId: "22222222-2222-4222-8222-222222222222" });
  it.each([true, false])("never references additive columns for a legacy request, ON=%s", async on => {
    h.on = on; await caller().create(create()); expect(h.raw).toEqual([]);
    expect(h.writes.find(w => w.table === "xm_parties")?.row).not.toHaveProperty("email");
  });
  it("writes only supplied contacts in the same transaction and hashes them for replay", async () => {
    const data = { ...create(), email: " person@example.test ", secondaryPhone: "07701234567" };
    const result = await caller().create(data); expect(h.raw).toHaveLength(1);
    expect(h.raw[0].sql).toContain("UPDATE xm_parties SET email = ?, secondary_phone = ?");
    expect(h.raw[0].params).toContain("person@example.test"); expect(h.raw[0].params).toContain(result.id); expect(h.raw[0].params).toContain("store-a");
    expect(await caller().create(data)).toEqual(result); expect(h.raw).toHaveLength(1);
    await expect(caller().create({ ...data, email: "changed@example.test" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("does not overwrite an omitted contact", async () => {
    await caller().create({ ...create(), email: "a@example.test" });
    expect(h.raw[0].sql).toContain("email = ?"); expect(h.raw[0].sql).not.toContain("secondary_phone");
  });
  it("denies supplied new fields when OFF and rejects invalid contacts", async () => {
    h.on = false; await expect(caller().create({ ...create(), email: "a@example.test" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.on = true;
    await expect(caller().create({ ...create(), email: "not-an-email" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().create({ ...create(), secondaryPhone: "abc" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toEqual([]);
  });
  it("rolls back identity insertion if the raw update fails", async () => {
    h.fail = "raw"; await expect(caller().create({ ...create(), email: "a@example.test" })).rejects.toThrow();
    expect(h.rows.xm_parties).toHaveLength(2); expect(h.writes).toEqual([]);
  });
});

const metadata = () => Object.entries(PARTY_DIRECTORY_BACKUP_TABLES).flatMap(([tableName, table]) => Object.values(getTableColumns(table)).map(col => ({ tableName, columnName: col.name })));
function snapshot(): any {
  const data: any = { stores: { rows: [{ id: "store-a" }, { id: "store-b" }] }, users: { rows: [{ openId: "actor-a", storeId: "store-a", role: "user" }] },
    suppliers: { rows: [] }, store_customers: { rows: [] }, hr_employees: { rows: [{ id: "e-a", storeId: "store-a" }] },
    delivery_companies: { rows: [{ id: "d-a", storeId: "store-a" }] }, expenses: { rows: [] } };
  for (const [name, table] of Object.entries(PARTY_DIRECTORY_BACKUP_TABLES)) data[name] = { rows: [] };
  data.xm_parties.rows = [{ ...Object.fromEntries(Object.entries(getTableColumns(PARTY_DIRECTORY_BACKUP_TABLES.xm_parties)).map(([key, col]) => [key,
    !col.notNull ? null : col.dataType === "number" ? 1 : col.dataType === "boolean" ? false : col.dataType === "date" ? "2026-12-21T00:00:00.000Z" : "synthetic"])),
    id: "p-a", storeId: "store-a", userId: "actor-a", code: "A-CODE", kind: "company", requestHash: "a".repeat(64), payloadHash: "b".repeat(64) }];
  data.xm_party_links.rows = [{ id: "link-a", partyId: "p-a", sourceKey: "delivery:d-a", role: "delivery", storeId: "store-a", userId: "actor-a", createdAt: "2026-12-21T00:00:00.000Z" }];
  return data;
}
describe("backup link and contact validation", () => {
  it("accepts company delivery and employee links independent of flags", () => {
    h.on = false; const data = snapshot(); expect(() => validatePartySnapshot(data)).not.toThrow();
    Object.assign(data.xm_party_links.rows[0], { role: "employee", sourceKey: "employee:e-a" }); expect(() => validatePartySnapshot(data)).not.toThrow();
  });
  it("rejects delivery-person, duplicate ownership, foreign and mismatched sources", () => {
    const data = snapshot(); data.xm_parties.rows[0].kind = "person"; expect(() => validatePartySnapshot(data)).toThrow(/company/);
    data.xm_parties.rows[0].kind = "company"; data.delivery_companies.rows[0].storeId = "store-b"; expect(() => validatePartySnapshot(data)).toThrow(/cross-store/);
    data.delivery_companies.rows[0].storeId = "store-a"; data.xm_party_links.rows.push({ ...data.xm_party_links.rows[0], id: "link-b" }); expect(() => validatePartySnapshot(data)).toThrow(/Duplicate/);
    data.xm_party_links.rows.pop(); data.xm_party_links.rows[0].role = "employee"; expect(() => validatePartySnapshot(data)).toThrow(/mismatch/);
  });
  it("validates complete physical contact generations and optional backup/restore mappings", () => {
    const data = snapshot(), columns = metadata();
    expect(() => validatePartyRestoreTarget(data, columns)).not.toThrow();
    const contacts = [...columns, { tableName: "xm_parties", columnName: "email" }, { tableName: "xm_parties", columnName: "secondary_phone" }];
    expect(() => assessPartyBackupShape(Object.keys(data), contacts.slice(0, -1))).toThrow(/incomplete/);
    expect(() => validatePartyRestoreTarget(data, contacts)).toThrow(/contact schema/);
    Object.assign(data.xm_parties.rows[0], { email: "a@example.test", secondaryPhone: null });
    expect(() => validatePartyRestoreTarget(data, contacts)).not.toThrow();
    expect(() => validatePartyRestoreTarget(data, columns)).toThrow(/contact schema/);
    expect(partyBackupColumns(PARTY_DIRECTORY_BACKUP_TABLES.xm_parties, contacts)).toHaveProperty("secondaryPhone");
    expect(partyRestoreColumns(PARTY_DIRECTORY_BACKUP_TABLES.xm_parties)?.secondaryPhone.name).toBe("secondary_phone");
    delete data.xm_parties.rows[0].email; expect(() => validatePartySnapshot(data)).toThrow(/every evidence column/);
  });
});
