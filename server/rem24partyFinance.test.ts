import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const h = vi.hoisted(() => ({ queue: new Map<string, any[][]>(), writes: [] as { table: string; row: any }[], updates: [] as any[], queries: [] as any[], events: [] as string[],
  failTable: "", party: vi.fn(), lock: vi.fn(), period: vi.fn(), till: vi.fn(), sequence: vi.fn(), attribution: vi.fn(), sql: [] as any[], denied: "", replay: null as any }));
const dialect = new MySqlDialect();
function select(): any {
  let table = "", predicate: any; const q: any = {};
  q.from = (t: any) => { table = getTableName(t); return q; }; q.where = (p: any) => { predicate = p; return q; };
  for (const key of ["orderBy", "offset", "groupBy", "limit", "for"]) q[key] = () => q;
  q.then = (resolve: any, reject: any) => {
    h.queries.push({ table, ...(predicate ? dialect.sqlToQuery(predicate) : {}) });
    let result = h.queue.get(table)?.shift();
    if (!result) result = table === "cash_register_sessions" ? [{ id: "till-a", storeId: "store-a", openingBalanceIQD: 1000000, openingBalanceUSD: "1000.00" }] :
      table === "xm_party_vouchers" ? [{ id: "voucher-a", storeId: "store-a", partyKey: "party:party-a", kind: "advance", direction: "in", currency: "IQD", amount: "100" }] : [];
    return Promise.resolve(result).then(resolve, reject);
  }; return q;
}
const tx = {
  select: () => select(),
  execute: async (query: any) => { const q = dialect.sqlToQuery(query); h.queries.push({ table: "raw", ...q }); return [h.sql.shift() ?? [], []]; },
  insert: (t: any) => ({ values: async (row: any) => { const table = getTableName(t); if (table === h.failTable) throw Error("synthetic write failure"); h.writes.push({ table, row }); } }),
  update: (t: any) => ({ set: (row: any) => ({ where: async (predicate: any) => { h.updates.push({ table: getTableName(t), row, ...dialect.sqlToQuery(predicate) }); return [{ affectedRows: 1 }]; } }) }),
};
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema"), db: { ...tx, transaction: async (fn: any) => {
  const w = h.writes.length, u = h.updates.length;
  try { return await fn(tx); } catch (e) { h.writes.splice(w); h.updates.splice(u); throw e; }
} }, queryCache: {}, CACHE_TTL: {}, metricsCollector: {} }));
vi.mock("./partyAccess", () => ({ requireParty: h.party }));
vi.mock("./permissionMiddleware", () => ({ userHasPermission: async (_user: any, key: string) => h.denied !== key,
  requirePermission: (...keys: string[]) => async ({ next }: any) => { if (keys.includes(h.denied)) throw Error("permission denied"); return next(); } }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: h.lock }));
vi.mock("./accountingPeriodGuard", async original => ({ ...await original<any>(), assertAccountingPeriodOpen: h.period }));
vi.mock("./financePostingService", () => ({ assertSalesTillOpen: h.till, reserveJournalSequence: h.sequence }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: h.attribution }));
// Receipt service is centrally tested. Assert this caller delegates to it before period/financial effects.
vi.mock("./operationReceipt", async original => ({ ...await original<any>(), withOperation: async (_tx: any, _user: any, path: string, input: any, fn: any) => {
  h.events.push(`operation:${path}:${input.requestId ?? "legacy"}`); return h.replay ?? fn();
} }));
const { partyVouchersRouter } = await import("./partyVouchers");
const { allocateAdvanceProcedure, setoffProcedure, reverseAllocationProcedure, refundAdvanceProcedure, planPartyAllocation, linkObligationProcedure } = await import("./partySettlement");
const { attachPartyObligation, partyFinanceEnabled } = await import("./partyObligation");
const { claims } = await import("./unifiedclaims");
const { router } = await import("./trpc");
const { businessDate } = await import("../shared/businessDate");
const caller = router({ allocateAdvance: allocateAdvanceProcedure, setoff: setoffProcedure, reverseAllocation: reverseAllocationProcedure, refundAdvance: refundAdvanceProcedure, linkObligation: linkObligationProcedure });
const ctx = { req: {} as any, res: {} as any, user: { userId: "owner", storeId: "store-a", role: "admin" as const, name: "Owner" } };
const base = () => ({ partyId: "party-a", requestId: "operation-0000001", effectiveDate: businessDate(), reason: "Explicit reviewed allocation", approved: true as const });
const advance = (currency = "IQD", direction = "in", remaining = "100") => ({ id: "advance-a", storeId: "store-a", partyId: "party-a", currency, direction, amount: "100", remaining, voucherId: "voucher-a" });
const debt = (id = "debt-a", direction = "receivable", currency = "IQD", remaining = "100", paid = "0") => ({ id, storeId: "store-a", customerProfileId: null, direction, currency, totalAmount: "100", remainingAmount: remaining, paidAmount: paid, status: remaining === "0" ? "paid" : "active" });
const target = (id = "debt-a", amount = "40", currency: "IQD" | "USD" = "IQD") => ({ sourceType: "debt" as const, sourceId: id, currency, amount, expectedRemaining: "100" });
function queue(table: string, ...values: any[][]) { h.queue.set(table, values); }
function evidence(side = "receivable") { return [{ incomplete: 0, side }]; }
function debtSql(side = "receivable") { h.sql.push([{ party_id: "party-a" }], evidence(side)); }
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("MILON_PARTY_FINANCE", "1"); h.queue.clear(); h.writes.length = 0; h.updates.length = 0; h.queries.length = 0; h.events.length = 0; h.sql.length = 0; h.failTable = ""; h.denied = ""; h.replay = null;
  h.party.mockResolvedValue({ storeId: "store-a", name: "Party A" }); h.lock.mockImplementation(async () => { h.events.push("lock"); });
  h.period.mockImplementation(async () => { h.events.push("period"); }); h.till.mockResolvedValue({ sessionId: "till-a" }); h.sequence.mockResolvedValue(2); h.attribution.mockResolvedValue({ employeeId: null });
});
describe("party ownership and additive read", () => {
  it("is explicit opt-in and cannot activate in production", () => { vi.stubEnv("MILON_PARTY_FINANCE", "0"); expect(partyFinanceEnabled()).toBe(false); vi.stubEnv("MILON_PARTY_FINANCE", "1"); vi.stubEnv("NODE_ENV", "production"); expect(partyFinanceEnabled()).toBe(false); vi.stubEnv("NODE_ENV", "test"); });
  it("links the exact debt ID without changing contact snapshots or cash", async () => {
    await attachPartyObligation(tx, ctx, { partyId: "party-a", debtId: "debt-a", relationship: "service_provider", sourceReference: "service-001", reason: "Reviewed owner" });
    expect(h.writes[0]).toEqual({ table: "xm_party_obligations", row: expect.objectContaining({ debtId: "debt-a", partyId: "party-a", sourceReference: "service-001", relationship: "service_provider" }) });
    expect(h.writes[1]).toMatchObject({ table: "xm_party_events", row: { action: "obligation_link", partyKey: "party:party-a" } }); expect(h.updates).toHaveLength(0);
  });
  it("rejects another store before writing", async () => { h.party.mockResolvedValue({ storeId: "store-b", name: "Same Name" }); await expect(attachPartyObligation(tx, ctx, { partyId: "party-a", debtId: "debt-a", relationship: "creditor", sourceReference: "s", reason: "review" })).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(h.writes).toHaveLength(0); });
  it("rejects conflicting customer/party ownership without matching names", async () => { h.sql.push([{ party_id: "party-other" }]); await expect(attachPartyObligation(tx, ctx, { partyId: "party-a", debtId: "debt-a", customerProfileId: "customer-a", relationship: "creditor", sourceReference: "s", reason: "review" })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("does not move an existing obligation to another party", async () => { queue("xm_party_obligations", [{ id: "link", partyId: "party-b" }]); await expect(attachPartyObligation(tx, ctx, { partyId: "party-a", debtId: "debt-a", relationship: "creditor", sourceReference: "s", reason: "review" })).rejects.toMatchObject({ code: "CONFLICT" }); });
  it("reads explicit party debt ownership even without a customer role, scoped and exact", () => {
    const scope = { storeId: "store-a", partyId: "party-a", can: { debt: true, installment: true, sale: false, maintenance: false, supplier: false, delivery: false, voucher: false } };
    const queries = claims(scope).map(q => dialect.sqlToQuery(q)); expect(queries).toHaveLength(3); expect(queries[0].sql).toContain("xm_party_obligations"); expect(queries[0].params).toContain("party-a"); expect(queries[0].sql).not.toMatch(/customer_name\s*=/); expect(queries[0].sql).toContain("foreign_owner");
    vi.stubEnv("MILON_PARTY_FINANCE", "0"); expect(claims(scope)).toEqual([]);
  });
});
describe("cash-backed party advance", () => {
  const input = () => { queue("xm_party_vouchers", []); return ({ partyKey: "party:party-a", idempotencyKey: "advance-request-00001", requestId: "advance-operation-0001", direction: "in" as const, currency: "IQD" as const, amount: "100", effectiveDate: businessDate(), description: "Customer advance approved", approved: true as const }); };
  it("posts cash and journal once plus a separate payable advance", async () => {
    const result = await partyVouchersRouter.createCaller(ctx).createAdvance(input());
    expect(result.remaining).toBe("100"); expect(h.writes.map(w => w.table)).toEqual(["cash_register_transactions", "journal_entries", "xm_party_vouchers", "xm_party_advances"]);
    expect(h.writes[2].row.kind).toBe("receipt"); expect(h.writes[3].row).toMatchObject({ direction: "in", currency: "IQD", amount: "100", remaining: "100", partyId: "party-a", voucherId: result.voucher.id });
  });
  it("permits outgoing supplier advance before any supplier claim exists", async () => {
    await partyVouchersRouter.createCaller(ctx).createAdvance({ ...input(), direction: "out", currency: "USD", amount: "0.30" });
    expect(h.writes[0].row).toMatchObject({ direction: "out", amountIQD: 0, amountUSD: "0.30" }); expect(h.writes[3].row).toMatchObject({ direction: "out", currency: "USD", remaining: "0.30" });
  });
  it("rolls back cash/journal/voucher if the advance cannot be persisted", async () => { h.failTable = "xm_party_advances"; await expect(partyVouchersRouter.createCaller(ctx).createAdvance(input())).rejects.toThrow("synthetic"); expect(h.writes).toHaveLength(0); });
  it("refuses raw customer IDs and unknown approval", async () => { await expect(partyVouchersRouter.createCaller(ctx).createAdvance({ ...input(), partyKey: "customer:customer-a" })).rejects.toMatchObject({ code: "BAD_REQUEST" }); await expect(partyVouchersRouter.createCaller(ctx).createAdvance({ ...input(), approved: false } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(h.writes).toHaveLength(0); });
  it("does not reverse an advance voucher through the independent cash route, even with feature off", async () => { vi.stubEnv("MILON_PARTY_FINANCE", "0"); queue("xm_party_vouchers", [], [{ id: "v", kind: "advance" }]); await expect(partyVouchersRouter.createCaller(ctx).reverse({ partyKey: "party:party-a", voucherId: "v", idempotencyKey: "reverse-request-001", effectiveDate: businessDate(), reason: "No independent reversal" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.writes).toHaveLength(0); });
  it("protects a retained cash-kind advance even while finance is disabled", async () => {
    vi.stubEnv("MILON_PARTY_FINANCE", "0"); h.sql.push([{ table_name: "xm_party_advances" }, { table_name: "xm_party_settlements" }]);
    queue("xm_party_vouchers", [], [{ id: "v", kind: "receipt" }]); queue("xm_party_advances", [{ id: "advance-a" }]);
    await expect(partyVouchersRouter.createCaller(ctx).reverse({ partyKey: "party:party-a", voucherId: "v", idempotencyKey: "reverse-request-001", effectiveDate: businessDate(), reason: "No independent reversal" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0);
  });
});
describe("allocation operation caller", () => {
  it("allocates to several debts atomically without cash or journal and with source evidence", async () => {
    queue("xm_party_advances", [advance()]); queue("debts", [debt()], [debt("debt-b")]); debtSql(); debtSql();
    const r = await caller.createCaller(ctx).allocateAdvance({ ...base(), advanceId: "advance-a", targets: [target(), target("debt-b", "60")] });
    expect(r).toMatchObject({ amount: "100", remaining: "0", cashEffect: "0" }); expect(h.writes.map(w => w.table)).toEqual(["xm_party_settlements", "debt_payments", "xm_party_allocation_legs", "debt_payments", "xm_party_allocation_legs"]);
    expect(h.updates.filter(u => u.table === "debts").map(u => u.row.remainingAmount)).toEqual(["60", "40"]); expect(h.writes.filter(w => w.table === "debt_payments").every(w => w.row.paymentMethod === "party_allocation")).toBe(true);
    expect(h.events.indexOf("operation:unified.allocateAdvance:operation-0000001")).toBeLessThan(h.events.indexOf("period")); expect(h.updates.every(u => u.params.includes("store-a"))).toBe(true);
  });
  it("replays through the common receipt before a now-closed period without writing", async () => { h.replay = { id: "committed", cashEffect: "0" }; h.period.mockRejectedValue(Error("closed")); expect(await caller.createCaller(ctx).allocateAdvance({ ...base(), advanceId: "advance-a", targets: [target()] })).toEqual(h.replay); expect(h.period).not.toHaveBeenCalled(); expect(h.writes).toHaveLength(0); });
  it("refuses source permission on receipt replay", async () => { h.denied = "debtsManage"; h.replay = { id: "committed" }; await expect(caller.createCaller(ctx).allocateAdvance({ ...base(), advanceId: "advance-a", targets: [target()] })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(h.writes).toHaveLength(0); });
  it("rejects a stale remaining amount before any write", async () => { queue("xm_party_advances", [advance()]); queue("debts", [debt("debt-a", "receivable", "IQD", "60", "40")]); debtSql(); await expect(caller.createCaller(ctx).allocateAdvance({ ...base(), advanceId: "advance-a", targets: [target()] })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("rejects ambiguous ownership", async () => { queue("xm_party_advances", [advance()]); queue("debts", [debt()]); h.sql.push([{ party_id: "party-b" }]); await expect(caller.createCaller(ctx).allocateAdvance({ ...base(), advanceId: "advance-a", targets: [target()] })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("rejects overlapping/incomplete claim evidence", async () => { queue("xm_party_advances", [advance()]); queue("debts", [debt()]); h.sql.push([{ party_id: "party-a" }], [{ incomplete: 1, side: "receivable" }]); await expect(caller.createCaller(ctx).allocateAdvance({ ...base(), advanceId: "advance-a", targets: [target()] })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
  it("rolls back all legs and balances when a later stage fails", async () => { queue("xm_party_advances", [advance()]); queue("debts", [debt()]); debtSql(); h.failTable = "xm_party_allocation_legs"; await expect(caller.createCaller(ctx).allocateAdvance({ ...base(), advanceId: "advance-a", targets: [target()] })).rejects.toThrow("synthetic"); expect(h.writes).toHaveLength(0); expect(h.updates).toHaveLength(0); });
  it("rejects duplicate allocation, amount overflow and currency/side mixing", () => {
    const a = { direction: "in", currency: "IQD" as const, remaining: 100n }, c = { sourceType: "debt", sourceId: "d", side: "receivable" as const, currency: "IQD" as const, remaining: 100n, amount: 60n };
    expect(() => planPartyAllocation(a, [c, c])).toThrow(); expect(() => planPartyAllocation(a, [{ ...c, amount: 101n }])).toThrow(); expect(() => planPartyAllocation(a, [{ ...c, currency: "USD" }])).toThrow(); expect(() => planPartyAllocation(a, [{ ...c, side: "payable" }])).toThrow(); expect(() => planPartyAllocation({ ...a, remaining: 20n }, [c])).toThrow();
  });
});
describe("explicit noncash offset and reversal", () => {
  it("offsets two opposite debts, preserving two original obligations and zero cash", async () => {
    queue("debts", [debt()], [debt("debt-p", "payable")]); debtSql(); debtSql("payable");
    const r = await caller.createCaller(ctx).setoff({ ...base(), receivable: target(), payable: target("debt-p") });
    expect(r.cashEffect).toBe("0"); expect(h.updates.filter(u => u.table === "debts").map(u => u.row.remainingAmount)).toEqual(["60", "60"]); expect(h.writes.filter(w => w.table === "debt_payments")).toHaveLength(2); expect(h.writes.some(w => w.table.includes("cash") || w.table.includes("journal"))).toBe(false);
  });
  it("offsets customer debt against the supplier aggregate, not purchase documents", async () => {
    queue("debts", [debt()]); queue("suppliers", [{ id: "sup-a", storeId: "store-a", balanceIQD: 100 }]); debtSql(); h.sql.push([{ source_key: "supplier:sup-a" }], [{ incomplete: 0, side: "payable", remaining: "100" }]);
    const r = await caller.createCaller(ctx).setoff({ ...base(), receivable: target(), payable: { ...target("sup-a"), sourceType: "supplier" } });
    expect(r.cashEffect).toBe("0"); expect(h.writes.find(w => w.table === "supplier_payments")?.row).toMatchObject({ amountOriginal: "40", paymentMethod: "party_allocation" }); expect(h.updates.find(u => u.table === "suppliers")?.row.balanceIQD).toBe(60);
  });
  it("reverses debt allocation with negative source evidence and restores unallocated credit, without cash", async () => {
    const source = { id: "settle-a", storeId: "store-a", partyId: "party-a", kind: "advance_allocation", currency: "IQD", amount: "40", advanceId: "advance-a" };
    queue("xm_party_settlements", [source], [source], []);
    const legs = [{ sourceType: "debt", sourceId: "debt-a", side: "receivable", amount: "40", paymentId: "payment-a" }];
    queue("xm_party_allocation_legs", legs, legs); queue("debts", [debt("debt-a", "receivable", "IQD", "60", "40")]); debtSql();
    queue("debt_payments", [{ id: "payment-a", debtId: "debt-a", amount: "40", paymentMethod: "party_allocation", notes: '{"kind":"party_allocation","settlementId":"settle-a","cashEffect":"0"}' }]); queue("xm_party_advances", [advance("IQD", "in", "60")]);
    const r = await caller.createCaller(ctx).reverseAllocation({ ...base(), settlementId: "settle-a" }); expect(r.cashEffect).toBe("0"); expect(h.updates.find(u => u.table === "xm_party_advances")?.row.remaining).toBe("100"); expect(h.writes.find(w => w.table === "debt_payments")?.row.amount).toBe("-40"); expect(h.updates.find(u => u.table === "debts")?.row).toMatchObject({ paidAmount: "0", remainingAmount: "100" });
  });
  it("reverses supplier allocation via the existing reversal ledger, never negative payment or cash", async () => {
    const source = { id: "supplier-settle", kind: "advance_allocation", currency: "IQD", amount: "40", advanceId: "advance-a" };
    const legs = [{ sourceType: "supplier", sourceId: "sup-a", side: "payable", amount: "40", paymentId: "supplier-payment-a" }];
    queue("xm_party_settlements", [source], [source], []); queue("xm_party_allocation_legs", legs, legs);
    queue("suppliers", [{ id: "sup-a", storeId: "store-a", balanceIQD: 60 }]);
    h.sql.push([{ source_key: "supplier:sup-a" }], [{ incomplete: 0, side: "payable", remaining: "60" }]);
    queue("supplier_payments", [{ id: "supplier-payment-a", storeId: "store-a", supplierId: "sup-a", cashTransactionId: null, journalEntryId: null, amountOriginal: "40", paymentMethod: "party_allocation", notes: '{"kind":"party_allocation","settlementId":"supplier-settle","cashEffect":"0"}' }]);
    queue("xm_party_advances", [advance("IQD", "out", "60")]);
    queue("xm_party_vouchers", [{ id: "voucher-a", kind: "advance", partyKey: "party:party-a", direction: "out", currency: "IQD", amount: "100" }]);
    const result = await caller.createCaller(ctx).reverseAllocation({ ...base(), settlementId: source.id });
    expect(result.cashEffect).toBe("0"); expect(h.updates.find(u => u.table === "suppliers")?.row.balanceIQD).toBe(100);
    expect(h.writes.find(w => w.table === "financial_reversals")?.row).toMatchObject({ sourceType: "supplier_payment", sourceId: "supplier-payment-a", amountIQD: 40, amountUSD: "0.00" });
    expect(h.writes.some(w => ["supplier_payments", "cash_register_transactions", "journal_entries"].includes(w.table))).toBe(false);
  });
  it("refunds only the unallocated amount with one opposite cash movement", async () => {
    queue("xm_party_advances", [advance("IQD", "in", "60")]); const r = await caller.createCaller(ctx).refundAdvance({ ...base(), advanceId: "advance-a", amount: "25" });
    expect(r.remaining).toBe("35"); expect(h.writes.filter(w => w.table === "cash_register_transactions")).toHaveLength(1); expect(h.writes[0].row).toMatchObject({ direction: "out", amountIQD: 25 }); expect(h.writes.find(w => w.table === "xm_party_vouchers")?.row.kind).toBe("payment");
    expect(h.writes.find(w => w.table === "xm_party_settlements")?.row).toMatchObject({ kind: "advance_refund", voucherId: r.voucherId, advanceId: "advance-a" });
  });
  it("refuses over-refund without cash", async () => { queue("xm_party_advances", [advance("IQD", "in", "10")]); await expect(caller.createCaller(ctx).refundAdvance({ ...base(), advanceId: "advance-a", amount: "11" })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.writes).toHaveLength(0); });
});
