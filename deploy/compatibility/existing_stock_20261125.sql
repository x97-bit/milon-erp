-- «إضافة مخزون موجود» — ADDITIVE ONLY: four new tables, no change to any existing table or row.
-- Production activation = review this file, take a verified backup, run once. Never run on a store with data you have not backed up.
CREATE TABLE IF NOT EXISTS `inventory_manual_batches` (
`id` varchar(64) NOT NULL,
`store_id` varchar(64) NOT NULL,
`idempotency_key` varchar(100) NOT NULL,
`content_hash` varchar(64) NOT NULL,
`origin` varchar(20) NOT NULL,
`item_count` int NOT NULL,
`total_iqd` bigint NOT NULL DEFAULT 0,
`total_usd` decimal(14,2) NOT NULL DEFAULT 0,
`journal_entry_id` varchar(64),
`status` varchar(20) NOT NULL DEFAULT 'active',
`created_by_user_id` varchar(255) NOT NULL,
`created_at` timestamp NOT NULL DEFAULT (now()),
CONSTRAINT `inventory_manual_batches_id` PRIMARY KEY(`id`),
CONSTRAINT `inventory_manual_batches_store_key_uq` UNIQUE(`store_id`,`idempotency_key`),
KEY `inventory_manual_batches_store_hash_idx` (`store_id`,`content_hash`,`status`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `inventory_manual_entries` (
`id` varchar(64) NOT NULL,
`store_id` varchar(64) NOT NULL,
`batch_id` varchar(64) NOT NULL,
`purchase_id` varchar(64) NOT NULL,
`inventory_id` varchar(64),
`source` varchar(40) NOT NULL,
`reason` varchar(30) NOT NULL,
`reason_note` text,
`item_condition` varchar(30) NOT NULL,
`destination` varchar(20) NOT NULL,
`product_type` varchar(30) NOT NULL,
`name` varchar(255) NOT NULL,
`imei` varchar(50),
`quantity` int NOT NULL,
`unit_cost` decimal(14,2) NOT NULL,
`currency` varchar(10) NOT NULL,
`total_cost_iqd` bigint NOT NULL DEFAULT 0,
`total_cost_usd` decimal(14,2) NOT NULL DEFAULT 0,
`journal_entry_id` varchar(64),
`status` varchar(20) NOT NULL DEFAULT 'active',
`void_reason` text,
`voided_at` timestamp NULL,
`voided_by_user_id` varchar(255),
`void_journal_entry_id` varchar(64),
`created_by_user_id` varchar(255) NOT NULL,
`created_at` timestamp NOT NULL DEFAULT (now()),
CONSTRAINT `inventory_manual_entries_id` PRIMARY KEY(`id`),
CONSTRAINT `inventory_manual_entries_store_purchase_uq` UNIQUE(`store_id`,`purchase_id`),
KEY `inventory_manual_entries_store_created_idx` (`store_id`,`created_at`),
KEY `inventory_manual_entries_batch_idx` (`batch_id`),
KEY `inventory_manual_entries_store_source_idx` (`store_id`,`source`,`status`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `inventory_manual_audit` (
`id` varchar(64) NOT NULL,
`store_id` varchar(64) NOT NULL,
`batch_id` varchar(64),
`entry_id` varchar(64),
`action` varchar(20) NOT NULL,
`actor_user_id` varchar(255) NOT NULL,
`actor_name` varchar(255),
`reason` text,
`quantity` int NOT NULL DEFAULT 0,
`cost_iqd` bigint NOT NULL DEFAULT 0,
`cost_usd` decimal(14,2) NOT NULL DEFAULT 0,
`details` text,
`created_at` timestamp NOT NULL DEFAULT (now()),
CONSTRAINT `inventory_manual_audit_id` PRIMARY KEY(`id`),
KEY `inventory_manual_audit_store_created_idx` (`store_id`,`created_at`),
KEY `inventory_manual_audit_entry_idx` (`entry_id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `inventory_imei_locks` (
`imei_key` varchar(64) NOT NULL,
`created_at` timestamp NOT NULL DEFAULT (now()),
CONSTRAINT `inventory_imei_locks_imei_key` PRIMARY KEY(`imei_key`)
);
