-- R0 version 20261218: additive schema only; explicit module approval required.
-- Presence does not activate the feature. No backfill, identity matching or row changes.
CREATE TABLE IF NOT EXISTS `platform_finance_agent_state` (
  `agent_id` varchar(64) NOT NULL,
  `version` int NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  PRIMARY KEY (`agent_id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `platform_settlements` (
  `id` varchar(64) NOT NULL,
  `agent_id` varchar(64) NOT NULL,
  `request_key` varchar(64) NOT NULL,
  `request_hash` varchar(64) NOT NULL,
  `beneficiary` varchar(100) NOT NULL,
  `currency` varchar(10) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `balance_before` decimal(12,2) NOT NULL,
  `balance_after` decimal(12,2) NOT NULL,
  `actor_id` varchar(64) NOT NULL,
  `notes` text NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  PRIMARY KEY (`id`),
  UNIQUE KEY `platform_settlements_request_uq` (`agent_id`, `request_key`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `platform_settlement_allocations` (
  `id` varchar(64) NOT NULL,
  `settlement_id` varchar(64) NOT NULL,
  `commission_id` varchar(64) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `platform_alloc_receipt_line_uq` (`settlement_id`, `commission_id`),
  KEY `platform_alloc_line_idx` (`commission_id`),
  CONSTRAINT `platform_alloc_settlement_fk` FOREIGN KEY (`settlement_id`) REFERENCES `platform_settlements` (`id`)
) ENGINE=InnoDB;
