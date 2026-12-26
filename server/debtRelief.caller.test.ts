import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>, staged: null as Record<string, any[]> | null,
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), transaction: vi.fn(),
  period: vi.fn(), lock: vi.fn(), cash: vi.fn(), journal: vi.fn(),
  reads: [] as Array<{ table: string; condition: any; locked: boolean }>,
  writes: [] as Array<{ table: string; kind: string; data: any; condition?: any }>,
  failUpdate: false, childOverride: null as null | { table: string; rows: any[] },
}));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: mocks.lock }));
vi.mock("drizzle-orm", async importOriginal => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return { ...actual, eq: (column: any, value: any) => ({ column, value }), and: (...conditions: any[]) => ({ conditions }) };
});
vi.mock("./db", async () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: mocks.transaction },
  schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: mocks.period }));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal }));

const { debtReliefProcedure } = await import("./debtRelief");
const { router } = await import("./trpc");
const { appendDebtIncrease } = await import("./debtAccountLedger");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const { manualCorrectionStatementNote, appendDebtAmountCorrection } = await import("./debtAmountCorrection");
const { businessDate } = await import("../shared/businessDate");
const { getTableName } = await import("drizzle-orm");
const { customerPurchaseDebtNote } = await import("../shared/customerPurchase");
const reliefRouter = router({ relieve: debtReliefProcedure });
const owner = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Owner" } };
const command = {
  debtId: "debt-a", action: "waive" as const, amount: 30, reason: "Approved customer waiver",
  requestId: "d9e4bc6a-b091-469a-9ac3-8e3832378b68", expectedTotalAmount: "100.00", expectedPaidAmount: "20.00",
};
const caller = () => reliefRouter.createCaller(owner);
const input = (patch: Record<string, unknown> = {}) => ({ ...command, ...patch }) as any;
const debt = () => mocks.rows.debts[0];
const state = () => mocks.staged || mocks.rows;
function matches(table: any, row: any, condition: any): boolean {
  if (!condition) return true;
  if (condition.conditions) return condition.conditions.every((child: any) => matches(table, row, child));
  const key = Object.keys(table).find(key => table[key] === condition.column);
  return !!key && row[key] === condition.value;
}
function selectChain(): any {
  let table: any, condition: any, limit: number | undefined;
  const read = (locked: boolean) => {
    const name = getTableName(table); mocks.reads.push({ table: name, condition, locked });
    let rows = state()[name] || [];
    if (mocks.childOverride?.table === name) rows = mocks.childOverride.rows;
    else rows = rows.filter(row => matches(table, row, condition));
    return Promise.resolve(structuredClone(limit === undefined ? rows : rows.slice(0, limit)));
  };
  const chain: any = {
    from: (value: any) => { table = value; return chain; },
    where: (value: any) => { condition = value; return chain; },
    limit: (value: number) => { limit = value; return chain; }, orderBy: () => chain,
    for: (mode: string) => { expect(mode).toBe("update"); return read(true); },
    then: (resolve: any, reject: any) => read(false).then(resolve, reject),
  };
  return chain;
}
const tx = { select: mocks.select, insert: mocks.insert, update: mocks.update };
function unpaid() { debt().paidAmount = "0.00"; debt().remainingAmount = "100.00"; mocks.rows.debt_payments = []; }
function noWrites() { expect(mocks.writes).toHaveLength(0); }

beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache();
  delete process.env.MILON_CUSTOMER_DIRECTORY_DEGRADED;
  delete process.env.MILON_CUSTOMER_DIRECTORY_ENABLED;
  mocks.rows = {
    debts: [{ id: "debt-a", storeId: "store-a", userId: "owner-a", customerName: "Customer", customerPhone: "07700000000", customerProfileId: null,
      description: "Original", notes: "Original note", direction: "receivable", currency: "IQD", status: "active", dueDate: null,
      totalAmount: "100.00", paidAmount: "20.00", remainingAmount: "80.00", legacyOpeningTotalAmount: null }],
    debt_transactions: [{ id: "opening", debtId: "debt-a", type: "purchase", amount: "100.00", transactionDate: "2026-01-01", description: "Opening", notes: null, saleId: null, externalMaintenanceId: null }],
    debt_payments: [{ id: "payment", debtId: "debt-a", amount: "20.00", paymentDate: "2026-01-02" }],
    sales: [], external_maintenance: [], customer_purchases: [], user_permissions: [], store_customers: [],
  };
  mocks.staged = null; mocks.reads.length = 0; mocks.writes.length = 0; mocks.failUpdate = false; mocks.childOverride = null;
  mocks.select.mockImplementation(selectChain);
  mocks.insert.mockImplementation((table: any) => ({ values: async (data: any) => {
    const name = getTableName(table); mocks.writes.push({ table: name, kind: "insert", data });
    if (state()[name].some(row => row.id === data.id)) throw new Error("Duplicate ID");
    state()[name].push(structuredClone(data));
  } }));
  mocks.update.mockImplementation((table: any) => ({ set: (data: any) => ({ where: async (condition: any) => {
    const name = getTableName(table); mocks.writes.push({ table: name, kind: "update", data, condition });
    if (mocks.failUpdate) throw new Error("Synthetic balance failure");
    state()[name] = state()[name].map(row => matches(table, row, condition) ? { ...row, ...data } : row);
  } }) }));
  mocks.transaction.mockImplementation(async (callback: any) => {
    mocks.staged = structuredClone(mocks.rows);
    try { const result = await callback(tx); mocks.rows = mocks.staged!; return result; }
    finally { mocks.staged = null; }
  });
  mocks.period.mockResolvedValue(undefined); mocks.lock.mockResolvedValue(undefined);
});

describe("debts.relieve isolated backend procedure", () => {
  it("partially waives receivable balance with one signed audited reduction and no fictitious payment", async () => {
    const history = structuredClone(mocks.rows);
    await expect(caller().relieve(input())).resolves.toMatchObject({ success: true, action: "waive", alreadyRelieved: false, newTotal: 70, newRemaining: 50, newStatus: "active" });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.lock).toHaveBeenCalledWith("store-a", tx);
    expect(mocks.period).toHaveBeenCalledWith({ storeId: "store-a", effectiveDate: businessDate(), executor: tx });
    expect(mocks.rows.debt_transactions[0]).toEqual(history.debt_transactions[0]);
    expect(mocks.rows.debt_payments).toEqual(history.debt_payments);
    expect(debt()).toMatchObject({ totalAmount: "70.00", paidAmount: "20.00", remainingAmount: "50.00", notes: "Original note", description: "Original", legacyOpeningTotalAmount: null });
    const movement = mocks.rows.debt_transactions[1];
    expect(movement).toMatchObject({ type: "manual_correction", amount: "-30.00", transactionDate: businessDate(), saleId: null, externalMaintenanceId: null });
    expect(movement.description).toContain("إعفاء");
    expect(JSON.parse(movement.notes)).toMatchObject({ kind: "manual_correction", version: 1, reliefAction: "waive", reliefAmount: "30.00", oldTotal: "100.00", newTotal: "70.00", paid: "20.00", storeId: "store-a", actorUserId: "owner-a", requestId: command.requestId, reason: command.reason, currency: "IQD", direction: "receivable", effectiveDate: businessDate() });
    expect(JSON.parse(movement.notes).requestHash).toMatch(/^[a-f0-9]{64}$/);
    expect(manualCorrectionStatementNote(movement.notes)).toContain("إعفاء");
    expect(manualCorrectionStatementNote(movement.notes)).toContain(command.reason);
    expect(mocks.writes.map(write => write.table)).toEqual(["debt_transactions", "debts"]);
    expect(mocks.writes[1].data).not.toHaveProperty("paidAmount");
    expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.reads.filter(read => read.table === "debts").every(read => read.locked)).toBe(true);
    expect(mocks.reads.filter(read => ["sales", "external_maintenance", "customer_purchases", "debt_payments"].includes(read.table)).every(read => !read.locked)).toBe(true);
  });

  it.each(["receivable", "payable"])("cancels fully unpaid manual %s to zero without deleting history", async direction => {
    unpaid(); debt().direction = direction;
    await expect(caller().relieve(input({ action: "cancel", amount: 100, expectedPaidAmount: "0.00" }))).resolves.toMatchObject({ action: "cancel", newTotal: 0, newRemaining: 0, newStatus: "paid" });
    expect(debt()).toMatchObject({ totalAmount: "0.00", paidAmount: "0.00", remainingAmount: "0.00", status: "paid", direction });
    expect(mocks.rows.debt_transactions).toHaveLength(2); expect(mocks.rows.debt_payments).toHaveLength(0);
    expect(mocks.rows.debt_transactions[1].amount).toBe("-100.00");
    expect(manualCorrectionStatementNote(mocks.rows.debt_transactions[1].notes)).toContain("إلغاء");
  });

  it.each([true, false])("fully waives remaining balance (unpaid=%s) into paid status without changing paid amount", async isUnpaid => {
    if (isUnpaid) unpaid();
    await expect(caller().relieve(input({ amount: isUnpaid ? 100 : 80, expectedPaidAmount: isUnpaid ? "0" : "20" }))).resolves.toMatchObject({ newTotal: isUnpaid ? 0 : 20, newRemaining: 0, newStatus: "paid" });
    expect(debt().paidAmount).toBe(isUnpaid ? "0.00" : "20.00");
    expect(mocks.rows.debt_payments).toHaveLength(isUnpaid ? 0 : 1);
  });

  it("keeps partial overdue balances overdue", async () => {
    debt().dueDate = "2026-01-01";
    await expect(caller().relieve(input())).resolves.toMatchObject({ newStatus: "overdue" });
  });

  it.each([null, "user", "admin", "root"])("denies non-store-admin role %s even with both permissions", async role => {
    mocks.rows.user_permissions = [{ userId: "owner-a", debtsManage: 1, accountingManage: 1 }];
    const ctx = { ...owner, user: role === null ? null : { ...owner.user, role } };
    await expect(reliefRouter.createCaller(ctx as any).relieve(input())).rejects.toMatchObject({ code: role === null ? "NOT_FOUND" : "FORBIDDEN" });
    expect(mocks.transaction).not.toHaveBeenCalled(); noWrites();
  });

  it.each(["", "default"])("rejects store-admin without concrete store %s", async storeId => {
    await expect(reliefRouter.createCaller({ ...owner, user: { ...owner.user, storeId } }).relieve(input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([false, true])("does not read children for missing or foreign debt (foreign=%s)", async foreign => {
    if (foreign) debt().storeId = "store-b"; else mocks.rows.debts = [];
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.reads.every(read => read.table === "debts")).toBe(true); noWrites();
  });

  it.each([
    { amount: 0 }, { amount: -1 }, { amount: 1.001 }, { amount: Infinity }, { amount: NaN }, { amount: 1e12 },
    { action: "delete" }, { requestId: "not-uuid" }, { reason: " " }, { reason: "x".repeat(501) }, { reason: "<script>abc</script>" },
    { expectedTotalAmount: 100 }, { expectedTotalAmount: "1e2" }, { expectedTotalAmount: "100.001" }, { expectedPaidAmount: "-1" },
    { totalAmount: 0 }, { paymentDate: "2026-01-01" }, { unknown: true }, { debtId: " " },
  ])("rejects invalid command before transaction: %j", async patch => {
    await expect(caller().relieve(input(patch))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).not.toHaveBeenCalled(); noWrites();
  });

  it.each([
    { action: "cancel", amount: 100 }, { action: "cancel", amount: 30, expectedPaidAmount: "0" },
    { amount: 81 }, { expectedTotalAmount: "0" }, { expectedPaidAmount: "101" },
  ])("rejects unsupported cancellation/over-waiver: %j", async patch => {
    await expect(caller().relieve(input(patch))).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });

  it("does not waive payable balance", async () => {
    debt().direction = "payable";
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });

  it("rejects cancellation when any real payment row exists despite zero registered paid", async () => {
    unpaid(); mocks.rows.debt_payments = [{ id: "hidden-payment", debtId: "debt-a", amount: "1.00", paymentDate: "2026-01-02" }];
    await expect(caller().relieve(input({ action: "cancel", amount: 100, expectedPaidAmount: "0" }))).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });

  it.each(["saleId", "externalMaintenanceId", "customerPurchase"])("rejects source-backed movement %s", async source => {
    const movement = mocks.rows.debt_transactions[0];
    if (source === "customerPurchase") movement.notes = customerPurchaseDebtNote("cpur-source"); else movement[source] = "source";
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });

  it.each(["sales", "external_maintenance", "customer_purchases"])("rejects any reverse source, including corrupt foreign-store link in %s", async table => {
    mocks.rows[table] = [{ id: "source", storeId: "store-b", [table === "customer_purchases" ? "debtId" : "linkedDebtId"]: "debt-a" }];
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });

  it("rejects a customer-purchase parent marker", async () => {
    debt().notes = customerPurchaseDebtNote("cpur-source");
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });

  it("refuses unsupported unmarked legacy debt without manufacturing an opening", async () => {
    mocks.rows.debt_transactions = [];
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(debt().legacyOpeningTotalAmount).toBeNull(); noWrites();
  });

  it("supports existing proven legacy opening without changing that evidence", async () => {
    mocks.rows.debt_transactions = []; debt().legacyOpeningTotalAmount = "100.00";
    await expect(caller().relieve(input())).resolves.toMatchObject({ newTotal: 70 });
    expect(debt().legacyOpeningTotalAmount).toBe("100.00");
  });

  it.each(["total", "paid", "remaining", "movement", "payment", "invalidDate", "unknownMovement", "negativePayment", "missingPayment", "status", "currency", "orphan"])("refuses inconsistent evidence %s", async kind => {
    if (kind === "total") debt().totalAmount = "101.00";
    if (kind === "paid") debt().paidAmount = "21.00";
    if (kind === "remaining") debt().remainingAmount = "79.00";
    if (kind === "movement") mocks.rows.debt_transactions[0].amount = "99.00";
    if (kind === "payment") mocks.rows.debt_payments[0].amount = "19.00";
    if (kind === "invalidDate") mocks.rows.debt_transactions[0].transactionDate = "2026-02-30";
    if (kind === "unknownMovement") mocks.rows.debt_transactions[0].type = "payment";
    if (kind === "negativePayment") mocks.rows.debt_payments[0].amount = "-20.00";
    if (kind === "missingPayment") mocks.rows.debt_payments = [];
    if (kind === "status") debt().status = "cancelled";
    if (kind === "currency") debt().currency = "EUR";
    if (kind === "orphan") mocks.childOverride = { table: "debt_transactions", rows: [{ ...mocks.rows.debt_transactions[0], debtId: "foreign" }] };
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it.each([{ expectedTotalAmount: "99" }, { expectedPaidAmount: "19" }])("rejects stale expectations %j", async patch => {
    await expect(caller().relieve(input(patch))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it("validates matching profile selection and blocks degraded profile writes", async () => {
    debt().customerProfileId = "profile-a";
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
    await expect(caller().relieve(input({ customerProfileId: "other" }))).rejects.toMatchObject({ code: "CONFLICT" });
    process.env.MILON_CUSTOMER_DIRECTORY_DEGRADED = "1";
    await expect(caller().relieve(input({ customerProfileId: "profile-a" }))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); noWrites();
  });

  it("uses exact USD cents and rejects fractional new IQD reductions", async () => {
    await expect(caller().relieve(input({ amount: 0.01 }))).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
    debt().currency = "USD";
    await expect(caller().relieve(input({ amount: 0.01 }))).resolves.toMatchObject({ newTotal: 99.99, newRemaining: 79.99 });
    expect(mocks.rows.debt_transactions[1].amount).toBe("-0.01");
  });

  it.each(["missing", "foreign", "disabled"])("refuses unsupported profile ownership %s", async kind => {
    debt().customerProfileId = "profile-a";
    if (kind !== "disabled") process.env.MILON_CUSTOMER_DIRECTORY_ENABLED = "1";
    if (kind === "foreign") mocks.rows.store_customers = [{ id: "profile-a", storeId: "store-b" }];
    await expect(caller().relieve(input({ customerProfileId: "profile-a" }))).rejects.toMatchObject({ code: kind === "disabled" ? "PRECONDITION_FAILED" : "NOT_FOUND" }); noWrites();
  });

  it("supports explicitly matched same-store profile without changing identity snapshots", async () => {
    process.env.MILON_CUSTOMER_DIRECTORY_ENABLED = "1";
    debt().customerProfileId = "profile-a";
    mocks.rows.store_customers = [{ id: "profile-a", storeId: "store-a" }];
    await expect(caller().relieve(input({ customerProfileId: "profile-a" }))).resolves.toMatchObject({ newTotal: 70 });
    expect(JSON.parse(mocks.rows.debt_transactions[1].notes).customerProfileId).toBe("profile-a");
    expect(debt()).toMatchObject({ customerProfileId: "profile-a", customerName: "Customer", customerPhone: "07700000000" });
  });

  it("sanitizes reasons while retaining explicit action labels in statement notes", async () => {
    await caller().relieve(input({ reason: "<b>Approved customer waiver</b>" }));
    const movement = mocks.rows.debt_transactions[1];
    expect(JSON.parse(movement.notes).reason).toBe("Approved customer waiver");
    expect(manualCorrectionStatementNote(movement.notes)).toContain("إعفاء");
    expect(manualCorrectionStatementNote(movement.notes)).not.toContain("<b>");
  });

  it("blocks today's closed period without posting or backdating", async () => {
    const before = structuredClone(mocks.rows);
    mocks.period.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "closed" }));
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.rows).toEqual(before); noWrites();
  });

  it("rolls back audit movement when balance update fails and allows retry", async () => {
    const before = structuredClone(mocks.rows); mocks.failUpdate = true;
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(mocks.rows).toEqual(before); mocks.failUpdate = false;
    await expect(caller().relieve(input())).resolves.toMatchObject({ alreadyRelieved: false });
    expect(mocks.rows.debt_transactions).toHaveLength(2);
  });

  it("acknowledges canonical identical replay read-only after later balance changes and period closure", async () => {
    const first = await caller().relieve(input());
    await appendDebtIncrease(tx, { storeId: "store-a", debt: debt(), amountMinor: 500n, transactionDate: businessDate(), description: "Real new charge" });
    const before = structuredClone(mocks.rows); mocks.writes.length = 0; mocks.period.mockClear();
    mocks.period.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "closed later" }));
    await expect(caller().relieve(input({ requestId: command.requestId.toUpperCase(), expectedTotalAmount: "100", expectedPaidAmount: "20" }))).resolves.toEqual({ ...first, alreadyRelieved: true });
    expect(mocks.rows).toEqual(before); noWrites(); expect(mocks.period).not.toHaveBeenCalled();
  });

  it("replays a fully cancelled zero balance without treating it as a new closure", async () => {
    unpaid(); const request = input({ action: "cancel", amount: 100, expectedPaidAmount: "0" });
    const first = await caller().relieve(request); mocks.writes.length = 0;
    await expect(caller().relieve(request)).resolves.toEqual({ ...first, alreadyRelieved: true }); noWrites();
  });

  it.each(["reason", "amount", "action", "actor", "expected"])("rejects changed command identity %s", async kind => {
    unpaid(); const request = input({ amount: 100, expectedPaidAmount: "0" });
    await caller().relieve(request); mocks.writes.length = 0;
    const patch = kind === "reason" ? { reason: "Other reason" } : kind === "amount" ? { amount: 99 }
      : kind === "action" ? { action: "cancel" } : kind === "expected" ? { expectedTotalAmount: "101" } : {};
    const ctx = kind === "actor" ? { ...owner, user: { ...owner.user, userId: "other-owner" } } : owner;
    await expect(reliefRouter.createCaller(ctx).relieve({ ...request, ...patch })).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it("keeps ordinary update positive-only and validates zero-valued prior relief after real new charge", async () => {
    unpaid(); await caller().relieve(input({ action: "cancel", amount: 100, expectedPaidAmount: "0" }));
    await expect(appendDebtAmountCorrection(tx, { storeId: "store-a", userId: "owner-a", debt: debt(), metadata: {},
      correction: { totalAmount: 0, expectedTotalAmount: 100, expectedPaidAmount: 0, reason: "Correction reason", requestId: command.requestId } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await appendDebtIncrease(tx, { storeId: "store-a", debt: debt(), amountMinor: 5000n, transactionDate: businessDate(), description: "Real new charge" });
    await expect(appendDebtAmountCorrection(tx, { storeId: "store-a", userId: "owner-a", debt: debt(), metadata: {},
      correction: { totalAmount: 40, expectedTotalAmount: 50, expectedPaidAmount: 0, reason: "Correction after new charge", requestId: "e9e4bc6a-b091-469a-9ac3-8e3832378b68" } })).resolves.toMatchObject({ newTotal: 40, newRemaining: 40 });
  });

  it("accepts a second partial waiver using the first waiver as signed evidence", async () => {
    await caller().relieve(input());
    await expect(caller().relieve(input({ amount: 50, expectedTotalAmount: "70", requestId: "e9e4bc6a-b091-469a-9ac3-8e3832378b68" }))).resolves.toMatchObject({ newTotal: 20, newRemaining: 0, newStatus: "paid" });
    expect(mocks.rows.debt_transactions).toHaveLength(3);
  });

  it.each(["json", "action", "amount", "store", "date"])("rejects corrupted stored relief evidence %s", async kind => {
    await caller().relieve(input()); const movement = mocks.rows.debt_transactions[1];
    if (kind === "json") movement.notes = "bad";
    else { const audit = JSON.parse(movement.notes);
      if (kind === "action") audit.reliefAction = "cancel";
      if (kind === "amount") audit.reliefAmount = "29.00";
      if (kind === "store") audit.storeId = "store-b";
      if (kind === "date") audit.effectiveDate = "2026-01-01";
      movement.notes = JSON.stringify(audit);
    }
    mocks.writes.length = 0;
    await expect(caller().relieve(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
    await expect(caller().relieve(input({ expectedTotalAmount: "70", requestId: "e9e4bc6a-b091-469a-9ac3-8e3832378b68" }))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
});
