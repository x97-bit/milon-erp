import { describe, expect, it, vi } from "vitest";
import { is, Table } from "drizzle-orm";
import * as schema from "../drizzle/schema";
import { TABLES_TO_BACKUP } from "./scheduledBackup";
import fs from "node:fs";
import path from "node:path";

// This suite inspects metadata, not infrastructure. Importing a real pool also starts the Redis client.
vi.mock("./db", () => ({
  db: new Proxy({}, { get: () => { throw new Error("Unexpected DB access in metadata-only suite"); } }),
  pool: { getConnection: () => { throw new Error("Unexpected connection in metadata-only suite"); } },
}));

describe("backup coverage and access contract", () => {
  it("includes every Drizzle table exported by the Milon schema", () => {
    const schemaTables = Object.values(schema).filter((value) => is(value, Table));
    const backedUpTables = new Set(Object.values(TABLES_TO_BACKUP));

    expect(schemaTables.length).toBeGreaterThanOrEqual(70);
    expect(schemaTables.filter((table) => !backedUpTables.has(table))).toEqual([]);
  });

  it("blocks encrypted database backups and private maintenance photos from the public storage proxy", () => {
    const source = fs.readFileSync(path.join(import.meta.dirname, "index.ts"), "utf8");
    expect(source).toContain('["backups/", "maintenance-private/", "attendance-private/", "customer-purchase-private/"].some(prefix => normalizedKey.startsWith(prefix))');
    expect(source).toContain('normalizedKey = decodeURIComponent(key)');
    expect(source).toContain('return res.status(404).json({ error: "Not found" })');
  });

  it("exposes backup monitoring only through the super-admin router", () => {
    const routerSource = fs.readFileSync(path.join(import.meta.dirname, "superAdminRouter.ts"), "utf8");
    expect(routerSource).toContain("...backupMonitoringProcedures");
    const operations = fs.readFileSync(path.join(import.meta.dirname, "backupMonitoringRouter.ts"), "utf8");
    expect(operations).toContain("backupMonitoring: superAdminProcedure.query");
  });
});
