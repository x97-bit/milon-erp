CREATE TABLE `agent_notifications` (
	`id` varchar(64) NOT NULL,
	`agent_id` varchar(64) NOT NULL,
	`type` varchar(50) NOT NULL,
	`title` varchar(255) NOT NULL,
	`message` text NOT NULL,
	`related_id` varchar(64),
	`amount` decimal(12,2),
	`is_read` boolean NOT NULL DEFAULT false,
	`read_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `agent_notifications_id` PRIMARY KEY(`id`)
);
