import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
import { randomUUID } from "node:crypto";
import type { DebtAmountCorrectionInput, DebtCorrectionMetadata } from "./debtAmountCorrection";

/**
 * Real router + real MySQL regression proof for manual debt corrections.
 * No production URL, DDL, migrations or fixtures outside dcor-test-a/b.
 * Run with DATABASE_URL unset and the explicitly allowlisted local test URL.
 * Each case starts afresh; children without store_id are scoped through debts.
 */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const enabled = localTestDatabase(url) !== null;
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => holder.db[key] }),
  schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  requireAnyPermission: () => async ({ next }: any) => next(),
  userHasPermission: async () => true,
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));

const A = "dcor-test-a";
const B = "dcor-test-b";
const MAIN = "dcor-debt-main";
const FOREIGN = "dcor-debt-foreign";
const reason = "Correct synthetic entry error";
const ctxFor = (storeId: string) => ({ req: {} as any, res: {} as any,
  user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "Test owner" } });
let today = "";
let caller: ReturnType<(typeof import("./debtRouter"))["debtRouter"]["createCaller"]>;
let foreignCaller: typeof caller;

async function q<T = any>(sqlText: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await holder.pool.query(sqlText, params);
  return rows as T[];
}
async function cleanup() {
  for (const table of ["debt_payments", "debt_transactions"]) {
    await q(`DELETE FROM ${table} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?, ?))`, [A, B]);
  }
  for (const table of ["customer_purchases", "external_maintenance", "sales", "cash_register_transactions",
    "journal_entries", "journal_sequences", "cash_register_sessions", "accounting_periods", "debts"]) {
    await q(`DELETE FROM ${table} WHERE store_id IN (?, ?)`, [A, B]);
  }
  await q("DELETE FROM stores WHERE id IN (?, ?)", [A, B]);
}
async function seedDebt(id: string, storeId: string, opts: {
  total?: string; paid?: string; currency?: "IQD" | "USD"; direction?: "receivable" | "payable";
  status?: "active" | "paid" | "overdue"; dueDate?: string | null;
} = {}) {
  const { total = "100.00", paid = "20.00", currency = "IQD", direction = "receivable",
    status = total === paid ? "paid" : "active", dueDate = null } = opts;
  await q(`INSERT INTO debts (id, store_id, user_id, customer_name, customer_phone, description,
    direction, currency, total_amount, paid_amount, remaining_amount, status, due_date)
    VALUES (?, ?, ?, ?, '07700000000', 'Synthetic original', ?, ?, ?, ?, CAST(? AS DECIMAL(14,2)) - CAST(? AS DECIMAL(14,2)), ?, ?)`,
  [id, storeId, `owner-${storeId}`, `Customer ${storeId}`, direction, currency, total, paid, total, paid, status, dueDate]);
  // Explicit historical synthetic SQL evidence, not a fabricated correction.
  await q(`INSERT INTO debt_transactions (id, debt_id, type, amount, transaction_date, description, created_at)
    VALUES (?, ?, 'purchase', ?, '2026-01-01', 'Synthetic opening', '2026-01-01 09:00:00')`, [`${id}-opening`, id, total]);
  if (paid !== "0.00") {
    await q(`INSERT INTO debt_payments (id, debt_id, amount, payment_date, payment_method, notes, created_at)
      VALUES (?, ?, ?, '2026-01-02', 'transfer', 'Synthetic historical payment', '2026-01-02 09:00:00')`, [`${id}-payment`, id, paid]);
  }
}
const input = (patch: Partial<DebtAmountCorrectionInput> = {}, metadata: DebtCorrectionMetadata = {}, id = MAIN) => ({
  id, ...metadata, amountCorrection: {
    totalAmount: 80, expectedTotalAmount: 100, expectedPaidAmount: 20, reason, requestId: randomUUID(), ...patch,
  },
});
async function snapshot(id = MAIN) {
  return {
    debt: (await q("SELECT * FROM debts WHERE id = ? AND store_id IN (?, ?)", [id, A, B]))[0],
    movements: await q("SELECT * FROM debt_transactions WHERE debt_id = ? ORDER BY id", [id]),
    payments: await q("SELECT * FROM debt_payments WHERE debt_id = ? ORDER BY id", [id]),
    cash: await q("SELECT * FROM cash_register_transactions WHERE store_id IN (?, ?) ORDER BY id", [A, B]),
    journal: await q("SELECT * FROM journal_entries WHERE store_id IN (?, ?) ORDER BY id", [A, B]),
  };
}
async function rejectUnchanged(payload: ReturnType<typeof input>, code: string) {
  const before = await snapshot(payload.id);
  await expect(caller.update(payload as any)).rejects.toMatchObject({ code });
  expect(await snapshot(payload.id)).toEqual(before);
}
async function seedSource(kind: "sales" | "external_maintenance" | "customer_purchases", storeId: string, debtId: string) {
  const id = `dcor-source-${kind}-${storeId === A ? "a" : "b"}`;
  if (kind === "sales") {
    await q(`INSERT INTO sales (id, store_id, sellerName, customerName, saleDate, invoiceNumber, linked_debt_id)
      VALUES (?, ?, 'Synthetic seller', 'Synthetic buyer', ?, ?, ?)`, [id, storeId, today, `DCOR-${storeId === A ? "A" : "B"}`, debtId]);
  } else if (kind === "external_maintenance") {
    await q(`INSERT INTO external_maintenance (id, store_id, customer_name, device_model, received_date, linked_debt_id)
      VALUES (?, ?, 'Synthetic repair customer', 'Synthetic device', ?, ?)`, [id, storeId, today, debtId]);
  } else {
    await q(`INSERT INTO customer_purchases (id, store_id, purchase_id, seller_name, seller_phone, device_condition,
      settlement, currency, amount, debt_id, created_by_user_id)
      VALUES (?, ?, ?, 'Synthetic source seller', '07700000001', 'good', 'payable', 'IQD', 100, ?, ?)`,
    [id, storeId, `dcor-purchase-${storeId}`, debtId, `owner-${storeId}`]);
  }
  return id;
}
async function closePeriod(storeId = A) {
  await q(`INSERT INTO accounting_periods (id, store_id, period_start, period_end, status, closing_notes)
    VALUES (?, ?, ?, ?, 'closed', 'Synthetic test closure')`, [`dcor-period-${storeId}`, storeId, today, today]);
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}
async function within<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Synthetic operation blocked for ${milliseconds}ms`)), milliseconds);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

describe.skipIf(!enabled)("manual debt amount corrections on allowlisted local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    const { drizzle } = await import("drizzle-orm/mysql2");
    const schema = await import("../drizzle/schema");
    const { businessDate } = await import("../shared/businessDate");
    const { debtRouter } = await import("./debtRouter");
    today = businessDate();
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 8 });
    holder.db = drizzle(holder.pool, { schema, mode: "default" });
    caller = debtRouter.createCaller(ctxFor(A));
    foreignCaller = debtRouter.createCaller(ctxFor(B));
    await cleanup();
  });
  beforeEach(async () => {
    await cleanup();
    await q(`INSERT INTO stores (id, name, owner_open_id, slug, exchange_rate)
      VALUES (?, 'Correction test A', ?, ?, 1500), (?, 'Correction test B', ?, ?, 1500)`,
    [A, `owner-${A}`, A, B, `owner-${B}`, B]);
    await seedDebt(MAIN, A);
    await seedDebt(FOREIGN, B, { total: "77.77", paid: "0.00", currency: "USD", direction: "payable" });
  });
  afterAll(async () => {
    if (holder.pool) {
      try { await cleanup(); } finally { await holder.pool.end(); }
    }
  });

  it("real create/payment/correction: signed movement, exact balance, audit and sanitized metadata; financial history untouched", async () => {
    const created = await caller.create({ customerName: "Real synthetic customer", totalAmount: 100, currency: "IQD" });
    await caller.recordPayment({ debtId: created.id, amount: 20, paymentDate: today, paymentMethod: "transfer" });
    const before = await snapshot(created.id);
    const payload = input({}, { customerName: "<b>Private corrected customer</b>", customerPhone: "07712345678",
      description: "Private corrected description", notes: "Private corrected note", dueDate: "2026-01-01" }, created.id);
    const result = await caller.update(payload as any);
    expect(result).toMatchObject({ success: true, alreadyCorrected: false, newTotal: 80, newRemaining: 60, newStatus: "overdue" });
    const after = await snapshot(created.id);
    expect(after.debt).toMatchObject({ total_amount: "80.00", paid_amount: "20.00", remaining_amount: "60.00",
      currency: "IQD", direction: "receivable", status: "overdue", customer_name: "Private corrected customer" });
    expect(after.payments).toEqual(before.payments);
    expect(after.cash).toEqual(before.cash);
    expect(after.journal).toEqual(before.journal);
    expect(after.movements.filter(row => row.type !== "manual_correction")).toEqual(before.movements);
    const correction = after.movements.find(row => row.id === (result as any).correctionId);
    expect(correction).toMatchObject({ type: "manual_correction", amount: "-20.00", transaction_date: today, sale_id: null, external_maintenance_id: null });
    expect(correction.id.length).toBeLessThanOrEqual(64);
    const audit = JSON.parse(correction.notes);
    expect(audit).toMatchObject({ kind: "manual_correction", version: 1, oldTotal: "100.00", newTotal: "80.00", paid: "20.00",
      currency: "IQD", direction: "receivable", actorUserId: `owner-${A}`, reason, requestId: payload.amountCorrection.requestId });
    expect(audit.requestHash).toMatch(/^[a-f0-9]{64}$/);
    expect(audit.metadataFields).toEqual(["customerName", "customerPhone", "description", "dueDate", "notes"]);
    expect(correction.notes).not.toContain("Private");
  });

  it.each([
    // Phase E Batch 4 (DEB-04): IQD amounts are whole dinars; cents stay covered by the USD row.
    ["IQD", "receivable", 130, "30.00", "110.00"],
    ["USD", "payable", 80.01, "-19.99", "60.01"],
  ] as const)("%s %s increase/decrease preserves exact decimals and payments", async (currency, direction, target, delta, remaining) => {
    await q("UPDATE debts SET currency = ?, direction = ? WHERE id = ? AND store_id = ?", [currency, direction, MAIN, A]);
    const before = await snapshot();
    expect(await caller.update(input({ totalAmount: target }) as any)).toMatchObject({ newTotal: target, newRemaining: Number(remaining) });
    const after = await snapshot();
    expect(after.debt).toMatchObject({ total_amount: target.toFixed(2), remaining_amount: remaining, paid_amount: "20.00", currency, direction });
    expect(after.movements.find(row => row.type === "manual_correction").amount).toBe(delta);
    expect(after.payments).toEqual(before.payments);
  });

  it("active -> paid at total=paid, then paid -> active by one USD cent", async () => {
    await q("UPDATE debts SET currency = 'USD', direction = 'payable' WHERE id = ? AND store_id = ?", [MAIN, A]);
    const payments = (await snapshot()).payments;
    expect(await caller.update(input({ totalAmount: 20 }) as any)).toMatchObject({ newTotal: 20, newRemaining: 0, newStatus: "paid" });
    expect(await caller.update(input({ totalAmount: 20.01, expectedTotalAmount: 20 }) as any)).toMatchObject({ newTotal: 20.01, newRemaining: 0.01, newStatus: "active" });
    const after = await snapshot();
    expect(after.debt).toMatchObject({ total_amount: "20.01", paid_amount: "20.00", remaining_amount: "0.01", status: "active", currency: "USD", direction: "payable" });
    expect(after.movements.filter(row => row.type === "manual_correction").map(row => row.amount).sort()).toEqual(["-80.00", "0.01"]);
    expect(after.payments).toEqual(payments);
  });

  it("same-total correction retains one zero signed audit movement", async () => {
    expect(await caller.update(input({ totalAmount: 100 }) as any)).toMatchObject({ newTotal: 100, newRemaining: 80 });
    expect((await snapshot()).movements.find(row => row.type === "manual_correction").amount).toBe("0.00");
  });

  it("below-paid rejection rolls back metadata and creates no movement", async () => {
    await rejectUnchanged(input({ totalAmount: 19.99 }, { notes: "Must not change" }), "BAD_REQUEST");
  });

  it.each(["sales", "external_maintenance", "customer_purchases"] as const)("movement-backed %s source rejects real correction", async kind => {
    const sourceId = await seedSource(kind, A, MAIN);
    // Clear the reverse link so this case proves only the movement source path.
    const column = kind === "customer_purchases" ? "debt_id" : "linked_debt_id";
    await q(`UPDATE ${kind} SET ${column} = NULL WHERE id = ? AND store_id = ?`, [sourceId, A]);
    if (kind === "customer_purchases") {
      const { customerPurchaseDebtNote } = await import("../shared/customerPurchase");
      await q("UPDATE debt_transactions SET notes = ? WHERE debt_id = ?", [customerPurchaseDebtNote("cpur-dcor-source"), MAIN]);
    } else {
      await q(`UPDATE debt_transactions SET ${kind === "sales" ? "sale_id" : "external_maintenance_id"} = ? WHERE debt_id = ?`, [sourceId, MAIN]);
    }
    await rejectUnchanged(input({}, { notes: "Not applied" }), "BAD_REQUEST");
  });

  it.each([
    ["sales", A], ["external_maintenance", A], ["customer_purchases", A],
    ["sales", B], ["external_maintenance", B], ["customer_purchases", B],
  ] as const)("reverse %s link in %s rejects even with unlinked movements", async (kind, storeId) => {
    await seedSource(kind, storeId, MAIN);
    await rejectUnchanged(input(), "BAD_REQUEST");
  });

  it("customer-purchase marker on the parent debt rejects correction", async () => {
    const { customerPurchaseDebtNote } = await import("../shared/customerPurchase");
    await q("UPDATE debts SET notes = ? WHERE id = ? AND store_id = ?", [customerPurchaseDebtNote("cpur-dcor-parent"), MAIN, A]);
    await rejectUnchanged(input(), "BAD_REQUEST");
  });

  it("ownership precedes child evidence; foreign correction/statement/metadata are NOT_FOUND and both stores stay isolated", async () => {
    const beforeA = await snapshot();
    const beforeB = await snapshot(FOREIGN);
    await expect(foreignCaller.update(input() as any)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(foreignCaller.statement({ id: MAIN })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller.update({ id: FOREIGN, notes: "Not owned" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller.update(input({ expectedTotalAmount: 77.77, expectedPaidAmount: 0 }, {}, FOREIGN) as any)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await snapshot()).toEqual(beforeA);
    expect(await snapshot(FOREIGN)).toEqual(beforeB);
    expect((await caller.list()).map(row => row.id)).toEqual([MAIN]);
    expect((await foreignCaller.list()).map(row => row.id)).toEqual([FOREIGN]);
  });

  it.each(["unprovenOpening", "movementMismatch", "unsupportedMovement", "invalidMovementDate", "missingPayment", "paymentMismatch", "negativePayment", "invalidPaymentDate", "remainingMismatch", "paidStatusMismatch"])("real SQL evidence rejects %s without financial or metadata writes", async kind => {
    if (kind === "unprovenOpening") await q("DELETE FROM debt_transactions WHERE debt_id = ?", [MAIN]);
    if (kind === "movementMismatch") await q("UPDATE debt_transactions SET amount = 99 WHERE debt_id = ?", [MAIN]);
    if (kind === "unsupportedMovement") await q("UPDATE debt_transactions SET type = 'payment' WHERE debt_id = ?", [MAIN]);
    if (kind === "invalidMovementDate") await q("UPDATE debt_transactions SET transaction_date = '2026-02-30' WHERE debt_id = ?", [MAIN]);
    if (kind === "missingPayment") await q("DELETE FROM debt_payments WHERE debt_id = ?", [MAIN]);
    if (kind === "paymentMismatch") await q("UPDATE debt_payments SET amount = 19.99 WHERE debt_id = ?", [MAIN]);
    if (kind === "negativePayment") await q("UPDATE debt_payments SET amount = -20 WHERE debt_id = ?", [MAIN]);
    if (kind === "invalidPaymentDate") await q("UPDATE debt_payments SET payment_date = '2026-02-30' WHERE debt_id = ?", [MAIN]);
    if (kind === "remainingMismatch") await q("UPDATE debts SET remaining_amount = 79.99 WHERE id = ? AND store_id = ?", [MAIN, A]);
    if (kind === "paidStatusMismatch") await q("UPDATE debts SET status = 'paid' WHERE id = ? AND store_id = ?", [MAIN, A]);
    await rejectUnchanged(input({}, { description: "Must roll back" }), "CONFLICT");
  });

  it.each([false, true])("recorded legacy opening remains fixed and corrects safely (with signed adjustment=%s)", async hasAdjustment => {
    await q("DELETE FROM debt_transactions WHERE debt_id = ?", [MAIN]);
    await q("UPDATE debts SET legacy_opening_total_amount = ? WHERE id = ? AND store_id = ?", [hasAdjustment ? "125.00" : "100.00", MAIN, A]);
    if (hasAdjustment) {
      await q(`INSERT INTO debt_transactions (id, debt_id, type, amount, transaction_date)
        VALUES ('dcor-legacy-adjustment', ?, 'adjustment', -25, '2026-01-01')`, [MAIN]);
    }
    expect(await caller.update(input() as any)).toMatchObject({ newTotal: 80, newRemaining: 60 });
    const after = await snapshot();
    expect(after.debt.legacy_opening_total_amount).toBe(hasAdjustment ? "125.00" : "100.00");
    if (hasAdjustment) expect(after.movements.find(row => row.type === "adjustment").amount).toBe("-25.00");
    const statement = await caller.statement({ id: MAIN });
    expect(statement).toMatchObject({ registeredTotal: 80, registeredPaid: 20, currentBalance: 60, closingBalance: 60 });
    expect(statement.warnings.some(warning => warning.includes("لا يطابق"))).toBe(false);
  });

  it.each(["addition", "payment"])("intervening real %s makes a loaded expected balance stale", async kind => {
    const payload = input();
    if (kind === "addition") await caller.addTransaction({ debtId: MAIN, amount: 5, transactionDate: today });
    else await caller.recordPayment({ debtId: MAIN, amount: 5, paymentDate: today, paymentMethod: "transfer" });
    await rejectUnchanged(payload, "CONFLICT");
  });

  it("concurrent different corrections serialize on one debt: one succeeds, one CONFLICT, one movement", async () => {
    const results = await Promise.allSettled([
      caller.update(input({ totalAmount: 80 }) as any), caller.update(input({ totalAmount: 90 }) as any),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const failures = results.filter(result => result.status === "rejected");
    expect(failures).toHaveLength(1);
    expect((failures[0] as PromiseRejectedResult).reason).toMatchObject({ code: "CONFLICT" });
    const after = await snapshot();
    expect(after.movements.filter(row => row.type === "manual_correction")).toHaveLength(1);
    expect(["80.00", "90.00"]).toContain(after.debt.total_amount);
    expect(after.debt.remaining_amount).toBe(after.debt.total_amount === "80.00" ? "60.00" : "70.00");
  });

  it("simultaneous identical original requests produce one write and one idempotent acknowledgement", async () => {
    const payload = input({}, { notes: "Same metadata" });
    const results = await Promise.all([caller.update(payload as any), caller.update(payload as any)]);
    expect(results.map(row => (row as any).alreadyCorrected).sort()).toEqual([false, true]);
    expect((results[0] as any).correctionId).toBe((results[1] as any).correctionId);
    expect((await snapshot()).movements.filter(row => row.type === "manual_correction")).toHaveLength(1);
  });

  it("identical retry, including simultaneous retry after later writes/period closure, is read-only", async () => {
    const payload = input({}, { description: "Original requested description", notes: "Original requested notes" });
    const first = await caller.update(payload as any);
    const immediate = await caller.update(payload as any);
    expect(immediate).toMatchObject({ ...first, alreadyCorrected: true });
    await caller.addTransaction({ debtId: MAIN, amount: 5, transactionDate: today });
    await caller.recordPayment({ debtId: MAIN, amount: 5, paymentDate: today, paymentMethod: "transfer" });
    await caller.update(input({ totalAmount: 90, expectedTotalAmount: 85, expectedPaidAmount: 25 }) as any);
    await caller.update({ id: MAIN, notes: "Later metadata", description: "Later description" });
    await closePeriod();
    const before = await snapshot();
    const reordered = { id: MAIN, notes: payload.notes, description: payload.description,
      amountCorrection: { ...payload.amountCorrection, requestId: String(payload.amountCorrection.requestId).toUpperCase() } };
    const retries = await Promise.all([caller.update(payload as any), caller.update(reordered as any)]);
    for (const retry of retries) expect(retry).toMatchObject({ ...first, alreadyCorrected: true });
    expect(await snapshot()).toEqual(before);
  });

  it.each(["target", "paid", "reason", "metadata"])("reusing requestId with changed %s conflicts without any SQL write", async field => {
    const payload = input({}, { notes: "Same metadata" });
    await caller.update(payload as any);
    const changed = structuredClone(payload);
    if (field === "target") changed.amountCorrection.totalAmount = 81;
    if (field === "paid") changed.amountCorrection.expectedPaidAmount = 21;
    if (field === "reason") changed.amountCorrection.reason = "Different synthetic reason";
    if (field === "metadata") changed.notes = "Different metadata";
    await rejectUnchanged(changed, "CONFLICT");
  });

  it.each(["corruptReplayAudit", "corruptPriorAudit"])("rejects %s rather than acknowledging or using invalid evidence", async kind => {
    const payload = input();
    const result = await caller.update(payload as any);
    await q("UPDATE debt_transactions SET notes = 'invalid audit JSON' WHERE id = ? AND debt_id = ?", [(result as any).correctionId, MAIN]);
    await rejectUnchanged(kind === "corruptReplayAudit" ? payload : input({ totalAmount: 90, expectedTotalAmount: 80 }), "CONFLICT");
  });

  it("today's closed period blocks corrections, not ordinary metadata edits; no backdating", async () => {
    await closePeriod();
    await rejectUnchanged(input({}, { notes: "Must not apply" }), "CONFLICT");
    expect(await caller.update({ id: MAIN, notes: "Contact edit during closure" })).toEqual({ success: true });
    expect((await snapshot()).debt.notes).toBe("Contact edit during closure");
    expect((await snapshot()).movements).toHaveLength(1);
  });

  it("another store's closed period/source rows never prohibit an unrelated correction", async () => {
    await closePeriod(B);
    for (const kind of ["sales", "external_maintenance", "customer_purchases"] as const) await seedSource(kind, B, FOREIGN);
    const beforeB = await snapshot(FOREIGN);
    expect(await caller.update(input() as any)).toMatchObject({ newTotal: 80, alreadyCorrected: false });
    const afterB = await snapshot(FOREIGN);
    expect(afterB.debt).toEqual(beforeB.debt);
    expect(afterB.movements).toEqual(beforeB.movements);
    expect(afterB.payments).toEqual(beforeB.payments);
  });

  it("real strict-SQL update failure rolls back the already-inserted correction, audit and metadata; retry is safe", async () => {
    const payload = input({}, { customerPhone: "x".repeat(60), notes: "Must roll back with failed metadata" });
    // customer_phone is varchar(50), so the real InnoDB UPDATE fails after INSERT.
    await rejectUnchanged(payload, "INTERNAL_SERVER_ERROR");
    const retry = { ...payload, customerPhone: "07700000099" };
    expect(await caller.update(retry as any)).toMatchObject({ alreadyCorrected: false, newTotal: 80 });
    expect((await snapshot()).movements.filter(row => row.type === "manual_correction")).toHaveLength(1);
  });

  it("held correction does not globally block unrelated debt metadata, payment evidence or reverse source rows", async () => {
    for (const kind of ["sales", "external_maintenance", "customer_purchases"] as const) await seedSource(kind, B, FOREIGN);
    await q(`INSERT INTO debt_payments (id, debt_id, amount, payment_date, payment_method)
      VALUES ('dcor-unrelated-payment', ?, 1, ?, 'transfer')`, [FOREIGN, today]);
    await q("UPDATE debts SET paid_amount = 1, remaining_amount = 76.77 WHERE id = ? AND store_id = ?", [FOREIGN, B]);
    const entered = deferred();
    const release = deferred();
    const realDb = holder.db;
    const { schema } = await import("./db");
    // Pause only after the real correction evidence SELECTs and INSERT, before
    // the balance UPDATE. All SQL, transactions and locks remain real MySQL.
    holder.db = new Proxy(realDb, { get(target, key) {
      if (key !== "transaction") return Reflect.get(target, key);
      return (callback: any) => target.transaction((tx: any) => callback(new Proxy(tx, { get(txTarget, txKey) {
        if (txKey !== "update") return Reflect.get(txTarget, txKey);
        return (table: any) => {
          const update = txTarget.update(table);
          return { set: (values: any) => {
            const builder = update.set(values);
            return { where: async (condition: any) => {
              if (table === schema.debts && values.totalAmount === "80.00") {
                entered.resolve();
                await release.promise;
              }
              return builder.where(condition);
            } };
          } };
        };
      } })));
    } });
    const correction = caller.update(input() as any);
    // Install a rejection observer immediately while the barrier is pending.
    const settledCorrection = correction.then(value => ({ value }), error => ({ error }));
    let unrelated: Promise<unknown> | undefined;
    try {
      await within(entered.promise, 3000);
      unrelated = (async () => {
        expect(await foreignCaller.update({ id: FOREIGN, notes: "Unrelated edit completed while correction held" })).toEqual({ success: true });
        await q("UPDATE debt_payments SET notes = 'Unrelated payment evidence edit' WHERE id = ? AND debt_id = ?", ["dcor-unrelated-payment", FOREIGN]);
        await q("UPDATE sales SET customerPhone = '07711111111' WHERE store_id = ?", [B]);
        await q("UPDATE external_maintenance SET notes = 'Unrelated repair edit' WHERE store_id = ?", [B]);
        await q("UPDATE customer_purchases SET condition_notes = 'Unrelated source edit' WHERE store_id = ?", [B]);
      })();
      await within(unrelated, 2500);
    } finally {
      release.resolve();
      const settled = await settledCorrection;
      holder.db = realDb;
      if (unrelated) await unrelated;
      if ("error" in settled) throw settled.error;
    }
    expect(await correction).toMatchObject({ newTotal: 80, alreadyCorrected: false });
    expect((await snapshot(FOREIGN)).debt.notes).toBe("Unrelated edit completed while correction held");
  }, 10000);

  it("full and filtered statements reconcile signed correction rows and expose reason, never audit JSON", async () => {
    const result = await caller.update(input() as any);
    const statement = await caller.statement({ id: MAIN });
    expect(statement).toMatchObject({ registeredTotal: 80, registeredPaid: 20, currentBalance: 60, closingBalance: 60 });
    expect(statement.warnings).toEqual([]);
    const row = statement.rows.find(row => row.id === `debt-transaction-${(result as any).correctionId}`);
    expect(row).toMatchObject({ date: today, increase: 0, decrease: 20, balance: 60, notes: expect.stringContaining(reason), reference: null });
    expect(JSON.stringify(statement)).not.toContain("requestHash");
    expect(JSON.stringify(statement)).not.toContain("actorUserId");
    const filtered = await caller.statement({ id: MAIN, dateFrom: today, dateTo: today });
    expect(filtered).toMatchObject({ openingBalance: 80, periodIncreases: 0, periodDecreases: 20, closingBalance: 60, currentBalance: 60 });
    expect(filtered.rows.map(row => row.id)).toEqual([`debt-transaction-${(result as any).correctionId}`]);
  });

  it("daily money lists signed IQD/USD debt_correction deferred rows, correct totals, no audit reference and absolutely no cash effect", async () => {
    const { loadDailyMoneyReport } = await import("./dailyMoneyReport");
    const load = (storeId: string) => loadDailyMoneyReport({ storeId, date: today, storeName: "Correction test", executor: holder.db });
    const iqd = await caller.create({ customerName: "Today IQD", totalAmount: 100, currency: "IQD", direction: "receivable" });
    const usd = await caller.create({ customerName: "Today USD", totalAmount: 100, currency: "USD", direction: "payable" });
    const before = await load(A);
    expect(before.deferredTotals).toEqual({ IQD: 100, USD: 100, count: 2 });
    const iqdCorrection = await caller.update(input({ totalAmount: 80, expectedPaidAmount: 0 }, {}, iqd.id) as any);
    const usdCorrection = await caller.update(input({ totalAmount: 100.01, expectedPaidAmount: 0 }, {}, usd.id) as any);
    const after = await load(A);
    expect(after.deferredTotals).toEqual({ IQD: 80, USD: 100.01, count: 4 });
    const corrections = after.deferred.filter(row => row.kind === "debt_correction");
    expect(corrections).toHaveLength(2);
    expect(corrections.find(row => row.id === `debt:${(iqdCorrection as any).correctionId}`)).toMatchObject({ amountIQD: -20, amountUSD: 0, reference: null, party: "Today IQD" });
    expect(corrections.find(row => row.id === `debt:${(usdCorrection as any).correctionId}`)).toMatchObject({ amountIQD: 0, amountUSD: 0.01, reference: null, party: "Today USD" });
    expect(after.totals).toEqual(before.totals);
    expect(after.totals.cash).toMatchObject({ inIQD: 0, outIQD: 0, inUSD: 0, outUSD: 0, netIQD: 0, netUSD: 0, count: 0 });
    expect(after.movements).toEqual([]);
    expect(after.adjustments).toEqual([]);
    expect((await snapshot()).cash).toEqual([]);
    expect((await snapshot()).journal).toEqual([]);
    expect(JSON.stringify(corrections)).not.toContain("requestHash");
    expect(JSON.stringify(corrections)).not.toContain("actorUserId");
    expect((await load(B)).deferred).toEqual([]);
    // A historical opening is never re-listed today; only its new delta is.
    await caller.update(input({ totalAmount: 70 }) as any);
    const historicalDelta = await load(A);
    expect(historicalDelta.deferredTotals).toEqual({ IQD: 50, USD: 100.01, count: 5 });
    expect(historicalDelta.totals).toEqual(before.totals);
  });
});
