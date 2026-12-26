import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";

const h = vi.hoisted(() => ({
  db: {} as any,
  contracts: new Map<string, any>(), payments: new Map<string, any>(),
  cash: [] as any[], journals: [] as any[], queries: [] as any[],
  locks: new Map<string, Promise<void>>(),
  failCash: false, failJournal: false, closed: false, workflow: false,
  statusRead: undefined as undefined | (() => Promise<void>),
  profile: vi.fn(), selection: vi.fn(), period: vi.fn(),
}));
vi.mock("./db", async () => ({ db: h.db, schema: await import("../drizzle/schema") }));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, middleware: t.middleware, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => h.workflow }));
vi.mock("./customerStatementDirectory", () => ({ readInstallmentCustomerProfile: h.profile }));
vi.mock("./customerSaleIdentity", () => ({
  assertDebtProfileSelection: h.selection, assertCustomerSaleRollout: vi.fn(), lockCustomerSaleIdentity: vi.fn(),
}));
vi.mock("./debtAccountLedger", () => ({ decimalStringToMinor: vi.fn(), minorToDecimal: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: h.period }));
vi.mock("./financePostingService", () => ({
  addCashTransaction: async (params: any) => {
    if (h.failCash) throw new Error("Synthetic closed till");
    params.executor.receipts.cash.push(params);
    return { id: "synthetic-cash" };
  },
  addJournalEntry: async (params: any) => {
    if (h.failJournal) throw new Error("Synthetic journal failure");
    params.executor.receipts.journals.push(params);
    return { id: "synthetic-journal" };
  },
}));

const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
const { lockStoreFinance } = await import("./storeFinanceLock");
const { TRPCError } = await import("@trpc/server");
const owner = { req: {} as any, res: {} as any, user: { userId: "synthetic-owner", storeId: "store-a", role: "store_admin" as const, name: "Synthetic" } };
const caller = () => installmentsInlineRouter.createCaller(owner);
const requestId = "00000000-0000-4000-8000-000000000001";
const otherRequestId = "00000000-0000-4000-8000-000000000002";
const input = (extra: any = {}) => ({ installmentId: "contract-a", requestId, amount: 40, paymentDate: "2026-12-18", paymentMethod: "cash" as const, ...extra });
const contract = (extra: any = {}) => ({
  id: "contract-a", storeId: "store-a", customerName: "عميل اصطناعي", currency: "IQD", status: "active",
  totalPrice: "100", paidAmount: "0", remainingAmount: "100", downPayment: "0", monthlyPayment: "40",
  numberOfMonths: 3, paidMonths: 0, startDate: "2026-09-18", nextPaymentDate: "2026-10-18", ...extra,
});

type State = { contracts: Map<string, any>; payments: Map<string, any>; cash: any[]; journals: any[]; releases: (() => void)[]; held: Set<string> };
async function acquire(key: string, state: State) {
  if (state.held.has(key)) return;
  const previous = h.locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  h.locks.set(key, previous.then(() => waiting));
  await previous;
  state.held.add(key); state.releases.push(release);
}

/** Real Drizzle compiles SQL, but reads/writes run only against synthetic maps.
 * FOR UPDATE locks are held through commit; staged changes are discarded on failure.
 */
function executor(state?: State): any {
  const api: any = {
    receipts: state,
    select(selection?: any) {
      const builder = drizzle.mock().select(selection);
      const from = builder.from.bind(builder);
      builder.from = ((table: any) => {
        const chain: any = from(table);
        chain.then = async (resolve: any, reject: any) => {
          try {
            const q = chain.toSQL(); h.queries.push(q);
            const tableName = q.sql.split(" from ")[1].split(" ")[0].replaceAll("`", "");
            const locked = q.sql.includes("for update");
            let rows: any[] = [];
            if (tableName === "stores") {
              if (locked && state) await acquire(`store:${q.params[0]}`, state);
              rows = [{ id: q.params[0] }];
            } else if (tableName === "installments") {
              const matching = () => [...h.contracts.values()].filter(row => q.params.includes(row.id) && q.params.includes(row.storeId));
              if (locked && state) for (const row of matching()) await acquire(`contract:${row.id}`, state);
              rows = matching().map(row => ({ ...(state?.contracts.get(row.id) ?? row) }));
              if (h.statusRead) { const pause = h.statusRead; h.statusRead = undefined; await pause(); }
            } else if (tableName === "installment_payments") {
              rows = [...h.payments.values(), ...(state?.payments.values() ?? [])].filter(row =>
                q.params.includes(row.installmentId) && (!q.sql.includes("`installment_payments`.`id`") || q.params.includes(row.id))
              ).map(row => ({ ...row }));
            }
            return resolve(rows);
          } catch (error) { return reject(error); }
        };
        return chain;
      }) as any;
      return builder;
    },
    insert(table: any) {
      return { values: async (row: any) => {
        const q = drizzle.mock().insert(table).values(row).toSQL(); h.queries.push(q);
        if (!q.sql.startsWith("insert into `installment_payments`")) throw new Error("Unexpected fixture insert");
        if (h.payments.has(row.id) || state?.payments.has(row.id)) throw new Error("Duplicate receipt primary key");
        (state?.payments ?? h.payments).set(row.id, { ...row });
        return [{ affectedRows: 1 }];
      } };
    },
    update(table: any) {
      return { set: (values: any) => ({ where: async (predicate: any) => {
        const q = drizzle.mock().update(table).set(values).where(predicate).toSQL(); h.queries.push(q);
        let affectedRows = 0;
        for (const row of h.contracts.values()) if (q.params.includes(row.id) && q.params.includes(row.storeId)) {
          (state?.contracts ?? h.contracts).set(row.id, { ...(state?.contracts.get(row.id) ?? row), ...values }); affectedRows++;
        }
        return [{ affectedRows }];
      } }) };
    },
  };
  return api;
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { resolve, promise };
}
beforeEach(() => {
  vi.clearAllMocks(); h.contracts.clear(); h.payments.clear(); h.cash.length = 0; h.journals.length = 0; h.queries.length = 0; h.locks.clear();
  h.failCash = false; h.failJournal = false; h.closed = false; h.workflow = false; h.statusRead = undefined;
  h.contracts.set("contract-a", contract());
  Object.assign(h.db, executor(), { transaction: async (callback: any) => {
    const state: State = { contracts: new Map(), payments: new Map(), cash: [], journals: [], releases: [], held: new Set() };
    try {
      const result = await callback(executor(state));
      for (const [id, row] of state.contracts) h.contracts.set(id, row);
      for (const [id, row] of state.payments) h.payments.set(id, row);
      h.cash.push(...state.cash); h.journals.push(...state.journals);
      return result;
    } finally { for (const release of state.releases.reverse()) release(); }
  } });
  h.period.mockImplementation(async ({ storeId, executor: tx }: any) => {
    await lockStoreFinance(storeId, tx);
    if (h.closed) throw new TRPCError({ code: "CONFLICT", message: "Synthetic closed period" });
  });
  h.profile.mockResolvedValue("profile-a");
  h.selection.mockImplementation(({ customerProfileId }: any, selected: any) => {
    if (customerProfileId !== selected) throw new TRPCError({ code: "BAD_REQUEST" });
  });
});
afterEach(() => vi.unstubAllEnvs());

function assertPosted(count: number, amount: number) {
  expect(h.payments.size).toBe(count); expect(h.cash).toHaveLength(count); expect(h.journals).toHaveLength(count);
  expect([...h.payments.values()].reduce((sum, row) => sum + Number(row.amount), 0)).toBe(amount);
  expect(h.cash.reduce((sum, row) => sum + row.amountIQD + row.amountUSD, 0)).toBe(amount);
  expect(h.journals.reduce((sum, row) => sum + row.debitAmountIQD + row.debitAmountUSD, 0)).toBe(amount);
  for (const payment of h.payments.values()) {
    expect(h.cash.filter(row => row.referenceId === payment.id)).toHaveLength(1);
    expect(h.journals.filter(row => row.referenceId === payment.id)).toHaveLength(1);
  }
}

describe("R8 isolated installment collections", () => {
  it("deduplicates concurrent keyed partial collections and posts every ledger exactly once", async () => {
    const results = await Promise.all([caller().addPayment(input()), caller().addPayment(input())]);
    expect(results.every(result => result.success)).toBe(true);
    expect(h.contracts.get("contract-a")).toMatchObject({ paidAmount: "40", remainingAmount: "60", status: "active" });
    assertPosted(1, 40);
    expect(h.queries.filter(q => q.sql.includes(" from `installments`")).every(q => q.sql.includes("for update") && q.params.includes("store-a"))).toBe(true);
  });

  it("recognizes a final receipt retry after completion and after period closure without posting again", async () => {
    await caller().addPayment(input({ amount: 100 }));
    h.closed = true;
    await expect(caller().addPayment(input({ amount: 100 }))).resolves.toMatchObject({ success: true, newStatus: "completed" });
    expect(h.contracts.get("contract-a")).toMatchObject({ remainingAmount: "0", nextPaymentDate: null, status: "completed" });
    assertPosted(1, 100);
  });

  it.each([
    { amount: 41 }, { paymentDate: "2026-12-17" }, { paymentMethod: "card" }, { notes: "changed" },
  ])("rejects request-ID reuse with changed terms (%j)", async change => {
    await caller().addPayment(input());
    await expect(caller().addPayment(input(change))).rejects.toMatchObject({ code: "CONFLICT" });
    assertPosted(1, 40); expect(h.contracts.get("contract-a").remainingAmount).toBe("60");
  });

  it("serializes different final collection attempts and never overpays", async () => {
    const results = await Promise.allSettled([caller().addPayment(input({ amount: 100 })), caller().addPayment(input({ requestId: otherRequestId, amount: 100 }))]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
    expect(h.contracts.get("contract-a")).toMatchObject({ paidAmount: "100", remainingAmount: "0", status: "completed", nextPaymentDate: null });
    assertPosted(1, 100);
  });

  it("keeps legitimate identical payments distinct when request IDs differ", async () => {
    await Promise.all([caller().addPayment(input()), caller().addPayment(input({ requestId: otherRequestId }))]);
    expect(h.contracts.get("contract-a")).toMatchObject({ paidAmount: "80", remainingAmount: "20" });
    assertPosted(2, 80);
  });

  it("cannot reopen a completed contract when a stale status change races the final payment", async () => {
    const read = deferred(), proceed = deferred();
    h.statusRead = async () => { read.resolve(); await proceed.promise; };
    const status = caller().updateStatus({ id: "contract-a", status: "overdue" });
    await read.promise;
    const payment = caller().addPayment(input({ amount: 100 }));
    // One event-loop turn lets an unlocked payment commit; a correctly locked
    // status transaction keeps it waiting until its own read/write completes.
    await new Promise(resolve => setImmediate(resolve));
    proceed.resolve();
    await Promise.all([status, payment]);
    expect(h.contracts.get("contract-a")).toMatchObject({ status: "completed", remainingAmount: "0", nextPaymentDate: null });
    await expect(caller().updateStatus({ id: "contract-a", status: "active" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    assertPosted(1, 100);
  });

  it.each(["cash", "journal"])("rolls back payments and balances when %s posting fails, then safely retries", async failure => {
    h.failCash = failure === "cash"; h.failJournal = failure === "journal";
    await expect(caller().addPayment(input())).rejects.toThrow();
    expect(h.contracts.get("contract-a")).toMatchObject({ paidAmount: "0", remainingAmount: "100" });
    assertPosted(0, 0);
    h.failCash = false; h.failJournal = false;
    await caller().addPayment(input()); assertPosted(1, 40);
  });

  it("isolates ownership before receipt lookup and scopes writes by store", async () => {
    h.contracts.set("foreign", contract({ id: "foreign", storeId: "store-b" }));
    await expect(caller().addPayment(input({ installmentId: "foreign" }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller().updateStatus({ id: "foreign", status: "overdue" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.queries.some(q => q.sql.includes(" from `installment_payments`"))).toBe(false);
    expect(h.contracts.get("foreign").status).toBe("active");
    await caller().addPayment(input());
    const write = h.queries.find(q => q.sql.startsWith("update `installments`"));
    expect(write.sql).toContain("`installments`.`store_id` = ?"); expect(write.params).toContain("store-a");
    assertPosted(1, 40);
  });

  it("namespaces identical request IDs across contracts and stores", async () => {
    h.contracts.set("contract-b", contract({ id: "contract-b", storeId: "store-b" }));
    await caller().addPayment(input());
    const foreignOwner = installmentsInlineRouter.createCaller({ ...owner, user: { ...owner.user, storeId: "store-b" } });
    await foreignOwner.addPayment(input({ installmentId: "contract-b" }));
    expect(new Set([...h.payments.keys()]).size).toBe(2); assertPosted(2, 80);
  });

  it("preserves profile selection enforcement on a replay", async () => {
    h.workflow = true;
    await caller().addPayment(input({ customerProfileId: "profile-a" }));
    await expect(caller().addPayment(input({ customerProfileId: "profile-b" }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    assertPosted(1, 40);
  });

  it("settles USD cents exactly and does not send electronic payments to cash", async () => {
    h.contracts.set("contract-a", contract({ currency: "USD", totalPrice: "0.30", monthlyPayment: "0.10", remainingAmount: "0.30" }));
    await caller().addPayment(input({ amount: 0.1, paymentMethod: "card" }));
    await caller().addPayment(input({ requestId: otherRequestId, amount: 0.2, paymentMethod: "transfer" }));
    expect(h.contracts.get("contract-a")).toMatchObject({ paidAmount: "0.30", remainingAmount: "0.00", status: "completed", nextPaymentDate: null });
    expect([...h.payments.values()].map(row => row.amount)).toEqual(["0.10", "0.20"]);
    expect(h.cash).toHaveLength(0); expect(h.journals.map(row => row.debitAmountUSD)).toEqual([0.1, 0.2]);
  });

  it.each([
    { amount: 0 }, { amount: -1 }, { amount: 0.5 }, { amount: 101 },
    { amount: Number.POSITIVE_INFINITY }, { paymentDate: "2026-02-30" },
  ])("rejects invalid collection before any financial mutation (%j)", async invalid => {
    await expect(caller().addPayment(input(invalid))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    assertPosted(0, 0); expect(h.contracts.get("contract-a")).toEqual(contract());
  });

  it("rejects active/overdue status changes for a zero-balance legacy contract", async () => {
    h.contracts.set("contract-a", contract({ remainingAmount: "0", paidAmount: "100" }));
    await expect(caller().updateStatus({ id: "contract-a", status: "overdue" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    assertPosted(0, 0);
  });

  it("rejects new receipts in closed periods and preserves manual-close/delete guards", async () => {
    h.closed = true;
    await expect(caller().addPayment(input())).rejects.toMatchObject({ code: "CONFLICT" });
    for (const status of ["completed", "cancelled"] as const) await expect(caller().updateStatus({ id: "contract-a", status })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().delete({ id: "contract-a" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    assertPosted(0, 0);
  });

  it("retains installmentsManage permission denial on payments and status writes", async () => {
    const employee = installmentsInlineRouter.createCaller({ ...owner, user: { ...owner.user, userId: "synthetic-denied", role: "user" } });
    await expect(employee.addPayment(input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(employee.updateStatus({ id: "contract-a", status: "overdue" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    assertPosted(0, 0);
  });
});
