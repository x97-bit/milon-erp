-- After partyDirectory.sql. Check information_schema first; apply ONCE only.
-- Keep nullable for v1 readers/writers; do not infer historical values.
ALTER TABLE xm_parties ADD COLUMN secondary_phone VARCHAR(32) NULL, ADD COLUMN email VARCHAR(254) NULL;
