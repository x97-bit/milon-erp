import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import * as schema from "../drizzle/schema";
import { createFinancePostingService } from "./financePostingService";

/**
 * Journal numbering must be gap-free per store and safe under concurrency.
 * reserveJournalSequence reads the store's highest number (index lookup), then
 * creates-or-increments the counter with one INSERT ... ON DUPLICATE KEY UPDATE
 * that locks only the counter row until commit (no gap lock, so first postings
 * of a new store cannot deadlock), reads its own write, and moves a counter
 * that fell behind past existing numbers. Real MySQL concurrency is covered by
 * server/journalSequence.integration.ts.
 */

// Exercise the real reservation implementation, without constructing pool/cache
// dependencies that are unrelated to numbering. All SQL still uses real metadata.
const { reserveJournalSequence } = createFinancePostingService({
  schema,
  db: {} as any,
  lockStoreFinance: vi.fn(),
  resolveOperationalAttribution: vi.fn(),
  assertAccountingPeriodOpen: vi.fn(),
  parseCanonicalBusinessDate: vi.fn(),
});

type Step = { kind: "update" | "select" | "execute"; result: unknown; reject?: boolean };

function executor(steps: Step[]) {
  const calls: string[] = [];
  const next = (kind: Step["kind"]) => {
    const step = steps.shift();
    if (!step || step.kind !== kind) throw new Error(`unexpected ${kind}; next planned ${step?.kind}`);
    calls.push(kind);
    return step.reject ? Promise.reject(step.result) : Promise.resolve(step.result);
  };
  const selectChain = () => {
    const chain: any = {};
    chain.from = () => chain;
    chain.where = () => chain;
    chain.limit = () => next("select");
    chain.then = (resolve: any, reject: any) => next("select").then(resolve, reject);
    return chain;
  };
  return {
    calls,
    rollback: vi.fn(() => { throw new Error("caller owns rollback"); }),
    update: vi.fn(() => ({ set: () => ({ where: () => next("update") }) })),
    select: vi.fn(selectChain),
    execute: vi.fn(() => next("execute")),
  };
}

describe("atomic journal sequence reservation", () => {
  it("increments an existing store counter and returns the reserved number", async () => {
    const tx = executor([
      { kind: "select", result: [{ seq: 17 }] },
      { kind: "execute", result: [{ affectedRows: 2 }] }, // MySQL reports 2 for an ON DUPLICATE update
      { kind: "select", result: [{ lastSequence: 18 }] },
    ]);
    await expect(reserveJournalSequence("store-a", tx)).resolves.toBe(18);
    expect(tx.calls).toEqual(["select", "execute", "select"]);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it("creates a missing counter seeded from the store's highest existing number", async () => {
    const tx = executor([
      { kind: "select", result: [{ seq: 6 }] },
      { kind: "execute", result: [{ affectedRows: 1 }] },
      { kind: "select", result: [{ lastSequence: 7 }] },
    ]);
    await expect(reserveJournalSequence("store-b", tx)).resolves.toBe(7);
    expect(tx.calls).toEqual(["select", "execute", "select"]);
  });

  it("starts a brand-new store at entry 1", async () => {
    const tx = executor([
      { kind: "select", result: [{ seq: null }] },
      { kind: "execute", result: { affectedRows: 1 } },
      { kind: "select", result: [{ lastSequence: 1 }] },
    ]);
    await expect(reserveJournalSequence("store-new", tx)).resolves.toBe(1);
  });

  it("moves a counter that fell behind past entries written without it", async () => {
    // e.g. the previous release posted entries 19-21 during the deploy window.
    const tx = executor([
      { kind: "select", result: [{ seq: 21 }] },
      { kind: "execute", result: [{ affectedRows: 2 }] },
      { kind: "select", result: [{ lastSequence: 19 }] },
      { kind: "update", result: [{ affectedRows: 1 }] },
    ]);
    await expect(reserveJournalSequence("store-a", tx)).resolves.toBe(22);
    expect(tx.calls).toEqual(["select", "execute", "select", "update"]);
  });

  it("refuses to post when no counter row could be reserved", async () => {
    const tx = executor([
      { kind: "select", result: [{ seq: 3 }] },
      { kind: "execute", result: [{ affectedRows: 0 }] },
      { kind: "select", result: [] },
    ]);
    await expect(reserveJournalSequence("store-c", tx)).rejects.toThrow("تعذر حجز رقم القيد اليومي");
  });

  it("keeps posting with the previous numbering if migration 0061 is not applied yet", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const missing = Object.assign(new Error("Failed query"), { cause: { errno: 1146, code: "ER_NO_SUCH_TABLE" } });
    const tx = executor([
      { kind: "select", result: [{ seq: 41 }] },
      { kind: "execute", result: missing, reject: true },
    ]);
    await expect(reserveJournalSequence("store-d", tx)).resolves.toBe(42);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("does not hide other database errors", async () => {
    const deadlock = Object.assign(new Error("Failed query"), { cause: { errno: 1213, code: "ER_LOCK_DEADLOCK" } });
    const tx = executor([
      { kind: "select", result: [{ seq: 2 }] },
      { kind: "execute", result: deadlock, reject: true },
    ]);
    await expect(reserveJournalSequence("store-e", tx)).rejects.toBe(deadlock);
  });
});

describe("journal numbering schema and migration contract", () => {
  const schemaSource = readFileSync("drizzle/schema.ts", "utf8");
  const migration = readFileSync("drizzle/migrations/0061_fantastic_wind_dancer.sql", "utf8");
  const routerSource = readFileSync("server/cashRegisterRouter.ts", "utf8");
  const serviceSource = readFileSync("server/financePostingService.ts", "utf8");

  it("enforces one journal number per store at the database level", () => {
    expect(schemaSource).toContain('uniqueIndex("journal_store_seq_unique").on(table.storeId, table.sequenceNumber)');
    expect(schemaSource).toContain('export const journalSequences = mysqlTable("journal_sequences"');
  });

  it("seeds every store counter from its current maximum and adds the unique index before dropping the old one", () => {
    const seed = migration.indexOf("INSERT INTO `journal_sequences`");
    const unique = migration.indexOf("ADD CONSTRAINT `journal_store_seq_unique` UNIQUE(`store_id`,`sequence_number`)");
    const drop = migration.indexOf("DROP INDEX `journal_seq_idx`");
    expect(seed).toBeGreaterThan(0);
    expect(migration).toContain("COALESCE(MAX(`sequence_number`), 0) FROM `journal_entries` WHERE `store_id` IS NOT NULL GROUP BY `store_id`");
    expect(unique).toBeGreaterThan(seed);
    expect(drop).toBeGreaterThan(unique);
  });

  it("can be re-run safely after a partial failure and never moves a counter backwards", () => {
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `journal_sequences`");
    expect(migration).toContain("ON DUPLICATE KEY UPDATE `last_sequence` = GREATEST(`last_sequence`, VALUES(`last_sequence`))");
  });

  it("reserves with one atomic upsert instead of an unlocked MAX()+1 read", () => {
    expect(routerSource).toMatch(/export \{[^}]*reserveJournalSequence[^}]*\} from "\.\/financePostingService"/);
    const body = serviceSource.slice(serviceSource.indexOf("async function reserveJournalSequence("));
    expect(body).toContain("ON DUPLICATE KEY UPDATE last_sequence = last_sequence + 1");
    expect(body).not.toContain("INSERT IGNORE INTO journal_sequences");
    const add = serviceSource.slice(serviceSource.indexOf("async function addJournalEntry("));
    expect(add).toContain("reserveJournalSequence(");
    expect(add).toContain("db.transaction(");
    expect(add.slice(0, 2500)).not.toMatch(/MAX\(\$\{schema\.journalEntries\.sequenceNumber\}\)\s*\+\s*1/);
  });
});
