CREATE TABLE `attendance_challenges` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`challenge` varchar(255) NOT NULL,
	`purpose` varchar(20) NOT NULL,
	`subject_id` varchar(64) NOT NULL,
	`rp_id` varchar(255) NOT NULL,
	`origin` varchar(255) NOT NULL,
	`expires_at` bigint NOT NULL,
	`consumed_at` bigint,
	`created_at` bigint NOT NULL,
	CONSTRAINT `attendance_challenges_id` PRIMARY KEY(`id`),
	CONSTRAINT `attendance_challenges_challenge_unique_idx` UNIQUE(`challenge`)
);
--> statement-breakpoint
CREATE TABLE `attendance_devices` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`credential_id` varchar(512) NOT NULL,
	`public_key` text NOT NULL,
	`counter` bigint NOT NULL DEFAULT 0,
	`transports` json,
	`device_type` varchar(32),
	`backed_up` boolean NOT NULL DEFAULT false,
	`label` varchar(160),
	`rp_id` varchar(255) NOT NULL,
	`created_at` bigint NOT NULL,
	`last_used_at` bigint,
	`revoked_at` bigint,
	CONSTRAINT `attendance_devices_id` PRIMARY KEY(`id`),
	CONSTRAINT `attendance_devices_credential_unique_idx` UNIQUE(`credential_id`)
);
--> statement-breakpoint
CREATE TABLE `attendance_enrollments` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`expires_at` bigint NOT NULL,
	`used_at` bigint,
	`revoked_at` bigint,
	`created_by` varchar(64) NOT NULL,
	`created_at` bigint NOT NULL,
	CONSTRAINT `attendance_enrollments_id` PRIMARY KEY(`id`),
	CONSTRAINT `attendance_enrollments_token_unique_idx` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `attendance_profiles` (
	`employee_id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`reference_photo_key` varchar(255),
	`face_template` text,
	`face_enrolled_at` bigint,
	`biometric_consent_at` bigint,
	`updated_at` bigint NOT NULL,
	CONSTRAINT `attendance_profiles_employee_id` PRIMARY KEY(`employee_id`)
);
--> statement-breakpoint
CREATE TABLE `attendance_punches` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`kind` varchar(3) NOT NULL,
	`status` varchar(10) NOT NULL,
	`reject_reason` varchar(40),
	`server_time` bigint NOT NULL,
	`work_date` varchar(10) NOT NULL,
	`lat` double,
	`lng` double,
	`accuracy_m` double,
	`distance_m` double,
	`within_fence` boolean NOT NULL DEFAULT false,
	`selfie_key` varchar(255),
	`challenge_key` varchar(255),
	`face_result` varchar(16),
	`face_distance` double,
	`liveness_ok` boolean,
	`flags` json,
	`ip` varchar(64),
	`user_agent` varchar(255),
	`device_id` varchar(64),
	`created_at` bigint NOT NULL,
	CONSTRAINT `attendance_punches_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `attendance_settings` (
	`store_id` varchar(64) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT false,
	`location_name` varchar(160),
	`lat` double,
	`lng` double,
	`radius_m` int NOT NULL DEFAULT 100,
	`max_accuracy_m` int NOT NULL DEFAULT 50,
	`face_match_enabled` boolean NOT NULL DEFAULT true,
	`face_match_threshold` double NOT NULL DEFAULT 0.5,
	`face_liveness` boolean NOT NULL DEFAULT true,
	`grace_minutes` int NOT NULL DEFAULT 10,
	`late_count_mode` varchar(12) NOT NULL DEFAULT 'after_grace',
	`half_day_late_minutes` int NOT NULL DEFAULT 240,
	`early_leave_grace_minutes` int NOT NULL DEFAULT 5,
	`overtime_min_minutes` int NOT NULL DEFAULT 30,
	`missing_out_after_hours` int NOT NULL DEFAULT 4,
	`weekend_days` json,
	`tracking_start_date` varchar(10),
	`updated_by` varchar(64),
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	CONSTRAINT `attendance_settings_store_id` PRIMARY KEY(`store_id`)
);
--> statement-breakpoint
ALTER TABLE `hr_attendance` ADD `source` varchar(10) DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE `hr_attendance` ADD `late_minutes` int;--> statement-breakpoint
ALTER TABLE `hr_attendance` ADD `early_leave_minutes` int;--> statement-breakpoint
CREATE INDEX `attendance_challenges_expires_idx` ON `attendance_challenges` (`expires_at`);--> statement-breakpoint
CREATE INDEX `attendance_devices_store_employee_idx` ON `attendance_devices` (`store_id`,`employee_id`);--> statement-breakpoint
CREATE INDEX `attendance_enrollments_store_employee_idx` ON `attendance_enrollments` (`store_id`,`employee_id`);--> statement-breakpoint
CREATE INDEX `attendance_profiles_store_idx` ON `attendance_profiles` (`store_id`);--> statement-breakpoint
CREATE INDEX `attendance_punches_store_employee_time_idx` ON `attendance_punches` (`store_id`,`employee_id`,`server_time`);--> statement-breakpoint
CREATE INDEX `attendance_punches_store_date_idx` ON `attendance_punches` (`store_id`,`work_date`);