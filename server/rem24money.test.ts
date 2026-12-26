import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ data: {} as Record<string, any[]>, writes: 0, grants: new Set<string>() }));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED" });
    return next({ ctx });
  }) };
});
vi.mock("./permissionMiddleware", () => ({ userHasPermission: async (user: any, permission: string) => user.role === "store_admin" || h.grants.has(permission) }));
vi.mock("drizzle-orm", async original => ({ ...await original<any>(),
  eq: (col: any, value: any) => ({ col: col.name, value }),
  isNull: (col: any) => ({ col: col.name, value: null }),
  and: (...parts: any[]) => ({ parts }),
}));
vi.mock("./db", () => ({ db: database }));
const name = (table: any) => table[Symbol.for("drizzle:Name")];
const data = (table: any) => h.data[name(table)] ??= [];
const field = (table: any, col: string) => Object.keys(table).find(key => table[key]?.name === col) ?? col;
const matches = (table: any, row: any, p: any): boolean => !p || (p.parts ? p.parts.every((part: any) => matches(table, row, part)) : row[field(table, p.col)] === p.value);
function select(fields?: any): any {
  let table: any, p: any;
  const q: any = { from: (t: any) => { table = t; return q; }, where: (v: any) => { p = v; return q; }, limit: () => q, for: () => q,
    then: (resolve: any, reject: any) => Promise.resolve(data(table).filter(row => matches(table, row, p)).map(row => fields ? Object.fromEntries(Object.entries(fields).map(([key, col]: any) => [key, row[field(table, col.name)]])) : { ...row })).then(resolve, reject) };
  return q;
}
const database: any = {
  select,
  insert: (table: any) => ({ values: (row: any) => {
    let duplicate = false;
    const q: any = { onDuplicateKeyUpdate: () => { duplicate = true; return q; }, then: (resolve: any, reject: any) => Promise.resolve().then(() => {
      h.writes++;
      if (!duplicate || !data(table).some(r => r.storeId === row.storeId && r.kind === row.kind && r.requestId === row.requestId)) data(table).push({ result: null, ...row });
      return [{ affectedRows: 1 }];
    }).then(resolve, reject) };
    return q;
  } }),
  update: (table: any) => ({ set: (row: any) => ({ where: async (p: any) => {
    h.writes++; const found = data(table).filter(r => matches(table, r, p)); found.forEach(r => Object.assign(r, row)); return [{ affectedRows: found.length }];
  } }) }),
  transaction: async (run: any) => { const saved = structuredClone(h.data); try { return await run(database); } catch (error) { h.data = saved; throw error; } },
};
const { operationSettlementDates } = await import("./operationSettlement");
const { withOperation, readOperation } = await import("./operationReceipt");
const { operationRouter } = await import("./operationRouter");
const user = { storeId: "money-store", userId: "money-owner", role: "store_admin" };
const input = { requestId: "money-request-1", amount: 100 };
const receiptRows = () => h.data.xm_operation_receipts ??= [];
beforeEach(() => { h.data = {}; h.writes = 0; h.grants.clear(); });

describe("money operation receipts and settlement identity", () => {
  it("replays complete typed DTOs, conflicts changed intent, and isolates actor and store", async () => {
    const execute = vi.fn(async () => ({ id: "paid", date: new Date("2026-12-24T00:00:00Z"), amount: 123456789n }));
    const first = await withOperation(database, user, "debts.recordPayment", input, execute);
    expect(await withOperation(database, user, "debts.recordPayment", input, execute)).toEqual(first);
    expect(execute).toHaveBeenCalledOnce();
    await expect(withOperation(database, user, "debts.recordPayment", { ...input, amount: 101 }, execute)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(withOperation(database, { ...user, userId: "other" }, "debts.recordPayment", input, execute)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await readOperation(database, { ...user, storeId: "other" }, "debts.recordPayment", input.requestId)).toEqual({ state: "unknown" });
    expect(await readOperation(database, { ...user, userId: "other" }, "debts.recordPayment", input.requestId)).toEqual({ state: "unknown" });
  });
  it.each(["{}", "[]", "null", "{bad", '{"cancelled":true}'])("fails closed on corrupt/tombstone replay %s without business execution", async encoded => {
    await withOperation(database, user, "debts.recordPayment", input, async () => ({ id: "paid" }));
    receiptRows()[0].result = encoded;
    const execute = vi.fn();
    await expect(withOperation(database, user, "debts.recordPayment", input, execute)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(execute).not.toHaveBeenCalled();
    if (encoded !== '{"cancelled":true}') await expect(readOperation(database, user, "debts.recordPayment", input.requestId)).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("rolls back a failed business effect with the reservation and permits a deliberate retry", async () => {
    await expect(database.transaction((tx: any) => withOperation(tx, user, "debts.recordPayment", input, async () => { throw Error("failed effect"); }))).rejects.toThrow("failed effect");
    expect(receiptRows()).toHaveLength(0);
    expect(await database.transaction((tx: any) => withOperation(tx, user, "debts.recordPayment", input, async () => ({ id: "new" })))).toEqual({ id: "new" });
  });
  it("keeps document and locked till dates distinct, including after midnight", async () => {
    h.data.cash_register_sessions = [{ id: "today-till", storeId: user.storeId, sessionDate: "2026-12-24" }];
    expect(await operationSettlementDates(database, user.storeId, "2026-11-15", { sessionId: "today-till" })).toEqual({ effectiveDate: "2026-11-15", settlementDate: "2026-12-24", sessionId: "today-till" });
    expect(await operationSettlementDates(database, user.storeId, "2026-11-15", null)).toEqual({ effectiveDate: "2026-11-15", settlementDate: null, sessionId: null });
    await expect(operationSettlementDates(database, "other-store", "2026-11-15", { sessionId: "today-till" })).rejects.toMatchObject({ code: "CONFLICT" });
    h.data.cash_register_sessions[0].sessionDate = "2026-02-30";
    await expect(operationSettlementDates(database, user.storeId, "2026-11-15", { sessionId: "today-till" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("requires current financial permission for payable recovery and never writes on status", async () => {
    await withOperation(database, user, "debts.recordPayment", input, async () => ({ id: "paid", direction: "payable", customerName: "private", expectedIQD: 999, effectiveDate: "2026-11-15", settlementDate: "2026-12-24" }));
    const staff = operationRouter.createCaller({ user: { ...user, role: "user" } });
    const command = { kind: "debts.recordPayment", requestId: input.requestId };
    const before = h.writes;
    await expect(staff.status(command)).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.grants.add("debtsManage");
    await expect(staff.status(command)).rejects.toMatchObject({ code: "FORBIDDEN" });
    h.grants.add("accountingManage");
    expect(await staff.status(command)).toEqual({ state: "committed", result: { id: "paid", cashTransactionId: undefined, effectiveDate: "2026-11-15", settlementDate: "2026-12-24" } });
    expect(h.writes).toBe(before);
  });
  it("fences a missing request permanently and a delayed command cannot post", async () => {
    const caller = operationRouter.createCaller({ user });
    const command = { kind: "cashRegister.deposit", requestId: input.requestId };
    expect(await caller.status(command)).toEqual({ state: "unknown" });
    expect(await caller.fence(command)).toEqual({ state: "cancelled" });
    const execute = vi.fn();
    await expect(withOperation(database, user, command.kind, input, execute)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(execute).not.toHaveBeenCalled(); expect(receiptRows()).toHaveLength(1);
  });
});
