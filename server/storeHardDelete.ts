// TEN-09 / TEN-10: ONE reviewed deletion graph for permanently deleting a store.
//
// Before: deleteStore and bulkDeleteStores each carried their own hand-written list. Both missed most
// of the tables added after they were written (cash register, journal, financial reversals,
// maintenance workflow, delivery, notifications, ...), and the bulk path ran every statement outside a
// transaction so a failure part-way left a half-deleted store while still reporting a failure.
//
// Now: the order lives here, deleteStore and bulkDeleteStores both call hardDeleteStoreData() inside
// one transaction per store, and a completeness test compares this plan with every table in the
// schema, so a new tenant table cannot be forgotten silently.
//
// Order rule: children before parents, then the store's own rows, then the store row last. (The
// database declares no foreign keys, so the order is a convention, not a constraint workaround.)
import { sql } from "drizzle-orm";
import { assertPlatformStoreAccountDeletion } from "./platformAccountGuard";
import { assertStoreDeletionRetention, PROTECTED_STORE_RETENTION } from "./deletionRetention";

export type DeleteStep =
  | { kind: "store"; table: string; column?: string }
  | { kind: "child"; table: string; column: string; parentTable: string; parentKey: string; parentColumn?: string };

const store = (table: string, column = "store_id"): DeleteStep => ({ kind: "store", table, column });
const child = (table: string, column: string, parentTable: string, parentKey = "id", parentColumn = "store_id"): DeleteStep =>
  ({ kind: "child", table, column, parentTable, parentKey, parentColumn });

export const STORE_DELETE_PLAN: readonly DeleteStep[] = [
  // ---- children that carry no store_id of their own: reach them through their parent ----
  child("maintenance_parts", "maintenance_id", "maintenance"),
  child("external_maintenance_parts", "external_maintenance_id", "external_maintenance"),
  child("debt_payments", "debt_id", "debts"),
  child("debt_transactions", "debt_id", "debts"),
  child("installment_payments", "installment_id", "installments"),
  child("installment_transactions", "installment_id", "installments"),
  child("support_replies", "ticket_id", "support_tickets"),
  child("hr_shift_days", "shift_id", "hr_shifts"),
  child("hr_advance_installments", "advance_id", "hr_advances"),
  child("user_permissions", "user_id", "users", "openId"),

  // ---- maintenance workflow (children first) ----
  store("maintenance_sla_alerts"),
  store("maintenance_tracking_accesses"),
  store("maintenance_tracking_sessions"),
  store("maintenance_communications"),
  store("maintenance_part_requests"),
  store("maintenance_estimate_items"),
  store("maintenance_estimates"),
  store("maintenance_diagnoses"),
  store("maintenance_qa_inspections"),
  store("maintenance_events"),
  store("maintenance_appointments"),
  store("maintenance_branch_transfer_packages"),
  store("maintenance_service_agreements"),
  store("maintenance_business_accounts"),
  store("maintenance_workflow_templates"),
  store("maintenance_sla_policies"),
  store("maintenance_receivable_locks"),
  store("external_maintenance_photos"),
  store("external_maintenance"),
  store("maintenance"),

  // ---- sales, returns, exchanges, delivery ----
  store("delivery_transactions"),
  store("delivery_companies"),
  store("financial_reversals"),
  store("sale_items"),
  store("returns"),
  store("exchanges"),
  store("sales"),
  store("accessories_sales"),
  store("accessories_inventory"),
  store("accessories_categories"),

  // ---- stock, purchases, suppliers ----
  // existing-stock opening entries (no FKs; audit, then entries, then their batches)
  store("inventory_manual_audit"),
  store("inventory_manual_entries"),
  store("inventory_manual_batches"),
  store("inventory_movements"),
  store("inventory"),
  store("product_categories"),
  store("purchase_payment_terms"),
  store("customer_purchases"),
  store("supplier_payments"),
  store("supplier_purchases"),
  store("suppliers"),

  // ---- money: debts, installments, expenses, cash, books ----
  store("debts"),
  store("installments"),
  store("expenses"),
  store("cash_register_transactions"),
  store("cash_register_sessions"),
  store("journal_entries"),
  store("journal_sequences"),
  store("accounting_periods"),

  // ---- loyalty, games, warranties, support ----
  store("points_transactions"),
  store("spin_log"),
  store("wheel_prizes"),
  store("raffles"),
  store("prediction_entries"),
  store("prediction_contests"),
  store("loyalty_customers"),
  store("loyalty_settings"),
  store("warranty_claims"),
  store("warranties"),
  store("support_tickets"),

  // ---- HR and smart attendance ----
  store("hr_notifications"),
  store("hr_rewards_penalties"),
  store("hr_payroll"),
  store("hr_advances"),
  store("hr_leave_balances"),
  store("hr_leave_applications"),
  store("hr_leave_types"),
  store("hr_attendance"),
  store("attendance_full_day_approvals"),
  store("attendance_checkout_corrections"),
  store("attendance_punches"),
  store("attendance_profiles"),
  store("attendance_challenges"),
  store("attendance_devices"),
  store("attendance_enrollments"),
  store("attendance_settings"),
  store("hr_shifts"),
  store("hr_holidays"),
  store("hr_employees"),
  store("hr_departments"),

  // ---- notifications, settings, trash ----
  store("store_notifications"),
  store("notification_preferences"),
  store("settings"),
  store("trash"),

  // ---- agents ----
  store("agent_commissions"),

  // ---- identities, membership, subscription, audit, and finally the store ----
  store("users"),
  store("store_members"),
  store("subscriptions"),
  store("audit_log"),
  { kind: "store", table: "stores", column: "id" },
];

/**
 * Tables that deliberately survive a store deletion because they are not owned by one store (or are
 * owned by a different principal). The completeness test fails when a schema table is in neither list.
 */
export const STORE_DELETE_RETAINED: Readonly<Record<string, string>> = {
  ...PROTECTED_STORE_RETENTION,
  maintenance_sla_schedulers: "global scheduler registration",
  exchange_rate_history: "global exchange rate history",
  daily_financial_summary: "global summary with no store column",
  subscription_plans: "global plan catalogue",
  subscription_plan_revisions: "global plan history",
  backup_runs: "global backup ledger",
  trial_registrations: "sales lead record, only references the store it converted to",
  agents: "agent accounts are not store-owned",
  agent_notifications: "owned by the agent, not by the store",
  inventory_imei_locks: "global IMEI mutex rows (normalised IMEI key only, no store column)",
};

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
function ident(value: string): ReturnType<typeof sql.raw> {
  if (!IDENT.test(value)) throw new Error(`Unsafe identifier in store deletion plan: ${value}`);
  return sql.raw("`" + value + "`");
}

export function stepStatement(step: DeleteStep, storeId: string) {
  if (step.kind === "store") {
    return sql`DELETE FROM ${ident(step.table)} WHERE ${ident(step.column ?? "store_id")} = ${storeId}`;
  }
  return sql`DELETE FROM ${ident(step.table)} WHERE ${ident(step.column)} IN (SELECT ${ident(step.parentKey)} FROM ${ident(step.parentTable)} WHERE ${ident(step.parentColumn ?? "store_id")} = ${storeId})`;
}

export type HardDeleteTrace = { table: string; affectedRows: number | null };

function affected(result: unknown): number | null {
  const head = Array.isArray(result) ? result[0] : result;
  const value = (head as { affectedRows?: unknown } | undefined)?.affectedRows;
  return typeof value === "number" ? value : null;
}

/**
 * Run the whole plan against a transaction executor. The caller owns the transaction and must have
 * taken the store finance lock first. Any error propagates so the transaction rolls back as a unit.
 */
export async function hardDeleteStoreData(tx: { execute: (query: any) => Promise<unknown> }, storeId: string): Promise<HardDeleteTrace[]> {
  await assertStoreDeletionRetention(tx, storeId);
  await assertPlatformStoreAccountDeletion(tx, storeId);
  const trace: HardDeleteTrace[] = [];
  for (const step of STORE_DELETE_PLAN) {
    const result = await tx.execute(stepStatement(step, storeId));
    trace.push({ table: step.table, affectedRows: affected(result) });
  }
  return trace;
}

export function plannedTables(): string[] {
  return STORE_DELETE_PLAN.map((s) => s.table);
}
