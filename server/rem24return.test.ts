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

const { returnsRouter, exchangesRouter } = await import("./returnsRouter");
const { buildDailyMoneyReport } = await import("../shared/dailyMoney");
const owner = { req: {}, res: {}, user: { userId: "owner", storeId: "store-a", role: "store_admin" } } as any;
const caller = () => returnsRouter.createCaller(owner);
const rows = (table: string) => lab.rows[table] ||= [];
const request = (requestId = "return-intent-0001", quantity = 1) => ({ requestId, saleId: "sale-a", saleItemId: "item-a", returnDate: "2026-12-01", quantity, refundAmountDinar: 100_000 * quantity, reason: "خطأ في الصنف", status: "completed" as const });
const reverse = (id: string, requestId = "reverse-intent-0001") => ({ requestId, id, reversalDate: "2026-12-02", reason: "تصحيح مرتجع خاطئ", confirmRefundRecovered: true as const });
function seed(method = "cash", type = "cash", quantity = 3, total = 300_000) {
  lab.rows = {
    sales: [{ id: "sale-a", storeId: "store-a", invoiceNumber: "SN001", status: "completed", saleDate: "2026-12-01", saleType: type, paymentMethod: method, totalPriceDinar: total, totalPriceUSD: 0, subtotalDinar: 300_000, discountAmount: 300_000 - total, customerName: "عميل", customerPhone: null, linkedDebtId: ["credit", "partial"].includes(type) ? "debt-a" : null, linkedInstallmentId: type === "installment" ? "inst-a" : null, deliveryCompanyId: type === "delivery" ? "delivery-a" : null }],
    sale_items: [{ id: "item-a", storeId: "store-a", saleId: "sale-a", inventoryId: "inv-a", productType: "accessory", priceDinar: 100_000, priceUSD: 0, quantity, returnedQuantity: 0, status: "sold", name: "Accessory" }],
    inventory: [{ id: "inv-a", storeId: "store-a", productType: "accessory", quantity: 17, reservedQuantity: 0, status: "in_stock" }],
    cash_register_transactions: method === "cash" && type === "cash" ? [{ id: "sale-receipt", storeId: "store-a", referenceType: "sale", referenceId: "sale-a", direction: "in", amountIQD: total, amountUSD: 0 }] : [],
    journal_entries: method !== "cash" && type === "cash" ? [{ id: "sale-journal", storeId: "store-a", referenceType: "sale", referenceId: "sale-a", entryType: "sale", debitAmountIQD: total, creditAmountIQD: 0 }] : [],
  };
}
function finance(type: "credit" | "partial" | "installment", paid = 250_000, method = "electronic") {
  seed("cash", type);
  const installment = type === "installment", total = type === "partial" ? 200_000 : 300_000;
  const paidNow = Math.min(paid, total);
  rows(installment ? "installments" : "debts").push({ id: installment ? "inst-a" : "debt-a", storeId: "store-a", direction: "receivable", customerProfileId: null, currency: "IQD", totalAmount: String(total), totalPrice: String(total), paidAmount: String(paidNow), remainingAmount: String(total - paidNow), nextPaymentDate: "2027-01-01", status: "active" });
  rows(installment ? "installment_payments" : "debt_payments").push({ id: "payment-a", ...(installment ? { installmentId: "inst-a" } : { debtId: "debt-a" }), amount: String(paidNow), paymentMethod: method, createdAt: new Date() });
  rows(installment ? "installment_transactions" : "debt_transactions").push({ id: "charge-a", ...(installment ? { installmentId: "inst-a" } : { debtId: "debt-a" }), saleId: "sale-a", amount: String(total) });
  if (type === "partial") rows("journal_entries").push({ id: "upfront", storeId: "store-a", referenceType: "sale", referenceId: "sale-a", entryType: "sale_down_payment", debitAmountIQD: 100_000 });
}
function inventory() { return rows("inventory")[0]; }
function item() { return rows("sale_items")[0]; }
function cashOut() { return rows("cash_register_transactions").filter(row => row.direction === "out").reduce((sum, row) => sum + row.amountIQD, 0); }
function cashReversed() { return rows("cash_register_transactions").filter(row => row.transactionType === "return_reversal").reduce((sum, row) => sum + row.amountIQD, 0); }
beforeEach(() => { lab.tail = Promise.resolve(); lab.failJournal = false; lab.tillOpen = true; lab.serial = 0; lab.reads = []; seed(); });

describe("XM-05-03 actual callers + shared receipt (synthetic atomic executor)", () => {
  it("lost response and same key yield stock 18, returned 1 and one 100000 payout; independent return remains possible", async () => {
    const first = await caller().create(request());
    const replay = await caller().create(request());
    expect(replay).toEqual(first); expect(inventory().quantity).toBe(18); expect(item().returnedQuantity).toBe(1); expect(cashOut()).toBe(100_000);
    expect(rows("returns")).toHaveLength(1); expect(rows("xm_operation_receipts")).toHaveLength(1);
    await caller().create(request("return-intent-0002"));
    expect(inventory().quantity).toBe(19); expect(item().returnedQuantity).toBe(2); expect(cashOut()).toBe(200_000);
  });
  it("two concurrent submissions and final-unit replay execute once", async () => {
    const [a, b] = await Promise.all([caller().create(request()), caller().create(request())]); expect(a).toEqual(b);
    await caller().create(request("return-intent-0002", 2));
    const replay = await caller().create(request("return-intent-0002", 2)); expect(replay.status).toBe("completed");
    expect(inventory().quantity).toBe(20); expect(cashOut()).toBe(300_000);
    await expect(caller().create(request("return-intent-0003"))).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("rejects changed intent and another actor under same key", async () => {
    await caller().create(request());
    await expect(caller().create({ ...request(), quantity: 2 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(returnsRouter.createCaller({ ...owner, user: { ...owner.user, userId: "other-owner" } }).create(request())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(cashOut()).toBe(100_000);
  });
  it("rollback removes effects AND receipt; identical retry can later commit", async () => {
    const before = structuredClone(lab.rows); lab.failJournal = true;
    await expect(caller().create(request())).rejects.toThrow("synthetic posting fault"); expect(lab.rows).toEqual(before);
    lab.failJournal = false; await caller().create(request()); expect(cashOut()).toBe(100_000); expect(rows("xm_return_postings")).toHaveLength(1);
  });
  it("legacy no-key callers remain compatible and repeated approval cannot double post", async () => {
    const { requestId: _, ...legacy } = request(); const posted = await caller().create(legacy);
    await caller().updateStatus({ id: posted.id, status: "completed", requestId: "approval-key-0001" });
    await caller().updateStatus({ id: posted.id, status: "completed", requestId: "approval-key-0001" });
    expect(cashOut()).toBe(100_000); expect(rows("returns")).toHaveLength(1);
  });
  it("discount rounding remains cumulative and exactly capped", async () => {
    seed("cash", "cash", 3, 299_999);
    for (let n = 1; n <= 3; n++) await caller().create(request(`rounding-key-000${n}`));
    expect(rows("returns").map(row => row.refundAmountDinar)).toEqual([100_000, 99_999, 100_000]); expect(cashOut()).toBe(299_999);
  });
  it("store isolation and required permissions remain enforced", async () => {
    await expect(returnsRouter.createCaller({ ...owner, user: { ...owner.user, storeId: "store-b" } }).create(request())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(returnsRouter.createCaller({ ...owner, user: { ...owner.user, role: "user", userId: "no-returns" } }).create(request())).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(rows("returns")).toHaveLength(0);
  });
  it("returns the committed receipt even after accounting period closes and till becomes unavailable", async () => {
    const posted = await caller().create(request()); lab.tillOpen = false;
    rows("accounting_periods").push({ id: "closed", storeId: "store-a", status: "closed", periodStart: "2026-12-01", periodEnd: "2026-12-31" });
    expect(await caller().create(request())).toEqual(posted); expect(cashOut()).toBe(100_000);
  });
  it("pending creation retains identity and approval posts only once", async () => {
    const draft = { ...request(), status: "pending" as const };
    const created = await caller().create(draft); expect(await caller().create(draft)).toEqual(created); expect(cashOut()).toBe(0);
    await caller().updateStatus({ id: created.id, status: "completed", requestId: "pending-approval-key" });
    await caller().updateStatus({ id: created.id, status: "completed", requestId: "pending-approval-key" }); expect(cashOut()).toBe(100_000);
  });
  it("exchange creation uses its own shared receipt and cannot consume a second replacement", async () => {
    seed(); item().quantity = 1; rows("sales")[0].totalPriceDinar = 100_000; rows("sales")[0].subtotalDinar = 100_000;
    rows("cash_register_transactions")[0].amountIQD = 100_000;
    rows("inventory").push({ id: "replacement", storeId: "store-a", productType: "accessory", purchasePriceDinar: 60_000, quantity: 2, reservedQuantity: 0, status: "in_stock", name: "new" });
    const input = { requestId: "exchange-intent-key", saleId: "sale-a", originalItemId: "item-a", newInventoryId: "replacement", exchangeDate: "2026-12-01", priceDifferenceDinar: 0, status: "completed" as const };
    const exchanges = exchangesRouter.createCaller(owner); const first = await exchanges.create(input);
    expect(await exchanges.create(input)).toEqual(first); expect(rows("exchanges")).toHaveLength(1); expect(rows("inventory")[1].quantity).toBe(1);
  });
});

describe("XM-05-05 controlled compensating reversal", () => {
  it("reverses one partial return exactly once and preserves original trace and delete protection", async () => {
    const original = await caller().create(request()); const first = await caller().reverse(reverse(original.id));
    expect(await caller().reverse(reverse(original.id))).toEqual(first);
    expect(await caller().reverse(reverse(original.id, "reverse-intent-0002"))).toEqual(first);
    expect(inventory().quantity).toBe(17); expect(item().returnedQuantity).toBe(0); expect(cashOut()).toBe(100_000); expect(cashReversed()).toBe(100_000);
    expect(rows("returns")[0]).toMatchObject({ id: original.id, status: "reversed", quantity: 1, refundAmountDinar: 100_000 });
    expect(rows("xm_return_postings")[0]).toMatchObject({ reversalId: first.id, reversedBy: "owner", reversalReason: "تصحيح مرتجع خاطئ" });
    await expect(caller().delete(original.id)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().updateStatus({ id: original.id, status: "completed" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await caller().create(request("return-after-reversal")); expect(inventory().quantity).toBe(18);
  });
  it.each(["electronic", "card", "transfer"])("preserves %s channel, without physical till movement", async method => {
    seed(method); const original = await caller().create(request()); await caller().reverse(reverse(original.id));
    expect(rows("cash_register_transactions")).toHaveLength(0);
    const refund = rows("journal_entries").filter(row => row.entryType === "sale_refund");
    expect(refund.reduce((sum, row) => sum + Number(row.debitAmountIQD || 0) - Number(row.creditAmountIQD || 0), 0)).toBe(0);
    expect(inventory().quantity).toBe(17);
  });
  it.each(["credit", "partial", "installment"] as const)("restores %s charge and negative receipts in their original channels", async type => {
    finance(type); const original = await caller().create(request()); await caller().reverse(reverse(original.id));
    const account = rows(type === "installment" ? "installments" : "debts")[0];
    expect(account.paidAmount).toBe(type === "partial" ? "200000" : "250000");
    expect(Number(type === "installment" ? account.totalPrice : account.totalAmount)).toBe(type === "partial" ? 200_000 : 300_000);
    const payments = rows(type === "installment" ? "installment_payments" : "debt_payments");
    expect(payments.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(Number(account.paidAmount));
    expect(payments.slice(1).every(row => row.paymentMethod === "electronic")).toBe(true); expect(cashReversed()).toBe(0);
    expect(inventory().quantity).toBe(17);
  });
  it("reverses upfront-only partial refund in cash, with debt-first policy preserved", async () => {
    finance("partial", 0); const original = await caller().create(request("return-full-partial", 3)); await caller().reverse(reverse(original.id));
    expect(cashOut()).toBe(100_000); expect(cashReversed()).toBe(100_000); expect(rows("debts")[0].totalAmount).toBe("200000");
    expect(item().returnedQuantity).toBe(0); expect(inventory().quantity).toBe(17);
  });
  it("delivery full return and reversal restore one delivery and exact obligation after settlements", async () => {
    seed("cash", "delivery"); rows("delivery_companies").push({ id: "delivery-a", storeId: "store-a", totalDeliveries: 1, pendingBalanceDinar: -20_000 });
    rows("delivery_transactions").push({ id: "delivery-charge", storeId: "store-a", saleId: "sale-a", deliveryCompanyId: "delivery-a", amountDinar: 300_000 });
    const original = await caller().create(request("delivery-full-return", 3)); expect(rows("delivery_companies")[0].totalDeliveries).toBe(0);
    await caller().reverse(reverse(original.id)); expect(rows("delivery_companies")[0]).toMatchObject({ totalDeliveries: 1, pendingBalanceDinar: -20_000 }); expect(cashReversed()).toBe(0);
  });
  it("rejects sold/reserved stock, closed period and changed finance without partial effects", async () => {
    const original = await caller().create(request()); inventory().reservedQuantity = 18; const before = structuredClone(lab.rows);
    await expect(caller().reverse(reverse(original.id))).rejects.toMatchObject({ code: "CONFLICT" }); expect(lab.rows).toEqual(before);
    inventory().reservedQuantity = 0; rows("accounting_periods").push({ id: "closed", storeId: "store-a", status: "closed", periodStart: "2026-12-01", periodEnd: "2026-12-02" });
    await expect(caller().reverse(reverse(original.id))).rejects.toMatchObject({ code: "CONFLICT" }); expect(cashReversed()).toBe(0);
    finance("credit"); const financed = await caller().create(request()); rows("debts")[0].remainingAmount = "1";
    await expect(caller().reverse(reverse(financed.id))).rejects.toMatchObject({ code: "CONFLICT" }); expect(cashReversed()).toBe(0);
  });
  it("requires both return and accounting approval permissions", async () => {
    const original = await caller().create(request()); rows("user_permissions").push({ userId: "returns-only", returnsManage: true, accountingManage: false });
    await expect(returnsRouter.createCaller({ ...owner, user: { ...owner.user, userId: "returns-only", role: "user" } }).reverse(reverse(original.id))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(cashReversed()).toBe(0);
  });
  it("rollback on reversal journal failure retains original financial/inventory state and retry succeeds", async () => {
    const original = await caller().create(request()); const before = structuredClone(lab.rows); lab.failJournal = true;
    await expect(caller().reverse(reverse(original.id))).rejects.toThrow("synthetic posting fault"); expect(lab.rows).toEqual(before);
    lab.failJournal = false; await caller().reverse(reverse(original.id)); expect(cashReversed()).toBe(100_000);
  });
  it("refuses uncertain legacy evidence and later returns; newest-first correction remains possible", async () => {
    const first = await caller().create(request()); const second = await caller().create(request("return-second-intent"));
    await expect(caller().reverse(reverse(first.id))).rejects.toMatchObject({ code: "CONFLICT" });
    await caller().reverse(reverse(second.id)); await caller().reverse(reverse(first.id, "reverse-first-intent")); expect(inventory().quantity).toBe(17);
    rows("xm_return_postings").length = 0;
    await expect(caller().reverse(reverse(first.id, "legacy-evidence-key"))).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("serial identity must still be in stock and cannot have been resold or changed", async () => {
    seed(); item().productType = "phone"; item().quantity = 1; item().imei = "356789012345678";
    Object.assign(rows("sales")[0], { totalPriceDinar: 100_000, subtotalDinar: 100_000 }); rows("cash_register_transactions")[0].amountIQD = 100_000;
    Object.assign(inventory(), { productType: "phone", quantity: 1, status: "sold", saleId: "sale-a", imei: item().imei });
    const original = await caller().create(request()); expect(inventory().status).toBe("in_stock");
    inventory().imei = "356789012345679";
    await expect(caller().reverse(reverse(original.id))).rejects.toMatchObject({ code: "CONFLICT" }); expect(cashReversed()).toBe(0);
    inventory().imei = item().imei; inventory().status = "sold"; inventory().saleId = "another-sale";
    await expect(caller().reverse(reverse(original.id))).rejects.toMatchObject({ code: "CONFLICT" });
    inventory().status = "in_stock"; inventory().saleId = null;
    await caller().reverse(reverse(original.id)); expect(inventory()).toMatchObject({ status: "sold", saleId: "sale-a" });
  });
  it("reinstates only return-voided warranties and restores exact loyalty deltas with an audit compensation", async () => {
    rows("sales")[0].customerPhone = "07500000000";
    rows("loyalty_customers").push({ id: 5, storeId: "store-a", userId: "owner", customerProfileId: null, phone: "07500000000", totalPoints: 200, lifetimePoints: 300 });
    rows("points_transactions").push({ id: 1, storeId: "store-a", invoiceId: "sale-a", customerProfileId: null, customerPhone: "07500000000", reason: "purchase", pointsAdded: 300, pointsDeducted: 0 });
    rows("warranties").push({ id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: "item-a", status: "active", endDate: "2026-12-02" }, { id: "old-void", storeId: "store-a", saleId: "sale-a", saleItemId: "item-a", status: "voided", endDate: "2027-01-01" });
    const original = await caller().create(request("benefits-return-key", 3));
    expect(rows("loyalty_customers")[0].totalPoints).toBe(0); expect(rows("warranties")[0].status).toBe("voided");
    await caller().reverse({ ...reverse(original.id), reversalDate: "2026-12-03" });
    expect(rows("loyalty_customers")[0]).toMatchObject({ totalPoints: 200, lifetimePoints: 300 });
    expect(rows("points_transactions").filter(row => row.reason === "return").reduce((sum, row) => sum + row.pointsDeducted, 0)).toBe(0);
    expect(rows("warranties")[0].status).toBe("expired"); expect(rows("warranties")[1].status).toBe("voided");
  });
  it("closed till reversal fails atomically; missing reason/recovery approval and cross-store are refused", async () => {
    const original = await caller().create(request()); const before = structuredClone(lab.rows); lab.tillOpen = false;
    await expect(caller().reverse(reverse(original.id))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(lab.rows).toEqual(before);
    await expect(caller().reverse({ ...reverse(original.id), reason: " " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().reverse({ ...reverse(original.id), confirmRefundRecovered: false as any })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(returnsRouter.createCaller({ ...owner, user: { ...owner.user, storeId: "store-b" } }).reverse(reverse(original.id))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it.each(["cash", "electronic"])("daily money reads %s reversal as one actual recovery, not an extra accounting receipt", async method => {
    seed(method); const original = await caller().create(request()); await caller().reverse(reverse(original.id));
    const tillDay = rows("cash_register_transactions").filter(row => row.transactionType === "return_reversal");
    const journalDay = rows("journal_entries").filter(row => row.entryDate === "2026-12-02");
    const report = buildDailyMoneyReport({ date: "2026-12-02", today: "2026-12-02", generatedAt: new Date().toISOString(), storeName: "Synthetic", tillDay, journalDay, journalForTill: journalDay, tillForJournal: tillDay, sources: { "sale:sale-a": { method, saleType: "cash" } }, sessions: [], sessionTotals: [], names: {}, deferred: [], truncated: { till: false, journal: false } });
    expect(report.movements).toHaveLength(1); expect(report.movements[0]).toMatchObject({ direction: "in", amountIQD: 100_000 });
    expect(report.movements[0].channel).toBe(method === "cash" ? "cash" : "non_cash");
  });
  it("concurrent reversal keys for one original cannot recover money or remove stock twice", async () => {
    const original = await caller().create(request());
    const [a, b] = await Promise.all([caller().reverse(reverse(original.id, "reverse-tab-one-key")), caller().reverse(reverse(original.id, "reverse-tab-two-key"))]);
    expect(a).toEqual(b); expect(cashReversed()).toBe(100_000); expect(inventory().quantity).toBe(17);
  });
  it("refuses a changed receipt channel even when account totals and receipt IDs match", async () => {
    finance("credit"); const original = await caller().create(request()); const payment = rows("debt_payments")[0]; payment.paymentMethod = "cash";
    const before = structuredClone(lab.rows); await expect(caller().reverse(reverse(original.id))).rejects.toMatchObject({ code: "CONFLICT" }); expect(lab.rows).toEqual(before);
  });
});
