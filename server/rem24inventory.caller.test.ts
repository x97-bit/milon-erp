import { beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC, TRPCError } from "@trpc/server";
import { getTableName, SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const h = vi.hoisted(() => ({ rows: {} as Record<string, any[]>, writes: [] as any[], reads: [] as any[], failTable: "", inTx: false, txNo: 0 }));
vi.mock("drizzle-orm", async importOriginal => {
  const actual: any = await importOriginal();
  return { ...actual, eq:(column:any,value:any)=>({op:"eq",column,value}), ne:(column:any,value:any)=>({op:"ne",column,value}), and:(...args:any[])=>({op:"and",args}), or:(...args:any[])=>({op:"or",args}), inArray:(column:any,value:any)=>({op:"in",column,value}), desc:(column:any)=>column, gte:(column:any,value:any)=>({op:"gte",column,value}), lte:(column:any,value:any)=>({op:"lte",column,value}), gt:(column:any,value:any)=>({op:"gt",column,value}) };
});
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const { getTableName, SQL } = await import("drizzle-orm");
  const { MySqlDialect } = await import("drizzle-orm/mysql-core");
  const dialect = new MySqlDialect();
  function key(column:any){return Object.entries(schema).flatMap(([,table]:any)=>{if(!table||typeof table!=="object")return [];return Object.entries(table).filter(([,c])=>c===column).map(([k])=>k);})[0] || ({store_id:"storeId",operation_type:"kind",request_id:"requestId",actor_id:"actorId",result_json:"result",inventory_identity:"inventoryIdentity",legacy_id:"legacyId"} as any)[column?.name] || column?.name?.replace(/_([a-z])/g,(_:any,c:any)=>c.toUpperCase());}
  function match(row:any,w:any):boolean {
    if(!w)return true;
    if(w.op==="and")return w.args.every((a:any)=>match(row,a));
    if(w.op==="or")return w.args.some((a:any)=>match(row,a));
    if(w.op){const v=row[key(w.column)];return w.op==="eq"?v===w.value:w.op==="ne"?v!==w.value:w.op==="in"?w.value.includes(v):w.op==="gte"?v>=w.value:w.op==="lte"?v<=w.value:v>w.value;}
    if(w instanceof SQL){const q=dialect.sqlToQuery(w),text=q.sql;if(text.includes("NOT EXISTS")&&text.includes("maintenance"))return !(h.rows.maintenance||[]).some(m=>m.storeId===row.storeId&&!(text.includes("'cancelled'")?["completed","cancelled"]:["completed"]).includes(m.status)&&(m.inventoryId===row.id||!!row.purchaseId&&m.purchaseId===row.purchaseId));if(text.includes("reserved_quantity")&&text.includes("<"))return Number(row.reservedQuantity||0)<row.quantity;if(text.includes("<>"))return row.status!=="completed";if(text.includes("inventory_movements")&&text.includes("store_id"))return row.storeId===q.params[0];if(text.includes("IS NULL"))return row.result==null;if(text.includes("NOT IN")&&text.includes("migrated"))return !["migrated","archived"].includes(row.status);}
    return true;
  }
  const tx:any={
    select:(fields?:any)=>{
      let table:any,w:any,limit=Infinity,locked=false;
      const c:any={from:(t:any)=>{table=t;return c;},where:(v:any)=>{w=v;return c;},limit:(n:any)=>{limit=n;return c;},for:()=>{locked=true;return c;},orderBy:()=>c,offset:()=>c};
      c.then=(resolve:any,reject:any)=>Promise.resolve().then(()=>{
        const name=getTableName(table);h.reads.push({name,w,fields,locked,inTx:h.inTx,txNo:h.txNo});
        let rows=(h.rows[name]||[]).filter(r=>match(r,w)).slice(0,limit);
        if(fields){const keys=Object.keys(fields);if(keys.includes("totalItems"))return [{totalItems:rows.length,inStockItems:rows.filter(r=>r.status==="in_stock").length,totalCostDinar:rows.filter(r=>r.status==="in_stock").reduce((n,r)=>n+r.totalCostDinar*(r.productType==="phone"?1:r.quantity),0),purchaseValueDinar:rows.filter(r=>r.status==="in_stock").reduce((n,r)=>n+r.purchasePriceDinar*r.quantity,0)}];if(keys.includes("count")||keys.includes("total"))return [{[keys[0]]:rows.length}];rows=rows.map(r=>Object.fromEntries(Object.entries(fields).map(([k,col])=>[k,r[key(col)]])));}
        return structuredClone(rows);
      }).then(resolve,reject);return c;
    },
    insert:(table:any)=>({values:(data:any)=>{
      const name=getTableName(table);let executed=false;
      const run=(duplicate=false)=>{if(executed)throw Error("insert executed twice");executed=true;if(h.failTable===name)throw Error("synthetic posting failure");h.rows[name]??=[];const rows=Array.isArray(data)?data:[data];for(const original of rows){const row={...original};if(name==="xm_operation_receipts"){const found=h.rows[name].find(r=>r.storeId===row.storeId&&r.kind===row.kind&&r.requestId===row.requestId);if(found){if(!duplicate)throw Error("duplicate receipt");continue;}row.result??=null;}if(name==="spin_log")row.id??=h.rows[name].length+1;h.rows[name].push(row);h.writes.push({name,data:row,txNo:h.txNo,inTx:h.inTx});}return [{affectedRows:1,insertId:h.rows[name].length}];};
      const c:any={then:(a:any,b:any)=>Promise.resolve().then(()=>run()).then(a,b),onDuplicateKeyUpdate:()=>Promise.resolve().then(()=>run(true))};return c;
    }}),
    update:(table:any)=>({set:(data:any)=>({where:async(w:any)=>{
      const name=getTableName(table);if(h.failTable===name)throw Error("synthetic update failure");let affectedRows=0;
      for(const r of h.rows[name]||[]){if(!match(r,w))continue;affectedRows++;const set:any={};for(const [k,v]of Object.entries(data)){if(v instanceof SQL){const q=dialect.sqlToQuery(v);set[k]=q.sql.includes("+")?r[k]+Number(q.params[0]):r[k];}else set[k]=v;}Object.assign(r,set);h.writes.push({name,data:set,inTx:h.inTx,txNo:h.txNo});}return [{affectedRows}];
    }})}),
    execute:async(q:any)=>{const text=dialect.sqlToQuery(q).sql;if(text.includes("FROM loyalty_customers"))return [structuredClone(h.rows.loyalty_customers||[])];if(text.includes("FROM inventory"))return [structuredClone(h.rows.inventory||[])];return [[]];},
    delete:()=>({where:async()=>{throw Error("destructive path forbidden in synthetic suite");}}),
  };
  const db={...tx,transaction:async(fn:any)=>{const snapshot=structuredClone(h.rows),oldWrites=h.writes.length;h.inTx=true;h.txNo++;try{return await fn(tx);}catch(e){h.rows=snapshot;h.writes.splice(oldWrites);throw e;}finally{h.inTx=false;}}};
  return {db,schema};
});
vi.mock("./trpc",()=>{const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure,publicProcedure:t.procedure,middleware:t.middleware};});
vi.mock("./permissionMiddleware",()=>({requirePermission:(...permissions:string[])=>async({ctx,next}:any)=>{if(!ctx.user||ctx.deny||ctx.permissions&&permissions.some(p=>!ctx.permissions.includes(p)))throw new TRPCError({code:"FORBIDDEN"});return next();}}));
vi.mock("./middleware/auditTrail",()=>({auditInventoryCreate:async({next}:any)=>next(),auditInventoryUpdate:async({next}:any)=>next(),auditInventoryDelete:async({next}:any)=>next()}));
vi.mock("./operationalAttribution",()=>({resolveOperationalAttribution:async()=>({userId:"owner-a",employeeId:null})}));
vi.mock("./middleware/trpcRateLimit",()=>({publicCapabilityRateLimit:async({next}:any)=>next(),spinRateLimit:async({next}:any)=>next(),spinCustomerRateLimit:async({next}:any)=>next()}));

const {inventoryRouter}=await import("./inventoryRouter");
const {inventoryMovementsRouter}=await import("./settingsRouter");
const {loyaltyRouter}=await import("./loyaltyRouter");
const {publicGameRouter}=await import("./publicGameRouter");
const {accessoriesRouter}=await import("./accessoriesRouter");
const {canIssueReward,postInventoryLedger,assertStableTracking}=await import("./rem24inventoryPosting");
const ctx:any={user:{storeId:"store-a",userId:"owner-a",role:"store_admin",name:"Synthetic owner"}};
const caller=inventoryRouter.createCaller(ctx),movements=inventoryMovementsRouter.createCaller(ctx),loyalty=loyaltyRouter.createCaller(ctx),accessories=accessoriesRouter.createCaller(ctx);
const dialect=new MySqlDialect();
const base={id:"item-a",storeId:"store-a",name:"Synthetic accessory",productType:"accessory",quantity:10,reservedQuantity:0,status:"in_stock",itemStatus:"new",purchasePriceDinar:1000,totalCostDinar:1000,maintenanceCostDinar:0};
function seed(table:string,rows:any[]){h.rows[table]=structuredClone(rows);}
function ledger(){return h.rows.xm_inventory_ledger||[];}
function activity(){return h.rows.inventory_movements||[];}
function makeItem(overrides:any={}){seed("inventory",[{...base,...overrides}]);}
const manual=(overrides:any={})=>({inventoryItemId:"item-a",movementType:"out" as const,quantity:3,productName:"Ignored untrusted label",movementDate:"2026-12-24",...overrides});
const opening=(overrides:any={})=>({name:"Opening units",productType:"accessory" as const,quantity:10,purchaseCurrency:"IQD" as const,purchasePriceDinar:1000,purchasePricePerUnit:1000,...overrides});
function raffle(item:any={}){makeItem(item);seed("raffles",[{id:7,userId:"owner-a",storeId:"store-a",status:"active",inventoryId:"item-a"}]);seed("loyalty_customers",[{id:1,userId:"owner-a",storeId:"store-a",phone:"07700000000",name:"Synthetic",lifetimePoints:10}]);}
const writeOffInput=(overrides:any={})=>({id:"item-a",kind:"loss" as const,reason:"Synthetic lost device",businessDate:"2026-12-24",confirmPermanent:true as const,financialTreatment:"stock_only_pending_accounting_review" as const,...overrides});
beforeEach(()=>{h.rows={stores:[{id:"store-a"}],accounting_periods:[]};h.writes=[];h.reads=[];h.failTable="";h.inTx=false;h.txNo=0;vi.restoreAllMocks();});

describe("XM-06-01: atomic opening, real operation receipt and replay",()=>{
  it("creates 10 + adds 3 - counts 2: stock, activity and valuation reconcile",async()=>{
    const r=await caller.create(opening({requestId:"opening:001"}));
    await caller.addStock({id:r.id,quantity:3});await caller.stockCount({id:r.id,physicalQuantity:11,expectedQuantity:13,countDate:"2026-12-24"});
    expect(h.rows.inventory[0].quantity).toBe(11);expect(activity().reduce((n:number,m:any)=>n+(m.movementType==="out"?-m.quantity:m.quantity),0)).toBe(11);expect(ledger().reduce((n:number,m:any)=>n+m.signedDelta,0)).toBe(11);expect(ledger().reduce((n:number,m:any)=>n+Number(m.valuationDeltaDinar),0)).toBe(11000);
  });
  it("same keyed opening returns original identity; payload change conflicts",async()=>{
    const input=opening({requestId:"opening:002"});const first=await caller.create(input);expect(await caller.create(input)).toEqual(first);expect(h.rows.inventory).toHaveLength(1);expect(activity()).toHaveLength(1);expect(ledger()).toHaveLength(1);await expect(caller.create({...input,quantity:11})).rejects.toMatchObject({code:"CONFLICT"});
  });
  it("phone opening and accessory import each get one distinct movement",async()=>{
    const r=await caller.createBulk({items:[opening({productType:"phone",quantity:1,imei:"123456789012345"}),opening({quantity:7})],requestId:"opening:bulk1"});expect(r.ids).toHaveLength(2);expect(activity().map((m:any)=>m.quantity)).toEqual([1,7]);expect(ledger().map((m:any)=>m.trackingType)).toEqual(["serialized","quantity"]);expect(await caller.createBulk({items:[opening({productType:"phone",quantity:1,imei:"123456789012345"}),opening({quantity:7})],requestId:"opening:bulk1"})).toEqual(r);
  });
  it.each(["inventory_movements","xm_inventory_ledger"])("rolls back opening and receipt if %s fails",async(table)=>{h.failTable=table;await expect(caller.create(opening({requestId:"opening:fail"}))).rejects.toThrow("synthetic posting failure");expect(h.rows.inventory||[]).toHaveLength(0);expect(activity()).toHaveLength(0);expect(h.rows.xm_operation_receipts||[]).toHaveLength(0);});
  it("rejects multi-unit serialized accessory too",async()=>{await expect(caller.create(opening({imei:"123",quantity:2}))).rejects.toMatchObject({code:"BAD_REQUEST"});expect(h.writes).toHaveLength(0);});
});

describe("XM-06-02: manual movements are atomic stock postings",()=>{
  it("out 3 from 10 gives 7, one activity and signed/cost snapshot; keyed replay is harmless",async()=>{makeItem();const input=manual({requestId:"manual:0001"});await movements.create(input);await movements.create(input);expect(h.rows.inventory[0].quantity).toBe(7);expect(activity()).toHaveLength(1);expect(activity()[0]).toMatchObject({productName:base.name,quantity:3});expect(ledger()[0]).toMatchObject({signedDelta:-3,quantityBefore:10,quantityAfter:7,valuationDeltaDinar:"-3000"});});
  it.each([{quantity:1.5},{movementType:"unknown"},{quantity:11}])("refuses invalid manual delta %j",async data=>{makeItem();await expect(movements.create(manual(data))).rejects.toMatchObject({code:"BAD_REQUEST"});expect(h.rows.inventory[0].quantity).toBe(10);expect(activity()).toHaveLength(0);});
  it("cannot consume a maintenance reservation or post fake purchase",async()=>{makeItem({reservedQuantity:9});await expect(movements.create(manual())).rejects.toMatchObject({code:"BAD_REQUEST"});await expect(movements.create(manual({movementType:"in",referenceType:"purchase"}))).rejects.toMatchObject({code:"BAD_REQUEST"});expect(h.writes).toHaveLength(0);});
  it("stock rolls back if durable posting fails",async()=>{makeItem();h.failTable="xm_inventory_ledger";await expect(movements.create(manual())).rejects.toThrow();expect(h.rows.inventory[0].quantity).toBe(10);expect(activity()).toHaveLength(0);});
  it("tenant isolation and inventoryManage remain enforced",async()=>{makeItem({storeId:"store-b"});await expect(movements.create(manual())).rejects.toMatchObject({code:"NOT_FOUND"});await expect(inventoryMovementsRouter.createCaller({...ctx,permissions:["inventoryView"]}).create(manual())).rejects.toMatchObject({code:"FORBIDDEN"});});
});

describe("XM-06-03/04: stable tracking and same identity transaction",()=>{
  it.each(["update","updateWithSync"] as const)("%s rejects productType reinterpretation but preserves descriptive edit",async path=>{makeItem();await expect(caller[path]({id:"item-a",data:{productType:"phone"}})).rejects.toMatchObject({code:"BAD_REQUEST"});await caller[path]({id:"item-a",data:{name:"Updated metadata"}});expect(h.rows.inventory[0].name).toBe("Updated metadata");});
  it("sold phone cannot become quantity stock before a return",async()=>{makeItem({productType:"phone",quantity:1,status:"sold"});await expect(caller.update({id:"item-a",data:{productType:"accessory"}})).rejects.toMatchObject({code:"BAD_REQUEST"});});
  it("IMEI check and final UPDATE remain within same store-first transaction",async()=>{makeItem({productType:"phone",quantity:1,imei:"111"});await caller.update({id:"item-a",data:{imei:"222"}});expect(h.rows.inventory[0].imei).toBe("222");const checks=h.reads.filter(r=>r.name==="inventory"||r.name==="supplier_purchases");expect(checks.every(r=>r.inTx&&r.txNo===1)).toBe(true);expect(h.writes.filter(w=>w.name==="inventory").every(w=>w.inTx&&w.txNo===1)).toBe(true);expect(h.reads[0].name).toBe("stores");});
  it("quantity-tracked stock cannot become serialized by adding IMEI or lose an existing serial",async()=>{makeItem({quantity:1});await expect(caller.update({id:"item-a",data:{imei:"333"}})).rejects.toMatchObject({code:"BAD_REQUEST"});makeItem({quantity:1,imei:"111"});await expect(caller.update({id:"item-a",data:{imei:""}})).rejects.toMatchObject({code:"BAD_REQUEST"});});
  it("no-key legacy metadata callers still succeed; sold/purchase-linked identity edits are refused",async()=>{makeItem({productType:"phone",quantity:1,imei:"111",purchaseId:"purchase-1"});await caller.update({id:"item-a",data:{name:"Allowed metadata"}});await expect(caller.update({id:"item-a",data:{imei:"222"}})).rejects.toMatchObject({code:"BAD_REQUEST"});});
});

describe("XM-06-06/07: raffle, private wheel and public game stock writers",()=>{
  it("prize selection excludes reserved, damaged, invalid and foreign items",async()=>{
    seed("inventory",[
      {...base,id:"free",quantity:2,reservedQuantity:1},
      {...base,id:"reserved",quantity:1,reservedQuantity:1},
      {...base,id:"repair",itemStatus:"in_maintenance"},
      {...base,id:"invalid",quantity:0},
      {...base,id:"foreign",storeId:"store-b"},
    ]);
    expect((await loyalty.wheel.inventoryForPrizes()).map(i=>i.id)).toEqual(["free"]);
  });
  it.each([{quantity:1,reservedQuantity:1},{itemStatus:"needs_maintenance"},{productType:"phone",quantity:2}])("cannot activate a raffle with an unsafe prize %j",async row=>{
    raffle(row);
    await expect(loyalty.raffles.generateLink({raffleId:7})).rejects.toMatchObject({code:"CONFLICT"});
    expect(h.rows.raffles[0]).toMatchObject({status:"active"});
    expect(h.rows.raffles[0].raffleToken).toBeUndefined();
    expect(activity()).toHaveLength(0);
  });
  it("ledger failure rolls back raffle completion, movement, receipt and inventory",async()=>{
    raffle({quantity:2,reservedQuantity:1});h.failTable="xm_inventory_ledger";
    await expect(loyalty.raffles.draw({raffleId:7,requestId:"raffle:ledger-fail"})).rejects.toThrow("synthetic posting failure");
    expect(h.rows.inventory[0]).toMatchObject({quantity:2,reservedQuantity:1});
    expect(h.rows.raffles[0].status).toBe("active");
    expect(activity()).toHaveLength(0);expect(ledger()).toHaveLength(0);
    expect(h.rows.xm_operation_receipts||[]).toHaveLength(0);
  });
  it.each([{quantity:1,reservedQuantity:1},{quantity:0},{status:"sold"},{status:"in_maintenance"},{quantity:2,reservedQuantity:3}])("raffle rejects unavailable prize %j without completing",async row=>{raffle(row);await expect(loyalty.raffles.draw({raffleId:7})).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows.raffles[0].status).toBe("active");expect(activity()).toHaveLength(0);});
  it("one unreserved unit may be issued; repeat completed draw never consumes again",async()=>{raffle({quantity:2,reservedQuantity:1});await loyalty.raffles.draw({raffleId:7});expect(h.rows.inventory[0]).toMatchObject({quantity:1,reservedQuantity:1,status:"in_stock"});expect(activity()).toHaveLength(1);expect(ledger()[0]).toMatchObject({signedDelta:-1,unitCostDinar:1000,sourceDocument:"7"});await loyalty.raffles.draw({raffleId:7});expect(activity()).toHaveLength(1);});
  it("reward phone keeps raw identity quantity=1 while physical quantity becomes zero",async()=>{raffle({productType:"phone",quantity:1,imei:"111"});await loyalty.raffles.draw({raffleId:7});expect(h.rows.inventory[0]).toMatchObject({quantity:1,status:"sold"});expect(ledger()[0]).toMatchObject({quantityBefore:1,quantityAfter:0,signedDelta:-1});});
  it("active maintenance blocks reward even without a reservation",async()=>{raffle();seed("maintenance",[{id:"maint",storeId:"store-a",inventoryId:"item-a",status:"in_progress"}]);await expect(loyalty.raffles.draw({raffleId:7})).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows.raffles[0].status).toBe("active");});
  it.each(["completed","cancelled"])("%s maintenance history does not block an available reward or disappear",async status=>{
    raffle();seed("maintenance",[{id:"maint",storeId:"store-a",inventoryId:"item-a",status}]);
    const history=structuredClone(h.rows.maintenance);await loyalty.raffles.draw({raffleId:7});
    expect(h.rows.inventory[0].quantity).toBe(9);expect(activity()).toHaveLength(1);expect(ledger()).toHaveLength(1);
    expect(h.rows.maintenance).toEqual(history);
    const condition=h.reads.filter(r=>r.name==="inventory").flatMap(r=>r.w?.args||[r.w])
      .find(w=>w instanceof SQL&&dialect.sqlToQuery(w).sql.includes("reward_maintenance"));
    expect(condition).toBeTruthy();expect(dialect.sqlToQuery(condition).sql).toContain("NOT IN ('completed', 'cancelled')");
  });
  it("posting failure rolls back raffle winner and stock",async()=>{raffle();h.failTable="inventory_movements";await expect(loyalty.raffles.draw({raffleId:7})).rejects.toThrow();expect(h.rows.inventory[0].quantity).toBe(10);expect(h.rows.raffles[0].status).toBe("active");});
  const token="t".repeat(32),phone="07700000000";
  function wheel(reserved=0){makeItem({quantity:1,reservedQuantity:reserved});seed("loyalty_settings",[{id:1,userId:"owner-a",storeId:"store-a",isActive:true,gameEnabled:true,gameToken:token,spinLimitPerDay:0,minInvoiceForSpin:0,maxLoyaltyCostPct:"1"}]);seed("loyalty_customers",[{id:1,userId:"owner-a",storeId:"store-a",phone,lifetimePoints:10,totalPoints:10}]);seed("wheel_prizes",[{id:1,userId:"owner-a",storeId:"store-a",isActive:true,prizeType:"inventory_item",inventoryId:"item-a",probability:"1",nameAr:"Synthetic prize",realCost:"1"}]);seed("sales",[{id:"invoice-1",userId:"owner-a",storeId:"store-a",status:"posted",customerPhone:phone}]);seed("sale_items",[{id:"line",saleId:"invoice-1",storeId:"store-a",priceDinar:100000,purchaseCostDinar:1000,quantity:1}]);}
  it.each(["private","public"])("%s wheel issues exactly one movement and cost snapshot",async path=>{wheel();if(path==="private")await loyalty.wheel.spin({invoiceId:"invoice-1"});else await publicGameRouter.createCaller({} as any).spin({token,phone});expect(h.rows.inventory[0].quantity).toBe(0);expect(activity()).toHaveLength(1);expect(ledger()).toHaveLength(1);expect(ledger()[0].valuationDeltaDinar).toBe("-1000");});
  it.each(["private","public"])("%s wheel excludes fully reserved prizes",async path=>{wheel(1);const call=path==="private"?loyalty.wheel.spin({invoiceId:"invoice-1"}):publicGameRouter.createCaller({} as any).spin({token,phone});await expect(call).rejects.toThrow();expect(h.rows.inventory[0].quantity).toBe(1);expect(activity()).toHaveLength(0);});
});

describe("XM-06-09/11: valuation and permanent identity",()=>{
  it("summary uses book IQD 220000, with purchase 200000 kept separate",async()=>{makeItem({productType:"phone",quantity:1,purchasePriceDinar:200000,totalCostDinar:220000});expect(await caller.summary()).toMatchObject({totalCostDinar:220000,inventoryBookValueIQD:220000,purchaseValueDinar:200000});const query=h.reads.find(r=>r.fields?.totalCostDinar);const sql=dialect.sqlToQuery(query.fields.totalCostDinar).sql;expect(sql).toContain("total_cost_dinar");expect(sql).toContain("COALESCE(NULLIF(`inventory`.`total_cost_dinar`, 0), `inventory`.`purchase_price_dinar`, 0)");});
  it("ledger query is tenant-scoped and explicitly refuses a complete-history claim",async()=>{
    const r=await caller.create(opening());const first=ledger()[0];h.rows.xm_inventory_ledger.push({...first,id:"foreign",storeId:"store-b"});
    const result=await movements.ledger({inventoryIdentity:`inventory:${r.id}`});expect(result.coverage).toBe("documented_postings_only");expect(result.historicalOpeningApproved).toBe(false);expect(result.entries).toHaveLength(1);expect(result.entries[0].valuationDeltaDinar).toBe("10000");
    await expect(inventoryMovementsRouter.createCaller({...ctx,permissions:[]}).ledger({inventoryIdentity:`inventory:${r.id}`})).rejects.toMatchObject({code:"FORBIDDEN"});
  });
  it("batch valuation multiplies unit book cost once",async()=>{makeItem({quantity:3,totalCostDinar:220000,purchasePriceDinar:200000});expect(await caller.summary()).toMatchObject({inventoryBookValueIQD:660000,purchaseValueDinar:600000});});
  it("cost edit records zero units and explicit valuation delta without rewriting old snapshots",async()=>{makeItem({quantity:2});seed("sale_items",[{id:"historical",purchaseCostDinar:777}]);await caller.update({id:"item-a",data:{purchasePriceDinar:1500}});expect(ledger()[0]).toMatchObject({signedDelta:0,unitCostDinar:1500,valuationDeltaDinar:"1000"});expect(h.rows.sale_items[0].purchaseCostDinar).toBe(777);});
  it('failed legacy cleanup cannot erase an unposted identity or post a partial close-out',async()=>{
    makeItem();const before=structuredClone(h.rows.inventory);
    await expect(caller.delete('item-a')).rejects.toThrow('destructive path forbidden in synthetic suite');
    expect(h.rows.inventory).toEqual(before);expect(ledger()).toHaveLength(0);expect(activity()).toHaveLength(0);
  });
  it.each(['inventory_movements','xm_inventory_ledger','inventory'])('failed archive at %s cannot erase durable identity or post a partial close-out',async table=>{
    const r=await caller.create(opening());const before=structuredClone(h.rows.inventory);h.failTable=table;
    await expect(caller.delete(r.id)).rejects.toThrow(table==='inventory'?'synthetic update failure':'synthetic posting failure');
    expect(ledger()).toHaveLength(1);expect(ledger()[0].inventoryIdentity).toBe(`inventory:${r.id}`);
    expect(h.rows.inventory).toHaveLength(1);expect(h.rows.inventory).toEqual(before);expect(activity()).toHaveLength(1);
  });
  it('archives the durable identity once and preserves the original movement and valuation',async()=>{
    const r=await caller.create(opening());const prior=structuredClone(ledger()[0]);
    expect(await caller.delete(r.id)).toMatchObject({archived:true,identity:`inventory:${r.id}`,financialTreatment:'stock_only_pending_accounting_review'});
    expect(h.rows.inventory).toHaveLength(1);expect(h.rows.inventory[0].status).toBe('archived');
    expect(ledger()[0]).toEqual(prior);expect(ledger()[1]).toMatchObject({signedDelta:-10,valuationDeltaDinar:'-10000'});
    await expect(caller.delete(r.id)).rejects.toThrow();expect(ledger()).toHaveLength(2);expect(activity()).toHaveLength(2);
  });
  it("closed period refuses before business effects",async()=>{seed("accounting_periods",[{id:"p",storeId:"store-a",status:"closed",periodStart:"2026-01-01",periodEnd:"2026-12-31"}]);await expect(caller.create(opening())).rejects.toMatchObject({code:"CONFLICT"});expect(h.writes).toHaveLength(0);});
});

describe("XM-06-10: explicit accessory identity reconciliation",()=>{
  const item={id:"legacy-a",storeId:"store-a",userId:"owner-a",categoryId:"cat-a",name:"Legacy synthetic",quantity:10,purchasePriceDinar:1000,salePriceDinar:1500,status:"active",barcode:"bar-a"};
  const input=(v:any={})=>({id:"legacy-a",expectedQuantity:10,mode:"move_to_unified" as const,reason:"Physical count owner approval",confirmPhysicalIdentity:true as const,requestId:"reconcile:001",...v});
  it("moves explicit units to a new sellable identity once and preserves old snapshot",async()=>{seed("accessories_inventory",[item]);const r=await accessories.inventory.reconcile(input());expect(h.rows.inventory[0]).toMatchObject({id:r.inventoryId,quantity:10,productType:"accessory",totalCostDinar:1000});expect(h.rows.accessories_inventory[0]).toMatchObject({quantity:0,status:"migrated"});expect(JSON.parse(h.rows.xm_accessory_reconciliations[0].snapshot).quantity).toBe(10);await accessories.inventory.reconcile(input());expect(h.rows.inventory).toHaveLength(1);expect(activity()).toHaveLength(1);await expect(accessories.inventory.addStock({id:item.id,quantity:1})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});});
  it("already-recorded identical units link without adding any unified stock",async()=>{makeItem();seed("accessories_inventory",[item]);const r=await accessories.inventory.reconcile(input({mode:"already_in_unified",targetInventoryId:"item-a"}));expect(r.inventoryId).toBe("item-a");expect(h.rows.inventory[0].quantity).toBe(10);expect(h.rows.inventory).toHaveLength(1);expect(activity()).toHaveLength(0);});
  it("stale physical count, other store and missing target are refused",async()=>{seed("accessories_inventory",[item]);await expect(accessories.inventory.reconcile(input({expectedQuantity:9}))).rejects.toMatchObject({code:"CONFLICT"});await expect(accessories.inventory.reconcile(input({mode:"already_in_unified",targetInventoryId:"other-store"}))).rejects.toMatchObject({code:"PRECONDITION_FAILED"});await expect(accessories.inventory.reconcile(input({mode:"already_in_unified"}))).rejects.toMatchObject({code:"BAD_REQUEST"});expect(h.writes).toHaveLength(0);});
  it("legacy additions keep disclosed existing replacement-cost semantics with durable delta",async()=>{seed("accessories_inventory",[item]);await accessories.inventory.addStock({id:item.id,quantity:10,purchasePriceDinar:2000});expect(h.rows.accessories_inventory[0]).toMatchObject({quantity:20,purchasePriceDinar:2000});expect(ledger()[0]).toMatchObject({inventoryIdentity:"legacy_accessory:legacy-a",signedDelta:10,valuationDeltaDinar:"30000"});});
  it("archive does not delete history and refuses nonzero balance",async()=>{seed("accessories_inventory",[item]);await expect(accessories.inventory.delete({id:item.id})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});seed("accessories_inventory",[{...item,quantity:0}]);await accessories.inventory.delete({id:item.id});expect(h.rows.accessories_inventory[0].status).toBe("archived");});
});

describe("XM-06-12: controlled serialized write-off",()=>{
  it("one lost device creates one out, permanent cost snapshot and retains purchase/history",async()=>{makeItem({productType:"phone",quantity:1,imei:"111",purchaseId:"p-a",totalCostDinar:220000});const input=writeOffInput({requestId:"writeoff:001"});const r=await caller.writeOff(input);expect(r.costDinar).toBe(220000);expect(h.rows.inventory[0]).toMatchObject({quantity:1,status:"written_off",purchaseId:"p-a",imei:"111"});expect(ledger()[0]).toMatchObject({signedDelta:-1,valuationDeltaDinar:"-220000"});await caller.writeOff(input);expect(activity()).toHaveLength(1);await expect(caller.writeOff(writeOffInput())).rejects.toMatchObject({code:"PRECONDITION_FAILED"});});
  it.each([{status:"sold"},{reservedQuantity:1},{itemStatus:"needs_maintenance"},{quantity:2},{saleId:"sale"}])("cannot write off unsafe serialized state %j",async row=>{makeItem({productType:"phone",quantity:1,...row});await expect(caller.writeOff(writeOffInput())).rejects.toMatchObject({code:"PRECONDITION_FAILED"});expect(activity()).toHaveLength(0);});
  it("active maintenance and non-owner approval are refused",async()=>{makeItem({productType:"phone",quantity:1});seed("maintenance",[{id:"m",storeId:"store-a",inventoryId:"item-a",status:"in_progress"}]);await expect(caller.writeOff(writeOffInput())).rejects.toMatchObject({code:"PRECONDITION_FAILED"});await expect(inventoryRouter.createCaller({...ctx,user:{...ctx.user,role:"user"}}).writeOff(writeOffInput())).rejects.toMatchObject({code:"FORBIDDEN"});});
  it("does not allow repairable damage kind or missing accounting acknowledgement",async()=>{await expect(caller.writeOff(writeOffInput({kind:"repairable"}))).rejects.toMatchObject({code:"BAD_REQUEST"});await expect(caller.writeOff(writeOffInput({financialTreatment:undefined}))).rejects.toMatchObject({code:"BAD_REQUEST"});});
});
