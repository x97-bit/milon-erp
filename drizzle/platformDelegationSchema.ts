import { index, mysqlTable, text, timestamp, varchar } from "drizzle-orm/mysql-core";

/** Source-only optional schema. No migration or production identity is included. */
export const platformDelegationGrants = mysqlTable("platform_delegation_grants", {
  id: varchar("id", { length: 64 }).primaryKey(),
  delegateId: varchar("delegate_id", { length: 64 }).notNull(),
  template: varchar("template", { length: 32 }).notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  // For support, this is an explicit owner-assigned ticket, not a store-wide grant.
  ticketId: varchar("ticket_id", { length: 64 }),
  grantedBy: varchar("granted_by", { length: 64 }).notNull(),
  reason: text("reason").notNull(),
  expiresAt: timestamp("expires_at", { fsp: 3 }).notNull(),
  revokedAt: timestamp("revoked_at", { fsp: 3 }),
  createdAt: timestamp("created_at", { fsp: 3 }).notNull().defaultNow(),
}, t => [index("platform_delegate_scope_idx").on(t.delegateId, t.storeId, t.expiresAt)]);

export const platformDelegationAudit = mysqlTable("platform_delegation_audit", {
  id: varchar("id", { length: 64 }).primaryKey(),
  actorId: varchar("actor_id", { length: 64 }).notNull(),
  targetId: varchar("target_id", { length: 64 }).notNull(),
  grantId: varchar("grant_id", { length: 64 }),
  action: varchar("action", { length: 40 }).notNull(),
  reason: text("reason").notNull(),
  scope: text("scope").notNull(),
  createdAt: timestamp("created_at", { fsp: 3 }).notNull().defaultNow(),
}, t => [index("platform_delegation_audit_actor_idx").on(t.actorId, t.createdAt)]);

/** A draft only. There is deliberately no execute/approve/settle endpoint. */
export const platformSubscriptionProposals = mysqlTable("platform_subscription_proposals", {
  id: varchar("id", { length: 64 }).primaryKey(),
  grantId: varchar("grant_id", { length: 64 }).notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  subscriptionId: varchar("subscription_id", { length: 64 }).notNull(),
  proposedPlanId: varchar("proposed_plan_id", { length: 64 }).notNull(),
  actorId: varchar("actor_id", { length: 64 }).notNull(),
  reason: text("reason").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("proposed"),
  createdAt: timestamp("created_at", { fsp: 3 }).notNull().defaultNow(),
}, t => [index("platform_subscription_proposals_scope_idx").on(t.storeId, t.createdAt)]);
