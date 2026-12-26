import { mysqlTable, varchar, text, timestamp, uniqueIndex } from "drizzle-orm/mysql-core";

/** Evidence for newly posted returns; never infer a reversal from legacy totals. */
export const returnPostings = mysqlTable("xm_return_postings", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  returnId: varchar("return_id", { length: 64 }).notNull(),
  postingJson: text("posting_json").notNull(),
  reversalId: varchar("reversal_id", { length: 64 }),
  reversalDate: varchar("reversal_date", { length: 10 }),
  reversalReason: text("reversal_reason"),
  reversedBy: varchar("reversed_by", { length: 128 }),
  resultJson: text("result_json"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => [uniqueIndex("xm_return_postings_scope").on(table.storeId, table.returnId)]);
