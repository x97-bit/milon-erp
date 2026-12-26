import { mysqlTable, varchar, text, timestamp, index } from "drizzle-orm/mysql-core";

/** Optional additive overlay. A service warranty lives here, never in sales.
 * Existing sale warranties remain in warranties; this row stores only their
 * explicitly approved coverage policy. No historical rows are rewritten. */
export const warrantyCoverages = mysqlTable("xm_warranty_coverages", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  origin: varchar("origin", { length: 20 }).notNull(), // sale | maintenance
  originMaintenanceId: varchar("origin_maintenance_id", { length: 64 }),
  policy: varchar("policy", { length: 20 }).notNull(), // single_claim | until_expiry
  snapshot: text("snapshot_json"), // immutable service/customer/device snapshot
  configuredByUserId: varchar("configured_by_user_id", { length: 64 }).notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [index("xm_warranty_coverages_store_origin_idx").on(table.storeId, table.origin)]);
