import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";

/** Actual synthetic SQL only; exact DB allowlist and production env prohibition. */
const url = process.env.REPORTS_TEST_DATABASE_URL || "";
const target = localTestDatabase(url);
const enabled = target !== null;
const holder = vi.hoisted(() => ({ db: null as any, pool: null as any }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get: (_target, key) => holder.db[key] }), schema: await import("../drizzle/schema"), pool: null,
  queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
// Permissions, accounting period, till, journal and ledger implementations are REAL.
vi.mock("./auth", () => ({ logAuditEvent: async () => undefined }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: async () => undefined }));
const A = "ps-test-a", B = "ps-test-b";
const ctx = (storeId = A, role: "store_admin" | "user" = "store_admin", userId = `owner-${storeId}`) => ({ req: {} as any, res: {} as any,
  user: { userId, storeId, role, name: "Synthetic owner" } });
let day = "";
let sales: ReturnType<(typeof import("./salesRouter"))["salesRouter"]["createCaller"]>;
let returns: ReturnType<(typeof import("./returnsRouter"))["returnsRouter"]["createCaller"]>;
let exchanges: ReturnType<(typeof import("./returnsRouter"))["exchangesRouter"]["createCaller"]>;
let debts: ReturnType<(typeof import("./debtRouter"))["debtRouter"]["createCaller"]>;
async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> { return (await holder.pool.query(text, params))[0] as T[]; }
async function cleanup() {
  for (const t of ["debt_payments", "debt_transactions"]) await q(`DELETE FROM ${t} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?))`, [A,B]);
  for (const t of ["installment_payments", "installment_transactions"]) await q(`DELETE FROM ${t} WHERE installment_id IN (SELECT id FROM installments WHERE store_id IN (?,?))`, [A,B]);
  for (const t of ["`returns`", "exchanges", "warranties", "points_transactions", "sale_items", "sales", "inventory_movements", "inventory", "debts", "installments", "delivery_transactions", "delivery_companies", "cash_register_transactions", "journal_entries", "journal_sequences", "cash_register_sessions", "accounting_periods"]) {
    await q(`DELETE FROM ${t} WHERE store_id IN (?,?)`, [A,B]);
  }
  await q("DELETE FROM user_permissions WHERE user_id LIKE 'ps-employee-%'");
  await q("DELETE FROM stores WHERE id IN (?,?)", [A,B]);
}
async function stock(id = "ps-phone-1", storeId = A, quantity = 1, productType = "phone") {
  await q("INSERT INTO inventory (id,store_id,name,product_type,quantity,status,item_status,purchase_price_dinar,total_cost_dinar) VALUES (?,?,?, ?,?,'in_stock','new',40000,40000)", [id,storeId,`Synthetic ${id}`,productType,quantity]);
  return id;
}
function input(patch: Record<string, unknown> = {}) { return {
  sellerName: "Synthetic seller", customerName: "Synthetic customer", saleDate: day, saleType: "partial" as const, paymentMethod: "cash" as const,
  paidNow: 30000, warrantyDays: 0, items: [{ inventoryId: "ps-phone-1", productType: "phone" as const, name: "Synthetic phone", quantity: 1, priceDinar: 100000, priceUSD: 0 }], ...patch,
}; }
async function make(patch: Record<string, unknown> = {}) {
  const result = await sales.create(input(patch) as any);
  const sale = await sales.getById(result.id);
  expect(sale).not.toBeNull();
  return sale!;
}
async function account(total = 50000, paid = 0, patch: Record<string, unknown> = {}) {
  const result = await debts.create({ customerName: "Synthetic customer", totalAmount: total, currency: "IQD", ...patch } as any);
  if (paid > 0) await debts.recordPayment({ debtId: result.id, amount: paid, paymentDate: day, paymentMethod: "transfer" });
  return result.id;
}
async function debtRow(id: string) { return (await q("SELECT * FROM debts WHERE id = ? AND store_id IN (?,?)", [id,A,B]))[0]; }
async function evidence(id: string) {
  const row = await debtRow(id);
  const [tx] = await q("SELECT COALESCE(SUM(amount),0) AS n FROM debt_transactions WHERE debt_id=?", [id]);
  const [pay] = await q("SELECT COALESCE(SUM(amount),0) AS n FROM debt_payments WHERE debt_id=?", [id]);
  expect(Number(tx.n) + Number(row.legacy_opening_total_amount || 0)).toBe(Number(row.total_amount));
  expect(Number(pay.n)).toBe(Number(row.paid_amount));
  expect(Number(row.total_amount) - Number(row.paid_amount)).toBe(Number(row.remaining_amount));
  return row;
}
async function cashTotals() {
  const [r] = await q("SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount_iqd ELSE 0 END),0) AS incoming, COALESCE(SUM(CASE WHEN direction='out' THEN amount_iqd ELSE 0 END),0) AS outgoing FROM cash_register_transactions WHERE store_id=?", [A]);
  return { incoming: Number(r.incoming), outgoing: Number(r.outgoing), net: Number(r.incoming)-Number(r.outgoing) };
}
async function snapshot() {
  const out: Record<string, any[]> = {};
  for (const table of ["sales", "sale_items", "`returns`", "exchanges", "inventory", "inventory_movements", "debts", "cash_register_transactions", "journal_entries", "journal_sequences"]) {
    out[table] = await q(`SELECT * FROM ${table} WHERE store_id IN (?,?) ORDER BY ${table === "journal_sequences" ? "store_id" : "id"}`, [A,B]);
  }
  for (const table of ["debt_transactions", "debt_payments"]) out[table] = await q(`SELECT * FROM ${table} WHERE debt_id IN (SELECT id FROM debts WHERE store_id IN (?,?)) ORDER BY id`, [A,B]);
  return out;
}
async function refund(sale: any, quantity = 1, amount?: number, itemId = sale.items[0].id) {
  return returns.create({ saleId: sale.id, saleItemId: itemId, returnDate: day, quantity, ...(amount === undefined ? {} : { refundAmountDinar: amount }) });
}
async function swap(sale: any, diff: number, inventoryId = "ps-phone-2", itemId = sale.items[0].id) {
  return exchanges.create({ saleId: sale.id, originalItemId: itemId, newInventoryId: inventoryId, exchangeDate: day, priceDifferenceDinar: diff });
}
async function voidSale(sale: any) { return sales.delete({ id: sale.id, reason: "Synthetic cancellation proof" }); }
async function closePeriod() { await q("INSERT INTO accounting_periods (id,store_id,period_start,period_end,status) VALUES ('ps-period',?,?,?,'closed')", [A,day,day]); }

 describe.skipIf(!enabled)("partial sales on explicitly allowlisted local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise"); const { drizzle } = await import("drizzle-orm/mysql2"); const schema = await import("../drizzle/schema");
    holder.pool = mysql.createPool({ uri: url, connectionLimit: 12 }); holder.db = drizzle(holder.pool, { schema, mode: "default" });
    expect((await q("SELECT DATABASE() AS db"))[0].db).toBe(target!.name);
    day = (await import("../shared/businessDate")).businessDate();
    sales = (await import("./salesRouter")).salesRouter.createCaller(ctx());
    const router = await import("./returnsRouter"); returns = router.returnsRouter.createCaller(ctx()); exchanges = router.exchangesRouter.createCaller(ctx());
    debts = (await import("./debtRouter")).debtRouter.createCaller(ctx());
    await cleanup();
  }, 30000);
  beforeEach(async () => {
    await cleanup(); (await import("./permissionMiddleware")).clearPermissionsCache();
    await q("INSERT INTO stores (id,name,owner_open_id,slug,exchange_rate) VALUES (?,'Partial Test A',?,?,1500),(?,'Partial Test B',?,?,1500)", [A,`owner-${A}`,A,B,`owner-${B}`,B]);
    await q("INSERT INTO cash_register_sessions (id,store_id,opened_by,session_date,status) VALUES ('ps-till-a',?,?,?,'open'),('ps-till-b',?,?,?,'open')", [A,`owner-${A}`,day,B,`owner-${B}`,day]);
    await stock(); await stock("ps-phone-2"); await stock("ps-phone-3"); await stock("ps-quantity", A, 10, "accessory"); await stock("ps-foreign",B);
  });
  afterAll(async () => { if (holder.pool) { try { await cleanup(); } finally { await holder.pool.end(); } } });

  it.each(["cash", "electronic"])("%s: remainder-only debt, upfront evidence, full invoice journal and received summary", async method => {
    const sale = await make({ paymentMethod: method, ...(method === "electronic" ? { paymentReference: " TRX-123 " } : {}) });
    expect(sale).toMatchObject({ totalPriceDinar: 100000, paidNowDinar: 30000, remainingDinar: 70000, remainingBalanceBasis: "financed_charge" });
    expect(await evidence(sale.linkedDebtId!)).toMatchObject({ total_amount: "70000.00", paid_amount: "0.00", remaining_amount: "70000.00" });
    expect(await q("SELECT * FROM debt_payments WHERE debt_id=?",[sale.linkedDebtId])).toHaveLength(0);
    const journal = await q("SELECT entry_type,debit_amount_iqd,reference_type,reference_id FROM journal_entries WHERE store_id=? ORDER BY sequence_number",[A]);
    expect(journal).toEqual([{entry_type:"sale_down_payment",debit_amount_iqd:30000,reference_type:"sale",reference_id:sale.id},{entry_type:"sale",debit_amount_iqd:100000,reference_type:"sale",reference_id:sale.id}]);
    expect(await cashTotals()).toEqual({incoming:method === "cash"?30000:0,outgoing:0,net:method === "cash"?30000:0});
    const summary = await sales.paymentSummary(); expect(Number(summary[method as "cash" | "electronic"].total)).toBe(30000); expect(Number(summary.partial.total)).toBe(100000);
    expect((await sales.pendingBalances()).debts.total).toBe(70000);
  });
  it.each([undefined,0,-1,0.5,100000,100001,Number.NaN,Number.POSITIVE_INFINITY])("rejects invalid paidNow %s atomically", async paidNow => {
    const before = await snapshot(); await expect(sales.create(input({paidNow}) as any)).rejects.toMatchObject({code:"BAD_REQUEST"}); expect(await snapshot()).toEqual(before);
  });
  it.each([undefined,"  ab ","x".repeat(101)])("electronic partial reference %s is rejected before financial writes", async paymentReference => {
    const before = await snapshot(); await expect(sales.create(input({paymentMethod:"electronic",paymentReference}) as any)).rejects.toMatchObject({code:"BAD_REQUEST"}); expect(await snapshot()).toEqual(before);
  });
  it.each([{saleType:"cash"},{installmentMonths:2},{installmentDownPayment:0},{deliveryCompanyId:"anything"},{deliveryFee:0}, {discountAmount:100001}, {items:[{inventoryId:"ps-phone-1",productType:"phone",name:"USD",quantity:1,priceDinar:100000,priceUSD:1}]}])("rejects incompatible partial fields %j", async patch => {
    const before=await snapshot(); await expect(sales.create(input(patch) as any)).rejects.toMatchObject({code:"BAD_REQUEST"}); expect(await snapshot()).toEqual(before);
  });
  it.each([0,20000,50000])("existing account paid=%i: preserves old payment, source and amount while financing remainder", async paid => {
    const id=await account(50000,paid); const original=await q("SELECT * FROM debt_payments WHERE debt_id=?",[id]);
    const sale=await make({existingDebtId:id}); expect(sale.linkedDebtId).toBe(id); expect(sale.remainingDinar).toBe(70000);
    expect(await evidence(id)).toMatchObject({total_amount:"120000.00",paid_amount:`${paid}.00`,remaining_amount:`${120000-paid}.00`});
    expect(await q("SELECT * FROM debt_payments WHERE debt_id=?",[id])).toEqual(original);
    await voidSale(sale); expect(await evidence(id)).toMatchObject({total_amount:"50000.00",paid_amount:`${paid}.00`,remaining_amount:`${50000-paid}.00`});
    expect(await cashTotals()).toMatchObject({outgoing:30000,net:0});
  });
  it("auto-links unique phone account, but names alone never silently merge", async () => {
    const id=await account(50000,20000,{customerPhone:"07700000000"});
    const sale=await make({customerPhone:"0770 000 0000"}); expect(sale.linkedDebtId).toBe(id);
    const separate=await make({items:[{inventoryId:"ps-phone-2",productType:"phone",name:"Other",quantity:1,priceDinar:100000,priceUSD:0}]}); expect(separate.linkedDebtId).not.toBe(id);
  });
  it("three repeated quantity returns use debt first and then upfront once; final void restores only unreturned inventory", async () => {
    const sale=await make({items:[{inventoryId:"ps-quantity",productType:"accessory",name:"Units",quantity:4,priceDinar:25000,priceUSD:0}]});
    for (const [remaining, cash] of [[45000,0],[20000,0],[0,5000]]) { await refund(sale); expect((await sales.getById(sale.id))!.remainingDinar).toBe(remaining); expect((await cashTotals()).outgoing).toBe(cash); await evidence(sale.linkedDebtId!); }
    await voidSale(sale); expect(await cashTotals()).toEqual({incoming:30000,outgoing:30000,net:0});
    expect((await q("SELECT quantity FROM inventory WHERE id='ps-quantity'"))[0].quantity).toBe(10);
    expect(await evidence(sale.linkedDebtId!)).toMatchObject({total_amount:"0.00",paid_amount:"0.00",remaining_amount:"0.00"});
    expect((await q("SELECT refundAmountDinar FROM `returns` WHERE saleId=?",[sale.id])).map(r=>r.refundAmountDinar)).toEqual([25000,25000,25000]);
  });
  it("discounted default returns are persisted at net value and full return then void cannot double refund", async () => {
    const sale=await make({discountAmount:10000}); await refund(sale);
    expect((await q("SELECT refundAmountDinar FROM `returns` WHERE saleId=?",[sale.id]))[0].refundAmountDinar).toBe(90000);
    expect(await cashTotals()).toMatchObject({outgoing:30000,net:0}); await voidSale(sale); expect((await cashTotals()).outgoing).toBe(30000);
    await evidence(sale.linkedDebtId!);
  });
  it("discounted repeated quantity defaults reconcile rounding and no excess revenue reversal", async () => {
    const sale=await make({paidNow:30,discountAmount:1,items:[{inventoryId:"ps-quantity",productType:"accessory",name:"Units",quantity:3,priceDinar:34,priceUSD:0}]});
    for(let i=0;i<3;i++) await refund(sale);
    expect((await q("SELECT SUM(refundAmountDinar) AS n FROM `returns` WHERE saleId=?",[sale.id]))[0].n).toBe("101");
    expect(await cashTotals()).toMatchObject({incoming:30,outgoing:30,net:0}); await evidence(sale.linkedDebtId!);
  });
  it("explicit gross refund is clamped and persisted to discounted remaining charge", async () => {
    const sale=await make({discountAmount:20000}); await refund(sale,1,100000);
    expect((await q("SELECT refundAmountDinar FROM `returns` WHERE saleId=?",[sale.id]))[0].refundAmountDinar).toBe(80000);
    await voidSale(sale); expect(await cashTotals()).toMatchObject({outgoing:30000,net:0}); await evidence(sale.linkedDebtId!);
  });
  it.each(["cash","electronic"])("%s later account payment and partial return then void: paid receipts plus signed refund evidence reconcile", async method => {
    const sale=await make({paymentMethod:method,...(method === "electronic"?{paymentReference:"TRX-paid"}:{})});
    await debts.recordPayment({debtId:sale.linkedDebtId!,amount:70000,paymentDate:day,paymentMethod:"cash"});
    const original=await q("SELECT * FROM debt_payments WHERE debt_id=? AND amount>0",[sale.linkedDebtId]);
    expect((await sales.getById(sale.id))!.remainingDinar).toBe(70000); // deliberately not an invented allocation
    expect((await sales.pendingBalances()).debts.total).toBe(0);
    await voidSale(sale); await evidence(sale.linkedDebtId!);
    expect(await q("SELECT * FROM debt_payments WHERE debt_id=? AND amount>0",[sale.linkedDebtId])).toEqual(original);
    expect((await q("SELECT amount,payment_method,notes FROM debt_payments WHERE debt_id=? AND amount<0",[sale.linkedDebtId]))[0]).toMatchObject({amount:"-70000.00",payment_method:"cash",notes:expect.stringContaining("مرجع الإلغاء")});
    expect(await cashTotals()).toEqual({incoming:method==="cash"?100000:70000,outgoing:method==="cash"?100000:70000,net:0});
  });
  it("shared-account later payments are retained on other invoices, refund only unavoidable account excess", async () => {
    const id=await account(50000,20000);
    // MySQL timestamps here are accurate to a second. A later payment must be
    // chronologically distinct, not ordered by its random receipt ID.
    await new Promise(resolve=>setTimeout(resolve,1100));
    const sale=await make({existingDebtId:id});
    await debts.recordPayment({debtId:id,amount:70000,paymentDate:day,paymentMethod:"cash"});
    await refund(sale,1,60000); expect(await evidence(id)).toMatchObject({total_amount:"60000.00",paid_amount:"60000.00",remaining_amount:"0.00"});
    expect((await cashTotals()).outgoing).toBe(30000); // only account overpayment; upfront retained
    await voidSale(sale); expect(await evidence(id)).toMatchObject({total_amount:"50000.00",paid_amount:"50000.00",remaining_amount:"0.00"});
    expect((await cashTotals()).outgoing).toBe(70000); // account excess 40k + original upfront 30k
    expect((await q("SELECT SUM(amount) AS n FROM debt_payments WHERE debt_id=? AND amount<0",[id]))[0].n).toBe("-40000.00");
  });
  it.each([20000,-20000,-80000])("exchange %i then void: sale/ledger update ordering, refund sign and inventory exact", async diff => {
    const sale=await make(); const exchange=await swap(sale,diff); const current=(await sales.getById(sale.id))!;
    expect(current.totalPriceDinar).toBe(100000+diff); expect(current.remainingDinar).toBe(Math.max(0,70000+diff));
    expect((await cashTotals()).outgoing).toBe(Math.max(0,-diff-70000)); await evidence(sale.linkedDebtId!);
    await voidSale(current); expect(await cashTotals()).toMatchObject({outgoing:30000,net:0}); await evidence(sale.linkedDebtId!);
    expect((await q("SELECT id,status FROM inventory WHERE id IN ('ps-phone-1','ps-phone-2') ORDER BY id")).map(r=>r.status)).toEqual(["in_stock","in_stock"]);
    expect((await q("SELECT COUNT(*) AS n FROM inventory_movements WHERE store_id=? AND inventory_item_id='ps-phone-1' AND movement_type='in'",[A]))[0].n).toBe(1);
    expect(exchange.newItemId).toBeTruthy();
  });
  it("positive exchange after an earlier return uses original state then new charge; replacement return plus void never over-refunds", async () => {
    const sale=await make({items:[{inventoryId:"ps-phone-1",productType:"phone",name:"Phone",quantity:1,priceDinar:60000,priceUSD:0},{inventoryId:"ps-phone-3",productType:"phone",name:"Other",quantity:1,priceDinar:40000,priceUSD:0}]});
    await refund(sale,1,40000,sale.items.find(i=>i.inventoryId==="ps-phone-3")!.id);
    const ex=await swap(sale,20000,"ps-phone-2",sale.items.find(i=>i.inventoryId==="ps-phone-1")!.id); const current=(await sales.getById(sale.id))!; expect(current.remainingDinar).toBe(50000);
    await refund(current,1,undefined,ex.newItemId); await voidSale(current); expect(await cashTotals()).toMatchObject({outgoing:30000,net:0}); await evidence(sale.linkedDebtId!);
  });
  it("negative exchange after paid account sends account refund OUT with append-only evidence", async () => {
    const sale=await make(); await debts.recordPayment({debtId:sale.linkedDebtId!,amount:70000,paymentDate:day,paymentMethod:"cash"});
    await swap(sale,-20000); expect((await cashTotals()).outgoing).toBe(20000); await evidence(sale.linkedDebtId!);
    const refundCash=await q("SELECT direction,amount_iqd FROM cash_register_transactions WHERE store_id=? AND transaction_type='exchange_adjustment'",[A]); expect(refundCash).toEqual([{direction:"out",amount_iqd:20000}]);
    await voidSale(sale); expect(await cashTotals()).toMatchObject({outgoing:100000,net:0}); await evidence(sale.linkedDebtId!);
  });
  it.each(["create","return","exchange","void"])("closed till: %s cash event rolls back all source/inventory/debt/journal changes", async kind => {
    const sale=kind === "create"?null:await make(); await q("UPDATE cash_register_sessions SET status='closed' WHERE store_id=?",[A]); const before=await snapshot();
    const action=kind === "create"?sales.create(input()):kind === "return"?refund(sale):kind === "exchange"?swap(sale,-80000):voidSale(sale);
    await expect(action).rejects.toMatchObject({code:"PRECONDITION_FAILED"}); expect(await snapshot()).toEqual(before);
  });
  it("closed till permits pure debt reduction/electronic upfront reversal, with no physical cash", async () => {
    const sale=await make({paymentMethod:"electronic",paymentReference:"TRX-no-cash"}); await q("UPDATE cash_register_sessions SET status='closed' WHERE store_id=?",[A]);
    await refund(sale,1,50000); await voidSale(sale); expect(await cashTotals()).toEqual({incoming:0,outgoing:0,net:0}); await evidence(sale.linkedDebtId!);
  });
  it.each(["create","return","exchange","void"])("closed period: %s rolls back every financial source", async kind => {
    const sale=kind === "create"?null:await make(); await closePeriod(); const before=await snapshot();
    const action=kind === "create"?sales.create(input()):kind === "return"?refund(sale):kind === "exchange"?swap(sale,20000):voidSale(sale);
    await expect(action).rejects.toMatchObject({code:"CONFLICT"}); expect(await snapshot()).toEqual(before);
  });
  it("real permission middleware blocks employees missing salesAdd/returnsManage/salesEdit/salesDelete", async () => {
    const {salesRouter}=await import("./salesRouter"); const {returnsRouter,exchangesRouter}=await import("./returnsRouter"); const sale=await make();
    await q("INSERT INTO user_permissions (id,user_id,sales_add,sales_edit,sales_delete,returns_manage) VALUES ('ps-perm-denied','ps-employee-denied',0,0,0,0)");
    const employee=ctx(A,"user","ps-employee-denied"); const before=await snapshot();
    await expect(salesRouter.createCaller(employee).create(input())).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(returnsRouter.createCaller(employee).create({saleId:sale.id,saleItemId:sale.items[0].id,returnDate:day})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(exchangesRouter.createCaller(employee).create({saleId:sale.id,originalItemId:sale.items[0].id,newInventoryId:"ps-phone-2",exchangeDate:day,priceDifferenceDinar:1})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(salesRouter.createCaller(employee).delete({id:sale.id,reason:"Denied cancellation"})).rejects.toMatchObject({code:"FORBIDDEN"}); expect(await snapshot()).toEqual(before);
  });
  it("cross-store inventory/account/source mutations and batch summaries never cross isolation boundary", async () => {
    const otherSales=(await import("./salesRouter")).salesRouter.createCaller(ctx(B)); const otherReturns=(await import("./returnsRouter")).returnsRouter.createCaller(ctx(B));
    const foreignDebt=await (await import("./debtRouter")).debtRouter.createCaller(ctx(B)).create({customerName:"Synthetic customer",totalAmount:50000});
    let before=await snapshot(); await expect(sales.create(input({existingDebtId:foreignDebt.id}) as any)).rejects.toMatchObject({code:"NOT_FOUND"}); expect(await snapshot()).toEqual(before);
    await expect(sales.create(input({items:[{inventoryId:"ps-foreign",productType:"phone",name:"Foreign",quantity:1,priceDinar:100000,priceUSD:0}]}) as any)).rejects.toMatchObject({code:"NOT_FOUND"}); expect(await snapshot()).toEqual(before);
    const sale=await make(); before=await snapshot();
    await expect(otherSales.delete({id:sale.id,reason:"Foreign cancellation"})).rejects.toMatchObject({code:"NOT_FOUND"});
    await expect(otherReturns.create({saleId:sale.id,saleItemId:sale.items[0].id,returnDate:day})).rejects.toMatchObject({code:"NOT_FOUND"}); expect(await otherSales.getById(sale.id)).toBeNull(); expect(await snapshot()).toEqual(before);
    // Corrupt orphan same-sale movement on a DIFFERENT same-store account must not pollute D.
    const decoy=await account(10000); await q("UPDATE debt_transactions SET sale_id=? WHERE debt_id=?",[sale.id,decoy]);
    expect((await sales.getById(sale.id))!.remainingDinar).toBe(70000); expect((await sales.list()).items.find(s=>s.id===sale.id)!.remainingDinar).toBe(70000);
  });
  it("rejects malformed partial linked account and impossible financed balance without changing inventory or evidence", async () => {
    const sale=await make(); await q("UPDATE debts SET direction='payable' WHERE id=?",[sale.linkedDebtId]); let before=await snapshot();
    await expect(voidSale(sale)).rejects.toMatchObject({code:"CONFLICT"}); expect(await snapshot()).toEqual(before);
    await q("UPDATE debts SET direction='receivable' WHERE id=?",[sale.linkedDebtId]); await q("UPDATE debt_transactions SET amount=110000 WHERE debt_id=?",[sale.linkedDebtId]); before=await snapshot();
    await expect(refund(sale)).rejects.toMatchObject({code:"CONFLICT"}); expect(await snapshot()).toEqual(before);
  });
  it("two concurrent returns of one phone have one winner and one money/inventory reversal", async () => {
    const sale=await make(); const result=await Promise.allSettled([refund(sale),refund(sale)]); expect(result.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect((await cashTotals()).outgoing).toBe(30000); expect(await q("SELECT * FROM `returns` WHERE saleId=?",[sale.id])).toHaveLength(1); await evidence(sale.linkedDebtId!);
  });
  it("concurrent quantity returns see latest financed charge after RR wait, with no missing cash refund", async () => {
    const sale=await make({items:[{inventoryId:"ps-quantity",productType:"accessory",name:"Units",quantity:2,priceDinar:50000,priceUSD:0}]});
    const result=await Promise.allSettled([refund(sale),refund(sale)]); expect(result.map(r=>r.status)).toEqual(["fulfilled","fulfilled"]);
    expect(await cashTotals()).toMatchObject({outgoing:30000,net:0}); await evidence(sale.linkedDebtId!);
  });
  it("concurrent return and void serialize; no double refunds or stock restoration", async () => {
    const sale=await make(); const result=await Promise.allSettled([refund(sale),voidSale(sale)]); expect(result.filter(r=>r.status==="fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(await cashTotals()).toMatchObject({outgoing:30000,net:0}); await evidence(sale.linkedDebtId!);
    expect((await q("SELECT COUNT(*) AS n FROM inventory_movements WHERE store_id=? AND inventory_item_id='ps-phone-1' AND movement_type='in'",[A]))[0].n).toBe(1);
  });
  it("account payment racing partial void preserves total/payment evidence in either serial order", async () => {
    const sale=await make(); await Promise.allSettled([debts.recordPayment({debtId:sale.linkedDebtId!,amount:70000,paymentDate:day,paymentMethod:"transfer"}),voidSale(sale)]);
    const row=await evidence(sale.linkedDebtId!); expect(row).toMatchObject({total_amount:"0.00",paid_amount:"0.00",remaining_amount:"0.00"});
    expect((await q("SELECT status FROM sales WHERE id=?",[sale.id]))[0].status).toBe("voided");
  });
  it("pending return finalization is idempotent and cannot cancel completed financial evidence", async () => {
    const sale=await make(); const pending=await returns.create({saleId:sale.id,saleItemId:sale.items[0].id,returnDate:day,status:"pending"});
    await returns.updateStatus({id:pending.id,status:"completed"}); await returns.updateStatus({id:pending.id,status:"completed"});
    expect((await cashTotals()).outgoing).toBe(30000); await evidence(sale.linkedDebtId!); const before=await snapshot();
    await expect(returns.updateStatus({id:pending.id,status:"cancelled"})).rejects.toMatchObject({code:"BAD_REQUEST"}); await expect(returns.delete(pending.id)).rejects.toMatchObject({code:"BAD_REQUEST"}); expect(await snapshot()).toEqual(before);
  });
  it("voided sale rejects subsequent return/exchange and duplicate void before new evidence", async () => {
    const sale=await make(); await voidSale(sale); const before=await snapshot();
    await expect(refund(sale)).rejects.toMatchObject({code:"BAD_REQUEST"}); await expect(swap(sale,1000)).rejects.toMatchObject({code:"BAD_REQUEST"}); await expect(voidSale(sale)).rejects.toMatchObject({code:"BAD_REQUEST"}); expect(await snapshot()).toEqual(before);
  });
  it("discount rounding across multiple 1-IQD lines totals exactly net invoice, independent of return order", async () => {
    const sale=await make({paidNow:1,discountAmount:1,items:[
      {inventoryId:"ps-phone-1",productType:"phone",name:"One",quantity:1,priceDinar:1,priceUSD:0},
      {inventoryId:"ps-phone-2",productType:"phone",name:"Two",quantity:1,priceDinar:1,priceUSD:0},
      {inventoryId:"ps-phone-3",productType:"phone",name:"Three",quantity:1,priceDinar:1,priceUSD:0},
    ]});
    for(const item of [...sale.items].reverse()) await refund(sale,1,undefined,item.id);
    expect(Number((await q("SELECT SUM(refundAmountDinar) AS n FROM `returns` WHERE saleId=?",[sale.id]))[0].n)).toBe(2);
    expect(await cashTotals()).toMatchObject({incoming:1,outgoing:1,net:0}); await evidence(sale.linkedDebtId!);
  });
  it("custom withheld refund remains withheld when later item uses default; remaining value is reversed only by void", async () => {
    const sale=await make({items:[{inventoryId:"ps-quantity",productType:"accessory",name:"Units",quantity:2,priceDinar:50000,priceUSD:0}]});
    await refund(sale,1,10000); await refund(sale);
    expect(Number((await q("SELECT SUM(refundAmountDinar) AS n FROM `returns` WHERE saleId=?",[sale.id]))[0].n)).toBe(60000);
    expect((await sales.getById(sale.id))!.remainingDinar).toBe(10000); expect((await cashTotals()).outgoing).toBe(0);
    await voidSale(sale); expect(await cashTotals()).toMatchObject({outgoing:30000,net:0}); await evidence(sale.linkedDebtId!);
  });
  it("later paid remainder then repeated refunds and void reconcile append-only receipts at every step", async () => {
    const sale=await make({items:[{inventoryId:"ps-quantity",productType:"accessory",name:"Units",quantity:4,priceDinar:25000,priceUSD:0}]});
    await debts.recordPayment({debtId:sale.linkedDebtId!,amount:70000,paymentDate:day,paymentMethod:"cash"});
    for(const out of [25000,50000,75000]) {await refund(sale); expect((await cashTotals()).outgoing).toBe(out); await evidence(sale.linkedDebtId!);}
    await voidSale(sale); expect(await cashTotals()).toEqual({incoming:100000,outgoing:100000,net:0}); await evidence(sale.linkedDebtId!);
    expect(await q("SELECT amount FROM debt_payments WHERE debt_id=? AND amount>0",[sale.linkedDebtId])).toEqual([{amount:"70000.00"}]);
  });
  it("partial method summaries add upfront to existing method totals and exclude foreign/voided upfront rows", async () => {
    await make(); await make({paymentMethod:"electronic",paymentReference:"TRX-mixed",items:[{inventoryId:"ps-phone-2",productType:"phone",name:"Two",quantity:1,priceDinar:100000,priceUSD:0}]});
    await sales.create(input({saleType:"cash",paidNow:undefined,items:[{inventoryId:"ps-phone-3",productType:"phone",name:"Three",quantity:1,priceDinar:50000,priceUSD:0}]}) as any);
    const summary=await sales.paymentSummary(); expect(Number(summary.cash.total)).toBe(80000); expect(Number(summary.electronic.total)).toBe(30000); expect(Number(summary.partial.total)).toBe(200000);
    const sale=(await sales.list()).items.find(s=>s.saleType==="partial"&&s.paymentMethod==="cash")!; await voidSale(sale);
    expect(Number((await sales.paymentSummary()).cash.total)).toBe(50000);
  });
  it("pending finalization racing void cannot double refund, deadlock, or restore stock twice", async () => {
    const sale=await make(); const pending=await returns.create({saleId:sale.id,saleItemId:sale.items[0].id,returnDate:day,status:"pending"});
    const result=await Promise.allSettled([returns.updateStatus({id:pending.id,status:"completed"}),voidSale(sale)]);
    expect(result.filter(r=>r.status==="rejected").every(r=>r.status==="rejected" && !String(r.reason).includes("Deadlock"))).toBe(true);
    expect(await cashTotals()).toMatchObject({outgoing:30000,net:0}); await evidence(sale.linkedDebtId!);
    expect((await q("SELECT COUNT(*) AS n FROM inventory_movements WHERE store_id=? AND inventory_item_id='ps-phone-1' AND movement_type='in'",[A]))[0].n).toBe(1);
  });
  it("two accounts' partial sales on shared customer debt concurrently reduce it without lost adjustments", async () => {
    const id=await account(50000,20000); const first=await make({existingDebtId:id});
    const second=await make({existingDebtId:id,items:[{inventoryId:"ps-phone-2",productType:"phone",name:"Two",quantity:1,priceDinar:100000,priceUSD:0}]});
    const result=await Promise.allSettled([voidSale(first),voidSale(second)]); expect(result.map(r=>r.status)).toEqual(["fulfilled","fulfilled"]);
    expect(await evidence(id)).toMatchObject({total_amount:"50000.00",paid_amount:"20000.00",remaining_amount:"30000.00"}); expect(await cashTotals()).toMatchObject({incoming:60000,outgoing:60000,net:0});
  });
  it("column bounds and unsupported partial exchange currencies fail before changing source state", async () => {
    const before=await snapshot();
    await expect(sales.create(input({paidNow:1,items:[{inventoryId:"ps-quantity",productType:"accessory",name:"Large",quantity:2,priceDinar:2000000000,priceUSD:0}]}) as any)).rejects.toMatchObject({code:"BAD_REQUEST"}); expect(await snapshot()).toEqual(before);
    const sale=await make(); const state=await snapshot();
    await expect(exchanges.create({saleId:sale.id,originalItemId:sale.items[0].id,newInventoryId:"ps-phone-2",exchangeDate:day,priceDifferenceDinar:2000000000})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(exchanges.create({saleId:sale.id,originalItemId:sale.items[0].id,newInventoryId:"ps-phone-2",exchangeDate:day,priceDifferenceDinar:0,priceDifferenceUSD:1})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(returns.create({saleId:sale.id,saleItemId:sale.items[0].id,returnDate:day,refundAmountDinar:0.5})).rejects.toMatchObject({code:"BAD_REQUEST"}); expect(await snapshot()).toEqual(state);
  });

  it("missing source debt or upfront evidence is not treated as additional refundable paid money", async () => {
    const sale=await make(); await q("DELETE FROM debt_transactions WHERE debt_id=?",[sale.linkedDebtId]); let before=await snapshot();
    await expect(voidSale(sale)).rejects.toMatchObject({code:"CONFLICT"}); expect(await snapshot()).toEqual(before);
    await q("INSERT INTO debt_transactions (id,debt_id,type,amount,transaction_date,sale_id) VALUES ('ps-restored-source',?,'purchase',70000,?,?)",[sale.linkedDebtId,day,sale.id]);
    await q("DELETE FROM journal_entries WHERE store_id=? AND entry_type='sale_down_payment'",[A]); before=await snapshot();
    await expect(refund(sale)).rejects.toMatchObject({code:"CONFLICT"}); expect(await snapshot()).toEqual(before);
  });
  it("fractional account overpayment cannot be truncated into an incorrect IQD till refund", async () => {
    // Phase E Batch 4 (DEB-04): the API now rejects fractional IQD, so the legacy fractional payment is seeded by SQL,
    // exactly as pre-fix data would look; the void must still refuse to truncate it into a whole-dinar till refund.
    const sale=await make(); const debtId=sale.linkedDebtId!;
    await q("INSERT INTO debt_payments (id,debt_id,amount,payment_date,payment_method) VALUES (?,?,0.25,?,'transfer')",[`${debtId}-legacy-fraction`,debtId,day]);
    await q("UPDATE debts SET paid_amount=paid_amount+0.25, remaining_amount=remaining_amount-0.25 WHERE id=? AND store_id=?",[debtId,A]);
    const before=await snapshot();
    await expect(voidSale(sale)).rejects.toMatchObject({code:"CONFLICT"}); expect(await snapshot()).toEqual(before);
  });

  it("concurrent partial create and void on a shared account has no lost balance or successful half-posting", async () => {
    const id=await account(50000,20000); const sale=await make({existingDebtId:id});
    const result=await Promise.allSettled([voidSale(sale),make({existingDebtId:id,items:[{inventoryId:"ps-phone-2",productType:"phone",name:"Two",quantity:1,priceDinar:100000,priceUSD:0}]})]);
    const row=await evidence(id);
    const newSale=result[1].status==="fulfilled"?result[1].value:null;
    const expected=50000+(result[0].status==="fulfilled"?0:70000)+(newSale?70000:0);
    expect(Number(row.total_amount)).toBe(expected);
    expect(Number(row.paid_amount)).toBe(20000);
    expect(result.map(r=>r.status)).toEqual(["fulfilled","fulfilled"]);
  });

});
