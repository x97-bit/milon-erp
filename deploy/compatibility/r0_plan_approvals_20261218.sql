-- R0 version 20261218: additive schema only; explicit module approval required.
-- Presence does not activate the feature. No backfill, identity matching or row changes.
CREATE TABLE IF NOT EXISTS `platform_plan_versions` (
  `plan_id` varchar(64) NOT NULL,
  `version` int NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  PRIMARY KEY (`plan_id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `platform_plan_proposals` (
  `id` varchar(64) NOT NULL,
  `plan_id` varchar(64) NOT NULL,
  `request_key` varchar(64) NOT NULL,
  `request_hash` varchar(64) NOT NULL,
  `base_version` int NOT NULL,
  `base_hash` varchar(64) NOT NULL,
  `base_snapshot` text NOT NULL,
  `draft` text NOT NULL,
  `reason` text NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'pending',
  `created_by` varchar(64) NOT NULL,
  `approved_by` varchar(64) NULL,
  `approved_at` timestamp NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  PRIMARY KEY (`id`),
  UNIQUE KEY `platform_proposal_request_uq` (`plan_id`, `request_key`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `platform_plan_decisions` (
  `id` varchar(64) NOT NULL,
  `plan_id` varchar(64) NOT NULL,
  `proposal_id` varchar(64) NULL,
  `request_key` varchar(64) NOT NULL,
  `request_hash` varchar(64) NOT NULL,
  `action` varchar(20) NOT NULL,
  `version_before` int NOT NULL,
  `version_after` int NOT NULL,
  `snapshot` text NOT NULL,
  `reason` text NOT NULL,
  `actor_id` varchar(64) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  PRIMARY KEY (`id`),
  UNIQUE KEY `platform_decision_request_uq` (`plan_id`, `request_key`)
) ENGINE=InnoDB;
