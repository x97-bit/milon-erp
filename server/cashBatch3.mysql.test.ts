import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
/**
 * Batch 3 (CSH-01/02/03/08/10/11): till and accounting-period integrity. Real
 * SQL on an allowlisted loopback *_test database with synthetic data only.
 * Every assertion states the SAFE invariant: one open till per store, no cash
 * posting into a closed till, no reversal inside a closed period, and the
 * till figures shown on screens equal the live ledger of the till.
 */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const target = localTestDatabase(url);
const enabled = target !== null;
const holder = vi.hoisted(() => ({ db: null as any, base: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => holder.db[key] }), schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./notificationRouter", () => ({ isNotificationEnabled: async () => false, createStoreNotification: async () => undefined }));
const A = "b3-test-a", B = "b3-test-b";
const ctx = (storeId = A) => ({ req: {} as any, res: {} as any, user: { userId: `owner-${storeId}`, storeId, role: "store_admin" as const, name: "Synthetic owner" } });
let day = "";
let S: any, cash: any, accounting: any, delivery: any, hr: any;
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> { return (await holder.pool.query(text, params))[0] as T[]; }
function deferred() { let resolve!: () => void; const promise = new Promise<void>((r) => { resolve = r; }); return { promise, resolve }; }
async function cleanup() {
  for (const t of ["cash_register_transactions", "cash_register_sessions", "journal_entries", "journal_sequences", "accounting_periods", "financial_reversals",
    "delivery_transactions", "delivery_companies", "hr_payroll", "hr_employees", "expenses"]) {
    await q(`DELETE FROM ${t} WHERE store_id IN (?,?)`, [A, B]);
  }
  await q("DELETE FROM stores WHERE id IN (?,?)", [A, B]);
}
/**
 * Pauses a transaction right after a plain SELECT on one table so a second
 * request can run in the gap. All reads, writes and row locks stay real SQL;
 * only the continuation after the observed read is delayed.
 */
function interceptReads(afterRead: () => Promise<void>, observedTable: any) {
  function wrapBuilder(builder: any, state = { table: null as any }): any {
    return new Proxy(builder, { get(targetBuilder, key) {
      if (key === "then") return (resolve: any, reject: any) => targetBuilder.then(async (rows: any) => {
        if (state.table === observedTable) await afterRead();
        return rows;
      }).then(resolve, reject);
      const value = targetBuilder[key];
      if (typeof value !== "function") return value;
      return (...args: any[]) => {
        if (key === "from") state.table = args[0];
        const next = value.apply(targetBuilder, args);
        return next && typeof next === "object" ? wrapBuilder(next, state) : next;
      };
    } });
  }
  return new Proxy(holder.base, { get(base, key) {
    if (key === "transaction") return (callback: any) => base.transaction((tx: any) => callback(new Proxy(tx, { get(t, k) {
      if (k === "select") return (...args: any[]) => wrapBuilder(t.select(...args));
      const value = t[k]; return typeof value === "function" ? value.bind(t) : value;
    } })));
    const value = base[key]; return typeof value === "function" ? value.bind(base) : value;
  } });
}
const open = (openingBalanceIQD = 100000) => cash.openSession({ openingBalanceIQD, openingBalanceUSD: 0 });
async function closePeriod(date = day) {
  await q("INSERT INTO accounting_periods (id,store_id,period_start,period_end,status) VALUES (?,?,?,?,'closed')", [`b3-period-${date}`, A, date, date]);
}
describe.skipIf(!enabled)("Batch 3 till and period integrity on allowlisted local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); S = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 8 }); holder.base = drizzle(holder.pool, { schema: S, mode: "default" }); holder.db = holder.base;
    expect((await q("SELECT DATABASE() AS db"))[0].db).toBe(target!.name);
    day = (await import("../shared/businessDate")).businessDate();
    cash = (await import("./cashRegisterRouter")).cashRegisterRouter.createCaller(ctx());
    accounting = (await import("./accountingRouter")).accountingRouter.createCaller(ctx());
    delivery = (await import("./deliveryRouter")).deliveryRouter.createCaller(ctx());
    hr = (await import("./hrRouter")).hrRouter.createCaller(ctx());
    await cleanup();
  }, 30000);
  beforeEach(async () => {
    holder.db = holder.base; await cleanup(); (await import("./permissionMiddleware")).clearPermissionsCache();
    await q("INSERT INTO stores (id,name,owner_open_id,slug,exchange_rate) VALUES (?,'Batch3 Test A',?,?,1500),(?,'Batch3 Test B',?,?,1500)", [A, `owner-${A}`, A, B, `owner-${B}`, B]);
  });
  afterAll(async () => { if (holder.pool) { try { await cleanup(); } finally { await holder.pool.end(); } } });

  describe("CSH-10: the dashboard till figure is the live expected balance, never a cached zero", () => {
    it("an open till with a deposit shows opening + deposit, equal to activeSession", async () => {
      await open(100000); await cash.deposit({ amountIQD: 25000, description: "Synthetic deposit" });
      const decision = await accounting.decisionToday();
      expect(decision.cashRegister).toMatchObject({ isOpen: true, expectedBalance: 125000 });
      expect((await cash.activeSession()).expectedIQD).toBe(125000);
    });
    it("withdrawals reduce the shown balance and the USD ledger never leaks into the dinar figure", async () => {
      await cash.openSession({ openingBalanceIQD: 50000, openingBalanceUSD: 10 });
      await cash.deposit({ amountIQD: 20000, amountUSD: 5, description: "Synthetic deposit" });
      await cash.withdraw({ amountIQD: 5000, description: "Synthetic withdrawal" });
      expect((await accounting.decisionToday()).cashRegister.expectedBalance).toBe(65000);
    });
    it("a closed till reports closed with a zero figure", async () => {
      expect((await accounting.decisionToday()).cashRegister).toMatchObject({ isOpen: false, sessionId: null, expectedBalance: 0 });
    });
  });

  describe("CSH-11: the daily summary covers every till session of the day", () => {
    it("two sequential sessions on one day: totals include both sessions' movements", async () => {
      await open(100000); await cash.deposit({ amountIQD: 25000, description: "Synthetic first deposit" });
      await cash.closeSession({ closingBalanceIQD: 125000 });
      await cash.openSession({ openingBalanceIQD: 125000 }); await cash.withdraw({ amountIQD: 10000, description: "Synthetic second withdrawal" });
      const summary = await cash.dailySummary({ date: day });
      expect(summary.sessions).toHaveLength(2);
      expect(summary.breakdown.find((r: any) => r.type === "deposit")?.totalIQD).toBe(25000);
      expect(summary.breakdown.find((r: any) => r.type === "withdrawal")?.totalIQD).toBe(10000);
      expect(summary.session.status).toBe("open"); // the latest session stays the headline session
    });
    it("a single-session day keeps the previous shape and balances", async () => {
      await open(100000); await cash.deposit({ amountIQD: 25000, description: "Synthetic deposit" });
      const summary = await cash.dailySummary({ date: day });
      expect(summary.sessions).toHaveLength(1);
      expect(summary.balances.expectedIQD).toBe(125000);
      expect(summary.session.id).toBe(summary.sessions[0].id);
    });
    it("another store's sessions never appear", async () => {
      await q("INSERT INTO cash_register_sessions (id,store_id,opened_by,session_date,status) VALUES ('b3-other',?,'x',?,'open')", [B, day]);
      await open(1000);
      const summary = await cash.dailySummary({ date: day });
      expect(summary.sessions.map((s: any) => s.id)).not.toContain("b3-other");
    });
    it("a day with no session still returns null", async () => {
      expect(await cash.dailySummary({ date: day })).toBeNull();
    });
  });

  describe("CSH-03: reversals cannot post inside a closed accounting period", () => {
    const OPEN_DATE = "2020-01-02";
    async function deliverySettlement(transactionDate = day) {
      await holder.base.insert(S.deliveryCompanies).values({ id: "b3-company", storeId: A, name: "Synthetic company" });
      await holder.base.insert(S.deliveryTransactions).values({ id: "b3-settlement", storeId: A, deliveryCompanyId: "b3-company", transactionType: "settlement", amountDinar: 20000, transactionDate, cashTransactionId: "original-cash" });
    }
    async function paidPayroll() {
      await holder.base.insert(S.hrEmployees).values({ id: "b3-employee", storeId: A, name: "Synthetic employee", hireDate: day });
      await holder.base.insert(S.hrPayroll).values({ id: "b3-payroll", storeId: A, employeeId: "b3-employee", month: 10, year: 2026, status: "paid", baseSalary: 60000, netSalary: 60000, currency: "IQD", cashTransactionId: "original-payroll-cash" });
    }
    const written = async () => ({
      journal: (await q("SELECT id FROM journal_entries WHERE store_id=?", [A])).length,
      reversals: (await q("SELECT id FROM financial_reversals WHERE store_id=?", [A])).length,
      tillRows: (await q("SELECT id FROM cash_register_transactions WHERE store_id=?", [A])).length,
    });
    it("delivery settlement reversal into a closed period is refused and writes nothing", async () => {
      await open(); await deliverySettlement(); await closePeriod();
      const before = await written();
      await expect(delivery.voidSettlement({ id: "b3-settlement", reason: "Synthetic reversal", reversalDate: day })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await written()).toEqual(before);
      expect((await q("SELECT pending_balance_dinar AS n FROM delivery_companies WHERE id='b3-company'"))[0].n).toBe(0);
    });
    it("payroll payment reversal into a closed period is refused; the payroll stays paid", async () => {
      await open(); await paidPayroll(); await closePeriod();
      const before = await written();
      await expect(hr.payroll.voidPayment({ id: "b3-payroll", reason: "Synthetic reversal", reversalDate: day })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await written()).toEqual(before);
      expect((await q("SELECT status FROM hr_payroll WHERE id='b3-payroll'"))[0].status).toBe("paid");
    });
    it("the default reversal date (today) is guarded too, not only an explicit date", async () => {
      await open(); await deliverySettlement(); await closePeriod();
      await expect(delivery.voidSettlement({ id: "b3-settlement", reason: "Synthetic reversal" })).rejects.toMatchObject({ code: "CONFLICT" });
    });
    it("an impossible or non-canonical reversal date is a BAD_REQUEST before any effect", async () => {
      await open(); await deliverySettlement(); await paidPayroll();
      await expect(delivery.voidSettlement({ id: "b3-settlement", reason: "Synthetic reversal", reversalDate: "2026-02-31" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(hr.payroll.voidPayment({ id: "b3-payroll", reason: "Synthetic reversal", reversalDate: "01/02/2026" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect((await written()).journal).toBe(1); // only the till-open entry
    });
    it("an otherwise open date before the settlement is not a valid reversal date", async () => {
      await open(); await deliverySettlement("2020-01-03"); await closePeriod();
      const before = await written();
      await expect(delivery.voidSettlement({ id: "b3-settlement", reason: "Synthetic reversal", reversalDate: OPEN_DATE })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await written()).toEqual(before);
      expect((await q("SELECT pending_balance_dinar AS n FROM delivery_companies WHERE id='b3-company'"))[0].n).toBe(0);
    });
    it("an open reversal date cannot bypass the current closed cash posting day", async () => {
      await open(); await deliverySettlement("2020-01-01"); await closePeriod();
      const before = await written();
      await expect(delivery.voidSettlement({ id: "b3-settlement", reason: "Synthetic reversal", reversalDate: OPEN_DATE })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await written()).toEqual(before);
    });
    it("a closed period elsewhere does not block a reversal dated in an open period (journal carries that date)", async () => {
      await open(); await deliverySettlement("2020-01-01"); await closePeriod("2019-12-31");
      await q("DELETE FROM cash_register_transactions WHERE store_id=?", [A]);
      await delivery.voidSettlement({ id: "b3-settlement", reason: "Synthetic reversal", reversalDate: OPEN_DATE });
      const [entry] = await q("SELECT entry_date FROM journal_entries WHERE store_id=? AND entry_type='delivery_settlement_reversal'", [A]);
      expect(String(entry.entry_date).slice(0, 10)).toBe(OPEN_DATE);
      expect((await written()).reversals).toBe(1);
    });
  });

  describe("CSH-01: a store can never have two open tills", () => {
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const activeTills = async (storeId = A) => (await q("SELECT id FROM cash_register_sessions WHERE store_id=? AND status='open'", [storeId])).length;
    it("two simultaneous open requests create exactly one till; the other is refused as already open", async () => {
      // Both requests pause 250 ms after their till lookup: without a store-level lock both would see "no till" and both insert.
      holder.db = interceptReads(async () => { await sleep(250); }, S.cashRegisterSessions);
      const results = await Promise.allSettled([open(), open()]);
      holder.db = holder.base;
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(refused.reason).toMatchObject({ code: "CONFLICT" });
      expect(await activeTills()).toBe(1);
      expect((await q("SELECT id FROM journal_entries WHERE store_id=? AND entry_type='cash_register_open'", [A]))).toHaveLength(1);
    });
    it("five simultaneous open requests still leave one till and one opening journal entry", async () => {
      holder.db = interceptReads(async () => { await sleep(120); }, S.cashRegisterSessions);
      const results = await Promise.allSettled([open(), open(), open(), open(), open()]);
      holder.db = holder.base;
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await activeTills()).toBe(1);
    });
    it("two different stores can open their tills at the same time (the lock is per store)", async () => {
      const cashB = (await import("./cashRegisterRouter")).cashRegisterRouter.createCaller(ctx(B));
      holder.db = interceptReads(async () => { await sleep(150); }, S.cashRegisterSessions);
      const results = await Promise.allSettled([open(), cashB.openSession({ openingBalanceIQD: 5000 })]);
      holder.db = holder.base;
      expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await activeTills(A)).toBe(1); expect(await activeTills(B)).toBe(1);
    });
    it("open, close and reopen still works: closed history never blocks a new till", async () => {
      await open(); await cash.closeSession({ closingBalanceIQD: 100000 });
      await open(100000);
      expect(await activeTills()).toBe(1);
      expect((await q("SELECT id FROM cash_register_sessions WHERE store_id=?", [A]))).toHaveLength(2);
    });
    it("an open request while a till is already open is refused", async () => {
      await open();
      await expect(open()).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await activeTills()).toBe(1);
    });
  });

  describe("CSH-02: a cash posting can never land in a till that closes at the same moment", () => {
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const post = (executor: any, amountIQD = 25000) => import("./financePostingService").then(async ({ requireCashTransaction, addJournalEntry }) => {
      const row = await requireCashTransaction({ storeId: A, userId: ctx().user.userId, transactionType: "expense", direction: "out", amountIQD, referenceType: "expense", referenceId: "b3-race", description: "Synthetic expense", executor });
      await addJournalEntry({ storeId: A, userId: ctx().user.userId, entryType: "expense", description: "Synthetic expense", creditAmountIQD: amountIQD, referenceType: "expense", referenceId: "b3-race", executor });
      return row;
    });
    /** The closed till must account for every movement that references it: counted-at-close == ledger. */
    async function assertClosedTillMatchesLedger() {
      const sessions = await q("SELECT id,status,opening_balance_iqd AS opening,expected_balance_iqd AS expected FROM cash_register_sessions WHERE store_id=?", [A]);
      for (const row of sessions.filter((r: any) => r.status === "closed")) {
        const [sum] = await q("SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount_iqd ELSE -amount_iqd END),0) AS net FROM cash_register_transactions WHERE session_id=?", [row.id]);
        expect(Number(row.expected)).toBe(Number(row.opening) + Number(sum.net));
      }
    }
    it("posting already in flight when the close starts: the close waits and counts the movement", async () => {
      await open();
      const read = deferred(), resume = deferred(); let intercepted = false;
      holder.db = interceptReads(async () => { if (!intercepted) { intercepted = true; read.resolve(); await resume.promise; } }, S.cashRegisterSessions);
      const posting = holder.db.transaction((tx: any) => post(tx));
      await read.promise; holder.db = holder.base;
      const closing = cash.closeSession({ closingBalanceIQD: 75000 });
      await sleep(400); // the close must be queued behind the posting, not racing past it
      resume.resolve();
      const [postResult, closeResult] = await Promise.allSettled([posting, closing]);
      expect(postResult.status).toBe("fulfilled");
      expect(closeResult.status).toBe("fulfilled");
      expect((closeResult as any).value.expectedIQD).toBe(75000);
      await assertClosedTillMatchesLedger();
    });
    it("close already running when the posting starts: the posting is refused, nothing lands in the closed till", async () => {
      await open();
      const read = deferred(), resume = deferred(); let intercepted = false;
      holder.db = interceptReads(async () => { if (!intercepted) { intercepted = true; read.resolve(); await resume.promise; } }, S.cashRegisterSessions);
      const closing = cash.closeSession({ closingBalanceIQD: 100000 });
      await read.promise; holder.db = holder.base;
      const posting = holder.db.transaction((tx: any) => post(tx));
      await sleep(400);
      resume.resolve();
      const [closeResult, postResult] = await Promise.allSettled([closing, posting]);
      expect(closeResult.status).toBe("fulfilled");
      expect(postResult.status).toBe("rejected");
      expect((postResult as PromiseRejectedResult).reason).toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(await q("SELECT id FROM cash_register_transactions WHERE store_id=?", [A])).toHaveLength(0);
      expect(await q("SELECT id FROM journal_entries WHERE store_id=? AND entry_type='expense'", [A])).toHaveLength(0);
      await assertClosedTillMatchesLedger();
    });
    it("a real expense request racing a real close ends with a consistent till in either order", async () => {
      await open();
      const results = await Promise.allSettled([
        accounting.expenses.create({ category: "other", amountDinar: 25000, expenseDate: day, paymentMethod: "cash", description: "Synthetic racing expense" }),
        cash.closeSession({ closingBalanceIQD: 100000 }),
      ]);
      expect(results[1].status).toBe("fulfilled");
      await assertClosedTillMatchesLedger();
      const expenseRows = await q("SELECT id FROM expenses WHERE store_id=?", [A]);
      const tillRows = await q("SELECT id FROM cash_register_transactions WHERE store_id=? AND transaction_type='expense'", [A]);
      expect(tillRows.length).toBe(expenseRows.length); // the expense and its cash movement commit together or not at all
    });
    it("with the till closed, a cash posting is refused and writes nothing (unchanged behaviour)", async () => {
      await expect(holder.db.transaction((tx: any) => post(tx))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(await q("SELECT id FROM cash_register_transactions WHERE store_id=?", [A])).toHaveLength(0);
    });
    it("a posting without a caller transaction still lands atomically in the open till", async () => {
      await open();
      const { addCashTransaction } = await import("./financePostingService");
      const row = await addCashTransaction({ storeId: A, userId: ctx().user.userId, transactionType: "deposit", direction: "in", amountIQD: 1000 });
      expect(row).not.toBeNull();
      expect((await cash.activeSession()).expectedIQD).toBe(101000);
    });
  });
  describe("CSH-08: closing an accounting period serializes with financial postings", () => {
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const expense = (caller = accounting, extra: Record<string, unknown> = {}) =>
      caller.expenses.create({ category: "other", amountDinar: 5000, expenseDate: day, paymentMethod: "transfer", description: "Synthetic period race expense", ...extra });
    const closeToday = () => accounting.periods.close({ periodStart: day, periodEnd: day });
    const settledWithin = (promise: Promise<unknown>, ms: number) => Promise.race([promise.then(() => true, () => true), sleep(ms).then(() => false)]);

    it("an expense already past its period check when the close starts: the close waits for it instead of closing around it", async () => {
      const read = deferred(), resume = deferred(); let intercepted = false;
      holder.db = interceptReads(async () => { if (!intercepted) { intercepted = true; read.resolve(); await resume.promise; } }, S.accountingPeriods);
      const posting = expense();
      await read.promise; holder.db = holder.base;
      const closing = closeToday();
      const closedWhileInFlight = await settledWithin(closing, 500);
      resume.resolve();
      const [postResult, closeResult] = await Promise.allSettled([posting, closing]);
      expect(closedWhileInFlight).toBe(false); // SAFE: the close is queued behind the posting
      expect(postResult.status).toBe("fulfilled");
      expect(closeResult.status).toBe("fulfilled");
      expect(await q("SELECT id FROM expenses WHERE store_id=?", [A])).toHaveLength(1);
    });
    it("a close already running when an expense starts: the expense waits, then is refused because the period is closed", async () => {
      const read = deferred(), resume = deferred(); let intercepted = false;
      holder.db = interceptReads(async () => { if (!intercepted) { intercepted = true; read.resolve(); await resume.promise; } }, S.accountingPeriods);
      const closing = closeToday();
      await read.promise; holder.db = holder.base;
      const posting = expense();
      await sleep(500);
      resume.resolve();
      const [closeResult, postResult] = await Promise.allSettled([closing, posting]);
      expect(closeResult.status).toBe("fulfilled");
      expect(postResult.status).toBe("rejected");
      expect((postResult as PromiseRejectedResult).reason).toMatchObject({ code: "CONFLICT" });
      expect(await q("SELECT id FROM expenses WHERE store_id=?", [A])).toHaveLength(0);
    });
    it("another store is never blocked by this store's period close", async () => {
      const read = deferred(), resume = deferred(); let intercepted = false;
      holder.db = interceptReads(async () => { if (!intercepted) { intercepted = true; read.resolve(); await resume.promise; } }, S.accountingPeriods);
      const closing = closeToday();
      await read.promise; holder.db = holder.base;
      const otherStore = (await import("./accountingRouter")).accountingRouter.createCaller(ctx(B));
      const finished = await settledWithin(expense(otherStore), 3000);
      resume.resolve();
      await closing;
      expect(finished).toBe(true);
      expect(await q("SELECT id FROM expenses WHERE store_id=?", [B])).toHaveLength(1);
    });
    it("reopen runs inside one transaction: a reopened period accepts postings again, a closed one refuses them", async () => {
      await closeToday();
      await expect(expense()).rejects.toMatchObject({ code: "CONFLICT" });
      const [period] = await q("SELECT id FROM accounting_periods WHERE store_id=?", [A]);
      await accounting.periods.reopen({ id: period.id, reason: "Synthetic reopen" });
      await expect(expense()).resolves.toBeDefined();
      await expect(accounting.periods.reopen({ id: period.id, reason: "Synthetic second reopen" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });
    it("a till close and a period close racing each other never deadlock and both finish", async () => {
      for (let round = 0; round < 4; round += 1) {
        await q("DELETE FROM accounting_periods WHERE store_id=?", [A]);
        await q("DELETE FROM cash_register_sessions WHERE store_id=?", [A]);
        await open();
        const results = await Promise.allSettled([cash.closeSession({ closingBalanceIQD: 100000 }), closeToday()]);
        for (const result of results) {
          if (result.status === "rejected") expect(String((result as PromiseRejectedResult).reason?.code || (result as PromiseRejectedResult).reason?.message)).not.toMatch(/DEADLOCK|1213|Deadlock/i);
        }
        expect(await q("SELECT id FROM accounting_periods WHERE store_id=? AND status='closed'", [A])).toHaveLength(results[1].status === "fulfilled" ? 1 : 0);
      }
    });
  });
});
