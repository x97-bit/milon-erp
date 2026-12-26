import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>, staged: null as Record<string, any[]> | null,
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), transaction: vi.fn(),
  period: vi.fn(), lock: vi.fn(), cash: vi.fn(), journal: vi.fn(),
  reads: [] as Array<{ table: string; condition: any; locked: boolean }>,
  writes: [] as Array<{ table: string; kind: string; data: any }>, sequence: 0, failUpdate: false,
  override: null as { table: string; rows: any[] } | null,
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
const { router } = await import("./trpc");
const { getTableName } = await import("drizzle-orm");
const { businessDate } = await import("../shared/businessDate");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const { correctPaymentProcedure } = await import("./debtPaymentCorrection");
const { debtReliefProcedure } = await import("./debtRelief");
const { appendDebtAmountCorrection } = await import("./debtAmountCorrection");
const procedures = router({ correctPayment: correctPaymentProcedure, relieve: debtReliefProcedure });
const owner = { req: {} as any, res: {} as any, user: {
  userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Owner",
} };
const request = { debtId: "debt-a", paymentId: "dpay-abcdefghij", requestId: "d9e4bc6a-b091-469a-9ac3-8e3832378b68",
  reason: "Correct mistaken receipt", expectedTotalAmount: "100.00", expectedPaidAmount: "20.00" };
const laterRequestId = "e9e4bc6a-b091-469a-9ac3-8e3832378b68";
const state = () => mocks.staged || mocks.rows;
const debt = () => mocks.rows.debts[0];
const original = () => mocks.rows.debt_payments[0];
const negative = () => mocks.rows.debt_payments.find(row => Number(row.amount) < 0);
const replacement = () => mocks.rows.debt_payments.find(row => row.id.startsWith("dpay-replacement-"));
const financial = () => mocks.rows.financial_reversals[0];
const reversalJournal = () => mocks.rows.journal_entries.find(row => row.referenceId === negative().id);
const reversalCash = () => mocks.rows.cash_register_transactions.find(row => row.referenceId === negative().id);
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
    const rows = mocks.override?.table === name ? mocks.override.rows
      : (state()[name] || []).filter(row => matches(table, row, condition));
    return Promise.resolve(structuredClone(limit === undefined ? rows : rows.slice(0, limit)));
  };
  const chain: any = { from: (value: any) => { table = value; return chain; },
    where: (value: any) => { condition = value; return chain; }, limit: (value: number) => { limit = value; return chain; },
    for: (mode: string) => { expect(mode).toBe("update"); return read(true); },
    then: (resolve: any, reject: any) => read(false).then(resolve, reject) };
  return chain;
}
function push(table: string, row: any) {
  if (state()[table].some(old => old.id === row.id)) throw new Error("Duplicate ID");
  mocks.writes.push({ table, kind: "insert", data: row }); state()[table].push(structuredClone(row));
}
beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache(); mocks.sequence = 0; mocks.failUpdate = false;
  mocks.reads.length = 0; mocks.writes.length = 0; mocks.staged = null; mocks.override = null;
  mocks.rows = {
    debts: [{ id: "debt-a", storeId: "store-a", customerName: "Customer", customerPhone: null, customerProfileId: null,
      totalAmount: "100.00", paidAmount: "20.00", remainingAmount: "80.00", currency: "IQD", direction: "receivable",
      status: "active", dueDate: null, notes: null, legacyOpeningTotalAmount: null }],
    debt_transactions: [{ id: "opening", debtId: "debt-a", type: "purchase", amount: "100.00", transactionDate: "2026-01-01",
      saleId: null, externalMaintenanceId: null, notes: null }],
    debt_payments: [{ id: request.paymentId, debtId: "debt-a", amount: "20.00", paymentMethod: "cash", paymentDate: "2026-01-02", notes: "Original untouched" }],
    journal_entries: [{ id: "source-journal", userId: "historical-employee", storeId: "store-a", entryType: "debt_collection", entryDate: "2026-01-02",
      referenceType: "debt_payment", referenceId: request.paymentId, debitAmountIQD: 20, creditAmountIQD: 0, debitAmountUSD: "0.00", creditAmountUSD: "0.00" }],
    cash_register_transactions: [{ id: "source-cash", userId: "historical-employee", storeId: "store-a", sessionId: "old-session", currency: "IQD",
      transactionType: "debt_collection", direction: "in", amountIQD: 20, amountUSD: "0.00", referenceType: "debt_payment", referenceId: request.paymentId }],
    cash_register_sessions: [{ id: "old-session", storeId: "store-a", status: "closed", sessionDate: "2026-01-02" },
      { id: "today-session", storeId: "store-a", status: "open", sessionDate: businessDate() }],
    financial_reversals: [], user_permissions: [], stores: [], sales: [], external_maintenance: [], customer_purchases: [], store_customers: [],
  };
  mocks.select.mockImplementation(selectChain);
  mocks.insert.mockImplementation((table: any) => ({ values: async (data: any) => push(getTableName(table), data) }));
  mocks.update.mockImplementation((table: any) => ({ set: (data: any) => ({ where: async (condition: any) => {
    if (mocks.failUpdate) throw new Error("Synthetic update failure");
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
    const id = `new-cash-${++mocks.sequence}`;
    push("cash_register_transactions", { ...params, executor: undefined, id, sessionId: "today-session", amountUSD: String(params.amountUSD || 0) });
    return { id, sessionId: "today-session" };
  });
  mocks.journal.mockImplementation(async (params: any) => {
    const id = `new-journal-${++mocks.sequence}`;
    push("journal_entries", { debitAmountIQD: 0, creditAmountIQD: 0, debitAmountUSD: "0.00", creditAmountUSD: "0.00", ...params, executor: undefined, id });
    return { id, sequenceNumber: mocks.sequence };
  });
});
function resetObservation() {
  mocks.writes.length = 0; mocks.reads.length = 0;
  mocks.period.mockClear(); mocks.cash.mockClear(); mocks.journal.mockClear();
}
async function reverse(replacementAmount?: number) {
  const result = await procedures.createCaller(owner).correctPayment({ ...request, ...(replacementAmount === undefined ? {} : { replacementAmount }) });
  resetObservation(); return result;
}
function correct(patch: Record<string, any> = {}, actor = "later-editor") {
  return mocks.transaction((executor: any) => appendDebtAmountCorrection(executor, {
    storeId: "store-a", userId: actor, debt: state().debts[0], metadata: {}, correction: {
      totalAmount: 80, expectedTotalAmount: debt().totalAmount, expectedPaidAmount: debt().paidAmount,
      reason: "Adjust proven manual debt", requestId: laterRequestId, ...patch,
    },
  }));
}
function waive(amount = 30, action: "waive" | "cancel" = "waive") {
  return procedures.createCaller(owner).relieve({ debtId: "debt-a", action, amount,
    expectedTotalAmount: debt().totalAmount, expectedPaidAmount: debt().paidAmount,
    reason: "Approved waiver after reversal", requestId: laterRequestId });
}
function mutateAudit(patch: Record<string, unknown>) {
  negative().notes = JSON.stringify({ ...JSON.parse(negative().notes), ...patch });
}
// Mirrors the producer's exact property order to distinguish hash failures from
// invalid but consistently re-hashed financial claims.
function rehashAudit() {
  const audit = JSON.parse(negative().notes);
  audit.requestHash = createHash("sha256").update(JSON.stringify({ namespace: "debt-payment-correction-v1", storeId: "store-a", debtId: "debt-a",
    paymentId: audit.originalPaymentId, requestId: audit.requestId, actorUserId: audit.actorUserId, reason: audit.reason,
    expectedPaidAmount: audit.expectedPaidAmount, expectedTotalAmount: audit.expectedTotalAmount,
    customerProfileId: debt().customerProfileId || null, replacementAmount: audit.replacementAmount,
  })).digest("hex");
  negative().notes = JSON.stringify(audit);
}
async function denied(code = "CONFLICT") {
  const before = structuredClone(mocks.rows);
  await expect(correct()).rejects.toMatchObject({ code });
  expect(mocks.rows).toEqual(before); expect(mocks.writes).toHaveLength(0); expect(mocks.period).not.toHaveBeenCalled();
}

describe("manual debt amount/relief after exact negative receipt reversal proof", () => {
  it.each(["cash", "transfer", "card"]) ("accepts a genuine %s void, preserving all receipt evidence and paid amount", async method => {
    original().paymentMethod = method;
    if (method !== "cash") mocks.rows.cash_register_transactions = [];
    await reverse();
    const history = structuredClone(mocks.rows);
    await expect(correct()).resolves.toMatchObject({ newTotal: 80, newRemaining: 80, newStatus: "active" });
    for (const table of ["debt_payments", "financial_reversals", "cash_register_transactions", "journal_entries", "cash_register_sessions"]) {
      expect(mocks.rows[table]).toEqual(history[table]);
    }
    expect(debt().paidAmount).toBe("0.00");
    expect(mocks.writes.map(row => row.table)).toEqual(["debt_transactions", "debts"]);
    expect(mocks.writes[1].data).not.toHaveProperty("paidAmount");
    expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.reads.filter(read => read.table !== "debt_transactions").every(read => !read.locked)).toBe(true);
  });
  it.each(["cash", "transfer", "card"])("accepts a genuine %s replacement and only reduces total", async method => {
    original().paymentMethod = method; if (method !== "cash") mocks.rows.cash_register_transactions = [];
    await reverse(35);
    await expect(correct()).resolves.toMatchObject({ newRemaining: 45 });
    expect(mocks.rows.debt_payments.map(row => row.amount)).toEqual(["20.00", "-20.00", "35.00"]);
    expect(debt().paidAmount).toBe("35.00");
  });
  it("accepts payable cash reversal with incoming reversing evidence", async () => {
    debt().direction = "payable";
    Object.assign(mocks.rows.journal_entries[0], { entryType: "debt_repayment", debitAmountIQD: 0, creditAmountIQD: 20 });
    Object.assign(mocks.rows.cash_register_transactions[0], { transactionType: "debt_repayment", direction: "out" });
    await reverse(10); await expect(correct()).resolves.toMatchObject({ newRemaining: 70 });
    expect(debt().direction).toBe("payable");
    expect(reversalCash().direction).toBe("in");
  });
  it("accepts exact USD cents after reversal", async () => {
    debt().currency = "USD"; original().paymentMethod = "transfer"; mocks.rows.cash_register_transactions = [];
    Object.assign(mocks.rows.journal_entries[0], { debitAmountIQD: 0, debitAmountUSD: "20.00" });
    await reverse(0.02); await expect(correct({ totalAmount: 80.01 })).resolves.toMatchObject({ newRemaining: 79.99 });
    expect(debt().paidAmount).toBe("0.02");
  });
  it.each([undefined, 35])("allows waiver after verified reversal/replacement (%s)", async amount => {
    await reverse(amount);
    await expect(waive()).resolves.toMatchObject({ newTotal: 70, newRemaining: amount === undefined ? 70 : 35 });
    expect(mocks.rows.debt_payments).toHaveLength(amount === undefined ? 2 : 3);
  });
  it("allows full waiver with zero net payments, but never full cancellation with any payment rows", async () => {
    await reverse();
    await expect(waive(100, "cancel")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.writes).toHaveLength(0);
    await expect(waive(100)).resolves.toMatchObject({ newTotal: 0, newRemaining: 0, newStatus: "paid" });
    expect(mocks.rows.debt_payments).toHaveLength(2);
  });
  it("still permits cancellation with genuinely zero payment rows", async () => {
    mocks.rows.debt_payments = []; debt().paidAmount = "0.00"; debt().remainingAmount = "100.00";
    await expect(waive(100, "cancel")).resolves.toMatchObject({ newTotal: 0, newStatus: "paid" });
  });
  it("validates historical expectations after later payment, total increase and till closure", async () => {
    await reverse(10);
    mocks.rows.debt_payments.push({ id: "later-payment", debtId: "debt-a", amount: "5.00", paymentDate: businessDate() });
    mocks.rows.debt_transactions.push({ id: "later-charge", debtId: "debt-a", type: "addition", amount: "25.00", transactionDate: businessDate() });
    Object.assign(debt(), { totalAmount: "125.00", paidAmount: "15.00", remainingAmount: "110.00" });
    mocks.rows.cash_register_sessions[1].status = "closed";
    await expect(correct()).resolves.toMatchObject({ newRemaining: 65 });
    expect(JSON.parse(negative().notes).expectedTotalAmount).toBe("100.00");
  });
  it("verifies replacement-of-replacement chains without relying on payment row order", async () => {
    const first = await reverse(10);
    await procedures.createCaller(owner).correctPayment({ ...request, paymentId: first.replacementPaymentId!, requestId: laterRequestId,
      expectedPaidAmount: "10.00", replacementAmount: 5 });
    mocks.rows.debt_payments.reverse(); resetObservation();
    await expect(correct({ requestId: "f9e4bc6a-b091-469a-9ac3-8e3832378b68" })).resolves.toMatchObject({ newRemaining: 75 });
  });
  it("rejects a reversed replacement without its parent reversal proof", async () => {
    const first = await reverse(10);
    await procedures.createCaller(owner).correctPayment({ ...request, paymentId: first.replacementPaymentId!, requestId: laterRequestId, expectedPaidAmount: "10.00" });
    mocks.rows.debt_payments = mocks.rows.debt_payments.filter(row => row.id !== first.reversalPaymentId);
    Object.assign(debt(), { paidAmount: "20.00", remainingAmount: "80.00" }); resetObservation(); await denied();
  });
  it.each(["orphan", "refund", "malformed", "zero", "wrongDebt", "duplicate", "badDate", "invoice", "unknownMethod", "wrongNegativeId", "missingOriginal"])
    ("keeps unrelated or invalid payment evidence fail-closed: %s", async kind => {
      await reverse();
      if (kind === "orphan") mutateAudit({ originalPaymentId: "missing" });
      if (kind === "refund") { negative().id = "dpay-refund-abcdefghij"; mutateAudit({ kind: "paid_excess_refund" }); }
      if (kind === "malformed") negative().notes = "not JSON";
      if (kind === "zero") negative().amount = "0.00";
      if (kind === "wrongDebt") mocks.override = { table: "debt_payments", rows: mocks.rows.debt_payments.map(row => ({ ...row, debtId: "foreign" })) };
      if (kind === "duplicate") mocks.rows.debt_payments.push({ ...negative() });
      if (kind === "badDate") negative().paymentDate = "2026-02-30";
      if (kind === "invoice") original().id = "dpay-sale-downpayment";
      if (kind === "unknownMethod") original().paymentMethod = "electronic";
      if (kind === "wrongNegativeId") negative().id = "dpay-reversal-unrelated";
      if (kind === "missingOriginal") mocks.rows.debt_payments.shift();
      await denied();
    });
  it.each([
    { version: 2 }, { kind: "refund" }, { requestHash: "0".repeat(64) }, { requestHash: "not hash" },
    { requestId: "not-uuid" }, { actorUserId: "" }, { actorUserId: "other" }, { reason: "Changed reason" },
    { originalPaymentId: "dpay-otherother" }, { originalAmount: "19.00" }, { currency: "USD" }, { direction: "payable" },
    { expectedPaidAmount: "19.00" }, { expectedTotalAmount: "99.00" }, { newPaidAmount: "1.00" },
    { newRemainingAmount: "99.00" }, { newStatus: "paid" }, { reversalId: "foreign-request" },
    { replacementPaymentId: "foreign-replacement" }, { replacementAmount: "0.00" },
    { replacementJournalEntryId: "unexpected" }, { replacementCashTransactionId: "unexpected" },
  ])("rejects corrupted reversal audit %j", async patch => { await reverse(); mutateAudit(patch); await denied(); });
  it("rejects invalid arithmetic even when the request hash is recomputed", async () => {
    await reverse(); mutateAudit({ expectedPaidAmount: "10.00", newPaidAmount: "-10.00", newRemainingAmount: "110.00" });
    rehashAudit(); await denied();
  });
  it("rejects actor reassignment even with a recomputed hash and financial actor", async () => {
    await reverse(); mutateAudit({ actorUserId: "other" }); financial().reversedBy = "other"; rehashAudit(); await denied();
  });
  it("fails closed when the profile cannot reconstruct the producer's request hash", async () => {
    await reverse(); debt().customerProfileId = "new-profile"; await denied();
  });
  it.each(["missing", "duplicateSource", "foreignStore", "sourceType", "sourceId", "id", "reason", "actor", "date", "amountIQD", "amountUSD",
    "sourceJournalEntryId", "sourceCashTransactionId", "reversalJournalEntryId", "reversalCashTransactionId"])
    ("rejects corrupted financial reversal proof: %s", async kind => {
      await reverse(); const saved = financial();
      if (kind === "missing") mocks.rows.financial_reversals = [];
      else if (kind === "duplicateSource") mocks.rows.financial_reversals.push({ ...saved, id: "duplicate" });
      else if (kind === "foreignStore") saved.storeId = "store-b";
      else if (kind === "sourceType") saved.sourceType = "sale";
      else if (kind === "sourceId") saved.sourceId = "foreign-payment";
      else if (kind === "id") saved.id = "foreign-request";
      else if (kind === "reason") saved.reason = "Changed reason";
      else if (kind === "actor") saved.reversedBy = "other";
      else if (kind === "date") saved.reversalDate = "2026-01-03";
      else if (kind === "amountIQD") saved.amountIQD = 19;
      else if (kind === "amountUSD") saved.amountUSD = "1.00";
      else saved[kind] = "foreign-evidence";
      await denied();
    });
  it.each(["sourceMissing", "reversalMissing", "duplicate", "foreignStore", "reference", "type", "date", "actor", "wrongSide", "amount", "otherCurrency", "missingId"])
    ("rejects corrupted journal receipt proof: %s", async kind => {
      await reverse(); const entry = reversalJournal();
      if (kind === "sourceMissing") mocks.rows.journal_entries.shift();
      else if (kind === "reversalMissing") mocks.rows.journal_entries = mocks.rows.journal_entries.filter(row => row !== entry);
      else if (kind === "duplicate") mocks.rows.journal_entries.push({ ...entry, id: "duplicate" });
      else if (kind === "foreignStore") entry.storeId = "store-b";
      else if (kind === "reference") entry.referenceType = "sale";
      else if (kind === "type") entry.entryType = "debt_collection";
      else if (kind === "date") entry.entryDate = "2026-01-03";
      else if (kind === "actor") entry.userId = "other";
      else if (kind === "wrongSide") { entry.debitAmountIQD = 20; entry.creditAmountIQD = 0; }
      else if (kind === "amount") entry.creditAmountIQD = 19;
      else if (kind === "otherCurrency") entry.creditAmountUSD = "1.00";
      else delete entry.id;
      await denied();
    });
  it.each(["sourceMissing", "reversalMissing", "duplicate", "foreignStore", "reference", "type", "actor", "direction", "currency", "amount", "otherCurrency", "missingSession", "foreignSession"])
    ("rejects corrupted cash receipt/session proof: %s", async kind => {
      await reverse(); const movement = reversalCash();
      if (kind === "sourceMissing") mocks.rows.cash_register_transactions.shift();
      else if (kind === "reversalMissing") mocks.rows.cash_register_transactions = mocks.rows.cash_register_transactions.filter(row => row !== movement);
      else if (kind === "duplicate") mocks.rows.cash_register_transactions.push({ ...movement, id: "duplicate" });
      else if (kind === "foreignStore") movement.storeId = "store-b";
      else if (kind === "reference") movement.referenceType = "sale";
      else if (kind === "type") movement.transactionType = "debt_collection";
      else if (kind === "actor") movement.userId = "other";
      else if (kind === "direction") movement.direction = "in";
      else if (kind === "currency") movement.currency = "USD";
      else if (kind === "amount") movement.amountIQD = 19;
      else if (kind === "otherCurrency") movement.amountUSD = "1.00";
      else if (kind === "missingSession") mocks.rows.cash_register_sessions.pop();
      else mocks.rows.cash_register_sessions[1].storeId = "store-b";
      await denied();
    });
  it.each(["missing", "amount", "method", "date", "audit", "actor", "journal", "cash", "journalLink", "cashLink"])
    ("requires complete matching replacement evidence: %s", async kind => {
      await reverse(35); const replaced = replacement();
      if (kind === "missing") mocks.rows.debt_payments = mocks.rows.debt_payments.filter(row => row !== replaced);
      else if (kind === "amount") replaced.amount = "34.00";
      else if (kind === "method") replaced.paymentMethod = "transfer";
      else if (kind === "date") replaced.paymentDate = "2026-01-03";
      else if (kind === "audit") replaced.notes = "{}";
      else if (kind === "actor") mocks.rows.journal_entries.find(row => row.referenceId === replaced.id).userId = "other";
      else if (kind === "journal") mocks.rows.journal_entries = mocks.rows.journal_entries.filter(row => row.referenceId !== replaced.id);
      else if (kind === "cash") mocks.rows.cash_register_transactions = mocks.rows.cash_register_transactions.filter(row => row.referenceId !== replaced.id);
      else if (kind === "journalLink") mutateAudit({ replacementJournalEntryId: "foreign" });
      else mutateAudit({ replacementCashTransactionId: "foreign" });
      await denied();
    });
  it("rejects any cash receipt on a corrected non-cash payment", async () => {
    original().paymentMethod = "card"; mocks.rows.cash_register_transactions = []; await reverse();
    mocks.rows.cash_register_transactions.push({ id: "unexpected", storeId: "store-a", referenceType: "debt_payment", referenceId: negative().id });
    await denied();
  });
  it.each(["netMismatch", "belowPaid", "sourceSale", "sourceRepair", "sourcePurchase"])("retains existing guard after valid reversal: %s", async kind => {
    await reverse(35);
    if (kind === "netMismatch") { debt().paidAmount = "34.00"; debt().remainingAmount = "66.00"; await denied(); }
    else if (kind === "belowPaid") {
      await expect(correct({ totalAmount: 34 })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(mocks.writes).toHaveLength(0);
    } else {
      const table = kind === "sourceSale" ? "sales" : kind === "sourceRepair" ? "external_maintenance" : "customer_purchases";
      mocks.rows[table].push({ id: "source", storeId: "store-b", [table === "customer_purchases" ? "debtId" : "linkedDebtId"]: "debt-a" });
      await denied("BAD_REQUEST");
    }
  });
  it("keeps closed current periods fail-closed and rolls back on update failure", async () => {
    await reverse(); const before = structuredClone(mocks.rows);
    mocks.period.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "closed" }));
    await expect(correct()).rejects.toMatchObject({ code: "CONFLICT" }); expect(mocks.writes).toHaveLength(0);
    mocks.period.mockResolvedValue(undefined); mocks.failUpdate = true;
    await expect(correct()).rejects.toThrow("Synthetic update failure"); expect(mocks.rows).toEqual(before);
  });
  it("preserves read-only amount-correction replay after later receipt evidence changes", async () => {
    await reverse(); const first = await correct(); resetObservation(); negative().notes = "later corrupted evidence";
    mocks.period.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "closed later" }));
    await expect(correct({ expectedTotalAmount: "100.00", expectedPaidAmount: "0.00" })).resolves.toEqual({ ...first, alreadyCorrected: true });
    expect(mocks.writes).toHaveLength(0); expect(mocks.period).not.toHaveBeenCalled();
  });
});
