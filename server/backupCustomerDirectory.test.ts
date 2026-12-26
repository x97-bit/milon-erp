import { describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
vi.mock("./db", () => ({ db: {}, pool: {} }));
import { backupCatalogForInstalledSchema, TABLES_TO_BACKUP, validateBackupForRestore } from "./scheduledBackup";
import { encrypt } from "./utils/encryption";
import { assessCustomerDirectoryBackupShape, assertPortableCustomerDirectoryPayload, CUSTOMER_DIRECTORY_BACKUP_TABLE,
  PORTABLE_CUSTOMER_COLUMNS, readCustomerDirectoryBackupShape, validateCustomerDirectoryRestoreTarget, validateCustomerDirectorySnapshot } from "./backupCustomerDirectory";

import { fullCatalogFixture } from "./backupFullCatalogFixture";

const columns = [
  { tableName: "store_customers", columnName: "id" },
  { tableName: "sales", columnName: "customer_profile_id" },
  { tableName: "debts", columnName: "customer_profile_id" },
];
const data = () => ({
  stores: { count: 2, rows: [{ id: "store-a" }, { id: "store-b" }] },
  store_customers: { count: 1, rows: [{ id: "profile-a", storeId: "store-a", name: "Synthetic Customer",
    nameKey: "synthetic customer", phone: null, phoneKey: null, publicCode: "profile-code-a", note: null,
    requestKeyHash: "a".repeat(64), payloadHash: "b".repeat(64), createdAt: "2026-01-01T00:00:00.000Z" }] },
  sales: { count: 1, rows: [{ id: "sale-a", storeId: "store-a", customerProfileId: "profile-a" }] },
  debts: { count: 1, rows: [{ id: "debt-a", storeId: "store-a", customerProfileId: "profile-a" }] },
});

describe("customer directory full-backup integrity", () => {
  it("registers the actual physical table, not an assumed alias", () => {
    expect(CUSTOMER_DIRECTORY_BACKUP_TABLE).toBe(getTableName(storeCustomers));
    expect(TABLES_TO_BACKUP.store_customers).toBe(storeCustomers);
  });
  it("omits the optional table on the old schema and preserves it when installed with the gate OFF", () => {
    expect(backupCatalogForInstalledSchema([], false, {})).not.toHaveProperty("store_customers");
    expect(backupCatalogForInstalledSchema(["store_customers"], false, {}, columns)).toHaveProperty("store_customers", storeCustomers);
  });
  it.each([
    [[], [], true],
    [["store_customers"], [], false],
    [[], columns.slice(1), false],
    [["store_customers"], columns.slice(0, 2), false],
  ])("refuses incomplete or enabled-but-uninstalled schemas", (tables, physical, enabled) => {
    expect(() => assessCustomerDirectoryBackupShape(tables as string[], physical as typeof columns, enabled as boolean)).toThrow(/incomplete/);
  });
  it("refuses unverifiable schema responses instead of assuming no profiles", async () => {
    await expect(readCustomerDirectoryBackupShape({ execute: async () => ({}) }, false)).rejects.toThrow(/could not be verified/);
    await expect(readCustomerDirectoryBackupShape({ execute: async () => [[], []] }, false)).resolves.toEqual({ installed: false });
  });
  it("accepts same-store sale/debt links and explicit NULL", () => {
    const snapshot = data();
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).not.toThrow();
    (snapshot.debts.rows[0] as any).customerProfileId = null;
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).not.toThrow();
  });
  it.each(["sales", "debts"])("rejects missing and cross-store %s profile links without PII in errors", table => {
    for (const values of [{ customerProfileId: "missing" }, { storeId: "store-b" }, { customerProfileId: "x".repeat(65) }]) {
      const snapshot = data();
      Object.assign(snapshot[table as "sales" | "debts"].rows[0], values, { customerName: "PII-NAME", customerPhone: "PII-PHONE" });
      expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/reference/);
      try { validateCustomerDirectorySnapshot(snapshot, "2.1"); } catch (error) {
        expect(String(error)).not.toMatch(/PII-NAME|PII-PHONE|missing/);
      }
    }
  });
  it.each(["", "x".repeat(65), " control\n", 123])("rejects invalid profile identifiers", id => {
    const snapshot = data();
    (snapshot.store_customers.rows[0] as any).id = id;
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/identifier/);
  });
  it("rejects duplicate profiles, unowned stores and missing companion tables", () => {
    const duplicate = data(); duplicate.store_customers.rows.push({ ...duplicate.store_customers.rows[0] });
    expect(() => validateCustomerDirectorySnapshot(duplicate, "2.1")).toThrow(/duplicate/);
    const unowned = data(); unowned.store_customers.rows[0].storeId = "absent-store";
    expect(() => validateCustomerDirectorySnapshot(unowned, "2.1")).toThrow(/unowned/);
    const missing = data() as any; delete missing.debts;
    expect(() => validateCustomerDirectorySnapshot(missing, "2.1")).toThrow(/companion/);
  });
  it("rejects omitted link columns even if profile IDs are otherwise valid", () => {
    const snapshot = data(); delete (snapshot.sales.rows[0] as any).customerProfileId;
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/omitted/);
  });
  it("refuses incomplete profile projections before omitted nullable notes or hashes can be lost", () => {
    for (const column of ["note", "requestKeyHash", "payloadHash", "phoneKey"]) {
      const snapshot = data(); delete (snapshot.store_customers.rows[0] as any)[column];
      expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/every profile column/);
    }
  });
  it.each(["3.0", "2.2", 2, null])("rejects unsupported full backup versions", version => {
    expect(() => validateCustomerDirectorySnapshot(data(), version)).toThrow(/version/);
  });
  it("accepts versionless legacy envelopes but never legacy profile/link payloads", () => {
    expect(() => validateCustomerDirectorySnapshot({ sales: { rows: [{ id: "legacy-sale" }] } }, undefined)).not.toThrow();
    expect(() => validateCustomerDirectorySnapshot(data(), "2.0")).toThrow(/version/);
    expect(() => validateCustomerDirectorySnapshot({ sales: { rows: [{ customerProfileId: "profile-a" }] } }, "2.0")).toThrow(/profile table/);
    expect(() => validateCustomerDirectorySnapshot({ sales: { rows: [] } }, "2.1")).toThrow(/profile table/);
  });
  it("refuses either restore-generation mismatch before any target writes", () => {
    expect(() => validateCustomerDirectoryRestoreTarget(data(), columns)).not.toThrow();
    expect(() => validateCustomerDirectoryRestoreTarget(data(), [])).toThrow(/must match/);
    expect(() => validateCustomerDirectoryRestoreTarget({ sales: { rows: [] } }, columns)).toThrow(/must match/);
    expect(() => validateCustomerDirectoryRestoreTarget(data(), columns.slice(0, 2))).toThrow(/incomplete/);
  });
  it("applies checks to decrypted envelopes, not just the helper", () => {
    const original = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "synthetic-directory-backup-key";
    try {
      const snapshot = fullCatalogFixture(data());
      const envelope = (version: string) => encrypt(JSON.stringify({ metadata: { version, encryption: "aes-256-gcm", tables: Object.keys(snapshot).length, totalRows: Object.values(snapshot).reduce((n: number, t: any) => n + t.rows.length, 0) }, data: snapshot }));
      expect(validateBackupForRestore(envelope("2.1")).data.store_customers.rows).toEqual(snapshot.store_customers.rows);
      expect(() => validateBackupForRestore(envelope("3.0"))).toThrow(/version/);
      snapshot.debts.rows[0].storeId = "store-b";
      expect(() => validateBackupForRestore(envelope("2.1"))).toThrow(/cross-store/);
    } finally { if (original === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; }
  });
});

describe("customer directory portable preservation", () => {
  it.each(["storeCustomers", "store_customers", "customerProfiles", "customer_profiles", "debtProfileLinks"])("refuses raw %s before unknown-key stripping", key => {
    expect(() => assertPortableCustomerDirectoryPayload({ data: { [key]: [] } })).toThrow(/cannot preserve/);
  });
  it.each(["customerProfileId", "customer_profile_id"])("refuses links in any section including unsupported debts: %s", key => {
    expect(() => assertPortableCustomerDirectoryPayload({ data: { debts: [{ [key]: "foreign-profile" }] } })).toThrow(/cannot preserve/);
    expect(() => assertPortableCustomerDirectoryPayload({ data: { sales: [{ [key]: null }] } })).toThrow(/cannot preserve/);
  });
  it("permits legacy profile-free portable imports only", () => {
    expect(() => assertPortableCustomerDirectoryPayload({ version: "2.0", data: { sales: [{ id: "legacy-sale" }] } })).not.toThrow();
    expect(() => assertPortableCustomerDirectoryPayload({ data: {} })).not.toThrow();
    for (const version of ["2.1", "3.0", 2]) expect(() => assertPortableCustomerDirectoryPayload({ version, data: {} })).toThrow(/version/);
  });
  it("exports only the minimal profile fields, never private notes, search keys or request/payload hashes", () => {
    expect(Object.keys(PORTABLE_CUSTOMER_COLUMNS)).toEqual(["id", "storeId", "name", "phone", "publicCode", "createdAt"]);
  });
});
