-- Optional additive compatibility table. Apply only in the parent's local
-- migration lab, then enable MILON_WARRANTY_COVERAGE_ENABLED=1 explicitly.
-- No modification of warranties, sales or historical claim rows.
CREATE TABLE IF NOT EXISTS xm_warranty_coverages (
  id varchar(64) NOT NULL PRIMARY KEY,
  store_id varchar(64) NOT NULL,
  origin varchar(20) NOT NULL,
  origin_maintenance_id varchar(64) NULL,
  policy varchar(20) NOT NULL,
  snapshot_json text NULL,
  configured_by_user_id varchar(64) NOT NULL,
  reason text NOT NULL,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY xm_warranty_coverages_store_origin_idx (store_id, origin)
) ENGINE=InnoDB;
