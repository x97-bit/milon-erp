CREATE TABLE IF NOT EXISTS `xm_parties` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`code` varchar(40) NOT NULL,
	`kind` varchar(16) NOT NULL,
	`name` varchar(160) NOT NULL,
	`name_key` varchar(180) NOT NULL,
	`phone` varchar(32),
	`category` varchar(64) NOT NULL,
	`address` varchar(255),
	`note` varchar(500),
	`archived` boolean NOT NULL DEFAULT false,
	`version` int NOT NULL DEFAULT 1,
	`request_hash` varchar(64) NOT NULL,
	`payload_hash` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `xm_parties_id` PRIMARY KEY(`id`),
	CONSTRAINT `xm_party_request` UNIQUE(`store_id`,`request_hash`),
	CONSTRAINT `xm_party_code` UNIQUE(`store_id`,`code`),
 KEY `xm_party_search` (`store_id`,`archived`,`name_key`),
 KEY `xm_party_phone` (`store_id`,`phone`)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS `xm_party_docs` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`party_key` varchar(128) NOT NULL,
	`kind` varchar(20) NOT NULL,
	`source_id` varchar(64) NOT NULL,
	`note` varchar(500) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `xm_party_docs_id` PRIMARY KEY(`id`),
	CONSTRAINT `xm_document_owner` UNIQUE(`store_id`,`kind`,`source_id`),
 KEY `xm_docs_by_party` (`store_id`,`party_key`,`created_at`)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS `xm_party_events` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`party_key` varchar(128) NOT NULL,
	`action` varchar(32) NOT NULL,
	`details` text NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `xm_party_events_id` PRIMARY KEY(`id`),
 KEY `xm_party_history` (`store_id`,`party_key`,`created_at`)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS `xm_party_links` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`party_id` varchar(64) NOT NULL,
	`source_key` varchar(128) NOT NULL,
	`role` varchar(20) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `xm_party_links_id` PRIMARY KEY(`id`),
	CONSTRAINT `xm_source_role` UNIQUE(`store_id`,`source_key`),
	CONSTRAINT `xm_unique_role` UNIQUE(`store_id`,`party_id`,`role`)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS `xm_party_prefs` (
	`store_id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`settings` text NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `xm_party_prefs_store_id_user_id_pk` PRIMARY KEY(`store_id`,`user_id`)
) ENGINE=InnoDB;
