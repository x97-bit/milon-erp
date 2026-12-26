import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";

const lab = vi.hoisted(() => ({ rows: new Map<string, any[]>(), writes: [] as any[], locks: [] as string[], cash: vi.fn(), journal: vi.fn(), period: vi.fn(), event: vi.fn(), tx: null as any }));
vi.mock("drizzle-orm", async importOriginal => {
  const original: any = await importOriginal();
  const value = (column: any, row: any) => row[column?.name] ?? row[Object.keys(row).find(key => key === column?.__key) || ""];
  const key = (column: any) => column?.__key || column?.name;
  // Drizzle columns expose DB names; fixture objects use JS names. Map via table.
  const read = (column: any, row: any) => {
    if (typeof column === "string") return column;
    const table = column?.table;
    const jsKey = table && Object.keys(table).find(k => table[k] === column);
    return jsKey ? row[jsKey] : value(column, row);
  };
  return { ...original,
    eq: (a: any, b: any) => (row: any) => read(a, row) === b,
    ne: (a: any, b: any) => (row: any) => read(a, row) !== b,
    inArray: (a: any, b: any[]) => (row: any) => b.includes(read(a, row)),
    and: (...conditions: any[]) => (row: any) => conditions.filter(Boolean).every(c => c(row)),
    or: (...conditions: any[]) => (row: any) => conditions.filter(Boolean).some(c => c(row)),
    isNull: (a: any) => (row: any) => read(a, row) == null,
    like: (a: any, b: string) => (row: any) => String(read(a, row) || "").startsWith(b.replace(/%$/, "")),
    gte: (a: any, b: any) => (row: any) => read(a, row) >= b,
    lte: (a: any, b: any) => (row: any) => read(a, row) <= b,
  };
});
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const name = (table: any) => getTableName(table);
  const tableRows = (table: any) => lab.rows.get(name(table)) || [];
  const chain = () => {
    let table: any, predicate = (_: any) => true, limit = Infinity;
    const result = () => tableRows(table).filter(predicate).slice(0, limit).map(row => ({ ...row }));
    const c: any = { from(t: any) { table = t; return c; }, where(p: any) { predicate = p; return c; }, limit(n: number) { limit = n; return c; }, orderBy() { return c; }, for(mode: string) { lab.locks.push(name(table)); return c; }, then(resolve: any, reject: any) { return Promise.resolve(result()).then(resolve, reject); } };
    return c;
  };
  const tx: any = {
    select: chain,
    insert(table: any) { return { values(input: any) {
      const execute = (duplicate: boolean) => {
        const rows = tableRows(table);
        const conflict = rows.find(row => name(table) === "xm_operation_receipts" ? row.storeId === input.storeId && row.kind === input.kind && row.requestId === input.requestId : row.id === input.id);
        if (!conflict) { rows.push({ result: null, ...input }); lab.rows.set(name(table), rows); lab.writes.push({ table: name(table), insert: { ...input } }); }
        else if (!duplicate) throw new Error("duplicate fixture key");
        return [{}];
      };
      return { then(resolve: any, reject: any) { return Promise.resolve().then(() => execute(false)).then(resolve, reject); }, onDuplicateKeyUpdate() { return Promise.resolve().then(() => execute(true)); } };
    } }; },
    update(table: any) { return { set(changes: any) { return { where(predicate: any) { let affectedRows = 0; for (const row of tableRows(table).filter(predicate)) { Object.assign(row, changes); affectedRows++; } lab.writes.push({ table: name(table), set: { ...changes } }); return Promise.resolve([{ affectedRows }]); } }; } }; },
  };
  lab.tx = tx;
  const db: any = { ...tx, async transaction(callback: any) {
    const snapshot = structuredClone([...lab.rows.entries()]); const before = lab.writes.length;
    try { return await callback(tx); } catch (error) { lab.rows = new Map(snapshot); lab.writes.splice(before); throw error; }
  } };
  return { db, schema, queryCache: { get: async () => undefined, set: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60000 } };
});
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => { lab.locks.push("store-finance"); } }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: lab.period }));
vi.mock("./financePostingService", () => ({ addCashTransaction: lab.cash, addJournalEntry: lab.journal }));
vi.mock("./maintenanceWorkflow", () => ({ appendMaintenanceEvent: lab.event }));
vi.mock("./maintenanceProfile", () => ({ lockRepairIdentity: vi.fn() }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: async ({ userId }: any) => ({ userId, employeeId: "employee-a" }) }));
vi.mock("./warrantySequence", () => ({ reserveWarrantyNumbers: async () => ["WR-2026-0001"] }));

const { warrantyRouter } = await import("./warrantyRouter");
const { calculateWarrantyClaimCost } = await import("./warrantyCost");
const { assertWarrantyCoverageAllowsClaim } = await import("./warrantyCoverage");
const { calculateWarrantyRefundEligibility, applyWarrantyRefundCap } = await import("./warrantyRefund");
const ctx: any = { req: {}, res: {}, user: { userId: "owner-a", storeId: "store-a", role: "store_admin", name: "مالك" } };
const caller = () => warrantyRouter.createCaller(ctx);
function put(table: string, ...rows: any[]) { lab.rows.set(table, rows); }
function row(table: string, id: string) { return lab.rows.get(table)?.find(r => r.id === id); }
function fixture() {
  put("stores", { id: "store-a" });
  put("sales", { id: "sale-a", storeId: "store-a", status: "posted", saleType: "cash", paymentMethod: "cash", totalPriceDinar: 75000, totalPriceUSD: 0, discountAmount: 25000 });
  put("sale_items", { id: "item-a", saleId: "sale-a", storeId: "store-a", priceDinar: 100000, quantity: 1, returnedQuantity: 0, status: "sold" });
  put("warranties", { id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: "item-a", status: "active", startDate: "2026-01-01", endDate: "2027-01-01", customerName: "عميل", warrantyNumber: "WR-1", deviceName: "هاتف" });
  put("warranty_claims", { id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", claimNumber: "CL-1", decision: "approved", status: "in_progress", maintenanceId: "repair-a", refundAmount: 0, claimDate: "2026-11-01" });
  put("external_maintenance", { id: "repair-a", storeId: "store-a", status: "cancelled", partsCost: 20000, laborCost: 15000 });
  put("cash_register_transactions", { id: "cash-sale", storeId: "store-a", referenceType: "sale", referenceId: "sale-a", direction: "in", amountIQD: 75000, amountUSD: 0 });
}
const refund = (amount = 75000, extra = {}) => ({ id: "claim-a", resolution: "refunded" as const, resolutionNotes: "تعذر الإصلاح", resolutionEvidence: "إقرار موقع", refundAmount: amount, refundPaymentMethod: "cash" as const, ...extra });
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-24T10:00:00Z"));
  vi.clearAllMocks(); lab.rows = new Map(); lab.writes.length = 0; lab.locks.length = 0;
  lab.period.mockResolvedValue(undefined); lab.cash.mockResolvedValue({ id: "cash-a" }); lab.journal.mockResolvedValue({ id: "journal-a" }); lab.event.mockResolvedValue(undefined);
  delete process.env.MILON_WARRANTY_COVERAGE_ENABLED; delete process.env.MILON_CUSTOMER_DIRECTORY_ENABLED;
  fixture();
});
afterEach(() => { vi.useRealTimers(); delete process.env.MILON_WARRANTY_COVERAGE_ENABLED; });

describe("rem24 warranty net reimbursement and receipt", () => {
  it("rejects 100000 for an actual discounted 75000 sale before cash or journal", async () => {
    await expect(caller().resolveClaim(refund(100000))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(lab.cash).not.toHaveBeenCalled(); expect(lab.journal).not.toHaveBeenCalled(); expect(lab.writes).toEqual([]);
    expect(lab.locks).toContain("sales");
  });
  it("pays exactly 75000 and identical keyed retries return the original DTO even after period closes", async () => {
    const input = refund(75000, { requestId: "warranty-refund-0001" });
    const first = await caller().resolveClaim(input);
    lab.period.mockRejectedValue(new Error("closed"));
    const again = await caller().resolveClaim(input);
    expect(again).toEqual(first); expect(first).toMatchObject({ refundAmount: 75000, costDinar: 75000, cashTransactionId: "cash-a", journalEntryId: "journal-a" });
    expect(lab.cash).toHaveBeenCalledTimes(1); expect(lab.journal).toHaveBeenCalledTimes(1); expect(lab.period).toHaveBeenCalledTimes(1);
    expect(lab.cash).toHaveBeenCalledWith(expect.objectContaining({ amountIQD: 75000, executor: lab.tx }));
  });
  it("rejects reused receipt key with changed amount or actor", async () => {
    await caller().resolveClaim(refund(70000, { requestId: "warranty-refund-0002" }));
    await expect(caller().resolveClaim(refund(60000, { requestId: "warranty-refund-0002" }))).rejects.toMatchObject({ code: "CONFLICT" });
    const other = warrantyRouter.createCaller({ ...ctx, user: { ...ctx.user, userId: "another-owner" } });
    await expect(other.resolveClaim(refund(70000, { requestId: "warranty-refund-0002" }))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(lab.cash).toHaveBeenCalledTimes(1);
  });
  it("keeps electronic refunds off the cash register", async () => {
    await caller().resolveClaim(refund(75000, { refundPaymentMethod: "electronic", refundReference: "RF-12" }));
    expect(lab.cash).not.toHaveBeenCalled(); expect(lab.journal).toHaveBeenCalledWith(expect.objectContaining({ creditAmountIQD: 75000 }));
  });
  it("deducts prior refunds across all warranties for the same invoice", async () => {
    lab.rows.get("warranties")!.push({ ...row("warranties", "warranty-a"), id: "warranty-b" });
    lab.rows.get("warranty_claims")!.push({ id: "claim-b", warrantyId: "warranty-b", storeId: "store-a", status: "resolved", resolution: "refunded", refundAmount: 25000 });
    await expect(caller().resolveClaim(refund(50001))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().resolveClaim(refund(50000))).resolves.toMatchObject({ refundAmount: 50000 });
  });
  it("deducts normal partial returns and the correct proportional item discount", async () => {
    row("sale_items", "item-a").quantity = 2; row("sale_items", "item-a").priceDinar = 50000; row("sale_items", "item-a").returnedQuantity = 1;
    put("returns", { id: "ret-a", storeId: "store-a", saleId: "sale-a", saleItemId: "item-a", status: "completed", quantity: 1, refundAmountDinar: 37500 });
    lab.rows.get("cash_register_transactions")!.push({ id: "cash-ret", storeId: "store-a", referenceType: "return", referenceId: "ret-a", direction: "out", amountIQD: 37500 });
    await expect(caller().resolveClaim(refund(37501))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().resolveClaim(refund(37500))).resolves.toMatchObject({ refundAmount: 37500 });
  });
  it("allocates discount over multiple invoice items without stealing another item's share", async () => {
    row("sales", "sale-a").totalPriceDinar = 150000; row("sales", "sale-a").discountAmount = 50000;
    lab.rows.get("sale_items")!.push({ ...row("sale_items", "item-a"), id: "item-b" });
    row("cash_register_transactions", "cash-sale").amountIQD = 150000;
    await expect(caller().resolveClaim(refund(75001))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().resolveClaim(refund(75000))).resolves.toMatchObject({ refundAmount: 75000 });
  });
  it.each(["voided", "draft"])("rejects a %s sale", async status => {
    row("sales", "sale-a").status = status;
    await expect(caller().resolveClaim(refund())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(lab.cash).not.toHaveBeenCalled();
  });
  it("rejects a missing or insufficient actual receipt", async () => {
    row("cash_register_transactions", "cash-sale").amountIQD = 70000;
    await expect(caller().resolveClaim(refund())).rejects.toMatchObject({ code: "CONFLICT" }); expect(lab.cash).not.toHaveBeenCalled();
  });
  it("does not read another store's invoice or refund history", async () => {
    row("sales", "sale-a").storeId = "other";
    await expect(caller().resolveClaim(refund())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(lab.cash).not.toHaveBeenCalled();
  });
  it("rolls back receipt and business writes when a journal fails", async () => {
    lab.journal.mockRejectedValueOnce(new Error("journal failure"));
    await expect(caller().resolveClaim(refund(75000, { requestId: "warranty-fail-0001" }))).rejects.toThrow("journal failure");
    expect(row("warranty_claims", "claim-a").status).toBe("in_progress"); expect(lab.rows.get("xm_operation_receipts") || []).toEqual([]);
  });
  it("provides the normal-return integration cap without fake returned quantities", () => {
    expect(applyWarrantyRefundCap({ maximumRefund: 75000, invoiceRemaining: 75000 }, [{ claimId: "old", saleItemId: "item-a", amount: 25000 }], "item-a")).toEqual({ maximumRefund: 50000, invoiceRemaining: 50000 });
  });
});

describe("rem24 documented rejection", () => {
  it.each(["open", "in_progress"])("closes rejected %s with actor and no financial or maintenance effect", async status => {
    Object.assign(row("warranty_claims", "claim-a"), { decision: "pending", status, maintenanceId: null });
    const input = { id: "claim-a", decision: "rejected" as const, status: "closed" as const, decisionReason: "خارج نطاق الضمان", requestId: "warranty-reject-0001" };
    const first = await caller().updateClaim(input); await expect(caller().updateClaim(input)).resolves.toEqual(first);
    expect(row("warranty_claims", "claim-a")).toMatchObject({ decision: "rejected", status: "closed", resolvedByUserId: "owner-a", resolvedDate: "2026-12-24" });
    expect(lab.cash).not.toHaveBeenCalled(); expect(lab.journal).not.toHaveBeenCalled(); expect(lab.event).not.toHaveBeenCalled();
    expect(lab.rows.get("external_maintenance")).toHaveLength(1);
    await expect(caller().createClaim({ warrantyId: "warranty-a", problemDescription: "عطل آخر", problemCategory: "screen" })).resolves.toHaveProperty("id");
  });
  it("automatically closes legacy rejected-only clients and accepts an identical unkeyed rejection", async () => {
    Object.assign(row("warranty_claims", "claim-a"), { decision: "pending", status: "open", maintenanceId: null });
    const input = { id: "claim-a", decision: "rejected" as const, decisionReason: "خارج نطاق الضمان" };
    await caller().updateClaim(input); await expect(caller().updateClaim(input)).resolves.toMatchObject({ success: true });
    expect(row("warranty_claims", "claim-a").status).toBe("closed");
  });
  it.each(["", "  ", "x"])("rejects inadequate reason %j", async reason => {
    Object.assign(row("warranty_claims", "claim-a"), { decision: "pending", status: "open" });
    await expect(caller().updateClaim({ id: "claim-a", decision: "rejected", status: "closed", decisionReason: reason })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(lab.writes).toEqual([]);
  });
  it("does not close approved claims without documented resolution or alter a final decision", async () => {
    await expect(caller().updateClaim({ id: "claim-a", status: "closed" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().updateClaim({ id: "claim-a", decision: "rejected", status: "closed", decisionReason: "سبب موثق" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("rem24 cost sources and coverage", () => {
  it.each([0, 35000])("keeps 75000 refund visible beside cancelled repair cost %i", prior => {
    expect(calculateWarrantyClaimCost({ resolution: "refunded", refundAmount: 75000, directCostDinar: 75000, linkedMaintenanceCost: { partsCost: prior, laborCost: 0, status: "cancelled" } })).toEqual({ partsCost: 0, laborCost: 0, directCost: 75000, totalCost: 75000 });
  });
  it("repaired counts linked costs once; replaced preserves actual inventory cost", () => {
    expect(calculateWarrantyClaimCost({ resolution: "repaired", directCostDinar: 35000, linkedMaintenanceCost: { partsCost: 20000, laborCost: 15000 } }).totalCost).toBe(35000);
    expect(calculateWarrantyClaimCost({ resolution: "replaced", directCostDinar: 60000, linkedMaintenanceCost: { partsCost: 20000, laborCost: 15000, status: "cancelled" } }).directCost).toBe(60000);
  });
  it("the actual report recognizes final cost in resolution month and discloses old repair separately", async () => {
    Object.assign(row("warranty_claims", "claim-a"), { status: "resolved", resolution: "refunded", refundAmount: 75000, costDinar: 75000, resolvedDate: "2026-12-24", problemCategory: "screen" });
    const report = await caller().costReport({ months: 2 });
    expect(report.monthlyData.find(r => r.monthNum === 11)).toMatchObject({ claimsCount: 1, totalCost: 0 });
    expect(report.monthlyData.find(r => r.monthNum === 12)).toMatchObject({ claimsCount: 0, totalCost: 75000, directCost: 75000, priorMaintenanceCost: 35000 });
    expect(report.totals).toMatchObject({ totalCost: 75000, directCost: 75000, priorMaintenanceCost: 35000 });
    expect(report.categoryBreakdown.screen.totalCost).toBe(75000);
  });
  it("does not let synchronization overwrite an actual refund", async () => {
    Object.assign(row("warranty_claims", "claim-a"), { resolution: "refunded", status: "resolved" });
    row("external_maintenance", "repair-a").status = "delivered";
    await expect(caller().syncMaintenanceStatus({ claimId: "claim-a" })).resolves.toEqual({ synced: false, newStatus: "resolved" }); expect(lab.writes).toEqual([]);
  });
  const repaired = [{ status: "resolved", decision: "approved", resolution: "repaired" }];
  it("permits repeat repaired claims only for explicitly configured until-expiry policy", () => {
    const warranty = { status: "claimed", startDate: "2026-01-01", endDate: "2027-01-01" };
    expect(() => assertWarrantyCoverageAllowsClaim(warranty, "until_expiry", repaired)).not.toThrow();
    expect(() => assertWarrantyCoverageAllowsClaim(warranty, "single_claim", repaired)).toThrow();
    expect(() => assertWarrantyCoverageAllowsClaim({ ...warranty, endDate: "2026-12-01" }, "until_expiry", repaired)).toThrow();
  });
  it.each(["refunded", "replaced"])("never reopens final %s coverage", resolution => {
    expect(() => assertWarrantyCoverageAllowsClaim({ status: "claimed", endDate: "2027-01-01" }, "until_expiry", [{ status: "resolved", decision: "approved", resolution }])).toThrow();
  });
  it("optional policy is gated off and cannot be silently enabled by an employee", async () => {
    await expect(caller().configureCoverage({ warrantyId: "warranty-a", policy: "until_expiry", reason: "سياسة تغطية موثقة" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(lab.writes).toEqual([]);
  });
  it("owner policy allows a second repaired claim and still prevents two active claims", async () => {
    process.env.MILON_WARRANTY_COVERAGE_ENABLED = "1";
    await caller().configureCoverage({ warrantyId: "warranty-a", policy: "until_expiry", reason: "تغطية مستمرة معتمدة" });
    Object.assign(row("warranty_claims", "claim-a"), { status: "resolved", resolution: "repaired" }); row("warranties", "warranty-a").status = "claimed";
    await expect(caller().createClaim({ warrantyId: "warranty-a", problemDescription: "عودة العطل", problemCategory: "screen" })).resolves.toHaveProperty("id");
    await expect(caller().createClaim({ warrantyId: "warranty-a", problemDescription: "تكرار متزامن", problemCategory: "screen" })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("creates a maintenance-origin warranty and claim without any sale or fictional invoice", async () => {
    process.env.MILON_WARRANTY_COVERAGE_ENABLED = "1";
    Object.assign(row("external_maintenance", "repair-a"), { status: "completed", qaStatus: "passed", customerName: "عميل خدمة", deviceModel: "هاتف" });
    const warranty = await caller().createServiceWarranty({ maintenanceId: "repair-a", policy: "until_expiry", durationDays: 30, conditions: "يشمل عودة العطل نفسه", reason: "ضمان خدمة معتمد" });
    expect(warranty).toHaveProperty("id");
    await expect(caller().createClaim({ warrantyId: warranty.id, problemDescription: "عودة العطل", problemCategory: "screen" })).resolves.toHaveProperty("id");
    expect(lab.rows.get("sales")).toHaveLength(1); expect(lab.rows.get("warranties")).toHaveLength(1);
    expect(lab.writes.some(w => ["sales", "sale_items"].includes(w.table))).toBe(false);
  });
});

describe("rem24 warranty boundary preservation", () => {
  it("denies QA writes to a maintenance viewer before any transaction effect", async () => {
    put("user_permissions", { id: "p-view", userId: "viewer-a", maintenanceView: true, maintenanceQa: false, maintenanceReceive: false });
    const view = warrantyRouter.createCaller({ ...ctx, user: { ...ctx.user, userId: "viewer-a", role: "user" } });
    await expect(view.resolveClaim(refund())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(view.updateClaim({ id: "claim-a", decision: "rejected", decisionReason: "سبب موثق" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(view.createClaim({ warrantyId: "warranty-a", problemDescription: "عطل", problemCategory: "screen" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(lab.writes).toEqual([]); expect(lab.cash).not.toHaveBeenCalled();
  });
  it("does not permit an authorized QA employee to set commercial coverage policy", async () => {
    process.env.MILON_WARRANTY_COVERAGE_ENABLED = "1";
    put("user_permissions", { id: "p-qa", userId: "qa-a", maintenanceView: true, maintenanceQa: true });
    const qa = warrantyRouter.createCaller({ ...ctx, user: { ...ctx.user, userId: "qa-a", role: "user" } });
    await expect(qa.configureCoverage({ warrantyId: "warranty-a", policy: "until_expiry", reason: "سياسة موثقة" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(lab.writes).toEqual([]);
  });
  it("keeps missing/cross-store claims invisible", async () => {
    row("warranty_claims", "claim-a").storeId = "other";
    await expect(caller().resolveClaim(refund())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller().updateClaim({ id: "claim-a", decision: "rejected", decisionReason: "سبب موثق" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("does not erase or mutate a final rejection reason", async () => {
    Object.assign(row("warranty_claims", "claim-a"), { status: "closed", decision: "rejected", decisionReason: "سبب ثابت", resolvedDate: "2026-12-01" });
    await expect(caller().updateClaim({ id: "claim-a", decisionReason: "سبب بديل" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(row("warranty_claims", "claim-a").decisionReason).toBe("سبب ثابت");
  });
  it("guards replacement accounting period before stock is consumed", async () => {
    lab.period.mockRejectedValueOnce(new Error("closed period"));
    await expect(caller().resolveClaim({ id: "claim-a", resolution: "replaced", inventoryId: "replacement", resolutionNotes: "قرار الاستبدال", resolutionEvidence: "إقرار موقع" })).rejects.toThrow("closed period");
    expect(lab.writes).toEqual([]);
  });
  it("replays a keyed replacement without a second inventory movement", async () => {
    put("inventory", { id: "replacement", storeId: "store-a", status: "in_stock", productType: "phone", quantity: 1, reservedQuantity: 0, totalCostDinar: 60000, name: "جهاز بديل" });
    const input = { id: "claim-a", requestId: "warranty-replace-0001", resolution: "replaced" as const, inventoryId: "replacement", resolutionNotes: "قرار الاستبدال", resolutionEvidence: "إقرار موقع" };
    const first = await caller().resolveClaim(input); await expect(caller().resolveClaim(input)).resolves.toEqual(first);
    expect(row("inventory", "replacement").quantity).toBe(0); expect(lab.rows.get("inventory_movements")).toHaveLength(1);
    expect(first).toMatchObject({ costDinar: 60000, resolutionInventoryId: "replacement" });
  });
  it("requires QA and same-store maintenance when creating a service warranty", async () => {
    process.env.MILON_WARRANTY_COVERAGE_ENABLED = "1";
    const input = { maintenanceId: "repair-a", policy: "single_claim" as const, durationDays: 30, conditions: "شروط موثقة", reason: "اعتماد موثق" };
    await expect(caller().createServiceWarranty(input)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    Object.assign(row("external_maintenance", "repair-a"), { status: "completed", qaStatus: "passed", storeId: "foreign" });
    await expect(caller().createServiceWarranty(input)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(lab.writes).toEqual([]);
  });
  it("service single-claim coverage cannot reopen after QA while until-expiry can", () => {
    const record = { status: "active", startDate: "2026-12-01", endDate: "2027-01-01" };
    const claims = [{ status: "resolved", decision: "approved", resolution: "repaired" }];
    expect(() => assertWarrantyCoverageAllowsClaim(record, "single_claim", claims)).toThrow();
    expect(() => assertWarrantyCoverageAllowsClaim(record, "until_expiry", claims)).not.toThrow();
  });
  it("returns service warranty details and repeat eligibility without a public sale QR", async () => {
    process.env.MILON_WARRANTY_COVERAGE_ENABLED = "1";
    Object.assign(row("external_maintenance", "repair-a"), { status: "completed", qaStatus: "passed", customerName: "عميل خدمة", deviceModel: "هاتف" });
    const created = await caller().createServiceWarranty({ maintenanceId: "repair-a", policy: "until_expiry", durationDays: 30, conditions: "شروط الخدمة", reason: "اعتماد المالك" });
    const details = await caller().getById(created.id);
    expect(details).toMatchObject({ id: created.id, saleId: null, origin: "maintenance", coverageEligible: true, verifyKey: null });
    const listed = await caller().list();
    expect(listed.find(w => w.id === created.id)).toMatchObject({ origin: "maintenance", coverageEligible: true, verifyKey: null });
  });
  it("keeps totals and categories consistent when old claims fall outside requested months", async () => {
    Object.assign(row("warranty_claims", "claim-a"), { status: "resolved", resolution: "refunded", refundAmount: 75000, costDinar: 75000, claimDate: "2025-01-01", resolvedDate: "2025-01-01", problemCategory: "screen" });
    const report = await caller().costReport({ months: 2 });
    expect(report.totals.totalCost).toBe(0); expect(report.categoryBreakdown.screen.totalCost).toBe(0);
  });
});


describe("rem24 warranty refund exchange lineage", () => {
  it("carries prior warranty refund deductions into a later replacement line", () => {
    const history = { totalPriceDinar: 150000, totalPriceUSD: 0, discountAmount: 50000,
      items: [{ id: "original", priceDinar: 100000, quantity: 1, returnedQuantity: 0, status: "exchanged" }, { id: "other", priceDinar: 100000, quantity: 1, returnedQuantity: 0, status: "sold" }, { id: "replacement", priceDinar: 100000, quantity: 1, returnedQuantity: 0, status: "sold" }],
      returns: [], exchanges: [{ originalItemId: "original", newItemId: "replacement", priceDifferenceDinar: 0 }] };
    expect(calculateWarrantyRefundEligibility(history, "replacement", [{ claimId: "old", saleItemId: "original", amount: 25000 }])).toMatchObject({ maximumRefund: 50000, invoiceRemaining: 125000 });
  });
});
