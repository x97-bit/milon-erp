import { index, mysqlTable, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/** Source only: activation requires a separately reviewed schema deployment. */
export const storeCustomers = mysqlTable("store_customers", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  nameKey: varchar("name_key", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  phoneKey: varchar("phone_key", { length: 50 }),
  // The FULL code is returned and displayed; never truncate it to claim uniqueness.
  publicCode: varchar("public_code", { length: 64 }).notNull(),
  note: varchar("note", { length: 500 }),
  // Store-scoped durable idempotency; do not expire or reuse create keys.
  requestKeyHash: varchar("request_key_hash", { length: 64 }).notNull(),
  payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [
  uniqueIndex("store_customers_store_id_uq").on(table.storeId, table.id),
  uniqueIndex("store_customers_store_code_uq").on(table.storeId, table.publicCode),
  uniqueIndex("store_customers_store_request_uq").on(table.storeId, table.requestKeyHash),
  index("store_customers_store_name_idx").on(table.storeId, table.nameKey, table.id),
  index("store_customers_store_phone_idx").on(table.storeId, table.phoneKey),
]);

/** Compatibility name for callers that describe the records as profiles. */
export const customerProfiles = storeCustomers;
export type StoreCustomer = typeof storeCustomers.$inferSelect;
