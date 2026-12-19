-- R0 version 20261218: additive schema only; explicit module approval required.
-- Presence does not activate the feature. No backfill, identity matching or row changes.
CREATE TABLE IF NOT EXISTS `store_customers` (
  `id` varchar(64) NOT NULL,
  `store_id` varchar(64) NOT NULL,
  `name` varchar(255) NOT NULL,
  `name_key` varchar(255) NOT NULL,
  `phone` varchar(50) NULL,
  `phone_key` varchar(50) NULL,
  `public_code` varchar(64) NOT NULL,
  `note` varchar(500) NULL,
  `request_key_hash` varchar(64) NOT NULL,
  `payload_hash` varchar(64) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  PRIMARY KEY (`id`),
  UNIQUE KEY `store_customers_store_id_uq` (`store_id`, `id`),
  UNIQUE KEY `store_customers_store_code_uq` (`store_id`, `public_code`),
  UNIQUE KEY `store_customers_store_request_uq` (`store_id`, `request_key_hash`),
  KEY `store_customers_store_name_idx` (`store_id`, `name_key`, `id`),
  KEY `store_customers_store_phone_idx` (`store_id`, `phone_key`)
) ENGINE=InnoDB;
