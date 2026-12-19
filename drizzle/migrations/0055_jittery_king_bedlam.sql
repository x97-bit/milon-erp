CREATE TABLE `maintenance_communications` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`estimate_id` varchar(64),
	`event_type` varchar(30) NOT NULL,
	`channel` varchar(20) NOT NULL,
	`provider` varchar(50) NOT NULL DEFAULT 'manual',
	`recipient_masked` varchar(80) NOT NULL,
	`message_body` text NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'prepared',
	`attempt_count` int NOT NULL DEFAULT 1,
	`provider_message_id` varchar(160),
	`failure_code` varchar(80),
	`failure_message` text,
	`prepared_by_user_id` varchar(255),
	`prepared_by_employee_id` varchar(64),
	`confirmed_by_user_id` varchar(255),
	`confirmed_by_employee_id` varchar(64),
	`sent_at` timestamp,
	`failed_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_communications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_sla_alerts` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`alert_key` varchar(64) NOT NULL,
	`rule_key` varchar(40) NOT NULL,
	`stage_status` varchar(30) NOT NULL,
	`threshold_hours` int NOT NULL,
	`elapsed_hours` int NOT NULL,
	`source_started_at` timestamp NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'active',
	`store_notification_id` varchar(64),
	`detected_at` timestamp NOT NULL DEFAULT (now()),
	`resolved_at` timestamp,
	`resolved_by_user_id` varchar(255),
	CONSTRAINT `maintenance_sla_alerts_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_sla_alerts_key_uq` UNIQUE(`alert_key`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_sla_policies` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT true,
	`diagnosis_hours` int NOT NULL DEFAULT 24,
	`approval_hours` int NOT NULL DEFAULT 48,
	`parts_hours` int NOT NULL DEFAULT 72,
	`repair_hours` int NOT NULL DEFAULT 72,
	`qa_hours` int NOT NULL DEFAULT 24,
	`pickup_hours` int NOT NULL DEFAULT 72,
	`expected_date_grace_hours` int NOT NULL DEFAULT 24,
	`updated_by_user_id` varchar(255),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_sla_policies_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_sla_policies_store_uq` UNIQUE(`store_id`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_sla_schedulers` (
	`id` varchar(64) NOT NULL,
	`schedule_cron_task_uid` varchar(65),
	`enabled` boolean NOT NULL DEFAULT true,
	`last_run_at` timestamp,
	`last_result` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_sla_schedulers_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_sla_scheduler_task_uq` UNIQUE(`schedule_cron_task_uid`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_tracking_accesses` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64),
	`external_maintenance_id` varchar(64),
	`session_id` varchar(64),
	`repair_lookup_hash` varchar(64) NOT NULL,
	`ip_hash` varchar(64) NOT NULL,
	`user_agent_hash` varchar(64),
	`action` varchar(30) NOT NULL,
	`outcome` varchar(30) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_tracking_accesses_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_tracking_sessions` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`created_ip_hash` varchar(64) NOT NULL,
	`expires_at` timestamp NOT NULL,
	`revoked_at` timestamp,
	`last_accessed_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_tracking_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_tracking_sessions_token_uq` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE INDEX `maintenance_communications_record_idx` ON `maintenance_communications` (`store_id`,`external_maintenance_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `maintenance_communications_status_idx` ON `maintenance_communications` (`store_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `maintenance_sla_alerts_store_status_idx` ON `maintenance_sla_alerts` (`store_id`,`status`,`detected_at`);--> statement-breakpoint
CREATE INDEX `maintenance_sla_alerts_record_idx` ON `maintenance_sla_alerts` (`store_id`,`external_maintenance_id`,`rule_key`);--> statement-breakpoint
CREATE INDEX `maintenance_tracking_access_ip_idx` ON `maintenance_tracking_accesses` (`ip_hash`,`created_at`);--> statement-breakpoint
CREATE INDEX `maintenance_tracking_access_record_idx` ON `maintenance_tracking_accesses` (`store_id`,`external_maintenance_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `maintenance_tracking_sessions_record_idx` ON `maintenance_tracking_sessions` (`store_id`,`external_maintenance_id`,`expires_at`);