import { describe, expect, it } from "vitest";
import { assessLoyaltyProfileBackupShape, assertPortableCustomerDirectoryPayload, validateCustomerDirectoryRestoreTarget, validateCustomerDirectorySnapshot } from "./backupCustomerDirectory";
const profile = { id: "profile-a", storeId: "store-a", name: "Synthetic", nameKey: "synthetic", phone: null, phoneKey: null, publicCode: "code-a", note: null, requestKeyHash: "a".repeat(64), payloadHash: "b".repeat(64), createdAt: "2026-01-01T00:00:00.000Z" };
const data = () => ({ stores: { rows: [{ id: "store-a" }, { id: "store-b" }] }, store_customers: { rows: [{ ...profile }] }, sales: { rows: [{ id: "sale-a", storeId: "store-a", customerProfileId: "profile-a" }] }, debts: { rows: [] as any[] }, loyalty_customers: { rows: [{ id: 1, storeId: "store-a", customerProfileId: "profile-a" as string | null }] }, points_transactions: { rows: [{ id: 1, storeId: "store-a", customerProfileId: "profile-a" as string | null }] } });
const columns = [{ tableName: "store_customers", columnName: "id" }, ...["sales", "debts", "loyalty_customers", "points_transactions"].map(tableName => ({ tableName, columnName: "customer_profile_id" }))];
describe("customer release encrypted loyalty ownership preflight", () => {
  it("preserves exact profiles plus explicit nullable legacy loyalty, without claiming by shared phone", () => {
    const s = data(); s.points_transactions.rows.push({ id: 2, storeId: "store-b", customerProfileId: null });
    expect(() => validateCustomerDirectorySnapshot(s, "2.1")).not.toThrow();
    expect(() => validateCustomerDirectoryRestoreTarget(s, columns)).not.toThrow();
  });
  it.each(["loyalty_customers", "points_transactions"] as const)("rejects cross-store %s ownership", table => {
    const s = data(); s[table].rows[0].storeId = "store-b";
    expect(() => validateCustomerDirectorySnapshot(s, "2.1")).toThrow(/cross-store/);
  });
  it("rejects duplicate store/profile loyalty, but never merges or changes IDs", () => {
    const s = data(); s.loyalty_customers.rows.push({ ...s.loyalty_customers.rows[0], id: 2 });
    expect(() => validateCustomerDirectorySnapshot(s, "2.1")).toThrow(/Duplicate store-scoped/);
  });
  it("rejects omitted loyalty ownership on installed target before any delete", () => {
    const s: any = data(); delete s.loyalty_customers.rows[0].customerProfileId;
    expect(() => validateCustomerDirectoryRestoreTarget(s, columns)).toThrow(/omitted ownership/);
    delete s.loyalty_customers;
    expect(() => validateCustomerDirectoryRestoreTarget(s, columns)).toThrow(/companion/);
  });
  it("refuses partial loyalty schemas or profile links without directory", () => {
    expect(() => assessLoyaltyProfileBackupShape(columns.filter(c => c.tableName !== "points_transactions"), true)).toThrow(/incomplete/);
    expect(() => assessLoyaltyProfileBackupShape(columns, false)).toThrow(/incomplete/);
    expect(assessLoyaltyProfileBackupShape([], false)).toBe(false);
  });
  it("rejects snapshot links on an old loyalty target rather than silently stripping them", () => {
    expect(() => validateCustomerDirectoryRestoreTarget(data(), columns.slice(0, 3))).toThrow(/match the loyalty/);
  });
  it("profile points invoice must resolve to the same store and exact profile, never a phone match", () => {
    const s: any = data(); s.points_transactions.rows[0].invoiceId = "sale-a";
    expect(() => validateCustomerDirectorySnapshot(s, "2.1")).not.toThrow();
    s.points_transactions.rows[0].invoiceId = "missing-sale";
    expect(() => validateCustomerDirectorySnapshot(s, "2.1")).toThrow(/points invoice ownership/);
    s.points_transactions.rows[0].invoiceId = "sale-a"; s.sales.rows[0].customerProfileId = null;
    expect(() => validateCustomerDirectorySnapshot(s, "2.1")).toThrow(/points invoice ownership/);
  });
  it("duplicate sale IDs are refused before restore", () => {
    const s = data(); s.sales.rows.push({ ...s.sales.rows[0] });
    expect(() => validateCustomerDirectorySnapshot(s, "2.1")).toThrow(/Duplicate customer account/);
  });
  it.each(["publicCode", "requestKeyHash"] as const)("rejects duplicated store-scoped profile %s", key => {
    const s = data(); s.store_customers.rows.push({ ...profile, id: "profile-b", publicCode: key === "publicCode" ? profile.publicCode : "code-b", requestKeyHash: key === "requestKeyHash" ? profile.requestKeyHash : "c".repeat(64) });
    expect(() => validateCustomerDirectorySnapshot(s, "2.1")).toThrow(/Duplicate store-scoped/);
  });
  it.each(["loyaltyCustomers", "loyalty_customers", "pointsTransactions", "points_transactions"])("portable input cannot silently discard %s", key => {
    expect(() => assertPortableCustomerDirectoryPayload({ data: { [key]: [] } })).toThrow(/cannot preserve/);
  });
});
