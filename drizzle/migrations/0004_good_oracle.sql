CREATE TABLE `inventory_movements` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`inventory_item_id` varchar(64),
	`movement_type` varchar(30) NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`product_name` varchar(255) NOT NULL,
	`product_type` varchar(30),
	`imei` varchar(50),
	`source` varchar(100),
	`destination` varchar(100),
	`reference_type` varchar(30),
	`reference_id` varchar(64),
	`performed_by` varchar(255),
	`notes` text,
	`movement_date` varchar(10) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `inventory_movements_id` PRIMARY KEY(`id`)
);
