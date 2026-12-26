import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cashMinor, cashDecimal } from "../shared/cashMoney";

const h = vi.hoisted(() => ({ rows: {} as Record<string, any[]>, events: [] as any[], failTable: "", failNotification: false, sequence: 0, notification: vi.fn(), periodClosed: false, midnight: false }));

vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, middleware: t.middleware, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED" });
    return next({ ctx });
  }) };
});
vi.mock("drizzle-orm", async (original) => {
  const real = await original<typeof import("drizzle-orm")>();
  const col = (c: any) => c.name ?? c;
  return { ...real,
    eq: (c: any, value: any) => ({ op: "eq", column: col(c), value }),
    gte: (c: any, value: any) => ({ op: "gte", column: col(c), value }),
    lte: (c: any, value: any) => ({ op: "lte", column: col(c), value }),
    isNull: (c: any) => ({ op: "eq", column: col(c), value: null }),
    and: (...items: any[]) => ({ op: "and", items }),
    inArray: (c: any, value: any) => ({ op: "in", column: col(c), value }),
    desc: (c: any) => ({ descending: true, column: col(c) }),
    asc: (c: any) => ({ descending: false, column: col(c) }),
  };
});
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return { schema, db: { select, selectDistinct: select, insert, update, execute: async () => { h.events.push({ kind: "counter" }); h.sequence++; return [{ affectedRows: 1 }]; }, transaction } };
});
vi.mock("./notificationRouter", () => ({ isNotificationEnabled: async () => true, createStoreNotification: (...args: any[]) => h.notification(...args) }));

function tableName(table: any) { return table[Symbol.for("drizzle:Name")]; }
function data(table: any): any[] { return h.rows[tableName(table)] ??= []; }
function field(table: any, databaseName: string) { return Object.keys(table).find(k => table[k]?.name === databaseName) ?? databaseName; }
function matches(table: any, row: any, predicate?: any): boolean {
  if (!predicate) return true;
  if (predicate.op === "and") return predicate.items.every((item: any) => matches(table, row, item));
  const v = row[field(table, predicate.column)];
  if (predicate.op === "eq") return v === predicate.value;
  if (predicate.op === "gte") return v >= predicate.value;
  if (predicate.op === "lte") return v <= predicate.value;
  if (predicate.op === "in") return predicate.value.includes(v);
  throw new Error("Unexpected predicate");
}
function select(fields?: any): any {
  let table: any, predicate: any, limit: number | undefined;
  const query: any = {};
  query.from = (t: any) => { table = t; return query; };
  query.where = (p: any) => { predicate = p; return query; };
  query.limit = (n: number) => { limit = n; return query; };
  query.orderBy = query.offset = query.groupBy = () => query;
  query.for = () => { h.events.push({ kind: "lock", table: tableName(table) }); return query; };
  query.then = (resolve: any, reject: any) => Promise.resolve().then(() => {
    h.events.push({ kind: "select", table: tableName(table), predicate });
    const rows = data(table).filter(row => matches(table, row, predicate));
    if (fields && "seq" in fields) return [{ seq: Math.max(0, ...rows.map(r => r.sequenceNumber)) }];
    if (fields && "lastSequence" in fields) return [{ lastSequence: h.sequence }];
    if (fields && "totalInUSD" in fields) {
      return [Object.fromEntries((["IQD", "USD"] as const).flatMap(currency => ["in", "out"].map(direction => [
        `total${direction === "in" ? "In" : "Out"}${currency}`,
        cashDecimal(rows.filter(r => r.direction === direction).reduce((sum, r) => sum + cashMinor(r[`amount${currency}`], currency), 0n), currency),
      ])))];
    }
    if (fields && "totalUSD" in fields) {
      const groups = new Map<string, any[]>();
      rows.forEach(row => { const key = `${row.transactionType}:${row.direction}`; groups.set(key, [...(groups.get(key) ?? []), row]); });
      return Array.from(groups.values()).map(group => ({ transactionType: group[0].transactionType, direction: group[0].direction, txnCount: group.length,
        totalIQD: cashDecimal(group.reduce((sum, row) => sum + cashMinor(row.amountIQD, "IQD"), 0n), "IQD"),
        totalUSD: cashDecimal(group.reduce((sum, row) => sum + cashMinor(row.amountUSD, "USD"), 0n), "USD"),
      }));
    }
    if (fields && "debitUSD" in fields) {
      return [{ count: rows.length, ...Object.fromEntries((["IQD", "USD"] as const).flatMap(currency => ["debit", "credit"].map(side => [
        `${side}${currency}`, cashDecimal(rows.reduce((sum, row) => sum + cashMinor(row[`${side}Amount${currency}`], currency), 0n), currency),
      ]))) }];
    }
    const sliced = limit === undefined ? rows : rows.slice(0, limit);
    return sliced.map(row => fields ? Object.fromEntries(Object.entries(fields).map(([key, col]: any) => [key, row[field(table, col.name)]])) : { ...row });
  }).then(resolve, reject);
  return query;
}
function insert(table: any): any {
  return { values: (value: any) => {
    let duplicate = false;
    const execute = () => {
      const name = tableName(table); h.events.push({ kind: "insert", table: name, value: { ...value } });
      if (h.failTable === name) throw new Error(`synthetic failure ${name}`);
      const rows = data(table);
      if (duplicate && rows.some(r => r.storeId === value.storeId && r.kind === value.kind && r.requestId === value.requestId)) return [{ affectedRows: 0 }];
      rows.push({ result: null, ...value }); return [{ affectedRows: 1 }];
    };
    const pending: any = { then: (resolve: any, reject: any) => Promise.resolve().then(execute).then(resolve, reject), onDuplicateKeyUpdate: () => { duplicate = true; return pending; } };
    return pending;
  } };
}
function update(table: any): any {
  return { set: (value: any) => ({ where: async (predicate: any) => {
    h.events.push({ kind: "update", table: tableName(table), value });
    const rows = data(table).filter(row => matches(table, row, predicate)); rows.forEach(row => Object.assign(row, value));
    return [{ affectedRows: rows.length }];
  } }) };
}
async function transaction(callback: any) {
  const snapshot = JSON.stringify(h.rows), sequence = h.sequence;
  const tx: any = { select, insert, update, execute: async () => { h.sequence++; h.events.push({ kind: "counter" }); return [{ affectedRows: 1 }]; }, rollback: () => { throw new Error("rollback"); } };
  try { return await callback(tx); }
  catch (error) { h.rows = JSON.parse(snapshot); h.sequence = sequence; throw error; }
}

const { cashRegisterRouter, addCashTransaction, addJournalEntry, describeCashDifference } = await import("./cashRegisterRouter");
const owner = { req: {}, res: {}, user: { userId: "owner-a", storeId: "store-a", role: "store_admin", name: "مالك" } } as any;
const staff = { ...owner, user: { ...owner.user, userId: "operator-a", role: "user" } };
const session = (sessionDate = "2026-12-24", storeId = "store-a") => ({ id: `session-${storeId}`, storeId, status: "open", sessionDate, openingBalanceIQD: 0, openingBalanceUSD: "0.10", notes: "افتتاح", openedAt: new Date() });
const sessions = () => h.rows.cash_register_sessions ??= [];
const cash = () => h.rows.cash_register_transactions ??= [];
const journal = () => h.rows.journal_entries ??= [];
const receipts = () => h.rows.xm_operation_receipts ??= [];

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-24T09:00:00Z"));
  h.rows = { stores: [{ id: "store-a", ownerOpenId: "owner-a" }], journal_sequences: [{}] };
  h.events = []; h.sequence = 0; h.failTable = ""; h.notification.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("rem24 cash router precision and transaction contract", () => {
  it("closes 0.10 + 0.20 at 0.30 with zero difference and no alert", async () => {
    sessions().push(session()); cash().push({ sessionId: "session-store-a", storeId: "store-a", direction: "in", amountIQD: 0, amountUSD: "0.20" });
    const result = await cashRegisterRouter.createCaller(owner).closeSession({ closingBalanceIQD: 0, closingBalanceUSD: 0.30 });
    expect(result).toMatchObject({ expectedUSD: 0.30, differenceUSD: 0, differenceIQD: 0 });
    expect(sessions()[0]).toMatchObject({ expectedBalanceUSD: "0.3", differenceUSD: "0", status: "closed" });
    expect(h.notification).not.toHaveBeenCalled(); expect(journal()).toHaveLength(1);
    expect(describeCashDifference(0, -5.551115123125783e-17)).toBe("متطابق");
  });
  it("returns the same exact cents from activeSession, dailySummary and journal totals", async () => {
    sessions().push(session());
    cash().push({ sessionId: "session-store-a", storeId: "store-a", transactionType: "deposit", direction: "in", amountIQD: 0, amountUSD: "0.20" });
    journal().push({ storeId: "store-a", entryType: "deposit", sequenceNumber: 1, debitAmountIQD: 0, creditAmountIQD: 0, debitAmountUSD: "0.10", creditAmountUSD: "0.00" },
      { storeId: "store-a", entryType: "deposit", sequenceNumber: 2, debitAmountIQD: 0, creditAmountIQD: 0, debitAmountUSD: "0.20", creditAmountUSD: "0.00" });
    const caller = cashRegisterRouter.createCaller(owner);
    expect(await caller.activeSession()).toMatchObject({ expectedUSD: 0.30 });
    const summary = await caller.dailySummary({ date: "2026-12-24" });
    expect(summary?.balances.expectedUSD).toBe(0.30);
    expect(summary?.sessions[0].balances.expectedUSD).toBe(0.30);
    expect(summary?.breakdown).toEqual([{ type: "deposit", direction: "in", totalIQD: 0, totalUSD: 0.20, count: 1 }]);
    expect((await caller.journal({})).totals).toMatchObject({ count: 2, debitUSD: 0.30, creditUSD: 0 });
  });
  it("alerts once for a real missing cent and replay does not close or notify twice", async () => {
    sessions().push(session());
    const input = { closingBalanceIQD: 0, closingBalanceUSD: 0.09, requestId: "cash-close-once" };
    const caller = cashRegisterRouter.createCaller(owner);
    const first = await caller.closeSession(input);
    expect(first).toMatchObject({ differenceUSD: -0.01 }); expect(h.notification).toHaveBeenCalledTimes(1);
    expect(h.notification.mock.calls[0][0].message).toContain("عجز 0.01 USD");
    const second = await caller.closeSession(input);
    expect(second).toEqual(first); expect(journal()).toHaveLength(1); expect(h.notification).toHaveBeenCalledTimes(1);
  });
  it.each(["openSession", "closeSession", "deposit", "withdraw"] as const)("rejects sub-unit or excessive money before %s writes", async command => {
    sessions().push(session());
    const caller: any = cashRegisterRouter.createCaller(owner);
    const payload = command === "openSession" ? { openingBalanceIQD: 0.5 } : command === "closeSession" ? { closingBalanceIQD: 0, closingBalanceUSD: 1.005 } : { amountIQD: 2147483648, description: "مبلغ غير صالح" };
    await expect(caller[command](payload)).rejects.toBeTruthy(); expect(journal()).toHaveLength(0); expect(cash()).toHaveLength(0);
  });
  it("rejects an expected balance exceeding close storage without corrupting the open session", async () => {
    sessions().push({ ...session(), openingBalanceIQD: 2147483647 }); cash().push({ storeId: "store-a", sessionId: "session-store-a", direction: "in", amountIQD: 1, amountUSD: "0" });
    await expect(cashRegisterRouter.createCaller(owner).closeSession({ closingBalanceIQD: 0 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(sessions()[0].status).toBe("open"); expect(journal()).toHaveLength(0);
  });
  it("keeps stale till closable, but refuses all new real cash in stale/future/missing-date tills", async () => {
    for (const date of ["2026-12-23", "2026-12-25", null]) {
      h.rows.cash_register_sessions = [{ ...session(), sessionDate: date }];
      await expect(addCashTransaction({ storeId: "store-a", userId: "owner-a", transactionType: "debt_collection", direction: "in", amountIQD: 1 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
    h.rows.cash_register_sessions = [session("2026-12-23")];
    await expect(cashRegisterRouter.createCaller(owner).closeSession({ closingBalanceIQD: 0, closingBalanceUSD: 0.1 })).resolves.toMatchObject({ differenceUSD: 0 });
  });
  it("uses today's actual cash day but preserves a legitimate historical journal business date", async () => {
    sessions().push(session());
    await transaction(async (tx: any) => {
      await addCashTransaction({ storeId: "store-a", userId: "owner-a", transactionType: "sale", direction: "in", amountIQD: 1000, executor: tx });
      await addJournalEntry({ storeId: "store-a", userId: "owner-a", entryType: "sale", description: "مستند تاريخي", debitAmountIQD: 1000, entryDate: "2026-11-15", executor: tx });
    });
    expect(cash()[0].sessionId).toBe("session-store-a"); expect(journal()[0].entryDate).toBe("2026-11-15");
    const locks = h.events.filter(e => e.kind === "lock").map(e => e.table);
    expect(locks[0]).toBe("stores"); expect(locks).toContain("cash_register_sessions");
    expect(h.events.findIndex(e => e.kind === "counter")).toBeGreaterThan(h.events.findIndex(e => e.kind === "lock" && e.table === "cash_register_sessions"));
  });
  it("blocks actual cash if today's accounting period is closed even for historical caller dates", async () => {
    sessions().push(session()); h.rows.accounting_periods = [{ id: "p", storeId: "store-a", status: "closed", periodStart: "2026-12-24", periodEnd: "2026-12-24" }];
    await expect(addCashTransaction({ storeId: "store-a", userId: "owner-a", transactionType: "sale", direction: "in", amountIQD: 1000 })).rejects.toMatchObject({ code: "CONFLICT" }); expect(cash()).toHaveLength(0);
  });
  it("fails closed when attribution crosses Baghdad midnight", async () => {
    sessions().push(session());
    // The awaited period read changes the clock, simulating an in-flight operation.
    const originalSelect = select;
    const { createFinancePostingService } = await import("./financePostingService");
    const database = await import("./db");
    const service = createFinancePostingService({ ...database, lockStoreFinance: async () => undefined, assertAccountingPeriodOpen: async () => undefined,
      parseCanonicalBusinessDate: (date: string) => date,
      resolveOperationalAttribution: async () => { vi.setSystemTime(new Date("2026-12-24T21:00:00Z")); return { userId: "owner-a", employeeId: null }; },
    } as any);
    await expect(service.addCashTransaction({ storeId: "store-a", userId: "owner-a", transactionType: "deposit", direction: "in", amountIQD: 1 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(cash()).toHaveLength(0);
    expect(originalSelect).toBeTypeOf("function");
  });
  it("rolls back the cash write and receipt if the journal insert fails", async () => {
    sessions().push(session()); h.failTable = "journal_entries";
    await expect(cashRegisterRouter.createCaller(owner).deposit({ amountIQD: 500, description: "إيداع", requestId: "deposit-rollback" })).rejects.toThrow("synthetic failure");
    expect(cash()).toHaveLength(0); expect(journal()).toHaveLength(0); expect(receipts()).toHaveLength(0);
  });
  it("replays each keyed cash operation before current-state guards; different IDs remain distinct", async () => {
    const caller = cashRegisterRouter.createCaller(owner);
    const opening = { openingBalanceIQD: 0, openingBalanceUSD: 0.1, requestId: "open-request-1" };
    const first = await caller.openSession(opening); expect(await caller.openSession(opening)).toEqual(first); expect(sessions()).toHaveLength(1);
    const deposit = { amountIQD: 100, description: "إيداع", requestId: "deposit-request-1" };
    expect(await caller.deposit(deposit)).toEqual(await caller.deposit(deposit)); expect(cash()).toHaveLength(1);
    await caller.deposit({ ...deposit, requestId: "deposit-request-2" }); expect(cash()).toHaveLength(2);
    await expect(caller.deposit({ ...deposit, amountIQD: 101 })).rejects.toMatchObject({ code: "CONFLICT" });
    const withdrawal = { amountUSD: 0.01, description: "سحب", requestId: "withdraw-request-1" };
    expect(await caller.withdraw(withdrawal)).toEqual(await caller.withdraw(withdrawal)); expect(cash()).toHaveLength(3);
  });
  it("preserves a legitimate historic reversal business date while settling real cash in today's till", async () => {
    sessions().push(session());
    cash().push({ id: "manual-a", storeId: "store-a", sessionId: "session-store-a", transactionType: "deposit", direction: "in", referenceType: "manual", amountIQD: 100, amountUSD: "0", currency: "IQD" });
    const caller = cashRegisterRouter.createCaller(owner);
    const input = { id: "manual-a", reason: "عكس موثق", reversalDate: "2026-11-15", requestId: "void-request-1" };
    const first = await caller.voidManualTransaction(input);
    expect(first).toMatchObject({ reversalDate: "2026-11-15", settlementDate: "2026-12-24" });
    expect(first).toEqual(await caller.voidManualTransaction(input));
    expect(cash()).toHaveLength(2); expect(h.rows.financial_reversals).toHaveLength(1);
    expect(cash()[1].sessionId).toBe("session-store-a");
    expect(journal()[0].entryDate).toBe("2026-11-15");
    expect(h.rows.financial_reversals[0].reversalDate).toBe("2026-11-15");
  });
  it("enforces precision and capacity at both shared posting helpers, not only router inputs", async () => {
    sessions().push(session());
    for (const amount of [0.5, 2147483648, -1, Infinity]) {
      await expect(addJournalEntry({ storeId: "store-a", userId: "owner-a", entryType: "test", description: "تحقق", debitAmountIQD: amount })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(addCashTransaction({ storeId: "store-a", userId: "owner-a", transactionType: "deposit", direction: "in", amountIQD: amount })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    await expect(addJournalEntry({ storeId: "store-a", userId: "owner-a", entryType: "test", description: "تحقق", debitAmountUSD: 1.005 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(addCashTransaction({ storeId: "store-a", userId: "owner-a", transactionType: "deposit", direction: "in", amountIQD: 0, amountUSD: 1.005 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(addCashTransaction({ storeId: "store-a", userId: "owner-a", transactionType: "deposit", direction: "in", amountIQD: 1, currency: "EUR" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(cash()).toHaveLength(0); expect(journal()).toHaveLength(0);
  });
  it("keeps tenant cash separate and denies financial writes without permission", async () => {
    sessions().push(session("2026-12-24", "store-b"));
    await expect(addCashTransaction({ storeId: "store-a", userId: "owner-a", transactionType: "deposit", direction: "in", amountIQD: 1 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(cashRegisterRouter.createCaller(staff).deposit({ amountIQD: 1, description: "غير مخول" })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(cash()).toHaveLength(0);
  });
  it("persists blind close DTOs for operators without accountingView, including receipt recovery", async () => {
    const { clearPermissionsCache } = await import("./permissionMiddleware"); clearPermissionsCache();
    h.rows.user_permissions = [{ userId: "operator-a", cashRegisterOperate: true, accountingView: false }]; sessions().push(session());
    const input = { closingBalanceIQD: 0, closingBalanceUSD: 0.09, requestId: "blind-close-key" };
    const result = await cashRegisterRouter.createCaller(staff).closeSession(input);
    expect(result).toMatchObject({ expectedUSD: null, differenceUSD: null, balancesHidden: true });
    expect(JSON.parse(receipts()[0].result).value).toMatchObject({ expectedUSD: null, differenceUSD: null, balancesHidden: true });
    expect(h.notification).toHaveBeenCalledTimes(1);
  });
});
