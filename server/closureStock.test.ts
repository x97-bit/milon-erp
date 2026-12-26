import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { initTRPC, TRPCError } from "@trpc/server";

// Offline transactional model, not evidence of real SQL lock/isolation semantics.
const h = vi.hoisted(() => ({ rows:{} as Record<string,any[]>, fail:"", after:false, zero:"", tail:Promise.resolve(), writes:[] as string[], locks:[] as string[] }));
vi.mock("drizzle-orm", async original => {
  const real:any=await original();
  return {...real,eq:(column:any,value:any)=>({column,value}),and:(...args:any[])=>({args}),or:(...args:any[])=>({args,any:true}),
    inArray:(column:any,value:any[])=>({column,value,many:true}),asc:(c:any)=>c,desc:(c:any)=>c,gte:(c:any,v:any)=>({column:c,value:v,gte:true}),lte:(c:any,v:any)=>({column:c,value:v,lte:true})};
});
vi.mock("./db", async () => {
  const schema=await import("../drizzle/schema"),{getTableName,SQL}=await import("drizzle-orm"),{MySqlDialect}=await import("drizzle-orm/mysql-core");
  const dialect=new MySqlDialect();
  const key=(c:any)=>({operation_type:"kind",result_json:"result",snapshot_json:"snapshot",sold_to_sale_id:"saleId"} as any)[c.name]??c.name.replace(/_([a-z])/g,(_:string,v:string)=>v.toUpperCase());
  function matches(row:any,w:any):boolean {
    if(!w)return true;if(w.args)return w.any?w.args.some((v:any)=>matches(row,v)):w.args.every((v:any)=>matches(row,v));
    if(w.column){const v=row[key(w.column)];return w.many?w.value.includes(v):w.gte?v>=w.value:w.lte?v<=w.value:v===w.value;}
    if(w instanceof SQL){const q=dialect.sqlToQuery(w),s=q.sql;
      if(s.includes("NOT EXISTS")&&s.includes("maintenance"))return !(h.rows.maintenance??[]).some(m=>m.storeId===row.storeId&&!['completed','cancelled'].includes(m.status)&&(m.inventoryId===row.id||row.purchaseId&&m.purchaseId===row.purchaseId));
      const col=s.match(/`(?:inventory|xm_v2_stock_writeoffs)`\.`([^`]+)`/);
      const field=col?key({name:col[1]}):undefined;
      if(s.includes("<=>")&&field)return (row[field]??null)===(q.params[0]??null);
      if(s.toLowerCase().includes("is null")){if(s.includes("result_json"))return row.result==null;if(field)return row[field]==null;}
      if(s.includes("NOT IN"))return !['completed','cancelled'].includes(row.status);
      if(s.includes("reserved_quantity")&&s.includes("<"))return row.reservedQuantity<row.quantity;
      if(s.includes("REPLACE(TRIM("))return q.params.includes(String(row.imei??"").replace(/\s/g,""));
      if(field && s.endsWith(" = ?"))return row[field]===q.params[0];
      throw Error("Unmodeled predicate "+s);
    }
    throw Error("Unknown predicate");
  }
  async function mutate(table:any,run:()=>any){const n=getTableName(table);if(h.zero===n)return [{affectedRows:0}];if(h.fail===n&&!h.after)throw Error("injected stock failure");const result=run();h.writes.push(n);if(h.fail===n&&h.after)throw Error("injected stock failure");return result;}
  const tx:any={
    select:()=>{let table:any,w:any,limit=Infinity,locked=false;const c:any={from:(t:any)=>{table=t;return c;},where:(v:any)=>{w=v;return c;},limit:(v:number)=>{limit=v;return c;},for:()=>{locked=true;return c;},orderBy:()=>c};c.then=(ok:any,bad:any)=>Promise.resolve().then(()=>{if(locked)h.locks.push(getTableName(table));return structuredClone((h.rows[getTableName(table)]??[]).filter(r=>matches(r,w)).slice(0,limit));}).then(ok,bad);return c;},
    insert:(table:any)=>({values:(data:any)=>{const run=(duplicate=false)=>mutate(table,()=>{const n=getTableName(table);h.rows[n]??=[];let count=0;for(const raw of Array.isArray(data)?data:[data]){const row={...structuredClone(raw),createdAt:new Date("2026-12-24T09:00:00Z")};if(n==="xm_operation_receipts"){if(h.rows[n].some(r=>r.storeId===row.storeId&&r.kind===row.kind&&r.requestId===row.requestId)){if(duplicate)continue;throw Error("duplicate receipt");}row.result??=null;}if(h.rows[n].some(r=>r.id===row.id))throw Object.assign(Error("duplicate"),{code:"ER_DUP_ENTRY"});h.rows[n].push(row);count++;}return [{affectedRows:count}];});return {then:(a:any,b:any)=>Promise.resolve().then(()=>run()).then(a,b),onDuplicateKeyUpdate:()=>run(true)};}}),
    update:(table:any)=>({set:(data:any)=>({where:(w:any)=>mutate(table,()=>{let n=0;for(const row of h.rows[getTableName(table)]??[]){if(!matches(row,w))continue;n++;for(const [k,v]of Object.entries(data)){if(v instanceof SQL){const q=dialect.sqlToQuery(v);row[k]+=Number(q.params[0]);}else row[k]=v;}}return [{affectedRows:n}];})})}),
    delete:(table:any)=>({where:(w:any)=>mutate(table,()=>{const n=getTableName(table),before=(h.rows[n]??[]).length;h.rows[n]=(h.rows[n]??[]).filter(r=>!matches(r,w));return [{affectedRows:before-h.rows[n].length}];})}),
  };
  const db:any={...tx,transaction:(run:any)=>{const job=h.tail.then(async()=>{const saved=structuredClone(h.rows),n=h.writes.length;try{return await run(tx);}catch(e){h.rows=saved;h.writes.splice(n);throw e;}});h.tail=job.then(()=>undefined,()=>undefined);return job;}};
  return {db,schema};
});
vi.mock("./trpc",()=>{const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure,publicProcedure:t.procedure,middleware:t.middleware};});
vi.mock("./permissionMiddleware",()=>({requirePermission:(...p:string[])=>async({ctx,next}:any)=>{if(ctx.permissions&&p.some(x=>!ctx.permissions.includes(x)))throw new TRPCError({code:"FORBIDDEN"});return next();},userHasPermission:async()=>true,requireAnyPermission:()=>async({next}:any)=>next()}));
vi.mock("./auth",()=>({logAuditEvent:vi.fn()}));
vi.mock("./operationalAttribution",()=>({resolveOperationalAttribution:async({userId}:any)=>({userId,employeeId:null})}));
vi.mock("./middleware/auditTrail",()=>({auditInventoryCreate:({next}:any)=>next(),auditInventoryUpdate:({next}:any)=>next(),auditInventoryDelete:({next}:any)=>next()}));
vi.mock("./notificationRouter",()=>({getNotificationPreferences:async()=>({lowStockThreshold:5})}));
vi.mock("./financePostingService",()=>({addJournalEntry:vi.fn(),addCashTransaction:vi.fn(),requireCashTransaction:vi.fn(),assertSalesTillOpen:vi.fn()}));
const {db}=await import("./db");
const {inventoryRouter}=await import("./inventoryRouter");
const {accessoriesRouter}=await import("./accessoriesRouter");
const {v2stockRouter}=await import("./v2stockRouter");
const {writeOffStock}=await import("./v5stockWriteOff");
const {saleStockDecision,issueSaleStock}=await import("./rem24inventorySale");
const {stockState,bookCost}=await import("./v2stockReplay");
const {stockUnitCost,postInventoryLedger}=await import("./rem24inventoryPosting");
const {postStockWriterMovement}=await import("./v4stockWriter");
const {ledgerStockEvent}=await import("./rem24inventoryPostingV2");
const {rebuildStock}=await import("./v2stockService");
const {assertStockRowChanged}=await import("./rem24inventorySafety");
const {historicalStockItem}=await import("./v5stockIdentity");
const actor={storeId:"closure-stock",userId:"owner",role:"store_admin",name:"Stock owner"};
const base={id:"part-a",storeId:actor.storeId,name:"Part",productType:"spare_part",quantity:5,reservedQuantity:0,status:"in_stock",itemStatus:"ready",purchasePriceDinar:100,totalCostDinar:100,maintenanceCostDinar:0,saleId:null,imei:null,purchaseId:null};
const caller=()=>inventoryRouter.createCaller({user:actor} as any);
const legacy=()=>accessoriesRouter.createCaller({user:actor} as any).inventory;
const offCaller=()=>v2stockRouter.createCaller({user:actor} as any);
const list=(n:string)=>h.rows[n]??[];
function enable(item:any=base){vi.stubEnv("XM_V2_DEVELOPMENT_GRANTS",JSON.stringify({[actor.storeId]:["stock"]}));h.rows.xm_v2_stock_openings=[{id:"approved",storeId:actor.storeId,identity:"inventory:"+item.id,businessDate:"2026-12-24",snapshot:JSON.stringify({item,state:stockState(item)}),baseline:"{}"}];}
function phone(){const p={...base,productType:"phone",quantity:1,imei:"12345"};h.rows.inventory=[structuredClone(p)];enable(p);return p;}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date("2026-12-24T09:00:00Z"));h.rows={inventory:[structuredClone(base)],stores:[{id:actor.storeId}],accessories_inventory:[{...base,id:"legacy-a",productType:"accessory",status:"active"}]};h.fail="";h.after=false;h.zero="";h.writes=[];h.locks=[];h.tail=Promise.resolve();vi.stubEnv("XM_V2_DEVELOPMENT_GRANTS","");});
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers();});

describe("closure stock: real writers, failure and rollback",()=>{
  it.each([undefined,{},[{affectedRows:0}],[{affectedRows:2}],{affectedRows:0}])("refuses unproved actual row result %j",result=>expect(()=>assertStockRowChanged(result)).toThrow());
  it.each([[{affectedRows:1}],{affectedRows:1}])("accepts actual one-row driver result %j",result=>expect(()=>assertStockRowChanged(result)).not.toThrow());
  it.each(["addStock","stockCount"] as const)("%s aborts zero-row write before movement and receipt",async kind=>{h.zero="inventory";const before=structuredClone(h.rows);await expect(kind==="addStock"?caller().addStock({id:base.id,quantity:2,requestId:"addstock:zero"}):caller().stockCount({id:base.id,physicalQuantity:3,countDate:"2026-12-24",requestId:"stockcount:zero"})).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows).toEqual(before);});
  it.each(["addStock","stockCount","delete"] as const)("legacy %s aborts zero rows without ledger",async kind=>{if(kind==="delete")h.rows.accessories_inventory[0].quantity=0;const before=structuredClone(h.rows);h.zero="accessories_inventory";await expect(kind==="addStock"?legacy().addStock({id:"legacy-a",quantity:1}):kind==="stockCount"?legacy().stockCount({id:"legacy-a",quantity:3,expectedQuantity:5}):legacy().delete({id:"legacy-a"})).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows).toEqual(before);});
  it.each(["inventory_movements","xm_inventory_ledger","xm_v2_stock_events"])("failure after %s rolls back quantity, movement, ledgers and receipt",async table=>{enable();const before=structuredClone(h.rows);h.fail=table;h.after=true;await expect(caller().addStock({id:base.id,quantity:2,requestId:"addstock:rollback"})).rejects.toThrow("injected stock failure");expect(h.rows).toEqual(before);});
  it("last piece is issued once and stale reservations cannot be overwritten",async()=>{const old={...base,quantity:1};h.rows.inventory=[structuredClone(old)];const decision=saleStockDecision(old,1);h.rows.inventory[0].reservedQuantity=1;await expect(issueSaleStock(db,actor.storeId,"sale-a",old,decision)).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows.inventory[0].quantity).toBe(1);h.rows.inventory[0].reservedQuantity=0;await issueSaleStock(db,actor.storeId,"sale-a",old,decision);await expect(issueSaleStock(db,actor.storeId,"sale-b",old,decision)).rejects.toThrow();expect(h.rows.inventory[0]).toMatchObject({quantity:0,status:"sold"});});
  it.each([{itemStatus:"in_maintenance"},{saleId:"other"},{imei:"changed"},{purchaseId:"other"},{totalCostDinar:101},{productType:"phone"}])("same quantity with changed identity/custody/cost %j rejects",async patch=>{const d=saleStockDecision(base,1);Object.assign(h.rows.inventory[0],patch);const before=structuredClone(h.rows);await expect(issueSaleStock(db,actor.storeId,"sale-a",base,d)).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows).toEqual(before);expect(list("inventory_movements")).toHaveLength(0);});
  it("rejects forged sale decision and cross-store snapshot before write",async()=>{const d=saleStockDecision(base,1);await expect(issueSaleStock(db,actor.storeId,"sale-a",base,{...d,remainingQuantity:0})).rejects.toThrow();await expect(issueSaleStock(db,"foreign","sale-a",base,d)).rejects.toMatchObject({code:"FORBIDDEN"});expect(h.writes).toEqual([]);});
  it("two stale count requests only commit one explicit reconciliation",async()=>{const input={id:base.id,physicalQuantity:3,expectedQuantity:5,countDate:"2026-12-24"};const r=await Promise.allSettled([caller().stockCount(input),caller().stockCount(input)]);expect(r.map(x=>x.status)).toEqual(["fulfilled","rejected"]);expect(h.rows.inventory[0].quantity).toBe(3);expect(list("xm_inventory_ledger")).toHaveLength(1);expect(h.locks[0]).toBe("stores");});
  it("lost response replay returns original receipt without new movement",async()=>{const input={id:base.id,quantity:2,requestId:"stockadd:response"};const saved=await caller().addStock(input);expect(await caller().addStock(input)).toEqual(saved);await expect(caller().addStock({...input,quantity:3})).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows.inventory[0].quantity).toBe(7);expect(list("inventory_movements")).toHaveLength(1);});
  it("zero difference count is recorded without relying on changed-row flags",async()=>{h.zero="inventory";await caller().stockCount({id:base.id,physicalQuantity:5,countDate:"2026-12-24"});expect(list("xm_inventory_ledger")[0].signedDelta).toBe(0);});
  it("corrupt reserved quantity cannot be silently repaired by a physical count",async()=>{h.rows.inventory[0].reservedQuantity=6;await expect(caller().stockCount({id:base.id,physicalQuantity:7,countDate:"2026-12-24"})).rejects.toThrow();expect(h.writes).toEqual([]);});
  it("serialized zero-row writeoff creates no document",async()=>{const p=phone();h.zero="inventory";await expect(db.transaction((tx:any)=>writeOffStock(tx,actor,{inventoryId:p.id,businessDate:"2026-12-24",kind:"loss",reason:"confirmed loss"}))).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows.inventory[0]).toEqual(p);expect(list("inventory_movements")).toHaveLength(0);expect(list("xm_v2_stock_writeoffs")).toHaveLength(0);});
  it("failure after recovery document mutation rolls back device and reverse posting",async()=>{phone();const off=await offCaller().writeOff({inventoryId:base.id,businessDate:"2026-12-24",kind:"loss",reason:"confirmed device loss",confirmPermanent:true,financialTreatment:"stock_only_pending_accounting_review",requestId:"writeoff:one"});const before=structuredClone(h.rows);h.fail="xm_v2_stock_writeoffs";h.after=true;await expect(offCaller().reverseWriteOff({writeOffId:off.id,businessDate:"2026-12-24",reason:"physically recovered device",confirmRecovered:true,requestId:"recovery:one"})).rejects.toThrow("injected stock failure");expect(h.rows).toEqual(before);});
});

describe("closure stock: cost, ownership and physical evidence",()=>{
  it.each([{}, {totalCostDinar:null,purchasePriceDinar:null},{totalCostDinar:""},{totalCostDinar:false}])("missing/invalid historical cost %j is quarantined, not zero",cost=>{for(const f of [stockUnitCost,bookCost])expect(()=>f(cost)).toThrow();expect(()=>saleStockDecision({...base,totalCostDinar:null,purchasePriceDinar:null},1)).toThrow();});
  it("explicit zero cost is distinct from missing historical cost",()=>{expect(stockUnitCost({...base,totalCostDinar:0})).toBe(0);expect(bookCost({...base,totalCostDinar:0})).toBe(0);});
  it("opening cancellation proves historical closure only with terminal identity and zero position",()=>{const o={storeId:actor.storeId,identity:"inventory:"+base.id,snapshot:JSON.stringify({item:base})};const l={storeId:actor.storeId,inventoryIdentity:o.identity,sourceType:"purchase",eventType:"out",quantityAfter:0,ownershipDelta:-5,physicalDelta:-5,snapshot:JSON.stringify({inventoryId:base.id,after:{status:"voided"}})};expect(historicalStockItem(actor.storeId,o.identity,o,[l])).toMatchObject({historicalOnly:true,historicalClosure:true});expect(historicalStockItem(actor.storeId,o.identity,o,[{...l,snapshot:"{}"}]).historicalClosure).toBe(false);expect(historicalStockItem(actor.storeId,o.identity,o,[{...l,quantityAfter:1}]).historicalClosure).toBe(false);});
  it.each(["sold","written_off","archived"])("exited %s cannot hide corrupted physical source",status=>{expect(()=>stockState({...base,status,quantity:-1})).toThrow();expect(()=>stockState({...base,status,reservedQuantity:6})).toThrow();});
  it("historical snapshots and foreign after rows cannot be written as live stock",async()=>{await expect(postInventoryLedger(db,{actor,item:{...base,historicalOnly:true} as any,postingId:"test",eventType:"out",quantityBefore:5,quantityAfter:4,sourceType:"sale",sourceDocument:"s"})).rejects.toThrow();await expect(postInventoryLedger(db,{actor,item:base,after:{...base,storeId:"foreign"} as any,postingId:"test",eventType:"out",quantityBefore:5,quantityAfter:4,sourceType:"sale",sourceDocument:"s"})).rejects.toThrow();expect(h.writes).toEqual([]);});
  it("companion movement must bind the same store, identity, source and quantity",()=>{const l={id:"l",storeId:actor.storeId,postingId:"m",inventoryIdentity:"inventory:"+base.id,signedDelta:-1,ownershipDelta:-1,physicalDelta:-1,reservationDelta:0,valuationDeltaDinar:"-100",currency:"IQD",sourceType:"sale",sourceDocument:"s",businessDate:"2026-12-24",snapshot:"{}"};const m={id:"m",storeId:actor.storeId,inventoryItemId:base.id,movementType:"out",quantity:1,referenceType:"sale",referenceId:"s",movementDate:"2026-12-24"};expect(ledgerStockEvent(l,m).ownedDelta).toBe(-1);for(const patch of [{storeId:"foreign"},{inventoryItemId:"other"},{quantity:2},{referenceId:"other"},{movementDate:"2026-12-25"}])expect(()=>ledgerStockEvent(l,{...m,...patch})).toThrow();});
  it("owned serialized transfer retains cost while independent physical reconstruction sees technician custody",async()=>{const p=phone();await db.transaction(async(tx:any)=>{h.rows.inventory[0].status="in_maintenance";await postStockWriterMovement(tx,{actor,item:p,quantityBefore:1,quantityAfter:0,ownershipDelta:0,valuationDeltaDinar:0,maintenanceDeltaDinar:0,movement:{id:"repair-m",storeId:actor.storeId,inventoryItemId:p.id,movementType:"out",quantity:1,referenceType:"maintenance",referenceId:"repair-a",movementDate:"2026-12-24"}});});expect(await rebuildStock(db,actor,"inventory:"+p.id,false)).toMatchObject({verified:true,reconstructed:{owned:1,physical:0,value:"100"}});expect(list("cash_register_transactions")).toHaveLength(0);});
});
