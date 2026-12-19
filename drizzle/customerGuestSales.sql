-- Apply only in an isolated test database until a rollout is approved.
CREATE TABLE `customer_guest_sales` (
  `store_id` varchar(64) NOT NULL,
  `sale_id` varchar(64) NOT NULL,
  PRIMARY KEY (`store_id`, `sale_id`)
);
