CREATE TABLE `support_replies` (
	`id` varchar(64) NOT NULL,
	`ticket_id` varchar(64) NOT NULL,
	`sender_id` varchar(255) NOT NULL,
	`sender_name` varchar(255) NOT NULL,
	`sender_role` varchar(20) NOT NULL,
	`message` text NOT NULL,
	`attachments` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `support_replies_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `support_tickets` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`store_name` varchar(255) NOT NULL,
	`opened_by` varchar(255) NOT NULL,
	`opened_by_name` varchar(255) NOT NULL,
	`subject` varchar(500) NOT NULL,
	`category` varchar(50) NOT NULL,
	`priority` varchar(20) NOT NULL DEFAULT 'normal',
	`status` varchar(20) NOT NULL DEFAULT 'open',
	`last_reply_at` timestamp,
	`last_reply_by` varchar(20),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	`closed_at` timestamp,
	CONSTRAINT `support_tickets_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `support_replies_ticket_idx` ON `support_replies` (`ticket_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `support_tickets_store_idx` ON `support_tickets` (`store_id`,`status`);--> statement-breakpoint
CREATE INDEX `support_tickets_status_idx` ON `support_tickets` (`status`,`created_at`);