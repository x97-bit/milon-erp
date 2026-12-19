-- R0 version 20261218: additive schema only; explicit module approval required.
-- Presence does not activate the feature. No backfill, identity matching or row changes.
CREATE TABLE IF NOT EXISTS `customer_guest_sales` (
  `store_id` varchar(64) NOT NULL,
  `sale_id` varchar(64) NOT NULL,
  PRIMARY KEY (`store_id`, `sale_id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `customer_contract_links` (
  `store_id` varchar(64) NOT NULL,
  `installment_id` varchar(64) NOT NULL,
  `customer_profile_id` varchar(64) NOT NULL,
  PRIMARY KEY (`store_id`, `installment_id`),
  KEY `customer_contract_links_profile_idx` (`store_id`, `customer_profile_id`)
) ENGINE=InnoDB;
