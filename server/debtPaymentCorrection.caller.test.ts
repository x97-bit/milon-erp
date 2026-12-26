import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>, staged: null as Record<string, any[]> | null,
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), transaction: vi.fn(), lock: vi.fn(),
  period: vi.fn(), cash: vi.fn(), journal: vi.fn(), reads: [] as any[], writes: [] as any[],
  fail: "", sequence: 0,
}));
vi.mock("drizzle-orm", async original => ({ ...await original<typeof import("drizzle-orm")>(),
  eq: (column: any, value: any) => ({ column, value }), and: (...conditions: any[]) => ({ conditions }),
}));
vi.mock("./db", async () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: mocks.transaction },
  schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: mocks.lock }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: mocks.period }));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal }));
const { debtRouter } = await import("./debtRouter");
const { debtPaymentReversalId, debtPaymentCorrectionRequestId, isStandaloneDebtPaymentCorrectionCandidate } = await import("./debtPaymentCorrection");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const { getTableName } = await import("drizzle-orm");
const { businessDate } = await import("../shared/businessDate");

const owner = { req: {} as any, res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Owner" } };
const base = { debtId: "debt-a", paymentId: "dpay-abcdefghij", requestId: "d9e4bc6a-b091-469a-9ac3-8e3832378b68",
  reason: "Correct mistaken receipt", expectedPaidAmount: "20.00", expectedTotalAmount: "100.00" };
const input = (patch: Record<string, unknown> = {}) => ({ ...base, ...patch });
const state = () => mocks.staged || mocks.rows;
const debt = () => mocks.rows.debts[0];
const original = () => mocks.rows.debt_payments[0];
const caller = () => debtRouter.createCaller(owner);
const tx = { select: mocks.select, insert: mocks.insert, update: mocks.update };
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
    const rows = (state()[name] || []).filter(row => matches(table, row, condition));
    return Promise.resolve(structuredClone(limit === undefined ? rows : rows.slice(0, limit)));
  };
  const chain: any = { from: (value: any) => { table = value; return chain; },
    where: (value: any) => { condition = value; return chain; }, limit: (value: number) => { limit = value; return chain; },
    orderBy: () => chain, for: () => read(true), then: (resolve: any, reject: any) => read(false).then(resolve, reject) };
  return chain;
}
function push(table: string, row: any) {
  if (state()[table].some(old => old.id === row.id)) throw new Error("Duplicate ID");
  mocks.writes.push({ table, kind: "insert", data: row }); state()[table].push(structuredClone(row));
}
beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache(); mocks.fail = ""; mocks.sequence = 0;
  mocks.reads.length = 0; mocks.writes.length = 0; mocks.staged = null;
  mocks.rows = {
    debts: [{ id: "debt-a", storeId: "store-a", customerName: "Customer", customerPhone: null, customerProfileId: null,
      totalAmount: "100.00", paidAmount: "20.00", remainingAmount: "80.00", currency: "IQD", direction: "receivable", status: "active", dueDate: null }],
    debt_payments: [{ id: base.paymentId, debtId: "debt-a", amount: "20.00", paymentMethod: "cash", paymentDate: "2026-01-02", notes: "Original untouched" }],
    journal_entries: [{ id: "source-journal", storeId: "store-a", entryType: "debt_collection", entryDate: "2026-01-02",
      referenceType: "debt_payment", referenceId: base.paymentId, debitAmountIQD: 20, creditAmountIQD: 0, debitAmountUSD: "0.00", creditAmountUSD: "0.00" }],
    cash_register_transactions: [{ id: "source-cash", storeId: "store-a", sessionId: "old-session", currency: "IQD", transactionType: "debt_collection",
      direction: "in", amountIQD: 20, amountUSD: "0.00", referenceType: "debt_payment", referenceId: base.paymentId }],
    cash_register_sessions: [{ id: "old-session", storeId: "store-a", status: "closed", sessionDate: "2026-01-02" },
      { id: "today-session", storeId: "store-a", status: "open", sessionDate: businessDate() }],
    financial_reversals: [], user_permissions: [], debt_transactions: [], stores: [{ id: "store-a", name: "Store" }], sales: [],
    external_maintenance: [],
  };
  mocks.select.mockImplementation(selectChain);
  mocks.insert.mockImplementation((table: any) => ({ values: async (data: any) => push(getTableName(table), data) }));
  mocks.update.mockImplementation((table: any) => ({ set: (data: any) => ({ where: async (condition: any) => {
    if (mocks.fail === "update") throw new Error("Synthetic update failure");
    const name = getTableName(table); mocks.writes.push({ table: name, kind: "update", data });
    state()[name] = state()[name].map(row => matches(table, row, condition) ? { ...row, ...data } : row);
  } }) }));
  mocks.transaction.mockImplementation(async (callback: any) => {
    mocks.staged = structuredClone(mocks.rows);
    try { const result = await callback(tx); mocks.rows = mocks.staged!; return result; }
    finally { mocks.staged = null; }
  });
  mocks.period.mockResolvedValue(undefined); mocks.lock.mockResolvedValue(undefined);
  mocks.cash.mockImplementation(async (params: any) => {
    if (mocks.fail === "cash") return null;
    const id = `new-cash-${++mocks.sequence}`;
    push("cash_register_transactions", { ...params, executor: undefined, id, sessionId: "today-session", amountUSD: String(params.amountUSD || 0) });
    return { id, sessionId: "today-session" };
  });
  mocks.journal.mockImplementation(async (params: any) => {
    if (mocks.fail === "journal" || (mocks.fail === "replacement" && params.entryType === "debt_collection")) throw new Error("Synthetic journal failure");
    const id = `new-journal-${++mocks.sequence}`;
    push("journal_entries", { debitAmountIQD: 0, creditAmountIQD: 0, debitAmountUSD: "0.00", creditAmountUSD: "0.00", ...params, executor: undefined, id });
    return { id, sequenceNumber: mocks.sequence };
  });
});
function nonCash(method = "transfer") { original().paymentMethod = method; mocks.rows.cash_register_transactions = []; mocks.rows.cash_register_sessions = []; }
function payable() {
  debt().direction = "payable";
  Object.assign(mocks.rows.journal_entries[0], { entryType: "debt_repayment", debitAmountIQD: 0, creditAmountIQD: 20 });
  Object.assign(mocks.rows.cash_register_transactions[0], { transactionType: "debt_repayment", direction: "out" });
}
function noWrites() { expect(mocks.writes).toHaveLength(0); }

describe("debts.correctPayment append-only backend", () => {
  it("voids with compensating receipt/cash/journal, exact balances and actor/reason audit", async () => {
    const history = structuredClone({ payment: original(), journal: mocks.rows.journal_entries[0], cash: mocks.rows.cash_register_transactions[0] });
    const result = await caller().correctPayment(input());
    expect(result).toMatchObject({ success: true, alreadyCorrected: false, replacementPaymentId: null, newPaidAmount: "0.00", newRemainingAmount: "100.00", newStatus: "active" });
    expect(mocks.lock).toHaveBeenCalledWith("store-a", tx);
    expect(mocks.reads[0]).toMatchObject({ table: "debts", locked: true });
    expect(mocks.period).toHaveBeenCalledTimes(1);
    expect(mocks.period).toHaveBeenCalledWith({ storeId: "store-a", effectiveDate: businessDate(), executor: tx });
    expect(original()).toEqual(history.payment); expect(mocks.rows.journal_entries[0]).toEqual(history.journal); expect(mocks.rows.cash_register_transactions[0]).toEqual(history.cash);
    expect(mocks.rows.debt_payments[1]).toMatchObject({ id: result.reversalPaymentId, amount: "-20.00", paymentDate: businessDate(), paymentMethod: "cash" });
    expect(JSON.parse(mocks.rows.debt_payments[1].notes)).toMatchObject({ kind: "debt_payment_reversal", actorUserId: "owner-a", reason: base.reason, originalPaymentId: base.paymentId });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ direction: "out", amountIQD: 20, referenceId: result.reversalPaymentId, executor: tx }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ creditAmountIQD: 20, entryType: "debt_collection_reversal", executor: tx }));
    expect(mocks.rows.financial_reversals[0]).toMatchObject({ id: result.reversalId, sourceType: "debt_payment", reversedBy: "owner-a", sourceJournalEntryId: "source-journal", sourceCashTransactionId: "source-cash" });
    expect(mocks.writes.filter(row => row.kind === "update")).toEqual([expect.objectContaining({ table: "debts" })]);
    expect(debt().totalAmount).toBe("100.00");
  });
  it.each(["transfer", "card"])("replaces %s atomically in same channel without needing any till", async method => {
    nonCash(method);
    const result = await caller().correctPayment(input({ replacementAmount: 35 }));
    expect(result).toMatchObject({ newPaidAmount: "35.00", newRemainingAmount: "65.00" });
    expect(mocks.rows.debt_payments.map(row => row.amount)).toEqual(["20.00", "-20.00", "35.00"]);
    expect(mocks.rows.debt_payments[2].paymentMethod).toBe(method); expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).toHaveBeenCalledTimes(2);
    expect(mocks.journal.mock.calls[1][0]).toMatchObject({ debitAmountIQD: 35, referenceId: result.replacementPaymentId });
    expect(mocks.reads.some(row => row.table === "cash_register_sessions")).toBe(false);
  });
  it("reverses payable cash IN and records the optional replacement OUT", async () => {
    payable(); await caller().correctPayment(input({ replacementAmount: 10 }));
    expect(mocks.cash.mock.calls.map(([row]) => row.direction)).toEqual(["in", "out"]);
    expect(mocks.journal.mock.calls[0][0]).toMatchObject({ debitAmountIQD: 20, entryType: "debt_repayment_reversal" });
    expect(mocks.journal.mock.calls[1][0]).toMatchObject({ creditAmountIQD: 10, entryType: "debt_repayment" });
  });
  it("uses exact USD cents and overdue status", async () => {
    nonCash(); Object.assign(debt(), { currency: "USD", totalAmount: "100.03", paidAmount: "20.01", remainingAmount: "80.02", dueDate: "2026-01-01" });
    original().amount = "20.01"; Object.assign(mocks.rows.journal_entries[0], { debitAmountIQD: 0, debitAmountUSD: "20.01" });
    await expect(caller().correctPayment(input({ expectedTotalAmount: "100.03", expectedPaidAmount: "20.01", replacementAmount: 0.02 }))).resolves.toMatchObject({ newPaidAmount: "0.02", newRemainingAmount: "100.01", newStatus: "overdue" });
    expect(mocks.journal.mock.calls[0][0]).toMatchObject({ creditAmountIQD: 0, creditAmountUSD: 20.01 });
  });
  it("supports full replacement equality and reopens a paid account on void", async () => {
    await expect(caller().correctPayment(input({ replacementAmount: 100 }))).resolves.toMatchObject({ newStatus: "paid", newRemainingAmount: "0.00" });
    const replacement = mocks.rows.debt_payments[2];
    await expect(caller().correctPayment(input({ paymentId: replacement.id, requestId: "e9e4bc6a-b091-469a-9ac3-8e3832378b68", expectedPaidAmount: "100.00" }))).resolves.toMatchObject({ newStatus: "active", newPaidAmount: "0.00" });
  });
  it.each(["user", "admin", "root"])("rejects %s even with both management permissions", async role => {
    mocks.rows.user_permissions = [{ userId: "owner-a", debtsManage: 1, accountingManage: 1 }];
    await expect(debtRouter.createCaller({ ...owner, user: { ...owner.user, role: role as any } }).correctPayment(input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.transaction).not.toHaveBeenCalled(); noWrites();
  });
  it("requires authentication", async () => {
    await expect(debtRouter.createCaller({ ...owner, user: null }).correctPayment(input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it.each([false, true])("does not probe child ledgers for missing/foreign debt (foreign=%s)", async foreign => {
    if (foreign) debt().storeId = "store-b"; else mocks.rows.debts = [];
    await expect(caller().correctPayment(input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.reads.every(row => row.table === "debts")).toBe(true); noWrites();
  });
  it("refuses profile mismatch and accepts an explicitly matching profile", async () => {
    debt().customerProfileId = "profile-a";
    await expect(caller().correctPayment(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
    await expect(caller().correctPayment(input({ customerProfileId: "profile-a" }))).resolves.toMatchObject({ success: true });
  });
  it.each([
    { expectedPaidAmount: 20 }, { expectedPaidAmount: "1.001" }, { expectedPaidAmount: "-1" }, { expectedTotalAmount: "1e2" },
    { expectedTotalAmount: "1000000000000" }, { requestId: "invalid" }, { reason: "  " }, { reason: "<script>abc</script>" },
    { replacementAmount: 0 }, { replacementAmount: -1 }, { replacementAmount: 0.001 }, { replacementAmount: Number.NaN },
    { replacementAmount: Number.POSITIVE_INFINITY }, { replacementAmount: null }, { unknown: true },
  ])("rejects malformed/extra input %j before transaction", async patch => {
    await expect(caller().correctPayment(input(patch) as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).not.toHaveBeenCalled(); noWrites();
  });
  it.each(["invoice", "refund", "negative", "method", "date"])("rejects unsupported original receipt: %s", async kind => {
    if (kind === "invoice") original().id = "dpay-sale-downpayment";
    if (kind === "refund") original().id = "dpay-refund-abcdefghij";
    if (kind === "negative") original().amount = "-20.00";
    if (kind === "method") original().paymentMethod = "electronic";
    if (kind === "date") original().paymentDate = "2026-02-30";
    await expect(caller().correctPayment(input({ paymentId: original().id }))).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });
  it.each(["missingJournal", "duplicateJournal", "foreignJournal", "journalAmount", "journalDirection", "journalDate", "journalReference", "missingCash", "duplicateCash", "cashAmount", "cashDirection", "cashCurrency", "missingSourceSession", "nonCashWithCash"])("refuses invalid original evidence: %s", async kind => {
    const journal = mocks.rows.journal_entries[0], cash = mocks.rows.cash_register_transactions[0];
    if (kind === "missingJournal") mocks.rows.journal_entries = [];
    if (kind === "duplicateJournal") mocks.rows.journal_entries.push({ ...journal, id: "duplicate" });
    if (kind === "foreignJournal") journal.storeId = "store-b";
    if (kind === "journalAmount") journal.debitAmountIQD = 19;
    if (kind === "journalDirection") { journal.creditAmountIQD = 20; journal.debitAmountIQD = 0; }
    if (kind === "journalDate") journal.entryDate = "2026-01-03";
    if (kind === "journalReference") journal.referenceType = "sale";
    if (kind === "missingCash") mocks.rows.cash_register_transactions = [];
    if (kind === "duplicateCash") mocks.rows.cash_register_transactions.push({ ...cash, id: "duplicate" });
    if (kind === "cashAmount") cash.amountIQD = 19;
    if (kind === "cashDirection") cash.direction = "out";
    if (kind === "cashCurrency") cash.currency = "USD";
    if (kind === "missingSourceSession") mocks.rows.cash_register_sessions.shift();
    if (kind === "nonCashWithCash") original().paymentMethod = "card";
    await expect(caller().correctPayment(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it.each(["paid", "total", "remaining", "ledgerMismatch", "paidNegative", "status", "currency", "direction"])("rejects stale/inconsistent balance: %s", async kind => {
    if (kind === "paid") debt().paidAmount = "21.00";
    if (kind === "total") debt().totalAmount = "101.00";
    if (kind === "remaining") debt().remainingAmount = "79.00";
    if (kind === "ledgerMismatch") { debt().paidAmount = "21.00"; debt().remainingAmount = "79.00"; }
    if (kind === "paidNegative") debt().paidAmount = "-1.00";
    if (kind === "status") debt().status = "paid";
    if (kind === "currency") debt().currency = "EUR";
    if (kind === "direction") debt().direction = "unknown";
    await expect(caller().correctPayment(input(kind === "ledgerMismatch" ? { expectedPaidAmount: "21.00" } : {}))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it("refuses fractional IQD replacements and insufficient replacement capacity", async () => {
    await expect(caller().correctPayment(input({ replacementAmount: 0.5 }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().correctPayment(input({ replacementAmount: 101 }))).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });
  it.each(["closed", "stale", "multiple"])("requires exactly today's open cash session: %s", async kind => {
    if (kind === "closed") mocks.rows.cash_register_sessions[1].status = "closed";
    if (kind === "stale") mocks.rows.cash_register_sessions[1].sessionDate = "2026-01-01";
    if (kind === "multiple") mocks.rows.cash_register_sessions.push({ ...mocks.rows.cash_register_sessions[1], id: "duplicate" });
    await expect(caller().correctPayment(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it("blocks closed current period before any append", async () => {
    mocks.period.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "Closed period" }));
    await expect(caller().correctPayment(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it.each([false, true])("acknowledges same retry read-only after later balance/till/period changes (replacement=%s)", async replaced => {
    const request = input(replaced ? { replacementAmount: 10 } : {});
    const first = await caller().correctPayment(request);
    debt().totalAmount = "120.00"; debt().remainingAmount = replaced ? "110.00" : "120.00";
    mocks.rows.cash_register_sessions[1].status = "closed";
    mocks.period.mockClear(); mocks.period.mockRejectedValue(new Error("Closed later")); mocks.writes.length = 0;
    const snapshot = structuredClone(mocks.rows);
    await expect(caller().correctPayment({ ...request, requestId: base.requestId.toUpperCase(), expectedPaidAmount: "20" })).resolves.toMatchObject({ ...first, alreadyCorrected: true });
    noWrites(); expect(mocks.period).not.toHaveBeenCalled(); expect(mocks.rows).toEqual(snapshot);
  });
  it.each(["request", "reason", "expected", "replacement", "actor"])("does not double reverse or acknowledge a changed retry: %s", async kind => {
    await caller().correctPayment(input()); mocks.writes.length = 0;
    const patch = kind === "request" ? { requestId: "e9e4bc6a-b091-469a-9ac3-8e3832378b68" }
      : kind === "reason" ? { reason: "Another reason" } : kind === "expected" ? { expectedPaidAmount: "0.00" }
      : kind === "replacement" ? { replacementAmount: 10 } : {};
    const run = kind === "actor" ? debtRouter.createCaller({ ...owner, user: { ...owner.user, userId: "another-owner" } }) : caller();
    await expect(run.correctPayment(input(patch))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it.each(["receipt", "audit", "journal", "cash", "replacement"])("does not falsely acknowledge damaged saved proof: %s", async kind => {
    await caller().correctPayment(input({ replacementAmount: 10 })); mocks.writes.length = 0;
    if (kind === "receipt") mocks.rows.debt_payments[1].amount = "-19.00";
    if (kind === "audit") mocks.rows.debt_payments[1].notes = "bad";
    if (kind === "journal") mocks.rows.journal_entries.splice(1, 1);
    if (kind === "cash") mocks.rows.cash_register_transactions.splice(1, 1);
    if (kind === "replacement") mocks.rows.debt_payments.splice(2, 1);
    await expect(caller().correctPayment(input({ replacementAmount: 10 }))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it.each(["cash", "journal", "replacement", "update"])("rolls back every append on %s failure and permits retry", async failure => {
    const before = structuredClone(mocks.rows); mocks.fail = failure;
    await expect(caller().correctPayment(input({ replacementAmount: 10 }))).rejects.toBeDefined();
    expect(mocks.rows).toEqual(before); mocks.fail = "";
    await expect(caller().correctPayment(input({ replacementAmount: 10 }))).resolves.toMatchObject({ alreadyCorrected: false });
    expect(mocks.rows.debt_payments).toHaveLength(3); expect(mocks.rows.financial_reversals).toHaveLength(1);
  });
  it.each(["forward", "reverse", "foreignReverse"])("refuses maintenance-linked debt correction without any posting: %s", async kind => {
    if (kind === "forward") mocks.rows.debt_transactions.push({ id: "dtx-maintenance", debtId: "debt-a", externalMaintenanceId: "repair-a" });
    else mocks.rows.external_maintenance.push({ id: "repair-a", linkedDebtId: "debt-a", storeId: kind === "foreignReverse" ? "store-b" : "store-a" });
    await expect(caller().correctPayment(input())).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("صيانة") }); noWrites();
    expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled();
  });
  it("does not block unrelated maintenance debt links", async () => {
    mocks.rows.external_maintenance.push({ id: "repair-other", linkedDebtId: "debt-other", storeId: "store-a" });
    await expect(caller().correctPayment(input())).resolves.toMatchObject({ alreadyCorrected: false });
  });
  it("does not block read-only replay after a later maintenance link", async () => {
    await caller().correctPayment(input()); mocks.writes.length = 0;
    mocks.rows.external_maintenance.push({ id: "repair-a", linkedDebtId: "debt-a", storeId: "store-a" });
    await expect(caller().correctPayment(input())).resolves.toMatchObject({ alreadyCorrected: true }); noWrites();
  });
  it("refuses an ambiguous aggregate refund even when enough net channel balance remains", async () => {
    mocks.rows.debt_payments.push({ ...original(), id: "dpay-klmnopqrst", amount: "30.00" },
      { ...original(), id: "dpay-refund-abcdefghij", amount: "-5.00", notes: "رد فائض مسدد" });
    Object.assign(debt(), { paidAmount: "45.00", remainingAmount: "55.00" });
    await expect(caller().correctPayment(input({ expectedPaidAmount: "45.00" }))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it("allows a separate receipt after a fully attributed prior reversal", async () => {
    nonCash();
    await caller().correctPayment(input());
    mocks.rows.debt_payments.push({ ...original(), id: "dpay-klmnopqrst", amount: "30.00" });
    mocks.rows.journal_entries.push({ ...mocks.rows.journal_entries[0], id: "second-journal", referenceId: "dpay-klmnopqrst", debitAmountIQD: 30 });
    Object.assign(debt(), { paidAmount: "30.00", remainingAmount: "70.00" });
    await expect(caller().correctPayment(input({ paymentId: "dpay-klmnopqrst", expectedPaidAmount: "30.00",
      requestId: "e9e4bc6a-b091-469a-9ac3-8e3832378b68" }))).resolves.toMatchObject({ newPaidAmount: "0.00", alreadyCorrected: false });
  });
  it("rejects the same request id reused for another same-store debt", async () => {
    nonCash(); await caller().correctPayment(input()); mocks.writes.length = 0;
    mocks.rows.debts.push({ ...debt(), id: "debt-b", paidAmount: "20.00", remainingAmount: "80.00" });
    mocks.rows.debt_payments.push({ ...original(), id: "dpay-klmnopqrst", debtId: "debt-b" });
    mocks.rows.journal_entries.push({ ...mocks.rows.journal_entries[0], id: "other-journal", referenceId: "dpay-klmnopqrst" });
    await expect(caller().correctPayment(input({ debtId: "debt-b", paymentId: "dpay-klmnopqrst" }))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it.each(["fractionalIQD", "overflowIQD", "overflowUSD"])("refuses unrepresentable finance amounts: %s", async kind => {
    const amount = kind === "fractionalIQD" ? "20.01" : kind === "overflowIQD" ? "2147483648.00" : "10000000000.00";
    if (kind === "overflowUSD") debt().currency = "USD";
    original().amount = amount;
    await expect(caller().correctPayment(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it.each(["duplicate", "invalidDate", "zero", "badAmount"])("rejects malformed other receipt evidence: %s", async kind => {
    const row = { ...original(), id: kind === "duplicate" ? original().id : "dpay-klmnopqrst", amount: "10.00" };
    if (kind === "invalidDate") row.paymentDate = "2026-02-30";
    if (kind === "zero") row.amount = "0.00";
    if (kind === "badAmount") row.amount = "1.001";
    mocks.rows.debt_payments.push(row);
    Object.assign(debt(), { paidAmount: "30.00", remainingAmount: "70.00" });
    await expect(caller().correctPayment(input({ expectedPaidAmount: "30.00" }))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });
  it("uses bounded deterministic per-payment and per-store request ids", () => {
    const id = debtPaymentReversalId("store-a", "debt-a", base.paymentId);
    expect(id.length).toBeLessThanOrEqual(64); expect(id).not.toBe(debtPaymentReversalId("store-b", "debt-a", base.paymentId));
    expect(debtPaymentCorrectionRequestId("store-a", base.requestId)).toBe(debtPaymentCorrectionRequestId("store-a", base.requestId.toUpperCase()));
    expect(isStandaloneDebtPaymentCorrectionCandidate(original())).toBe(true);
    expect(isStandaloneDebtPaymentCorrectionCandidate(original(), new Set([base.paymentId]))).toBe(false);
    expect(isStandaloneDebtPaymentCorrectionCandidate({ ...original(), id: "dpay-refund-abcdefghij" })).toBe(false);
  });
  it("statement truthfully describes the negative correction as reversal", async () => {
    await caller().correctPayment(input());
    const statement = await caller().statement({ id: "debt-a" });
    expect(JSON.stringify(statement)).toContain("عكس دفعة دين موثق");
  });
});

// Match against the real transaction, not another copy of the UI calculation.
import { debtPaymentPreview } from "../shared/debtPaymentPreview";
describe("23 Dec: payment projection vs posted evidence", () => {
  for (const currency of ["IQD", "USD"] as const) {
    for (const direction of ["receivable", "payable"] as const) {
      for (const method of ["cash", "transfer", "card"] as const) {
        it(`${currency} ${direction} ${method}: one receipt, its own journal and only actual cash`, async () => {
          Object.assign(debt(), { direction, currency });
          const amount = currency === "IQD" ? 20 : 20.15;
          const preview = debtPaymentPreview(debt(), String(amount), method);
          expect(preview).not.toBeNull(); noWrites();
          const receipt = await caller().recordPayment({ debtId: base.debtId, paymentDate: businessDate(), paymentMethod: method, amount });
          expect(Number(debt().remainingAmount)).toBe(preview!.after);
          const match = (row: { referenceId: string }) => row.referenceId === receipt.id;
          expect(mocks.rows.debt_payments.filter(p => p.id === receipt.id)).toMatchObject([{ debtId: base.debtId, paymentMethod: method, amount: amount.toFixed(2) }]);
          const journal = mocks.rows.journal_entries.filter(match);
          expect(journal).toHaveLength(1);
          expect(Number(journal[0][(direction === "payable" ? "creditAmount" : "debitAmount") + currency])).toBe(amount);
          const cash = mocks.rows.cash_register_transactions.filter(match);
          expect(cash).toHaveLength(method === "cash" ? 1 : 0);
          expect(cash.length ? (cash[0].direction === "out" ? -1 : 1) * Number(cash[0]["amount" + currency]) : 0).toBe(preview!.cashChange);
        });
      }
    }
  }
  it("preserves independent equal payments on the same date and does not count a journal as a second receipt", async () => {
    const args = { debtId: base.debtId, paymentDate: businessDate(), paymentMethod: "cash", amount: 10 };
    const one = await caller().recordPayment(args), two = await caller().recordPayment(args);
    expect(one.id).not.toBe(two.id);
    expect(Number(debt().remainingAmount)).toBe(60);
    for (const id of [one.id, two.id]) {
      expect(mocks.rows.debt_payments.filter(p => p.id === id)).toHaveLength(1);
      for (const table of ["cash_register_transactions", "journal_entries"]) expect(mocks.rows[table].filter(p => p.referenceId === id)).toHaveLength(1);
    }
  });
  it("never projects zero for missing or mismatched evidence, malformed IQD, or overpayment", () => {
    for (const amount of ["", "0", "-5", "1.05", "1e1", "81", "10x"]) expect(debtPaymentPreview(debt(), amount, "cash")).toBeNull();
    for (const v of [null, "90.00", undefined, ""]) expect(debtPaymentPreview({ ...debt(), remainingAmount: v }, "20", "cash")).toBeNull();
    expect(debtPaymentPreview(debt(), "80", "cash")).toMatchObject({ after: 0, cashChange: 80 });
    noWrites();
  });
});
