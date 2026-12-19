-- ADDITIVE ONLY: one new table. No change to any existing table or row (DBP-02 / BRN-01).
-- Same definition as drizzle/attendanceFullDayApprovalsSchema.ts. Production activation
-- follows ATTENDANCE_FULL_DAY_APPROVALS_DEPLOYMENT.md (metadata check, verified backup, approval).
CREATE TABLE IF NOT EXISTS `attendance_full_day_approvals` (
  `id` varchar(64) NOT NULL,
  `store_id` varchar(64) NOT NULL,
  `employee_id` varchar(64) NOT NULL,
  `work_date` varchar(10) NOT NULL,
  `first_accepted_in_punch_id` varchar(64) NOT NULL,
  `last_accepted_in_punch_id` varchar(64) NOT NULL,
  `accepted_in_fingerprint` varchar(64) NOT NULL,
  `reason` text NOT NULL,
  `approved_by_user_id` varchar(255) NOT NULL,
  `approved_at` bigint NOT NULL,
  `original_state_json` text NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `attendance_full_day_approvals_employee_day_uq` (`store_id`,`employee_id`,`work_date`)
);
