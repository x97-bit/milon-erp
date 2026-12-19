import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ db: {}, pool: {} }));
import { backupCatalogForRequestSchema, TABLES_TO_BACKUP } from "./scheduledBackup";
const both = ["renewal_requests", "renewal_request_events"];

describe("encrypted backup registration for optional request schema", () => {
  it("keeps all existing tables on the old schema with requests off", () => {
    const catalog = backupCatalogForRequestSchema([], false);
    expect(Object.keys(catalog).sort()).toEqual(Object.keys(TABLES_TO_BACKUP).filter(name => !both.includes(name)).sort());
  });
  it.each([true, false])("includes existing requests and receipts regardless of accepting requests: %s", enabled => {
    const catalog = backupCatalogForRequestSchema(both, enabled);
    expect(catalog).toBe(TABLES_TO_BACKUP);
    for (const name of both) expect(catalog[name]).toBeDefined();
  });
  it.each(both)("rejects an apparently complete backup with only %s present", one => {
    for (const enabled of [false, true]) expect(() => backupCatalogForRequestSchema([one], enabled)).toThrow(/incomplete/);
  });
  it("fails closed when request processing is enabled but the schema is missing", () => {
    expect(() => backupCatalogForRequestSchema([], true)).toThrow(/incomplete/);
  });
});
