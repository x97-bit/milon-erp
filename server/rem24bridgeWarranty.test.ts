import { beforeEach, describe, expect, it, vi } from "vitest";

const lab = vi.hoisted(() => ({ rows: {} as Record<string, any[]>, tx: null as any, tail: Promise.resolve(), failJournal: false, tillOpen: true, serial: 0, reads: [] as any[] }));
vi.mock("drizzle-orm", async importOriginal => {
  const original: any = await importOriginal();
  const op = (type: string) => (...args: any[]) => ({ type, args });
  const sql: any = (strings: TemplateStringsArray, ...values: any[]) => ({ type: "sql", strings: [...strings], values });
  sql.join = (values: any[], separator: any) => ({ type: "join", values, separator });
  return { ...original, sql, eq: op("eq"), and: op("and"), inArray: op("in"), lte: op("lte"), gte: op("gte"), ne: op("ne"), desc: op("desc"), isNull: op("null") };
});
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  const protectedProcedure = t.procedure.use(t.middleware(({ ctx, next }) => { if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED" }); return next({ ctx }); }));
  return { router: t.router, protectedProcedure, middleware: t.middleware };
});
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const { getTableName } = await import("drizzle-orm");
  const key = (column: any) => Object.entries(column.table).find(([, value]) => value === column)?.[0] || column.name;
  const value = (column: any, row: any) => column?.table ? row[key(column)] : column;
  const matches = (p: any, row: any): any => {
    if (!p) return true;
    const [a, b] = p.args || [];
    if (p.type === "and") return p.args.every((part: any) => matches(part, row));
    if (p.type === "eq") return value(a, row) === value(b, row);
    if (p.type === "ne") return value(a, row) !== value(b, row);
    if (p.type === "lte") return value(a, row) <= b;
    if (p.type === "gte") return value(a, row) >= b;
    if (p.type === "in") return b.includes(value(a, row));
    if (p.type === "null") return value(a, row) == null;
    if (p.type === "sql") {
      const text = p.strings.join("?"); const values = p.values;
      if (text.includes("REPLACE(TRIM")) return String(value(values[0], row) || "").trim().replaceAll(" ", "");
      if (text.includes(" IN (") && values[0]?.type === "sql") return values[1].values.some((entry: any) => entry.values[0] === matches(values[0], row));
      if (text.includes("IS NULL OR")) return value(values[0], row) == null || value(values[1], row) !== values[2];
      if (text.includes("IS NULL")) return value(values[0], row) == null;
      if (text.includes("> COALESCE")) return value(values[0], row) > (value(values[1], row) || 0);
      if (text.includes(">= 0")) return (value(values[0], row) || 0) >= 0;
      if (text.includes("NOT IN ('needs_maintenance'")) return !["needs_maintenance", "in_maintenance", "sold", "reserved", "used"].includes(value(values[0], row) || "new");
      if (text.includes("NOT EXISTS")) return !(lab.rows.maintenance || []).some(event => event.storeId === values[2] && event.purchaseId === row.purchaseId && event.status !== "completed");
      if (text === "? = ?") return value(values[0], row) === values[1];
      throw new Error(`Unsupported SQL: ${text}`);
    }
    throw new Error(`Unsupported predicate ${p.type}`);
  };
  const tableRows = (table: any) => lab.rows[getTableName(table)] ||= [];
  const executor: any = {
    select(projection?: any) {
      let table: any, predicate: any, limit = Infinity;
      const run = () => {
        lab.reads.push({ table: getTableName(table), predicate });
        return tableRows(table).filter(row => matches(predicate, row)).slice(0, limit).map(row => projection ? Object.fromEntries(Object.entries(projection).map(([alias, column]) => [alias, value(column, row)])) : structuredClone(row));
      };
      const q: any = { from(t: any) { table = t; return q; }, where(p: any) { predicate = p; return q; }, limit(n: number) { limit = n; return q; }, orderBy() { return q; }, for() { return Promise.resolve(run()); }, then(resolve: any, reject: any) { return Promise.resolve().then(run).then(resolve, reject); } };
      return q;
    },
    insert(table: any) {
      return { values(data: any) {
        const run = (duplicate = false) => {
          const name = getTableName(table), list = tableRows(table);
          const existing = name === "xm_operation_receipts" ? list.find(row => row.storeId === data.storeId && row.kind === data.kind && row.requestId === data.requestId) : name === "xm_return_postings" ? list.find(row => row.storeId === data.storeId && row.returnId === data.returnId) : list.find(row => row.id === data.id && data.id !== undefined);
          if (existing) { if (!duplicate) throw new Error("unique constraint"); return [{ affectedRows: 0 }]; }
          list.push({ id: data.id ?? ++lab.serial, result: null, createdAt: new Date(1_800_000_000_000 + ++lab.serial * 1000), updatedAt: new Date(), ...structuredClone(data) });
          return [{ affectedRows: 1 }];
        };
        return { then(resolve: any, reject: any) { return Promise.resolve().then(() => run()).then(resolve, reject); }, onDuplicateKeyUpdate() { return Promise.resolve(run(true)); } };
      } };
    },
    update(table: any) { return { set(patch: any) { return { async where(predicate: any) { let n = 0; for (const row of tableRows(table)) if (matches(predicate, row)) { Object.assign(row, structuredClone(patch)); n++; } return [{ affectedRows: n }]; } }; } }; },
    delete(table: any) { return { async where(predicate: any) { lab.rows[getTableName(table)] = tableRows(table).filter(row => !matches(predicate, row)); } }; },
  };
  lab.tx = executor;
  const db: any = { ...executor, transaction(callback: any) {
    const task = lab.tail.then(async () => { const before = structuredClone(lab.rows); try { return await callback(executor); } catch (error) { lab.rows = before; throw error; } });
    lab.tail = task.catch(() => undefined); return task;
  } };
  return { db, schema, queryCache: {}, CACHE_TTL: {} };
});
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async (_: any, tx: any) => { if (tx !== lab.tx) throw new Error("outside atomic transaction"); } }));
vi.mock("./financePostingService", async () => {
  const { schema } = await import("./db");
  const { TRPCError } = await import("@trpc/server");
  return {
    assertSalesTillOpen: async () => { if (!lab.tillOpen) throw new TRPCError({ code: "PRECONDITION_FAILED" }); },
    requireCashTransaction: async ({ executor, ...data }: any) => { if (!lab.tillOpen) throw new TRPCError({ code: "PRECONDITION_FAILED" }); const id = `cash-${++lab.serial}`; await executor.insert(schema.cashRegisterTransactions).values({ id, amountUSD: 0, ...data }); return { id }; },
    addJournalEntry: async ({ executor, ...data }: any) => { if (lab.failJournal) throw new Error("synthetic posting fault"); const id = `journal-${++lab.serial}`; await executor.insert(schema.journalEntries).values({ id, debitAmountIQD: 0, creditAmountIQD: 0, debitAmountUSD: 0, creditAmountUSD: 0, ...data }); return { id, sequenceNumber: lab.serial }; },
  };
});

vi.mock("./middleware/auditTrail", () => {
  const pass = ({ next }: any) => next();
  return { auditSaleCreate: pass, auditSaleDelete: pass, auditSaleBulkDelete: pass, auditSaleItemUpdate: pass, auditSaleItemDelete: pass };
});
const { returnsRouter, exchangesRouter } = await import("./returnsRouter");
const { salesRouter } = await import("./salesRouter");
const { applyWarrantyRefundCap } = await import("./warrantyRefund");
const owner: any = { req: {}, res: {}, user: { userId: "owner", storeId: "store-a", role: "store_admin", name: "مالك" } };
const rows = (table: string) => lab.rows[table] ||= [];
const caller = () => returnsRouter.createCaller(owner);
function seed(amount = 25000, quantity = 1, method = "cash") {
  lab.rows = {
    sales: [{ id: "sale-a", storeId: "store-a", status: "posted", invoiceNumber: "SN001", saleDate: "2026-12-01", saleType: "cash", paymentMethod: method, totalPriceDinar: 75000, totalPriceUSD: 0, subtotalDinar: 100000, discountAmount: 25000, customerName: "عميل" }],
    sale_items: [{ id: "item-a", storeId: "store-a", saleId: "sale-a", inventoryId: "inv-a", productType: "accessory", quantity, returnedQuantity: 0, status: "sold", priceDinar: 100000 / quantity, priceUSD: 0 }],
    inventory: [{ id: "inv-a", storeId: "store-a", productType: "accessory", quantity: 10, reservedQuantity: 0, status: "in_stock" }],
    warranties: [{ id: "w-a", storeId: "store-a", saleId: "sale-a", saleItemId: "item-a", status: "claimed" }],
    warranty_claims: [{ id: "claim-a", storeId: "store-a", warrantyId: "w-a", status: "resolved", resolution: "refunded", refundAmount: amount }],
    cash_register_transactions: method === "cash" ? [{ id: "receipt", storeId: "store-a", referenceType: "sale", referenceId: "sale-a", direction: "in", amountIQD: 75000, amountUSD: 0 }] : [],
    journal_entries: method !== "cash" ? [{ id: "receipt", storeId: "store-a", referenceType: "sale", referenceId: "sale-a", entryType: "sale", debitAmountIQD: 75000, creditAmountIQD: 0 }] : [],
  };
}
const quote = (quantity = 1) => caller().refundQuote({ saleId: "sale-a", saleItemId: "item-a", quantity });
const returnInput = (quantity = 1) => ({ saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-12-01", quantity, refundAmountDinar: 100000 / rows("sale_items")[0].quantity * quantity, status: "completed" as const });
const payouts = () => rows("cash_register_transactions").filter(r => r.direction === "out").reduce((sum, r) => sum + r.amountIQD, 0);
beforeEach(() => {
  lab.rows = {}; lab.serial = 0; lab.tail = Promise.resolve(); lab.tillOpen = true; lab.failJournal = false;
  seed();
});
describe("warranty reimbursement bridge: real routers, synthetic transactional executor", () => {
  it("quotes only the discounted unpaid balance after warranty reimbursement", async () => {
    await expect(quote()).resolves.toEqual({ maximumRefund: 50000, maximumPayout: 50000, currency: "IQD" });
  });
  it("clamps the persisted completed return and its cash/journal to 50000", async () => {
    await caller().create(returnInput());
    expect(rows("returns")[0]).toMatchObject({ status: "completed", refundAmountDinar: 50000 });
    expect(payouts()).toBe(50000); expect(rows("inventory")[0].quantity).toBe(11);
    expect(rows("journal_entries").find(r => r.referenceType === "return")).toMatchObject({ creditAmountIQD: 50000 });
  });
  it("permits stock-only return after full warranty reimbursement without another payout", async () => {
    seed(75000); await expect(quote()).resolves.toMatchObject({ maximumRefund: 0 });
    await caller().create(returnInput()); expect(payouts()).toBe(0); expect(rows("returns")[0].refundAmountDinar).toBe(0); expect(rows("inventory")[0].quantity).toBe(11);
  });
  it("does not deduct one warranty payout repeatedly across quantity returns", async () => {
    seed(25000, 2); await expect(quote()).resolves.toMatchObject({ maximumRefund: 37500 });
    await caller().create(returnInput()); await expect(quote()).resolves.toMatchObject({ maximumRefund: 12500 });
    await caller().create(returnInput()); expect(payouts()).toBe(50000); expect(rows("returns").map(r => r.refundAmountDinar)).toEqual([37500, 12500]);
  });
  it("recomputes a pending return against later warranty payouts when finalized", async () => {
    await caller().create({ ...returnInput(), status: "pending" });
    rows("warranty_claims")[0].refundAmount = 65000;
    await caller().updateStatus({ id: rows("returns")[0].id, status: "completed" });
    expect(payouts()).toBe(10000); expect(rows("returns")[0].refundAmountDinar).toBe(10000);
  });
  it("excludes other store and nonfinal claim amounts", async () => {
    rows("warranty_claims").push({ id: "foreign", storeId: "other", warrantyId: "w-a", status: "closed", refundAmount: 75000 }, { id: "pending", storeId: "store-a", warrantyId: "w-a", status: "in_progress", refundAmount: 75000 });
    await expect(quote()).resolves.toMatchObject({ maximumRefund: 50000 });
  });
  it("rejects an exchange refund above the remaining reimbursement balance", async () => {
    await expect(exchangesRouter.createCaller(owner).create({ saleId: "sale-a", originalItemId: "item-a", newInventoryId: "missing", exchangeDate: "2026-12-01", priceDifferenceDinar: -50001 })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("50000") });
    expect(payouts()).toBe(0); expect(rows("inventory")[0].quantity).toBe(10);
  });
  it.each(["cash", "electronic"])("sale cancellation deducts reimbursement for %s", async method => {
    seed(25000, 1, method);
    const result = await salesRouter.createCaller(owner).delete({ id: "sale-a", reason: "إلغاء موثق" });
    expect(result).toMatchObject({ reversedDinar: 50000 });
    expect(rows("sales")[0]).toMatchObject({ status: "voided", voidedTotalDinar: 50000 });
    expect(payouts()).toBe(method === "cash" ? 50000 : 0);
    if (method !== "cash") expect(rows("journal_entries").find(r => r.entryType === "sale_refund")).toMatchObject({ creditAmountIQD: 50000 });
  });
  it("sale cancellation after an ordinary return cannot pay the warranty remainder twice", async () => {
    seed(25000, 2); await caller().create(returnInput());
    const result = await salesRouter.createCaller(owner).delete({ id: "sale-a", reason: "إلغاء موثق" });
    expect(result.reversedDinar).toBe(12500); expect(payouts()).toBe(50000);
  });
  it("rolls back stock and return when posting fails", async () => {
    lab.failJournal = true; await expect(caller().create(returnInput())).rejects.toThrow("synthetic posting fault");
    expect(rows("returns")).toHaveLength(0); expect(rows("inventory")[0].quantity).toBe(10); expect(payouts()).toBe(0);
  });
  it("keeps receipts mandatory even with a warranty deduction", async () => {
    rows("cash_register_transactions")[0].amountIQD = 50000;
    await expect(quote()).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("carries reimbursement through a completed exchange and later return", async () => {
    rows("inventory").push({ id: "replacement", storeId: "store-a", totalCostDinar: 50_000, productType: "phone", status: "in_stock", quantity: 1, reservedQuantity: 0, name: "بديل" });
    const exchanged = await exchangesRouter.createCaller(owner).create({ saleId: "sale-a", originalItemId: "item-a", newInventoryId: "replacement", exchangeDate: "2026-12-01", priceDifferenceDinar: -20000 });
    await expect(caller().refundQuote({ saleId: "sale-a", saleItemId: exchanged.newItemId, quantity: 1 })).resolves.toMatchObject({ maximumRefund: 30000 });
    await caller().create({ ...returnInput(), saleItemId: exchanged.newItemId, refundAmountDinar: 80000 });
    expect(payouts()).toBe(50000);
  });
  it("denies an employee without return permissions before financial writes", async () => {
    const employee = returnsRouter.createCaller({ ...owner, user: { ...owner.user, userId: "no-permission", role: "user" } });
    await expect(employee.refundQuote({ saleId: "sale-a", saleItemId: "item-a", quantity: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(payouts()).toBe(0);
  });
  it("keeps tenant isolation", async () => {
    rows("sales")[0].storeId = "other"; await expect(quote()).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("carries warranty money through exchange ancestry without reducing another line", () => {
    const base = { maximumRefund: 75000, invoiceRemaining: 150000, lineValue: 75000 };
    const events = [{ claimId: "claim", saleItemId: "old", amount: 25000 }];
    const history = { exchanges: [{ originalItemId: "old", newItemId: "new" }], returns: [] };
    expect(applyWarrantyRefundCap(base, events, "new", history)).toMatchObject({ maximumRefund: 50000, invoiceRemaining: 125000 });
    expect(applyWarrantyRefundCap(base, events, "other", history)).toMatchObject({ maximumRefund: 75000 });
  });
});
