import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// No real database or network module is imported. Predicates remain structured
// so these tests check store/status scoping rather than just queued mock rows.
const h = vi.hoisted(() => {
  const table = (name: string, columns: string[]) => Object.fromEntries(columns.map(key => [key, `${name}.${key}`]));
  const schema = {
    stores: table("stores", ["id", "ownerOpenId"]),
    cashRegisterSessions: table("sessions", ["id", "storeId", "status", "sessionDate", "openedAt", "closedAt", "closingBalanceIQD", "closingBalanceUSD", "closedBy"]),
    cashRegisterTransactions: table("cash", ["id", "storeId", "sessionId", "direction", "amountIQD", "amountUSD", "createdAt", "referenceType", "referenceId"]),
    journalEntries: table("journal", ["id", "storeId", "sequenceNumber", "entryDate", "entryType", "referenceType", "referenceId"]),
    journalSequences: table("sequences", ["storeId", "lastSequence", "updatedAt"]),
    financialReversals: table("reversals", ["id", "storeId", "sourceType", "sourceId"]),
    userPermissions: table("permissions", ["userId"]),
    subscriptions: table("subscriptions", ["storeId"]),
  };
  return {
    schema,
    sessions: [] as any[],
    cash: [] as any[],
    journal: [] as any[],
    reversals: [] as any[],
    permissions: [] as any[],
    events: [] as any[],
    transactions: 0,
    attribution: vi.fn(async ({ userId }: any) => ({ userId, employeeId: "employee-a" })),
    period: vi.fn(async () => undefined),
    beforeInsert: vi.fn(async (_table: string, _row: any) => undefined),
    beforeRead: vi.fn((_table: string) => undefined),
  };
});

// operationSettlementDates imports this table directly; the posting service
// obtains the same table through db.schema. Both must share one identity.
vi.mock("../drizzle/schema", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../drizzle/schema")>()),
  cashRegisterSessions: h.schema.cashRegisterSessions,
}));

type Predicate = { op: string; column?: string; value?: any; items?: Predicate[] };
function matches(row: any, predicate?: Predicate): boolean {
  if (!predicate) return true;
  if (predicate.op === "and") return predicate.items!.every(item => matches(row, item));
  if (predicate.op === "eq") return row[predicate.column!.split(".").at(-1)!] === predicate.value;
  if (predicate.op === "in") return predicate.value.includes(row[predicate.column!.split(".").at(-1)!]);
  throw new Error(`Unimplemented test predicate: ${predicate.op}`);
}
function nameOf(table: unknown): string {
  const name = Object.entries(h.schema).find(([, value]) => value === table)?.[0];
  if (!name) throw new Error("Unexpected table in synthetic test");
  return name;
}
function rowsFor(table: unknown, storeId = "store-a"): any[] {
  switch (nameOf(table)) {
    case "stores": return [{ id: storeId, ownerOpenId: `owner-${storeId}` }];
    case "cashRegisterSessions": return h.sessions;
    case "cashRegisterTransactions": return h.cash;
    case "journalEntries": return h.journal;
    case "journalSequences": return [{ storeId, lastSequence: h.journal.length + 1 }];
    case "financialReversals": return h.reversals;
    case "userPermissions": return h.permissions;
    default: return [];
  }
}
function select(fields?: any): any {
  let table: any, predicate: Predicate | undefined, limit: number | undefined, locked = false;
  let ordering: any[] = [];
  const query: any = {};
  query.from = (value: unknown) => { table = value; return query; };
  query.where = (value: Predicate) => { predicate = value; return query; };
  query.orderBy = (...value: any[]) => { ordering = value; return query; };
  query.limit = (value: number) => { limit = value; return query; };
  query.offset = () => query;
  query.for = (mode: string) => { expect(mode).toBe("update"); locked = true; return query; };
  query.then = (resolve: any, reject: any) => Promise.resolve().then(() => {
    const tableName = nameOf(table);
    h.events.push({ kind: "select", table: tableName, predicate, locked, executor });
    h.beforeRead(tableName);
    let rows = rowsFor(table).filter(row => matches(row, predicate));
    for (const order of ordering.slice().reverse()) {
      if (!order?.column) continue;
      const key = order.column.split(".").at(-1)!;
      rows = rows.slice().sort((a, b) => (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * (order.op === "desc" ? -1 : 1));
    }
    if (fields && "seq" in fields) return [{ seq: h.journal.length }];
    if (fields && "totalInIQD" in fields) {
      return [Object.fromEntries(["IQD", "USD"].flatMap(currency => ["in", "out"].map(direction => [
        `total${direction === "in" ? "In" : "Out"}${currency}`,
        rows.filter(row => row.direction === direction).reduce((sum, row) => sum + Number(row[`amount${currency}`] || 0), 0),
      ])))];
    }
    if (limit !== undefined) rows = rows.slice(0, limit);
    return rows;
  }).then(resolve, reject);
  return query;
}
const executor: any = {
  rollback: (): never => { throw new Error("synthetic transaction rollback"); },
  select,
  insert: (table: unknown) => ({ values: async (row: any) => {
    h.events.push({ kind: "insert", table: nameOf(table), row, executor });
    await h.beforeInsert(nameOf(table), row);
    rowsFor(table).push({ ...row });
    return [{ affectedRows: 1 }];
  } }),
  update: (table: unknown) => ({ set: (patch: any) => ({ where: async (predicate: Predicate) => {
    h.events.push({ kind: "update", table: nameOf(table), patch, predicate, executor });
    const rows = rowsFor(table).filter(row => matches(row, predicate));
    rows.forEach(row => Object.assign(row, patch));
    return [{ affectedRows: rows.length }];
  } }) }),
  execute: async () => [{ affectedRows: 1 }],
};
const database: any = {
  ...executor,
  rollback: undefined, // Only the scoped executor can roll back the transaction.
  transaction: async (callback: any) => {
    h.transactions++;
    const snapshot = structuredClone({ sessions: h.sessions, cash: h.cash, journal: h.journal, reversals: h.reversals });
    try { return await callback(executor); }
    catch (error) { Object.assign(h, snapshot); throw error; }
  },
};
vi.mock("./db", () => ({
  db: database,
  schema: h.schema,
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined), invalidate: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("drizzle-orm", () => ({
  eq: (column: string, value: any) => ({ op: "eq", column, value }),
  and: (...items: any[]) => ({ op: "and", items }),
  inArray: (column: string, value: any[]) => ({ op: "in", column, value }),
  asc: (column: string) => ({ op: "asc", column }),
  desc: (column: string) => ({ op: "desc", column }),
  sum: vi.fn(), count: vi.fn(), gte: vi.fn(), lte: vi.fn(),
  sql: Object.assign((parts: TemplateStringsArray, ...values: any[]) => ({ parts, values }), { join: vi.fn() }),
}));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: h.attribution }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: h.period, parseCanonicalBusinessDate: (date: string) => date }));
vi.mock("./notificationRouter", () => ({ isNotificationEnabled: vi.fn(async () => false), createStoreNotification: vi.fn() }));
vi.mock("./auth", () => ({ isSessionActive: vi.fn(), credentialVersion: vi.fn(), credentialsMatch: vi.fn() }));

const { addCashTransaction, requireCashTransaction, assertSalesTillOpen, cashRegisterRouter, describeSalesTill } = await import("./cashRegisterRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const { businessDate } = await import("../shared/businessDate");
const context = (storeId = "store-a", role: "store_admin" | "user" = "store_admin", userId = "owner-a") => ({
  req: {} as any, res: {} as any, user: { userId, storeId, role, name: "Synthetic owner" },
});
const session = (date: string | null = "2026-12-18", storeId = "store-a", status = "open") => ({
  id: `till-${storeId}`, storeId, status, sessionDate: date,
  openedBy: "Synthetic operator", openedAt: new Date("2026-12-18T07:00:00Z"),
  openingBalanceIQD: 1_000, openingBalanceUSD: "5", notes: "Opening count",
});
const movement = (transactionType = "debt_collection", direction: "in" | "out" = "in") => ({
  storeId: "store-a", userId: "owner-a", transactionType, direction,
  amountIQD: 500, amountUSD: 2, executor,
});
const cashTypes = [
  ["debt_collection", "in"], ["debt_repayment", "out"], ["maintenance_collection", "in"],
  ["maintenance_part_deposit", "in"], ["maintenance_part_deposit_refund", "out"],
  ["deposit", "in"], ["withdrawal", "out"], ["installment_collection", "in"],
  ["payroll_payment", "out"], ["warranty_refund", "out"], ["return_refund", "out"],
  ["supplier_payment", "out"], ["delivery_settlement", "in"], ["debt_collection_reversal", "out"],
] as const;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));
  h.sessions = []; h.cash = []; h.journal = []; h.reversals = []; h.permissions = []; h.events = []; h.transactions = 0;
  h.beforeInsert.mockReset().mockImplementation(async () => undefined);
  h.beforeRead.mockReset().mockImplementation(() => undefined);
  h.attribution.mockClear(); h.period.mockClear(); clearPermissionsCache();
});
afterEach(() => vi.useRealTimers());

describe("central Baghdad cash posting contract", () => {
  it.each(cashTypes)("rejects %s (%s) while closed; never returns null or inserts cash", async (type, direction) => {
    await expect(addCashTransaction(movement(type, direction))).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("القاصة مغلقة") });
    expect(h.cash).toEqual([]); expect(h.journal).toEqual([]);
    expect(h.attribution).not.toHaveBeenCalled();
  });

  it.each(cashTypes)("rejects %s (%s) in a prior-day till, preserving its count", async (type, direction) => {
    h.sessions.push(session("2026-12-17"));
    await expect(addCashTransaction(movement(type, direction))).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("2026-12-17") });
    expect(h.cash).toEqual([]); expect(h.journal).toEqual([]);
    expect(h.sessions[0]).toMatchObject({ status: "open", sessionDate: "2026-12-17", openingBalanceIQD: 1_000 });
  });

  it.each(cashTypes)("posts %s (%s) only to today's locked store session", async (type, direction) => {
    h.sessions.push(session());
    await expect(addCashTransaction(movement(type, direction))).resolves.toMatchObject({ id: expect.any(String), sessionId: "till-store-a" });
    expect(h.cash).toEqual([expect.objectContaining({ storeId: "store-a", sessionId: "till-store-a", transactionType: type, direction, amountIQD: 500, amountUSD: "2", employeeId: "employee-a" })]);
    expect(h.events.map(event => `${event.kind}:${event.table}`)).toEqual(["select:stores", "select:cashRegisterSessions", "insert:cashRegisterTransactions"]);
    expect(h.events.slice(0, 2).every(event => event.locked && event.executor === executor)).toBe(true);
    expect(h.events[0].predicate).toEqual({ op: "eq", column: "stores.id", value: "store-a" });
    expect(h.events[1].predicate).toEqual({ op: "and", items: [
      { op: "eq", column: "sessions.storeId", value: "store-a" },
      { op: "eq", column: "sessions.status", value: "open" },
    ] });
  });

  it.each([null, "", "2026-12-19", "2026-02-30"])("fails closed for a missing, future or malformed session date: %s", async date => {
    h.sessions.push(session(date));
    await expect(addCashTransaction(movement())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(describeSalesTill(h.sessions[0]).state).toBe("stale");
    expect(h.cash).toEqual([]);
  });

  it("uses Baghdad midnight rather than UTC midnight", async () => {
    h.sessions.push(session("2026-12-17"));
    vi.setSystemTime(new Date("2026-12-17T20:59:59Z"));
    expect(businessDate()).toBe("2026-12-17");
    await expect(addCashTransaction(movement())).resolves.toHaveProperty("sessionId", "till-store-a");
    vi.setSystemTime(new Date("2026-12-17T21:00:00Z"));
    expect(businessDate()).toBe("2026-12-18");
    await expect(addCashTransaction(movement())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.cash).toHaveLength(1);
  });

  it.each([
    ["2026-10-31", "2026-11-01"],
    ["2026-12-31", "2027-01-01"],
    ["2028-02-29", "2028-03-01"],
  ])("keeps month/year/leap transition %s -> %s strict at Baghdad midnight", async (day, next) => {
    h.sessions.push(session(day));
    vi.setSystemTime(new Date(`${day}T20:59:59.999Z`));
    await expect(addCashTransaction(movement())).resolves.toHaveProperty("sessionId", "till-store-a");
    vi.setSystemTime(new Date(`${day}T21:00:00.000Z`));
    expect(businessDate()).toBe(next);
    await expect(addCashTransaction(movement())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.cash).toHaveLength(1);
    expect(h.sessions[0]).toMatchObject({ status: "open", sessionDate: day });
  });

  it("does not reuse a previous successful check after Baghdad midnight", async () => {
    h.sessions.push(session("2026-12-17"));
    vi.setSystemTime(new Date("2026-12-17T20:59:59Z"));
    await assertSalesTillOpen("store-a", executor);
    vi.setSystemTime(new Date("2026-12-17T21:00:00Z"));
    await expect(addCashTransaction(movement("sale"))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.cash).toEqual([]);
  });

  it("rechecks Baghdad day after an awaited employee-attribution read", async () => {
    h.sessions.push(session("2026-12-17"));
    vi.setSystemTime(new Date("2026-12-17T20:59:59Z"));
    h.attribution.mockImplementationOnce(async ({ userId }: any) => {
      vi.setSystemTime(new Date("2026-12-17T21:00:00Z"));
      return { userId, employeeId: "employee-a" };
    });
    await expect(addCashTransaction(movement())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.cash).toEqual([]);
  });

  it("does not post into another store or into a closed row", async () => {
    h.sessions.push(session(undefined, "store-b"), session(undefined, "store-a", "closed"));
    await expect(addCashTransaction(movement())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.cash).toEqual([]);
    expect(h.sessions.map(row => row.status)).toEqual(["open", "closed"]);
  });

  it("selects the latest open store session under lock and does not accept a stale one", async () => {
    h.sessions.push({ ...session(), id: "earlier", openedAt: new Date("2026-12-18T06:00:00Z") }, { ...session("2026-12-17"), id: "latest" });
    await expect(addCashTransaction(movement())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.cash).toEqual([]);
  });

  it.each(["omitted", "pooled"])("creates a transaction when the executor is %s", async mode => {
    h.sessions.push(session());
    await addCashTransaction({ ...movement(), executor: mode === "omitted" ? undefined : database });
    expect(h.transactions).toBe(1);
    expect(h.events.every(event => event.executor === executor)).toBe(true);
    expect(h.cash).toHaveLength(1);
  });

  it("propagates a stale/closed error so the caller's financial transaction rolls back", async () => {
    h.sessions.push(session("2026-12-17"));
    await expect(database.transaction(async (tx: any) => {
      await tx.insert(h.schema.journalEntries).values({ id: "must-rollback", storeId: "store-a" });
      await addCashTransaction({ ...movement(), executor: tx });
    })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.journal).toEqual([]); expect(h.cash).toEqual([]);
    expect(h.sessions[0].status).toBe("open");
  });

  it("preserves caller-specific closed guidance but never replaces stale guidance", async () => {
    await expect(requireCashTransaction({ ...movement(), closedMessage: "Custom closed guidance" })).rejects.toMatchObject({ message: "Custom closed guidance" });
    h.sessions.push(session("2026-12-17"));
    await expect(requireCashTransaction({ ...movement(), closedMessage: "Custom closed guidance" })).rejects.toMatchObject({ message: expect.stringContaining("قبل أي قبض أو صرف") });
  });

  it.each([NaN, Infinity, -1])("still rejects invalid money before locking: %s", async amountIQD => {
    h.sessions.push(session());
    await expect(addCashTransaction({ ...movement(), amountIQD })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.events).toEqual([]); expect(h.cash).toEqual([]);
  });
});

describe("cash router operations remain usable without allowing stale postings", () => {
  it.each(["deposit", "withdraw"] as const)("%s rejects both closed and stale tills before journal writes", async operation => {
    const caller = cashRegisterRouter.createCaller(context());
    await expect(caller[operation]({ amountIQD: 500, description: "Synthetic movement" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    h.sessions.push(session("2026-12-17"));
    await expect(caller[operation]({ amountIQD: 500, description: "Synthetic movement" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.cash).toEqual([]); expect(h.journal).toEqual([]);
  });

  it.each(["deposit", "withdraw"] as const)("%s posts cash and linked journal in one transaction for today's till", async operation => {
    h.sessions.push(session());
    const result = await cashRegisterRouter.createCaller(context())[operation]({ amountIQD: 500, amountUSD: 2, description: "Synthetic movement" });
    expect(result).toMatchObject({ success: true, sessionId: "till-store-a", cashTransactionId: h.cash[0].id, journalEntryId: h.journal[0].id });
    expect(h.transactions).toBe(1);
    expect(h.cash[0].direction).toBe(operation === "deposit" ? "in" : "out");
    expect(h.journal[0]).toMatchObject({ referenceType: "cash_transaction", referenceId: h.cash[0].id, entryDate: "2026-12-18" });
    expect(result).toMatchObject({ effectiveDate: "2026-12-18", settlementDate: "2026-12-18", sessionId: "till-store-a" });
    const sessionReads = h.events.filter(event => event.table === "cashRegisterSessions");
    // The second read proves the persisted settlement date on the SAME locked
    // transaction; it must not be removed to satisfy the historical read count.
    expect(sessionReads).toHaveLength(2);
    expect(sessionReads.every(event => event.locked && event.executor === executor)).toBe(true);
    expect(sessionReads[1].predicate).toEqual({ op: "and", items: [
      { op: "eq", column: "sessions.id", value: "till-store-a" },
      { op: "eq", column: "sessions.storeId", value: "store-a" },
    ] });
  });

  it.each(["deposit", "withdraw"] as const)("%s rolls cash back when its linked journal insert fails", async operation => {
    const original = session();
    h.sessions.push(original);
    const failure = new Error("synthetic linked journal failure");
    h.beforeInsert.mockImplementation(async table => {
      if (table === "journalEntries") throw failure;
    });
    await expect(cashRegisterRouter.createCaller(context())[operation]({ amountIQD: 500, amountUSD: 2, description: "Synthetic rollback" })).rejects.toThrow(failure.message);
    expect(h.transactions).toBe(1);
    expect(h.events.filter(event => event.kind === "insert").map(event => event.table)).toEqual(["cashRegisterTransactions", "journalEntries"]);
    expect(h.cash).toEqual([]);
    expect(h.journal).toEqual([]);
    expect(h.sessions).toEqual([original]);
  });

  it.each(["deposit", "withdraw"] as const)("%s rejects an unprovable settlement session and rolls back cash before journal", async operation => {
    h.sessions.push(session());
    let reads = 0;
    h.beforeRead.mockImplementation(table => {
      if (table === "cashRegisterSessions" && ++reads === 2) h.sessions[0].storeId = "store-b";
    });
    await expect(cashRegisterRouter.createCaller(context())[operation]({ amountIQD: 500, description: "Synthetic bad settlement" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.transactions).toBe(1);
    expect(h.cash).toEqual([]);
    expect(h.journal).toEqual([]);
    expect(h.sessions[0]).toMatchObject({ storeId: "store-a", sessionDate: "2026-12-18", status: "open" });
  });

  it.each(["deposit", "withdraw"] as const)("%s retains the persisted settlement day when journal creation crosses year-end midnight", async operation => {
    h.sessions.push(session("2026-12-31"));
    vi.setSystemTime(new Date("2026-12-31T20:59:59.999Z"));
    let reads = 0;
    h.beforeRead.mockImplementation(table => {
      if (table === "cashRegisterSessions" && ++reads === 2) vi.setSystemTime(new Date("2026-12-31T21:00:00.000Z"));
    });
    const result = await cashRegisterRouter.createCaller(context())[operation]({ amountIQD: 500, description: "Synthetic year-end settlement" });
    expect(businessDate()).toBe("2027-01-01");
    expect(result).toMatchObject({ effectiveDate: "2026-12-31", settlementDate: "2026-12-31", sessionId: "till-store-a" });
    expect(h.journal[0]).toMatchObject({ entryDate: "2026-12-31", referenceId: h.cash[0].id });
    expect(h.cash).toHaveLength(1);
    expect(h.journal).toHaveLength(1);
    expect(h.transactions).toBe(1);
    expect(h.sessions[0].sessionDate).toBe("2026-12-31");
  });

  it("allows viewing stale session/balances and movements without changing or reopening it", async () => {
    h.sessions.push(session("2026-12-17"));
    h.cash.push({ id: "existing", storeId: "store-a", sessionId: "till-store-a", amountIQD: 500, direction: "in" });
    const caller = cashRegisterRouter.createCaller(context());
    expect(await caller.activeSession()).toMatchObject({ sessionDate: "2026-12-17", expectedIQD: 1_500 });
    expect(await caller.transactions()).toEqual([expect.objectContaining({ id: "existing" })]);
    expect(await caller.salesGate()).toMatchObject({ state: "stale", sessionDate: "2026-12-17", today: "2026-12-18" });
    expect(await caller.tillStatus()).toMatchObject({ session: { isStale: true }, today: "2026-12-18" });
    expect(h.events.every(event => event.kind === "select")).toBe(true);
    expect(h.sessions).toHaveLength(1); expect(h.sessions[0].status).toBe("open");
  });

  it("keeps transaction history store-scoped even with a supplied foreign session ID", async () => {
    h.cash.push({ id: "foreign", storeId: "store-b", sessionId: "till-store-b" });
    expect(await cashRegisterRouter.createCaller(context()).transactions({ sessionId: "till-store-b" })).toEqual([]);
  });

  it("allows a stale blind count/close by a permitted operator without exposing balances or reopening", async () => {
    h.sessions.push(session("2026-12-17"));
    h.permissions.push({ userId: "operator", cashRegisterOperate: true, accountingView: false });
    const caller = cashRegisterRouter.createCaller(context("store-a", "user", "operator"));
    const result = await caller.closeSession({ closingBalanceIQD: 1_000, closingBalanceUSD: 5, notes: "Closing count" });
    expect(result).toMatchObject({ sessionDate: "2026-12-17", actualIQD: 1_000, expectedIQD: null, differenceIQD: null, balancesHidden: true });
    expect(h.sessions).toHaveLength(1);
    expect(h.sessions[0]).toMatchObject({ status: "closed", sessionDate: "2026-12-17", notes: "Opening count\nClosing count" });
    expect(h.cash).toEqual([]);
    expect(h.journal[0]).toMatchObject({ entryType: "cash_register_close", entryDate: "2026-12-18" });
    expect(h.events.filter(event => event.locked).map(event => event.table)).toEqual(["stores", "cashRegisterSessions"]);
  });

  it("requires explicit closure before opening a new till and never reopens an existing row", async () => {
    h.sessions.push(session("2026-12-17"));
    const caller = cashRegisterRouter.createCaller(context());
    await expect(caller.openSession({ openingBalanceIQD: 1_000 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.sessions).toHaveLength(1);
    await caller.closeSession({ closingBalanceIQD: 1_000, closingBalanceUSD: 5 });
    await caller.openSession({ openingBalanceIQD: 1_000, openingBalanceUSD: 5 });
    expect(h.sessions).toHaveLength(2);
    expect(h.sessions[0]).toMatchObject({ status: "closed", sessionDate: "2026-12-17" });
    expect(h.sessions[1]).toMatchObject({ status: "open", sessionDate: "2026-12-18" });
    expect(h.cash).toEqual([]);
  });

  it("rejects manual reversal cash in a stale till without writing its journal or audit", async () => {
    h.sessions.push(session("2026-12-17"));
    h.cash.push({ id: "manual-old", storeId: "store-a", sessionId: "till-store-a", referenceType: "manual", transactionType: "deposit", direction: "in", amountIQD: 500 });
    await expect(cashRegisterRouter.createCaller(context()).voidManualTransaction({ id: "manual-old", reason: "Synthetic correction" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.cash).toHaveLength(1); expect(h.journal).toEqual([]); expect(h.reversals).toEqual([]);
  });

  it.each(["closed", "stale", "current"])("sale till guard uses the same scoped locks for %s tills", async state => {
    if (state !== "closed") h.sessions.push(session(state === "stale" ? "2026-12-17" : "2026-12-18"));
    if (state === "current") await expect(assertSalesTillOpen("store-a", executor)).resolves.toEqual({ sessionId: "till-store-a" });
    else await expect(assertSalesTillOpen("store-a", executor)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.events.map(event => [event.table, event.locked])).toEqual([["stores", true], ["cashRegisterSessions", true]]);
  });

  it("does not weaken server permission gates for cash deposits or stale viewing", async () => {
    h.sessions.push(session("2026-12-17"));
    h.permissions.push({ userId: "operator", cashRegisterOperate: true, accountingView: false, accountingManage: false });
    const caller = cashRegisterRouter.createCaller(context("store-a", "user", "operator"));
    await expect(caller.deposit({ amountIQD: 500, description: "Synthetic" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.activeSession()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.cash).toEqual([]); expect(h.journal).toEqual([]);
  });
});
