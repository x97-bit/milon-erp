import "./v4sessionTestAdapter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableConfig, MySqlDialect } from "drizzle-orm/mysql-core";
import { STORE_DELETE_PLAN, plannedTables } from "./storeHardDelete";
import * as requests from "../drizzle/renewalRequestsSchema";
import * as delegation from "../drizzle/platformDelegationSchema";
import * as finance from "../drizzle/platformFinanceSchema";
import * as schema from "../drizzle/schema";
import { PARTY_BACKUP_TABLES } from "./backupPartyDirectory";
import { credentialVersion } from "./auth";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(), execute: vi.fn(), insert: vi.fn(), update: vi.fn(), select: vi.fn(), getDurable: vi.fn(),
  lock: vi.fn(), invalidate: vi.fn(), clearPrincipalCache: vi.fn(),
}));
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: { transaction: mocks.transaction, execute: mocks.execute, insert: mocks.insert, update: mocks.update, select: mocks.select },
  queryCache: { invalidate: mocks.invalidate, getDurable: mocks.getDurable },
}));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: mocks.lock }));
vi.mock("./trpc", async (importOriginal) => ({
  ...await importOriginal<typeof import("./trpc")>(),
  clearPrincipalCache: mocks.clearPrincipalCache,
}));
vi.mock("./scheduledBackup", () => ({ assessRestoreDrillHealth: vi.fn() }));
vi.mock("./agentSubscriptionPlans", () => ({ quoteApprovedAgentSubscription: vi.fn() }));

const { superAdminRouter } = await import("./superAdminRouter");
const dialect = new MySqlDialect();
const context = {
  req: {} as any, res: {} as any,
  user: { userId: "synthetic-platform-admin", storeId: "platform", role: "admin" as const, name: "Synthetic Admin" },
};
type Audit = { storeId: string; resourceId: string; action: string; details: string; userId: string };
type Attempt = {
  target?: string; events: string[]; queries: { sql: string; params: unknown[] }[];
  reads: { sql: string; params: unknown[] }[];
  audits: Audit[]; committed: boolean; rolledBack: boolean;
};
let rows: Map<string, string[]>;
let audits: Audit[];
let attempts: Attempt[];
let executeFailures: Set<string>;
let auditFailures: Set<string>;
let commitFailures: Set<string>;
let softFailures: Set<string>;
let externalAudits: Audit[];
let softTargets: string[];
let metadata: { name: string; columnName: string }[];
let retainedRows: Map<string, any[]>;
let inactiveStores: Set<string>;
let accounts: Map<string, string[]>;
const retainedTables = [
  requests.renewalRequests, requests.renewalRequestEvents,
  delegation.platformDelegationGrants, delegation.platformDelegationAudit, delegation.platformSubscriptionProposals,
  finance.platformFinanceAgentState, finance.platformSettlements, finance.platformSettlementAllocations,
  finance.platformPlanVersions, finance.platformPlanProposals, finance.platformPlanDecisions,
];
const metadataTables = [schema.storeCustomers, ...retainedTables, ...Object.values(PARTY_BACKUP_TABLES)];
const metadataSql = `SELECT TABLE_NAME AS name, COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${metadataTables.map(() => "?").join(", ")})`;
// Exact supported reads, not an unrestricted SELECT stub. Unknown SQL must fail the fixture.
const retentionReads = [
  ["store", "SELECT id, is_active FROM stores WHERE id = ? FOR UPDATE", 1],
  ["subscription", "SELECT id FROM subscriptions WHERE store_id = ? AND status IN ('frozen','suspended','cancelled') LIMIT 1 FOR UPDATE", 1],
  ["customer-profile", "SELECT id FROM store_customers WHERE store_id = ? LIMIT 1 FOR UPDATE", 1],
  ["request", "SELECT id FROM renewal_requests WHERE store_id = ? LIMIT 1 FOR UPDATE", 1],
  ["request-event", "SELECT id FROM renewal_request_events WHERE store_id = ? LIMIT 1 FOR UPDATE", 1],
  ["grant", "SELECT id FROM platform_delegation_grants WHERE store_id = ? LIMIT 1 FOR UPDATE", 1],
  ["subscription-proposal", "SELECT id FROM platform_subscription_proposals WHERE store_id = ? OR subscription_id IN (SELECT id FROM subscriptions WHERE store_id = ?) LIMIT 1 FOR UPDATE", 2],
  ["ticket-audit", "SELECT a.id FROM platform_delegation_audit a INNER JOIN support_tickets t ON t.id = a.target_id WHERE t.store_id = ? LIMIT 1 FOR UPDATE", 1],
  ["scope-audit", "SELECT id FROM platform_delegation_audit WHERE target_id = ? OR target_id IN (SELECT id FROM subscriptions WHERE store_id = ?) OR (JSON_VALID(scope) AND (JSON_UNQUOTE(JSON_EXTRACT(scope, '$.storeId')) = ? OR JSON_UNQUOTE(scope) = ?)) LIMIT 1 FOR UPDATE", 4],
  ["agent-lock", "SELECT id FROM agents WHERE id IN (SELECT agent_id FROM agent_commissions WHERE store_id = ?) ORDER BY id FOR UPDATE", 1],
  ["allocation", "SELECT a.id FROM platform_settlement_allocations a INNER JOIN agent_commissions c ON c.id = a.commission_id WHERE c.store_id = ? LIMIT 1 FOR UPDATE", 1],
  ["accounts", "SELECT openId FROM users WHERE store_id = ? ORDER BY openId FOR UPDATE", 1],
  ["user-request", "SELECT id FROM renewal_requests WHERE owner_actor_id = ? LIMIT 1 FOR UPDATE", 1],
  ["user-request-event", "SELECT id FROM renewal_request_events WHERE actor_id = ? AND actor_role IN ('owner','admin') LIMIT 1 FOR UPDATE", 1],
  ["user-grant", "SELECT id FROM platform_delegation_grants WHERE delegate_id = ? OR granted_by = ? LIMIT 1 FOR UPDATE", 2],
  ["user-audit", "SELECT id FROM platform_delegation_audit WHERE actor_id = ? OR target_id = ? LIMIT 1 FOR UPDATE", 2],
  ["user-subscription-proposal", "SELECT id FROM platform_subscription_proposals WHERE actor_id = ? LIMIT 1 FOR UPDATE", 1],
  ["user-settlement", "SELECT id FROM platform_settlements WHERE actor_id = ? LIMIT 1 FOR UPDATE", 1],
  ["user-plan-proposal", "SELECT id FROM platform_plan_proposals WHERE created_by = ? OR approved_by = ? LIMIT 1 FOR UPDATE", 2],
  ["user-plan-decision", "SELECT id FROM platform_plan_decisions WHERE actor_id = ? LIMIT 1 FOR UPDATE", 1],
  ["platform-accounts", "SELECT openId, role, is_active, store_id FROM users WHERE role = 'admin' OR store_id = ? ORDER BY openId FOR UPDATE", 1],
] as const;
const seedRetentionSchema = () => {
  metadata = retainedTables.flatMap(table => {
    const config = getTableConfig(table);
    return config.columns.map(column => ({ name: config.name, columnName: column.name }));
  });
};
const caller = () => superAdminRouter.createCaller(context as any);
const seed = (...ids: string[]) => { for (const id of ids) rows.set(id, plannedTables()); };
const committedTargets = () => attempts.filter((attempt) => attempt.committed).map((attempt) => attempt.target);
const invalidatedTargets = () => mocks.invalidate.mock.calls.map(([key]) => key);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  rows = new Map(); audits = []; attempts = []; externalAudits = []; softTargets = [];
  metadata = []; retainedRows = new Map(); inactiveStores = new Set(); accounts = new Map();
  executeFailures = new Set(); auditFailures = new Set(); commitFailures = new Set(); softFailures = new Set();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  mocks.clearPrincipalCache.mockResolvedValue(undefined);
  mocks.invalidate.mockResolvedValue(undefined);
  mocks.execute.mockRejectedValue(new Error("Unexpected nontransactional SQL"));
  mocks.select.mockImplementation(() => { throw new Error("Unexpected nontransactional SELECT"); });
  mocks.getDurable.mockRejectedValue(new Error("Unexpected session-cache lookup"));
  mocks.lock.mockImplementation(async (storeId: string, tx: any) => {
    const attempt: Attempt = tx.attempt;
    attempt.target = storeId;
    attempt.events.push("lock");
  });
  mocks.transaction.mockImplementation(async (callback: any) => {
    const stagedRows = new Map([...rows].map(([id, tables]) => [id, [...tables]]));
    const attempt: Attempt = { events: [], queries: [], reads: [], audits: [], committed: false, rolledBack: false };
    attempts.push(attempt);
    const tx = {
      attempt,
      execute: vi.fn(async (query: any) => {
        const rendered = dialect.sqlToQuery(query);
        expect(attempt.events[0]).toBe("lock");
        if (rendered.sql === metadataSql) {
          expect(rendered.params).toEqual(metadataTables.map(table => getTableConfig(table).name));
          attempt.reads.push(rendered); attempt.events.push("retention:schema");
          return [metadata.map(row => ({ ...row })), []];
        }
        if (rendered.sql.startsWith("SELECT")) expect(attempt.queries).toEqual([]);
        const read = retentionReads.find(([, sql]) => sql === rendered.sql);
        if (read) {
          const [name, , count] = read;
          const target = name.startsWith("user-") ? rendered.params[0] as string : attempt.target!;
          if (name.startsWith("user-")) expect(accounts.get(attempt.target!) || []).toContain(target);
          expect(rendered.params).toEqual(Array(count).fill(target));
          attempt.reads.push(rendered); attempt.events.push(`retention:${name}`);
          if (name === "store") return [stagedRows.has(target) ? [{ id: target, is_active: inactiveStores.has(target) ? 0 : 1 }] : [], []];
          if (name === "accounts") return [(accounts.get(target) || []).map(openId => ({ openId })), []];
          return [(retainedRows.get(`${name}:${target}`) || []).map(row => ({ ...row })), []];
        }
        const match = /^DELETE FROM `([^`]+)`/.exec(rendered.sql);
        if (!match) throw new Error(`Unexpected transactional SQL: ${rendered.sql}`);
        attempt.queries.push(rendered);
        const target = rendered.params[0] as string;
        expect(rendered.params).toEqual([attempt.target]);
        const table = match[1];
        attempt.events.push(`delete:${table}`);
        if (executeFailures.has(target) && attempt.queries.length === 5) throw new Error("Synthetic execute failure");
        const tables = stagedRows.get(target) || [];
        const affectedRows = tables.includes(table) ? 1 : 0;
        stagedRows.set(target, tables.filter((name) => name !== table));
        return [{ affectedRows }];
      }),
      insert: vi.fn(() => ({ values: vi.fn(async (audit: Audit) => {
        attempt.events.push("audit");
        if (auditFailures.has(audit.resourceId)) throw new Error("Synthetic audit failure");
        attempt.audits.push(audit);
      }) })),
    };
    try {
      const result = await callback(tx);
      if (commitFailures.has(attempt.target!)) throw new Error("Synthetic commit failure");
      rows = stagedRows;
      audits.push(...attempt.audits);
      attempt.events.push("commit");
      attempt.committed = true;
      return result;
    } catch (error) {
      attempt.events.push("rollback");
      attempt.rolledBack = true;
      throw error;
    }
  });
  mocks.insert.mockImplementation(() => ({ values: vi.fn(async (audit: Audit) => {
    if (auditFailures.has(audit.resourceId)) throw new Error("Synthetic external audit failure");
    externalAudits.push(audit);
  }) }));
  mocks.update.mockImplementation(() => ({ set: vi.fn(() => ({ where: vi.fn(async (condition: any) => {
    const target = dialect.sqlToQuery(condition).params[0] as string;
    if (softFailures.has(target)) throw new Error("Synthetic soft update failure");
    softTargets.push(target);
    return [{ affectedRows: 1 }];
  }) })) }));
});

afterEach(() => vi.unstubAllEnvs());

function expectSuccessAudit(audit: Audit, target: string) {
  expect(audit).toMatchObject({
    storeId: "system", resourceId: target, action: "store_permanently_deleted",
    userId: context.user.userId,
  });
  expect(JSON.parse(audit.details)).toMatchObject({ deletedBy: context.user.name, hardDelete: true });
}
function expectCompleteAttempt(attempt: Attempt, target: string) {
  expect(attempt.target).toBe(target);
  expect(attempt.events).toEqual(["lock", "retention:schema", ...plannedTables().map((table) => `delete:${table}`), "audit", "commit"]);
  expect(attempt.reads).toHaveLength(1);
  expect(attempt.reads[0].sql).toBe(metadataSql);
  expect(attempt.reads[0].params).toEqual(metadataTables.map(table => getTableConfig(table).name));
  expect(attempt.queries).toHaveLength(STORE_DELETE_PLAN.length);
  for (const query of attempt.queries) {
    expect(query.params).toEqual([target]);
    expect(query.sql).toMatch(/^DELETE FROM .* WHERE /);
  }
  expect(attempt.audits).toHaveLength(1);
  expectSuccessAudit(attempt.audits[0], target);
}

describe("TEN-09/TEN-10 synthetic hard-delete callers", () => {
  it("single and one-element bulk have identical graph, lock, transaction and per-store success audit", async () => {
    seed("store-single", "store-bulk", "store-untouched");
    await expect(caller().deleteStore({ storeId: "store-single", hardDelete: true })).resolves.toEqual({ success: true });
    await expect(caller().bulkDeleteStores({ storeIds: ["store-bulk"], hardDelete: true }))
      .resolves.toEqual({ success: true, deletedCount: 1, failedStoreIds: [] });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.lock).toHaveBeenCalledTimes(2);
    expectCompleteAttempt(attempts[0], "store-single");
    expectCompleteAttempt(attempts[1], "store-bulk");
    expect(rows.get("store-single")).toEqual([]);
    expect(rows.get("store-bulk")).toEqual([]);
    expect(rows.get("store-untouched")).toEqual(plannedTables());
    expect(audits).toHaveLength(2);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(invalidatedTargets()).toEqual(["sub:store-single", "sub:store-bulk"]);
  });

  it("single execute failure rolls back all staged rows and publishes no success audit or invalidation", async () => {
    seed("store-fail", "store-untouched"); executeFailures.add("store-fail");
    await expect(caller().deleteStore({ storeId: "store-fail", hardDelete: true })).rejects.toThrow("Synthetic execute failure");
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(attempts[0].queries).toHaveLength(5);
    expect(attempts[0].rolledBack).toBe(true);
    expect(rows.get("store-fail")).toEqual(plannedTables());
    expect(rows.get("store-untouched")).toEqual(plannedTables());
    expect(audits).toEqual([]); expect(externalAudits).toEqual([]);
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it("bulk execute failure rolls back only that store and later stores continue in separate transactions", async () => {
    seed("store-first", "store-fail", "store-later", "store-untouched"); executeFailures.add("store-fail");
    await expect(caller().bulkDeleteStores({ storeIds: ["store-first", "store-fail", "store-later"], hardDelete: true }))
      .resolves.toEqual({ success: true, deletedCount: 2, failedStoreIds: ["store-fail"] });
    expect(mocks.transaction).toHaveBeenCalledTimes(3);
    expect(mocks.lock).toHaveBeenCalledTimes(3);
    expect(committedTargets()).toEqual(["store-first", "store-later"]);
    expect(attempts[1].rolledBack).toBe(true);
    expect(attempts[1].queries).toHaveLength(5);
    expect(rows.get("store-fail")).toEqual(plannedTables());
    expect(rows.get("store-untouched")).toEqual(plannedTables());
    expect(rows.get("store-first")).toEqual([]); expect(rows.get("store-later")).toEqual([]);
    expect(audits.map((audit) => audit.resourceId)).toEqual(["store-first", "store-later"]);
    expect(externalAudits).toEqual([]);
    expect(invalidatedTargets()).toEqual(["sub:store-first", "sub:store-later"]);
  });

  it("all-failed bulk emits no successful deletion audit or invalidation", async () => {
    seed("store-fail-A", "store-fail-B"); executeFailures = new Set(["store-fail-A", "store-fail-B"]);
    await expect(caller().bulkDeleteStores({ storeIds: ["store-fail-A", "store-fail-B"], hardDelete: true }))
      .resolves.toEqual({ success: true, deletedCount: 0, failedStoreIds: ["store-fail-A", "store-fail-B"] });
    for (const attempt of attempts) {
      expect(attempt.queries).toHaveLength(5);
      expect(attempt.events).toEqual(["lock", "retention:schema", ...plannedTables().slice(0, 5).map(table => `delete:${table}`), "rollback"]);
      expect(rows.get(attempt.target!)).toEqual(plannedTables());
    }
    expect(attempts.every((attempt) => attempt.rolledBack)).toBe(true);
    expect(audits).toEqual([]); expect(externalAudits).toEqual([]);
    expect(mocks.insert).not.toHaveBeenCalled(); expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it("single audit failure is inside the transaction and rolls deletion back", async () => {
    seed("store-audit-fail"); auditFailures.add("store-audit-fail");
    await expect(caller().deleteStore({ storeId: "store-audit-fail", hardDelete: true })).rejects.toThrow("Synthetic audit failure");
    expect(attempts[0].queries).toHaveLength(STORE_DELETE_PLAN.length);
    expect(attempts[0].events.slice(-2)).toEqual(["audit", "rollback"]);
    expect(rows.get("store-audit-fail")).toEqual(plannedTables());
    expect(audits).toEqual([]); expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it("bulk audit failure does not inflate counts or stop later stores", async () => {
    seed("store-audit-fail", "store-later"); auditFailures.add("store-audit-fail");
    await expect(caller().bulkDeleteStores({ storeIds: ["store-audit-fail", "store-later"], hardDelete: true }))
      .resolves.toEqual({ success: true, deletedCount: 1, failedStoreIds: ["store-audit-fail"] });
    expect(rows.get("store-audit-fail")).toEqual(plannedTables());
    expect(committedTargets()).toEqual(["store-later"]);
    expect(audits.map((audit) => audit.resourceId)).toEqual(["store-later"]);
    expect(invalidatedTargets()).toEqual(["sub:store-later"]);
  });

  it("commit failure publishes neither deletion nor staged success audit and later bulk stores continue", async () => {
    seed("store-commit-fail", "store-later"); commitFailures.add("store-commit-fail");
    await expect(caller().bulkDeleteStores({ storeIds: ["store-commit-fail", "store-later"], hardDelete: true }))
      .resolves.toEqual({ success: true, deletedCount: 1, failedStoreIds: ["store-commit-fail"] });
    expect(rows.get("store-commit-fail")).toEqual(plannedTables());
    expect(audits.map((audit) => audit.resourceId)).toEqual(["store-later"]);
    expect(invalidatedTargets()).toEqual(["sub:store-later"]);
  });

  it("bulk deduplicates successes and failures before transactions, counts, audits and invalidation", async () => {
    seed("store-good", "store-fail"); executeFailures.add("store-fail");
    await expect(caller().bulkDeleteStores({ storeIds: ["store-good", "store-good", "store-fail", "store-fail"], hardDelete: true }))
      .resolves.toEqual({ success: true, deletedCount: 1, failedStoreIds: ["store-fail"] });
    expect(mocks.transaction).toHaveBeenCalledTimes(2); expect(mocks.lock).toHaveBeenCalledTimes(2);
    expect(audits.map((audit) => audit.resourceId)).toEqual(["store-good"]);
    expect(invalidatedTargets()).toEqual(["sub:store-good"]);
  });

  it("single binds a hostile synthetic store value only as a parameter and leaves other tenants intact", async () => {
    const target = "synthetic-' OR 1=1; --"; seed(target, "store-untouched");
    await caller().deleteStore({ storeId: target, hardDelete: true });
    expectCompleteAttempt(attempts[0], target);
    expect(attempts[0].queries.every((query) => !query.sql.includes(target))).toBe(true);
    expect(rows.get("store-untouched")).toEqual(plannedTables());
  });

  it.each(["subscription", "principal"] as const)("single %s cache failure after commit is not reported as deletion failure", async (cache) => {
    seed("store-good");
    (cache === "subscription" ? mocks.invalidate : mocks.clearPrincipalCache).mockRejectedValue(new Error("Synthetic cache failure"));
    await expect(caller().deleteStore({ storeId: "store-good", hardDelete: true })).resolves.toEqual({ success: true });
    expect(committedTargets()).toEqual(["store-good"]);
    expect(rows.get("store-good")).toEqual([]); expect(audits).toHaveLength(1);
  });

  it.each(["subscription", "principal"] as const)("bulk %s cache failure after commit preserves truthful counts and tries later targets", async (cache) => {
    seed("store-A", "store-B");
    (cache === "subscription" ? mocks.invalidate : mocks.clearPrincipalCache).mockRejectedValueOnce(new Error("Synthetic cache failure"));
    await expect(caller().bulkDeleteStores({ storeIds: ["store-A", "store-B"], hardDelete: true }))
      .resolves.toEqual({ success: true, deletedCount: 2, failedStoreIds: [] });
    expect(committedTargets()).toEqual(["store-A", "store-B"]);
    expect(invalidatedTargets()).toEqual(["sub:store-A", "sub:store-B"]);
    expect(audits).toHaveLength(2);
  });
});

function expectRetentionDenied(attempt: Attempt, target: string, reads: readonly string[]) {
  expect(attempt.target).toBe(target);
  expect(attempt.events).toEqual(["lock", ...reads.map(name => `retention:${name}`), "rollback"]);
  expect(attempt.queries).toEqual([]);
  expect(attempt.reads).toHaveLength(reads.length);
  expect(attempt.audits).toEqual([]);
  expect(attempt.rolledBack).toBe(true); expect(attempt.committed).toBe(false);
  expect(rows.get(target)).toEqual(plannedTables());
  expect(mocks.execute).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled();
}

describe("TEN-09/TEN-10 caller retention guards (real guard, modeled transactional SQL)", () => {
  it("retains saved customer profiles even with directory flag OFF, before any destructive statement", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0");
    seed("store-profile", "store-untouched");
    const config = getTableConfig(schema.storeCustomers);
    metadata = config.columns.map(column => ({ name: config.name, columnName: column.name }));
    retainedRows.set("customer-profile:store-profile", [{ id: "profile-a" }]);
    await expect(caller().deleteStore({ storeId: "store-profile", hardDelete: true })).rejects.toMatchObject({ code: "CONFLICT" });
    expectRetentionDenied(attempts[0], "store-profile", ["schema", "store", "subscription", "customer-profile"]);
    expect(rows.get("store-untouched")).toEqual(plannedTables());
  });
  it.each(["partial tables", "missing column", "enabled absent schema"] as const)("denies %s before any DELETE, audit or cache publication", async (mode) => {
    seed("store-protected", "store-untouched");
    if (mode === "partial tables") metadata = [{ name: "renewal_requests", columnName: "id" }];
    if (mode === "missing column") {
      seedRetentionSchema();
      metadata = metadata.filter(row => !(row.name === "platform_delegation_audit" && row.columnName === "scope"));
    }
    if (mode === "enabled absent schema") vi.stubEnv("XM_VERSIONED_PLAN_APPROVAL_V2", "1");
    await expect(caller().deleteStore({ storeId: "store-protected", hardDelete: true }))
      .rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("RETENTION_SCHEMA_INCOMPLETE") });
    expect(mocks.transaction).toHaveBeenCalledTimes(1); expect(mocks.lock).toHaveBeenCalledTimes(1);
    expectRetentionDenied(attempts[0], "store-protected", ["schema"]);
    expect(rows.get("store-untouched")).toEqual(plannedTables());
    expect(audits).toEqual([]); expect(externalAudits).toEqual([]);
    expect(mocks.invalidate).not.toHaveBeenCalled(); expect(mocks.clearPrincipalCache).not.toHaveBeenCalled();
  });

  const storeReads = ["schema", "store", "subscription", "request", "request-event", "grant", "subscription-proposal", "ticket-audit", "scope-audit", "agent-lock", "allocation", "accounts"];
  const userReads = ["user-request", "user-request-event", "user-grant", "user-audit", "user-subscription-proposal", "user-settlement", "user-plan-proposal", "user-plan-decision"];

  it("complete optional schema without references allows deletion with every retention lock/check before the exact graph", async () => {
    seedRetentionSchema(); seed("store-clean", "store-untouched");
    accounts.set("store-clean", ["clean-actor"]);
    await expect(caller().deleteStore({ storeId: "store-clean", hardDelete: true })).resolves.toEqual({ success: true });
    expect(mocks.transaction).toHaveBeenCalledTimes(1); expect(mocks.lock).toHaveBeenCalledTimes(1);
    const attempt = attempts[0];
    expect(attempt.events).toEqual(["lock", ...[...storeReads, ...userReads].map(name => `retention:${name}`),
      ...plannedTables().map(table => `delete:${table}`), "audit", "commit"]);
    expect(attempt.reads).toHaveLength(storeReads.length + userReads.length);
    expect(attempt.queries).toHaveLength(STORE_DELETE_PLAN.length);
    expect(attempt.queries.map(query => /^DELETE FROM `([^`]+)`/.exec(query.sql)![1])).toEqual(plannedTables());
    for (const query of attempt.queries) expect(query.params).toEqual(["store-clean"]);
    expect(attempt.audits).toHaveLength(1); expectSuccessAudit(attempt.audits[0], "store-clean");
    expect(committedTargets()).toEqual(["store-clean"]);
    expect(rows.get("store-clean")).toEqual([]); expect(rows.get("store-untouched")).toEqual(plannedTables());
    expect(invalidatedTargets()).toEqual(["sub:store-clean"]);
    expect(mocks.execute).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled();
  });

  it.each([
    ["frozen store", "store", "RETAINED_FROZEN_STORE"],
    ["suspended subscription", "subscription", "RETAINED_REFERENCE"],
    ["closed request history", "request", "RETAINED_REFERENCE"],
    ["revoked delegation", "grant", "RETAINED_REFERENCE"],
    ["security scope receipt", "scope-audit", "RETAINED_REFERENCE"],
    ["commission allocation", "allocation", "RETAINED_REFERENCE"],
    ["account plan decision", "user-plan-decision", "RETAINED_REFERENCE"],
  ] as const)("denies %s with optional features OFF and publishes no deletion success", async (label, read, reason) => {
    seedRetentionSchema(); seed("store-protected", "store-untouched");
    for (const flag of ["MILON_RENEWAL_REQUESTS", "PLATFORM_DELEGATION_ENABLED", "XM_ATOMIC_SETTLEMENTS_V2", "XM_VERSIONED_PLAN_APPROVAL_V2"]) {
      expect(process.env[flag]).not.toBe("1");
    }
    if (read === "store") inactiveStores.add("store-protected");
    else {
      const actor = read.startsWith("user-") ? "retained-actor" : "store-protected";
      if (read.startsWith("user-")) accounts.set("store-protected", [actor]);
      retainedRows.set(`${read}:${actor}`, [{ id: `retained-${read}`, status: label }]);
    }
    const before = JSON.stringify([...retainedRows]);
    await expect(caller().deleteStore({ storeId: "store-protected", hardDelete: true }))
      .rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining(reason) });
    expect(mocks.transaction).toHaveBeenCalledTimes(1); expect(mocks.lock).toHaveBeenCalledTimes(1);
    const expectedReads = read.startsWith("user-") ? [...storeReads, ...userReads.slice(0, userReads.indexOf(read) + 1)]
      : storeReads.slice(0, storeReads.indexOf(read) + 1);
    expectRetentionDenied(attempts[0], "store-protected", expectedReads);
    expect(JSON.stringify([...retainedRows])).toBe(before);
    expect(rows.get("store-untouched")).toEqual(plannedTables());
    expect(audits).toEqual([]); expect(externalAudits).toEqual([]);
    expect(mocks.invalidate).not.toHaveBeenCalled(); expect(mocks.clearPrincipalCache).not.toHaveBeenCalled();
  });

  it("bulk retained terminal history rolls back only the denied store and later clean stores retain truthful audit/count/cache semantics", async () => {
    seedRetentionSchema(); seed("store-protected", "store-clean", "store-untouched");
    retainedRows.set("request:store-protected", [{ id: "closed-request", status: "closed" }]);
    const before = JSON.stringify([...retainedRows]);
    await expect(caller().bulkDeleteStores({ storeIds: ["store-protected", "store-clean"], hardDelete: true }))
      .resolves.toEqual({ success: true, deletedCount: 1, failedStoreIds: ["store-protected"] });
    expect(mocks.transaction).toHaveBeenCalledTimes(2); expect(mocks.lock).toHaveBeenCalledTimes(2);
    expectRetentionDenied(attempts[0], "store-protected", storeReads.slice(0, 4));
    expect(attempts[1].events).toEqual(["lock", ...storeReads.map(name => `retention:${name}`),
      ...plannedTables().map(table => `delete:${table}`), "audit", "commit"]);
    expect(attempts[1].queries).toHaveLength(STORE_DELETE_PLAN.length);
    expect(committedTargets()).toEqual(["store-clean"]);
    expect(rows.get("store-clean")).toEqual([]); expect(rows.get("store-untouched")).toEqual(plannedTables());
    expect(JSON.stringify([...retainedRows])).toBe(before);
    expect(audits).toHaveLength(1); expectSuccessAudit(audits[0], "store-clean");
    expect(externalAudits).toEqual([]); expect(invalidatedTargets()).toEqual(["sub:store-clean"]);
  });

  it("account guard ON still denies deleting the last active platform admin after the retention metadata check", async () => {
    seed("store-last-admin"); vi.stubEnv("PLATFORM_ACCOUNT_GUARDS_ENABLED", "1");
    vi.stubEnv("JWT_SECRET", "synthetic-hard-delete-session-secret-only");
    const password = "synthetic-persisted-credential";
    const user = { ...context.user, userId: "last-admin", storeId: "store-last-admin", credentialVersion: credentialVersion(password) };
    mocks.getDurable.mockImplementation(async (key: string) => {
      expect(key).toBe("session:not-before:user:last-admin");
      return null;
    });
    mocks.select.mockImplementation((fields: any) => {
      expect(fields).toEqual({ userId: schema.users.openId, storeId: schema.users.storeId, role: schema.users.role,
        name: schema.users.displayName, username: schema.users.username, userActive: schema.users.isActive,
        password: schema.users.password, storeActive: schema.stores.isActive });
      return { from: (table: any) => {
        expect(table).toBe(schema.users);
        return { leftJoin: (store: any, join: any) => {
          expect(store).toBe(schema.stores);
          expect(dialect.sqlToQuery(join).sql).toBe("`stores`.`id` = `users`.`store_id`");
          return { where: (condition: any) => {
            expect(dialect.sqlToQuery(condition)).toMatchObject({ sql: "`users`.`openId` = ?", params: ["last-admin"] });
            return { limit: async (limit: number) => {
              expect(limit).toBe(1);
              return [{ ...user, username: "synthetic-admin", userActive: true, storeActive: true, password }];
            } };
          } };
        } };
      } };
    });
    retainedRows.set("platform-accounts:store-last-admin", [{ openId: "last-admin", role: "admin", is_active: 1, store_id: "store-last-admin" }]);
    await expect(superAdminRouter.createCaller({ ...context, user } as any).deleteStore({ storeId: "store-last-admin", hardDelete: true }))
      .rejects.toMatchObject({ code: "FORBIDDEN", message: "LAST_ACTIVE_PLATFORM_ADMIN" });
    expect(mocks.getDurable).toHaveBeenCalledTimes(1); expect(mocks.select).toHaveBeenCalledTimes(1);
    expect(mocks.transaction).toHaveBeenCalledTimes(1); expect(mocks.lock).toHaveBeenCalledTimes(1);
    expectRetentionDenied(attempts[0], "store-last-admin", ["schema", "platform-accounts"]);
    expect(audits).toEqual([]); expect(externalAudits).toEqual([]);
    expect(mocks.invalidate).not.toHaveBeenCalled(); expect(mocks.clearPrincipalCache).not.toHaveBeenCalled();
  });
});

describe("TEN-09/TEN-10 soft-delete compatibility and audit truthfulness", () => {
  it("single soft deletion remains deactivation with best-effort system audit and no hard-delete transaction", async () => {
    await expect(caller().deleteStore({ storeId: "store-soft" })).resolves.toEqual({ success: true });
    expect(softTargets).toEqual(["store-soft"]);
    expect(mocks.transaction).not.toHaveBeenCalled(); expect(mocks.execute).not.toHaveBeenCalled();
    expect(externalAudits[0]).toMatchObject({ storeId: "system", action: "store_deactivated", resourceId: "store-soft" });
    expect(invalidatedTargets()).toEqual(["sub:store-soft"]);
  });

  it("soft bulk aggregate lists only successful distinct stores and keeps update failures isolated", async () => {
    softFailures.add("store-soft-fail");
    await expect(caller().bulkDeleteStores({ storeIds: ["store-soft-good", "store-soft-good", "store-soft-fail"] }))
      .resolves.toEqual({ success: true, deletedCount: 1, failedStoreIds: ["store-soft-fail"] });
    expect(mocks.transaction).not.toHaveBeenCalled(); expect(softTargets).toEqual(["store-soft-good"]);
    expect(externalAudits).toHaveLength(1);
    expect(externalAudits[0]).toMatchObject({ action: "stores_bulk_deactivated", resourceId: "store-soft-good" });
    expect(JSON.parse(externalAudits[0].details)).toMatchObject({ count: 1, hardDelete: false });
    expect(invalidatedTargets()).toEqual(["sub:store-soft-good"]);
  });

  it("all-failed soft bulk writes no success audit", async () => {
    softFailures.add("store-soft-fail");
    await expect(caller().bulkDeleteStores({ storeIds: ["store-soft-fail"] }))
      .resolves.toEqual({ success: true, deletedCount: 0, failedStoreIds: ["store-soft-fail"] });
    expect(externalAudits).toEqual([]); expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it("soft audit failure remains best effort after successful deactivation", async () => {
    auditFailures.add("store-soft");
    await expect(caller().deleteStore({ storeId: "store-soft" })).resolves.toEqual({ success: true });
    await expect(caller().bulkDeleteStores({ storeIds: ["store-soft"] }))
      .resolves.toEqual({ success: true, deletedCount: 1, failedStoreIds: [] });
    expect(softTargets).toEqual(["store-soft", "store-soft"]);
    expect(externalAudits).toEqual([]);
  });
});
