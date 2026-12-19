import { TRPCError } from "@trpc/server";
import { eq, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { users } from "../drizzle/schema";
import * as requests from "../drizzle/renewalRequestsSchema";
import * as delegation from "../drizzle/platformDelegationSchema";
import * as finance from "../drizzle/platformFinanceSchema";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { assessPartyBackupShape, PARTY_BACKUP_TABLES, PARTY_DIRECTORY_BACKUP_TABLES, PARTY_VOUCHER_BACKUP_TABLES, PARTY_STORE_RETENTION } from "./backupPartyDirectory";

export type RetentionTx = { execute: (query: any) => Promise<any> };
const groups = [
  { flag: "MILON_CUSTOMER_DIRECTORY_ENABLED", tables: [storeCustomers] },
  { flag: "MILON_RENEWAL_REQUESTS", tables: [requests.renewalRequests, requests.renewalRequestEvents] },
  { flag: "PLATFORM_DELEGATION_ENABLED", tables: [delegation.platformDelegationGrants, delegation.platformDelegationAudit, delegation.platformSubscriptionProposals] },
  { flag: "XM_ATOMIC_SETTLEMENTS_V2", tables: [finance.platformFinanceAgentState, finance.platformSettlements, finance.platformSettlementAllocations] },
  { flag: "XM_VERSIONED_PLAN_APPROVAL_V2", tables: [finance.platformPlanVersions, finance.platformPlanProposals, finance.platformPlanDecisions] },
  // No new activation gate: genuinely absent prior schemas retain legacy behavior.
  { flag: "", tables: Object.values(PARTY_DIRECTORY_BACKUP_TABLES) },
  { flag: "", tables: Object.values(PARTY_VOUCHER_BACKUP_TABLES) },
] as const;
export const PROTECTED_STORE_RETENTION: Readonly<Record<string, string>> = {
  ...PARTY_STORE_RETENTION,
  store_customers: "Saved customer identities and immutable financial provenance fence destructive store teardown.",
  renewal_requests: "All request states, including closed/activated history; store/owner/assignment references fence teardown.",
  renewal_request_events: "Append-only request history and execution/security receipts; store and actor references fence teardown.",
  platform_finance_agent_state: "Retained agent financial marker; not store-owned, fences agent teardown.",
  platform_settlements: "Immutable settlement receipts; agent/actor references fence teardown.",
  platform_settlement_allocations: "Receipt allocations retain their commission evidence; referenced store commissions fence teardown.",
  platform_plan_versions: "Global approved-plan version marker; domain-independent of store teardown.",
  platform_plan_proposals: "Global plan drafts remain intact; creator/approver references fence account teardown.",
  platform_plan_decisions: "Global plan decisions remain intact; actor references fence account teardown.",
  platform_delegation_grants: "Active, expired and revoked security grants; store/delegate/grantor references fence teardown.",
  platform_delegation_audit: "Append-only security receipts; actor/target/grant references fence teardown.",
  platform_subscription_proposals: "Retained scoped drafts; store/subscription/actor/grant references fence teardown.",
};
const conflict = (message: string): never => { throw new TRPCError({ code: "CONFLICT", message }); };
const rows = (result: any): any[] => Array.isArray(result?.[0]) ? result[0] : result;

/** Uncached metadata inside the caller's transaction. OFF + genuinely absent groups is legacy.
 * Presence commits us to the entire declared schema, even OFF; never repair/drop retained tables.
 * Concurrent DDL is a release/maintenance gate, not a supported application operation.
 */
async function completeGroups(tx: RetentionTx): Promise<Set<string>> {
  const configs = groups.flatMap(group => group.tables.map(table => getTableConfig(table)));
  const names = configs.map(table => table.name);
  const present = rows(await tx.execute(sql`SELECT TABLE_NAME AS name, COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${sql.join(names.map(name => sql`${name}`), sql`, `)})`));
  const columns = new Map<string, Set<string>>();
  for (const row of present) { if (!columns.has(row.name)) columns.set(row.name, new Set()); columns.get(row.name)!.add(row.columnName); }
  for (const group of groups) {
    const tables = group.tables.map(table => getTableConfig(table));
    const count = tables.filter(table => columns.has(table.name)).length;
    if (!count && process.env[group.flag] !== "1") continue;
    if (count !== tables.length || tables.some(table => table.columns.some(column => !columns.get(table.name)?.has(column.name)))) {
      conflict("RETENTION_SCHEMA_INCOMPLETE: retain the complete approved snapshot; hard deletion is blocked.");
    }
  }
  try { assessPartyBackupShape([...columns.keys()], present.map((row: any) => ({ tableName: row.name, columnName: row.columnName }))); }
  catch { conflict("RETENTION_SCHEMA_INCOMPLETE: retain complete party evidence; hard deletion is blocked."); }
  return new Set(columns.keys());
}
async function refuseReference(tx: RetentionTx, query: any, reason: string) {
  if (rows(await tx.execute(query)).length) conflict(`RETAINED_REFERENCE: ${reason}; use deactivation, not destructive teardown.`);
}

/** Shared parent identity lock for retained-record writers. Caller keeps its domain parent locks.
 * A writer that waited behind successful deletion must fail rather than insert orphan evidence.
 */
export async function lockRetentionUser(tx: any, userId: string): Promise<void> {
  const found = await tx.select({ openId: users.openId }).from(users).where(eq(users.openId, userId)).limit(1).for("update");
  if (!found.length) throw new TRPCError({ code: "NOT_FOUND", message: "RETAINED_ACTOR_NOT_FOUND" });
}

async function userReferences(tx: RetentionTx, userId: string, present: Set<string>) {
  for (const name of Object.keys(PARTY_BACKUP_TABLES).filter(name => present.has(name))) {
    await refuseReference(tx, sql`SELECT store_id FROM ${sql.raw(`\`${name}\``)} WHERE user_id = ${userId} LIMIT 1 FOR UPDATE`, "retained party actor and preference ownership");
  }
  if (present.has("renewal_requests")) {
    await refuseReference(tx, sql`SELECT id FROM renewal_requests WHERE owner_actor_id = ${userId} LIMIT 1 FOR UPDATE`, "request owner history");
    await refuseReference(tx, sql`SELECT id FROM renewal_request_events WHERE actor_id = ${userId} AND actor_role IN ('owner','admin') LIMIT 1 FOR UPDATE`, "request actor receipts");
  }
  if (present.has("platform_delegation_grants")) {
    await refuseReference(tx, sql`SELECT id FROM platform_delegation_grants WHERE delegate_id = ${userId} OR granted_by = ${userId} LIMIT 1 FOR UPDATE`, "active or historical grants");
    await refuseReference(tx, sql`SELECT id FROM platform_delegation_audit WHERE actor_id = ${userId} OR target_id = ${userId} LIMIT 1 FOR UPDATE`, "security receipts");
    await refuseReference(tx, sql`SELECT id FROM platform_subscription_proposals WHERE actor_id = ${userId} LIMIT 1 FOR UPDATE`, "scoped subscription drafts");
  }
  if (present.has("platform_settlements")) await refuseReference(tx, sql`SELECT id FROM platform_settlements WHERE actor_id = ${userId} LIMIT 1 FOR UPDATE`, "settlement actor receipts");
  if (present.has("platform_plan_proposals")) {
    await refuseReference(tx, sql`SELECT id FROM platform_plan_proposals WHERE created_by = ${userId} OR approved_by = ${userId} LIMIT 1 FOR UPDATE`, "plan draft/approval history");
    await refuseReference(tx, sql`SELECT id FROM platform_plan_decisions WHERE actor_id = ${userId} LIMIT 1 FOR UPDATE`, "plan decision receipts");
  }
}

/** Run before any DELETE, after the existing store finance lock, in that SAME transaction. */
export async function assertStoreDeletionRetention(tx: RetentionTx, storeId: string): Promise<void> {
  const present = await completeGroups(tx);
  if (!present.size) return;
  const storeRows = rows(await tx.execute(sql`SELECT id, is_active FROM stores WHERE id = ${storeId} FOR UPDATE`));
  if (!storeRows.length) throw new TRPCError({ code: "NOT_FOUND", message: "STORE_NOT_FOUND" });
  if (!Boolean(storeRows[0].is_active)) conflict("RETAINED_FROZEN_STORE: use approved non-destructive recovery.");
  await refuseReference(tx, sql`SELECT id FROM subscriptions WHERE store_id = ${storeId} AND status IN ('frozen','suspended','cancelled') LIMIT 1 FOR UPDATE`, "frozen subscription");
  if (present.has("store_customers")) {
    await refuseReference(tx, sql`SELECT id FROM store_customers WHERE store_id = ${storeId} LIMIT 1 FOR UPDATE`, "saved customer identity and financial provenance");
  }
  for (const name of Object.keys(PARTY_BACKUP_TABLES).filter(name => present.has(name))) {
    await refuseReference(tx, sql`SELECT store_id FROM ${sql.raw(`\`${name}\``)} WHERE store_id = ${storeId} LIMIT 1 FOR UPDATE`, "retained party tenant/source and financial evidence");
  }
  if (present.has("renewal_requests")) {
    await refuseReference(tx, sql`SELECT id FROM renewal_requests WHERE store_id = ${storeId} LIMIT 1 FOR UPDATE`, "all request history, including terminal requests");
    await refuseReference(tx, sql`SELECT id FROM renewal_request_events WHERE store_id = ${storeId} LIMIT 1 FOR UPDATE`, "request receipts");
  }
  if (present.has("platform_delegation_grants")) {
    await refuseReference(tx, sql`SELECT id FROM platform_delegation_grants WHERE store_id = ${storeId} LIMIT 1 FOR UPDATE`, "active/revoked/expired scoped grants");
    await refuseReference(tx, sql`SELECT id FROM platform_subscription_proposals WHERE store_id = ${storeId} OR subscription_id IN (SELECT id FROM subscriptions WHERE store_id = ${storeId}) LIMIT 1 FOR UPDATE`, "scoped subscription drafts");
    await refuseReference(tx, sql`SELECT a.id FROM platform_delegation_audit a INNER JOIN support_tickets t ON t.id = a.target_id WHERE t.store_id = ${storeId} LIMIT 1 FOR UPDATE`, "ticket security receipts");
    await refuseReference(tx, sql`SELECT id FROM platform_delegation_audit WHERE target_id = ${storeId} OR target_id IN (SELECT id FROM subscriptions WHERE store_id = ${storeId}) OR (JSON_VALID(scope) AND (JSON_UNQUOTE(JSON_EXTRACT(scope, '$.storeId')) = ${storeId} OR JSON_UNQUOTE(scope) = ${storeId})) LIMIT 1 FOR UPDATE`, "retained security scope receipts");
  }
  if (present.has("platform_settlement_allocations")) {
    // Settlement writers already lock agent -> commission. Share that parent lock before
    // testing allocations so a concurrent settlement cannot publish after our empty check.
    await tx.execute(sql`SELECT id FROM agents WHERE id IN (SELECT agent_id FROM agent_commissions WHERE store_id = ${storeId}) ORDER BY id FOR UPDATE`);
    await refuseReference(tx, sql`SELECT a.id FROM platform_settlement_allocations a INNER JOIN agent_commissions c ON c.id = a.commission_id WHERE c.store_id = ${storeId} LIMIT 1 FOR UPDATE`, "settlement allocations and commission evidence");
  }
  const accounts = rows(await tx.execute(sql`SELECT openId FROM users WHERE store_id = ${storeId} ORDER BY openId FOR UPDATE`));
  for (const account of accounts) await userReferences(tx, account.openId, present);
}

/** Always transactional, including account-guard OFF. Store -> user -> retained references.
 * Locator is non-authoritative; reject a membership change after waiting for locks.
 */
export async function assertUserDeletionRetention(tx: RetentionTx, userId: string): Promise<void> {
  const present = await completeGroups(tx);
  if (!present.size) return;
  const located = rows(await tx.execute(sql`SELECT store_id FROM users WHERE openId = ${userId}`));
  if (!located.length) throw new TRPCError({ code: "NOT_FOUND", message: "ACCOUNT_NOT_FOUND" });
  await tx.execute(sql`SELECT id FROM stores WHERE id = ${located[0].store_id} FOR UPDATE`);
  const account = rows(await tx.execute(sql`SELECT openId, store_id FROM users WHERE openId = ${userId} FOR UPDATE`));
  if (!account.length || account[0].store_id !== located[0].store_id) conflict("RETENTION_ACCOUNT_CHANGED");
  await refuseReference(tx, sql`SELECT id FROM stores WHERE owner_open_id = ${userId} LIMIT 1 FOR UPDATE`, "store ownership");
  await userReferences(tx, userId, present);
}

/** No production agent hard-delete endpoint currently exists. This tests retained references,
 * not approval for a future endpoint: assignment-writer races need separate acceptance first.
 * Never cascade receipts or commissions.
 */
export async function assertAgentDeletionRetention(tx: RetentionTx, agentId: string): Promise<void> {
  const present = await completeGroups(tx);
  await tx.execute(sql`SELECT id FROM agents WHERE id = ${agentId} FOR UPDATE`);
  if (present.has("renewal_requests")) {
    await refuseReference(tx, sql`SELECT id FROM renewal_requests WHERE assignee_agent_id = ${agentId} LIMIT 1 FOR UPDATE`, "request assignment history");
    await refuseReference(tx, sql`SELECT id FROM renewal_request_events WHERE from_assignee_agent_id = ${agentId} OR to_assignee_agent_id = ${agentId} OR (actor_role = 'agent' AND actor_id = ${agentId}) LIMIT 1 FOR UPDATE`, "agent request receipts");
  }
  if (present.has("platform_settlements")) {
    await refuseReference(tx, sql`SELECT agent_id FROM platform_finance_agent_state WHERE agent_id = ${agentId} LIMIT 1 FOR UPDATE`, "financial marker");
    await refuseReference(tx, sql`SELECT id FROM platform_settlements WHERE agent_id = ${agentId} LIMIT 1 FOR UPDATE`, "settlement receipts");
    await refuseReference(tx, sql`SELECT a.id FROM platform_settlement_allocations a INNER JOIN agent_commissions c ON c.id = a.commission_id WHERE c.agent_id = ${agentId} LIMIT 1 FOR UPDATE`, "commission allocations");
  }
}
