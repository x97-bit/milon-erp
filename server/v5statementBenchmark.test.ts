import { describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { v5Config, v5Isolation, v5Compile, v5AuditTableSql, v5Fixture, v5Plan, v5Statistics } from "../scripts/remediation/v2/v5speed.mts";
const env = { NODE_ENV: "test", V2_MODULE: "v5speed", V2_SEED: "1234abcd", DB_NAME: "milon_ac123456789abc_test", XM_V5_STATEMENT_BENCH: "isolated-synthetic", XM_V5_STATEMENT_CAPACITY: "bounded-50mb" };
const a = "a1234abcd", b = "b1234abcd";
const config = v5Config(env, a, b);
function fake(overrides: Record<string, any> = {}) {
  const principal = "ac123456789abc", db = env.DB_NAME;
  const conn = { connection: { config: { host: "127.0.0.1", port: 3306, database: db, user: principal, multipleStatements: false } } };
  const rows = vi.fn(async (text: string) => {
    for (const [key, value] of Object.entries(overrides)) if (text.includes(key)) return value;
    if (text.includes("CURRENT_USER()")) return [{ db, principal: `${principal}@localhost`, login: `${principal}@localhost`, version: "8.0.36" }];
    if (text.includes("USER_PRIVILEGES")) return [{ PRIVILEGE_TYPE: "USAGE", IS_GRANTABLE: "NO" }];
    if (text.includes("SCHEMA_PRIVILEGES")) return ["CREATE", "INSERT", "SELECT", "UPDATE"].map(PRIVILEGE_TYPE => ({ TABLE_SCHEMA: db.replace(/_/g, "\\_"), PRIVILEGE_TYPE, IS_GRANTABLE: "NO" }));
    if (text === "SHOW GRANTS") return [{ grant: `GRANT USAGE ON *.* TO \`${principal}\`@\`localhost\`` }, { grant: `GRANT CREATE, INSERT, SELECT, UPDATE ON \`${db.replace(/_/g, "\\_")}\`.* TO \`${principal}\`@\`localhost\`` }];
    if (text.includes("SELECT id,name FROM stores")) return [{ id: "v2-lab-marker", name: "Synthetic V2 only" }];
    if (text.includes("SELECT id FROM stores")) return [a, b, "v2-lab-marker"].map(id => ({ id }));
    if (text.includes("SUM(DATA_LENGTH")) return [{ n: 4096 }];
    if (text.includes("COUNT(*)")) return [{ n: 0 }];
    return [];
  });
  return { conn, rows };
}
describe("XM-15-02 benchmark safety protocol (synthetic SQL executor only)", () => {
  it("requires explicit capacity and hard bounded rows, samples and runtime", () => {
    expect(config).toMatchObject({ count: 601, samples: 3, deadlineMs: 60000, principal: "ac123456789abc" });
    for (const change of [{ NODE_ENV: "production" }, { V2_MODULE: "v4speed" }, { DB_NAME: "production" }, { XM_V5_STATEMENT_BENCH: "" }, { XM_V5_STATEMENT_CAPACITY: "" }, { XM_V5_STATEMENT_ROWS: "5001" }, { XM_V5_STATEMENT_ROWS: "400" }, { XM_V5_STATEMENT_ROWS: "4e3" }, { XM_V5_STATEMENT_SAMPLES: "11" }, { XM_V5_STATEMENT_DEADLINE_MS: "60001" }]) expect(() => v5Config({ ...env, ...change }, a, b)).toThrow();
    expect(() => v5Config(env, a, a)).toThrow();
  });
  it("accepts only an empty dedicated namespace with own direct grants", async () => {
    const { conn, rows } = fake(); expect(await v5Isolation(conn, config, a, b, rows)).toEqual({ engine: "8.0.36", initialAllocatedBytes: 4096 });
    expect(rows.mock.calls.every(([text]) => /^(SELECT|SHOW)\b/.test(text))).toBe(true);
  });
  it.each([
    { "CURRENT_USER()": [{ db: "production", principal: "ac123456789abc@localhost", login: "ac123456789abc@localhost", version: "8.0.36" }] },
    { "USER_PRIVILEGES": [{ PRIVILEGE_TYPE: "SUPER", IS_GRANTABLE: "NO" }] },
    { "TABLE_PRIVILEGES": [{ TABLE_SCHEMA: "production" }] },
    { "SHOW GRANTS": [{ grant: "GRANT `admin`@`%` TO `ac123456789abc`@`localhost`" }] },
    { "SELECT id,name FROM stores": [{ id: "v2-lab-marker", name: "Real store" }] },
    { "SELECT id FROM stores": [{ id: a }, { id: b }, { id: "v2-lab-marker" }, { id: "production-store" }] },
    { "COUNT(*) n FROM audit_log": [{ n: 1 }] },
    { "TABLE_NAME IN": [{ TABLE_NAME: "xm_v5_audit_candidate" }] },
    { "SUM(DATA_LENGTH": [{ n: 50 * 1024 * 1024 }] },
  ])("rejects unsafe isolation evidence before any write: %j", async change => {
    const { conn, rows } = fake(change); await expect(v5Isolation(conn, config, a, b, rows)).rejects.toThrow();
    expect(rows.mock.calls.every(([text]) => /^(SELECT|SHOW)\b/.test(text))).toBe(true);
  });
  it("rejects a non-loopback supplied connection before the first query", async () => {
    const { conn, rows } = fake(); conn.connection.config.host = "db.example.test";
    await expect(v5Isolation(conn, config, a, b, rows)).rejects.toThrow("Loopback"); expect(rows).not.toHaveBeenCalled();
  });
  it("candidate DDL changes only its new audit twin; scoped SQL stays parameterized", () => {
    const base = v5AuditTableSql("baseline"), candidate = v5AuditTableSql("candidate");
    expect(candidate).toContain("(store_id,resource,action,resource_id)");
    expect(base.replace("xm_v5_audit_baseline", "xm_v5_audit_candidate")).toBe(candidate.replace(",INDEX `xm_v5_audit_scope_idx` (store_id,resource,action,resource_id)", ""));
    expect(candidate).not.toMatch(/;|\b(ALTER|DROP|DELETE|TRUNCATE)\b/);
    const compiled = v5Compile(sql`SELECT a.id FROM audit_log a WHERE a.store_id = ${a}`, "candidate");
    expect(compiled.sql).toContain("FROM `xm_v5_audit_candidate` a"); expect(compiled.params).toEqual([a]);
    expect(() => v5AuditTableSql("production" as any)).toThrow(); expect(() => v5Compile(sql`DELETE FROM audit_log`)).toThrow();
  });
  it("fixtures are deterministic and include prior/future evidence and both currencies", () => {
    const f = v5Fixture(a, 401); expect(f).toEqual(v5Fixture(a, 401));
    expect(f.purchases).toHaveLength(403); expect(f.corrections.map(c => c.effectiveDate)).toEqual(["2021-12-31", "2024-02-29", "2026-12-21", "2027-01-01"]);
    expect(f.history.filter(h => h.transactionDate === "2026-12-15").length).toBeGreaterThanOrEqual(250);
  });
  it("estimated scans, actual counters and percentiles are not conflated", () => {
    const plan = v5Plan({ query_block: { table: { table_name: "a", access_type: "ALL", rows_examined_per_scan: 804 }, nested: { table_name: "p", access_type: "ref", key: "idx" } } });
    expect(plan.tables[0]).toMatchObject({ access: "ALL", estimatedRowsExaminedPerScan: 804, key: null });
    expect(v5Statistics([4, 1, 3, 2])).toMatchObject({ medianMs: 2.5, p95Ms: null });
    expect(() => v5Statistics([NaN, 1, 2])).toThrow();
  });
});
