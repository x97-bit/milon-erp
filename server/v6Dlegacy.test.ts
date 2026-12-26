import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {initTRPC,TRPCError} from '@trpc/server';
const h=vi.hoisted(()=>({rows:{} as Record<string,any[]>,writes:[] as string[],reads:[] as string[],fail:'',inTx:false}));
vi.mock('drizzle-orm',async original=>{const real:any=await original();return {...real,
  eq:(column:any,value:any)=>({column,value}),and:(...args:any[])=>({args}),or:(...args:any[])=>({args,any:true}),
  gte:(column:any,value:any)=>({column,value,gte:true}),lte:(column:any,value:any)=>({column,value,lte:true}),
  isNull:(column:any)=>({column,value:null,null:true}),
  inArray:(column:any,value:any)=>({column,value,many:true}),asc:(c:any)=>c,desc:(c:any)=>c};});
vi.mock('./db',async()=>{
  const schema=await import('../drizzle/schema');
  const {getTableName,SQL}=await import('drizzle-orm');
  const {MySqlDialect}=await import('drizzle-orm/mysql-core');const dialect=new MySqlDialect();
  function key(c:any){return ({operation_type:'kind',result_json:'result',snapshot_json:'snapshot',baseline_json:'baseline',evidence_json:'evidence'} as any)[c.name]??c.name.replace(/_([a-z])/g,(_:string,x:string)=>x.toUpperCase());}
  function matches(row:any,w:any):boolean{
    if(!w)return true;if(w.args)return w.any?w.args.some((x:any)=>matches(row,x)):w.args.every((x:any)=>matches(row,x));
    if(w.column){const v=row[key(w.column)];return w.null?v==null:w.many?w.value.includes(v):w.gte?v>=w.value:w.lte?v<=w.value:v===w.value;}
    if(w instanceof SQL){const q=dialect.sqlToQuery(w);if(q.sql.includes('IS NULL'))return row.result==null;if(q.sql.includes('NOT IN'))return !['completed','cancelled','migrated','archived'].includes(row.status);}
    throw Error('unhandled predicate');
  }
  function boundary(stage:string){if(h.fail===stage)throw Error('injected '+stage);}
  const tx:any={
    select:(fields?:any)=>{let table:any,w:any,limit=Infinity;const c:any={from:(t:any)=>{table=t;return c;},where:(x:any)=>{w=x;return c;},limit:(n:number)=>{limit=n;return c;},for:()=>c,orderBy:()=>c};c.then=(a:any,b:any)=>Promise.resolve().then(()=>{const name=getTableName(table);h.reads.push(name);return structuredClone((h.rows[name]??[]).filter(r=>matches(r,w)).slice(0,limit));}).then(a,b);return c;},
    insert:(table:any)=>({values:(data:any)=>{let done=false;const run=(duplicate=false)=>{if(done)throw Error('duplicate execution');done=true;const name=getTableName(table);if(!h.inTx)throw Error('writer outside caller transaction');boundary('before:insert:'+name);h.rows[name]??=[];for(const value of Array.isArray(data)?data:[data]){const row={...structuredClone(value),createdAt:new Date('2026-12-24T09:00:00Z')};if(name==='xm_operation_receipts'){const prior=h.rows[name].find(r=>r.storeId===row.storeId&&r.kind===row.kind&&r.requestId===row.requestId);if(prior&&duplicate)continue;row.result??=null;}h.rows[name].push(row);h.writes.push('insert:'+name);}boundary('after:insert:'+name);return [{affectedRows:1}];};return {then:(a:any,b:any)=>Promise.resolve().then(()=>run()).then(a,b),onDuplicateKeyUpdate:()=>Promise.resolve().then(()=>run(true))};}}),
    update:(table:any)=>({set:(data:any)=>({where:async(w:any)=>{const name=getTableName(table);if(!h.inTx)throw Error('writer outside caller transaction');boundary('before:update:'+name);let affectedRows=0;for(const row of h.rows[name]??[]){if(!matches(row,w))continue;affectedRows++;for(const [k,v]of Object.entries(data)){if(v instanceof SQL){const q=dialect.sqlToQuery(v);if(!q.sql.includes('+'))throw Error('unhandled update');row[k]+=Number(q.params[0]);}else row[k]=structuredClone(v);}h.writes.push('update:'+name);}boundary('after:update:'+name);return [{affectedRows}];}})}),
  };
  const db={...tx,transaction:async(fn:any)=>{const before=structuredClone(h.rows),writes=h.writes.length;h.inTx=true;try{const result=await fn(tx);boundary('before:commit');return result;}catch(e){h.rows=before;h.writes.splice(writes);throw e;}finally{h.inTx=false;}}};return {db,schema};
});
vi.mock('./trpc',()=>{const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure,middleware:t.middleware};});
vi.mock('./permissionMiddleware',()=>({requirePermission:(...permissions:string[])=>async({ctx,next}:any)=>{if(!ctx.user||ctx.permissions&&permissions.some(p=>!ctx.permissions.includes(p)))throw new TRPCError({code:'FORBIDDEN'});return next();}}));
const {accessoriesRouter}=await import('./accessoriesRouter');
const {v2stockRouter}=await import('./v2stockRouter');
const {db}=await import('./db');
const {postInventoryMovement}=await import('./rem24inventoryPosting');
const actor={storeId:'store-a',userId:'owner-a',role:'store_admin',name:'Owner'};
const lot={id:'legacy-a',storeId:actor.storeId,userId:actor.userId,categoryId:'cat-a',name:'Imported lot',quantity:10,purchasePriceDinar:1000,salePriceDinar:1500,minQuantity:2,status:'active',barcode:'lot-bar'};
const unified={id:'unified-a',storeId:actor.storeId,userId:actor.userId,name:lot.name,productType:'accessory',quantity:10,status:'in_stock',itemStatus:'ready',reservedQuantity:0,purchasePriceDinar:1000,totalCostDinar:1000,maintenanceCostDinar:0};
const a=(ctx:any={user:actor})=>accessoriesRouter.createCaller(ctx);
const s=(ctx:any={user:actor})=>v2stockRouter.createCaller(ctx);
const command={requestId:'legacy:link:001',businessDate:'2026-12-24',reason:'Owner confirmed physical lot',legacyId:lot.id,expectedQuantity:10,mode:'move_to_unified' as const,confirmPhysicalIdentity:true as const};
async function approve(identity='legacy_accessory:legacy-a'){
  const preview=await s().previewOpening({identity});
  return s().approveOpening({identity,approvalToken:preview.approvalToken,confirmCount:true,reason:'Approved counted opening',businessDate:'2026-12-24',requestId:'opening:'+identity});
}
function seed(){h.rows.accessories_inventory=[structuredClone(lot)];}
function financialUntouched(){expect(h.writes.some(t=>/cash|journal|bank|wallet|debt/.test(t))).toBe(false);}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-24T09:00:00Z'));h.rows={stores:[{id:actor.storeId}],accessories_categories:[{id:'cat-a',storeId:actor.storeId}],xm_v2_stock_events:[]};h.reads=[];h.writes=[];h.fail='';h.inTx=false;process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[actor.storeId]:['stock']});});
afterEach(()=>{vi.useRealTimers();delete process.env.XM_V2_DEVELOPMENT_GRANTS;});

describe('V6 D real legacy accessory writers and approved identity lifecycle',()=>{
  it('imports a lot, approves exact count and cost without creating another unit, counts and reverses append-only',async()=>{
    const imported=await a().inventory.create({categoryId:'cat-a',name:lot.name,quantity:10,purchasePriceDinar:1000,salePriceDinar:1500,requestId:'legacy:import:001'});
    const identity='legacy_accessory:'+imported.id;await approve(identity);
    expect(h.rows.accessories_inventory[0].quantity).toBe(10);expect(h.rows.xm_inventory_ledger).toHaveLength(1);
    const count=await a().inventory.stockCount({id:imported.id,expectedQuantity:10,quantity:8,requestId:'legacy:count:001'});
    expect(count.postingId).toBeTruthy();expect(await s().reconcile({identity})).toMatchObject({verified:true,reconstructed:{owned:8,physical:8,available:8,value:'8000'},historicalUncertainty:'preopening_history_not_reconstructed'});
    const reverse={postingId:count.postingId,reason:'Owner verified counted restoration',businessDate:'2026-12-24',confirmCount:true as const,requestId:'legacy:reverse:001'};
    const result=await s().reverseLegacyCount(reverse);expect(await s().reverseLegacyCount(reverse)).toEqual(result);
    expect(await s().reconcile({identity})).toMatchObject({verified:true,reconstructed:{owned:10,value:'10000'}});
    expect(h.rows.xm_inventory_ledger).toHaveLength(3);expect(h.rows.xm_inventory_ledger[2].reversalOf).toBe(count.postingId);financialUntouched();
  });
  it('both link entrypoints retain identical mappings and never create quantity on an already represented lot',async()=>{
    seed();h.rows.inventory=[structuredClone(unified)];await approve();
    const input={id:lot.id,expectedQuantity:10,mode:'already_in_unified' as const,targetInventoryId:unified.id,reason:command.reason,confirmPhysicalIdentity:true as const,requestId:'old:link:001'};
    const result=await a().inventory.reconcile(input);expect(await a().inventory.reconcile(input)).toEqual(result);
    expect(h.rows.inventory).toEqual([unified]);expect(h.rows.inventory_movements??[]).toHaveLength(0);
    expect(h.rows.xm_v2_stock_links).toHaveLength(1);expect(h.rows.xm_accessory_reconciliations).toHaveLength(1);
    expect(h.rows.xm_v2_stock_links[0].id).toBe(h.rows.xm_accessory_reconciliations[0].id);
    expect(await s().reconcile({identity:'legacy_accessory:'+lot.id})).toMatchObject({verified:true,reconstructed:{owned:0,value:'0'},counterparts:[{inventoryIdentity:'inventory:'+unified.id}]});
    await expect(s().linkLegacy({...command,requestId:'second:link:001'})).rejects.toMatchObject({code:'CONFLICT'});financialUntouched();
  });
  it.each(['v2','legacy'])('%s rejects linking a second physical lot to a target already mapped by the other route',async route=>{
    seed();h.rows.inventory=[structuredClone(unified)];await s().linkLegacy({...command,mode:'already_in_unified',targetInventoryId:unified.id});
    h.rows.accessories_inventory.push({...lot,id:'legacy-b'});const before=structuredClone(h.rows);
    const result=route==='v2'?s().linkLegacy({...command,legacyId:'legacy-b',mode:'already_in_unified',targetInventoryId:unified.id,requestId:'second:lot:001'}):a().inventory.reconcile({id:'legacy-b',expectedQuantity:10,mode:'already_in_unified',targetInventoryId:unified.id,reason:command.reason,confirmPhysicalIdentity:true,requestId:'second:lot:001'});
    await expect(result).rejects.toMatchObject({code:'CONFLICT'});expect(h.rows).toEqual(before);
  });
  it.each([{purchaseId:'purchase-a'},{saleId:'sale-a'},{reservedQuantity:1},{itemStatus:'needs_maintenance'},{totalCostDinar:0},{maintenanceCostDinar:100},{imei:'serial'},{storeId:'foreign'}])('cannot drop a mismatched target history %j',async patch=>{
    seed();h.rows.inventory=[{...unified,...patch}];await expect(s().linkLegacy({...command,mode:'already_in_unified',targetInventoryId:unified.id})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});expect(h.rows.accessories_inventory[0]).toEqual(lot);expect(h.writes).toEqual([]);
  });
  it('transfers exact physical units once and exposes linked source identity after operational reconstruction',async()=>{
    seed();await approve();const r=await s().linkLegacy(command);expect(await s().linkLegacy(command)).toEqual(r);
    expect(h.rows.inventory[0]).toMatchObject({quantity:10,totalCostDinar:1000,itemStatus:'ready'});expect(h.rows.accessories_inventory[0]).toMatchObject({quantity:0,status:'migrated'});
    const identity='inventory:'+r.inventoryId;await approve(identity);
    // Real shared posting writer used by active business paths. This is not a sales-router/financial integration claim.
    const item=structuredClone(h.rows.inventory[0]);
    await db.transaction(async tx=>{h.rows.inventory[0].quantity=7;await postInventoryMovement(tx,{actor,item,movementType:'out',quantityBefore:10,quantityAfter:7,sourceType:'sale',sourceDocument:'sale-a',movementId:'sale-movement',date:'2026-12-24'});});
    await db.transaction(async tx=>{h.rows.inventory[0].quantity=8;await postInventoryMovement(tx,{actor,item,movementType:'in',quantityBefore:7,quantityAfter:8,sourceType:'return',sourceDocument:'return-a',movementId:'return-movement',date:'2026-12-24'});});
    expect(await s().reconcile({identity})).toMatchObject({verified:true,reconstructed:{owned:8,physical:8,value:'8000'},counterparts:[{legacyIdentity:'legacy_accessory:legacy-a'}]});
    const independentSyntheticCopy=structuredClone(h.rows);h.rows=structuredClone(independentSyntheticCopy);
    expect(await s().reconcile({identity})).toMatchObject({verified:true,reconstructed:{owned:8,value:'8000'}});financialUntouched();
  });
  it('numerical reconciliation cannot certify double representation after a historical row is revived',async()=>{
    seed();await approve();await s().linkLegacy(command);h.rows.accessories_inventory[0]={...lot};
    const result=await s().reconcile({identity:'legacy_accessory:'+lot.id});expect(result.verified).toBe(false);expect(result.gaps).toContainEqual(expect.objectContaining({reason:'legacy_units_represented_twice'}));
  });
  it('preexisting duplicate mappings remain explicitly reviewable rather than rewritten',async()=>{
    seed();await approve();h.rows.xm_accessory_reconciliations=[{id:'one',storeId:actor.storeId,legacyId:lot.id,inventoryId:unified.id,quantity:10,mode:'already_in_unified'},{id:'two',storeId:actor.storeId,legacyId:'other',inventoryId:unified.id,quantity:10,mode:'already_in_unified'}];h.rows.inventory=[unified];
    const result=await s().reconcile({identity:'legacy_accessory:'+lot.id});expect(result.gaps).toContainEqual({sourceKey:'legacy_link:one',reason:'multiple_legacy_lots_share_target'});expect(h.rows.xm_accessory_reconciliations).toHaveLength(2);
  });
  it.each(['snapshotIdentity','snapshotStore','openingState'])('refuses corrupt %s even if current and reconstructed quantities would match',async field=>{
    seed();await approve();const o=h.rows.xm_v2_stock_openings[0],snapshot=JSON.parse(o.snapshot);if(field==='snapshotIdentity')snapshot.item.id='other';if(field==='snapshotStore')snapshot.item.storeId='foreign';if(field==='openingState')snapshot.state.unitCost=999;o.snapshot=JSON.stringify(snapshot);
    await expect(s().reconcile({identity:'legacy_accessory:'+lot.id})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});
  });
  it('stale opening approval rejects changed cost, not merely changed quantity',async()=>{
    seed();const p=await s().previewOpening({identity:'legacy_accessory:'+lot.id});h.rows.accessories_inventory[0].purchasePriceDinar=2000;
    await expect(s().approveOpening({identity:'legacy_accessory:'+lot.id,approvalToken:p.approvalToken,confirmCount:true,reason:command.reason,businessDate:command.businessDate,requestId:'stale:opening:001'})).rejects.toMatchObject({code:'CONFLICT'});expect(h.rows.xm_v2_stock_openings??[]).toHaveLength(0);
  });
  it.each(['sold','written_off','in_maintenance','voided','migrated','archived','unknown'])('metadata cannot reinterpret owned units as status %s',async status=>{
    seed();await expect(a().inventory.update({id:lot.id,status,requestId:'legacy:status:001'})).rejects.toMatchObject({code:'BAD_REQUEST'});expect(h.rows.accessories_inventory[0]).toEqual(lot);
  });
  it('missing permissions, non-owner, store isolation and closed period block actual writers',async()=>{
    seed();await expect(s({user:actor,permissions:['inventoryManage']}).linkLegacy(command)).rejects.toMatchObject({code:'FORBIDDEN'});
    await expect(s({user:{...actor,role:'employee'}}).linkLegacy(command)).rejects.toMatchObject({code:'FORBIDDEN'});
    await expect(a({user:{...actor,storeId:'foreign'}}).inventory.addStock({id:lot.id,quantity:1})).rejects.toMatchObject({code:'NOT_FOUND'});
    h.rows.accounting_periods=[{id:'closed',storeId:actor.storeId,status:'closed',periodStart:'2026-01-01',periodEnd:'2026-12-31'}];
    await expect(a().inventory.addStock({id:lot.id,quantity:1,requestId:'closed:add:001'})).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);
  });
  it('OFF legacy route does not touch development tables or infer approval',async()=>{
    delete process.env.XM_V2_DEVELOPMENT_GRANTS;seed();await a().inventory.reconcile({id:lot.id,expectedQuantity:10,mode:'move_to_unified',reason:command.reason,confirmPhysicalIdentity:true,requestId:'off:legacy:001'});
    expect(h.reads.some(t=>t.startsWith('xm_v2'))).toBe(false);expect(h.writes.some(t=>t.includes('xm_v2'))).toBe(false);financialUntouched();
  });
});

const stages=['before:update:accessories_inventory','after:update:accessories_inventory','before:insert:xm_inventory_ledger','after:insert:xm_inventory_ledger','before:insert:xm_v2_stock_events','after:insert:xm_v2_stock_events','before:update:xm_operation_receipts','after:update:xm_operation_receipts','before:commit'];
describe('V6 D transaction-boundary rollback probes on real active writers (synthetic executor, no SQL claim)',()=>{
  it.each(['addStock','stockCount','costUpdate','archive'] as const)('%s rolls back at every applicable inventory/ledger/event/receipt/commit boundary',async writer=>{
    for(const stage of stages){h.rows={stores:[{id:actor.storeId}],accessories_inventory:[{...lot,quantity:writer==='archive'?0:10}],xm_v2_stock_events:[]};h.writes=[];h.reads=[];h.fail='';await approve();const before=structuredClone(h.rows),n=h.writes.length;h.fail=stage;
      const call=writer==='addStock'?a().inventory.addStock({id:lot.id,quantity:2,requestId:'probe:add:001'}):writer==='stockCount'?a().inventory.stockCount({id:lot.id,expectedQuantity:10,quantity:8,requestId:'probe:count:001'}):writer==='costUpdate'?a().inventory.update({id:lot.id,purchasePriceDinar:1200,requestId:'probe:cost:001'}):a().inventory.delete({id:lot.id,requestId:'probe:archive:001'});
      await expect(call,stage).rejects.toThrow('injected '+stage);expect(h.rows,stage).toEqual(before);expect(h.writes).toHaveLength(n);financialUntouched();h.fail='';
    }
  });
  it.each(['before','after'])('import fails %s inventory creation and ledger insertion without leaving imported units',async when=>{
    for(const table of ['accessories_inventory','xm_inventory_ledger']){h.fail=when+':insert:'+table;const before=structuredClone(h.rows);await expect(a().inventory.create({categoryId:'cat-a',name:lot.name,quantity:10,purchasePriceDinar:1000,salePriceDinar:1500,requestId:'probe:import:001'})).rejects.toThrow('injected');expect(h.rows).toEqual(before);expect(h.writes).toEqual([]);}
  });
  it.each(['v2','legacy'])('%s transfer rolls back each implementation boundary without losing or doubling units',async route=>{
    const transferStages=[...stages,'before:insert:inventory','after:insert:inventory','before:insert:inventory_movements','after:insert:inventory_movements','before:insert:xm_v2_stock_links','after:insert:xm_v2_stock_links','before:insert:xm_accessory_reconciliations','after:insert:xm_accessory_reconciliations'];
    for(const stage of transferStages){h.rows={stores:[{id:actor.storeId}],accessories_inventory:[structuredClone(lot)],xm_v2_stock_events:[]};h.writes=[];h.reads=[];h.fail='';await approve();const before=structuredClone(h.rows),n=h.writes.length;h.fail=stage;
      await expect(route==='v2'?s().linkLegacy(command):a().inventory.reconcile({id:lot.id,expectedQuantity:10,mode:'move_to_unified',reason:command.reason,confirmPhysicalIdentity:true,requestId:'probe:oldlink:001'}),stage).rejects.toThrow('injected '+stage);expect(h.rows,stage).toEqual(before);expect(h.writes).toHaveLength(n);h.fail='';financialUntouched();
    }
  });
  it('count reversal rolls back all applicable boundaries and cannot erase a later source',async()=>{
    for(const stage of stages){h.rows={stores:[{id:actor.storeId}],accessories_inventory:[structuredClone(lot)],xm_v2_stock_events:[]};h.fail='';await approve();const c=await a().inventory.stockCount({id:lot.id,expectedQuantity:10,quantity:8,requestId:'probe:count:001'});const before=structuredClone(h.rows);h.fail=stage;
      await expect(s().reverseLegacyCount({postingId:c.postingId,businessDate:command.businessDate,reason:command.reason,confirmCount:true,requestId:'probe:reverse:001'})).rejects.toThrow('injected '+stage);expect(h.rows).toEqual(before);h.fail='';
    }
    const c=h.rows.xm_inventory_ledger[0];await a().inventory.addStock({id:lot.id,quantity:1,requestId:'later:add:001'});
    await expect(s().reverseLegacyCount({postingId:c.postingId,businessDate:command.businessDate,reason:command.reason,confirmCount:true,requestId:'later:reverse:001'})).rejects.toMatchObject({code:'CONFLICT'});
  });
  it('store lock precedes receipt and item locks on actual accessory mutation',async()=>{seed();await a().inventory.addStock({id:lot.id,quantity:1,requestId:'lock:order:001'});expect(h.reads[0]).toBe('stores');expect(h.reads.indexOf('xm_operation_receipts')).toBeLessThan(h.reads.indexOf('accessories_inventory'));});
  it('cost tampering cannot authorize an original count reversal',async()=>{seed();await approve();const c=await a().inventory.stockCount({id:lot.id,expectedQuantity:10,quantity:8,requestId:'tamper:count:001'});h.rows.xm_inventory_ledger[0].unitCostDinar=999;
    await expect(s().reverseLegacyCount({postingId:c.postingId,businessDate:command.businessDate,reason:command.reason,confirmCount:true,requestId:'tamper:reverse:001'})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});expect(h.rows.accessories_inventory[0].quantity).toBe(8);
  });
  it('opening approval rollback at snapshot, receipt and commit boundaries never establishes a partial opening or adds units',async()=>{
    seed();const identity='legacy_accessory:'+lot.id,p=await s().previewOpening({identity});
    for(const stage of ['before:insert:xm_v2_stock_openings','after:insert:xm_v2_stock_openings','before:update:xm_operation_receipts','after:update:xm_operation_receipts','before:commit']){
      const before=structuredClone(h.rows);h.fail=stage;
      await expect(s().approveOpening({identity,approvalToken:p.approvalToken,confirmCount:true,reason:command.reason,businessDate:command.businessDate,requestId:'opening:probe:001'}),stage).rejects.toThrow('injected '+stage);
      expect(h.rows).toEqual(before);expect(h.rows.accessories_inventory[0].quantity).toBe(10);h.fail='';
    }
  });
  it('backdated real transfer cannot consume an approved lot or create a target',async()=>{
    seed();await approve();const before=structuredClone(h.rows);
    await expect(s().linkLegacy({...command,businessDate:'2026-12-23'})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});expect(h.rows).toEqual(before);
  });
});

describe('V6 D real writeoff and recovery transaction probes',()=>{
  const phone={...unified,quantity:1,productType:'phone',imei:null,purchaseId:null,totalCostDinar:220000,purchasePriceDinar:200000,maintenanceCostDinar:20000};
  const off={inventoryId:phone.id,kind:'loss' as const,confirmPermanent:true as const,financialTreatment:'stock_only_pending_accounting_review' as const,
    businessDate:command.businessDate,reason:'Approved permanent device loss',requestId:'device:writeoff:001'};
  async function device(){h.rows={stores:[{id:actor.storeId}],inventory:[structuredClone(phone)],xm_v2_stock_events:[]};h.writes=[];h.fail='';await approve('inventory:'+phone.id);}
  const deviceStages=['before:update:inventory','after:update:inventory','before:insert:inventory_movements','after:insert:inventory_movements',
    'before:insert:xm_inventory_ledger','after:insert:xm_inventory_ledger','before:insert:xm_v2_stock_events','after:insert:xm_v2_stock_events',
    'before:update:xm_operation_receipts','after:update:xm_operation_receipts','before:commit'];
  it('writeoff and recovery keep the serialized unit and acquisition/maintenance cost history with no financial postings',async()=>{
    await device();const w=await s().writeOff(off);expect(await s().writeOff(off)).toEqual(w);
    expect(await s().reconcile({identity:'inventory:'+phone.id})).toMatchObject({verified:true,reconstructed:{owned:0,physical:0,value:'0',maintenance:'0'}});
    const recovery={writeOffId:w.id,businessDate:command.businessDate,reason:'Same physical unit recovered',confirmRecovered:true as const,requestId:'device:recovery:001'};
    const r=await s().reverseWriteOff(recovery);expect(await s().reverseWriteOff(recovery)).toEqual(r);
    expect(h.rows.inventory[0]).toEqual(phone);expect(await s().reconcile({identity:'inventory:'+phone.id})).toMatchObject({verified:true,reconstructed:{owned:1,physical:1,value:'220000',maintenance:'20000'}});
    expect(h.rows.xm_inventory_ledger).toHaveLength(2);expect(h.rows.xm_inventory_ledger[1].reversalOf).toBe(w.movementId);financialUntouched();
  });
  it('writeoff failure at every inventory, movement, ledger, event, document, receipt and commit boundary is atomic',async()=>{
    for(const stage of [...deviceStages,'before:insert:xm_v2_stock_writeoffs','after:insert:xm_v2_stock_writeoffs']){
      await device();const before=structuredClone(h.rows),n=h.writes.length;h.fail=stage;await expect(s().writeOff(off),stage).rejects.toThrow('injected '+stage);
      expect(h.rows,stage).toEqual(before);expect(h.writes).toHaveLength(n);financialUntouched();
    }
  });
  it('recovery failure cannot leave partial physical restoration or reverse its original document',async()=>{
    for(const stage of [...deviceStages,'before:update:xm_v2_stock_writeoffs','after:update:xm_v2_stock_writeoffs']){
      await device();const w=await s().writeOff(off),before=structuredClone(h.rows),n=h.writes.length;h.fail=stage;
      await expect(s().reverseWriteOff({writeOffId:w.id,businessDate:command.businessDate,reason:'Same physical unit recovered',confirmRecovered:true,requestId:'device:recovery:001'}),stage).rejects.toThrow('injected '+stage);
      expect(h.rows,stage).toEqual(before);expect(h.writes).toHaveLength(n);financialUntouched();
    }
  });
  it('maintenance custody is not permanent loss and owner/permission requirements still hold',async()=>{
    await device();h.rows.inventory[0].status='in_maintenance';await expect(s().writeOff(off)).rejects.toMatchObject({code:'PRECONDITION_FAILED'});
    h.rows.inventory[0]=structuredClone(phone);h.rows.maintenance=[{id:'repair-a',storeId:actor.storeId,inventoryId:phone.id,status:'in_progress'}];
    await expect(s().writeOff(off)).rejects.toMatchObject({code:'PRECONDITION_FAILED'});
    await expect(s({user:actor,permissions:['inventoryView']}).writeOff(off)).rejects.toMatchObject({code:'FORBIDDEN'});
    await expect(s({user:{...actor,role:'employee'}}).writeOff(off)).rejects.toMatchObject({code:'FORBIDDEN'});
    expect(h.rows.inventory[0]).toEqual(phone);expect(h.rows.inventory_movements??[]).toHaveLength(0);financialUntouched();
  });
});
