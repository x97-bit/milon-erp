import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>,
  staged: null as Record<string, any[]> | null,
  select: vi.fn(), insert: vi.fn(), update: vi.fn(), transaction: vi.fn(),
  period: vi.fn(), cash: vi.fn(), journal: vi.fn(),
  reads: [] as Array<{ table: string; condition: any; locked: boolean }>,
  writes: [] as Array<{ table: string; kind: string; data: any; condition?: any }>,
  failUpdate: false,
  childOverride: null as null | { table: string; rows: any[] },
}));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("drizzle-orm", async importOriginal => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    eq: (column: any, value: any) => ({ column, value }),
    and: (...conditions: any[]) => ({ conditions }),
  };
});
vi.mock("./db", async () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: mocks.transaction },
  schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: mocks.period }));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal }));

// Actual router, tRPC validation, permissions middleware, schemas and BigInt helper.
const { debtRouter } = await import("./debtRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const { manualDebtCorrectionTransactionId } = await import("./debtAmountCorrection");
const { manualDebtIncreaseTransactionId } = await import("./debtAccountLedger");
const { getTableName } = await import("drizzle-orm");
const { businessDate } = await import("../shared/businessDate");
const { customerPurchaseDebtNote } = await import("../shared/customerPurchase");

const owner = { req: {} as any, res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "Owner" } };
const correction = {
  totalAmount: 80, expectedTotalAmount: 100, expectedPaidAmount: 20,
  reason: "Correct entry error", requestId: "d9e4bc6a-b091-469a-9ac3-8e3832378b68",
};
const input = (patch: Partial<typeof correction> = {}, metadata: Record<string, unknown> = {}) => ({
  id: "debt-a", ...metadata, amountCorrection: { ...correction, ...patch },
});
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
    const name = getTableName(table);
    mocks.reads.push({ table: name, condition, locked });
    let rows = state()[name] || [];
    if (mocks.childOverride?.table === name) rows = mocks.childOverride.rows;
    else rows = rows.filter(row => matches(table, row, condition));
    return Promise.resolve(structuredClone(limit === undefined ? rows : rows.slice(0, limit)));
  };
  const chain: any = {
    from: (value: any) => { table = value; return chain; },
    where: (value: any) => { condition = value; return chain; },
    limit: (value: number) => { limit = value; return chain; },
    orderBy: () => chain,
    for: (mode: string) => { expect(mode).toBe("update"); return read(true); },
    then: (resolve: any, reject: any) => read(false).then(resolve, reject),
  };
  return chain;
}
const tx = { select: mocks.select, insert: mocks.insert, update: mocks.update };

beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache();
  mocks.rows = {
    debts: [{ id: "debt-a", storeId: "store-a", userId: "owner-a", customerName: "Customer",
      customerPhone: "07700000000", description: "Original", notes: null,
      direction: "receivable", currency: "IQD", status: "active", dueDate: null,
      totalAmount: "100.00", paidAmount: "20.00", remainingAmount: "80.00", legacyOpeningTotalAmount: null }],
    debt_transactions: [{ id: "opening", debtId: "debt-a", type: "purchase", amount: "100.00",
      transactionDate: "2026-01-01", description: "Opening", notes: null, saleId: null, externalMaintenanceId: null }],
    debt_payments: [{ id: "payment", debtId: "debt-a", amount: "20.00", paymentDate: "2026-01-02" }],
    sales: [], external_maintenance: [], customer_purchases: [], user_permissions: [],
  };
  mocks.staged = null; mocks.reads.length = 0; mocks.writes.length = 0;
  mocks.failUpdate = false; mocks.childOverride = null;
  mocks.select.mockImplementation(selectChain);
  mocks.insert.mockImplementation((table: any) => ({ values: async (data: any) => {
    const name = getTableName(table);
    mocks.writes.push({ table: name, kind: "insert", data });
    if (state()[name].some(row => row.id === data.id)) throw new Error("Duplicate ID");
    state()[name].push(structuredClone(data));
  } }));
  mocks.update.mockImplementation((table: any) => ({ set: (data: any) => ({ where: async (condition: any) => {
    const name = getTableName(table);
    mocks.writes.push({ table: name, kind: "update", data, condition });
    if (mocks.failUpdate) throw new Error("Synthetic balance update failure");
    state()[name] = state()[name].map(row => matches(table, row, condition) ? { ...row, ...data } : row);
  } }) }));
  mocks.transaction.mockImplementation(async (callback: any) => {
    mocks.staged = structuredClone(mocks.rows);
    try { const result = await callback(tx); mocks.rows = mocks.staged!; return result; }
    finally { mocks.staged = null; }
  });
  mocks.period.mockResolvedValue(undefined);
});

function noWrites() { expect(mocks.writes).toHaveLength(0); }

describe("debts.update manual total correction caller", () => {
  it("appends a signed current-date correction and atomically updates sanitized metadata/balance only", async () => {
    const original = structuredClone(mocks.rows.debt_transactions[0]);
    await expect(debtRouter.createCaller(owner).update(input({}, {
      customerName: "<b>Private customer</b>", customerPhone: "Private phone", description: "Private description",
      notes: "Private note", dueDate: "2026-01-01",
    }) as any)).resolves.toMatchObject({ success: true, alreadyCorrected: false, newTotal: 80, newRemaining: 60, newStatus: "overdue" });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.period).toHaveBeenCalledWith({ storeId: "store-a", effectiveDate: businessDate(), executor: tx });
    expect(mocks.rows.debt_transactions[0]).toEqual(original);
    const movement = mocks.rows.debt_transactions[1];
    expect(movement).toMatchObject({ type: "manual_correction", amount: "-20.00", transactionDate: businessDate(), saleId: null, externalMaintenanceId: null });
    expect(movement.id.length).toBeLessThanOrEqual(64);
    expect(movement.type.length).toBeLessThanOrEqual(30);
    const audit = JSON.parse(movement.notes);
    expect(audit).toMatchObject({ oldTotal: "100.00", newTotal: "80.00", paid: "20.00", currency: "IQD", direction: "receivable", actorUserId: "owner-a", reason: correction.reason, requestId: correction.requestId });
    expect(audit.requestHash).toMatch(/^[a-f0-9]{64}$/);
    expect(movement.notes).not.toContain("Private");
    expect(audit.metadataFields).toEqual(["customerName", "customerPhone", "description", "dueDate", "notes"]);
    expect(debt()).toMatchObject({ totalAmount: "80.00", remainingAmount: "60.00", paidAmount: "20.00", currency: "IQD", direction: "receivable", status: "overdue", customerName: "Private customer" });
    const update = mocks.writes.find(write => write.kind === "update")!;
    expect(update.data).not.toHaveProperty("paidAmount");
    expect(update.data).not.toHaveProperty("currency");
    expect(update.data).not.toHaveProperty("direction");
    expect(update.data).not.toHaveProperty("legacyOpeningTotalAmount");
    // The debt row lock (taken by every debt writer) serialises; its own movements
    // are locked too. Unindexed payment/source-link evidence is read without
    // FOR UPDATE so a correction never gap-locks other debts, sales or repairs.
    const unlocked = new Set(["debt_payments", "sales", "external_maintenance", "customer_purchases"]);
    expect(mocks.reads.length).toBeGreaterThan(0);
    for (const read of mocks.reads) expect(read.locked, read.table).toBe(!unlocked.has(read.table));
    expect(mocks.reads.filter(read => read.table === "debts").every(read => read.locked)).toBe(true);
    expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("keeps ordinary metadata edits available without period or financial evidence", async () => {
    debt().totalAmount = "malformed"; debt().status = "unsupported";
    mocks.rows.debt_transactions = []; mocks.rows.debt_payments = [];
    mocks.period.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "closed" }));
    await expect(debtRouter.createCaller(owner).update({ id: "debt-a", notes: "Updated" })).resolves.toEqual({ success: true });
    expect(mocks.period).not.toHaveBeenCalled();
    expect(mocks.reads).toHaveLength(1); expect(mocks.reads[0].locked).toBe(true);
    expect(debt()).toMatchObject({ notes: "Updated", totalAmount: "malformed" });
  });

  it.each([false, true])("rejects missing/foreign debt for metadata and correction (foreign=%s)", async foreign => {
    if (foreign) debt().storeId = "store-b"; else mocks.rows.debts = [];
    await expect(debtRouter.createCaller(owner).update({ id: "debt-a", notes: "No" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(debtRouter.createCaller(owner).update(input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.reads.every(read => read.table === "debts")).toBe(true); noWrites();
  });

  it("enforces the real debtsManage middleware before entering a transaction", async () => {
    const employee = { ...owner, user: { ...owner.user, userId: "employee", role: "user" as const } };
    mocks.rows.user_permissions = [{ userId: "employee", debtsView: 1, debtsManage: 0 }];
    await expect(debtRouter.createCaller(employee).update(input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.transaction).not.toHaveBeenCalled(); noWrites();
    clearPermissionsCache(); mocks.rows.user_permissions[0].debtsManage = 1;
    await expect(debtRouter.createCaller(employee).update(input())).resolves.toMatchObject({ success: true });
  });

  it.each(["totalAmount", "paidAmount", "currency", "direction"])("keeps direct %s forbidden", async field => {
    await expect(debtRouter.createCaller(owner).update({ id: "debt-a", [field]: 40 } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).not.toHaveBeenCalled(); noWrites();
  });

  it.each([
    { totalAmount: 0 }, { totalAmount: -1 }, { totalAmount: 1.001 }, { totalAmount: Number.NaN },
    { totalAmount: Number.POSITIVE_INFINITY }, { totalAmount: 1_000_000_000_000 },
    { expectedTotalAmount: 0 }, { expectedPaidAmount: -1 }, { expectedPaidAmount: 0.001 },
    { requestId: "not-uuid" }, { reason: "   " }, { reason: "<script>abc</script>" },
    { reason: "x".repeat(501) }, { totalAmount: 10, unknownField: 2 },
  ])("rejects malformed input %j before transaction", async patch => {
    await expect(debtRouter.createCaller(owner).update(input(patch as any))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).not.toHaveBeenCalled(); noWrites();
  });

  it.each(["saleId", "externalMaintenanceId", "customerPurchase"])("rejects movement source evidence: %s", async source => {
    const movement = mocks.rows.debt_transactions[0];
    if (source === "customerPurchase") movement.notes = customerPurchaseDebtNote("cpur-source");
    else movement[source] = "source-id";
    await expect(debtRouter.createCaller(owner).update(input())).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("المصدر") });
    noWrites();
  });

  it.each(["sales", "external_maintenance", "customer_purchases"])("rejects reverse source links even without movement source evidence: %s", async table => {
    mocks.rows[table] = [{ id: "source-id", storeId: "store-b", [table === "customer_purchases" ? "debtId" : "linkedDebtId"]: "debt-a" }];
    await expect(debtRouter.createCaller(owner).update(input())).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });

  it("rejects a source marker on the parent debt", async () => {
    debt().notes = customerPurchaseDebtNote("cpur-source");
    await expect(debtRouter.createCaller(owner).update(input())).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
  });

  it("explicitly refuses an unmarked legacy debt with no movements rather than inventing evidence", async () => {
    mocks.rows.debt_transactions = [];
    await expect(debtRouter.createCaller(owner).update(input())).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("افتتاحي") }); noWrites();
  });

  it.each([false, true])("accepts a recorded legacy opening plus provable movements (hasMovements=%s)", async hasMovements => {
    debt().legacyOpeningTotalAmount = hasMovements ? "75.00" : "100.00";
    mocks.rows.debt_transactions = hasMovements ? [{ ...mocks.rows.debt_transactions[0], amount: "25.00" }] : [];
    await expect(debtRouter.createCaller(owner).update(input())).resolves.toMatchObject({ newTotal: 80 });
    expect(debt().legacyOpeningTotalAmount).toBe(hasMovements ? "75.00" : "100.00");
  });

  it("accepts signed manual adjustment evidence plus a recorded opening without rewriting history", async () => {
    debt().legacyOpeningTotalAmount = "125.00";
    mocks.rows.debt_transactions[0].type = "adjustment";
    mocks.rows.debt_transactions[0].amount = "-25.00";
    await expect(debtRouter.createCaller(owner).update(input())).resolves.toMatchObject({ newTotal: 80 });
    expect(mocks.rows.debt_transactions[0].amount).toBe("-25.00");
    expect(debt().legacyOpeningTotalAmount).toBe("125.00");
  });

  it("retains an audit movement for an explicit same-total correction", async () => {
    await expect(debtRouter.createCaller(owner).update(input({ totalAmount: 100 }))).resolves.toMatchObject({ newTotal: 100, newRemaining: 80 });
    expect(mocks.rows.debt_transactions[1].amount).toBe("0.00");
  });

  it.each([
    ["totalAmount", "bad"], ["paidAmount", "bad"], ["remainingAmount", "bad"],
    ["remainingAmount", "79.00"], ["paidAmount", "-1.00"], ["legacyOpeningTotalAmount", "bad"],
    ["legacyOpeningTotalAmount", "-1.00"], ["currency", "EUR"], ["direction", "unknown"],
    ["status", "cancelled"], ["status", "paid"],
  ])("rejects malformed/inconsistent debt %s=%s", async (field, value) => {
    debt()[field] = value;
    await expect(debtRouter.createCaller(owner).update(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it.each(["movementMismatch", "malformedMovement", "unknownType", "invalidMovementDate", "missingMovementId", "duplicateMovement", "missingPayments", "paymentMismatch", "negativePayment", "invalidPaymentDate", "duplicatePayment", "orphanMovement", "orphanPayment"])("rejects invalid ledger proof: %s", async kind => {
    const movement = mocks.rows.debt_transactions[0], payment = mocks.rows.debt_payments[0];
    if (kind === "movementMismatch") movement.amount = "99.00";
    if (kind === "malformedMovement") movement.amount = "1.001";
    if (kind === "unknownType") movement.type = "payment";
    if (kind === "invalidMovementDate") movement.transactionDate = "2026-02-30";
    if (kind === "missingMovementId") delete movement.id;
    if (kind === "duplicateMovement") mocks.rows.debt_transactions.push({ ...movement });
    if (kind === "missingPayments") mocks.rows.debt_payments = [];
    if (kind === "paymentMismatch") payment.amount = "19.00";
    if (kind === "negativePayment") payment.amount = "-20.00";
    if (kind === "invalidPaymentDate") payment.paymentDate = "2026-02-30";
    if (kind === "duplicatePayment") mocks.rows.debt_payments.push({ ...payment });
    if (kind === "orphanMovement") mocks.childOverride = { table: "debt_transactions", rows: [{ ...movement, debtId: "foreign" }] };
    if (kind === "orphanPayment") mocks.childOverride = { table: "debt_payments", rows: [{ ...payment, debtId: "foreign" }] };
    await expect(debtRouter.createCaller(owner).update(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it.each([{ expectedTotalAmount: 99 }, { expectedPaidAmount: 19 }])("detects a stale expected balance %j", async patch => {
    await expect(debtRouter.createCaller(owner).update(input(patch))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it.each(["addition", "payment"])("rejects a previously loaded balance after an intervening %s", async movement => {
    if (movement === "addition") {
      await debtRouter.createCaller(owner).addTransaction({ debtId: "debt-a", amount: 5, transactionDate: businessDate() });
    } else {
      debt().paidAmount = "25.00"; debt().remainingAmount = "75.00";
      mocks.rows.debt_payments.push({ id: "later-payment", debtId: "debt-a", amount: "5.00", paymentDate: businessDate() });
    }
    mocks.writes.length = 0;
    await expect(debtRouter.createCaller(owner).update(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it("rejects a target below paid and allows equality without changing payments", async () => {
    await expect(debtRouter.createCaller(owner).update(input({ totalAmount: 19.99 }))).rejects.toMatchObject({ code: "BAD_REQUEST" }); noWrites();
    await expect(debtRouter.createCaller(owner).update(input({ totalAmount: 20 }))).resolves.toMatchObject({ newRemaining: 0, newStatus: "paid" });
    expect(debt()).toMatchObject({ paidAmount: "20.00", remainingAmount: "0.00", status: "paid" });
    expect(mocks.rows.debt_payments).toHaveLength(1);
  });

  it("reactivates a paid payable USD debt with exact cents and preserves direction/currency", async () => {
    Object.assign(debt(), { direction: "payable", currency: "USD", paidAmount: "100.00", remainingAmount: "0.00", status: "paid" });
    mocks.rows.debt_payments[0].amount = "100.00";
    await expect(debtRouter.createCaller(owner).update(input({ totalAmount: 100.01, expectedPaidAmount: 100 }))).resolves.toMatchObject({ newRemaining: 0.01, newStatus: "active" });
    expect(mocks.rows.debt_transactions[1].amount).toBe("0.01");
    expect(debt()).toMatchObject({ direction: "payable", currency: "USD", paidAmount: "100.00" });
  });

  it("accepts decimal(14,2) maximum without floating-point rounding in the movement", async () => {
    // Batch 4 / DEB-04: cents are only legitimate on USD, so the fixture is a USD debt.
    debt().currency = "USD";
    await expect(debtRouter.createCaller(owner).update(input({ totalAmount: 999999999999.99 }))).resolves.toMatchObject({ success: true });
    expect(debt().totalAmount).toBe("999999999999.99");
    expect(mocks.rows.debt_transactions[1].amount).toBe("999999999899.99");
  });

  it("replays identical payload read-only after later additions/payments/corrections and metadata changes", async () => {
    const caller = debtRouter.createCaller(owner);
    const first = await caller.update(input({}, { notes: "Original requested metadata" }) as any);
    await caller.addTransaction({ debtId: "debt-a", amount: 5, transactionDate: businessDate() });
    debt().paidAmount = "25.00"; debt().remainingAmount = "60.00";
    mocks.rows.debt_payments.push({ id: "later-payment", debtId: "debt-a", amount: "5.00", paymentDate: businessDate() });
    await caller.update(input({ totalAmount: 90, expectedTotalAmount: 85, expectedPaidAmount: 25,
      requestId: "e9e4bc6a-b091-469a-9ac3-8e3832378b68" }));
    await caller.update({ id: "debt-a", notes: "Later metadata" });
    const snapshot = structuredClone(mocks.rows);
    mocks.writes.length = 0; mocks.period.mockClear();
    mocks.period.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "Period closed later" }));
    const replay = await caller.update(input({}, { notes: "Original requested metadata" }) as any);
    expect(replay).toMatchObject({ ...first, alreadyCorrected: true });
    expect(mocks.rows).toEqual(snapshot); noWrites(); expect(mocks.period).not.toHaveBeenCalled();
  });

  it.each(["total", "expectedPaid", "reason", "metadata"])("rejects changed payload reusing a correction key: %s", async kind => {
    const caller = debtRouter.createCaller(owner);
    await caller.update(input({}, { notes: "Same" }) as any);
    mocks.writes.length = 0;
    const patch = kind === "total" ? { totalAmount: 81 } : kind === "expectedPaid" ? { expectedPaidAmount: 21 }
      : kind === "reason" ? { reason: "Different explanation" } : {};
    await expect(caller.update(input(patch, { notes: kind === "metadata" ? "Changed" : "Same" }) as any)).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it("uses distinct correction/increase namespaces and normalizes UUID casing", () => {
    const id = manualDebtCorrectionTransactionId("store-a", "debt-a", correction.requestId);
    expect(id).not.toBe(manualDebtIncreaseTransactionId("store-a", "debt-a", correction.requestId));
    expect(id).toBe(manualDebtCorrectionTransactionId("store-a", "debt-a", correction.requestId.toUpperCase()));
  });

  it("rejects a corrupted existing request audit instead of acknowledging replay", async () => {
    const caller = debtRouter.createCaller(owner);
    await caller.update(input()); mocks.rows.debt_transactions[1].notes = "invalid JSON"; mocks.writes.length = 0;
    await expect(caller.update(input())).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it.each(["missing", "mismatchedAmount", "badStatus"])("rejects malformed prior correction proof for a fresh request: %s", async kind => {
    const caller = debtRouter.createCaller(owner);
    await caller.update(input());
    const movement = mocks.rows.debt_transactions[1];
    if (kind === "missing") movement.notes = null;
    else {
      const audit = JSON.parse(movement.notes);
      if (kind === "mismatchedAmount") audit.oldTotal = "99.00";
      else audit.newStatus = "cancelled";
      movement.notes = JSON.stringify(audit);
    }
    mocks.writes.length = 0;
    await expect(caller.update(input({ totalAmount: 90, expectedTotalAmount: 80,
      requestId: "e9e4bc6a-b091-469a-9ac3-8e3832378b68" }))).rejects.toMatchObject({ code: "CONFLICT" }); noWrites();
  });

  it("returns an identical replay regardless of metadata JSON key order and UUID case", async () => {
    const caller = debtRouter.createCaller(owner);
    await caller.update(input({}, { description: "Same", notes: "Same" }) as any);
    mocks.writes.length = 0;
    await expect(caller.update(input({ requestId: correction.requestId.toUpperCase() }, {
      notes: "Same", description: "Same",
    }) as any)).resolves.toMatchObject({ alreadyCorrected: true }); noWrites();
  });

  it("blocks today's closed period without backdating or touching metadata", async () => {
    mocks.period.mockRejectedValue(new TRPCError({ code: "CONFLICT", message: "Period closed" }));
    const before = structuredClone(mocks.rows);
    await expect(debtRouter.createCaller(owner).update(input({}, { notes: "Not applied" }) as any)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.period).toHaveBeenCalledWith({ storeId: "store-a", effectiveDate: businessDate(), executor: tx });
    expect(mocks.rows).toEqual(before); noWrites();
  });

  it("rolls back movement/audit/metadata on balance failure, then permits a safe retry", async () => {
    const before = structuredClone(mocks.rows); mocks.failUpdate = true;
    await expect(debtRouter.createCaller(owner).update(input({}, { notes: "New metadata" }) as any)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(mocks.rows).toEqual(before); expect(mocks.writes[0].kind).toBe("insert");
    mocks.failUpdate = false;
    await expect(debtRouter.createCaller(owner).update(input({}, { notes: "New metadata" }) as any)).resolves.toMatchObject({ alreadyCorrected: false });
    expect(mocks.rows.debt_transactions).toHaveLength(2); expect(debt().notes).toBe("New metadata");
  });
});
