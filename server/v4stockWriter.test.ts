import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { initTRPC, TRPCError } from '@trpc/server';

const h = vi.hoisted(() => ({ rows: {} as Record<string, any[]>, fail: '', writes: [] as string[], inTx: false }));
vi.mock('drizzle-orm', async original => {
  const real: any = await original();
  return {...real, eq:(column:any,value:any)=>({column,value}), ne:(column:any,value:any)=>({column,value,not:true}),
    and:(...args:any[])=>({args}), or:(...args:any[])=>({args,any:true}), inArray:(column:any,value:any[])=>({column,value,many:true}),
    asc:(c:any)=>c, desc:(c:any)=>c, gte:(column:any,value:any)=>({column,value,gte:true})};
});
vi.mock('./db', async () => {
  const schema = await import('../drizzle/schema');
  const {getTableName, SQL} = await import('drizzle-orm');
  const {MySqlDialect} = await import('drizzle-orm/mysql-core');
  const dialect = new MySqlDialect();
  const key = (column:any) => ({operation_type:'kind',result_json:'result'} as any)[column.name] ?? column.name.replace(/_([a-z])/g,(_:string,c:string)=>c.toUpperCase());
  function matches(row:any,where:any):boolean {
    if (!where) return true;
    if (where.args) return where.any ? where.args.some((w:any)=>matches(row,w)) : where.args.every((w:any)=>matches(row,w));
    if (where.column) {const v=row[key(where.column)];return where.many?where.value.includes(v):where.not?v!==where.value:where.gte?v>=where.value:v===where.value;}
    if (where instanceof SQL) {const q=dialect.sqlToQuery(where);if(q.sql.includes('IS NULL'))return row.result==null;if(q.sql.includes('NOT IN')&&q.sql.includes('status'))return !['completed','cancelled'].includes(row.status);}
    return true;
  }
  const tx:any={
    select:()=>{let table:any,where:any,limit=Infinity;const c:any={from:(t:any)=>{table=t;return c;},where:(w:any)=>{where=w;return c;},limit:(n:number)=>{limit=n;return c;},for:()=>c,orderBy:()=>c};c.then=(a:any,b:any)=>Promise.resolve().then(()=>structuredClone((h.rows[getTableName(table)]??[]).filter(r=>matches(r,where)).slice(0,limit))).then(a,b);return c;},
    insert:(table:any)=>({values:(data:any)=>{const run=(duplicate=false)=>{const name=getTableName(table);if(h.fail===name)throw Error('controlled stock failure');h.rows[name]??=[];for(const original of Array.isArray(data)?data:[data]){const row={...structuredClone(original),createdAt:new Date('2026-12-24T09:00:00Z')};if(name==='xm_operation_receipts'){const prior=h.rows[name].find(r=>r.storeId===row.storeId&&r.kind===row.kind&&r.requestId===row.requestId);if(prior&&duplicate)continue;row.result??=null;}if(h.rows[name].some(r=>r.id===row.id))throw Error('duplicate durable id');h.rows[name].push(row);h.writes.push(name);}return [{affectedRows:1}];};return {then:(a:any,b:any)=>Promise.resolve().then(()=>run()).then(a,b),onDuplicateKeyUpdate:()=>Promise.resolve().then(()=>run(true))};}}),
    update:(table:any)=>({set:(data:any)=>({where:async(where:any)=>{const name=getTableName(table);if(h.fail===name)throw Error('controlled stock failure');let affectedRows=0;for(const row of h.rows[name]??[]){if(!matches(row,where))continue;affectedRows++;for(const [k,v] of Object.entries(data)){if(v instanceof SQL){const q=dialect.sqlToQuery(v);row[k]=q.sql.includes('+')?row[k]+Number(q.params[0]):row[k]-Number(q.params[0]);}else row[k]=v;}h.writes.push(name);}return [{affectedRows}];}})}),
  };
  const db={...tx,transaction:async(fn:any)=>{const saved=structuredClone(h.rows),n=h.writes.length;h.inTx=true;try{return await fn(tx);}catch(e){h.rows=saved;h.writes.splice(n);throw e;}finally{h.inTx=false;}}};
  return {db,schema};
});
vi.mock('./trpc',()=>{const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure,publicProcedure:t.procedure,middleware:t.middleware};});
vi.mock('./permissionMiddleware',()=>({requirePermission:(...permissions:string[])=>async({ctx,next}:any)=>{if(!ctx.user||ctx.deny||ctx.permissions&&permissions.some(p=>!ctx.permissions.includes(p)))throw new TRPCError({code:'FORBIDDEN'});return next();},requireAnyPermission:()=>async({next}:any)=>next(),userHasPermission:async()=>true}));
vi.mock('./financePostingService',()=>({addJournalEntry:vi.fn(),addCashTransaction:vi.fn(),requireCashTransaction:vi.fn(),assertSalesTillOpen:vi.fn()}));
vi.mock('./auth',()=>({logAuditEvent:vi.fn()}));
vi.mock('./operationalAttribution',()=>({resolveOperationalAttribution:async({userId}:any)=>({userId,employeeId:null})}));
vi.mock('./middleware/auditTrail',()=>({auditInventoryCreate:({next}:any)=>next(),auditInventoryUpdate:({next}:any)=>next(),auditInventoryDelete:({next}:any)=>next()}));
const {db,schema}=await import('./db');
const {postStockWriterMovement,stockRepairTransfer}=await import('./v4stockWriter');
const {rebuildStock}=await import('./v2stockService');
const {stockState}=await import('./v2stockReplay');
const {v2stockRouter}=await import('./v2stockRouter');
const {inventoryRouter}=await import('./inventoryRouter');
const {postInventoryLedger}=await import('./rem24inventoryPosting');
const {restoreInventoryForSaleItem}=await import('./returnsRouter');
const {replaceEstimatePartRequests}=await import('./maintenanceRouter');
const actor={storeId:'store-a',userId:'owner-a',role:'store_admin',name:'Stock owner'};
const item={id:'item-a',storeId:'store-a',name:'Stock part',productType:'spare_part',quantity:10,reservedQuantity:0,status:'in_stock',itemStatus:'ready',purchasePriceDinar:1000,totalCostDinar:1000,maintenanceCostDinar:0};
function opening(i:any=item){h.rows.xm_v2_stock_openings=[{id:'opening-a',storeId:actor.storeId,identity:'inventory:'+i.id,businessDate:'2026-12-24',snapshot:JSON.stringify({item:i,state:stockState(i)}),baseline:'{}'}];}
function movement(type:string,over:any={}){return {id:'movement-a',storeId:actor.storeId,inventoryItemId:item.id,movementType:'out',quantity:2,productName:item.name,productType:item.productType,source:'inventory',destination:type,referenceType:type,referenceId:'document-a',performedBy:actor.name,performedByUserId:actor.userId,performedByEmployeeId:'employee-a',notes:'immutable stock evidence',movementDate:'2026-12-24',...over};}
const writer=(type:string,over:any={})=>db.transaction(async tx=>{h.rows.inventory[0].quantity=8;return postStockWriterMovement(tx,{actor,item,movement:movement(type),quantityBefore:10,quantityAfter:8,...over});});
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-24T09:00:00Z'));h.rows={inventory:[structuredClone(item)],stores:[{id:actor.storeId}],xm_v2_stock_events:[]};h.fail='';h.writes=[];process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[actor.storeId]:['stock']});});
afterEach(()=>{vi.useRealTimers();delete process.env.XM_V2_DEVELOPMENT_GRANTS;});

describe('V4 real inventory posting bridge',()=>{
  it.each(['sale','sale_void','return','return_reversal','exchange','maintenance','external_maintenance','maintenance_part_return','inventory_restore','inventory_deletion_cleanup','warranty_replacement','purchase'])('%s is immediately reconstructible with no deferred inference',async type=>{opening();await writer(type);expect(h.rows.inventory_movements[0]).toMatchObject(movement(type));expect(h.rows.xm_inventory_ledger[0]).toMatchObject({signedDelta:-2,valuationDeltaDinar:'-2000',sourceType:type,sourceDocument:'document-a'});const r=await rebuildStock(db,actor,'inventory:item-a',false);expect(r).toMatchObject({verified:true,unposted:0,reconstructed:{owned:8,physical:8,value:'8000'}});expect(r.atomicCoverage.deferredSources).toEqual([]);});
  it.each(['sale','sale_void','return','return_reversal','exchange','maintenance','external_maintenance','maintenance_part_return','inventory_restore','warranty_replacement','purchase'])('%s rolls back quantity, original movement and both ledgers on injected failure',async type=>{opening();h.fail='xm_v2_stock_events';await expect(writer(type)).rejects.toThrow('controlled stock failure');expect(h.rows.inventory[0]).toEqual(item);expect(h.rows.inventory_movements??[]).toHaveLength(0);expect(h.rows.xm_inventory_ledger??[]).toHaveLength(0);expect(h.rows.xm_v2_stock_events).toHaveLength(0);});
  it.each(['inventory_movements','xm_inventory_ledger'])('failure in %s cannot leave partial stock',async table=>{opening();h.fail=table;await expect(writer('sale')).rejects.toThrow();expect(h.rows.inventory[0].quantity).toBe(10);expect(h.rows.inventory_movements??[]).toHaveLength(0);});
  it('rejects tenant, item, quantity and movement-sign disagreement',async()=>{for(const patch of [{storeId:'foreign'},{inventoryItemId:'foreign'},{quantity:3},{movementType:'in'}])await expect(postStockWriterMovement(db,{actor,item,movement:movement('sale',patch),quantityBefore:10,quantityAfter:8})).rejects.toThrow();expect(h.writes).toEqual([]);});
  it('does not invent opening history for an unapproved identity',async()=>{await writer('sale');expect(h.rows.xm_inventory_ledger).toHaveLength(1);expect(h.rows.xm_v2_stock_events).toHaveLength(0);});
  it('serialized maintenance transfer retains ownership and capitalization',async()=>{const phone={...item,quantity:1,productType:'phone',imei:'device-a',totalCostDinar:220000,maintenanceCostDinar:20000};h.rows.inventory=[phone];opening(phone);await db.transaction(async tx=>{h.rows.inventory[0].status='in_maintenance';await postStockWriterMovement(tx,{actor,item:phone,movement:movement('maintenance',{quantity:1,productType:'phone'}),quantityBefore:1,quantityAfter:0,...stockRepairTransfer(phone)});});expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({verified:true,reconstructed:{owned:1,physical:0,value:'220000',maintenance:'20000'}});});
  it('actual return writer restores using the frozen sale cost and preserves attribution',async()=>{h.rows.inventory[0].quantity=8;opening({...item,quantity:8});await db.transaction(tx=>restoreInventoryForSaleItem(tx,{saleItem:{id:'line-a',inventoryId:item.id,name:item.name,productType:item.productType,purchaseCostDinar:1000},storeId:actor.storeId,userId:actor.userId,quantity:2,referenceId:'return-a',referenceType:'return',movementDate:'2026-12-24',notes:'returned source'}));expect(h.rows.inventory[0].quantity).toBe(10);expect(h.rows.xm_inventory_ledger[0]).toMatchObject({signedDelta:2,sourceDocument:'return-a',valuationDeltaDinar:'2000'});expect((await rebuildStock(db,actor,'inventory:item-a',false)).verified).toBe(true);});
  it('actual return writer rolls back its inventory update when the ledger fails',async()=>{h.rows.inventory[0].quantity=8;opening({...item,quantity:8});h.fail='xm_v2_stock_events';await expect(db.transaction(tx=>restoreInventoryForSaleItem(tx,{saleItem:{inventoryId:item.id,productType:item.productType,purchaseCostDinar:1000},storeId:actor.storeId,userId:actor.userId,quantity:2,referenceId:'return-a',referenceType:'return',movementDate:'2026-12-24',notes:'returned source'}))).rejects.toThrow();expect(h.rows.inventory[0].quantity).toBe(8);expect(h.rows.inventory_movements??[]).toHaveLength(0);});
  it('actual request creation and replacement post hold/release once with document evidence',async()=>{opening();h.rows.maintenance_estimate_items=[{id:'estimate-line',storeId:actor.storeId,estimateId:'estimate-a',itemType:'part',inventoryId:item.id,quantity:2,description:'part'}];await db.transaction(tx=>replaceEstimatePartRequests(tx,{storeId:actor.storeId,maintenanceId:'repair-a',estimateId:'estimate-a',actor:{userId:actor.userId,employeeId:null}}));expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({verified:true,unposted:0,reconstructed:{reserved:2,available:8}});await db.transaction(tx=>replaceEstimatePartRequests(tx,{storeId:actor.storeId,maintenanceId:'repair-a',estimateId:'empty',actor:{userId:actor.userId,employeeId:null}}));expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({verified:true,reconstructed:{reserved:0,available:10},events:[{reservedDelta:2},{reservedDelta:-2}]});});
  it('actual reservation failure rolls back inventory and its newly created request',async()=>{opening();h.rows.maintenance_estimate_items=[{id:'line',storeId:actor.storeId,estimateId:'estimate-a',itemType:'part',inventoryId:item.id,quantity:2}];h.fail='xm_v2_stock_events';await expect(db.transaction(tx=>replaceEstimatePartRequests(tx,{storeId:actor.storeId,maintenanceId:'repair-a',estimateId:'estimate-a',actor:{userId:actor.userId,employeeId:null}}))).rejects.toThrow();expect(h.rows.inventory[0].reservedQuantity).toBe(0);expect(h.rows.maintenance_part_requests??[]).toHaveLength(0);});
});

describe('V4 actual serialized write-off and reversal',()=>{
  const command={requestId:'writeoff:guard',businessDate:'2026-12-24',reason:'confirmed permanent loss',kind:'loss' as const,confirmPermanent:true as const,financialTreatment:'stock_only_pending_accounting_review' as const,inventoryId:'item-a'};
  function phone(){const p={...item,quantity:1,productType:'phone',imei:null,purchaseId:null,totalCostDinar:220000,maintenanceCostDinar:20000};h.rows.inventory=[structuredClone(p)];opening(p);return p;}
  const caller=()=>v2stockRouter.createCaller({user:actor} as any);
  it('one keyed write-off and one keyed recovery preserve quantity, identity, valuation and zero cash effects',async()=>{const original=phone();const input={...command,requestId:'writeoff:0001'};const off=await caller().writeOff(input);expect(await caller().writeOff(input)).toEqual(off);expect(h.rows.inventory[0]).toMatchObject({quantity:1,status:'written_off'});expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({verified:true,reconstructed:{owned:0,physical:0,value:'0',maintenance:'0'}});const reverse={writeOffId:off.id,requestId:'recovery:0001',businessDate:'2026-12-24',reason:'physically recovered device',confirmRecovered:true as const};const r=await caller().reverseWriteOff(reverse);expect(await caller().reverseWriteOff(reverse)).toEqual(r);expect(h.rows.inventory[0]).toEqual(original);expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({verified:true,reconstructed:{owned:1,physical:1,value:'220000',maintenance:'20000'}});expect(h.rows.xm_inventory_ledger).toHaveLength(2);expect(h.rows.xm_inventory_ledger[1].reversalOf).toBe(off.movementId);expect(h.writes.some(t=>/cash|journal/.test(t))).toBe(false);});
  it.each(['xm_inventory_ledger','xm_v2_stock_events','xm_v2_stock_writeoffs'])('failure of %s rolls back write-off, receipt and inventory',async table=>{const original=phone();h.fail=table;await expect(caller().writeOff({...command,requestId:'writeoff:fail'})).rejects.toThrow();expect(h.rows.inventory[0]).toEqual(original);expect(h.rows.xm_operation_receipts??[]).toHaveLength(0);expect(h.rows.inventory_movements??[]).toHaveLength(0);});
  it('failed reversal restores neither stock nor partial recovery receipt',async()=>{phone();const off=await caller().writeOff({...command,requestId:'writeoff:0001'});h.fail='xm_v2_stock_events';await expect(caller().reverseWriteOff({writeOffId:off.id,requestId:'recovery:fail',businessDate:'2026-12-24',reason:'physically recovered device',confirmRecovered:true})).rejects.toThrow();expect(h.rows.inventory[0].status).toBe('written_off');expect(h.rows.xm_v2_stock_writeoffs[0].reversalId).toBeUndefined();expect(h.rows.inventory_movements).toHaveLength(1);expect(h.rows.xm_operation_receipts).toHaveLength(1);});
  it('view-only and non-owner actors cannot write off even an available device',async()=>{phone();await expect(v2stockRouter.createCaller({user:actor,permissions:['inventoryView']} as any).writeOff(command)).rejects.toMatchObject({code:'FORBIDDEN'});await expect(v2stockRouter.createCaller({user:{...actor,role:'user'}} as any).writeOff(command)).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.writes).toHaveLength(0);});
  it('reserved and repairable devices are not converted into permanent loss',async()=>{phone();h.rows.inventory[0].reservedQuantity=1;await expect(caller().writeOff(command)).rejects.toMatchObject({code:'PRECONDITION_FAILED'});h.rows.inventory[0].reservedQuantity=0;h.rows.inventory[0].itemStatus='needs_maintenance';await expect(caller().writeOff(command)).rejects.toMatchObject({code:'PRECONDITION_FAILED'});expect(h.rows.inventory_movements??[]).toHaveLength(0);});
  it('durable document matches stock removal and retains pending accounting before and after recovery',async()=>{
    phone();const off=await caller().writeOff(command);
    expect(await caller().writeOffDocument({writeOffId:off.id})).toMatchObject({id:off.id,inventoryId:'item-a',quantityRemoved:1,costDinar:220000,maintenanceDinar:20000,valuationDeltaDinar:'-220000',movementId:off.movementId,status:'written_off',kind:'loss',financialTreatment:'stock_only_pending_accounting_review',expenseRecognized:false});
    await expect(v2stockRouter.createCaller({user:{...actor,storeId:'foreign'}} as any).writeOffDocument({writeOffId:off.id})).rejects.toThrow();
    await caller().reverseWriteOff({writeOffId:off.id,requestId:'recovery:document',businessDate:'2026-12-24',reason:'same device recovered',confirmRecovered:true});
    expect(await caller().writeOffDocument({writeOffId:off.id})).toMatchObject({status:'reversed',reversalDate:'2026-12-24',expenseRecognized:false});
  });
  it('legacy inventory writeoff produces the same durable, reversible document implementation',async()=>{
    phone();const off=await inventoryRouter.createCaller({user:actor} as any).writeOff({...command,id:'item-a',requestId:'legacy:writeoff'});
    expect(off).toMatchObject({success:true,itemId:'item-a'});expect(await caller().writeOffDocument({writeOffId:off.id})).toMatchObject({id:off.id,movementId:off.movementId});
    await caller().reverseWriteOff({writeOffId:off.id,requestId:'legacy:recovery',businessDate:'2026-12-24',reason:'same device recovered',confirmRecovered:true});
    expect((await rebuildStock(db,actor,'inventory:item-a',false)).verified).toBe(true);
  });
  it.each(['inventory','inventory_movements','xm_inventory_ledger','xm_v2_stock_events','xm_v2_stock_writeoffs'])('legacy writeoff %s failure leaves no stock, document, receipt or financial effect',async table=>{
    const original=phone();h.fail=table;await expect(inventoryRouter.createCaller({user:actor} as any).writeOff({...command,id:'item-a',requestId:'legacy:failure'})).rejects.toThrow();
    expect(h.rows.inventory[0]).toEqual(original);expect(h.rows.xm_operation_receipts??[]).toHaveLength(0);expect(h.rows.xm_v2_stock_writeoffs??[]).toHaveLength(0);expect(h.rows.inventory_movements??[]).toHaveLength(0);expect(h.writes).toEqual([]);
  });
  it.each(['movement','ledger','snapshot','reason'])('changed %s cannot produce a verified print or recovery',async source=>{
    phone();const off=await caller().writeOff(command);
    if(source==='movement')h.rows.inventory_movements[0].quantity=2;
    if(source==='ledger')h.rows.xm_inventory_ledger[0].valuationDeltaDinar='0';
    if(source==='snapshot'){const s=JSON.parse(h.rows.xm_v2_stock_writeoffs[0].snapshot);s.imei='other';h.rows.xm_v2_stock_writeoffs[0].snapshot=JSON.stringify(s);}
    if(source==='reason')h.rows.xm_v2_stock_writeoffs[0].reason='rewritten reason';
    await expect(caller().writeOffDocument({writeOffId:off.id})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});
    await expect(caller().reverseWriteOff({writeOffId:off.id,requestId:'corrupt:recovery',businessDate:'2026-12-24',reason:'same device recovered',confirmRecovered:true})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});
    expect(h.rows.inventory[0].status).toBe('written_off');expect(h.rows.inventory_movements).toHaveLength(1);expect(h.rows.xm_operation_receipts).toHaveLength(1);
  });
  it('same-second repeated writeoff/recovery facts replay by durable sequence even when UUID order is reversed and identity later disappears',async()=>{
    phone();
    for(let n=0;n<3;n++){
      const off=await caller().writeOff({...command,requestId:'tied:writeoff:'+n});
      await caller().reverseWriteOff({writeOffId:off.id,requestId:'tied:recovery:'+n,businessDate:'2026-12-24',reason:'same device recovered',confirmRecovered:true});
    }
    h.rows.xm_v2_stock_events.reverse();h.rows.xm_inventory_ledger.reverse();
    expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({verified:true,reconstructed:{owned:1,status:'in_stock',location:'inventory'}});
    await inventoryRouter.createCaller({user:actor} as any).delete('item-a');h.rows.inventory=[];
    h.rows.xm_v2_stock_events.reverse();
    expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({historicalVerified:true,verified:false,actual:null,reconstructed:{owned:0,status:'archived'}});
    // Historical pre-sequence evidence uses reversal links plus quantity-before to resolve equal timestamps.
    for(const row of h.rows.xm_inventory_ledger){const snapshot=JSON.parse(row.snapshot);delete snapshot.stockSequence;row.snapshot=JSON.stringify(snapshot);}
    const {ledgerStockEvent}=await import('./rem24inventoryPostingV2');
    for(const event of h.rows.xm_v2_stock_events){const row=h.rows.xm_inventory_ledger.find(r=>'ledger:'+r.id===event.sourceKey),movement=h.rows.inventory_movements.find(r=>r.id===row.postingId);Object.assign(event,ledgerStockEvent(row,movement));}
    expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({historicalVerified:true,reconstructed:{owned:0,status:'archived'},positionViolations:[]});
  });
});

describe('V5 archived identity and reconstruction boundaries',()=>{
  const caller=()=>inventoryRouter.createCaller({user:actor} as any);
  it('approved identity archive preserves row, IMEI and all source history and closes valuation atomically',async()=>{
    opening();await expect(caller().delete({id:'item-a',expectedQuantity:10})).resolves.toMatchObject({archived:true});
    expect(h.rows.inventory[0]).toMatchObject({id:'item-a',quantity:10,status:'archived'});
    expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({verified:true,reconstructed:{owned:0,physical:0,value:'0',status:'archived',location:'outside_inventory'},metadataCoverage:'documented_after_snapshots'});
    expect(h.rows.trash??[]).toHaveLength(0);await expect(caller().delete('item-a')).rejects.toMatchObject({code:'CONFLICT'});expect(h.rows.inventory_movements).toHaveLength(1);
  });
  it.each(['inventory_movements','xm_inventory_ledger','xm_v2_stock_events','inventory'])('%s failure rolls back archive with source history intact',async table=>{
    opening();h.fail=table;await expect(caller().delete('item-a')).rejects.toThrow();expect(h.rows.inventory[0]).toEqual(item);expect(h.writes).toEqual([]);expect(h.rows.inventory_movements??[]).toHaveLength(0);
  });
  it('archive refuses active repair even if item status still appears in stock',async()=>{
    opening();h.rows.maintenance=[{id:'active',storeId:actor.storeId,inventoryId:item.id,status:'in_progress'}];await expect(caller().delete('item-a')).rejects.toMatchObject({code:'PRECONDITION_FAILED'});expect(h.rows.inventory[0]).toEqual(item);expect(h.writes).toEqual([]);
  });
  it('historical read can prove documented deletion without claiming live physical verification',async()=>{
    opening();await caller().delete('item-a');h.rows.inventory=[]; // Simulated historical operational deletion, not a real DB.
    const restored=structuredClone(h.rows);h.rows=structuredClone(restored); // Independent synthetic copy only, not a SQL restore claim.
    expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({verified:false,historicalVerified:true,actual:null,identityState:'deleted_historical_only',reconstructed:{owned:0,value:'0'}});
    expect((await v2stockRouter.createCaller({user:actor} as any).list()).historicalIdentities).toEqual([{identity:'inventory:item-a',businessDate:'2026-12-24'}]);
  });
  it('missing deleted identity closing cannot fabricate a current row or certify matching opening',async()=>{
    opening();h.rows.inventory=[];expect(await rebuildStock(db,actor,'inventory:item-a',false)).toMatchObject({verified:false,historicalVerified:false,actual:null,gaps:expect.arrayContaining([{reason:'deleted_identity_without_documented_closure'},{reason:'deleted_identity_has_open_position'}])});expect(h.writes).toEqual([]);
  });
  it('a foreign opening or mismatched historical snapshot cannot restore identity evidence',async()=>{
    opening();h.rows.inventory=[];h.rows.xm_v2_stock_openings[0].storeId='foreign';await expect(rebuildStock(db,actor,'inventory:item-a',false)).rejects.toThrow();
    opening();const s=JSON.parse(h.rows.xm_v2_stock_openings[0].snapshot);s.item.id='different';h.rows.xm_v2_stock_openings[0].snapshot=JSON.stringify(s);await expect(rebuildStock(db,actor,'inventory:item-a',false)).rejects.toThrow();
  });
  it('cost-only edits include owned devices held in maintenance, without artificial quantity movement',async()=>{
    const phone={...item,quantity:1,productType:'phone',status:'in_maintenance',totalCostDinar:200000,purchasePriceDinar:200000};h.rows.inventory=[phone];opening(phone);
    await caller().update({id:'item-a',data:{purchasePriceDinar:210000}});
    expect(h.rows.xm_inventory_ledger[0]).toMatchObject({signedDelta:0,ownershipDelta:0,physicalDelta:0,valuationDeltaDinar:'10000'});
    expect(h.rows.inventory_movements??[]).toHaveLength(0);expect((await rebuildStock(db,actor,'inventory:item-a',false)).verified).toBe(true);
  });
  it('descriptive metadata edits do not manufacture a quantity or valuation entry',async()=>{opening();await caller().update({id:'item-a',data:{name:'Renamed part',notes:'description only'}});expect(h.rows.inventory_movements??[]).toHaveLength(0);expect(h.rows.xm_inventory_ledger??[]).toHaveLength(0);});
  it.each(['xm_inventory_ledger','xm_v2_stock_events'])('%s failure cannot leave a partial inventory cost edit',async table=>{opening();h.fail=table;await expect(caller().update({id:'item-a',data:{purchasePriceDinar:1200}})).rejects.toThrow();expect(h.rows.inventory[0]).toEqual(item);expect(h.writes).toEqual([]);});
  it('shared posting rejects cross-tenant identity and values ownership instead of custody by default',async()=>{
    opening();await expect(postInventoryLedger(db,{actor,item:{...item,storeId:'foreign'},postingId:'test',eventType:'transfer',quantityBefore:10,quantityAfter:8,sourceType:'transfer',sourceDocument:'doc'})).rejects.toThrow();expect(h.writes).toEqual([]);
    await postInventoryLedger(db,{actor,item,postingId:'transfer',eventType:'transfer',quantityBefore:10,quantityAfter:8,ownershipDelta:0,sourceType:'transfer',sourceDocument:'doc'});expect(h.rows.xm_inventory_ledger[0].valuationDeltaDinar).toBe('0');
  });
  it.each(['status','cost','movement'])('reconciliation exposes changed %s evidence instead of claiming numeric agreement',async field=>{
    opening();await writer('adjustment');
    if(field==='status')h.rows.inventory[0].status='reserved';
    if(field==='cost')h.rows.inventory[0].totalCostDinar=1200;
    if(field==='movement')h.rows.inventory_movements=[];
    const result=await rebuildStock(db,actor,'inventory:item-a',false);expect(result.verified).toBe(false);
    if(field==='status')expect(result.differences).toHaveProperty('status');
    if(field==='cost')expect(result.differences).toHaveProperty('unitCost');
    if(field==='movement')expect(result.gaps).toContainEqual({sourceKey:'ledger:'+h.rows.xm_inventory_ledger[0].id,reason:'posted_companion_movement_missing'});
  });
});

describe('V5 distinct inventory entrypoint atomic failures',()=>{
  const caller=()=>inventoryRouter.createCaller({user:actor} as any);
  it.each(['inventory','inventory_movements','xm_inventory_ledger','xm_v2_stock_events'])('addStock %s failure restores quantity and receipt',async table=>{
    opening();h.fail=table;await expect(caller().addStock({id:item.id,quantity:2,requestId:'addstock:failure'})).rejects.toThrow();expect(h.rows.inventory[0]).toEqual(item);expect(h.writes).toEqual([]);
  });
  it.each(['inventory','inventory_movements','xm_inventory_ledger','xm_v2_stock_events'])('stockCount %s failure restores quantity and receipt',async table=>{
    opening();h.fail=table;await expect(caller().stockCount({id:item.id,physicalQuantity:8,countDate:'2026-12-24',requestId:'stockcount:failure'})).rejects.toThrow();expect(h.rows.inventory[0]).toEqual(item);expect(h.writes).toEqual([]);
  });
  it.each(['create','createBulk'] as const)('%s opening ledger failure rolls back new identities and their receipt',async method=>{
    h.fail='xm_inventory_ledger';const input={productType:'accessory' as const,name:'New stock',quantity:3,purchasePriceDinar:1000,purchaseCurrency:'IQD' as const};
    await expect(method==='create'?caller().create({...input,requestId:'opening:failure'}):caller().createBulk({items:[input,{...input,name:'Second stock'}],requestId:'bulkopening:failure'})).rejects.toThrow();expect(h.rows.inventory).toEqual([item]);expect(h.writes).toEqual([]);expect(h.rows.inventory_movements??[]).toHaveLength(0);
  });
  it.each(['xm_v2_stock_links','xm_accessory_reconciliations','xm_inventory_ledger'])('legacy link %s failure cannot duplicate or lose quantity',async table=>{
    const legacy={...item,id:'legacy-a',productType:'accessory',quantity:4,status:'active'};h.rows.accessories_inventory=[legacy];h.fail=table;
    await expect(v2stockRouter.createCaller({user:actor} as any).linkLegacy({legacyId:'legacy-a',mode:'move_to_unified',expectedQuantity:4,confirmPhysicalIdentity:true,businessDate:'2026-12-24',reason:'confirmed physical identity',requestId:'legacylink:failure'})).rejects.toThrow();expect(h.rows.inventory).toEqual([item]);expect(h.rows.accessories_inventory).toEqual([legacy]);expect(h.writes).toEqual([]);
  });
});

const {parseStockBusinessDate}=await import("./v4stockDate");
const {parseCanonicalBusinessDate}=await import("./accountingPeriodGuard");
describe("V4 pure stock date parity",()=>{it.each(["2026-12-24","2024-02-29","2000-02-29","1900-02-29","2026-02-30","2026-2-01","0999-12-31","1000-01-01","9999-12-31","2026-13-01","2026-01-00"])("preserves period guard semantics for %s",date=>{let a:any,b:any;try{a=parseStockBusinessDate(date);}catch(e:any){a={code:e.code,message:e.message};}try{b=parseCanonicalBusinessDate(date);}catch(e:any){b={code:e.code,message:e.message};}expect(a).toEqual(b);});});
