import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import * as schema from "../drizzle/schema";
import { writeAdminSupportReply } from "./supportReplyWrite";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";

// The subscription cache is a synthetic active entitlement; support SQL and middleware are real.
const lab = vi.hoisted(() => ({ db: null as any, active: true }));
vi.mock("./db", async () => ({ db: new Proxy({}, { get: (_target, key) => lab.db[key].bind(lab.db) }), schema: await import("../drizzle/schema"), queryCache: { get: async (key: string) => key.startsWith("sub:") ? { status: "active", startDate: "2026-01-01", endDate: "2027-01-01" } : null, set: async () => {}, invalidate: async () => {} }, CACHE_TTL: { SUBSCRIPTION: 0 } }));
vi.mock("./auth", () => ({ isSessionActive: async () => lab.active, credentialVersion: () => "synthetic-credential", credentialsMatch: (a: string, b: string) => a === b }));
vi.mock("./platformIdentity", () => ({ isPinnedPlatformOwner: () => false, platformAccountGuardsEnabled: () => false }));
const root = resolve(import.meta.dirname, "../..");
const socket = `${root}/mysql/m.sock`;
let pool: mysql.Pool;
let queries: string[] = [];
let support: any;
const context = (role = "admin", userId = "admin-a", storeId = "platform", live = false) => ({ user: { userId, storeId, role, name: "Synthetic actor", credentialVersion: "synthetic-credential", sessionId: "lab-session" }, req: live ? { headers: {} } : {}, res: {} });
const request = { ticketId: "t0001", message: "synthetic reply", requestId: "00000000-0000-4000-8000-000000000001" };

describe.skipIf(process.env.RUN_B4_SUPPORT_SOCKET_LAB !== "1")("B4 support isolated socket MySQL", () => {
beforeAll(async () => {
  expect(readFileSync(`${root}/mysql/READY`, "utf8")).toContain(socket);
  const bootstrap = await mysql.createConnection({ socketPath: socket, user: "root" });
  const [[identity]] = await bootstrap.query<any[]>("SELECT @@socket AS socket, @@datadir AS datadir, @@skip_networking AS skipNetworking, DATABASE() AS db");
  expect(identity.socket).toBe(socket);
  expect(identity.datadir).toBe(`${root}/mysql/data/`);
  expect(Number(identity.skipNetworking)).toBe(1);
  expect(identity.db).toBeNull();
  await bootstrap.query("CREATE DATABASE IF NOT EXISTS xm_support_lab");
  await bootstrap.end();
  pool = mysql.createPool({ socketPath: socket, user: "root", database: "xm_support_lab", connectionLimit: 4 });
  const [[selected]] = await pool.query<any[]>("SELECT @@socket AS socket, @@datadir AS datadir, @@skip_networking AS skipNetworking, DATABASE() AS db");
  expect(selected.socket).toBe(socket); expect(selected.datadir).toBe(`${root}/mysql/data/`);
  expect(Number(selected.skipNetworking)).toBe(1); expect(selected.db).toBe("xm_support_lab");
  await pool.query(`CREATE TABLE IF NOT EXISTS support_tickets (id varchar(64) PRIMARY KEY, store_id varchar(64) NOT NULL, store_name varchar(255) NOT NULL, opened_by varchar(255) NOT NULL, opened_by_name varchar(255) NOT NULL, subject varchar(500) NOT NULL, category varchar(50) NOT NULL, priority varchar(20) NOT NULL DEFAULT 'normal', status varchar(20) NOT NULL DEFAULT 'open', last_reply_at timestamp NULL, last_reply_by varchar(20), store_last_read_at timestamp NULL, admin_last_read_at timestamp NULL, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, closed_at timestamp NULL, INDEX store_status(store_id,status)) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS support_replies (id varchar(64) PRIMARY KEY, ticket_id varchar(64) NOT NULL, sender_id varchar(255) NOT NULL, sender_name varchar(255) NOT NULL, sender_role varchar(20) NOT NULL, message text NOT NULL, attachments text, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX ticket_created(ticket_id,created_at)) ENGINE=InnoDB`);
  await pool.query("DELETE FROM support_replies"); await pool.query("DELETE FROM support_tickets");
  lab.db = drizzle(pool, { schema, mode: "default", logger: { logQuery: (sql: string) => queries.push(sql) } });
  await lab.db.insert(schema.supportTickets).values(Array.from({ length: 121 }, (_, i) => ({ id: `t${String(i + 1).padStart(4, "0")}`, storeId: i % 2 ? "store-b" : "store-a", storeName: `Synthetic store ${i % 2}`, openedBy: i === 0 ? "employee-a" : "employee-b", openedByName: "Synthetic owner", subject: `Synthetic ticket ${i + 1}`, category: "technical", status: "open", priority: "normal", createdAt: new Date("2026-01-01T00:00:00Z"), updatedAt: new Date("2026-01-01T00:00:00Z") })));
  support = (await import("./supportRouter")).supportRouter;
}, 20_000);
afterAll(async () => { if (pool) await pool.end(); });


  it("reaches all 121 rows with stable tie ordering and exact totals", async () => {
    const caller = support.createCaller(context());
    const pages = [];
    for (const offset of [0, 50, 100]) pages.push(await caller.adminList({ limit: 50, offset }));
    expect(pages.map(p => p.tickets.length)).toEqual([50, 50, 21]);
    expect(new Set(pages.flatMap(p => p.tickets.map((t: any) => t.id))).size).toBe(121);
    expect(pages[2].tickets.at(-1).id).toBe("t0001");
    expect(pages.every(p => p.total === 121)).toBe(true);
    const search = await caller.adminList({ search: "Synthetic ticket 121" });
    expect(search.total).toBe(1); expect(search.tickets[0].id).toBe("t0121");
    await expect(caller.adminList({ offset: 0.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("preserves store/employee scopes and denies platform support to employee and other store owner", async () => {
    const employee = support.createCaller(context("user", "employee-a", "store-a"));
    await expect(employee.adminList()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employee.adminReply(request)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await employee.list()).map((t: any) => t.id)).toEqual(["t0001"]);
    await expect(employee.getById({ id: "t0003" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const other = support.createCaller(context("store_admin", "owner-b", "store-b"));
    await expect(other.getById({ id: "t0001" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(other.adminList()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(support.createCaller({ ...context(), user: null }).adminList()).rejects.toBeTruthy();
    lab.active = false;
    await expect(support.createCaller(context("admin", "admin-a", "platform", true)).adminList()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    lab.active = true;
  });
  it("measures serial same-fixture bounded reads before/after without modeling counts", async () => {
    // Baseline query copied verbatim semantically from immutable B2 adminList:
    // SELECT all columns, updatedAt descending, limit/offset, same-filter COUNT.
    const { eq, desc, count, like, or } = await import("drizzle-orm");
    const baseline = async (search?: string) => {
      const where = search ? or(like(schema.supportTickets.subject, `%${search}%`), like(schema.supportTickets.storeName, `%${search}%`)) : undefined;
      const [tickets, [total]] = await Promise.all([lab.db.select().from(schema.supportTickets).where(where).orderBy(desc(schema.supportTickets.updatedAt)).limit(50).offset(0), lab.db.select({ count: count() }).from(schema.supportTickets).where(where)]);
      return { tickets, total: total.count };
    };
    const caller = support.createCaller(context());
    const result: any = { scope: "Warm disposable MySQL socket; real Drizzle read+count and tRPC after; no HTTP/browser, identity, production data, or network timing; JSON UTF-8 bytes, not compressed wire", fixture: { tickets: 121, equalUpdatedAt: true }, baselineSource: `${root}/../source/server/supportRouter.ts`, runs: {} };
    for (const [label, read] of [["before", baseline], ["after", (search?: string) => caller.adminList({ search, limit: 50, offset: 0 })]] as const) {
      const initialStart = performance.now(); queries = []; const initial = await read(); const first = performance.now() - initialStart;
      const initialCount = queries.length; const samples = []; const counts = []; const bytes = [];
      for (let i = 0; i < 30; i++) { queries = []; const start = performance.now(); const data = await read("Synthetic ticket 121"); samples.push(performance.now() - start); counts.push(queries.length); bytes.push(Buffer.byteLength(JSON.stringify(data))); }
      const sorted = [...samples].sort((a, b) => a - b);
      result.runs[label] = { firstUsefulReadMs: first, initialQueryCount: initialCount, initialJsonBytes: Buffer.byteLength(JSON.stringify(initial)), searchSamplesMs: samples, searchP95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1], searchQueryCounts: counts, searchJsonBytes: bytes };
      expect(counts.every(n => n === 2)).toBe(true);
    }
    writeFileSync(`${root}/evidence/support/performance.json`, JSON.stringify(result, null, 2) + "\n");
  });
  it("deduplicates concurrent retries and conflicts on changed payload", async () => {
    const results = await Promise.all([writeAdminSupportReply(lab.db, "admin-a", request), writeAdminSupportReply(lab.db, "admin-a", request)]);
    expect(results.filter(r => r.replayed)).toHaveLength(1);
    const [rows] = await pool.query<any[]>("SELECT * FROM support_replies WHERE ticket_id='t0001'"); expect(rows.length).toBe(1);
    await expect(writeAdminSupportReply(lab.db, "admin-a", { ...request, message: "changed" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(writeAdminSupportReply(lab.db, "admin-a", { ...request, ticketId: "missing" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("rolls back reply insertion when ticket update fails and allows same-key retry", async () => {
    const bad = { ...request, ticketId: "t0002", requestId: "00000000-0000-4000-8000-000000000002" };
    const failing = { transaction: (fn: any) => lab.db.transaction((tx: any) => fn(new Proxy(tx, { get: (target, key) => key === "update" ? () => { throw new Error("synthetic update failure"); } : typeof target[key] === "function" ? target[key].bind(target) : target[key] }))) } as any;
    await expect(writeAdminSupportReply(failing, "admin-a", bad)).rejects.toThrow("synthetic update failure");
    const [rows] = await pool.query<any[]>("SELECT * FROM support_replies WHERE ticket_id='t0002'"); expect(rows.length).toBe(0);
    expect((await writeAdminSupportReply(lab.db, "admin-a", bad)).replayed).toBe(false);
  });
});
