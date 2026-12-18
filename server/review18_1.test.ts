import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql-proxy";
import { lockSalesInvoiceSequence, nextSalesInvoiceNumber } from "./salesInvoiceSequence";

// Real Drizzle query generation and result mapping; ONLY database execution is
// replaced. No db.ts import, connections, environment secrets, or live services.
class MemoryTransactions {
  invoices: string[];
  mutexExists = false;
  suffix: string | null = null;
  mutexIdentity = ["system", "sales_sn_sequence_lock"];
  calls: Array<{ sql: string; params: unknown[]; transaction: number }> = [];
  private queue: Promise<void> = Promise.resolve();
  private nextId = 0;

  constructor(invoices: string[] = []) { this.invoices = [...invoices]; }

  async transaction<T>(callback: (tx: ReturnType<typeof drizzle>, stage: (invoice: string) => void) => Promise<T>) {
    const transaction = this.nextId++;
    const snapshot = [...this.invoices]; // deliberately captured BEFORE waiting
    let release: (() => void) | undefined;
    let locked = false;
    let pending: string | undefined;
    let reserved: string | undefined;
    const tx = drizzle(async (sql, params) => {
      this.calls.push({ sql, params, transaction });
      if (/^INSERT INTO `settings`/.test(sql)) {
        expect(sql).toContain("ON DUPLICATE KEY UPDATE id = id");
        expect(params).toEqual(["system:sales:SN:sequence", "system", "sales_sn_sequence_lock"]);
        const prior = this.queue;
        this.queue = new Promise<void>(resolve => { release = resolve; });
        await prior;
        locked = true;
        this.mutexExists = true;
        return { rows: [{ insertId: 0, affectedRows: 1 }] };
      }
      if (sql.includes('from `settings`')) {
        expect(locked).toBe(true);
        expect(sql).toMatch(/limit \? for update$/);
        return { rows: this.mutexExists ? [[...this.mutexIdentity, this.suffix]] : [] };
      }
      if (sql.startsWith('update `settings`')) {
        expect(locked).toBe(true);
        expect(params[1]).toBe('system:sales:SN:sequence');
        reserved = String(params[0]);
        return { rows: [{ affectedRows: 1 }] };
      }
      if (sql.includes('from `sales`') && sql.includes(' in (')) {
        expect(locked).toBe(true);
        expect(sql).toMatch(/limit \? for update$/);
        const found = this.invoices.find(v => params.includes(v));
        return { rows: found ? [[found]] : [] };
      }
      if (sql.includes('from `sales`')) {
        expect(locked).toBe(true);
        const recover = sql.includes("REGEXP '^S[NE][0-9]*$'");
        if (!recover) {
          expect(sql).toContain("REGEXP '^SN[0-9]*$'");
          expect(sql).toContain("= BINARY 'SN'");
        }
        expect(sql).toContain("AS DECIMAL(65, 0)");
        expect(sql).toContain("CASE WHEN CHAR_LENGTH(");
        expect(sql).not.toMatch(/MAX\(|store_id|select.*select/i);
        expect(sql).toMatch(/limit \? for update$/);
        // Model current reads separately from an old Repeatable Read snapshot.
        const source = sql.endsWith("for update") ? this.invoices : snapshot;
        const ordered = source.filter(invoice => (recover ? /^S[NE][0-9]*$/ : /^SN[0-9]*$/).test(invoice)).sort((a, b) => {
          const x = BigInt(a.slice(2) || "0"), y = BigInt(b.slice(2) || "0");
          return x === y ? a.localeCompare(b) : x > y ? -1 : 1;
        });
        return { rows: ordered.length ? [[ordered[0]]] : [] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    });
    try {
      const result = await callback(tx, invoice => { pending = invoice; });
      if (pending) {
        if (this.invoices.includes(pending)) throw new Error("global unique violation");
        expect(reserved).toBe(pending.slice(2));
        this.suffix = reserved!;
        this.invoices.push(pending);
      }
      return result;
    } finally { release?.(); }
  }

  sale() {
    return this.transaction(async (tx, stage) => {
      const last = await lockSalesInvoiceSequence(tx);
      const invoice = await nextSalesInvoiceNumber(tx, last);
      await Promise.resolve(); // let other stores wait BEFORE this insert commits
      stage(invoice);
      return invoice;
    });
  }
}

describe("review18 #1: global SN invoice sequence", () => {
  it.each([
    [[], "SN0001"],
    [["SN"], "SN0001"],
    [["SN0000", "SN0", "SN000000"], "SN0001"],
    [["SN0099", "SN0100"], "SN0101"],
    [["SN9999", "SN10000"], "SN10001"],
    [["SN9999", "SN099999", "SN100000"], "SN100001"],
    [["SN0007", "SNX99999", "SN123garbage", "SN-99", "SN12.5", "sn9000", "AB99999"], "SN0008"],
    [["SN9007199254740993"], "SN9007199254740994"],
    [["SN999999999999999998"], "SN999999999999999999"],
  ])("uses numeric suffixes and preserves existing formatting: %j", async (history, expected) => {
    const database = new MemoryTransactions(history);
    expect(await database.sale()).toBe(expected);
    expect(database.invoices.slice(0, history.length)).toEqual(history);
    expect(database.calls).toHaveLength(5);
    expect(database.calls[0].sql).toMatch(/^INSERT INTO `settings`/);
  });

  it("preserves the high water mark after exchange and uses indexed checks on the hot path", async () => {
    const database = new MemoryTransactions(["SN9999", "SE10000"]);
    expect(await database.sale()).toBe("SN10001");
    database.invoices[2] = "SE10001";
    const mark = database.calls.length;
    expect(await database.sale()).toBe("SN10002");
    expect(database.calls.slice(mark).some(call => call.sql.includes("REGEXP"))).toBe(false);
    database.suffix = "9999";
    expect(await database.sale()).toBe("SN10003");
  });

  it("serializes the first invoice from multiple stores even when sales AND mutex start empty", async () => {
    const database = new MemoryTransactions();
    const issued = await Promise.all(Array.from({ length: 16 }, () => database.sale()));
    expect(issued).toEqual(Array.from({ length: 16 }, (_, i) => `SN${String(i + 1).padStart(4, "0")}`));
    expect(new Set(issued).size).toBe(16);
  });

  it("uses the latest commit after waiting, not the transaction's pre-lock snapshot", async () => {
    const database = new MemoryTransactions(["SN9999"]);
    expect(await Promise.all([database.sale(), database.sale(), database.sale()]))
      .toEqual(["SN10000", "SN10001", "SN10002"]);
  });

  it("rolls back a failed allocation and releases the mutex without consuming a number", async () => {
    const database = new MemoryTransactions(["SN0003"]);
    await expect(database.transaction(async (tx, stage) => {
      const last = await lockSalesInvoiceSequence(tx);
      stage(await nextSalesInvoiceNumber(tx, last));
      throw new Error("inventory write failed");
    })).rejects.toThrow("inventory write failed");
    expect(await database.sale()).toBe("SN0004");
    expect(database.invoices).toEqual(["SN0003", "SN0004"]);
  });

  it("fails closed if the fixed settings id belongs to an unrelated existing setting", async () => {
    const database = new MemoryTransactions();
    database.mutexIdentity = ["store-other", "unrelated-setting"];
    await expect(database.sale()).rejects.toThrow("تعذر قفل تسلسل أرقام الفواتير");
    expect(database.invoices).toEqual([]);
    expect(database.calls).toHaveLength(2);
  });

  it("rejects overflow rather than truncating or losing precision", async () => {
    const database = new MemoryTransactions(["SN999999999999999999"]);
    await expect(database.sale()).rejects.toThrow("تجاوز تسلسل أرقام الفواتير");
    expect(database.invoices).toEqual(["SN999999999999999999"]);
  });

  it("propagates a TiDB/MySQL write conflict before any read or number is returned", async () => {
    const error = Object.assign(new Error("write conflict"), { code: "ER_LOCK_DEADLOCK", errno: 1213 });
    const tx = drizzle(async () => { throw error; });
    await expect(lockSalesInvoiceSequence(tx)).rejects.toMatchObject({ cause: error });
  });

  it("wires the mutex before replay/store locks and the current read before sale insertion", () => {
    const router = readFileSync(new URL("./salesRouter.ts", import.meta.url), "utf8");
    const sale = router.slice(router.indexOf("const txResult = await runSaleTransaction(async (tx) => {"));
    const lock = sale.indexOf("await lockSalesInvoiceSequence(tx)");
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(sale.indexOf("if (input.requestId)"));
    expect(lock).toBeLessThan(sale.indexOf("await lockStoreFinance("));
    expect(sale.indexOf("await nextSalesInvoiceNumber(tx, previousInvoiceSuffix)")).toBeLessThan(sale.indexOf("await tx.insert(schema.sales)"));
    expect(sale).not.toContain("SELECT MAX(invoiceNumber)");
  });
});
