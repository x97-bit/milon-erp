import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
/**
 * DBP-07 real-SQL proof: on synthetic rows the optimizer uses the declared
 * indexes for the exact query shapes in the application (no full scan, no
 * filesort for the tenant pages). Synthetic ids only, removed before/after.
 */
const target = localTestDatabase(process.env.REPORTS_TEST_DATABASE_URL);
const P = "b9idx-";
const STORES = 25;
const PER_STORE = 40;
let pool: import("mysql2/promise").Pool;
type Plan = { table: string; key: string | null; type: string; Extra: string | null; select_type: string };
async function explain(sql: string, params: unknown[] = []): Promise<Plan[]> {
  const [rows] = await pool.query(`EXPLAIN ${sql}`, params);
  return rows as Plan[];
}
async function cleanup() {
  await pool.query("DELETE FROM debt_payments WHERE id LIKE ?", [`${P}%`]);
  for (const t of ["inventory_movements", "cash_register_transactions", "journal_entries", "inventory", "sales"]) {
    await pool.query(`DELETE FROM \`${t}\` WHERE store_id LIKE ?`, [`${P}%`]);
  }
}
async function insertMany(table: string, cols: string[], rows: unknown[][]) {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    await pool.query(`INSERT INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(",")}) VALUES ?`, [chunk]);
  }
}
describe.skipIf(!target)("DBP-07 performance indexes are used by the real query shapes", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    pool = mysql.createPool({ uri: target!.url, connectionLimit: 2 });
    await cleanup();
    const pay: unknown[][] = [], mov: unknown[][] = [], cash: unknown[][] = [], jr: unknown[][] = [], inv: unknown[][] = [], sal: unknown[][] = [];
    for (let s = 0; s < STORES; s++) {
      const store = `${P}s${s}`;
      for (let n = 0; n < PER_STORE; n++) {
        const id = `${P}${s}-${n}`;
        const day = `2026-${String(1 + (n % 12)).padStart(2, "0")}-${String(1 + (n % 27)).padStart(2, "0")}`;
        pay.push([id, `${P}debt-${s}-${n % 8}`, "1000.00", day]);
        mov.push([id, store, n % 3 ? "sale" : "stock_count", "synthetic", day]);
        cash.push([id, store, `${P}sess-${s}`, "u", "sale", n % 2 ? "in" : "out", n % 2 ? "sale" : "expense", `${P}sale-${s}-${n}`]);
        jr.push([id, store, "u", n + 1, day, "sale_down_payment", "synthetic", "sale", `${P}sale-${s}-${n}`]);
        inv.push([id, store, "synthetic"]);
        sal.push([`${P}sale-${s}-${n}`, store, "seller", "customer", day, `${P}inv-${s}-${n}`]);
      }
    }
    await insertMany("debt_payments", ["id", "debt_id", "amount", "payment_date"], pay);
    await insertMany("inventory_movements", ["id", "store_id", "movement_type", "product_name", "movement_date"], mov);
    await insertMany("cash_register_transactions", ["id", "store_id", "session_id", "user_id", "transaction_type", "direction", "reference_type", "reference_id"], cash);
    await insertMany("journal_entries", ["id", "store_id", "user_id", "sequence_number", "entry_date", "entry_type", "description", "reference_type", "reference_id"], jr);
    await insertMany("inventory", ["id", "store_id", "name"], inv);
    await insertMany("sales", ["id", "store_id", "sellerName", "customerName", "saleDate", "invoiceNumber"], sal);
    for (const t of ["debt_payments", "inventory_movements", "cash_register_transactions", "journal_entries", "inventory", "sales"]) {
      await pool.query(`ANALYZE TABLE \`${t}\``);
    }
  }, 60_000);
  afterAll(async () => {
    if (pool) {
      await cleanup();
      await pool.end();
    }
  });

  it("debt payments by debt id", async () => {
    const [p] = await explain("SELECT * FROM debt_payments WHERE debt_id = ?", [`${P}debt-3-1`]);
    expect(p.key).toBe("debt_payments_debt_idx");
    expect(p.type).not.toBe("ALL");
  });

  it("stock-count history: store + type + date range, ordered by date then time, without filesort", async () => {
    const [p] = await explain(
      "SELECT mv.id FROM inventory_movements mv WHERE mv.store_id = ? AND mv.movement_type = 'stock_count' AND mv.movement_date >= ? AND mv.movement_date <= ? ORDER BY mv.movement_date DESC, mv.created_at DESC LIMIT 500",
      [`${P}s4`, "2026-01-01", "2026-12-31"],
    );
    expect(p.key).toBe("inv_mov_store_type_date_idx");
    expect(p.Extra ?? "").not.toContain("filesort");
  });

  it("till rows of a sale", async () => {
    const [p] = await explain(
      "SELECT * FROM cash_register_transactions WHERE store_id = ? AND reference_type = 'sale' AND reference_id = ?",
      [`${P}s2`, `${P}sale-2-7`],
    );
    expect(p.key).toBe("cash_txn_store_ref_idx");
  });

  it("correlated down-payment journal subquery uses the reference index", async () => {
    const plans = await explain(
      "SELECT COALESCE(SUM((SELECT COALESCE(SUM(j.debit_amount_iqd), 0) FROM journal_entries j WHERE j.store_id = sales.store_id AND j.reference_id = sales.id AND j.reference_type = 'sale' AND j.entry_type = 'sale_down_payment')), 0) FROM sales WHERE sales.store_id = ?",
      [`${P}s5`],
    );
    const j = plans.find((p) => p.table === "j")!;
    expect(j.key).toBe("journal_store_ref_idx");
    expect(j.type).not.toBe("ALL");
  });

  it("tenant inventory page newest first without filesort", async () => {
    const [p] = await explain("SELECT * FROM inventory WHERE store_id = ? ORDER BY created_at DESC LIMIT 50 OFFSET 0", [`${P}s6`]);
    expect(p.key).toBe("inventory_store_created_idx");
    expect(p.Extra ?? "").not.toContain("filesort");
  });

  it("tenant sales page ordered by (createdAt, id) without filesort", async () => {
    const [p] = await explain("SELECT * FROM sales WHERE store_id = ? ORDER BY createdAt DESC, id DESC LIMIT 20 OFFSET 0", [`${P}s7`]);
    expect(p.key).toBe("sales_store_created_idx");
    expect(p.Extra ?? "").not.toContain("filesort");
  });
});
