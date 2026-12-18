-- Apply once before enabling profile-aware repair reads. No backfill by name or phone.
ALTER TABLE `external_maintenance`
  ADD COLUMN `customer_profile_id` varchar(64) NULL AFTER `customer_phone`,
  ADD INDEX `ext_maint_store_profile_created_idx` (`store_id`, `customer_profile_id`, `created_at`, `id`);
