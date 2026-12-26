import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareSchema, expectedSchema, isComplete, type PhysicalSchema } from "./schemaCompleteness";
// @ts-expect-error plain ESM script without type declarations
import { COMPATIBILITY_MANIFEST, COMPLETION_OBJECTS, COMPLETION_STAGE } from "../scripts/bootstrap-empty-database.mjs";
import { selectCompletionManifest } from "../scripts/v4schema-manifest.mjs";

const root = path.resolve(import.meta.dirname, "..");
const createdBy = (sql: string) =>
  Array.from(sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?`([a-z0-9_]+)`/gi), (m) => m[1]);
function physicalFrom(tables: ReturnType<typeof expectedSchema>): PhysicalSchema {
  return {
    columns: tables.flatMap((t) => t.columns.map((column) => ({ table: t.name, column }))),
    indexes: tables.flatMap((t) =>
      t.indexes.flatMap((i) => i.columns.map((column, n) => ({ table: t.name, index: i.name, column, seq: n + 1, nonUnique: i.unique ? 0 : 1 }))),
    ),
  };
}

describe("schema completeness contract (DBP-01/02, BRN-01)", () => {
  const expected = expectedSchema();

  it("declares every application table, including full-day approvals", () => {
    expect(expected.length).toBeGreaterThanOrEqual(110);
    expect(expected.map((t) => t.name)).toContain("attendance_full_day_approvals");
  });

  it("an identical physical schema is complete; every kind of gap is reported", () => {
    expect(isComplete(compareSchema(expected, physicalFrom(expected)))).toBe(true);
    const physical = physicalFrom(expected.filter((t) => t.name !== "attendance_full_day_approvals"));
    physical.columns = physical.columns.filter((c) => !(c.table === "hr_payroll" && c.column === "calculation_snapshot"));
    const target = expected.find((t) => t.indexes.length > 0 && t.name !== "attendance_full_day_approvals")!;
    const dropped = target.indexes[0].name;
    physical.indexes = physical.indexes.filter((i) => !(i.table === target.name && i.index === dropped));
    const gap = compareSchema(expected, physical);
    expect(gap.missingTables).toEqual(["attendance_full_day_approvals"]);
    expect(gap.missingColumns).toEqual(["hr_payroll.calculation_snapshot"]);
    expect(gap.missingIndexes).toEqual([`${target.name}.${dropped}`]);
    expect(isComplete(gap)).toBe(false);
  });

  it("reports an index with the right name but the wrong columns or uniqueness", () => {
    const table = expected.find((t) => t.indexes.some((i) => i.unique))!;
    const idx = table.indexes.find((i) => i.unique)!;
    const physical = physicalFrom(expected);
    physical.indexes = physical.indexes.map((r) => (r.table === table.name && r.index === idx.name ? { ...r, nonUnique: 1 } : r));
    expect(compareSchema(expected, physical).indexMismatches).toHaveLength(1);
  });

  it("every declared table is created by the journal or by the pinned completion stage (no test-only DDL)", () => {
    const migrations = path.join(root, "drizzle/migrations");
    const journal = readdirSync(migrations).filter((f) => f.endsWith(".sql")).flatMap((f) => createdBy(readFileSync(path.join(migrations, f), "utf8")));
    const stage = (COMPLETION_STAGE as Array<{ file: string }>).flatMap(({ file }) =>
      createdBy(readFileSync(path.join(root, "deploy/compatibility", file), "utf8")),
    );
    const supported = new Set([...journal, ...stage]);
    const orphans = expected.map((t) => t.name).filter((name) => !supported.has(name));
    expect(orphans).toEqual([]);
    expect(new Set(stage)).toEqual(new Set(COMPLETION_OBJECTS.tables));
    expect(readdirSync(path.join(root, "scripts/ci"))).not.toContain("test-schema-extras.sql");
  });

  it("pins every completion-stage file to its reviewed SHA-256 and covers every standalone file", () => {
    const files = readdirSync(path.join(root, "deploy/compatibility")).filter((f) => f.endsWith(".sql")).sort();
    expect(COMPATIBILITY_MANIFEST.map((s: { file: string }) => s.file).sort()).toEqual(files);
    expect(new Set(COMPATIBILITY_MANIFEST.map((s: { file: string }) => s.file)).size).toBe(files.length);
    expect(COMPLETION_STAGE).toHaveLength(16);
    expect(COMPATIBILITY_MANIFEST).toHaveLength(31);
    expect(COMPATIBILITY_MANIFEST.filter((s: { requirement: string }) => s.requirement === "development")).toHaveLength(8);
    expect(selectCompletionManifest({}, { all: true }).map(s => s.file)).toEqual(COMPLETION_STAGE.map((s: { file: string }) => s.file));
    for (const { file, sha256 } of COMPATIBILITY_MANIFEST as Array<{ file: string; sha256: string }>) {
      const bytes = readFileSync(path.join(root, "deploy/compatibility", file));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
    }
  });

  it("catalogues every extension table without turning manual-review assets into automatic DDL", () => {
    const catalog = new Set(expectedSchema({ includeExtensions: true }).map(table => table.name));
    for (const entry of COMPATIBILITY_MANIFEST as Array<{ file: string; tables: string[]; application: string }>) {
      const created = createdBy(readFileSync(path.join(root, "deploy/compatibility", entry.file), "utf8").replace(/CREATE TABLE (?:IF NOT EXISTS )?([a-z0-9_]+)\s*\(/gi, "CREATE TABLE `$1` ("));
      expect(new Set(created), entry.file).toEqual(new Set(entry.tables));
      for (const table of entry.tables) expect(catalog.has(table), `${entry.file}:${table}`).toBe(true);
      if (entry.application !== "completion") expect(COMPLETION_STAGE.some((stage: { file: string }) => stage.file === entry.file)).toBe(false);
    }
  });

  it("db:push refuses anything but a loopback milon_*_test database, before drizzle-kit runs", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["db:push"].startsWith("node scripts/guard-db-push.mjs && ")).toBe(true);
    const guard = path.join(root, "scripts/guard-db-push.mjs");
    const run = (DATABASE_URL: string) => spawnSync(process.execPath, [guard], { env: { PATH: process.env.PATH, DATABASE_URL }, encoding: "utf8", timeout: 10_000 });
    for (const bad of ["", "mysql://u:p@db.example.com:3306/milon_store_test", "mysql://u:p@127.0.0.1:3306/milon_production", "mysql://u:p@127.0.0.1:3306/customers"]) {
      const r = run(bad);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("db:push refused");
      expect(r.stderr).not.toContain("u:p@");
    }
    expect(run("mysql://u:p@127.0.0.1:3306/milon_local_test").status).toBe(0);
  });

  it("the read-only verifier refuses an unconfirmed non-test target before connecting", () => {
    const tsx = path.join(root, "node_modules/.bin/tsx");
    const r = spawnSync(tsx, [path.join(root, "scripts/verify-schema-completeness.mts")], {
      cwd: root,
      env: { PATH: process.env.PATH, SCHEMA_VERIFY_DATABASE_URL: "mysql://u:p@db.example.com:3306/milon_live" },
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Refusing");
    expect(r.stderr + r.stdout).not.toContain("u:p@");
    const source = readFileSync(path.join(root, "scripts/verify-schema-completeness.mts"), "utf8");
    expect(source).toContain("SET SESSION TRANSACTION READ ONLY");
    expect(source).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\b/);
  });
});
