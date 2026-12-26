import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC, TRPCError } from "@trpc/server";
import { getTableName, SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";

// This adapter models committed store-lock serialization and rollback. It never
// connects to SQL; live lock/isolation acceptance remains a separate requirement.
const h = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>, writes: [] as string[], reads: [] as {table:string;locked:boolean;tx:number}[],
  tail: Promise.resolve(), inTx: false, tx: 0, failTable: "", failAt: 1, afterWrite: false, seen: 0,
}));
vi.mock("drizzle-orm", async original => {
  const real:any = await original();
  const comparison = (op:string) => (column:any,value:any) => ({op,column,value});
  return {...real,eq:comparison("eq"),ne:comparison("ne"),gte:comparison("gte"),lte:comparison("lte"),
    and:(...args:any[])=>({op:"and",args}),or:(...args:any[])=>({op:"or",args}),inArray:comparison("in"),
    asc:(c:any)=>c,desc:(c:any)=>c};
});
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const {getTableName,SQL} = await import("drizzle-orm");
  const {MySqlDialect} = await import("drizzle-orm/mysql-core");
  const dialect = new MySqlDialect();
  const key = (column:any) => ({operation_type:"kind",result_json:"result",snapshot_json:"snapshot"} as any)[column.name] ?? column.name.replace(/_([a-z])/g,(_:string,c:string)=>c.toUpperCase());
  function matches(row:any,w:any):boolean {
    if(!w)return true;
    if(w.op==="and")return w.args.every((x:any)=>matches(row,x));
    if(w.op==="or")return w.args.some((x:any)=>matches(row,x));
    if(w.column){const v=row[key(w.column)];return w.op==="eq"?v===w.value:w.op==="ne"?v!==w.value:w.op==="gte"?v>=w.value:w.op==="lte"?v<=w.value:w.value.includes(v);}
    if(w instanceof SQL){const {sql,params}=dialect.sqlToQuery(w);
      if(sql.includes("NOT EXISTS")&&sql.includes("maintenance"))return !(h.rows.maintenance??[]).some(m=>m.storeId===row.storeId&&!['completed','cancelled'].includes(m.status)&&(m.inventoryId===row.id||row.purchaseId&&m.purchaseId===row.purchaseId));
      if(sql.toLowerCase().includes("is null")&&sql.includes("result_json"))return row.result==null;
      if(sql.includes("NOT IN")&&sql.includes("status"))return !['completed','cancelled'].includes(row.status);
      if(sql.includes("reserved_quantity")&&sql.includes("<"))return Number(row.reservedQuantity??0)<row.quantity;
      if(sql.startsWith("REPLACE(TRIM(")&&sql.includes("imei"))return params.includes(String(row.imei??"").replace(/\s/g,""));
      if(sql.includes("store_id")&&sql.includes(" = "))return row.storeId===params[0];
      throw Error("Unmodeled SQL predicate: "+sql);
    }
    throw Error("Unmodeled predicate");
  }
  const mutation = async (table:any,run:()=>any) => {
    const name=getTableName(table),failing=name===h.failTable&&++h.seen===h.failAt;
    if(failing&&!h.afterWrite)throw Error("finalstock injected "+name);
    const result=run();h.writes.push(name);
    if(failing&&h.afterWrite)throw Error("finalstock injected "+name);
    return result;
  };
  const tx:any = {
    select:(fields?:any)=>{let table:any,w:any,limit=Infinity,locked=false;const c:any={from:(t:any)=>{table=t;return c;},where:(p:any)=>{w=p;return c;},limit:(n:number)=>{limit=n;return c;},for:()=>{locked=true;return c;},orderBy:()=>c,offset:()=>c};c.then=(a:any,b:any)=>Promise.resolve().then(()=>{
      const name=getTableName(table);h.reads.push({table:name,locked,tx:h.inTx?h.tx:0});
      let result=(h.rows[name]??[]).filter(r=>matches(r,w)).slice(0,limit);
      if(fields)result=result.map(r=>Object.fromEntries(Object.entries(fields).map(([alias,col])=>[alias,r[key(col)]])));
      return structuredClone(result);
    }).then(a,b);return c;},
    insert:(table:any)=>({values:(data:any)=>{const run=(duplicate=false)=>mutation(table,()=>{
      const name=getTableName(table);h.rows[name]??=[];let count=0;
      for(const raw of Array.isArray(data)?data:[data]){
        const row={...structuredClone(raw),createdAt:new Date("2026-12-24T09:00:00Z")};
        if(name==="xm_operation_receipts"){
          if(h.rows[name].some(r=>r.storeId===row.storeId&&r.kind===row.kind&&r.requestId===row.requestId)){if(duplicate)continue;throw Error("duplicate receipt");}
          row.result??=null;
        }
        if(h.rows[name].some(r=>r.id===row.id))throw Object.assign(Error("duplicate primary key"),{code:"ER_DUP_ENTRY"});
        h.rows[name].push(row);count++;
      }
      return [{affectedRows:count}];
    });return {then:(a:any,b:any)=>Promise.resolve().then(()=>run()).then(a,b),onDuplicateKeyUpdate:()=>run(true)};}}),
    update:(table:any)=>({set:(data:any)=>({where:(w:any)=>mutation(table,()=>{let count=0;for(const row of h.rows[getTableName(table)]??[]){if(!matches(row,w))continue;count++;for(const [k,v] of Object.entries(data)){if(v instanceof SQL){const q=dialect.sqlToQuery(v);row[k]=q.sql.includes("+")?row[k]+Number(q.params[0]):row[k];}else row[k]=v;}}return [{affectedRows:count}];})})}),
    execute:async(statement:any)=>{const q=dialect.sqlToQuery(statement);
      if(q.sql.startsWith("UPDATE suppliers SET balance_iqd")){for(const row of h.rows.suppliers??[])if(row.id===q.params[1]&&row.storeId===q.params[2])row.balanceIQD+=Number(q.params[0]);return [{affectedRows:1}];}
      if(!q.sql.startsWith("INSERT INTO `settings`"))throw Error("No raw SQL execution in finalstock: "+q.sql);
      h.rows.settings??=[{id:"system:sales:SN:sequence",storeId:"system",key:"sales_sn_sequence_lock",value:"0"}];return [{affectedRows:1}];},
  };
  const db:any = {...tx,queryCache:{get:async()=>undefined,set:async()=>undefined},transaction:(run:any)=>{
    const job=h.tail.then(async()=>{const saved=structuredClone(h.rows),writes=h.writes.length;h.inTx=true;h.tx++;
      try{return await run(tx);}catch(e){h.rows=saved;h.writes.splice(writes);throw e;}finally{h.inTx=false;}
    });h.tail=job.then(()=>undefined,()=>undefined);return job;
  }};
  return {db,schema,queryCache:db.queryCache,CACHE_TTL:{SUBSCRIPTION:60000}};
});
vi.mock("./trpc",()=>{const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure,publicProcedure:t.procedure,middleware:t.middleware};});
vi.mock("./permissionMiddleware",()=>({requirePermission:(...permissions:string[])=>async({ctx,next}:any)=>{
  if(!ctx.user||ctx.permissions&&permissions.some(p=>!ctx.permissions.includes(p)))throw new TRPCError({code:"FORBIDDEN"});return next();
},userHasPermission:async()=>true,requireAnyPermission:()=>async({next}:any)=>next()}));
vi.mock("./auth",()=>({logAuditEvent:async()=>undefined}));
vi.mock("./middleware/auditTrail",()=>Object.fromEntries(["auditSaleCreate","auditSaleDelete","auditSaleBulkDelete","auditSaleItemUpdate","auditSaleItemDelete","auditInventoryCreate","auditInventoryUpdate","auditInventoryDelete","auditPurchaseCreate"].map(k=>[k,async({next}:any)=>next()])));
vi.mock("./middleware/trpcRateLimit",()=>({bulkOperationRateLimit:async({next}:any)=>next()}));
vi.mock("./operationalAttribution",()=>({resolveOperationalAttribution:async({userId}:any)=>({userId,employeeId:null})}));
vi.mock("./notificationRouter",()=>({createStoreNotification:async()=>undefined,getNotificationPreferences:async()=>({lowStockThreshold:5})}));
vi.mock("./customerLoyalty",()=>({earnSaleLoyalty:async()=>({loyaltyPointsEarned:0,loyaltyCustomerId:null}),reverseSaleLoyalty:async()=>undefined,legacyLoyaltyOnly:()=>undefined}));
vi.mock("./financePostingService",async()=>{
  const {schema}=await import("./db");
  let id=0;
  return {assertSalesTillOpen:async()=>({id:"till"}),addCashTransaction:async()=>undefined,
    requireCashTransaction:async({executor,...input}:any)=>{const key="cash-"+id++;await executor.insert(schema.cashRegisterTransactions).values({id:key,...input});return {id:key};},
    addJournalEntry:async({executor,...input}:any)=>{const key="journal-"+id++;await executor.insert(schema.journalEntries).values({id:key,...input});return {id:key,sequenceNumber:id};}};
});

const {db,schema}=await import("./db");
const {salesRouter}=await import("./salesRouter");
const {inventoryRouter}=await import("./inventoryRouter");
const {accessoriesRouter}=await import("./accessoriesRouter");
const {supplierPurchasesRouter}=await import("./supplierRouter");
const {postInventoryMovement}=await import("./rem24inventoryPosting");
const {postStockWriterMovement}=await import("./v4stockWriter");
const {saleStockDecision,issueSaleStock,saleVoidStockPlan}=await import("./rem24inventorySale");
const {stockState}=await import("./v2stockReplay");
const actor={storeId:"stock-test",userId:"owner",role:"store_admin",name:"Stock test owner"};
const context:any={user:actor,req:{},res:{}};
const sale=()=>salesRouter.createCaller(context),inventory=()=>inventoryRouter.createCaller(context),supplier=()=>supplierPurchasesRouter.createCaller(context);
const base={id:"item-a",storeId:actor.storeId,name:"Test item",productType:"accessory",quantity:1,reservedQuantity:0,status:"in_stock",itemStatus:"ready",purchasePriceDinar:100,totalCostDinar:100,maintenanceCostDinar:0,saleId:null};
const rows=(table:string)=>h.rows[table]??[];
const saleInput=(over:any={})=>({sellerName:"Test seller",customerName:"Test customer",saleDate:"2026-12-24",saleType:"cash",paymentMethod:"cash",items:[{inventoryId:base.id,name:"client label",productType:"accessory",quantity:1,priceDinar:200,priceUSD:0}],...over,...(over.requestId?{requestId:over.requestId==="lastpiece:two"?"123e4567-e89b-42d3-a456-426614174001":"123e4567-e89b-42d3-a456-426614174000"}:{})});
const stockInput=(over:any={})=>({productType:"accessory",name:"New test item",quantity:3,purchaseCurrency:"IQD",purchasePriceDinar:100,purchasePricePerUnit:100,...over});
const purchaseInput=(over:any={})=>({supplierId:"supplier-a",purchaseDate:"2026-12-24",name:"Purchase test item",productType:"accessory",quantity:3,purchaseCurrency:"IQD",priceOriginal:100,...over});
function fail(table:string,after=false,occurrence=1){h.failTable=table;h.afterWrite=after;h.failAt=occurrence;h.seen=0;}
function opening(item:any=base){h.rows.xm_v2_stock_openings=[{id:"approved",storeId:actor.storeId,identity:"inventory:"+item.id,businessDate:"2026-12-24",snapshot:JSON.stringify({item,state:stockState(item)}),baseline:"{}"}];}
beforeEach(()=>{
  h.rows={stores:[{id:actor.storeId,exchangeRate:1500}],inventory:[structuredClone(base)],accounting_periods:[],suppliers:[{id:"supplier-a",storeId:actor.storeId,name:"Test supplier",balanceIQD:0,balanceUSD:"0"}]};
  h.writes=[];h.reads=[];h.tail=Promise.resolve();h.inTx=false;h.tx=0;h.failTable="";h.seen=0;
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED","0");vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED","0");vi.stubEnv("XM_V2_DEVELOPMENT_GRANTS","");
  vi.spyOn(console,"error").mockImplementation(()=>undefined);
});
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});

describe("XM-06-11 actual sale callers and committed last-piece model",()=>{
  it.each(["accessory","spare_part","phone","imei_accessory"])("two cashiers sell the last %s only once",async kind=>{
    const item={...base,productType:kind==="imei_accessory"?"accessory":kind,...(kind==="imei_accessory"?{imei:"12345"}:{})};h.rows.inventory=[item];
    const other=salesRouter.createCaller({...context,user:{...actor,userId:"cashier-b"}});
    const result=await Promise.allSettled([sale().create(saleInput({requestId:"lastpiece:one"})),other.create(saleInput({requestId:"lastpiece:two"}))]);
    expect(result.map(r=>r.status)).toEqual(["fulfilled","rejected"]);
    expect(rows("sales")).toHaveLength(1);expect(rows("sale_items")).toHaveLength(1);expect(rows("inventory_movements")).toHaveLength(1);expect(rows("xm_inventory_ledger")).toHaveLength(1);
    expect(h.rows.inventory[0].status).toBe("sold");expect(h.rows.inventory[0].quantity).toBe(kind==="phone"||kind==="imei_accessory"?1:0);
    expect(rows("cash_register_transactions")).toHaveLength(1);expect(rows("journal_entries")).toHaveLength(1);
  });
  it("same sale request replays without another deduction after stock disappears",async()=>{
    const input=saleInput({requestId:"sale:stable"}),first=await sale().create(input as any);h.rows.inventory=[];
    expect(await sale().create(input as any)).toMatchObject({id:first.id});expect(rows("sales")).toHaveLength(1);expect(rows("xm_inventory_ledger")).toHaveLength(1);
    await expect(sale().create({...input,customerName:"Changed"} as any)).rejects.toMatchObject({code:"CONFLICT"});
  });
  it("two simultaneous retries of one sale request commit one invoice and one stock deduction",async()=>{
    const input=saleInput({requestId:"sale:concurrent"});const [first,second]=await Promise.all([sale().create(input as any),sale().create(input as any)]);
    expect(second.id).toBe(first.id);expect(rows("sales")).toHaveLength(1);expect(rows("inventory_movements")).toHaveLength(1);expect(rows("cash_register_transactions")).toHaveLength(1);
  });
  it.each([{reservedQuantity:1},{reservedQuantity:-1},{reservedQuantity:2},{quantity:1.5},{itemStatus:"needs_maintenance"},{quantity:2,imei:"serial"}])("rejects unsafe locked stock %j before source/money writes",async patch=>{
    Object.assign(h.rows.inventory[0],patch);await expect(sale().create(saleInput() as any)).rejects.toMatchObject({code:"CONFLICT"});expect(rows("sales")).toHaveLength(0);expect(rows("inventory_movements")).toHaveLength(0);
  });
  it.each(["inventoryId","purchaseId"])("active maintenance by %s blocks sale even with stale in-stock status",async link=>{
    Object.assign(h.rows.inventory[0],{purchaseId:"purchase-a"});h.rows.maintenance=[{id:"repair-a",storeId:actor.storeId,status:"in_progress",[link]:link==="inventoryId"?base.id:"purchase-a"}];
    await expect(sale().create(saleInput() as any)).rejects.toMatchObject({code:"NOT_FOUND"});expect(rows("sales")).toHaveLength(0);
  });
  it.each(["sales","sale_items","inventory","inventory_movements","xm_inventory_ledger","cash_register_transactions","journal_entries"])("failure after %s restores the invoice, stock, movement and money",async table=>{
    const before=structuredClone(h.rows);fail(table,true);await expect(sale().create(saleInput({requestId:"failedsale:one"}) as any)).rejects.toThrow("finalstock injected");
    for(const [name,data] of Object.entries(before))expect(rows(name)).toEqual(data);
    for(const name of ["sales","sale_items","inventory_movements","xm_inventory_ledger","journal_entries","cash_register_transactions"])expect(rows(name)).toHaveLength(0);
    h.failTable="";expect(await sale().create(saleInput({requestId:"failedsale:one"}) as any)).toHaveProperty("id");
  });
  it("sale snapshot preserves an explicit zero book cost, not a stale purchase fallback",async()=>{
    Object.assign(h.rows.inventory[0],{totalCostDinar:0,purchasePriceDinar:100});await sale().create(saleInput() as any);expect(rows("sale_items")[0].purchaseCostDinar).toBe(0);expect(rows("xm_inventory_ledger")[0].valuationDeltaDinar).toBe("0");
  });
  it("compare-and-set refuses a stale locked snapshot without a second issue",async()=>{
    const old=structuredClone(base),decision=saleStockDecision(old,1);h.rows.inventory[0].quantity=0;
    await expect(issueSaleStock(db,actor.storeId,"sale-a",old,decision)).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows.inventory[0].quantity).toBe(0);
  });
  it("failure after the second line's ledger restores both sold identities",async()=>{
    h.rows.inventory.push({...base,id:"item-b",productType:"spare_part"});const before=structuredClone(h.rows.inventory);fail("xm_inventory_ledger",true,2);
    const input=saleInput({items:[...saleInput().items,{...saleInput().items[0],inventoryId:"item-b"}]});
    await expect(sale().create(input as any)).rejects.toThrow("finalstock injected");expect(h.rows.inventory).toEqual(before);expect(rows("sales")).toHaveLength(0);expect(rows("sale_items")).toHaveLength(0);expect(rows("xm_inventory_ledger")).toHaveLength(0);
  });
});

describe("XM-06-11 actual inventory commands, receipts and failure boundaries",()=>{
  it("store lock precedes receipt and changed keyed payload cannot add twice",async()=>{
    const input={id:base.id,quantity:2,requestId:"stockadd:one"};const first=await inventory().addStock(input);expect(await inventory().addStock(input)).toEqual(first);expect(h.rows.inventory[0].quantity).toBe(3);
    expect(h.reads[0]).toMatchObject({table:"stores",locked:true});expect(h.reads.findIndex(r=>r.table==="xm_operation_receipts")).toBeGreaterThan(0);
    await expect(inventory().addStock({...input,quantity:3})).rejects.toMatchObject({code:"CONFLICT"});expect(rows("xm_inventory_ledger")).toHaveLength(1);
  });
  it("two concurrent identical inventory requests return one receipt and add quantity once",async()=>{
    const input={id:base.id,quantity:2,requestId:"stockadd:concurrent"};const [first,second]=await Promise.all([inventory().addStock(input),inventory().addStock(input)]);
    expect(second).toEqual(first);expect(h.rows.inventory[0].quantity).toBe(3);expect(rows("xm_operation_receipts")).toHaveLength(1);expect(rows("xm_inventory_ledger")).toHaveLength(1);
  });
  it.each(["create","createBulk","addStock","stockCount"])("%s rolls back the second durable write with no partial receipt",async kind=>{
    const before=structuredClone(h.rows.inventory);fail("xm_inventory_ledger",true,kind==="createBulk"?2:1);
    const input:any=kind==="create"?stockInput({requestId:"stockcreate:one"}):kind==="createBulk"?{items:[stockInput(),stockInput({name:"Second"})],requestId:"stockbulk:one"}:kind==="addStock"?{id:base.id,quantity:2,requestId:"stockadd:fail"}:{id:base.id,physicalQuantity:0,countDate:"2026-12-24",requestId:"stockcount:fail"};
    await expect((inventory() as any)[kind](input)).rejects.toThrow("finalstock injected");expect(h.rows.inventory).toEqual(before);expect(rows("inventory_movements")).toHaveLength(0);expect(rows("xm_inventory_ledger")).toHaveLength(0);expect(rows("xm_operation_receipts")).toHaveLength(0);
  });
  it("two stale counts cannot both decrement committed stock",async()=>{
    Object.assign(h.rows.inventory[0],{quantity:5});const input={id:base.id,physicalQuantity:3,expectedQuantity:5,countDate:"2026-12-24"};
    const result=await Promise.allSettled([inventory().stockCount(input),inventory().stockCount(input)]);expect(result.map(r=>r.status)).toEqual(["fulfilled","rejected"]);expect(h.rows.inventory[0].quantity).toBe(3);expect(rows("xm_inventory_ledger")).toHaveLength(1);
  });
  it("legacy accessory add has a replay receipt and rolls back on a durable failure",async()=>{
    h.rows.accessories_inventory=[{...base,id:"legacy-a",status:"active"}];const caller=accessoriesRouter.createCaller(context);const input={id:"legacy-a",quantity:2,requestId:"legacyadd:one"};
    await caller.inventory.addStock(input);await caller.inventory.addStock(input);expect(h.rows.accessories_inventory[0].quantity).toBe(3);expect(rows("xm_inventory_ledger")).toHaveLength(1);
    fail("xm_inventory_ledger",true);await expect(caller.inventory.addStock({...input,requestId:"legacyadd:fail"})).rejects.toThrow();expect(h.rows.accessories_inventory[0].quantity).toBe(3);expect(rows("xm_operation_receipts")).toHaveLength(1);
  });
  it("serialized opening uses the normalized saved IMEI in both stock ledgers",async()=>{
    vi.stubEnv("XM_V2_DEVELOPMENT_GRANTS",JSON.stringify({[actor.storeId]:["stock"]}));
    const result=await inventory().create(stockInput({productType:"phone",imei:"123 45",quantity:1,requestId:"imeiopening:one"}));
    expect(h.rows.inventory.find(i=>i.id===result.id).imei).toBe("12345");expect(rows("inventory_movements")[0].imei).toBe("12345");expect(JSON.parse(rows("xm_inventory_ledger")[0].snapshot).imei).toBe("12345");
  });
});

describe("XM-06-11 source-owned purchase and maintenance transfer",()=>{
  it("purchase source, inventory and stock ledger commit once under the store-first receipt",async()=>{
    const input=purchaseInput({requestId:"purchase:one"}),first=await supplier().create(input as any);expect(await supplier().create(input as any)).toEqual(first);
    expect(rows("supplier_purchases")).toHaveLength(1);expect(rows("inventory_movements")).toHaveLength(1);expect(rows("xm_inventory_ledger")[0]).toMatchObject({sourceType:"purchase",sourceDocument:first.id,signedDelta:3});expect(h.reads[0]).toMatchObject({table:"stores",locked:true});
  });
  it("quantity-tracked purchases with IMEI cannot create multiple serialized units",async()=>{
    await expect(supplier().create(purchaseInput({imei:"123",quantity:2}) as any)).rejects.toMatchObject({code:"BAD_REQUEST"});expect(rows("supplier_purchases")).toHaveLength(0);
  });
  it.each(["supplier_purchases","inventory","inventory_movements","xm_inventory_ledger"])("purchase %s failure rolls back source and stock",async table=>{
    fail(table,true);await expect(supplier().create(purchaseInput({requestId:"purchase:fail"}) as any)).rejects.toThrow();expect(rows("supplier_purchases")).toHaveLength(0);expect(h.rows.inventory).toEqual([base]);expect(rows("xm_operation_receipts")).toHaveLength(0);expect(rows("xm_inventory_ledger")).toHaveLength(0);
  });
  function phone(){h.rows.inventory=[{...base,productType:"phone",imei:"123",purchaseId:"purchase-a"}];h.rows.supplier_purchases=[{id:"purchase-a",storeId:actor.storeId,supplierId:"supplier-a",name:base.name,productType:"phone",quantity:1,imei:"123",status:"in_stock",purchaseCurrency:"IQD",priceOriginal:"100",priceIQD:100,purchaseDate:"2026-12-24"}];}
  const transfer={purchaseId:"purchase-a",requestId:"maintenance:one",maintenanceDate:"2026-12-24"};
  it("replayed maintenance transfer keeps one owned device and one custody movement",async()=>{
    phone();const first=await supplier().sendToMaintenance(transfer);expect(await supplier().sendToMaintenance(transfer)).toEqual(first);
    expect(h.rows.inventory[0]).toMatchObject({quantity:1,status:"in_maintenance",purchaseId:"purchase-a"});expect(rows("maintenance")).toHaveLength(1);expect(rows("xm_inventory_ledger")[0]).toMatchObject({ownershipDelta:0,physicalDelta:-1,valuationDeltaDinar:"0"});
  });
  it.each(["maintenance","maintenance_events","supplier_purchases","inventory","inventory_movements","xm_inventory_ledger"])("failed transfer after %s retains source, location and ownership",async table=>{
    phone();const before=structuredClone(h.rows);fail(table,true);await expect(supplier().sendToMaintenance(transfer)).rejects.toThrow();expect(h.rows.inventory).toEqual(before.inventory);expect(h.rows.supplier_purchases).toEqual(before.supplier_purchases);expect(rows("maintenance")).toHaveLength(0);expect(rows("inventory_movements")).toHaveLength(0);expect(rows("xm_operation_receipts")).toHaveLength(0);
  });
  it("supplier metadata cannot remove a historic serial identity",async()=>{
    phone();await expect(supplier().update({id:"purchase-a",data:{imei:""}})).rejects.toMatchObject({code:"BAD_REQUEST"});expect(h.rows.inventory[0].imei).toBe("123");expect(h.rows.supplier_purchases[0].imei).toBe("123");
  });
});

describe("XM-06-11 fixed stock postings OFF/ON and rollback",()=>{
  const args=(over:any={})=>({actor,item:{...base,quantity:5},movementId:"stable-move",movementType:"out",quantityBefore:5,quantityAfter:4,sourceType:"sale",sourceDocument:"source-a",date:"2026-12-24",...over});
  it.each([false,true])("stable posting is idempotent with V2 enabled=%s even after later stock changes",async enabled=>{
    h.rows.inventory=[{...base,quantity:4}];if(enabled){vi.stubEnv("XM_V2_DEVELOPMENT_GRANTS",JSON.stringify({[actor.storeId]:["stock"]}));opening({...base,quantity:5});}
    await db.transaction((tx:any)=>postInventoryMovement(tx,args()));h.rows.inventory[0].quantity=2;
    await db.transaction((tx:any)=>postInventoryMovement(tx,args()));expect(rows("inventory_movements")).toHaveLength(1);expect(rows("xm_inventory_ledger")).toHaveLength(1);expect(rows("xm_v2_stock_events")).toHaveLength(enabled?1:0);
    await expect(db.transaction((tx:any)=>postInventoryMovement(tx,args({quantityAfter:3})))).rejects.toMatchObject({code:"CONFLICT"});
  });
  it("V2 flag rollback does not duplicate an already posted stable source",async()=>{
    h.rows.inventory=[{...base,quantity:4}];vi.stubEnv("XM_V2_DEVELOPMENT_GRANTS",JSON.stringify({[actor.storeId]:["stock"]}));opening({...base,quantity:5});await postInventoryMovement(db,args());vi.stubEnv("XM_V2_DEVELOPMENT_GRANTS","");await postInventoryMovement(db,args());expect(rows("xm_inventory_ledger")).toHaveLength(1);expect(rows("xm_v2_stock_events")).toHaveLength(1);
  });
  it.each(["inventory_movements","xm_inventory_ledger","xm_v2_stock_events"])("fixed writer %s failure restores all dependent writes",async table=>{
    vi.stubEnv("XM_V2_DEVELOPMENT_GRANTS",JSON.stringify({[actor.storeId]:["stock"]}));opening({...base,quantity:5});h.rows.inventory=[{...base,quantity:5}];fail(table,true);
    await expect(db.transaction(async(tx:any)=>{h.rows.inventory[0].quantity=4;await postInventoryMovement(tx,args());})).rejects.toThrow();expect(h.rows.inventory[0].quantity).toBe(5);expect(rows("inventory_movements")).toHaveLength(0);expect(rows("xm_inventory_ledger")).toHaveLength(0);expect(rows("xm_v2_stock_events")).toHaveLength(0);
  });
  it("writer bridge retains attribution and replays the exact source once",async()=>{
    const movement={id:"writer-a",storeId:actor.storeId,inventoryItemId:base.id,movementType:"out",quantity:1,referenceType:"sale",referenceId:"sale-a",performedByUserId:actor.userId,performedByEmployeeId:"employee-a",movementDate:"2026-12-24"};
    const input={actor,item:{...base,quantity:5},quantityBefore:5,quantityAfter:4,movement};await postStockWriterMovement(db,input);await postStockWriterMovement(db,input);expect(rows("inventory_movements")).toHaveLength(1);expect(rows("inventory_movements")[0].performedByEmployeeId).toBe("employee-a");expect(rows("xm_inventory_ledger")).toHaveLength(1);
  });
});

describe("XM-06-11 sale cancellation cannot revive another custody cycle",()=>{
  it.each([{status:"in_stock"},{status:"in_maintenance"},{status:"archived"},{status:"written_off"},{saleId:"new-sale"},{imei:"other-device"},{quantity:2},{reservedQuantity:1}])("refuses serialized changed custody %j",patch=>{
    expect(()=>saleVoidStockPlan({...base,productType:"phone",imei:"123",status:"sold",saleId:"old-sale",...patch},{quantity:1,imei:"123"},"old-sale",1)).toThrow();
  });
  it("restores a matching serial once and accepts normalized legacy IMEI",()=>{
    expect(saleVoidStockPlan({...base,productType:"phone",imei:"123 45",status:"sold",saleId:"old-sale"},{quantity:1,imei:"12345"},"old-sale",1)).toEqual({serialized:true,before:0,after:1});
  });
  it("quantity restoration preserves reservations and rejects integer overflow",()=>{
    expect(saleVoidStockPlan({...base,quantity:3,reservedQuantity:2},{quantity:2},"old-sale",2)).toEqual({serialized:false,before:3,after:5});expect(()=>saleVoidStockPlan({...base,quantity:2_147_483_647},{quantity:1},"old-sale",1)).toThrow();
  });
  it("actual old invoice cancellation refuses a device sold again and leaves all rows intact",async()=>{
    h.rows.sales=[{id:"old-sale",storeId:actor.storeId,userId:actor.userId,status:"posted",invoiceNumber:"SN0001",saleDate:"2026-12-24",saleType:"cash",totalPriceDinar:200}];
    h.rows.sale_items=[{id:"line-a",storeId:actor.storeId,saleId:"old-sale",inventoryId:base.id,productType:"phone",quantity:1,returnedQuantity:0,purchaseCostDinar:100}];
    h.rows.inventory=[{...base,productType:"phone",status:"sold",saleId:"new-sale"}];const before=structuredClone(h.rows);
    await expect(sale().delete({id:"old-sale",reason:"Test cancellation",requestId:"void:old-sale"})).rejects.toMatchObject({code:"CONFLICT"});expect(h.rows.inventory).toEqual(before.inventory);expect(h.rows.sales).toEqual(before.sales);expect(rows("xm_operation_receipts")).toHaveLength(0);expect(rows("inventory_movements")).toHaveLength(0);
  });
  function voidSource(serialized=false){
    h.rows.sales=[{id:"old-sale",storeId:actor.storeId,userId:actor.userId,status:"posted",invoiceNumber:"SN0001",saleDate:"2026-12-24",saleType:"cash",totalPriceDinar:200}];
    h.rows.sale_items=[{id:"line-a",storeId:actor.storeId,saleId:"old-sale",inventoryId:base.id,productType:serialized?"phone":"accessory",quantity:1,returnedQuantity:0,purchaseCostDinar:100}];
    h.rows.inventory=[{...base,quantity:serialized?1:0,productType:serialized?"phone":"accessory",status:"sold",saleId:serialized?"old-sale":null}];
    h.rows.cash_register_transactions=[{id:"cash-source",storeId:actor.storeId,referenceType:"sale",referenceId:"old-sale",direction:"in",amountIQD:200}];
  }
  it.each([false,true])("actual %s serialized cancellation restores exactly once",async serialized=>{
    voidSource(serialized);const input={id:"old-sale",reason:"Test cancellation",requestId:"void:one"};const first=await sale().delete(input);expect(await sale().delete(input)).toEqual(first);
    expect(h.rows.inventory[0]).toMatchObject({quantity:1,status:"in_stock",saleId:null});expect(rows("xm_inventory_ledger")).toHaveLength(1);expect(rows("inventory_movements")).toHaveLength(1);expect(rows("sales")[0].status).toBe("voided");
  });
  it.each(["inventory","inventory_movements","xm_inventory_ledger","sale_items","cash_register_transactions","journal_entries","sales"])("cancellation failure after %s restores the sold state and all dependent money",async table=>{
    voidSource(true);const before=structuredClone(h.rows);fail(table,true);await expect(sale().delete({id:"old-sale",reason:"Test cancellation",requestId:"void:fail"})).rejects.toThrow();
    expect(h.rows.inventory).toEqual(before.inventory);expect(h.rows.sales).toEqual(before.sales);expect(h.rows.sale_items).toEqual(before.sale_items);expect(h.rows.cash_register_transactions).toEqual(before.cash_register_transactions);expect(rows("xm_inventory_ledger")).toHaveLength(0);expect(rows("xm_operation_receipts")).toHaveLength(0);
  });
  it("legacy unlinked sold phone is normalized to one unit rather than preserving a corrupt batch quantity",async()=>{
    voidSource(true);Object.assign(h.rows.inventory[0],{saleId:null,quantity:19});await sale().delete({id:"old-sale",reason:"Test legacy cancellation"});expect(h.rows.inventory[0]).toMatchObject({quantity:1,status:"in_stock"});expect(rows("xm_inventory_ledger")[0].signedDelta).toBe(1);
  });
});
