import { bigint, mysqlTable, text, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/**
 * Manager-approved overlay for an omitted smart-attendance checkout.
 *
 * This is deliberately not an attendance punch: it never represents biometric or
 * geofence evidence and it never changes attendance_punches.  The accepted IN
 * punch remains the immutable anchor and the row is applied only while that
 * anchor is still the final accepted raw punch for the work date.
 *
 * Parent integration must export this table from drizzle/schema.ts and generate
 * the reviewed migration before enabling it against a database.
 */
export const attendanceCheckoutCorrections = mysqlTable("attendance_checkout_corrections", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  workDate: varchar("work_date", { length: 10 }).notNull(),
  /** The immutable accepted IN which was open when the manager approved this correction. */
  acceptedLastInPunchId: varchar("accepted_last_in_punch_id", { length: 64 }).notNull(),
  /** UTC epoch milliseconds; this is an overlay value, not a fabricated punch. */
  approvedCheckoutAt: bigint("approved_checkout_at", { mode: "number" }).notNull(),
  /** Required manager explanation, retained only in the correction audit record. */
  reason: text("reason").notNull(),
  approvedByUserId: varchar("approved_by_user_id", { length: 255 }).notNull(),
  approvedAt: bigint("approved_at", { mode: "number" }).notNull(),
  /** Immutable JSON snapshot of the raw state and decision basis at approval time. */
  originalStateJson: text("original_state_json").notNull(),
}, (table) => [
  /** One immutable manager decision per employee work date; also serves employee range reads. */
  uniqueIndex("attendance_checkout_corrections_employee_day_uq").on(table.storeId, table.employeeId, table.workDate),
]);

export type AttendanceCheckoutCorrection = typeof attendanceCheckoutCorrections.$inferSelect;
export type NewAttendanceCheckoutCorrection = typeof attendanceCheckoutCorrections.$inferInsert;
