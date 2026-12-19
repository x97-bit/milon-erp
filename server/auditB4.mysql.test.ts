import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { createConnection, type Connection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { performance } from "node:perf_hooks";
import { writeFileSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
const enabled = process.env.RUN_AUDIT_B4_MYSQL === "1";
const labRoot = path.resolve(import.meta.dirname, "../..");
const evidence = path.join(labRoot, "evidence/audit");
import * as schema from "../drizzle/schema";
const holder = vi.hoisted(() => ({ db: null as any, audit: vi.fn(), blocked: [] as any[] }));
vi.mock("./db", async () => ({ db: new Proxy({}, { get: (_, key) => { const v = holder.db[key]; return typeof v === "function" ? v.bind(holder.db) : v; } }), schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => null, set: async () => undefined, invalidate: async () => undefined, getDurable: async () => null, setDurable: async () => undefined }, CACHE_TTL: {}, metricsCollector: { recordRequest() {}, recordError() {} } }));
vi.mock("./auth", () => ({ logAuditEvent: holder.audit, revokePrincipalSessions: vi.fn(), getTokenFromRequest: vi.fn(), verifyToken: vi.fn(), hasSessionRevocation: vi.fn(), isSessionRevoked: vi.fn(), getSessionPrincipal: vi.fn() }));
// Real filter functions; block-state transport alone can fail deterministically.
vi.mock("./middleware/security", async importOriginal => ({ ...await importOriginal<any>(), getBlockedIPs: () => holder.blocked }));
const { superAdminRouter } = process.env.AUDIT_B4_ISOLATED === "1"
  ? { superAdminRouter: (await import("./trpc")).router({ ...(await import("./auditReadB4")).auditB4Procedures, ...(await import("./auditActionStateB4")).auditActionB4Procedures }) }
  : await import("./superAdminRouter");
const admin = { req: { socket: { remoteAddress: "203.0.113.10" } }, res: {}, user: { userId: "audit-admin", role: "admin", storeId: "platform", name: "Synthetic Admin" } };
const caller = superAdminRouter.createCaller(admin as any);
let connection: Connection;
let queries: Array<{ sql: string; bytes: number }> = [];
const input = { startDate: "2026-11-20", endDate: "2026-11-21", limit: 50, page: 1 };
const phase = process.env.AUDIT_B4_PHASE === "before" ? "before" : "after";
beforeAll(async () => {
  // Exact private socket only, no env/config/URI/default host.
  if (!enabled) return;
  const ready = readFileSync(path.join(labRoot, "mysql/READY"), "utf8");
  const socketPath = path.join(labRoot, "mysql/m.sock");
  expect(ready).toContain(`Socket: ${socketPath}`);
  expect(statSync(socketPath).isSocket()).toBe(true);
  connection = await createConnection({ socketPath, user: "root" });
  const [server] = await connection.query("SELECT @@skip_networking AS isolated, @@datadir AS datadir");
  expect((server as any[])[0].isolated).toBe(1);
  expect(path.resolve((server as any[])[0].datadir)).toBe(path.join(labRoot, "mysql/data"));
  // Verify private server before any write. This dedicated synthetic schema has no application records.
  await connection.query("CREATE DATABASE IF NOT EXISTS xm_audit_lab");
  await connection.query("USE xm_audit_lab");
  const [safety] = await connection.query("SELECT DATABASE() AS name, @@skip_networking AS isolated");
  expect((safety as any[])[0]).toEqual({ name: "xm_audit_lab", isolated: 1 });
  await connection.query("SET SESSION time_zone = '+00:00'");
  await connection.query("CREATE TEMPORARY TABLE audit_log (id VARCHAR(64) PRIMARY KEY, store_id VARCHAR(64), user_id VARCHAR(64), action VARCHAR(100) NOT NULL, resource VARCHAR(100), resource_id VARCHAR(64), details TEXT, ip_address VARCHAR(45), user_agent TEXT, created_at TIMESTAMP NOT NULL, INDEX audit_order(created_at,id))");
  await connection.query("CREATE TEMPORARY TABLE users (openId VARCHAR(64) PRIMARY KEY, display_name VARCHAR(100), username VARCHAR(100), name TEXT, role VARCHAR(30))");
  await connection.query("CREATE TEMPORARY TABLE stores (id VARCHAR(64) PRIMARY KEY, name VARCHAR(100))");
  await connection.query("INSERT INTO users VALUES ('audit-user','مستخدم اصطناعي','synthetic_user','Synthetic User','user'),('audit-admin','مدير اصطناعي','synthetic_admin','Synthetic Admin','admin'),('audit-root','مالك اصطناعي','root','Synthetic Root','admin')");
  await connection.query("INSERT INTO stores VALUES ('audit-store','متجر اصطناعي')");
  const values = Array.from({ length: 2201 }, (_, n) => [`fp-${String(n).padStart(5,"0")}`, "audit-store", n % 2 ? "audit-user" : null, "security_blocked", JSON.stringify({ location: "query.search", url: "/api/items?search=condition%3Dnew" }), "203.0.113.20", "2026-11-21 12:00:00"]);
  values.push(["attack-1", "audit-store", null, "scanner_blocked", "{}", "203.0.113.20", "2026-11-21 12:00:00"], ["reject-1", "audit-store", "audit-user", "ddos_blocked", "{}", "203.0.113.20", "2026-11-21 12:00:00"], ["signin-1", "audit-store", null, "login_failed", "{}", "203.0.113.20", "2026-11-21 12:00:00"], ["outside-1", "audit-store", null, "scanner_blocked", "{}", "203.0.113.20", "2026-11-19 20:59:59"], ["future-1", "audit-store", null, "scanner_blocked", "{}", "203.0.113.20", "2027-11-21 12:00:00"]);
  for (let i=0; i<values.length; i+=250) await connection.query("INSERT INTO audit_log(id,store_id,user_id,action,details,ip_address,created_at) VALUES ?", [values.slice(i,i+250)]);
  const transport = { query: async (options: any, params: any) => { const result = await connection.query(options, params); queries.push({ sql: options.sql, bytes: Buffer.byteLength(JSON.stringify(result[0])) }); return result; } };
  holder.db = drizzle(transport as any, { schema, mode: "default" });
}, 30000);
afterAll(async () => { await connection?.end(); });
describe.skipIf(!enabled)("B4 isolated audit lab", () => {
  it("records actual serial samples using the same fixture and input", async () => {
    const samples: any[] = [];
    for (let n=0; n<15; n++) { queries=[]; const start=performance.now(); const result=await caller.getAuditLog(input); samples.push({ latencyMs: performance.now()-start, queries:queries.length, sqlReadQueries: queries.filter(q=>/^select /i.test(q.sql)).length, driverRowJsonBytes:queries.reduce((sum,q)=>sum+q.bytes,0), responseJsonBytes:Buffer.byteLength(JSON.stringify(result)), total:result.total, falsePositives:result.summary?.falsePositives }); }
    const sorted=samples.map(s=>s.latencyMs).sort((a,b)=>a-b);
    const measured={ phase, fixtureRows:2206, serialSamples:15, p95Ms:sorted[Math.ceil(sorted.length*.95)-1], firstUsefulReadMs:samples[0].latencyMs, samples,
      routerScope: process.env.AUDIT_B4_ISOLATED === "1" ? "isolated real audit procedures; shared router temporarily unparsable" : "real superAdminRouter", scope:"actual tRPC caller + real Drizzle + private-socket MySQL; response JSON bytes, driver row JSON bytes are not TCP wire bytes; first useful read excludes browser paint/authentication" };
    writeFileSync(path.join(evidence, `performance-${phase}.json`),JSON.stringify(measured,null,2)+"\n");
    console.log(JSON.stringify(measured)); expect(samples[0].total).toBe(2204);
  });
  it.skipIf(phase === "before")("matches every false-positive card, count and last page beyond the old 2000-row sample", async () => {
    const first=await caller.getAuditLog({ ...input, category:"false_positives" } as any);
    expect(first.summary?.falsePositives).toBe(2201); expect(first.total).toBe(2201); expect(first.logs).toHaveLength(50);
    expect(first.logs.every(row=>row.severity==="false_positive")).toBe(true);
    const last=await caller.getAuditLog({ ...input, category:"false_positives", page:45 } as any);
    expect(last.logs).toHaveLength(1); expect(last.logs[0].id).toBe("fp-00000");
    expect(last.summary).toEqual(first.summary); expect(last.total).toBe(first.total);
    for (const category of ["attacks","user_rejected","signin_failures"] as const) { const read=await caller.getAuditLog({...input,category} as any); expect(read.total).toBe(1); expect(read.logs).toHaveLength(1); }
    const beyond=await caller.getAuditLog({...input,category:"false_positives",page:46} as any); expect(beyond.logs).toEqual([]); expect(beyond.total).toBe(2201);
  });
  it.skipIf(phase === "before")("gates action eligibility by known IP state and existing protected target rules", async () => {
    holder.blocked=[];
    const own=await (caller as any).auditActionState({ip:"203.0.113.10",userId:"audit-admin"});
    expect(own.canBlock).toBe(false); expect(own.canRevoke).toBe(false);
    const protectedTarget=await (caller as any).auditActionState({ip:"192.168.1.4",userId:"audit-root"});
    expect(protectedTarget.canBlock).toBe(false); expect(protectedTarget.canRevoke).toBe(false);
    const unknown=await (caller as any).auditActionState({ip:"not-an-ip",userId:"missing"});
    expect(unknown.blockState).toBe("unknown"); expect(unknown.canBlock).toBe(false); expect(unknown.canUnblock).toBe(false); expect(unknown.canRevoke).toBe(false);
    const known=await (caller as any).auditActionState({ip:"203.0.113.20",userId:"audit-user"});
    expect(known.canBlock).toBe(true); expect(known.canRevoke).toBe(true);
    holder.blocked=[{ip:"203.0.113.20"}]; const blocked=await (caller as any).auditActionState({ip:"203.0.113.20"});
    expect(blocked.canBlock).toBe(false); expect(blocked.canUnblock).toBe(true); holder.blocked=[];
    if (process.env.AUDIT_B4_ISOLATED !== "1") {
      holder.audit.mockClear();
      await expect((caller as any).unblockIpAddress({ip:"203.0.113.20"})).rejects.toMatchObject({code:"CONFLICT"});
      expect(holder.audit).not.toHaveBeenCalled();
    }
  });
  it("rejects employee and missing identity before any SQL read", async () => { for (const user of [null,{...admin.user,role:"user"},{...admin.user,role:"store_admin"}]) { queries=[]; await expect(superAdminRouter.createCaller({...admin,user} as any).getAuditLog(input)).rejects.toBeTruthy(); expect(queries).toEqual([]); } });
  it.skipIf(phase === "before")("rejects malformed/reversed dates and retains unknown identity separate from saved user", async () => {
    await expect(caller.getAuditLog({...input,startDate:"2026-02-30"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(caller.getAuditLog({...input,startDate:"2026-11-22"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    const read=await caller.getAuditLog({...input,category:"false_positives"} as any);
    expect(read.logs.filter(r=>!r.userId).every(r=>(r as any).identityState==="unknown" && r.signedIn===false)).toBe(true);
    expect(read.logs.filter(r=>r.userId).every(r=>(r as any).identityState==="authenticated")).toBe(true);
  });
});
