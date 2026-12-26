import { describe, expect, it, afterAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

/**
 * Journal numbering on a real MySQL 8 test database (migration 0061 applied).
 * Uses synthetic store ids only and removes its own rows afterwards.
 */
assertDatabaseIntegrationEnvironment();

describe("journal numbering on isolated MySQL", () => {
  const stores: string[] = [];
  let db: typeof import("./db")["db"];
  let schema: typeof import("./db")["schema"];

  async function load() {
    if (!db) ({ db, schema } = await import("./db"));
    const { addJournalEntry } = await import("./financePostingService");
    return addJournalEntry;
  }
  function newStore(prefix: string) {
    const id = `it-journal-${prefix}-${nanoid(8)}`;
    stores.push(id);
    return id;
  }
  async function numbers(storeId: string) {
    const rows = await db.select({ seq: schema.journalEntries.sequenceNumber })
      .from(schema.journalEntries)
      .where(eq(schema.journalEntries.storeId, storeId));
    return rows.map((r) => Number(r.seq)).sort((a, b) => a - b);
  }
  async function counter(storeId: string) {
    const [row] = await db.select({ last: schema.journalSequences.lastSequence })
      .from(schema.journalSequences)
      .where(eq(schema.journalSequences.storeId, storeId));
    return Number(row?.last);
  }

  afterAll(async () => {
    for (const storeId of stores) {
      await db.delete(schema.journalEntries).where(eq(schema.journalEntries.storeId, storeId));
      await db.delete(schema.journalSequences).where(eq(schema.journalSequences.storeId, storeId));
    }
  });

  it("gives 20 simultaneous postings of a new store the numbers 1..20 exactly once", async () => {
    const addJournalEntry = await load();
    const storeId = newStore("burst");
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => addJournalEntry({
      storeId, userId: "it-user", entryType: "deposit", description: `burst ${i}`, debitAmountIQD: 1000,
    })));
    expect(results.map((r) => r.sequenceNumber).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(await numbers(storeId)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(await counter(storeId)).toBe(20);
  });

  it("continues an existing store's numbering when its counter row does not exist yet", async () => {
    const addJournalEntry = await load();
    const storeId = newStore("seed");
    for (const seq of [1, 2, 3, 4, 5]) {
      await db.insert(schema.journalEntries).values({
        id: nanoid(), storeId, userId: "it-user", sequenceNumber: seq, entryDate: "2026-10-01",
        entryType: "deposit", description: `legacy ${seq}`, debitAmountIQD: 1, creditAmountIQD: 0,
      } as any);
    }
    const r = await addJournalEntry({ storeId, userId: "it-user", entryType: "deposit", description: "after legacy", debitAmountIQD: 1 });
    expect(r.sequenceNumber).toBe(6);
    expect(await counter(storeId)).toBe(6);
  });

  it("moves a counter that fell behind past numbers written without it, under concurrency", async () => {
    const addJournalEntry = await load();
    const storeId = newStore("drift");
    for (let i = 0; i < 3; i++) {
      await addJournalEntry({ storeId, userId: "it-user", entryType: "deposit", description: `base ${i}`, debitAmountIQD: 1 });
    }
    // Simulate the previous release writing 4..7 directly while the counter stayed at 3.
    for (const seq of [4, 5, 6, 7]) {
      await db.insert(schema.journalEntries).values({
        id: nanoid(), storeId, userId: "it-user", sequenceNumber: seq, entryDate: "2026-10-01",
        entryType: "deposit", description: `old release ${seq}`, debitAmountIQD: 1, creditAmountIQD: 0,
      } as any);
    }
    expect(await counter(storeId)).toBe(3);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => addJournalEntry({
      storeId, userId: "it-user", entryType: "deposit", description: `after drift ${i}`, debitAmountIQD: 1,
    })));
    expect(results.map((r) => r.sequenceNumber).sort((a, b) => a - b)).toEqual([8, 9, 10, 11, 12, 13]);
    expect(await numbers(storeId)).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
    expect(await counter(storeId)).toBe(13);
  });

  it("rejects a duplicate journal number at the database level", async () => {
    await load();
    const storeId = newStore("unique");
    const row = { storeId, userId: "it-user", sequenceNumber: 1, entryDate: "2026-10-01", entryType: "deposit", description: "dup", debitAmountIQD: 1, creditAmountIQD: 0 };
    await db.insert(schema.journalEntries).values({ id: nanoid(), ...row } as any);
    await expect(db.insert(schema.journalEntries).values({ id: nanoid(), ...row } as any)).rejects.toThrow();
    const [dups] = await db.select({ n: sql<number>`COUNT(*)` }).from(schema.journalEntries).where(eq(schema.journalEntries.storeId, storeId));
    expect(Number(dups.n)).toBe(1);
  });
});
