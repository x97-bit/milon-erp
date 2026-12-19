-- Re-runnable: MySQL/TiDB commit each DDL statement, so if a later statement
-- fails (for example the unique constraint below finds duplicate numbers) the
-- migration can be run again after the cause is resolved.
CREATE TABLE IF NOT EXISTS `journal_sequences` (
	`store_id` varchar(64) NOT NULL,
	`last_sequence` int NOT NULL DEFAULT 0,
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `journal_sequences_store_id` PRIMARY KEY(`store_id`)
);
--> statement-breakpoint
-- Seed one counter per store from its current highest journal number so
-- numbering continues without gaps or reuse. Stores without entries get their
-- counter on first posting. A counter is never moved backwards.
INSERT INTO `journal_sequences` (`store_id`, `last_sequence`)
SELECT `store_id`, COALESCE(MAX(`sequence_number`), 0) FROM `journal_entries` WHERE `store_id` IS NOT NULL GROUP BY `store_id`
ON DUPLICATE KEY UPDATE `last_sequence` = GREATEST(`last_sequence`, VALUES(`last_sequence`));--> statement-breakpoint
-- Added before the old index is dropped: if duplicate numbers ever existed,
-- this statement fails and the previous index stays in place.
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_store_seq_unique` UNIQUE(`store_id`,`sequence_number`);--> statement-breakpoint
DROP INDEX `journal_seq_idx` ON `journal_entries`;
