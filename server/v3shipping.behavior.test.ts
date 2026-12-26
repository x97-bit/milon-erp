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

describe("XM-09-04 prior-schema shipping lineage", () => {
  function historical() {
    h.rows.delivery_companies=[{...company(),totalDeliveries:1,isActive:true},{...company(0),id:"company-b",totalDeliveries:0,isActive:true}];
    h.rows.sales=[{...posted,saleDate:"2024-01-23",linkedDeliveryId:"legacy-source",deliveryFee:5000}];
    h.rows.delivery_transactions=[{id:"legacy-source",storeId:"store-a",deliveryCompanyId:"company-a",saleId:"sale-a",transactionType:"sale",amountDinar:150000,amountUSD:0,deliveryFee:5000,transactionDate:"2024-01-23"}];
  }
  const move = (version=1,companyId="company-b",requestId="historical-move-0001") => ({id:"shipment-a",version,companyId,requestId,eventDate:"2026-12-24",reason:"تبديل ناقل تاريخي"});
  it("explicit import registration, repeated carrier transfer, custody, later partial reversal and keyed recovery preserve financial history",async()=>{
    historical(); const original=structuredClone(list("delivery_transactions")[0]);
    const registered=await caller().registerShipment({requestId:"legacy-register-0001",saleId:"sale-a",eventDate:"2026-12-24",reason:"إسناد مستند تاريخي"});
    const id=registered.id;
    const input={...move(),id};const changed=await caller().reassignShipment(input);
    expect(await caller().reassignShipment(input)).toEqual(changed);
    const back=await caller().reassignShipment({...move(2,"company-a","historical-back-0001"),id});
    const again=await caller().reassignShipment({...move(back.version,"company-b","historical-again-0001"),id});
    expect(list("delivery_transactions")[0]).toEqual(original);
    expect(list("delivery_companies").map(c=>[c.pendingBalanceDinar,c.totalDeliveries])).toEqual([[0,0],[150000,1]]);
    let version=again.version;
    for(const [state,collectedDinar] of [["dispatched",0],["delivered",0],["collection_pending",70000]] as const){
      const result=await caller().transitionShipment({requestId:`legacy-state-${state}`,id,version,state,collectedDinar,eventDate:"2026-12-24",reason:"حدث مستند تاريخي"});version=result.version;
    }
    const first={requestId:"legacy-partial-0001",companyId:"company-b",amountDinar:70000,settlementDate:"2026-12-24",allocations:[{shipmentId:id,amountDinar:70000}]};
    const partial=await caller().recordSettlement(first);
    expect(partial.remainingBalanceDinar).toBe(80000);
    version=list("xm_delivery_shipments")[0].version;
    await caller().transitionShipment({requestId:"legacy-collection-0001",id,version,state:"collected",collectedDinar:150000,eventDate:"2026-12-24",reason:"استكمال عهدة العميل"});
    await caller().recordSettlement({...first,requestId:"legacy-final-0001",amountDinar:80000,allocations:[{shipmentId:id,amountDinar:80000}]});
    const undo={requestId:"legacy-reversal-0001",id:partial.id,reason:"عكس سابق بعد تحصيل لاحق",reversalDate:"2026-12-25"};
    const reversed=await caller().voidSettlement(undo);expect(await caller().voidSettlement(undo)).toEqual(reversed);
    expect(list("xm_delivery_shipments")[0]).toMatchObject({state:"settlement_pending",collectedDinar:150000,settledDinar:80000});
    expect(await caller().recordSettlement(first)).toEqual(partial);
    await caller().recordSettlement({...first,requestId:"legacy-recover-0001",settlementDate:"2026-12-25"});
    expect(list("xm_delivery_shipments")[0]).toMatchObject({state:"settled",collectedDinar:150000,settledDinar:150000});
    expect(list("delivery_transactions")[0]).toEqual(original);
    expect(expenseTotal()).toBe(0);expect(list("inventory_movements")).toHaveLength(0);
    expect(h.cash.reduce((n,c)=>n+(c.direction==="in"?1:-1)*c.amountIQD,0)).toBe(150000);
    expect(list("sales")[0]).toMatchObject({...posted,saleDate:"2024-01-23",deliveryCompanyId:"company-b",deliveryFee:5000});
    expect(new Set(list("xm_delivery_shipment_events").map(e=>e.version)).size).toBe(list("xm_delivery_shipment_events").length);
  });
  it.each(["source","currency","date","duplicate","reference","unknown","unbalanced"])("refuses unverifiable prior source %s atomically",async invalid=>{
    historical();h.rows.xm_delivery_shipments=[shipment({state:"failed"})];
    const source=list("delivery_transactions")[0];
    if(invalid==="source")source.transactionType="adjustment";
    if(invalid==="currency")source.amountUSD=null;
    if(invalid==="date")source.transactionDate="2026-12-25";
    if(invalid==="duplicate")h.rows.delivery_transactions.push({...source,id:"duplicate"});
    if(invalid==="reference")h.rows.sales[0].linkedDeliveryId="wrong-source";
    if(invalid==="unknown")h.rows.delivery_transactions.push({...source,id:"unknown",transactionType:"unsupported",amountDinar:0});
    if(invalid==="unbalanced")h.rows.delivery_transactions.push({...source,id:"unbalanced",deliveryCompanyId:"company-b",transactionType:"adjustment",amountDinar:150000});
    const before=structuredClone(h.rows);
    await expect(caller().reassignShipment(move())).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows).toEqual(before);expect(h.cash).toHaveLength(0);
  });
  it("does not infer legacy aggregate settlement custody from remaining company balance",async()=>{
    historical();h.rows.xm_delivery_shipments=[shipment({state:"failed"})];
    h.rows.delivery_companies[0].pendingBalanceDinar=200000;
    h.rows.delivery_transactions.push({id:"aggregate",storeId:"store-a",deliveryCompanyId:"company-a",saleId:null,transactionType:"settlement",amountDinar:10000,amountUSD:0,transactionDate:"2024-01-23"});
    const before=structuredClone(h.rows);await expect(caller().reassignShipment(move())).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows).toEqual(before);
  });
  it.each(["foreign","denied","period","event"])("retains all imported rows and receipts on %s failure",async invalid=>{
    historical();h.rows.xm_delivery_shipments=[shipment({state:"failed"})];
    if(invalid==="foreign")h.rows.delivery_companies[1].storeId="store-b";
    if(invalid==="denied")h.denied="accountingManage";
    if(invalid==="period")h.periodClosed=true;
    if(invalid==="event")h.failInsert="xm_delivery_shipment_events";
    const before=structuredClone(h.rows);await expect(caller().reassignShipment(move())).rejects.toBeTruthy();expect(h.rows).toEqual(before);expect(h.cash).toHaveLength(0);
  });
  it.each(["carrier","currency","nullCurrency","amount"])("prevents collection on stale/mixed source %s",async invalid=>{
    historical();h.rows.xm_delivery_shipments=[shipment({state:"delivered"})];
    if(invalid==="carrier")h.rows.sales[0].deliveryCompanyId="company-b";
    if(invalid==="currency")h.rows.sales[0].totalPriceUSD=1;
    if(invalid==="nullCurrency")h.rows.sales[0].totalPriceUSD=null;
    if(invalid==="amount")h.rows.sales[0].totalPriceDinar=149999;
    const before=structuredClone(h.rows);
    await expect(caller().transitionShipment({id:"shipment-a",version:1,state:"collection_pending",collectedDinar:70000,eventDate:"2026-12-24",reason:"تحصيل مصدر متغير"})).rejects.toMatchObject({code:"CONFLICT"});
    expect(h.rows).toEqual(before);expect(h.locks.slice(-2)).toEqual(["sales","xm_delivery_shipments"]);
  });
  it("refuses reversed allocation whose historical carrier identity no longer matches",async()=>{
    h.rows.xm_delivery_shipments=[shipment({state:"collected",collectedDinar:150000})];
    const original=await caller().recordSettlement({...base,feeDinar:0,amountDinar:70000,allocations:[{shipmentId:"shipment-a",amountDinar:70000}]});
    h.rows.xm_delivery_shipments[0].companyId="company-b";const before=structuredClone(h.rows),cash=[...h.cash];
    await expect(caller().voidSettlement({id:original.id,reason:"عكس سجل متعارض",reversalDate:"2026-12-25"})).rejects.toMatchObject({code:"CONFLICT"});
    expect(h.rows).toEqual(before);expect(h.cash).toEqual(cash);
  });
});
