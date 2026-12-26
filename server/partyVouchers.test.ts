import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const h = vi.hoisted(() => ({ queue: new Map<string, any[][]>(), writes: [] as { table: string; row: any }[], queries: [] as any[], events: [] as string[],
  failTable: "", session: { id: "till-a", storeId: "store-a", status: "open", sessionDate: "", openingBalanceIQD: 100, openingBalanceUSD: "0.30" },
  permissions: { accountingView: true, accountingManage: true },
  party: vi.fn(), lock: vi.fn(), period: vi.fn(), till: vi.fn(), sequence: vi.fn(), attribution: vi.fn(), transactions: 0 }));
const dialect = new MySqlDialect();
function select(): any {
  let table = "", predicate: any;
  const q: any = {};
  q.from = (t: any) => { table = getTableName(t); return q; }; q.where = (p: any) => { predicate = p; return q; };
  for (const key of ["orderBy", "offset", "groupBy"]) q[key] = () => q;
  q.limit = () => q; q.for = () => { h.events.push(`current:${table}`); return q; };
  q.then = (resolve: any, reject: any) => {
    h.queries.push({ table, ...(predicate ? dialect.sqlToQuery(predicate) : {}) });
    const queued = h.queue.get(table); let result: any[];
    if (queued?.length) result = queued.shift()!;
    else if (table === "cash_register_sessions") result = [h.session];
    else if (table === "user_permissions") result = [h.permissions];
    else result = [];
    return Promise.resolve(result).then(resolve, reject);
  };
  return q;
}
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: { select: () => select(), transaction: async (fn: any) => {
    h.transactions++; const start = h.writes.length;
    try { return await fn({ select: () => select(), execute: async () => [[], []], insert: (t: any) => ({ values: async (row: any) => {
      const table = getTableName(t); h.events.push(`insert:${table}`); if (table === h.failTable) throw new Error("Synthetic DB failure"); h.writes.push({ table, row });
    } }) }); } catch (e) { h.writes.splice(start); throw e; }
  } },
  queryCache: { get: async () => undefined, set: async () => {}, invalidate: async () => {} }, CACHE_TTL: { SUBSCRIPTION: 1000 }, metricsCollector: {},
}));
vi.mock("./partyAccess", () => ({ requireParty: h.party }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: h.lock }));
vi.mock("./accountingPeriodGuard", async (original) => ({ ...await original<any>(), assertAccountingPeriodOpen: h.period }));
vi.mock("./financePostingService", () => ({ assertSalesTillOpen: h.till, reserveJournalSequence: h.sequence }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: h.attribution }));
const { partyVouchersRouter, parseVoucherAmount, ledgerMinor, formatMinor, voucherRequestHash, checkVoucherEvidence } = await import("./partyVouchers");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const { businessDate } = await import("../shared/businessDate");
const ctx = { req: {} as any, res: {} as any, user: { userId: "voucher-owner", storeId: "store-a", role: "admin" as const, name: "Owner" } };
const input = () => ({ partyKey: "party:p-a", idempotencyKey: "request-key-0000001", direction: "in" as const, currency: "IQD" as const, amount: "25", effectiveDate: businessDate(), description: "Manual cash test" });
function queue(table: string, ...values: any[][]) { h.queue.set(table, values); }
function source() { return { id: "original-a", storeId: "store-a", partyKey: "party:p-a", partyName: "Test", idempotencyKey: "source-request-00001", requestHash: "a".repeat(64), kind: "receipt", reversalOf: null, direction: "in", currency: "IQD", amount: "25.00", effectiveDate: businessDate(), description: "Original", userId: "voucher-owner", sessionId: "till-a", cashTransactionId: "cash-source", journalEntryId: "journal-source", journalSequence: 1, createdAt: new Date() } as any; }
function cash(v = source()) { return { id: v.cashTransactionId, storeId: v.storeId, sessionId: v.sessionId, userId: v.userId, referenceType: "party_voucher", referenceId: v.id, currency: v.currency, direction: v.direction, amountIQD: 25, amountUSD: "0.00" }; }
function journal(v = source()) { return { id: v.journalEntryId, storeId: v.storeId, userId: v.userId, referenceType: "party_voucher", referenceId: v.id, entryDate: v.effectiveDate, sequenceNumber: v.journalSequence, debitAmountIQD: 25, creditAmountIQD: 0, debitAmountUSD: "0.00", creditAmountUSD: "0.00" }; }
beforeEach(() => {
  vi.clearAllMocks(); clearPermissionsCache(); h.queue.clear(); h.writes.length = 0; h.queries.length = 0; h.events.length = 0; h.failTable = ""; h.transactions = 0;
  h.permissions = { accountingView: true, accountingManage: true };
  h.session = { id: "till-a", storeId: "store-a", status: "open", sessionDate: businessDate(), openingBalanceIQD: 100, openingBalanceUSD: "0.30" };
  h.party.mockResolvedValue({ name: "Test", storeId: "store-a" }); h.lock.mockImplementation(async () => { h.events.push("store-lock"); });
  h.period.mockImplementation(async () => { h.events.push("period"); }); h.till.mockImplementation(async () => { h.events.push("session-lock"); return { sessionId: "till-a" }; });
  h.sequence.mockResolvedValue(2); h.attribution.mockResolvedValue({ employeeId: null });
});
describe("exact voucher money", () => {
  it.each(["", "0", "-1", "NaN", "Infinity", "1e3", "1,000", " 5", "01", "2.5", "2147483648"])("rejects unsafe IQD %s", (amount) => expect(() => parseVoucherAmount(amount, "IQD")).toThrow());
  it.each(["0", "-0.01", "1.001", "99999999999.99", "1e2", ".5"])("rejects unsafe USD %s", (amount) => expect(() => parseVoucherAmount(amount, "USD")).toThrow());
  it("supports upper boundaries and exact cents without floating point", () => {
    expect(parseVoucherAmount("2147483647", "IQD").minor).toBe(2147483647n);
    expect(parseVoucherAmount("9999999999.99", "USD").minor).toBe(999999999999n);
    expect(formatMinor(ledgerMinor("0.10", "USD") + ledgerMinor("0.20", "USD"), "USD")).toBe("0.30");
    expect(formatMinor(-1n, "USD")).toBe("-0.01"); expect(ledgerMinor("25.00", "IQD")).toBe(25n);
  });
  it("hashes canonical values and operation identity", () => {
    const i = { ...input(), currency: "USD" as const, amount: "10" };
    expect(voucherRequestHash("create", i)).toBe(voucherRequestHash("create", { ...i, amount: "10.00" }));
    expect(voucherRequestHash("create", i)).not.toBe(voucherRequestHash("create", { ...i, direction: "out" }));
  });
});
describe("atomic party voucher callers", () => {
  it("writes exactly one linked cash, journal and voucher evidence in one transaction", async () => {
    const r = await partyVouchersRouter.createCaller(ctx).create(input());
    expect(r.state).toBe("committed"); expect(h.transactions).toBe(1); expect(h.writes.map((w) => w.table)).toEqual(["cash_register_transactions", "journal_entries", "xm_party_vouchers"]);
    expect(h.writes[0].row).toMatchObject({ referenceType: "party_voucher", referenceId: r.voucher.id, direction: "in", amountIQD: 25, amountUSD: "0.00" });
    expect(h.writes[1].row).toMatchObject({ referenceType: "party_voucher", referenceId: r.voucher.id, debitAmountIQD: 25, creditAmountIQD: 0 });
    expect(h.party).toHaveBeenCalledWith(expect.anything(), ctx, input().partyKey, true);
    expect(h.events.indexOf("store-lock")).toBeLessThan(h.events.indexOf("period")); expect(h.events.indexOf("period")).toBeLessThan(h.events.indexOf("session-lock"));
  });
  it.each(["cash_register_transactions", "journal_entries", "xm_party_vouchers"])("rolls back all posting stages when %s fails and does not retry", async (table) => {
    h.failTable = table; await expect(partyVouchersRouter.createCaller(ctx).create(input())).rejects.toThrow(); expect(h.writes).toHaveLength(0); expect(h.transactions).toBe(1);
  });
  it("replays before stale date, closed period, till or balance checks", async () => {
    const i = { ...input(), effectiveDate: "2026-01-01", direction: "out" as const }; const v = { ...source(), requestHash: voucherRequestHash("create", i), idempotencyKey: i.idempotencyKey };
    queue("xm_party_vouchers", [v]); h.period.mockRejectedValue(new Error("closed")); h.till.mockRejectedValue(new Error("closed"));
    expect(await partyVouchersRouter.createCaller(ctx).create(i)).toMatchObject({ replayed: true, voucher: { id: v.id } }); expect(h.period).not.toHaveBeenCalled(); expect(h.till).not.toHaveBeenCalled(); expect(h.writes).toHaveLength(0);
  });
  it("rejects changed request reuse before posting", async () => {
    queue("xm_party_vouchers", [{ ...source(), requestHash: "different" }]); await expect(partyVouchersRouter.createCaller(ctx).create(input())).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0);
  });
  it("refuses closed till, closed period and non-today requests without cash writes", async () => {
    h.till.mockRejectedValue(new Error("closed")); await expect(partyVouchersRouter.createCaller(ctx).create(input())).rejects.toThrow(); expect(h.writes).toHaveLength(0);
    h.period.mockRejectedValue(new Error("period")); await expect(partyVouchersRouter.createCaller(ctx).create(input())).rejects.toThrow();
    await expect(partyVouchersRouter.createCaller(ctx).create({ ...input(), effectiveDate: "2026-01-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("checks outgoing balance with a current locked ledger read and keeps currencies separate", async () => {
    queue("cash_register_transactions", [{ direction: "in", amountIQD: 100000, amountUSD: "0.00" }]);
    await expect(partyVouchersRouter.createCaller(ctx).create({ ...input(), direction: "out", currency: "USD", amount: "0.31" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.events).toContain("current:cash_register_transactions"); expect(h.writes).toHaveLength(0);
    const result = await partyVouchersRouter.createCaller(ctx).create({ ...input(), direction: "out", currency: "USD", amount: "0.30" });
    expect(result.voucher.amount).toBe("0.30"); expect(h.writes[0].row.amountUSD).toBe("0.30"); expect(h.writes[0].row.amountIQD).toBe(0);
  });
  it("rejects unauthenticated, missing-store, foreign-party, legacy and unknown-purpose writes", async () => {
    await expect(partyVouchersRouter.createCaller({ ...ctx, user: null }).create(input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(partyVouchersRouter.createCaller({ ...ctx, user: { ...ctx.user, storeId: "" } }).create(input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    h.party.mockResolvedValue({ name: "Foreign", storeId: "store-b" }); await expect(partyVouchersRouter.createCaller(ctx).create(input())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(partyVouchersRouter.createCaller(ctx).create({ ...input(), partyKey: "legacy:foo" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(partyVouchersRouter.createCaller(ctx).create({ ...input(), purpose: "debt_settlement" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(h.writes).toHaveLength(0);
  });
  it.each([{ accountingView: false, accountingManage: true }, { accountingView: true, accountingManage: false }])("requires both accounting permissions for writes %j", async (permissions) => {
    h.permissions = permissions; const employee = { ...ctx, user: { ...ctx.user, role: "user" as const } };
    await expect(partyVouchersRouter.createCaller(employee).create(input())).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.writes).toHaveLength(0);
  });
  it("supports unresolved status under store lock without ledger writes", async () => {
    const c = partyVouchersRouter.createCaller(ctx); expect(await c.status({ partyKey: input().partyKey, idempotencyKey: input().idempotencyKey })).toEqual({ state: "not_found" });
    queue("xm_party_vouchers", [source()]); expect(await c.status({ partyKey: input().partyKey, idempotencyKey: input().idempotencyKey })).toMatchObject({ state: "committed" });
    expect(h.events[0]).toBe("store-lock"); expect(h.events).toContain("current:xm_party_vouchers"); expect(h.writes).toHaveLength(0);
    expect(h.queries.filter((q) => q.table === "xm_party_vouchers").every((q) => q.params.includes("store-a") && q.params.includes("party:p-a"))).toBe(true);
  });
  it("posts one audited opposite reversal, preserving source", async () => {
    const v = source(); queue("xm_party_vouchers", [], [v], []); queue("cash_register_transactions", [cash(v)], []); queue("journal_entries", [journal(v)]);
    const r = await partyVouchersRouter.createCaller(ctx).reverse({ partyKey: v.partyKey, voucherId: v.id, idempotencyKey: "reverse-request-00001", effectiveDate: businessDate(), reason: "Duplicate receipt" });
    expect(r.voucher).toMatchObject({ kind: "reversal", reversalOf: v.id, direction: "out", amount: "25" }); expect(h.writes[0].row).toMatchObject({ referenceType: "party_voucher_reversal", direction: "out" }); expect(h.writes[1].row.creditAmountIQD).toBe(25);
  });
  it("rejects reversal-of-reversal and already-reversed source", async () => {
    const i = { partyKey: "party:p-a", voucherId: "original-a", idempotencyKey: "reverse-request-00001", effectiveDate: businessDate(), reason: "Test reason" };
    queue("xm_party_vouchers", [], [{ ...source(), kind: "reversal" }]); await expect(partyVouchersRouter.createCaller(ctx).reverse(i)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    queue("xm_party_vouchers", [], [source()], [{ id: "reversed" }]); await expect(partyVouchersRouter.createCaller(ctx).reverse(i)).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0);
  });
  it("refuses inconsistent source evidence before reversing", async () => {
    queue("xm_party_vouchers", [], [source()], []); await expect(partyVouchersRouter.createCaller(ctx).reverse({ partyKey: "party:p-a", voucherId: "original-a", idempotencyKey: "reverse-request-00001", effectiveDate: businessDate(), reason: "Test reason" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0);
  });
  it("reconciles cash and journal separately and applies canonical Baghdad range/as-of", async () => {
    const v = source(); queue("xm_party_vouchers", [v]); queue("cash_register_transactions", [cash(v)]); queue("journal_entries", [journal(v)]);
    const r = await partyVouchersRouter.createCaller(ctx).reconciliation({ partyKey: v.partyKey, from: "2026-01-01", to: businessDate(), asOf: businessDate() });
    expect(r).toMatchObject({ matched: true, totals: { IQD: { voucher: "25", cash: "25", journal: "25" }, USD: { voucher: "0.00", cash: "0.00", journal: "0.00" } } });
    expect(h.queries.find((q) => q.table === "xm_party_vouchers").params).toEqual(["store-a", "party:p-a", "2026-01-01", businessDate(), businessDate()]);
    await expect(partyVouchersRouter.createCaller(ctx).history({ partyKey: v.partyKey, from: "2026-12-02", to: "2026-12-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(partyVouchersRouter.createCaller(ctx).history({ partyKey: v.partyKey, asOf: "2026-02-30" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("detects missing, duplicate and altered ledger evidence", () => {
    const v = source(); expect(checkVoucherEvidence(v, [cash(v)], [journal(v)])).toEqual([]);
    expect(checkVoucherEvidence(v, [], [])).toEqual(["missing_cash", "missing_journal"]);
    expect(checkVoucherEvidence(v, [cash(v), cash(v)], [journal(v)])).toContain("duplicate_cash");
    expect(checkVoucherEvidence(v, [{ ...cash(v), amountUSD: "0.01" }], [{ ...journal(v), creditAmountIQD: 1 }])).toEqual(["cash_mismatch", "journal_mismatch"]);
  });
});
