import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const h = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>, denied: "", cashClosed: false, failInsert: "", failJournal: false,
  cash: [] as any[], journal: [] as any[], locks: [] as string[], queries: [] as any[], executeReplies: [] as any[][],
  periods: [] as any[], periodClosed: false, sequence: 0, options: [] as any[],
}));
const dialect = new MySqlDialect();
function tableName(t: any) { return getTableName(t); }
function whereMatches(row: any, predicate: SQL | undefined) {
  if (!predicate) return true;
  const { sql, params } = dialect.sqlToQuery(predicate);
  const matches = [...sql.matchAll(/`[^`]+`\.`([^`]+)`\s*=\s*\?/g)];
  let offset = 0;
  return matches.every(m => {
    const snake = m[1];
    const key = ({ operation_type: "kind", result_json: "result" } as Record<string,string>)[snake] || snake.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    return row[key] === params[offset++];
  });
}
function query(selection?: any) {
  let table: any, predicate: any, max = Infinity, skip = 0, order: any[] = [];
  const resolve = () => {
    let result = (h.rows[tableName(table)] || []).filter(r => whereMatches(r, predicate));
    // Deterministic ID ordering is sufficient for this adapter; SQL ordering is asserted separately.
    if (order.length) result = [...result].sort((a,b) => a.id.localeCompare(b.id));
    result = result.slice(skip, skip + max);
    if (selection) result = result.map(r => Object.fromEntries(Object.entries(selection).map(([k, col]: any) => [k, r[col.name.replace(/_([a-z])/g, (_: any,c: string)=>c.toUpperCase())]])));
    return result.map(r => ({ ...r }));
  };
  const q: any = {
    from: (t: any) => { table = t; return q; }, where: (w: any) => { predicate = w; return q; },
    orderBy: (...o: any[]) => { order = o; return q; }, limit: (n: number) => { max = n; return q; }, offset: (n: number) => { skip=n; return q; },
    for: () => { h.locks.push(tableName(table)); return q; },
    then: (resolvePromise: any, reject: any) => Promise.resolve().then(resolve).then(resolvePromise, reject),
  };
  return q;
}
const executor: any = {
  select: (selection: any) => query(selection),
  insert: (t: any) => ({ values: (row: any) => {
    const name = tableName(t);
    const insert = (duplicate: boolean) => {
      if (h.failInsert === name) throw Error("injected insert failure");
      const rows = h.rows[name] ||= [];
      const existing = rows.find(r => r.id === row.id || (name === "xm_operation_receipts" && r.storeId === row.storeId && r.kind === row.kind && r.requestId === row.requestId));
      if (existing) { if (duplicate) return [{ affectedRows: 0 }]; throw Error("duplicate source"); }
      rows.push({ ...row, ...(name === "xm_operation_receipts" ? { result: null } : {}) });
      return [{ affectedRows: 1 }];
    };
    return { onDuplicateKeyUpdate: () => Promise.resolve().then(() => insert(true)), then: (r: any,j: any) => Promise.resolve().then(() => insert(false)).then(r,j) };
  }}),
  update: (t: any) => ({ set: (data: any) => ({ where: async (predicate: SQL) => {
    let affectedRows = 0;
    for (const row of h.rows[tableName(t)] || []) {
      if (!whereMatches(row,predicate)) continue;
      if (tableName(t) === "xm_operation_receipts" && row.result !== null) continue;
      affectedRows++;
      for (const [key,value] of Object.entries(data)) {
        if (value instanceof SQL) {
          const compiled = dialect.sqlToQuery(value);
          row[key] = Number(row[key]) + (compiled.sql.includes(" - ") ? -1 : 1) * Number(compiled.params[0]);
        } else row[key] = value;
      }
    }
    return [{ affectedRows }];
  }}) }),
  execute: async (sql: SQL) => { h.queries.push(dialect.sqlToQuery(sql)); return [h.executeReplies.shift() || []]; },
};
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema"), db: {
  ...executor,
  transaction: async (callback: any, options: any) => {
    const before = structuredClone(h.rows); const cash = [...h.cash], journal = [...h.journal];
    h.options.push(options);
    try { return await callback(executor); } catch (error) { h.rows=before; h.cash=cash; h.journal=journal; throw error; }
  },
} }));
vi.mock("./trpc", async () => { const { initTRPC } = await import("@trpc/server"); const t = initTRPC.context<any>().create(); return { router: t.router, protectedProcedure: t.procedure }; });
vi.mock("./permissionMiddleware", async () => { const { initTRPC, TRPCError } = await import("@trpc/server"); const t = initTRPC.context<any>().create(); return { requirePermission: (permission: string) => t.middleware(({ next }: any) => { if (h.denied === permission) throw new TRPCError({ code: "FORBIDDEN" }); return next(); }) }; });
vi.mock("./unifiedGate", () => ({ isUnifiedOn: () => false }));
vi.mock("./unifiedDeliveryGuard", () => ({ assertDeliveryDistinct: vi.fn(), assertDeliveryUpdate: vi.fn() }));
vi.mock("./accountingPeriodGuard", async () => { const { TRPCError } = await import("@trpc/server"); return { parseCanonicalBusinessDate: (v: string) => v, assertAccountingPeriodOpen: async (p: any) => { h.periods.push(p); if (h.periodClosed) throw new TRPCError({ code: "CONFLICT" }); } }; });
vi.mock("./financePostingService", async () => { const { TRPCError } = await import("@trpc/server"); return {
  addCashTransaction: async (p: any) => { if (h.cashClosed) return null; const id=`cash-${++h.sequence}`; h.cash.push({ ...p, id }); return { id }; },
  requireCashTransaction: async (p: any) => { if (h.cashClosed) throw new TRPCError({ code: "PRECONDITION_FAILED" }); const id=`cash-${++h.sequence}`; h.cash.push({ ...p,id }); return { id }; },
  addJournalEntry: async (p: any) => { if (h.failJournal) throw Error("injected journal failure"); const id=`journal-${++h.sequence}`; h.journal.push({ ...p,id }); return { id }; },
}; });
const { deliveryRouter } = await import("./deliveryRouter");
const caller = (storeId="store-a") => deliveryRouter.createCaller({ user: { userId: "owner-a", storeId, role: "store_admin" }, req:{}, res:{} } as any);
const company = (pending=150000) => ({ id: "company-a", storeId:"store-a", name:"شركة اختبار", pendingBalanceDinar:pending, pendingBalanceUSD:0 });
const base = { companyId:"company-a", amountDinar:145000, feeDinar:5000, feeReason:"أجرة معتمدة جديدة", settlementDate:"2026-12-24" };
const list = (name: string) => h.rows[name] || [];
const expenseTotal = () => list("expenses").reduce((n,r)=>n+r.amountDinar,0);
const shipment = (extra: any = {}) => ({ id:"shipment-a", storeId:"store-a", saleId:"sale-a", companyId:"company-a", state:"delivered", expectedDinar:150000, collectedDinar:0, settledDinar:0, version:1, eventDate:"2026-12-24", ...extra });
const posted = { id:"sale-a", storeId:"store-a", saleType:"delivery", status:"posted", totalPriceDinar:150000, totalPriceUSD:0, saleDate:"2026-12-24", deliveryCompanyId:"company-a" };
beforeEach(() => {
  h.rows={ delivery_companies:[company()], sales:[{...posted}] }; h.denied=""; h.cashClosed=false; h.failInsert=""; h.failJournal=false;
  h.cash=[]; h.journal=[]; h.locks=[]; h.periods=[]; h.periodClosed=false; h.queries=[]; h.executeReplies=[]; h.options=[];
});

describe("rem24 delivery: real router with rollback-capable offline row adapter", () => {
  it("150000 sale / 100000 cost: receives only 145000, books 5000 noncash, profit 45000, company zero", async () => {
    const result = await caller().recordSettlement(base);
    expect(result).toMatchObject({ remainingBalanceDinar:0, feeDinar:5000, grossDinar:150000, feeExpenseId:expect.any(String) });
    expect(h.cash).toHaveLength(1); expect(h.cash[0]).toMatchObject({ amountIQD:145000, direction:"in" });
    expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(0);
    expect(expenseTotal()).toBe(5000); expect(150000-100000-expenseTotal()).toBe(45000);
    expect(list("expenses")[0]).toMatchObject({ paymentMethod:"delivery_offset", category:"transport", expenseDate:base.settlementDate });
    expect(list("delivery_transactions").map(t=>[t.transactionType,t.amountDinar])).toEqual([["settlement",145000],["adjustment",-5000]]);
    expect(h.journal.map(j=>j.creditAmountIQD || j.debitAmountIQD)).toEqual([145000,5000]);
    expect(list("sales")).toEqual([posted]);
  });
  it("legacy 145000 without approved fee leaves 5000 outstanding; historical deliveryFee is not inferred", async () => {
    h.rows.delivery_transactions=[{ id:"old-sale",deliveryFee:5000,storeId:"store-a" }];
    const {feeDinar,feeReason,...input}=base;
    expect(await caller().recordSettlement(input)).toMatchObject({ remainingBalanceDinar:5000, feeDinar:0 });
    expect(list("expenses")).toHaveLength(0);
  });
  it("supports partial 70000 then 75000+5000; later fee-only adjustment creates no fictional till movement", async () => {
    await caller().recordSettlement({ ...base, amountDinar:70000, feeDinar:0 });
    await caller().recordSettlement({ ...base, amountDinar:75000 });
    expect(h.cash.map(c=>c.amountIQD)).toEqual([70000,75000]); expect(expenseTotal()).toBe(5000);
    h.rows.delivery_companies=[company(5000)]; h.cash=[];
    await caller().recordSettlement({ ...base, amountDinar:0 });
    expect(h.cash).toHaveLength(0); expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(0);
  });
  it("preserves two independent gross collections and explicit no-fee customer/company-borne responsibility", async () => {
    await caller().recordSettlement({ ...base,amountDinar:50000,feeDinar:0,requestId:"gross-op-0001" });
    await caller().recordSettlement({ ...base,amountDinar:50000,feeDinar:0,requestId:"gross-op-0002" });
    expect(h.cash).toHaveLength(2); expect(expenseTotal()).toBe(0); expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(50000);
  });
  it.each([{amountDinar:145001},{feeReason:""},{feeDinar:-1},{feeDinar:0,amountDinar:0},{direction:"out"},{feeDinar:5000.5}])("rejects invalid/over-limit net settlement %j atomically", async (invalid) => {
    await expect(caller().recordSettlement({ ...base,...invalid } as any)).rejects.toBeTruthy();
    expect(h.cash).toHaveLength(0); expect(list("expenses")).toHaveLength(0); expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(150000);
  });
  it("keeps store isolation, permission and period guards", async () => {
    await expect(caller("store-b").recordSettlement(base)).rejects.toMatchObject({code:"NOT_FOUND"});
    h.denied="accountingManage"; await expect(caller().recordSettlement(base)).rejects.toMatchObject({code:"FORBIDDEN"});
    h.denied=""; h.periodClosed=true; await expect(caller().recordSettlement(base)).rejects.toMatchObject({code:"CONFLICT"});
    expect(h.cash).toHaveLength(0); expect(list("expenses")).toHaveLength(0);
  });
  it.each(["cash", "journal", "xm_delivery_fees", "delivery_transactions", "xm_delivery_allocations"])("rolls back all sources and operation receipt on injected %s failure", async failure => {
    if (failure==="cash") h.cashClosed=true; else if (failure==="journal") h.failJournal=true; else h.failInsert=failure;
    const allocations = failure==="xm_delivery_allocations" ? [{shipmentId:"shipment-a",amountDinar:150000}] : undefined;
    h.rows.xm_delivery_shipments=[shipment({state:"collected",collectedDinar:150000})];
    await expect(caller().recordSettlement({ ...base,requestId:"rollback-op-0001",allocations })).rejects.toBeTruthy();
    expect(h.cash).toHaveLength(0); expect(h.journal).toHaveLength(0); expect(expenseTotal()).toBe(0);
    expect(list("xm_delivery_fees")).toHaveLength(0); expect(list("xm_operation_receipts")).toHaveLength(0); expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(150000);
  });
  it("replays keyed settlement before financial/period checks and rejects changed intent", async () => {
    const input={...base,requestId:"delivery-key-0001"};
    const first = await caller().recordSettlement(input); h.periodClosed=true;
    expect(await caller().recordSettlement(input)).toEqual(first);
    expect(h.cash).toHaveLength(1); expect(expenseTotal()).toBe(5000); expect(h.periods).toHaveLength(1);
    await expect(caller().recordSettlement({...input,feeReason:"نية مختلفة"})).rejects.toMatchObject({code:"CONFLICT"});
    expect(await caller().settlementStatus({requestId:input.requestId})).toMatchObject({state:"committed",result:first});
  });
  it("reverses cash net, signed expense, fee adjustment exactly once; keyed replay returns same reversal", async () => {
    const original = await caller().recordSettlement(base);
    const reversal={id:original.id,reason:"تصحيح استقطاع",reversalDate:"2026-12-25",requestId:"reversal-op-0001"};
    const result=await caller().voidSettlement(reversal);
    expect(h.cash.map(c=>[c.direction,c.amountIQD])).toEqual([["in",145000],["out",145000]]);
    expect(expenseTotal()).toBe(0); expect(list("expenses").map(e=>[e.amountDinar,e.expenseDate])).toEqual([[5000,"2026-12-24"],[-5000,"2026-12-25"]]);
    expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(150000);
    expect(list("financial_reversals").map(r=>r.sourceType).sort()).toEqual(["delivery_fee","delivery_settlement"]);
    expect(await caller().voidSettlement(reversal)).toEqual(result);
    await expect(caller().voidSettlement({...reversal,requestId:undefined})).rejects.toMatchObject({code:"CONFLICT"});
    expect(list("financial_reversals")).toHaveLength(2); expect(h.locks).toContain("delivery_transactions");
  });
  it("reverses negative company payout and preserves legacy USD sign", async () => {
    h.rows.delivery_companies=[company(-20000)];
    const original=await caller().recordSettlement({...base,amountDinar:20000,feeDinar:0,direction:"out"});
    await caller().voidSettlement({id:original.id,reason:"تصحيح سداد",reversalDate:"2026-12-25"});
    expect(h.cash.map(c=>[c.direction,c.amountIQD])).toEqual([["out",20000],["in",20000]]);
    expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(-20000);
    h.rows.delivery_transactions=[{id:"usd",storeId:"store-a",deliveryCompanyId:"company-a",transactionType:"settlement",amountDinar:0,amountUSD:-10,transactionDate:"2026-12-24",cashTransactionId:"cash-usd"}];
    await caller().voidSettlement({id:"usd",reason:"تصحيح دولار",reversalDate:"2026-12-25"});
    expect(h.cash.at(-1)).toMatchObject({direction:"in",amountUSD:10,currency:"USD"});
    expect(list("delivery_companies")[0].pendingBalanceUSD).toBe(-10);
  });
  it("refuses closed cash or predated reversal without losing either original expense or settlement", async () => {
    const original=await caller().recordSettlement(base); h.cashClosed=true;
    await expect(caller().voidSettlement({id:original.id,reason:"عكس اختبار",reversalDate:"2026-12-25"})).rejects.toMatchObject({code:"CONFLICT"});
    h.cashClosed=false;
    await expect(caller().voidSettlement({id:original.id,reason:"عكس اختبار",reversalDate:"2026-12-23"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    expect(expenseTotal()).toBe(5000); expect(list("financial_reversals")).toHaveLength(0); expect(h.cash).toHaveLength(1);
  });
  it("registers an explicit new shipment without rewriting any sale, stock or company accounting", async () => {
    const result=await caller().registerShipment({saleId:"sale-a",eventDate:"2026-12-24",reason:"إسناد جديد",requestId:"shipment-reg-0001"});
    expect(result).toMatchObject({state:"pending_assignment",version:1}); expect(list("sales")).toEqual([posted]); expect(h.cash).toHaveLength(0); expect(h.journal).toHaveLength(0);
    expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(150000); expect(list("xm_delivery_shipment_events")[0]).toMatchObject({toState:"pending_assignment",actorId:"owner-a"});
    await expect(caller().registerShipment({saleId:"sale-a",eventDate:"2026-12-24",reason:"تكرار تسجيل"})).rejects.toMatchObject({code:"CONFLICT"});
  });
  it("runs assignment, dispatch, failure, retry, delivery, partial custody and full collection with dated history", async () => {
    h.rows.xm_delivery_shipments=[shipment({state:"pending_assignment"})];
    for (const [state, collectedDinar] of [["assigned",0],["dispatched",0],["failed",0],["assigned",0],["dispatched",0],["delivered",0],["collection_pending",70000],["collected",150000],["settlement_pending",150000]] as const) {
      const s=list("xm_delivery_shipments")[0]; await caller().transitionShipment({id:s.id,version:s.version,state,collectedDinar,eventDate:"2026-12-24",reason:"حدث اصطناعي"});
    }
    expect(list("xm_delivery_shipment_events")).toHaveLength(9); expect(list("xm_delivery_shipments")[0]).toMatchObject({collectedDinar:150000,state:"settlement_pending",version:10});
    expect(list("sales")).toEqual([posted]); expect(h.cash).toHaveLength(0); expect(h.journal).toHaveLength(0);
  });
  it.each([{state:"settled"},{state:"collected",collectedDinar:100000},{state:"collection_pending",collectedDinar:150001},{state:"collection_pending",eventDate:"2026-12-23"},{state:"collection_pending",version:2}])("rejects invalid logistics transition %j without stock/cash effects", async invalid => {
    h.rows.xm_delivery_shipments=[shipment()];
    await expect(caller().transitionShipment({id:"shipment-a",version:1,state:"assigned",eventDate:"2026-12-24",reason:"اختبار رفض",...invalid} as any)).rejects.toBeTruthy();
    expect(list("xm_delivery_shipment_events")).toHaveLength(0); expect(h.cash).toHaveLength(0); expect(list("sales")).toEqual([posted]);
  });
  it("allocates net+fee across two shipments and reverses distribution without duplicating stock returns", async () => {
    h.rows.xm_delivery_shipments=[shipment({state:"collected",expectedDinar:80000,collectedDinar:80000}),shipment({id:"shipment-b",saleId:"sale-b",state:"collected",expectedDinar:70000,collectedDinar:70000})];
    const original=await caller().recordSettlement({...base,allocations:[{shipmentId:"shipment-a",amountDinar:80000},{shipmentId:"shipment-b",amountDinar:70000}]});
    expect(list("xm_delivery_shipments").map(s=>s.state)).toEqual(["settled","settled"]);
    await caller().transitionShipment({id:"shipment-a",version:2,state:"returned",eventDate:"2026-12-25",reason:"إرجاع لوجستي"});
    await caller().voidSettlement({id:original.id,reason:"عكس التوزيع",reversalDate:"2026-12-25"});
    expect(list("xm_delivery_shipments").map(s=>[s.state,s.settledDinar])).toEqual([["returned",0],["settlement_pending",0]]);
    expect(list("sales")).toEqual([posted]); expect(expenseTotal()).toBe(0);
  });
  it.each([{allocations:[{shipmentId:"shipment-a",amountDinar:149999}]},{allocations:[{shipmentId:"shipment-a",amountDinar:75000},{shipmentId:"shipment-a",amountDinar:75000}]},{allocations:[{shipmentId:"other-store",amountDinar:150000}]}])("rejects invalid or foreign distribution %j atomically", async ({ allocations }) => { h.rows.xm_delivery_shipments=[shipment({state:"collected",collectedDinar:150000})];
    await expect(caller().recordSettlement({...base,allocations})).rejects.toBeTruthy(); expect(h.cash).toHaveLength(0); expect(expenseTotal()).toBe(0); expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(150000);
  });
  it("statement uses unbounded mirror-safe union, date-filtered independent totals and repeatable-read snapshot", async () => {
    h.rows.delivery_companies=[company(75000)];
    h.executeReplies=[[{currency:"IQD",opening:"150000",movement:"-75000",closing:"75000",total:"2005",incomplete:0,evidenceTotal:"75000"}], [{eventKey:"delivery:reversal:r:IQD",sourceId:"r",ref:"s",eventDate:"2026-12-25",label:"delivery_settlement_reversal",currency:"IQD",amount:"70000",paid:"-70000",method:"cash",reversalOf:"delivery:tx:s:IQD",incomplete:0,runningBalance:"75000"}]];
    const result=await caller().statement({companyId:"company-a",from:"2026-12-25",to:"2026-12-25",page:41,limit:50});
    expect(result).toMatchObject({complete:true,total:2005,hasMore:false,totals:expect.arrayContaining([{currency:"IQD",opening:150000,movement:-75000,closing:75000,current:75000,complete:true,total:2005,reconciliationDifference:0}])});
    expect(result.items[0]).toMatchObject({amount:70000,balance:75000,reversalOf:"delivery:tx:s:IQD"});
    expect(h.options.at(-1)).toEqual({isolationLevel:"repeatable read",accessMode:"read only"});
    expect(h.queries[0].sql).toContain("financial_reversals"); expect(h.queries[0].sql).toContain("NOT EXISTS"); expect(h.queries[0].sql).not.toContain("LIMIT");
    expect(h.queries[1].sql).toContain("SUM(amount) OVER"); expect(h.queries[1].params.slice(-2)).toEqual([50,2000]);
    expect(h.queries.every(q=>q.params.includes("store-a"))).toBe(true);
  });
  it("does not fabricate opening/closing on undated/unsupported events or mismatched current balance", async () => {
    h.executeReplies=[[{currency:"IQD",opening:"0",movement:"5000",closing:"5000",total:3,incomplete:1,evidenceTotal:"5000"}],[]];
    const result=await caller().statement({companyId:"company-a"});
    expect(result).toMatchObject({complete:false,totals:expect.arrayContaining([expect.objectContaining({opening:null,closing:null,current:150000,reconciliationDifference:145000})])});
    h.denied="accountingView"; await expect(caller().statement({companyId:"company-a"})).rejects.toMatchObject({code:"FORBIDDEN"});
  });
  it("existing daily-money engine recognizes the offset and its reversal as noncash, not till or bank transfer", async () => {
    const { buildDailyMoneyReport, sourceKey } = await import("../shared/dailyMoney");
    const original=await caller().recordSettlement(base);
    await caller().voidSettlement({id:original.id,reason:"عكس مصروف",reversalDate:"2026-12-24"});
    const sources: Record<string,any>={};
    for (const e of list("expenses")) sources[sourceKey("expense",e.id)]={method:e.paymentMethod};
    const report=buildDailyMoneyReport({date:"2026-12-24",today:"2026-12-24",generatedAt:"2026-12-24T09:00:00.000Z",
      tillDay:h.cash.map(c=>({...c,transactionType:c.transactionType,sessionId:"session-a",createdAt:"2026-12-24T09:00:00.000Z"})),
      journalDay:h.journal.map((j,i)=>({...j,sequenceNumber:i+1,debitAmountIQD:j.debitAmountIQD??0,creditAmountIQD:j.creditAmountIQD??0,debitAmountUSD:0,creditAmountUSD:0,createdAt:"2026-12-24T09:00:00.000Z"})),
      journalForTill:[],tillForJournal:[],sources,sessions:[],sessionTotals:[],names:{},deferred:[],truncated:{till:false,journal:false}} as any);
    expect(report.totals.cash).toMatchObject({inIQD:145000,outIQD:145000,netIQD:0,count:2});
    expect(report.totals.nonCash).toMatchObject({inIQD:5000,outIQD:5000,netIQD:0,count:2});
    expect(report.totals.outsideTill.count).toBe(0);
    expect(report.movements.find(m=>m.type==="expense")).toMatchObject({method:"delivery_offset",channel:"non_cash",amountIQD:5000});
    expect(report.movements.find(m=>m.type==="expense_reversal")).toMatchObject({method:"non_cash",channel:"non_cash",amountIQD:5000});
  });
  it("logistics returned/cancelled states never create financial returns or inventory movements", async () => {
    h.rows.xm_delivery_shipments=[shipment({state:"failed"})];
    await caller().transitionShipment({id:"shipment-a",version:1,state:"cancelled",eventDate:"2026-12-24",reason:"إلغاء لوجستي"});
    expect(list("xm_delivery_shipments")[0].state).toBe("cancelled");
    await expect(caller().transitionShipment({id:"shipment-a",version:2,state:"assigned",eventDate:"2026-12-24",reason:"انتقال مرفوض"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    expect(list("returns")).toHaveLength(0); expect(list("inventory_movements")).toHaveLength(0); expect(list("sales")).toEqual([posted]);
    expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(150000);
  });
  it("partial customer custody can be partially allocated, later completed and finally settled", async () => {
    h.rows.xm_delivery_shipments=[shipment({state:"collection_pending",collectedDinar:70000})];
    await caller().recordSettlement({...base,amountDinar:70000,feeDinar:0,allocations:[{shipmentId:"shipment-a",amountDinar:70000}]});
    await caller().transitionShipment({id:"shipment-a",version:2,state:"collected",collectedDinar:150000,eventDate:"2026-12-24",reason:"استكمال تحصيل"});
    await caller().recordSettlement({...base,amountDinar:75000,allocations:[{shipmentId:"shipment-a",amountDinar:80000}]});
    expect(list("xm_delivery_shipments")[0]).toMatchObject({collectedDinar:150000,settledDinar:150000,state:"settled"});
    expect(h.cash.map(c=>c.amountIQD)).toEqual([70000,75000]); expect(expenseTotal()).toBe(5000);
  });

  it("missing current directory balance is null, not a fabricated zero opening", async () => {
    h.rows.delivery_companies=[{...company(),pendingBalanceDinar:null}];
    h.executeReplies=[[],[]];
    const result=await caller().statement({companyId:"company-a"});
    expect(result.complete).toBe(false);
    expect(result.totals.find(t=>t.currency==="IQD")).toMatchObject({current:null,opening:null,closing:null,reconciliationDifference:null});
  });

  it("shipment events retain a stable monotonic version for same-day history", async () => {
    h.rows.xm_delivery_shipments=[shipment({state:"pending_assignment"})];
    await caller().transitionShipment({id:"shipment-a",version:1,state:"assigned",eventDate:"2026-12-24",reason:"إسناد اختبار"});
    await caller().transitionShipment({id:"shipment-a",version:2,state:"dispatched",eventDate:"2026-12-24",reason:"إرسال اختبار"});
    expect(list("xm_delivery_shipment_events").map(e=>e.version)).toEqual([2,3]);
    const history=await caller().shipmentHistory({id:"shipment-a"});
    expect(history).toHaveLength(2);
  });

  it("reassigns a failed uncollected shipment with paired dated claims, immutable original ledger and keyed replay", async () => {
    h.rows.delivery_companies=[{...company(),totalDeliveries:1,isActive:true},{...company(0),id:"company-b",totalDeliveries:0,isActive:true}];
    h.rows.delivery_transactions=[{id:"sale-ledger",storeId:"store-a",deliveryCompanyId:"company-a",saleId:"sale-a",transactionType:"sale",amountDinar:150000,amountUSD:0,transactionDate:"2026-12-24"}];
    const original=structuredClone(h.rows.delivery_transactions[0]);
    h.rows.xm_delivery_shipments=[shipment({state:"failed"})];
    const input={id:"shipment-a",version:1,companyId:"company-b",eventDate:"2026-12-25",reason:"تبديل ناقل بعد الفشل",requestId:"reassign-key-0001"};
    const result=await caller().reassignShipment(input);
    expect(result).toMatchObject({companyId:"company-b",previousCompanyId:"company-a",version:2,transferredDinar:150000,state:"assigned"});
    expect(list("delivery_companies").map(c=>[c.pendingBalanceDinar,c.totalDeliveries])).toEqual([[0,0],[150000,1]]);
    expect(list("delivery_transactions")[0]).toEqual(original);
    expect(list("delivery_transactions").slice(1).map(t=>[t.deliveryCompanyId,t.amountDinar,t.transactionDate])).toEqual([["company-a",-150000,"2026-12-25"],["company-b",150000,"2026-12-25"]]);
    expect(list("sales")[0]).toMatchObject({...posted,deliveryCompanyId:"company-b"});
    expect(list("xm_delivery_shipment_events")[0].reason).toContain("company-a إلى company-b");
    expect(h.cash).toHaveLength(0);expect(h.journal).toHaveLength(0);expect(list("inventory_movements")).toHaveLength(0);
    h.periodClosed=true;expect(await caller().reassignShipment(input)).toEqual(result);
    expect(list("delivery_transactions")).toHaveLength(3);
    await expect(caller().reassignShipment({...input,companyId:"company-c"})).rejects.toMatchObject({code:"CONFLICT"});
  });
  it.each([
    {state:"dispatched"},{state:"collected",collectedDinar:150000},{settledDinar:1},
    {version:2},{eventDate:"2026-12-23"},{companyId:"company-a"},{inactive:true},
    {foreign:true},{returnedClaim:true},{pending:100000},
  ])("rejects unsafe carrier change %j without any partial effect", async (invalid: any) => {
    h.rows.delivery_companies=[{...company(invalid.pending??150000),totalDeliveries:1,isActive:true},{...company(0),id:"company-b",storeId:invalid.foreign?"store-b":"store-a",totalDeliveries:0,isActive:!invalid.inactive}];
    h.rows.delivery_transactions=[{id:"sale-ledger",storeId:"store-a",deliveryCompanyId:"company-a",saleId:"sale-a",transactionType:"sale",amountDinar:invalid.returnedClaim?100000:150000,amountUSD:0}];
    h.rows.xm_delivery_shipments=[shipment({state:invalid.state??"failed",collectedDinar:invalid.collectedDinar??0,settledDinar:invalid.settledDinar??0})];
    const before=structuredClone(h.rows);
    await expect(caller().reassignShipment({id:"shipment-a",version:invalid.version??1,companyId:invalid.companyId??"company-b",eventDate:invalid.eventDate??"2026-12-24",reason:"تبديل غير آمن",requestId:"unsafe-change-0001"})).rejects.toBeTruthy();
    expect(h.rows).toEqual(before);expect(h.cash).toHaveLength(0);expect(h.journal).toHaveLength(0);
  });
  it("does not infer which shipment a legacy aggregate collection belongs to even when remaining balance is sufficient", async () => {
    h.rows.delivery_companies=[{...company(200000),totalDeliveries:2,isActive:true},{...company(0),id:"company-b",totalDeliveries:0,isActive:true}];
    h.rows.delivery_transactions=[{id:"sale-ledger",storeId:"store-a",deliveryCompanyId:"company-a",saleId:"sale-a",transactionType:"sale",amountDinar:150000,amountUSD:0},{id:"legacy-collection",storeId:"store-a",deliveryCompanyId:"company-a",transactionType:"settlement",amountDinar:10000,amountUSD:0}];
    h.rows.xm_delivery_shipments=[shipment({state:"failed"})];
    const before=structuredClone(h.rows);
    await expect(caller().reassignShipment({id:"shipment-a",version:1,companyId:"company-b",eventDate:"2026-12-24",reason:"لا تخمين لعهدة قديمة"})).rejects.toMatchObject({code:"CONFLICT"});
    expect(h.rows).toEqual(before);
  });
  it("scenario 37: reverses only the earlier partial allocation after a subsequent settlement, then re-collects once", async () => {
    h.rows.xm_delivery_shipments=[shipment({state:"collected",collectedDinar:150000})];
    const earlier=await caller().recordSettlement({...base,amountDinar:65000,allocations:[{shipmentId:"shipment-a",amountDinar:70000}]});
    await caller().recordSettlement({...base,amountDinar:80000,feeDinar:0,allocations:[{shipmentId:"shipment-a",amountDinar:80000}]});
    expect(list("xm_delivery_shipments")[0]).toMatchObject({state:"settled",settledDinar:150000});
    const reversal={id:earlier.id,reason:"عكس الجزء السابق",reversalDate:"2026-12-25",requestId:"partial-reversal-0001"};
    const first=await caller().voidSettlement(reversal);expect(await caller().voidSettlement(reversal)).toEqual(first);
    expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(70000);
    expect(list("xm_delivery_shipments")[0]).toMatchObject({settledDinar:80000,state:"settlement_pending"});
    expect(expenseTotal()).toBe(0);
    await caller().recordSettlement({...base,amountDinar:70000,feeDinar:0,settlementDate:"2026-12-25",allocations:[{shipmentId:"shipment-a",amountDinar:70000}]});
    expect(list("delivery_companies")[0].pendingBalanceDinar).toBe(0);
    expect(list("xm_delivery_shipments")[0]).toMatchObject({settledDinar:150000,state:"settled"});
    expect(h.cash.reduce((n,c)=>n+(c.direction==="in"?1:-1)*c.amountIQD,0)).toBe(150000);
    expect(list("sales")).toEqual([posted]);expect(list("inventory_movements")).toHaveLength(0);
  });

});
