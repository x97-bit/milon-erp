import { index, mysqlTable, primaryKey, varchar } from "drizzle-orm/mysql-core";

/** Additive, opt-in ownership evidence for standalone contracts only. No synthetic sale. */
export const customerContractLinks = mysqlTable("customer_contract_links", {
  storeId: varchar("store_id", { length: 64 }).notNull(),
  installmentId: varchar("installment_id", { length: 64 }).notNull(),
  customerProfileId: varchar("customer_profile_id", { length: 64 }).notNull(),
}, table => [
  primaryKey({ columns: [table.storeId, table.installmentId] }),
  index("customer_contract_links_profile_idx").on(table.storeId, table.customerProfileId),
]);
