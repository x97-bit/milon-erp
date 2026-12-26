import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { getTableColumns, getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const h = vi.hoisted(() => ({
  row: null as any, history: [] as any[], tables: new Map<string, any[]>(),
  queries: [] as any[], writes: [] as any[], order: [] as string[], transactions: 0,
  grants: new Set<string>(), active: true, failTable: "", activeTx: false,
}));
const dialect = new MySqlDialect();
function select(selection?: Record<string, any>): any {
  let table = "", predicate: any, locked = false, max = Infinity;
  let definition: any;
  const q: any = {};
  q.from = (t: any) => { definition = t; table = getTableName(t); return q; };
  q.where = (p: any) => { predicate = p; return q; };
  q.limit = (n: number) => { max = n; return q; };
  q.for = () => { locked = true; return q; };
  for (const key of ["orderBy", "offset", "leftJoin"]) q[key] = () => q;
  q.then = (resolve: any, reject: any) => {
    const compiled = predicate ? dialect.sqlToQuery(predicate) : { sql: "", params: [] };
    h.queries.push({ table, locked, inTx: h.activeTx, ...compiled }); h.order.push(`read:${table}:${locked}`);
    let result: any[] = [];
    if (table === h.failTable) return Promise.reject(Error("Synthetic unavailable evidence")).then(resolve, reject);
    if (table === "stores") result = h.active ? [{ id: "store-a" }] : [];
    else if (h.tables.has(table)) result = h.tables.get(table)!;
    else if (table === "xm_parties") result = h.row ? [h.row] : [];
    else if (table === "xm_party_events") result = compiled.sql.includes("`xm_party_events`.`id` =") ?
      h.history.filter(e => compiled.params.includes(e.id)) : h.history;
    const projected = selection ? result.map(row => Object.fromEntries(Object.entries(selection).map(([alias, column]) => {
      const property = Object.entries(getTableColumns(definition)).find(([, value]) => value === column)?.[0];
      return [alias, property ? row[property] : undefined];
    }))) : result;
    return Promise.resolve(projected.slice(0, max)).then(resolve, reject);
  };
  return q;
}
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema"), db: {
  select,
  transaction: async (fn: any) => {
    h.transactions++; h.activeTx = true;
    const before = { row: h.row && { ...h.row }, history: [...h.history], writes: h.writes.length };
    const tx = {
      select,
      insert: (t: any) => ({ values: async (row: any) => {
        const table = getTableName(t); h.order.push(`insert:${table}`);
        if (table === h.failTable) throw Error("Synthetic audit failure");
        h.writes.push({ kind: "insert", table, row });
        if (table === "xm_parties") h.row = { ...row, version: 1, archived: false };
        if (table === "xm_party_events") h.history.push({ ...row, createdAt: new Date() });
      } }),
      update: (t: any) => ({ set: (row: any) => ({ where: async (predicate: any) => {
        const table = getTableName(t); h.order.push(`update:${table}`);
        h.writes.push({ kind: "update", table, row, ...dialect.sqlToQuery(predicate) });
        if (table === "xm_parties") h.row = { ...h.row, ...row };
      } }) }),
      delete: () => { throw Error("Physical delete is forbidden"); },
      execute: () => { throw Error("Unexpected raw query"); },
    };
    try { return await fn(tx); } catch (e) {
      h.row = before.row; h.history = before.history; h.writes.splice(before.writes); throw e;
    } finally { h.activeTx = false; }
  },
} }));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server"); const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" }); return next({ ctx });
  }) };
});
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: async (_: unknown, permission: string) => h.grants.has(permission),
  requirePermission: (...permissions: string[]) => async ({ next }: any) => {
    if (permissions.some(permission => !h.grants.has(permission))) {
      const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "FORBIDDEN" });
    }
    return next();
  },
}));
import { partyDirectoryRouter } from "./partyDirectory";
import { emptyHistoryBlocker, removalReceiptId } from "./partyRemoval";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const ctx = { user: { userId: "manager", storeId: "store-a", role: "user", name: "Manager" }, req: {}, res: {} };
const caller = (context: any = ctx) => partyDirectoryRouter.createCaller(context);
const identity = () => ({ id: "party-a", code: "A-EXACTCODE", version: h.row.version });
const action = () => ({ ...identity(), reason: "Created by mistake", confirmed: true as const });
const createInput = { kind: "person" as const, name: "Synthetic Account", phone: "", category: "Other", address: "", note: "", requestId: "00000000-0000-4000-8000-000000000001" };
function event(action: string, details: unknown = {}, overrides: any = {}) {
  return { id: "event-" + h.history.length, storeId: "store-a", userId: "manager", partyKey: "party:party-a", action, details: JSON.stringify(details), createdAt: new Date(), ...overrides };
}
function resetRow() {
  const { requestId, ...payload } = createInput;
  h.row = { ...payload, id: "party-a", storeId: "store-a", code: "A-EXACTCODE", nameKey: "synthetic account", userId: "manager", version: 1, archived: false,
    phone: null, createdAt: new Date(), requestHash: hash(["store-a", "manager", requestId]), payloadHash: hash(payload) };
  h.history = [event("create", { code: h.row.code, reviewed: [], removalEvidence: 1, requestHash: h.row.requestHash, payloadHash: h.row.payloadHash })];
}
beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  h.tables.clear(); h.queries = []; h.writes = []; h.order = []; h.transactions = 0; h.active = true; h.failTable = ""; h.activeTx = false;
  h.grants = new Set(["accountingView", "accountingManage"]); resetRow();
});
afterEach(() => vi.unstubAllEnvs());

describe("empty independent account removal", () => {
  it("reviews then removes reversibly, retaining row, immutable create fence and full audit", async () => {
    const original = { ...h.row };
    expect(await caller().removalReview(identity())).toMatchObject({ removal: { allowed: true, kind: "reversible", reasons: [] } });
    expect(h.writes).toHaveLength(0);
    const input = action(); expect(await caller().removeEmpty(input)).toEqual({ id: original.id, kind: "reversible" });
    expect(h.row).toEqual({ ...original, archived: true, version: 2 });
    expect(h.history).toHaveLength(3);
    expect(h.history.find(e => e.action === "removal_receipt")).toMatchObject({ id: removalReceiptId(original.storeId, original.requestHash), partyKey: "party:party-a" });
    expect(JSON.parse(h.history.find(e => e.action === "remove_empty").details)).toMatchObject({ version: 1, reason: input.reason, physicalDelete: false, kind: "reversible" });
    expect(h.writes.every(w => ["xm_parties", "xm_party_events"].includes(w.table))).toBe(true);
    expect(h.queries.every(q => q.inTx)).toBe(true);
    expect(h.queries[0]).toMatchObject({ table: "stores", locked: true });
    expect(h.queries[0].sql).toContain("is_active");
    expect(h.order.indexOf("update:xm_parties")).toBeGreaterThan(h.order.indexOf("read:journal_entries:true"));
    expect(h.writes.find(w => w.kind === "update").params).toEqual(["store-a", "party-a", 1]);
  });
  it("never exposes hashes, contacts or source identities in review", async () => {
    const result = JSON.stringify(await caller().removalReview(identity()));
    for (const secret of [h.row.requestHash, h.row.payloadHash, "requestHash", "payloadHash", "phone", "userId"]) expect(result).not.toContain(secret);
  });
  it.each([
    ["xm_party_links", "LINKAGE"], ["xm_party_vouchers", "VOUCHERS"], ["xm_party_docs", "DOCUMENTS"],
    ["sales", "TRANSACTIONS"], ["debts", "TRANSACTIONS"], ["installments", "TRANSACTIONS"],
    ["external_maintenance", "TRANSACTIONS"], ["maintenance_appointments", "TRANSACTIONS"],
    ["cash_register_transactions", "TRANSACTIONS"], ["journal_entries", "TRANSACTIONS"],
    ["store_customers", "IDENTITY_UNCERTAIN"], ["suppliers", "IDENTITY_UNCERTAIN"],
    ["hr_employees", "IDENTITY_UNCERTAIN"], ["delivery_companies", "IDENTITY_UNCERTAIN"],
  ])("refuses %s including old/settled/reversed evidence", async (table, blocker) => {
    h.tables.set(table, [{ id: "private-source", role: "customer", reversalOf: "reversed", status: "cancelled", remainingAmount: 0 }]);
    expect((await caller().removalReview(identity())).removal.reasons).toContain(blocker);
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: "REMOVAL_BLOCKED" });
    expect(h.writes).toHaveLength(0);
  });
  it.each(["link", "unlink", "role_created", "expense", "detach", "note", "reference", "edit", "unknown_future_action"])("refuses historical %s even after physical link/doc removal", async action => {
    h.history.push(event(action, { version: 1 }));
    expect((await caller().removalReview(identity())).removal.reasons).toContain("HISTORY_USED");
    await expect(caller().removeEmpty({ ...identity(), reason: "Mistake", confirmed: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0);
  });
  it.each(["missing", "legacy", "malformed", "reviewed", "wrong-code", "wrong-hash", "gap", "duplicate", "foreign", "overflow"])("fails closed for %s history", async kind => {
    if (kind === "missing") h.history = [];
    if (kind === "legacy") h.history[0].details = JSON.stringify({ code: h.row.code, reviewed: [] });
    if (kind === "malformed") h.history[0].details = "{";
    if (["reviewed", "wrong-code", "wrong-hash"].includes(kind)) {
      const details = JSON.parse(h.history[0].details);
      if (kind === "reviewed") details.reviewed = ["source"];
      if (kind === "wrong-code") details.code = "other";
      if (kind === "wrong-hash") details.requestHash = "b".repeat(64);
      h.history[0].details = JSON.stringify(details);
    }
    if (kind === "gap") h.row.version = 2;
    if (kind === "duplicate") h.history.push({ ...h.history[0], id: "duplicate" });
    if (kind === "foreign") h.history[0].storeId = "store-b";
    if (kind === "overflow") h.history.push(...Array.from({ length: 201 }, () => event("archive", { version: 1, reason: "Mistake" })));
    expect((await caller().removalReview(identity())).removal.reasons).toContain("HISTORY_UNPROVEN");
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0);
  });
  it.each(["name", "phone", "nameKey", "payloadHash"])("refuses unlogged alteration to %s", async field => {
    h.row[field] = field === "payloadHash" ? "f".repeat(64) : "altered";
    expect((await caller().removalReview(identity())).removal.reasons).toContain("HISTORY_UNPROVEN");
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0);
  });
  it("rejects unavailable evidence without writes", async () => {
    h.failTable = "debts";
    expect((await caller().removalReview(identity())).removal.reasons).toContain("EVIDENCE_UNAVAILABLE");
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0);
  });
  it("reruns current evidence after review rather than trusting client eligibility", async () => {
    expect((await caller().removalReview(identity())).removal.allowed).toBe(true);
    h.tables.set("xm_party_vouchers", [{ id: "new-voucher" }]);
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ message: "REMOVAL_BLOCKED" }); expect(h.writes).toHaveLength(0);
  });
  it("restore retains tombstone and rejects original creation retry forever", async () => {
    const oldHash = h.row.requestHash;
    await caller().removeEmpty(action());
    expect((await caller().removalReview(identity())).removal.removed).toBe(true);
    await expect(caller().create(createInput)).rejects.toMatchObject({ code: "CONFLICT", message: "CREATE_REQUEST_REMOVED" });
    await caller().archive({ ...action(), archived: false, reason: "Restore mistake" });
    expect(h.row).toMatchObject({ archived: false, version: 3, requestHash: oldHash });
    expect(h.history.some(e => e.action === "removal_receipt")).toBe(true);
    expect(emptyHistoryBlocker(h.row, h.history)).toBeNull();
    await expect(caller().create(createInput)).rejects.toMatchObject({ message: "CREATE_REQUEST_REMOVED" });
    await caller().removeEmpty(action());
    expect(h.history.filter(e => e.action === "removal_receipt")).toHaveLength(1);
  });
  it("fresh create binds new evidence without PII in the receipt, original replay still works before removal", async () => {
    h.row = null; h.history = [];
    const saved = await caller().create(createInput);
    const created = h.history.find(e => e.action === "create");
    expect(JSON.parse(created.details)).toMatchObject({ removalEvidence: 1, requestHash: h.row.requestHash, payloadHash: h.row.payloadHash });
    expect(created.details).not.toContain(createInput.name);
    expect(await caller().create(createInput)).toEqual(saved);
  });
  it("uses current locking reads scoped to store for every evidence source and never filters voucher reversals", async () => {
    await caller().removalReview(identity());
    for (const q of h.queries.filter(q => q.table !== "stores" && !q.sql.includes("`role` in"))) {
      expect(q.params).toContain("store-a");
      if (q.table !== "xm_parties" || q.locked) expect(q.locked).toBe(true);
    }
    const allVouchers = h.queries.find(q => q.table === "xm_party_vouchers");
    expect(allVouchers.sql).not.toContain("reversal_of");
    expect(allVouchers.params).toContain("party:party-a");
    expect(h.queries.find(q => q.table === "debts").sql).not.toMatch(/remaining_amount|status|created_at/);
  });
  it("rolls back state and audit together if final audit write fails", async () => {
    // Keep evidence reads available and fail only the mutation's event insertion.
    const old = { ...h.row };
    const original = h.history;
    // Read failures are separately covered; an injected insert-only failure is
    // installed after evidence reads using the event array's append hook.
    const push = h.history.push.bind(h.history);
    h.history.push = ((...rows: any[]) => {
      if (rows.some(r => r.action === "remove_empty")) throw Error("Synthetic final audit write failure");
      return push(...rows);
    }) as any;
    await expect(caller().removeEmpty(action())).rejects.toThrow("Synthetic final audit write failure");
    expect(h.row).toEqual(old); expect(h.history).toHaveLength(1); expect(h.writes).toHaveLength(0);
    expect(original).not.toBe(h.history);
  });
});

describe("strict identity, authorization, activation and archive policy", () => {
  it.each(["removeEmpty", "archive", "removalReview"] as const)("rejects unauthenticated %s", async method => {
    await expect((caller({ ...ctx, user: null })[method] as any)({ ...action(), archived: true })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.writes).toHaveLength(0);
  });
  it.each(["accountingView", "accountingManage"])("requires %s", async permission => {
    h.grants.delete(permission);
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.queries).toHaveLength(0);
  });
  it.each(["", " ", "default", " store-a", "store-b"])("denies wrong or invalid store %j", async storeId => {
    await expect(caller({ ...ctx, user: { ...ctx.user, storeId } }).removeEmpty(action())).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.writes).toHaveLength(0);
  });
  it("requires active store and gates without modifying gates", async () => {
    h.active = false; await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.active = true; vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "FORBIDDEN" });
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0"); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0");
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.writes).toHaveLength(0);
  });
  it("requires existing deployment activation in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0);
  });
  it.each([{ change: { id: "PARTY-a" }, code: "FORBIDDEN" }, { change: { code: "a-exactcode" }, code: "CONFLICT" }, { change: { version: 99 }, code: "CONFLICT" }])("requires exact case-sensitive identity %j", async ({ change, code }) => {
    await expect(caller().removeEmpty({ ...action(), ...change })).rejects.toMatchObject({ code }); expect(h.writes).toHaveLength(0);
  });
  it.each([{ confirmed: false }, { confirmed: undefined }, { reason: "  " }, { reason: "aa" }, { reason: "x\u202ey" }, { reason: "x\ny" }, { storeId: "store-b" }, { code: undefined }, { version: 0 }])("rejects invalid confirmation/reason/scope %j", async change => {
    await expect(caller().removeEmpty({ ...action(), ...change } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(h.writes).toHaveLength(0);
  });
  it("rejects a stale second removal and archived accounts", async () => {
    const stale = action(); await caller().removeEmpty(stale);
    await expect(caller().removeEmpty(stale)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.history.filter(e => e.action === "remove_empty")).toHaveLength(1);
  });
  it("retains archive guards for current role and active voucher, previews them before confirmation", async () => {
    h.tables.set("xm_party_links", [{ id: "link", role: "customer" }]);
    expect((await caller().removalReview(identity())).archive.reasons).toContain("ACTIVE_ROLE");
    await expect(caller().archive({ ...action(), archived: true })).rejects.toMatchObject({ message: "ACTIVE_ROLE" });
    h.tables.delete("xm_party_links"); h.tables.set("xm_party_vouchers", [{ id: "live" }]);
    expect((await caller().removalReview(identity())).archive.reasons).toContain("ACTIVE_VOUCHER");
    await expect(caller().archive({ ...action(), archived: true })).rejects.toMatchObject({ message: "ACTIVE_VOUCHER" }); expect(h.writes).toHaveLength(0);
  });
  it("preserves archive/restore for legacy accounts with audited reasons without enabling empty removal", async () => {
    h.history[0].details = JSON.stringify({ code: h.row.code, reviewed: [] });
    await caller().archive({ ...action(), archived: true, reason: "Stop using account" });
    expect(h.row).toMatchObject({ archived: true, version: 2 });
    await caller().archive({ ...action(), archived: false, reason: "Needed again" });
    expect(h.row).toMatchObject({ archived: false, version: 3 });
    expect(h.history.filter(e => ["archive", "restore"].includes(e.action)).map(e => JSON.parse(e.details).reason)).toEqual(["Stop using account", "Needed again"]);
    expect((await caller().removalReview(identity())).removal.reasons).toContain("HISTORY_UNPROVEN");
  });
  it("does not weaken archive to accept missing reason, code or confirmation", async () => {
    await expect(caller().archive({ id: "party-a", version: 1, archived: true } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(h.writes).toHaveLength(0);
  });
  it("preserves sensitive linked-role permissions instead of leaking review reasons", async () => {
    h.tables.set("xm_party_links", [{ id: "private-link", role: "employee" }]);
    await expect(caller().removalReview(identity())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().removeEmpty(action())).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.writes).toHaveLength(0);
  });
  it("keeps UI integration confined to allowed files, closes stale details and invalidates dependent caches", () => {
    const info = readFileSync(new URL("../client/src/components/statements/PartyInfo.tsx", import.meta.url), "utf8");
    expect(info).toContain("<PartyRemoval"); expect(info).toContain("clearDetail(true)"); expect(info).toContain("enabled: !cleared");
    for (const namespace of ["partyDirectory", "partyBrowse", "statementDirectory", "partyVouchers", "unified"]) expect(info).toContain(`utils.${namespace}.invalidate()`);
    expect(info).toContain("close();"); expect(info).toContain("x.reason");
    const ui = readFileSync(new URL("../client/src/components/statements/PartyRemoval.tsx", import.meta.url), "utf8");
    expect(ui).toContain("إدارة الحساب"); expect(ui).toContain("Manage account"); expect(ui).toContain("بەڕێوەبردنی هەژمار");
    expect(ui).toContain("reason.trim().length >= 3"); expect(ui).toContain("code === profile.code"); expect(ui).toContain("confirmed: true"); expect(ui).toContain("lock.current");
  });
});
