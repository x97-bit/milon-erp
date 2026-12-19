import { bigint, mysqlTable, text, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/**
 * Immutable, manager-authorized attendance overlay for a full-day and late waiver.
 *
 * This is deliberately separate from attendance_punches: it never creates, changes,
 * or relabels biometric/geofence evidence. The stored IN anchors and fingerprint
 * make the decision valid only for the accepted-IN timeline that was approved.
 *
 * Parent integration exports this table from drizzle/schema.ts and owns migration
 * activation. One decision may exist for each store / employee / work date.
 */
export const attendanceFullDayApprovals = mysqlTable("attendance_full_day_approvals", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  workDate: varchar("work_date", { length: 10 }).notNull(),
  /** First accepted IN captured in the immutable approval decision. */
  firstAcceptedInPunchId: varchar("first_accepted_in_punch_id", { length: 64 }).notNull(),
  /** Last accepted IN captured in the immutable approval decision. */
  lastAcceptedInPunchId: varchar("last_accepted_in_punch_id", { length: 64 }).notNull(),
  /** SHA-256 fingerprint of every accepted IN id + server time for this work date. */
  acceptedInFingerprint: varchar("accepted_in_fingerprint", { length: 64 }).notNull(),
  /** Required administrative explanation; it is safe projection/report metadata. */
  reason: text("reason").notNull(),
  approvedByUserId: varchar("approved_by_user_id", { length: 255 }).notNull(),
  approvedAt: bigint("approved_at", { mode: "number" }).notNull(),
  /** Strict v1 decision snapshot, checked again before any overlay is applied. */
  originalStateJson: text("original_state_json").notNull(),
}, (table) => [
  uniqueIndex("attendance_full_day_approvals_employee_day_uq").on(
    table.storeId,
    table.employeeId,
    table.workDate,
  ),
]);

export type AttendanceFullDayApproval = typeof attendanceFullDayApprovals.$inferSelect;
export type NewAttendanceFullDayApproval = typeof attendanceFullDayApprovals.$inferInsert;
