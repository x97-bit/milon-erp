import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
type Condition = { op: string; args: any[] };
const state = vi.hoisted(() => ({
  rows: {} as Record<string, Row[]>,
  cash: [] as Row[], journal: [] as Row[],
  conflict: false, cashClosed: false, journalFails: false,
  balancePredicates: [] as Condition[],
  writes: 0,
  schema: {} as Record<string, any>,
  locks: [] as string[],
}));

function tableKey(table: any): string {
  const key = Object.entries(state.schema).find(([, candidate]) => candidate === table)?.[0];
  if (!key) throw new Error("Unknown Drizzle table in delivery fixture");
  return key;
}
function columnKey(column: any): string {
  const key = Object.entries(column.table).find(([, candidate]) => candidate === column)?.[0];
  if (!key) throw new Error("Predicate requires real Drizzle column metadata");
  return key;
}

function matches(row: Row, condition?: Condition): boolean {
  if (!condition) return true;
  if (condition.op === "and") return condition.args.every(child => matches(row, child));
  const [column, value] = condition.args;
  const key = columnKey(column);
  if (condition.op === "eq") return row[key] === value;
  if (condition.op === "gte") return row[key] >= value;
  throw new Error(`Unexpected predicate ${condition.op}`);
}
function calculated(row: Row, value: any) {
  if (!value?.expression) return value;
  const [column, amount] = value.values;
  const field = columnKey(column);
  if (value.expression.includes(" - ")) return row[field] - amount;
  if (value.expression.includes(" + ")) return row[field] + amount;
  throw new Error(`Unexpected SQL ${value.expression}`);
}
function database() {
  const db: any = {
    select: () => {
      let table = "";
      let condition: Condition | undefined;
      let count = Infinity;
      const result = () => (state.rows[table] ?? []).filter(row => matches(row, condition)).slice(0, count).map(row => ({ ...row }));
      const chain: any = {
        from: (source: any) => { table = tableKey(source); return chain; },
        where: (next: Condition) => { condition = next; return chain; },
        orderBy: () => chain,
        limit: (limit: number) => { count = limit; return chain; },
        for: (mode: string) => {
          if (mode !== "update") throw new Error(`Unsupported row lock ${mode}`);
          state.locks.push(table); return chain;
        },
        then: (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject),
      };
      return chain;
    },
    insert: (table: any) => ({ values: async (value: Row) => {
      state.writes++;
      (state.rows[tableKey(table)] ??= []).push({ ...value });
    } }),
    update: (table: any) => ({ set: (data: Row) => ({ where: async (condition: Condition) => {
      state.writes++;
      if (tableKey(table) === "deliveryCompanies" && data.pendingBalanceDinar) state.balancePredicates.push(condition);
      if (state.conflict) return [{ affectedRows: 0 }];
      const found = (state.rows[tableKey(table)] ?? []).filter(row => matches(row, condition));
      for (const row of found) {
        const resolved = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, calculated(row, value)]));
        Object.assign(row, resolved);
      }
      return [{ affectedRows: found.length }];
    } }) }),
    transaction: async (callback: any) => {
      const snapshot = { rows: structuredClone(state.rows), cash: [...state.cash], journal: [...state.journal] };
      const tx = database();
      try { return await callback(tx); }
      catch (error) { Object.assign(state, snapshot); throw error; }
    },
  };
  return db;
}

vi.mock("./db", async () => {
  state.schema = { ...await import("../drizzle/schema"), ...await import("../drizzle/rem24delivery") };
  return { db: database(), schema: state.schema };
});
vi.mock("drizzle-orm", async importOriginal => ({
  ...await importOriginal<typeof import("drizzle-orm")>(),
  eq: (...args: any[]) => ({ op: "eq", args }),
  gte: (...args: any[]) => ({ op: "gte", args }),
  and: (...args: any[]) => ({ op: "and", args }),
  desc: (field: any) => field,
  sql: (parts: TemplateStringsArray, ...values: any[]) => ({ expression: parts.join("?"), values }),
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, middleware: t.middleware, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: vi.fn(async () => undefined),
  parseCanonicalBusinessDate: (date: string) => date,
}));
vi.mock("./financePostingService", async () => {
  const { TRPCError } = await import("@trpc/server");
  const cash = async (params: Row) => {
    if (!params.executor) throw new Error("Cash write must use transaction executor");
    if (state.cashClosed) throw new TRPCError({ code: "PRECONDITION_FAILED" });
    if (params.amountIQD < 0 || (params.amountUSD ?? 0) < 0) throw new Error("Cash amounts must be unsigned");
    state.cash.push(params);
    return { id: `cash-${state.cash.length}` };
  };
  return { requireCashTransaction: cash, addCashTransaction: cash, addJournalEntry: async (params: Row) => {
    if (!params.executor) throw new Error("Journal write must use transaction executor");
    if (state.journalFails) throw new Error("Synthetic journal failure");
    if ((params.debitAmountIQD ?? 0) < 0 || (params.creditAmountIQD ?? 0) < 0) throw new Error("Journal amounts must be unsigned");
    state.journal.push(params);
    return { id: `journal-${state.journal.length}` };
  } };
});

const { deliveryRouter } = await import("./deliveryRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const context = (role = "store_admin", userId = "owner") => ({ req: {} as any, res: {} as any, user: { userId, role: role as "store_admin", storeId: "A", name: "Synthetic owner" } });
const caller = () => deliveryRouter.createCaller(context());
const company = (id: string) => state.rows.deliveryCompanies.find(row => row.id === id)!;
const settle = (id: string, amountDinar: number, direction: "in" | "out" = "in") => caller().recordSettlement({ companyId: id, amountDinar, settlementDate: "2026-12-18", direction } as any);

beforeEach(() => {
  clearPermissionsCache();
  state.rows = {
    deliveryCompanies: [
      { id: "active", storeId: "A", name: "Active", isActive: true, pendingBalanceDinar: 10000, pendingBalanceUSD: 0, totalDeliveries: 1 },
      { id: "inactive-positive", storeId: "A", name: "Inactive receivable", isActive: false, pendingBalanceDinar: 20000, pendingBalanceUSD: 0, totalDeliveries: 2 },
      { id: "inactive-negative", storeId: "A", name: "Inactive payable", isActive: false, pendingBalanceDinar: -7000, pendingBalanceUSD: 0, totalDeliveries: 3 },
      { id: "inactive-zero", storeId: "A", name: "Inactive historical", isActive: false, pendingBalanceDinar: 0, pendingBalanceUSD: 0, totalDeliveries: 4 },
      { id: "foreign", storeId: "B", name: "Other store", isActive: false, pendingBalanceDinar: 999999, pendingBalanceUSD: 0, totalDeliveries: 99 },
    ],
    deliveryTransactions: [
      { id: "historic", storeId: "A", deliveryCompanyId: "inactive-zero", transactionType: "sale", amountDinar: 5000 },
      { id: "private", storeId: "B", deliveryCompanyId: "inactive-zero", transactionType: "sale", amountDinar: 999999 },
    ], financialReversals: [], userPermissions: [],
  };
  state.cash = []; state.journal = []; state.writes = 0;
  state.balancePredicates = [];
  state.locks = [];
  state.conflict = false; state.cashClosed = false; state.journalFails = false;
});

describe("R7 inactive delivery company financial continuity", () => {
  it("keeps the existing sales selector active-only, including an explicit false option", async () => {
    expect((await caller().listCompanies()).map(row => row.id)).toEqual(["active"]);
    expect((await caller().listCompanies({ includeInactive: false } as any)).map(row => row.id)).toEqual(["active"]);
  });

  it("allows the account register to retrieve inactive and zero-balance historical accounts, never other stores", async () => {
    expect((await caller().listCompanies({ includeInactive: true } as any)).map(row => row.id)).toEqual(["active", "inactive-positive", "inactive-negative", "inactive-zero"]);
  });

  it("preserves receivables, separate payables and delivery history in totals after deactivation", async () => {
    const before = await caller().stats();
    expect(before).toMatchObject({ totalPending: 30000, totalPayable: 7000, totalDeliveries: 10, companiesCount: 4 });
    await caller().updateCompany({ id: "active", isActive: false });
    expect(await caller().stats()).toEqual(before);
    expect(await caller().listCompanies()).toEqual([]);
    expect(company("active").pendingBalanceDinar).toBe(10000);
  });

  it("keeps inactive historical transactions readable with strict store isolation", async () => {
    expect(await caller().listTransactions({ companyId: "inactive-zero" })).toEqual([expect.objectContaining({ id: "historic", amountDinar: 5000 })]);
  });

  it.each([
    ["inactive-positive", 4000, "in", 16000, 4000],
    ["inactive-negative", 4000, "out", -3000, -4000],
    ["inactive-negative", 7000, "out", 0, -7000],
  ] as const)("settles %s by %i %s with signed ledger and unsigned cash/journal", async (id, amount, direction, remaining, signedAmount) => {
    const result = await settle(id, amount, direction);
    expect(result.remainingBalanceDinar).toBe(remaining);
    expect(company(id).pendingBalanceDinar).toBe(remaining);
    expect(company(id).isActive).toBe(false);
    const balancePredicate = state.balancePredicates[0];
    const snapshotBalance = remaining + signedAmount;
    expect(matches({ id, storeId: "A", pendingBalanceDinar: snapshotBalance }, balancePredicate)).toBe(true);
    expect(matches({ id, storeId: "B", pendingBalanceDinar: snapshotBalance }, balancePredicate)).toBe(false);
    expect(matches({ id, storeId: "A", pendingBalanceDinar: snapshotBalance + 1 }, balancePredicate)).toBe(false);
    expect(matches({ id, storeId: "A", pendingBalanceDinar: -snapshotBalance }, balancePredicate)).toBe(false);
    expect(state.cash).toEqual([expect.objectContaining({ storeId: "A", direction, amountIQD: amount })]);
    expect(state.journal[0][direction === "in" ? "debitAmountIQD" : "creditAmountIQD"]).toBe(amount);
    expect(state.rows.deliveryTransactions.at(-1)).toMatchObject({ storeId: "A", deliveryCompanyId: id, transactionType: "settlement", amountDinar: signedAmount, cashTransactionId: result.cashTransactionId, journalEntryId: result.journalEntryId });
    expect(company("foreign").pendingBalanceDinar).toBe(999999);
  });

  it.each([
    ["inactive-positive", 20001, "in"], ["inactive-negative", 7001, "out"],
    ["inactive-negative", 1000, "in"], ["inactive-positive", 1000, "out"],
    ["inactive-zero", 1, "in"], ["inactive-zero", 1, "out"],
    ["inactive-positive", 0.5, "in"], ["inactive-positive", 0, "in"],
  ] as const)("rejects invalid or wrong-direction settlement %s %i %s before financial effects", async (id, amount, direction) => {
    const before = structuredClone(state.rows);
    await expect(settle(id, amount, direction)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.rows).toEqual(before);
    expect(state.cash).toEqual([]); expect(state.journal).toEqual([]);
    expect(state.writes).toBe(0);
  });

  it("cannot settle or deactivate another store's account", async () => {
    await expect(settle("foreign", 1000)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await caller().updateCompany({ id: "foreign", isActive: true });
    expect(company("foreign").isActive).toBe(false);
    expect(state.cash).toEqual([]);
  });

  it.each(["in", "out"] as const)("rolls back all %s settlement effects when a conditional balance update loses a race", async direction => {
    state.conflict = true;
    const before = structuredClone(state.rows);
    await expect(settle(direction === "in" ? "inactive-positive" : "inactive-negative", 1000, direction)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.rows).toEqual(before);
    expect(state.cash).toEqual([]); expect(state.journal).toEqual([]);
  });

  it.each(["cash", "journal"] as const)("rolls back the balance and ledger if %s posting fails", async failure => {
    state.cashClosed = failure === "cash"; state.journalFails = failure === "journal";
    const before = structuredClone(state.rows);
    await expect(settle("inactive-negative", 1000, "out")).rejects.toThrow();
    expect(state.rows).toEqual(before);
    expect(state.cash).toEqual([]); expect(state.journal).toEqual([]);
  });

  it.each(["in", "out"] as const)("reverses an inactive company's %s settlement in the correct financial direction once", async direction => {
    const id = direction === "in" ? "inactive-positive" : "inactive-negative";
    const before = company(id).pendingBalanceDinar;
    const settlement = await settle(id, 2000, direction);
    await caller().voidSettlement({ id: settlement.id, reason: "Synthetic correction", reversalDate: "2026-12-18" });
    expect(state.locks).toContain("deliveryTransactions");
    expect(company(id).pendingBalanceDinar).toBe(before);
    expect(state.cash[1]).toMatchObject({ direction: direction === "in" ? "out" : "in", amountIQD: 2000 });
    expect(state.journal[1][direction === "in" ? "creditAmountIQD" : "debitAmountIQD"]).toBe(2000);
    expect(state.rows.financialReversals).toHaveLength(1);
    await expect(caller().voidSettlement({ id: settlement.id, reason: "Duplicate correction", reversalDate: "2026-12-18" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.cash).toHaveLength(2);
    expect(company(id).isActive).toBe(false);
  });

  it("retains sales-view access and denies accounting mutations without the existing manage grant", async () => {
    state.rows.userPermissions.push({ userId: "sales-only", salesView: true, accountingView: false, accountingManage: false });
    const sales = deliveryRouter.createCaller(context("user", "sales-only"));
    expect((await sales.listCompanies()).map(row => row.id)).toEqual(["active"]);
    await expect(sales.recordSettlement({ companyId: "inactive-positive", amountDinar: 1000, settlementDate: "2026-12-18" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(sales.listTransactions({ companyId: "inactive-zero" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.writes).toBe(0);
  });
});
