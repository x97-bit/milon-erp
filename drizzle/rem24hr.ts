import { mysqlTable, varchar, int, timestamp, uniqueIndex, index } from "drizzle-orm/mysql-core";

/** Additive only: approval remains administrative; this row proves delivery. */
export const hrAdvanceFunding = mysqlTable("xm_hr_advance_funding", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 128 }).notNull(),
  advanceId: varchar("advance_id", { length: 64 }).notNull(),
  kind: varchar("kind", { length: 24 }).notNull(),
  amount: int("amount").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  effectiveDate: varchar("effective_date", { length: 10 }).notNull(),
  reference: varchar("reference", { length: 500 }).notNull(),
  cashTransactionId: varchar("cash_transaction_id", { length: 64 }),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  actorId: varchar("actor_id", { length: 128 }).notNull(),
  reversedAt: timestamp("reversed_at"),
  reversalId: varchar("reversal_id", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("xm_hr_funding_advance").on(t.storeId, t.advanceId)]);

/** Original allocations never disappear. Release is explicit and transactional. */
export const hrPayrollRecoveries = mysqlTable("xm_hr_payroll_recoveries", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 128 }).notNull(),
  payrollId: varchar("payroll_id", { length: 64 }).notNull(),
  advanceId: varchar("advance_id", { length: 64 }).notNull(),
  installmentId: varchar("installment_id", { length: 64 }),
  amount: int("amount").notNull(),
  released: int("released").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [index("xm_hr_recovery_payroll").on(t.storeId, t.payrollId)]);

/** Retains the existing paid-event recognition basis, independently of mutable payroll status. */
export const hrPayrollCostEvents = mysqlTable("xm_hr_payroll_cost_events", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 128 }).notNull(),
  payrollId: varchar("payroll_id", { length: 64 }).notNull(),
  paymentEventId: varchar("payment_event_id", { length: 128 }).notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  effectiveDate: varchar("effective_date", { length: 10 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  amount: int("amount").notNull(),
  advancesDeducted: int("advances_deducted").notNull(),
  journalEntryId: varchar("journal_entry_id", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("xm_hr_cost_event").on(t.storeId, t.paymentEventId, t.kind), index("xm_hr_cost_period").on(t.storeId, t.effectiveDate)]);
