-- R0 version 20261218: additive schema only; explicit module approval required.
-- Presence does not activate the feature. No backfill, identity matching or row changes.
CREATE TABLE IF NOT EXISTS `platform_delegation_grants` (
  `id` varchar(64) NOT NULL,
  `delegate_id` varchar(64) NOT NULL,
  `template` varchar(32) NOT NULL,
  `store_id` varchar(64) NOT NULL,
  `ticket_id` varchar(64) NULL,
  `granted_by` varchar(64) NOT NULL,
  `reason` text NOT NULL,
  `expires_at` timestamp(3) NOT NULL,
  `revoked_at` timestamp(3) NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT (now()),
  PRIMARY KEY (`id`),
  KEY `platform_delegate_scope_idx` (`delegate_id`, `store_id`, `expires_at`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `platform_delegation_audit` (
  `id` varchar(64) NOT NULL,
  `actor_id` varchar(64) NOT NULL,
  `target_id` varchar(64) NOT NULL,
  `grant_id` varchar(64) NULL,
  `action` varchar(40) NOT NULL,
  `reason` text NOT NULL,
  `scope` text NOT NULL,
  `created_at` timestamp(3) NOT NULL DEFAULT (now()),
  PRIMARY KEY (`id`),
  KEY `platform_delegation_audit_actor_idx` (`actor_id`, `created_at`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `platform_subscription_proposals` (
  `id` varchar(64) NOT NULL,
  `grant_id` varchar(64) NOT NULL,
  `store_id` varchar(64) NOT NULL,
  `subscription_id` varchar(64) NOT NULL,
  `proposed_plan_id` varchar(64) NOT NULL,
  `actor_id` varchar(64) NOT NULL,
  `reason` text NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'proposed',
  `created_at` timestamp(3) NOT NULL DEFAULT (now()),
  PRIMARY KEY (`id`),
  KEY `platform_subscription_proposals_scope_idx` (`store_id`, `created_at`)
) ENGINE=InnoDB;
