import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import { getTableColumns } from "drizzle-orm";
import { mysqlTable, varchar } from "drizzle-orm/mysql-core";
import {
  assertCustomerDirectoryConfiguration,
  customerDirectoryEnabled,
  customerDirectoryWritesEnabled,
} from "./customerProfileGate";
import {
  assertCustomerSaleRollout, assertCustomerProfileWritable,
  assertDebtProfileSelection, assertSaleDebtProfileLink,
} from "./customerSaleIdentity";
import { debtAccountMatchesIdentity } from "../shared/debtAccountIdentity";
import { applyCustomerFinancialLegacyProjection } from "./customerFinancialSchema";

afterEach(() => vi.unstubAllEnvs());
const mode = (enabled: string, degraded: string) => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", enabled);
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", degraded);
};

describe("guarded rollback mode contract (no SQL connection)", () => {
  it("requires identity-aware reads when degraded, before database initialization", () => {
    mode("0", "1");
    expect(assertCustomerDirectoryConfiguration).toThrow(/requires MILON_CUSTOMER_DIRECTORY_ENABLED=1/);
    const source = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
    expect(source.indexOf("assertCustomerDirectoryConfiguration();")).toBeLessThan(source.indexOf("mysql.createPool("));
  });
  it.each([["0", "0", false], ["1", "0", true], ["1", "1", false]])("enabled=%s degraded=%s writes=%s", (enabled, degraded, writes) => {
    mode(enabled, degraded);
    expect(assertCustomerDirectoryConfiguration).not.toThrow();
    expect(customerDirectoryWritesEnabled()).toBe(writes);
  });
  it("degraded financial projection still selects profile columns and cannot demote a debtor", () => {
    mode("1", "1");
    const schema = {
      sales: mysqlTable("sales", { id: varchar("id", { length: 64 }), customerProfileId: varchar("customer_profile_id", { length: 64 }) }),
      debts: mysqlTable("debts", { id: varchar("id", { length: 64 }), customerProfileId: varchar("customer_profile_id", { length: 64 }) }),
    };
    applyCustomerFinancialLegacyProjection(schema);
    expect(customerDirectoryEnabled()).toBe(true);
    const db = drizzle.mock();
    for (const table of [schema.sales, schema.debts]) {
      expect(getTableColumns(table)).toHaveProperty("customerProfileId");
      expect(db.select().from(table).toSQL().sql).toContain("customer_profile_id");
    }
  });
  it("degraded provenance reads remain usable but profile mutations do not", () => {
    mode("1", "1");
    const profile = { customerProfileId: "p-a" };
    expect(() => assertSaleDebtProfileLink(profile, profile)).not.toThrow();
    expect(() => assertSaleDebtProfileLink(profile, {})).toThrow();
    expect(() => assertCustomerProfileWritable(profile)).toThrow();
    expect(() => assertDebtProfileSelection(profile, "p-a")).toThrow();
    expect(() => assertCustomerProfileWritable({})).not.toThrow();
    expect(() => assertDebtProfileSelection({}, undefined)).not.toThrow();
  });
  it.each(["cash", "credit", "partial"])("old no-profile %s remains usable in both safe modes", saleType => {
    for (const degraded of ["0", "1"]) {
      mode("1", degraded);
      expect(() => assertCustomerSaleRollout({ saleType })).not.toThrow();
      if (degraded === "1") expect(() => assertCustomerSaleRollout({ saleType, customerProfileId: "p-a" })).toThrow();
    }
  });
  it("shared phone/name never authorize a legacy identity to select a profile account", () => {
    const saved = { customerName: "Same", customerPhone: "077111", customerProfileId: "p-a" };
    const legacy = { customerName: "Same", customerPhone: "٠٧٧-١١١" };
    expect(debtAccountMatchesIdentity(saved, legacy)).toBe(false);
    expect(debtAccountMatchesIdentity(legacy, saved)).toBe(false);
    expect(debtAccountMatchesIdentity(saved, { ...saved, customerProfileId: "p-b" })).toBe(false);
    expect(debtAccountMatchesIdentity(saved, { ...saved, customerName: "Renamed", customerPhone: null })).toBe(true);
    expect(debtAccountMatchesIdentity({ ...legacy, customerPhone: "077111" }, legacy)).toBe(true);
  });
});
