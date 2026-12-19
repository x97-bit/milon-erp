import { mysqlTable, primaryKey, varchar } from 'drizzle-orm/mysql-core';

/** Positive evidence of a walk-in; a missing profile alone is NOT evidence. */
export const customerGuestSales = mysqlTable('customer_guest_sales', {
  storeId: varchar('store_id', { length: 64 }).notNull(),
  saleId: varchar('sale_id', { length: 64 }).notNull(),
}, table => [primaryKey({ columns: [table.storeId, table.saleId] })]);
