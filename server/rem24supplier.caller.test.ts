import { beforeEach, describe, expect, it, vi } from "vitest";

const lab = vi.hoisted(() => {
  const tables: Record<string, any> = {};
  const table = (name: string) => tables[name] ??= new Proxy({ __name: name }, { get: (target: any, key: string) => key in target ? target[key] : { table: name, column: key } });
  return { table, rows: {} as Record<string, any[]>, closed: false, failJournal: false, cashClosed: false, failReceipt: false, failReversalRead: false, calls: [] as string[], serial: Promise.resolve() as Promise<any> };
});
const sqlTag: any = (strings: any, ...values: any[]) => ({ strings: Array.from(strings), values });
sqlTag.raw = (value: string) => ({ strings: [value], values: [] });
sqlTag.join = (values: any[]) => values;
function valueOf(column: any, row: any) {
  if (column?.table === "supplierPayments" && row.payment) return row.payment[column.column];
  if (column?.table === "financialReversals" && row.reversal) return row.reversal[column.column];
  return row[column.column];
}
function match(condition: any, row: any): boolean { return typeof condition === "function" ? condition(row) : true; }
function sqlAmount(value: any, row: any) {
  if (!value?.strings) return value;
  const source = value.values[0];
  const base = source?.column ? Number(row[source.column] || 0) : 0;
  const amount = Number(value.values[1] || 0);
  return value.strings.join("").includes(" - ") ? base - amount : base + amount;
}
function rows(name: string) { return lab.rows[name] ??= []; }
const tx: any = {
  select: () => {
    let name = "", condition: any, joined = false;
    const chain: any = {};
    for (const method of ["orderBy", "limit", "for", "offset"]) chain[method] = () => chain;
    chain.from = (table: any) => { name = table.__name; return chain; };
    chain.where = (value: any) => { condition = value; return chain; };
    chain.innerJoin = () => { joined = true; return chain; };
    chain.then = (resolve: any, reject: any) => {
      lab.calls.push(`select:${name}`);
      if (name === "financialReversals" && lab.failReversalRead) return Promise.reject(new Error("synthetic reversal read failure")).then(resolve, reject);
      const selected = joined ? rows(name).flatMap(reversal => rows("supplierPayments").filter(payment => payment.id === reversal.sourceId).map(payment => ({ reversal, payment }))) : rows(name);
      return Promise.resolve(selected.filter(row => match(condition, row)).map(row => ({ ...row }))).then(resolve, reject);
    };
    return chain;
  },
  insert: (table: any) => ({ values: (value: any) => {
    const insert = () => { lab.calls.push(`insert:${table.__name}`); rows(table.__name).push({ ...value, ...(table.__name === "receipts" ? { result: null } : {}) }); return {}; };
    return {
      then: (resolve: any, reject: any) => Promise.resolve().then(insert).then(resolve, reject),
      onDuplicateKeyUpdate: async () => { if (!rows(table.__name).some(row => row.storeId === value.storeId && row.kind === value.kind && row.requestId === value.requestId)) insert(); },
    };
  } }),
  update: (table: any) => ({ set: (data: any) => ({ where: async (condition: any) => {
    if (table.__name === "receipts" && lab.failReceipt) throw new Error("synthetic receipt failure");
    let count = 0;
    for (const row of rows(table.__name).filter(row => match(condition, row))) {
      const next = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, sqlAmount(value, row)]));
      Object.assign(row, next); count++;
    }
    lab.calls.push(`update:${table.__name}`); return [{ affectedRows: count }];
  } }) }),
  execute: async (statement: any) => {
    const { sql: text, params } = statementQuery(statement);
    if (text.includes("SELECT VERSION()")) return [[{ engine_version: "8.0.36" }], []];
    if (text.includes("supplier_purchases p")) {
      const parent = rows("suppliers").find(row => params.includes(row.storeId) && params.includes(row.id));
      const storeId = parent?.storeId, supplierId = parent?.id;
      const own = (row: any) => row.storeId === storeId && row.supplierId === supplierId;
      const purchases = rows("supplierPurchases").filter(own), payments = rows("supplierPayments").filter(own);
      const reversals = rows("financialReversals").filter(row => row.storeId === storeId && row.sourceType === "supplier_payment").flatMap(reversal => payments.filter(payment => payment.id === reversal.sourceId).map(payment => ({ reversal, payment })));
      return [supplierStatementSqlResult(statement, { purchases, payments, reversals }), []];
    }
    const amount = Number(statement.values.find((value: any) => typeof value === "number") || 0);
    const supplier = rows("suppliers")[0];
    const currency = text.includes("balance_usd") || statement.values.includes("balance_usd") ? "USD" : "IQD";
    const column = currency === "USD" ? "balanceUSD" : "balanceIQD";
    supplier[column] = Number(supplier[column] || 0) + (text.includes(" - ") ? -amount : amount);
    lab.calls.push("execute:supplierBalance"); return [{ affectedRows: 1 }];
  },
};
vi.mock("./db", () => ({ db: { ...tx, transaction: async (callback: any) => {
  const run = async () => { const before = structuredClone(lab.rows); try { return await callback(tx); } catch (error) { lab.rows = before; throw error; } };
  const promise = lab.serial.then(run); lab.serial = promise.catch(() => undefined); return promise;
} }, schema: new Proxy({}, { get: (_target, name: string) => lab.table(name) }) }));
vi.mock("../drizzle/operationReceipts", () => ({ operationReceipts: lab.table("receipts") }));
vi.mock("../drizzle/rem24opening", () => ({ supplierOpeningProofs: lab.table("openingProofs") }));
vi.mock("drizzle-orm", async importOriginal => ({ ...await importOriginal<any>(),
  eq: (column: any, value: any) => (row: any) => valueOf(column, row) === value,
  ne: (column: any, value: any) => (row: any) => row[column.column] !== value,
  and: (...conditions: any[]) => (row: any) => conditions.every(condition => match(condition, row)),
  or: (...conditions: any[]) => (row: any) => conditions.some(condition => match(condition, row)),
  gte: (column: any, value: any) => (row: any) => Number(row[column.column]) >= Number(value),
  inArray: (column: any, values: any[]) => (row: any) => values.includes(row[column.column]),
  isNull: (column: any) => (row: any) => row[column.column] == null,
  sql: sqlTag,
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, middleware: t.middleware, protectedProcedure: t.procedure.use(({ ctx, next }: any) => { if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED" }); return next({ ctx }); }) };
});
vi.mock("./accountingPeriodGuard", async () => {
  const { TRPCError } = await import("@trpc/server");
  return { assertAccountingPeriodOpen: async () => { lab.calls.push("period"); if (lab.closed) throw new TRPCError({ code: "PRECONDITION_FAILED" }); } };
});
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => { lab.calls.push("finance-lock"); } }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: async () => ({ userId: "owner", employeeId: null }) }));
vi.mock("./imeiGuard", () => ({ normalizeImei: (value: string) => value?.trim() || "", assertImeisAvailable: async () => undefined }));
vi.mock("./middleware/auditTrail", () => ({ auditPurchaseCreate: (options: any) => options.next() }));
vi.mock("./financePostingService", async () => {
  const { TRPCError } = await import("@trpc/server");
  return {
    addCashTransaction: vi.fn(),
    requireCashTransaction: async (input: any) => { if (lab.cashClosed) throw new TRPCError({ code: "PRECONDITION_FAILED" }); const row = { id: `cash-${rows("cash").length}`, ...input, executor: undefined }; rows("cash").push(row); return row; },
    addJournalEntry: async (input: any) => { if (lab.failJournal) throw new Error("synthetic journal failure"); const row = { id: `journal-${rows("journal").length}`, ...input, executor: undefined }; rows("journal").push(row); return row; },
  };
});
const { statementQuery, supplierStatementSqlResult } = await import("./statementSqlTransport.mock");
const { supplierPurchasesRouter, supplierPaymentsRouter } = await import("./supplierRouter");
const context: any = { req: {}, res: {}, user: { storeId: "store-a", userId: "owner", role: "store_admin", name: "synthetic owner" } };
const purchase = (requestId?: string, overrides: any = {}) => ({ requestId, supplierId: "supplier-a", purchaseDate: "2026-12-10", productType: "accessory" as const, name: "synthetic cable", quantity: 10, purchaseCurrency: "IQD" as const, priceOriginal: 200000, ...overrides });
const payment = (requestId?: string, overrides: any = {}) => ({ requestId, supplierId: "supplier-a", paymentDate: "2026-12-11", paymentCurrency: "IQD" as const, amountOriginal: 500000, paymentMethod: "cash" as const, ...overrides });
const purchases = supplierPurchasesRouter.createCaller(context);
const payments = supplierPaymentsRouter.createCaller(context);
beforeEach(() => {
  lab.rows = { suppliers: [{ id: "supplier-a", storeId: "store-a", name: "synthetic supplier", balanceIQD: 2000000, balanceUSD: 2000000 }], stores: [{ id: "store-a", exchangeRate: 1500 }] };
  lab.closed = false; lab.failJournal = false; lab.cashClosed = false; lab.failReceipt = false; lab.failReversalRead = false; lab.calls.length = 0; lab.serial = Promise.resolve();
});
describe("supplier commands execute inside the supplied operation receipt transaction", () => {
  it("replays the 10-unit 2,000,000 IQD purchase without a second document, quantity or movement", async () => {
    const first = await purchases.create(purchase("purchase-0001"));
    const second = await purchases.create(purchase("purchase-0001"));
    expect(second).toEqual(first); expect(rows("supplierPurchases")).toHaveLength(1);
    expect(rows("inventory")[0].quantity).toBe(10); expect(rows("inventoryMovements")).toHaveLength(1);
    expect(rows("suppliers")[0].balanceIQD).toBe(4000000);
  });
  it("replays a 500,000 payment once, preserving 1,500,000 payable, one journal and one cash effect", async () => {
    const first = await payments.create(payment("payment-0001"));
    lab.closed = true; // committed receipt recovery is valid even after period closure
    expect(await payments.create(payment("payment-0001"))).toEqual(first);
    expect(rows("supplierPayments")).toHaveLength(1); expect(rows("suppliers")[0].balanceIQD).toBe(1500000);
    expect(rows("cash")).toHaveLength(1); expect(rows("journal")).toHaveLength(1);
    expect(lab.calls.filter(call => call === "period")).toHaveLength(1);
  });
  it("rejects changed content under the same key and allows identical legitimate purchases under different keys", async () => {
    await purchases.create(purchase("purchase-0001"));
    await expect(purchases.create(purchase("purchase-0001", { quantity: 9 }))).rejects.toMatchObject({ code: "CONFLICT" });
    await purchases.create(purchase("purchase-0002")); expect(rows("supplierPurchases")).toHaveLength(2);
  });
  it.each(["IQD", "USD"] as const)("preserves %s cash, credit and partial purchase effects on replay", async currency => {
    for (const method of ["cash", "credit", "partial"] as const) {
      const input = purchase(`purchase-${currency}-${method}`, { purchaseCurrency: currency, priceOriginal: 10, payment: { method, ...(method === "partial" ? { paidAmount: 40 } : {}) } });
      const result = await purchases.create(input); expect(await purchases.create(input)).toEqual(result);
    }
    expect(rows("supplierPurchases")).toHaveLength(3); expect(rows("inventoryMovements")).toHaveLength(3);
    expect(rows("supplierPayments")).toHaveLength(2); expect(rows("cash")).toHaveLength(2); expect(rows("journal")).toHaveLength(2); expect(rows("purchasePaymentTerms")).toHaveLength(3);
  });
  it("serializes same-key concurrent callers in the synthetic transaction executor", async () => {
    const [a, b] = await Promise.all([payments.create(payment("payment-0001")), payments.create(payment("payment-0001"))]);
    expect(a).toEqual(b); expect(rows("supplierPayments")).toHaveLength(1); expect(rows("journal")).toHaveLength(1);
  });
  it("rolls back business effects and receipt on journal or receipt write failure", async () => {
    lab.failJournal = true; await expect(payments.create(payment("payment-0001"))).rejects.toThrow();
    expect(rows("supplierPayments")).toHaveLength(0); expect(rows("cash")).toHaveLength(0); expect(rows("receipts")).toHaveLength(0);
    lab.failJournal = false; lab.failReceipt = true; await expect(payments.create(payment("payment-0001"))).rejects.toThrow();
    expect(rows("supplierPayments")).toHaveLength(0); expect(rows("journal")).toHaveLength(0); expect(rows("suppliers")[0].balanceIQD).toBe(2000000);
    lab.failReceipt = false; await payments.create(payment("payment-0001")); expect(rows("supplierPayments")).toHaveLength(1);
  });
  it("rejects foreign suppliers, overpayment, closed cash and closed periods without financial effects", async () => {
    await expect(payments.create(payment("payment-foreign", { supplierId: "foreign" }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(payments.create(payment("payment-over", { amountOriginal: 2000001 }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    lab.cashClosed = true; await expect(payments.create(payment("payment-cash"))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    lab.cashClosed = false; lab.closed = true; await expect(purchases.create(purchase("purchase-closed"))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(rows("journal")).toHaveLength(0); expect(rows("cash")).toHaveLength(0); expect(rows("receipts")).toHaveLength(0);
  });
  it("keeps legacy unkeyed callers operational without falsely claiming replay protection", async () => {
    await payments.create(payment()); await payments.create(payment()); expect(rows("supplierPayments")).toHaveLength(2); expect(rows("receipts")).toHaveLength(0);
  });
  it.each(["cash", "bank_transfer"] as const)("quarantines contradictory historical %s evidence without inventing a refund", async paymentMethod => {
    const source = await payments.create(payment("channel-0001", { paymentMethod, reference: "SYN-T" }));
    rows("supplierPayments")[0].cashTransactionId = paymentMethod === "bank_transfer" ? "conflicting-cash" : null;
    const before = structuredClone([rows("suppliers"), rows("cash"), rows("journal"), rows("receipts")]);
    await expect(payments.void({id: source.id,requestId:"reverse-mismatch",reason:"channel reconciliation",reversalDate:"2026-12-12"})).rejects.toMatchObject({code:"CONFLICT"});
    expect(rows("financialReversals")).toHaveLength(0);
    expect([rows("suppliers"), rows("cash"), rows("journal"), rows("receipts")]).toEqual(before);
  });
  it("reverses a transfer once, links original history, and never records physical cash", async () => {
    const source = await payments.create(payment("payment-bank", { paymentMethod: "bank_transfer", reference: "SYN-001" }));
    const input = { id: source.id, requestId: "reversal-0001", reason: "synthetic error", reversalDate: "2026-12-12" };
    const first = await payments.void(input); expect(await payments.void(input)).toEqual(first);
    await expect(payments.void({ ...input, requestId: "reversal-0002" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(rows("supplierPayments")).toHaveLength(1); expect(rows("financialReversals")).toHaveLength(1); expect(rows("cash")).toHaveLength(0); expect(rows("journal")).toHaveLength(2);
    const history = await payments.list(); expect(history[0].status).toBe("reversed"); expect(history[0].reversal.id).toBe(first.reversalId);
    expect(rows("suppliers")[0].balanceIQD).toBe(2000000);
  });
  it("uses the shared projection in the actual accountStatement procedure, including stored discrepancy and chronology", async () => {
    lab.rows.supplierPurchases = [{ id: "p", storeId: "store-a", supplierId: "supplier-a", name: "synthetic", quantity: 1, purchaseCurrency: "IQD", priceOriginal: "100", purchaseDate: "2026-12-10", createdAt: "2026-12-10T10:00:00Z" }];
    lab.rows.supplierPayments = [{ id: "pay", storeId: "store-a", supplierId: "supplier-a", paymentCurrency: "IQD", amountOriginal: "40", paymentDate: "2026-12-10", createdAt: "2026-12-10T09:00:00Z" }];
    lab.rows.financialReversals = [{ id: "rev", storeId: "store-a", sourceType: "supplier_payment", sourceId: "pay", reversalDate: "2026-12-11", reason: "synthetic correction" }];
    lab.rows.suppliers[0].balanceIQD = 150;
    const result = await payments.accountStatement({ supplierId: "supplier-a", dateFrom: "2026-12-10", dateTo: "2026-12-10" });
    expect(result.timeline.map(row => row.type)).toEqual(["payment", "purchase"]);
    expect(result.summary).toMatchObject({ openingBalanceIQD: 0, closingBalanceIQD: 60, currentBalanceIQD: 100, storedBalanceIQD: 150, reconciliationDifferenceIQD: 50 });
    expect(result.timeline[0].reversal?.id).toBe("rev");
    await expect(payments.accountStatement({ supplierId: "foreign" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("allows purchasesView statement access without accountingView but denies purchasesManage commands", async () => {
    lab.rows.userPermissions = [{ userId: "view-only-supplier-agent", purchasesView: true, purchasesManage: false, accountingView: false }];
    const ctx = { ...context, user: { ...context.user, role: "user", userId: "view-only-supplier-agent" } };
    const reader = supplierPaymentsRouter.createCaller(ctx);
    expect((await reader.accountStatement({ supplierId: "supplier-a" })).supplier.id).toBe("supplier-a");
    await expect(reader.create(payment("payment-forbidden"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(reader.void({ id: "pay", reason: "synthetic" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(rows("receipts")).toHaveLength(0); expect(rows("supplierPayments")).toHaveLength(0);
  });
  it("fails history closed when reversal evidence cannot load", async () => {
    await payments.create(payment("payment-0001")); lab.failReversalRead = true;
    await expect(payments.list()).rejects.toThrow("synthetic reversal read failure");
  });
  it("requires a reason and open date for financial correction and preserves before/after evidence atomically", async () => {
    const source = await purchases.create(purchase("purchase-0001"));
    await expect(purchases.update({ id: source.id, data: { priceOriginal: 240000 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(rows("supplierPurchases")[0].priceOriginal).toBe("200000");
    const correction = { requestId: "correction-0001", id: source.id, data: { priceOriginal: 240000 }, correctionReason: "synthetic difference", correctionDate: "2026-12-12" };
    lab.closed = true; await expect(purchases.update(correction)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    lab.closed = false; const result = await purchases.update(correction);
    const audit = JSON.parse(rows("auditLog")[0].details);
    expect(audit.before.priceOriginal).toBe("200000"); expect(audit.after.priceOriginal).toBe("240000"); expect(audit.effectiveDate).toBe("2026-12-12"); expect(audit.historicalSaleCostRecalculated).toBe(false);
    expect(audit.version).toBe(2); expect(audit.delta).toBe(400000);
    expect(rows("supplierPurchases")[0].priceOriginal).toBe("200000");
    expect(rows("suppliers")[0].balanceIQD).toBe(4400000);
    expect(rows("inventory")[0].purchasePriceDinar).toBe(240000);
    expect(await purchases.update(correction)).toEqual(result);
    expect(rows("auditLog")).toHaveLength(1);
    expect(rows("suppliers")[0].balanceIQD).toBe(4400000);
  });
});
