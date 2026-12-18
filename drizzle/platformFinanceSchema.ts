import { mysqlTable, varchar, decimal, int, text, timestamp, index, uniqueIndex, foreignKey } from "drizzle-orm/mysql-core";

// Source-only. Activation and schema deployment require separate owner approval.
// Amount precision exactly matches agents.pending_balance and agent_commissions.owner_amount.
export const platformFinanceAgentState = mysqlTable("platform_finance_agent_state", {
  agentId: varchar("agent_id", { length: 64 }).primaryKey(),
  version: int("version").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
export const platformSettlements = mysqlTable("platform_settlements", {
  id: varchar("id", { length: 64 }).primaryKey(),
  agentId: varchar("agent_id", { length: 64 }).notNull(),
  requestKey: varchar("request_key", { length: 64 }).notNull(),
  requestHash: varchar("request_hash", { length: 64 }).notNull(),
  beneficiary: varchar("beneficiary", { length: 100 }).notNull(),
  currency: varchar("currency", { length: 10 }).notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
  balanceBefore: decimal("balance_before", { precision: 12, scale: 2 }).notNull(),
  balanceAfter: decimal("balance_after", { precision: 12, scale: 2 }).notNull(),
  actorId: varchar("actor_id", { length: 64 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("platform_settlements_request_uq").on(t.agentId, t.requestKey)]);
export const platformSettlementAllocations = mysqlTable("platform_settlement_allocations", {
  id: varchar("id", { length: 64 }).primaryKey(),
  settlementId: varchar("settlement_id", { length: 64 }).notNull(),
  commissionId: varchar("commission_id", { length: 64 }).notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
}, (t) => [foreignKey({ columns: [t.settlementId], foreignColumns: [platformSettlements.id], name: "platform_alloc_settlement_fk" }), uniqueIndex("platform_alloc_receipt_line_uq").on(t.settlementId, t.commissionId), index("platform_alloc_line_idx").on(t.commissionId)]);
export const platformPlanVersions = mysqlTable("platform_plan_versions", {
  planId: varchar("plan_id", { length: 64 }).primaryKey(),
  version: int("version").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
export const platformPlanProposals = mysqlTable("platform_plan_proposals", {
  id: varchar("id", { length: 64 }).primaryKey(),
  planId: varchar("plan_id", { length: 64 }).notNull(),
  requestKey: varchar("request_key", { length: 64 }).notNull(),
  requestHash: varchar("request_hash", { length: 64 }).notNull(),
  baseVersion: int("base_version").notNull(),
  baseHash: varchar("base_hash", { length: 64 }).notNull(),
  baseSnapshot: text("base_snapshot").notNull(),
  draft: text("draft").notNull(),
  reason: text("reason").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  createdBy: varchar("created_by", { length: 64 }).notNull(),
  approvedBy: varchar("approved_by", { length: 64 }),
  approvedAt: timestamp("approved_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("platform_proposal_request_uq").on(t.planId, t.requestKey)]);
export const platformPlanDecisions = mysqlTable("platform_plan_decisions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  planId: varchar("plan_id", { length: 64 }).notNull(),
  proposalId: varchar("proposal_id", { length: 64 }),
  requestKey: varchar("request_key", { length: 64 }).notNull(),
  requestHash: varchar("request_hash", { length: 64 }).notNull(),
  action: varchar("action", { length: 20 }).notNull(),
  versionBefore: int("version_before").notNull(),
  versionAfter: int("version_after").notNull(),
  snapshot: text("snapshot").notNull(),
  reason: text("reason").notNull(),
  actorId: varchar("actor_id", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("platform_decision_request_uq").on(t.planId, t.requestKey)]);
