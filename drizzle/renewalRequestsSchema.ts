import { sql } from "drizzle-orm";
import { check, index, int, mysqlEnum, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/** SOURCE ONLY: deployment requires separately reviewed DDL; this module never applies it. */
export const renewalRequests = mysqlTable("renewal_requests", {
  id: varchar("id", { length: 64 }).primaryKey(),
  reference: varchar("reference", { length: 40 }).notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  ownerActorId: varchar("owner_actor_id", { length: 64 }).notNull(),
  purpose: mysqlEnum("purpose", ["access"]).notNull().default("access"),
  kind: mysqlEnum("kind", ["activation", "renewal", "access"]).notNull(),
  status: mysqlEnum("status", ["received", "review", "needs_owner", "activated", "closed"]).notNull(),
  // MySQL permits multiple NULLs in a unique index; exactly one open slot is possible.
  openSlot: int("open_slot"),
  assigneeAgentId: varchar("assignee_agent_id", { length: 64 }),
  originSubscriptionId: varchar("origin_subscription_id", { length: 64 }).notNull(),
  originFingerprint: varchar("origin_fingerprint", { length: 64 }).notNull(),
  version: int("version").notNull().default(1),
  publicReason: text("public_reason"),
  ownerMessage: text("owner_message"),
  lastAction: varchar("last_action", { length: 40 }).notNull(),
  subscriptionId: varchar("subscription_id", { length: 64 }),
  commissionId: varchar("commission_id", { length: 64 }),
  endDate: timestamp("end_date", { fsp: 3 }),
  createdAt: timestamp("created_at", { fsp: 3 }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { fsp: 3 }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { fsp: 3 }),
}, (t) => [
  uniqueIndex("renewal_reference_uq").on(t.reference),
  uniqueIndex("renewal_one_open_uq").on(t.storeId, t.purpose, t.openSlot),
  index("renewal_owner_latest_idx").on(t.storeId, t.ownerActorId, t.createdAt, t.id),
  index("renewal_admin_queue_idx").on(t.status, t.createdAt, t.id),
  index("renewal_admin_period_idx").on(t.createdAt, t.id),
  index("renewal_agent_queue_idx").on(t.assigneeAgentId, t.status, t.createdAt, t.id),
  index("renewal_agent_period_idx").on(t.assigneeAgentId, t.createdAt, t.id),
  check("renewal_open_state_ck", sql`(
    (${t.status} in ('received','review','needs_owner') and ${t.openSlot} is not null and ${t.openSlot} = 1 and ${t.closedAt} is null)
    or (${t.status} in ('activated','closed') and ${t.openSlot} is null and ${t.closedAt} is not null)
  )`),
  check("renewal_version_ck", sql`${t.version} >= 1`),
  check("renewal_activated_evidence_ck", sql`${t.status} <> 'activated' or (${t.subscriptionId} is not null and ${t.endDate} is not null)`),
]);

/** Append-only audit/command ledger except finalizing an uncommitted execution claim.
 * Internal reasons, actor identities and effect IDs are NEVER included in owner/operator DTOs.
 * A command key is SHA-256(role, stable actor ID, supplied key); no plaintext retry secrets.
 */
export const renewalRequestEvents = mysqlTable("renewal_request_events", {
  id: varchar("id", { length: 64 }).primaryKey(),
  requestId: varchar("request_id", { length: 64 }).notNull().references(() => renewalRequests.id),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  operation: varchar("operation", { length: 24 }).notNull(),
  commandKeyHash: varchar("command_key_hash", { length: 64 }),
  fingerprint: varchar("fingerprint", { length: 64 }),
  actorRole: mysqlEnum("actor_role", ["owner", "admin", "agent", "system"]).notNull(),
  actorId: varchar("actor_id", { length: 64 }).notNull(),
  action: varchar("action", { length: 40 }).notNull(),
  fromStatus: mysqlEnum("from_status", ["received", "review", "needs_owner", "activated", "closed"]),
  toStatus: mysqlEnum("to_status", ["received", "review", "needs_owner", "activated", "closed"]).notNull(),
  fromVersion: int("from_version"),
  toVersion: int("to_version").notNull(),
  fromAssigneeAgentId: varchar("from_assignee_agent_id", { length: 64 }),
  toAssigneeAgentId: varchar("to_assignee_agent_id", { length: 64 }),
  publicReason: text("public_reason"),
  internalReason: text("internal_reason"),
  ownerMessage: text("owner_message"),
  outcome: mysqlEnum("outcome", ["recorded", "claimed", "succeeded"]).notNull().default("recorded"),
  // Claimed before finance writes, finalized with verified readback in the SAME transaction.
  executionSlot: int("execution_slot"),
  effectId: varchar("effect_id", { length: 64 }),
  subscriptionId: varchar("subscription_id", { length: 64 }),
  commissionId: varchar("commission_id", { length: 64 }),
  startDate: timestamp("start_date", { fsp: 3 }),
  endDate: timestamp("end_date", { fsp: 3 }),
  createdAt: timestamp("created_at", { fsp: 3 }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("renewal_command_uq").on(t.storeId, t.operation, t.commandKeyHash),
  uniqueIndex("renewal_one_execution_uq").on(t.requestId, t.executionSlot),
  uniqueIndex("renewal_effect_uq").on(t.effectId),
  index("renewal_history_idx").on(t.requestId, t.createdAt, t.id),
  check("renewal_command_fingerprint_ck", sql`(${t.commandKeyHash} is null and ${t.fingerprint} is null) or (${t.commandKeyHash} is not null and ${t.fingerprint} is not null)`),
  check("renewal_execution_slot_ck", sql`(${t.outcome} = 'recorded' and ${t.executionSlot} is null) or (${t.outcome} in ('claimed','succeeded') and ${t.executionSlot} is not null and ${t.executionSlot} = 1)`),
  check("renewal_receipt_evidence_ck", sql`${t.outcome} <> 'succeeded' or (${t.effectId} is not null and ${t.subscriptionId} is not null and ${t.startDate} is not null and ${t.endDate} is not null and ${t.endDate} > ${t.startDate} and ${t.toStatus} = 'activated')`),
]);

export type RenewalRequestRow = typeof renewalRequests.$inferSelect;
export type RenewalRequestEventRow = typeof renewalRequestEvents.$inferSelect;
