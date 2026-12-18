import { describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { mysqlTable, varchar, getTableConfig } from "drizzle-orm/mysql-core";
import { getTableColumns } from "drizzle-orm";
import { applyCustomerFinancialLegacyProjection, customerProfileBackupColumns } from "./customerFinancialSchema";
import { sales, debts } from "../drizzle/schema";

const make = () => ({
  sales: mysqlTable("sales", { id: varchar("id", { length: 64 }), customerProfileId: varchar("customer_profile_id", { length: 64 }) }),
  debts: mysqlTable("debts", { id: varchar("id", { length: 64 }), customerProfileId: varchar("customer_profile_id", { length: 64 }) }),
  loyaltyCustomers: mysqlTable("loyalty_customers", { id: varchar("id", { length: 64 }), customerProfileId: varchar("customer_profile_id", { length: 64 }) }),
  pointsTransactions: mysqlTable("points_transactions", { id: varchar("id", { length: 64 }), customerProfileId: varchar("customer_profile_id", { length: 64 }) }),
});

describe("customer financial schema baseline projection (SQL compilation only; no connection)", () => {
  it("OFF default SELECT and INSERT exclude undeployed columns for both financial tables", () => {
    const schema = make();
    applyCustomerFinancialLegacyProjection(schema, false);
    const db = drizzle.mock({ schema, mode: "default" });
    for (const table of Object.values(schema)) {
      expect(db.select().from(table).toSQL().sql).not.toContain("customer_profile_id");
      expect(db.insert(table).values({ id: "legacy" }).toSQL().sql).not.toContain("customer_profile_id");
      expect(getTableColumns(table)).not.toHaveProperty("customerProfileId");
    }
  });
  it("ON retains profile columns in reads and new financial inserts", () => {
    const schema = make();
    applyCustomerFinancialLegacyProjection(schema, true);
    const db = drizzle.mock({ schema, mode: "default" });
    for (const table of Object.values(schema)) {
      expect(db.select().from(table).toSQL().sql).toContain("customer_profile_id");
      expect(db.insert(table).values({ id: "new", customerProfileId: "profile-a" }).toSQL().params).toContain("profile-a");
    }
  });
  it("explicit installed backup projections retain all four links even OFF without mutating runtime defaults", () => {
    const schema = make();
    applyCustomerFinancialLegacyProjection(schema, false);
    const db = drizzle.mock({ schema, mode: "default" });
    for (const table of Object.values(schema)) {
      expect(db.select(customerProfileBackupColumns(table)).from(table).toSQL().sql).toContain("customer_profile_id");
      expect(db.select().from(table).toSQL().sql).not.toContain("customer_profile_id");
    }
  });
  it("canonical schema keeps nullable provenance columns and indexes scoped by store then profile", () => {
    for (const table of [sales, debts]) {
      expect(table.customerProfileId.notNull).toBe(false);
      const config = getTableConfig(table);
      const index = config.indexes.find(index => index.config.name.includes("store_profile"));
      expect(index?.config.columns.slice(0, 2).map((column: any) => column.name)).toEqual(["store_id", "customer_profile_id"]);
    }
  });
});
