CREATE TABLE `accessories_categories` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`name` varchar(255) NOT NULL,
	`name_ar` varchar(255),
	`description` text,
	`icon` varchar(50),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `accessories_categories_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `accessories_inventory` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`category_id` varchar(64) NOT NULL,
	`name` varchar(255) NOT NULL,
	`brand` varchar(255),
	`model` varchar(255),
	`color` varchar(100),
	`quantity` int NOT NULL DEFAULT 0,
	`min_quantity` int DEFAULT 5,
	`purchase_price_dinar` int NOT NULL DEFAULT 0,
	`sale_price_dinar` int NOT NULL DEFAULT 0,
	`supplier_id` varchar(64),
	`barcode` varchar(100),
	`sku` varchar(100),
	`status` varchar(20) NOT NULL DEFAULT 'active',
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `accessories_inventory_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `accessories_sales` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`sale_id` varchar(64),
	`inventory_item_id` varchar(64) NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`unit_price` int NOT NULL DEFAULT 0,
	`total_price` int NOT NULL DEFAULT 0,
	`discount` int DEFAULT 0,
	`customer_name` varchar(255),
	`seller_name` varchar(255),
	`sale_date` varchar(10) NOT NULL,
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `accessories_sales_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64),
	`user_id` varchar(64),
	`action` varchar(100) NOT NULL,
	`resource` varchar(100),
	`resource_id` varchar(64),
	`details` text,
	`ip_address` varchar(45),
	`user_agent` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `audit_log_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `daily_financial_summary` (
	`id` varchar(64) NOT NULL,
	`summary_date` varchar(10) NOT NULL,
	`phone_sales_revenue_dinar` int DEFAULT 0,
	`phone_sales_revenue_usd` decimal(10,2) DEFAULT '0',
	`accessories_sales_revenue_dinar` int DEFAULT 0,
	`external_maintenance_revenue_dinar` int DEFAULT 0,
	`phone_purchase_cost_dinar` int DEFAULT 0,
	`accessories_purchase_cost_dinar` int DEFAULT 0,
	`maintenance_cost_dinar` int DEFAULT 0,
	`expenses_total_dinar` int DEFAULT 0,
	`gross_profit_dinar` int DEFAULT 0,
	`net_profit_dinar` int DEFAULT 0,
	`phone_sales_count` int DEFAULT 0,
	`accessories_sales_count` int DEFAULT 0,
	`external_maintenance_count` int DEFAULT 0,
	`exchange_rate` decimal(10,2) DEFAULT '1480',
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `daily_financial_summary_id` PRIMARY KEY(`id`),
	CONSTRAINT `daily_financial_summary_summary_date_unique` UNIQUE(`summary_date`)
);
--> statement-breakpoint
CREATE TABLE `exchange_rate_history` (
	`id` varchar(64) NOT NULL,
	`date` varchar(10) NOT NULL,
	`rate` decimal(10,2) NOT NULL,
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `exchange_rate_history_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `exchanges` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`saleId` varchar(64) NOT NULL,
	`originalItemId` varchar(64) NOT NULL,
	`newItemId` varchar(64),
	`exchangeDate` varchar(10) NOT NULL,
	`reason` text,
	`priceDifferenceDinar` int DEFAULT 0,
	`priceDifferenceUSD` int DEFAULT 0,
	`status` varchar(20) NOT NULL DEFAULT 'completed',
	`notes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `exchanges_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `expenses` (
	`id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`category` varchar(100) NOT NULL,
	`description` text,
	`amount_dinar` int NOT NULL DEFAULT 0,
	`amount_usd` decimal(10,2) DEFAULT '0',
	`expense_date` varchar(10) NOT NULL,
	`payment_method` varchar(50) DEFAULT 'cash',
	`reference` varchar(100),
	`is_recurring` boolean DEFAULT false,
	`recurring_period` varchar(20),
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `expenses_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `external_maintenance` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`customer_name` varchar(255) NOT NULL,
	`customer_phone` varchar(50),
	`device_model` varchar(255) NOT NULL,
	`device_color` varchar(100),
	`device_imei` varchar(50),
	`issue_description` text,
	`received_date` varchar(10) NOT NULL,
	`completed_date` varchar(10),
	`parts_cost` int DEFAULT 0,
	`labor_cost` int DEFAULT 0,
	`charge_amount` int DEFAULT 0,
	`status` varchar(20) NOT NULL DEFAULT 'received',
	`technician_name` varchar(100),
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `external_maintenance_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `external_maintenance_parts` (
	`id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`inventory_id` varchar(64) NOT NULL,
	`part_name` varchar(255) NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`cost_dinar` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `external_maintenance_parts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `inventory` (
	`id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`purchase_id` varchar(64),
	`product_type` varchar(30) NOT NULL DEFAULT 'phone',
	`name` varchar(255) NOT NULL,
	`model` varchar(255),
	`color` varchar(100),
	`imei` varchar(50),
	`storage` varchar(50),
	`quantity` int NOT NULL DEFAULT 1,
	`min_quantity` int DEFAULT 0,
	`supplier_id` varchar(64),
	`purchase_currency` varchar(10) DEFAULT 'USD',
	`purchase_price_per_unit` decimal(12,2) DEFAULT '0',
	`purchase_price_original` decimal(12,2) DEFAULT '0',
	`purchase_price_usd` decimal(10,2) DEFAULT '0',
	`purchase_price_dinar` int DEFAULT 0,
	`exchange_rate_at_purchase` decimal(10,2) DEFAULT '1480',
	`maintenance_cost_dinar` int DEFAULT 0,
	`parts_cost` int DEFAULT 0,
	`labor_cost` int DEFAULT 0,
	`total_cost_dinar` int DEFAULT 0,
	`sale_price_dinar` int DEFAULT 0,
	`sale_price_usd` int DEFAULT 0,
	`status` varchar(20) NOT NULL DEFAULT 'in_stock',
	`item_status` varchar(30) DEFAULT 'new',
	`sold_to_sale_id` varchar(64),
	`purchase_date` varchar(10),
	`barcode` varchar(100),
	`sku` varchar(100),
	`category` varchar(100),
	`image_url` text,
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()),
	CONSTRAINT `inventory_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `maintenance` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`purchase_id` varchar(64) NOT NULL,
	`maintenance_date` varchar(10) NOT NULL,
	`description` text,
	`cost_dinar` int NOT NULL DEFAULT 0,
	`status` varchar(20) NOT NULL DEFAULT 'pending',
	`technician_name` varchar(100),
	`notes` text,
	`completed_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_parts` (
	`id` varchar(64) NOT NULL,
	`maintenance_id` varchar(64) NOT NULL,
	`inventory_id` varchar(64) NOT NULL,
	`part_name` varchar(255) NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`cost_dinar` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_parts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `product_categories` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`name` varchar(255) NOT NULL,
	`name_ar` varchar(255),
	`type` varchar(30) NOT NULL,
	`description` text,
	`icon` varchar(50),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `product_categories_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `returns` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`saleId` varchar(64) NOT NULL,
	`saleItemId` varchar(64) NOT NULL,
	`returnDate` varchar(10) NOT NULL,
	`reason` text,
	`refundAmountDinar` int DEFAULT 0,
	`refundAmountUSD` int DEFAULT 0,
	`quantity` int NOT NULL DEFAULT 1,
	`status` varchar(20) NOT NULL DEFAULT 'completed',
	`notes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `returns_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sale_items` (
	`id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`sale_id` varchar(64) NOT NULL,
	`inventory_id` varchar(64) NOT NULL,
	`product_type` varchar(30) NOT NULL DEFAULT 'phone',
	`name` varchar(255) NOT NULL,
	`model` varchar(255),
	`color` varchar(100),
	`imei` varchar(50),
	`storage` varchar(50),
	`quantity` int NOT NULL DEFAULT 1,
	`price_dinar` int DEFAULT 0,
	`price_usd` int DEFAULT 0,
	`purchase_cost_dinar` int DEFAULT 0,
	`status` varchar(20) NOT NULL DEFAULT 'sold',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sale_items_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sales` (
	`id` varchar(64) NOT NULL,
	`userId` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`sellerName` text NOT NULL,
	`customerName` text NOT NULL,
	`customerPhone` varchar(20),
	`saleDate` varchar(10) NOT NULL,
	`invoiceNumber` varchar(20) NOT NULL,
	`warrantyDays` int DEFAULT 0,
	`warrantyNotes` text,
	`totalPriceDinar` int DEFAULT 0,
	`totalPriceUSD` int DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sales_id` PRIMARY KEY(`id`),
	CONSTRAINT `sales_invoiceNumber_unique` UNIQUE(`invoiceNumber`)
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`key` varchar(100) NOT NULL,
	`value` text,
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `settings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `store_members` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`user_open_id` varchar(64) NOT NULL,
	`role` varchar(30) NOT NULL DEFAULT 'member',
	`display_name` varchar(255),
	`is_active` boolean DEFAULT true,
	`invited_by` varchar(64),
	`joined_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `store_members_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `stores` (
	`id` varchar(64) NOT NULL,
	`name` varchar(255) NOT NULL,
	`slug` varchar(100) NOT NULL,
	`owner_open_id` varchar(64) NOT NULL,
	`logo_url` varchar(500),
	`phone` varchar(50),
	`email` varchar(255),
	`address` text,
	`city` varchar(100),
	`country` varchar(100),
	`currency` varchar(10) DEFAULT 'IQD',
	`secondary_currency` varchar(10) DEFAULT 'USD',
	`exchange_rate` decimal(10,2) DEFAULT '1480',
	`tax_number` varchar(100),
	`is_active` boolean DEFAULT true,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `stores_id` PRIMARY KEY(`id`),
	CONSTRAINT `stores_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`plan` varchar(50) NOT NULL DEFAULT 'free',
	`status` varchar(30) NOT NULL DEFAULT 'active',
	`start_date` timestamp NOT NULL DEFAULT (now()),
	`end_date` timestamp,
	`max_users` int DEFAULT 3,
	`max_products` int DEFAULT 100,
	`max_monthly_sales` int DEFAULT 500,
	`storage_quota_mb` int DEFAULT 100,
	`features` text,
	`amount` decimal(10,2) DEFAULT '0',
	`currency` varchar(10) DEFAULT 'USD',
	`payment_method` varchar(50),
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `subscriptions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `supplier_payments` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`supplier_id` varchar(64) NOT NULL,
	`payment_date` varchar(10) NOT NULL,
	`payment_currency` varchar(10) NOT NULL DEFAULT 'USD',
	`amount_original` decimal(12,2) NOT NULL,
	`amount_usd` decimal(10,2),
	`exchange_rate_at_payment` decimal(10,2) DEFAULT '1480',
	`exchange_rate_difference` int DEFAULT 0,
	`payment_method` varchar(50),
	`reference` varchar(100),
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `supplier_payments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `supplier_purchases` (
	`id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`supplier_id` varchar(64) NOT NULL,
	`purchase_date` varchar(10) NOT NULL,
	`product_type` varchar(30) NOT NULL DEFAULT 'phone',
	`name` varchar(255) NOT NULL,
	`model` varchar(255),
	`color` varchar(100),
	`imei` varchar(50),
	`storage` varchar(50),
	`quantity` int NOT NULL DEFAULT 1,
	`purchase_currency` varchar(10) NOT NULL DEFAULT 'USD',
	`price_original` decimal(12,2) NOT NULL,
	`price_usd` decimal(10,2) DEFAULT '0',
	`price_iqd` int DEFAULT 0,
	`exchange_rate_at_purchase` decimal(10,2) DEFAULT '1480',
	`status` varchar(30) NOT NULL DEFAULT 'in_stock',
	`barcode` varchar(100),
	`image_url` text,
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `supplier_purchases_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`name` varchar(255) NOT NULL,
	`phone` varchar(50),
	`email` varchar(255),
	`address` text,
	`notes` text,
	`preferred_currency` varchar(10) DEFAULT 'USD',
	`balance_usd` decimal(12,2) DEFAULT '0',
	`balance_iqd` int DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `suppliers_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `trash` (
	`id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`item_type` varchar(50) NOT NULL,
	`original_id` varchar(64) NOT NULL,
	`item_data` text NOT NULL,
	`related_data` text,
	`deleted_at` timestamp NOT NULL DEFAULT (now()),
	`deleted_by` varchar(255),
	`expires_at` timestamp NOT NULL,
	CONSTRAINT `trash_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `user_permissions` (
	`id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`sales_view` boolean DEFAULT true,
	`sales_add` boolean DEFAULT true,
	`sales_edit` boolean DEFAULT true,
	`sales_delete` boolean DEFAULT false,
	`inventory_view` boolean DEFAULT true,
	`inventory_manage` boolean DEFAULT true,
	`purchases_view` boolean DEFAULT true,
	`purchases_manage` boolean DEFAULT true,
	`suppliers_view` boolean DEFAULT true,
	`suppliers_manage` boolean DEFAULT false,
	`maintenance_view` boolean DEFAULT true,
	`maintenance_manage` boolean DEFAULT true,
	`reports_view` boolean DEFAULT true,
	`settings_access` boolean DEFAULT false,
	`trash_access` boolean DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `user_permissions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` int AUTO_INCREMENT NOT NULL,
	`openId` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`name` text,
	`email` varchar(320),
	`loginMethod` varchar(64),
	`role` varchar(20) NOT NULL DEFAULT 'user',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()),
	`lastSignedIn` timestamp NOT NULL DEFAULT (now()),
	`username` varchar(100),
	`password` varchar(255),
	`display_name` varchar(255),
	`is_active` boolean DEFAULT true,
	`last_login` timestamp,
	`store_name` varchar(255),
	`logoUrl` varchar(500),
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_openId_unique` UNIQUE(`openId`)
);
