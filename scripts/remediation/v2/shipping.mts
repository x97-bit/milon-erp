import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any) {
  const {deliveryRouter}=await import('../../../server/deliveryRouter.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {salesRouter}=await import('../../../server/salesRouter.ts');
  const {suppliersListRouter,supplierPurchasesRouter}=await import('../../../server/supplierRouter.ts');
  const del=deliveryRouter.createCaller(ctx(storeA)), other=deliveryRouter.createCaller(ctx(storeB));
  const cash=cashRegisterRouter.createCaller(ctx(storeA)), sales=salesRouter.createCaller(ctx(storeA));
  const suppliers=suppliersListRouter.createCaller(ctx(storeA)), purchases=supplierPurchasesRouter.createCaller(ctx(storeA));
  const evidence:any={method:'actual tRPC callers, isolated MySQL 8, independent observer and transaction connections; prior-schema records staged from pinned Git definitions and explicitly imported',cases:[],races:[],limitations:['No browser workflow or native desktop acceptance.','Historical records originate in five separately prefixed prior-schema tables; target is the current isolated lab, not an independently restored full historical database.','Carrier transfer deliberately refuses custody, partial financial returns and insufficient aggregate claim; legacy unallocated settlements are not attributed to shipments.']};
  const snapshot=async()=>({
    companies:await rows('SELECT id,pending_balance_dinar,pending_balance_usd,total_deliveries FROM delivery_companies WHERE store_id=? ORDER BY id',[storeA]),
    shipments:await rows('SELECT id,sale_id,company_id,state,event_date,expected_dinar,collected_dinar,settled_dinar,version FROM xm_delivery_shipments WHERE store_id=? ORDER BY id',[storeA]),
    events:await rows('SELECT id,shipment_id,from_state,to_state,event_date,version,collected_dinar,reason FROM xm_delivery_shipment_events WHERE store_id=? ORDER BY id',[storeA]),
    delivery:await rows('SELECT id,delivery_company_id,sale_id,transaction_type,amount_dinar,transaction_date FROM delivery_transactions WHERE store_id=? ORDER BY id',[storeA]),
    allocations:await rows('SELECT id,settlement_id,shipment_id,amount_dinar FROM xm_delivery_allocations WHERE store_id=? ORDER BY id',[storeA]),
    cash:await rows('SELECT id,direction,amount_iqd,reference_type,reference_id FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]),
    journals:await rows('SELECT id,entry_date,entry_type,debit_amount_iqd,credit_amount_iqd,reference_id FROM journal_entries WHERE store_id=? ORDER BY id',[storeA]),
    expenses:await rows('SELECT id,amount_dinar,expense_date,payment_method FROM expenses WHERE store_id=? ORDER BY id',[storeA]),
    reversals:await rows('SELECT id,source_type,source_id,reversal_date,amount_iqd FROM financial_reversals WHERE store_id=? ORDER BY id',[storeA]),
    receipts:await rows('SELECT id,operation_type,request_id,result_json FROM xm_operation_receipts WHERE store_id=? ORDER BY id',[storeA]),
  });
  const invariant=async()=>({
    sales:await rows('SELECT id,invoiceNumber,saleDate,sale_type,status,totalPriceDinar,totalPriceUSD,delivery_fee FROM sales WHERE store_id=? ORDER BY id',[storeA]),
    items:await rows('SELECT id,sale_id,quantity,returned_quantity,price_dinar,purchase_cost_dinar FROM sale_items WHERE store_id=? ORDER BY id',[storeA]),
    inventory:await rows('SELECT id,imei,quantity,status,total_cost_dinar,sold_to_sale_id FROM inventory WHERE store_id=? ORDER BY id',[storeA]),
    movements:await rows('SELECT * FROM inventory_movements WHERE store_id=? ORDER BY id',[storeA]),
    returns:await rows('SELECT id FROM `returns` WHERE store_id=? ORDER BY id',[storeA]),
  });
  const rejectedUnchanged=async(fn:()=>Promise<any>,code?:string)=>{
    const before=await snapshot();await assert.rejects(fn,code?((e:any)=>e.code===code):undefined);assert.deepEqual(await snapshot(),before);
  };
  const getConnection=pool.getConnection;
  const race=async(label:string,offers:Array<()=>Promise<any>>)=>{
    const threads:number[]=[];let go!:()=>void;const gate=new Promise<void>(resolve=>go=resolve);
    const watchdog=setTimeout(go,6000);
    pool.getConnection=async()=>{const cn=await getConnection.call(pool);if(threads.length<2){threads.push(cn.threadId);if(threads.length===2)go();await gate;if(threads.length!==2){cn.release();throw Error('Independent transaction overlap missing')}}return cn};
    let results:any[];
    try{results=await Promise.allSettled(offers.map(fn=>fn()))}finally{pool.getConnection=getConnection;clearTimeout(watchdog)}
    assert.equal(new Set(threads).size,2);assert.ok(threads.every(id=>Number.isInteger(id)&&id>0));assert.ok(!threads.includes(conn.threadId));
    const fulfilled=results.filter(r=>r.status==='fulfilled');assert.equal(fulfilled.length,1,label);
    const loser=results.find(r=>r.status==='rejected');assert.equal(loser.reason.code,'CONFLICT');
    evidence.races.push({label,threads,observer:conn.threadId,outcomes:results.map(r=>r.status==='fulfilled'?{status:r.status,result:r.value}:{status:r.status,code:r.reason.code}),verified:true});
    return {results,winner:results.findIndex(r=>r.status==='fulfilled'),value:fulfilled[0].value};
  };
  const fault=async(label:string,pattern:RegExp,fn:()=>Promise<any>)=>{
    const before=await snapshot(),restore:Array<()=>void>=[];let errorCode='';
    pool.getConnection=async()=>{const cn=await getConnection.call(pool);const query=cn.query;
      cn.query=async function(...args:any[]){const statement=String(args[0]?.sql??args[0]);
        if(!errorCode&&pattern.test(statement)){try{await query.call(cn,'SELECT shipping_injected_missing_field FROM delivery_companies LIMIT 0')}catch(e:any){errorCode=e.code;throw e}}
        return query.apply(cn,args)};restore.push(()=>{cn.query=query});return cn};
    try{await assert.rejects(fn)}finally{pool.getConnection=getConnection;restore.forEach(fn=>fn())}
    assert.equal(errorCode,'ER_BAD_FIELD_ERROR');assert.deepEqual(await snapshot(),before);evidence.cases.push({label,errorCode,atomicRollback:true});
  };
  await cash.openSession({requestId:key(),openingBalanceIQD:0});
  const supplier=await suppliers.create({name:storeA+' supplier',preferredCurrency:'IQD'});
  const old=await del.createCompany({name:storeA+' old carrier'}),next=await del.createCompany({name:storeA+' next carrier'});
  const foreign=await other.createCompany({name:storeB+' foreign carrier'});
  const create=async(i:number,amount:number,companyId:string)=>{
    const purchase=await purchases.create({requestId:key(),supplierId:supplier.id,purchaseDate:date,productType:'phone',name:storeA+' phone '+i,model:'shipping',imei:'991'+storeA.slice(1)+String(i).padStart(4,'0'),quantity:1,purchaseCurrency:'IQD',priceOriginal:40000,salePriceDinar:amount,destination:'inventory',payment:{method:'credit'}});
    const sale=await sales.create({requestId:key(),guest:true,sellerName:'Synthetic owner',customerName:storeA+' recipient '+i,saleDate:date,saleType:'delivery',deliveryCompanyId:companyId,deliveryFee:5000,paymentMethod:'cash',items:[{inventoryId:purchase.inventoryId,productType:'phone',name:storeA+' phone '+i,quantity:1,priceDinar:amount}]});
    const input={requestId:key(),saleId:sale.id,eventDate:date,reason:'تسجيل شحنة اصطناعية صريح'};
    const shipment=await del.registerShipment(input);assert.deepEqual(await del.registerShipment(input),shipment);
    return {saleId:sale.id,id:shipment.id,version:shipment.version};
  };
  const primary=await create(1,150000,old.id),secondary=await create(2,70000,next.id),failed=await create(3,80000,old.id);
  const preserved=await invariant();
  const transition=async(shipment:any,state:string,collectedDinar?:number)=>{
    const result=await del.transitionShipment({requestId:key(),id:shipment.id,version:shipment.version,state:state as any,eventDate:date,reason:'حدث شحن اصطناعي',...(collectedDinar===undefined?{}:{collectedDinar})});shipment.version=result.version;return result;
  };
  for(const shipment of [primary,failed]){await transition(shipment,'assigned');await transition(shipment,'dispatched');await transition(shipment,'failed')}
  await rejectedUnchanged(()=>del.transitionShipment({requestId:key(),id:failed.id,version:failed.version,state:'delivered',eventDate:date,reason:'انتقال مرفوض'}),'BAD_REQUEST');
  await rejectedUnchanged(()=>del.reassignShipment({requestId:key(),id:primary.id,version:primary.version,companyId:foreign.id,eventDate:date,reason:'ناقل متجر آخر'}),'NOT_FOUND');
  await rejectedUnchanged(()=>other.reassignShipment({requestId:key(),id:primary.id,version:primary.version,companyId:foreign.id,eventDate:date,reason:'شحنة متجر آخر'}),'NOT_FOUND');
  const change={requestId:key(),id:primary.id,version:primary.version,companyId:next.id,eventDate:date,reason:'استبدال الناقل بعد فشل التسليم'};
  await fault('carrier transfer event failure',/^insert into `xm_delivery_shipment_events`/i,()=>del.reassignShipment(change));
  const changed=await del.reassignShipment(change);primary.version=changed.version;assert.equal(changed.transferredDinar,150000);
  const afterChange=await snapshot();assert.deepEqual(await del.reassignShipment(change),changed);assert.deepEqual(await snapshot(),afterChange);
  assert.equal(afterChange.companies.find((r:any)=>r.id===old.id).pending_balance_dinar,80000);
  assert.equal(afterChange.companies.find((r:any)=>r.id===next.id).pending_balance_dinar,220000);
  assert.equal(afterChange.companies.find((r:any)=>r.id===old.id).total_deliveries,1);assert.equal(afterChange.companies.find((r:any)=>r.id===next.id).total_deliveries,2);
  const originalLedger=afterChange.delivery.find((r:any)=>r.sale_id===primary.saleId&&r.transaction_type==='sale');assert.equal(originalLedger.delivery_company_id,old.id);
  assert.equal((await rows('SELECT delivery_company_id FROM sales WHERE store_id=? AND id=?',[storeA,primary.saleId]))[0].delivery_company_id,next.id);
  await transition(failed,'cancelled');
  await transition(primary,'dispatched');await transition(primary,'delivered');
  await transition(secondary,'assigned');await transition(secondary,'dispatched');await transition(secondary,'delivered');await transition(secondary,'collected',70000);
  const collectionOffers=[60000,70000].map(collectedDinar=>({requestId:key(),id:primary.id,version:primary.version,state:'collection_pending' as const,eventDate:date,reason:'تحصيلان متزامنان مستقلان',collectedDinar}));
  const collection=await race('concurrent cumulative customer collection',collectionOffers.map(input=>()=>del.transitionShipment(input)));
  primary.version=collection.value.version;
  const collectedSnapshot=await snapshot();assert.deepEqual(await del.transitionShipment(collectionOffers[collection.winner]),collection.value);assert.deepEqual(await snapshot(),collectedSnapshot);
  assert.equal(collectedSnapshot.shipments.find((r:any)=>r.id===primary.id).collected_dinar,collectionOffers[collection.winner].collectedDinar);
  await transition(primary,'collected',150000);
  await rejectedUnchanged(()=>del.reassignShipment({requestId:key(),id:primary.id,version:primary.version,companyId:old.id,eventDate:date,reason:'رفض تغيير ناقل بعهدة نقدية'}),'BAD_REQUEST');
  assert.deepEqual(await invariant(),preserved);
  assert.equal((await snapshot()).cash.length,0);assert.equal((await snapshot()).expenses.length,0);
  evidence.cases.push({label:'failed retry, safe carrier change, cancelled logistics, foreign ownership and concurrent collection',financialAndInventoryUnchanged:true});
  const partial={requestId:key(),companyId:next.id,amountDinar:95000,feeDinar:5000,feeReason:'استقطاع صريح على المتجر',settlementDate:date,allocations:[{shipmentId:primary.id,amountDinar:70000},{shipmentId:secondary.id,amountDinar:30000}]};
  await fault('partial settlement allocation failure',/^insert into `xm_delivery_allocations`/i,()=>del.recordSettlement(partial));
  const earlier=await del.recordSettlement(partial);assert.equal(earlier.remainingBalanceDinar,120000);
  const second=await del.recordSettlement({requestId:key(),companyId:next.id,amountDinar:120000,settlementDate:date,allocations:[{shipmentId:primary.id,amountDinar:80000},{shipmentId:secondary.id,amountDinar:40000}]});assert.equal(second.remainingBalanceDinar,0);
  const full=await snapshot();assert.equal(full.shipments.find((r:any)=>r.id===primary.id).state,'settled');assert.equal(full.shipments.find((r:any)=>r.id===secondary.id).state,'settled');
  const nextDate=new Date(date+'T00:00:00Z');nextDate.setUTCDate(nextDate.getUTCDate()+1);const reversalDate=nextDate.toISOString().slice(0,10);
  const reversalOffers=[0,1].map(()=>({requestId:key(),id:earlier.id,reason:'عكس التسوية الجزئية بعد التسوية اللاحقة',reversalDate}));
  const reversed=await race('concurrent partial settlement reversal',reversalOffers.map(input=>()=>del.voidSettlement(input)));
  const afterReversal=await snapshot();assert.deepEqual(await del.voidSettlement(reversalOffers[reversed.winner]),reversed.value);assert.deepEqual(await snapshot(),afterReversal);
  await rejectedUnchanged(()=>del.voidSettlement({requestId:key(),id:earlier.id,reason:'منع عكس مكرر',reversalDate}),'CONFLICT');
  assert.equal(afterReversal.companies.find((r:any)=>r.id===next.id).pending_balance_dinar,100000);
  assert.equal(afterReversal.shipments.find((r:any)=>r.id===primary.id).settled_dinar,80000);assert.equal(afterReversal.shipments.find((r:any)=>r.id===secondary.id).settled_dinar,40000);
  assert.equal(afterReversal.expenses.reduce((n:number,r:any)=>n+Number(r.amount_dinar),0),0);
  assert.deepEqual(afterReversal.expenses.map((r:any)=>({date:r.expense_date,amount:r.amount_dinar})).sort((a:any,b:any)=>a.date.localeCompare(b.date)),[{date,amount:5000},{date:reversalDate,amount:-5000}]);
  const afterReplay=await snapshot();assert.deepEqual(await del.recordSettlement(partial),earlier);assert.deepEqual(await snapshot(),afterReplay);
  const recover={requestId:key(),companyId:next.id,amountDinar:100000,settlementDate:reversalDate,allocations:[{shipmentId:primary.id,amountDinar:70000},{shipmentId:secondary.id,amountDinar:30000}]};
  const recovered=await del.recordSettlement(recover);assert.equal(recovered.remainingBalanceDinar,0);
  const end=await snapshot();assert.deepEqual(await del.recordSettlement(recover),recovered);assert.deepEqual(await snapshot(),end);
  assert.deepEqual(await invariant(),preserved);
  const cashNet=end.cash.reduce((n:number,r:any)=>n+(r.direction==='in'?1:-1)*Number(r.amount_iqd),0);assert.equal(cashNet,220000);
  assert.equal(end.expenses.reduce((n:number,r:any)=>n+Number(r.amount_dinar),0),0);
  assert.equal(end.reversals.filter((r:any)=>r.source_type==='delivery_settlement').length,1);assert.equal(end.reversals.filter((r:any)=>r.source_type==='delivery_fee').length,1);
  for(const id of [primary.id,secondary.id])assert.equal(end.shipments.find((r:any)=>r.id===id).state,'settled');
  assert.equal(end.shipments.find((r:any)=>r.id===failed.id).state,'cancelled');
  for(const companyId of [old.id,next.id]){const statement=await del.statement({companyId});assert.equal(statement.complete,true);assert.equal(statement.totals.find((r:any)=>r.currency==='IQD')?.reconciliationDifference,0);evidence.cases.push({label:'company statement SQL reconciliation',companyId,totals:statement.totals})}
  const history=await del.shipmentHistory({id:primary.id});assert.ok(history.some((e:any)=>e.reason.includes(old.id)&&e.reason.includes(next.id)));assert.equal(new Set(history.map((e:any)=>e.version)).size,history.length);
  assert.equal((await other.listShipments({})).items.length,0);assert.equal((await other.shipmentHistory({id:primary.id})).length,0);
  const current=await del.listShipments({companyId:next.id});assert.equal(current.items.length,2);
  evidence.cases.push({label:'scenario 37 delivery: two-shipment partial settlement then full subsequent settlement, dated reversal, keyed retries and replacement collection',cashNet,feeExpenseNet:0,reversalDate,companyRemaining:0,shipmentAllocations:[150000,70000],financialAndInventoryPreserved:true});
  // Faithful prior-schema import. No DROP/DELETE/ALTER, no adoption of an existing
  // namespace: the outer lab already verifies its exclusive synthetic principal.
  const revision='378deefec4bdb2ab742f39faf9a4c55e37e213cf';
  const source=execFileSync('git',['show',revision+':drizzle/schema.ts'],{encoding:'utf8',maxBuffer:1024*1024});
  const require=createRequire(import.meta.url),ts=require('typescript');
  const names=['deliveryCompanies','deliveryTransactions','inventory','sales','saleItems'];
  const definitions=names.map(name=>{
    const start=source.indexOf('export const '+name+' =');assert.ok(start>=0,'Missing pinned prior definition');
    const next=source.indexOf('\nexport const ',start+1);assert.ok(next>start);
    return source.slice(start,next);
  }).join('\n');
  const header=source.slice(0,source.indexOf(';')+1);
  assert.match(header,/from ["']drizzle-orm\/mysql-core["']/);
  const compiled=ts.transpileModule(header+'\n'+definitions,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports:any={};new Function('require','exports',compiled)(require,exports);
  const {getTableConfig,MySqlDialect}=await import('drizzle-orm/mysql-core');
  const dialect=new MySqlDialect(),prefix='h'+storeA.slice(1)+'_';
  assert.match(prefix,/^h[a-f0-9]{8}_$/);
  const q=(name:string)=>{assert.match(name,/^[a-zA-Z_][a-zA-Z0-9_]*$/);return '`'+name+'`'};
  assert.deepEqual(await rows('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND LEFT(TABLE_NAME,?)=?',[prefix.length,prefix]),[]);
  const historical={old:prefix+'old',next:prefix+'next',sale:prefix+'sale',item:prefix+'item',inventory:prefix+'inventory',tx:prefix+'claim',date:'2024-01-23'};
  const fixtures:any={
    deliveryCompanies:[{id:historical.old,storeId:storeA,name:'Historical carrier',pendingBalanceDinar:150000,pendingBalanceUSD:0,totalDeliveries:1,isActive:true},{id:historical.next,storeId:storeA,name:'Historical replacement',pendingBalanceDinar:0,pendingBalanceUSD:0,totalDeliveries:0,isActive:true}],
    deliveryTransactions:[{id:historical.tx,storeId:storeA,deliveryCompanyId:historical.old,saleId:historical.sale,transactionType:'sale',amountDinar:150000,amountUSD:0,deliveryFee:5000,transactionDate:historical.date}],
    inventory:[{id:historical.inventory,storeId:storeA,name:'Historical phone',imei:'997'+storeA.slice(1)+'0001',quantity:1,status:'sold',saleId:historical.sale,totalCostDinar:100000,purchasePriceDinar:100000,purchaseCurrency:'IQD'}],
    sales:[{id:historical.sale,userId:'lab-'+storeA,storeId:storeA,sellerName:'Historical seller',customerName:'Historical recipient',saleDate:historical.date,invoiceNumber:prefix+'INV',saleType:'delivery',status:'posted',subtotalDinar:150000,totalPriceDinar:150000,totalPriceUSD:0,deliveryCompanyId:historical.old,linkedDeliveryId:historical.tx,deliveryFee:5000}],
    saleItems:[{id:historical.item,userId:'lab-'+storeA,storeId:storeA,saleId:historical.sale,inventoryId:historical.inventory,name:'Historical phone',quantity:1,returnedQuantity:0,priceDinar:150000,purchaseCostDinar:100000,status:'sold'}],
  };
  const sourceRows=new Map<string,any[]>();
  const migrated=[];
  for(const name of names){
    const cfg=getTableConfig(exports[name]);assert.ok(cfg.foreignKeys.length===0&&cfg.checks.length===0);
    const stage=prefix+cfg.name;
    const fields=cfg.columns.map((c:any)=>{
      let field=q(c.name)+' '+c.getSQLType()+(c.notNull?' NOT NULL':' NULL');
      if(c.default!==undefined){if(c.default!==null&&typeof c.default==='object'){const d=dialect.sqlToQuery(c.default);assert.ok(d.params.length===0&&/^(?:\(now\(\)\)|now\(\))$/i.test(d.sql));field+=' DEFAULT CURRENT_TIMESTAMP'}else field+=' DEFAULT '+require('mysql2').escape(c.default)}
      if(c.primary)field+=' PRIMARY KEY';return field;
    });
    for(const c of cfg.columns)if(c.isUnique)fields.push('UNIQUE ('+q(c.name)+')');
    for(const k of cfg.indexes)fields.push((k.config.unique?'UNIQUE ':'')+'KEY '+q(k.config.name)+' ('+k.config.columns.map((c:any)=>q(c.name)).join(',')+')');
    await conn.query('CREATE TABLE '+q(stage)+' ('+fields.join(',')+')');
    for(const fixture of fixtures[name]){const keys=Object.keys(fixture);assert.ok(keys.every(k=>exports[name][k]));await conn.query('INSERT INTO '+q(stage)+' ('+keys.map(k=>q(exports[name][k].name)).join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')',keys.map(k=>fixture[k]))}
    const before=await rows('SELECT * FROM '+q(stage)+' ORDER BY id');
    sourceRows.set(cfg.name,before);
    const columns=cfg.columns.map((c:any)=>q(c.name)).join(',');
    assert.deepEqual(await rows('SELECT id FROM '+q(cfg.name)+' WHERE store_id=? AND id IN ('+fixtures[name].map(()=>'?').join(',')+')',[storeA,...fixtures[name].map((r:any)=>r.id)]),[]);
    await conn.query('INSERT INTO '+q(cfg.name)+' ('+columns+') SELECT '+columns+' FROM '+q(stage)+' WHERE store_id=?',[storeA]);
    const after=await rows('SELECT '+columns+' FROM '+q(cfg.name)+' WHERE store_id=? AND id IN ('+fixtures[name].map(()=>'?').join(',')+') ORDER BY id',[storeA,...fixtures[name].map((r:any)=>r.id)]);
    assert.deepEqual(after,before);migrated.push({table:cfg.name,records:before.length,sourceHash:createHash('sha256').update(JSON.stringify(before)).digest('hex')});
  }
  const beforeUpgrade=await snapshot(),beforeFinancial=await invariant();
  const migration=readFileSync(new URL('../../../deploy/compatibility/rem24_delivery.sql',import.meta.url),'utf8').replace(/^\s*--.*$/gm,'');
  for(let pass=0;pass<2;pass++)for(const statement of migration.split(';').map(x=>x.trim()).filter(Boolean)){assert.match(statement,/^CREATE TABLE IF NOT EXISTS xm_delivery_\w+\s*\(/);await conn.query(statement)}
  assert.deepEqual(await snapshot(),beforeUpgrade);assert.deepEqual(await invariant(),beforeFinancial);
  const reg={requestId:key(),saleId:historical.sale,eventDate:date,reason:'إسناد مستند مستورد من المخطط السابق'};
  const legacy=await del.registerShipment(reg);assert.deepEqual(await del.registerShipment(reg),legacy);
  const oldShipment:any={id:legacy.id,version:legacy.version};
  const transfer={requestId:key(),id:legacy.id,version:legacy.version,companyId:historical.next,eventDate:date,reason:'تبديل ناقل مستند تاريخي بعد الاستيراد'};
  const moved=await del.reassignShipment(transfer);oldShipment.version=moved.version;assert.equal(moved.transferredDinar,150000);
  assert.deepEqual(await del.reassignShipment(transfer),moved);
  await transition(oldShipment,'dispatched');await transition(oldShipment,'delivered');await transition(oldShipment,'collection_pending',70000);
  const partialLegacy={requestId:key(),companyId:historical.next,amountDinar:70000,settlementDate:date,allocations:[{shipmentId:legacy.id,amountDinar:70000}]};
  const firstLegacy=await del.recordSettlement(partialLegacy);assert.equal(firstLegacy.remainingBalanceDinar,80000);
  oldShipment.version=(await rows('SELECT version FROM xm_delivery_shipments WHERE id=?',[legacy.id]))[0].version;
  await transition(oldShipment,'collected',150000);
  await del.recordSettlement({requestId:key(),companyId:historical.next,amountDinar:80000,settlementDate:date,allocations:[{shipmentId:legacy.id,amountDinar:80000}]});
  const undo={requestId:key(),id:firstLegacy.id,reason:'عكس جزئي تاريخي بعد تسوية لاحقة',reversalDate};
  const undone=await del.voidSettlement(undo);assert.deepEqual(await del.voidSettlement(undo),undone);
  const lineage=(await rows('SELECT * FROM xm_delivery_shipments WHERE id=?',[legacy.id]))[0];assert.equal(lineage.settled_dinar,80000);assert.equal(lineage.collected_dinar,150000);
  await del.recordSettlement({...partialLegacy,requestId:key(),settlementDate:reversalDate});
  const original=(await rows('SELECT * FROM delivery_transactions WHERE id=?',[historical.tx]))[0];assert.equal(original.delivery_company_id,historical.old);assert.equal(original.amount_dinar,150000);assert.equal(original.delivery_fee,5000);
  const afterFinancial=await invariant();
  assert.deepEqual(afterFinancial,beforeFinancial); // Carrier identity is not part of this monetary/inventory snapshot.
  assert.equal((await rows('SELECT pending_balance_dinar FROM delivery_companies WHERE id=?',[historical.next]))[0].pending_balance_dinar,0);
  assert.equal((await rows('SELECT state FROM xm_delivery_shipments WHERE id=?',[legacy.id]))[0].state,'settled');
  assert.equal((await snapshot()).expenses.reduce((n:number,r:any)=>n+Number(r.amount_dinar),0),0);
  const historicalStatement=await del.statement({companyId:historical.next});assert.equal(historicalStatement.complete,true);
  evidence.cases.push({label:'pinned prior-schema record import, repeat additive compatibility, reassignment, partial custody/settlement, later settlement/reversal/recollection',revision,definitionHash:createHash('sha256').update(definitions).digest('hex'),migrated,legacyFeeReferenceOnly:true,originalLedgerPreserved:true,settledDinar:150000,statementTotals:historicalStatement.totals});
  const finalSnapshot=await snapshot();
  for(const [table,originalRows] of sourceRows)assert.deepEqual(await rows('SELECT * FROM '+q(prefix+table)+' ORDER BY id'),originalRows);
  assert.deepEqual(await rows('SELECT * FROM delivery_transactions WHERE id=?',[historical.tx]),sourceRows.get('delivery_transactions'));
  assert.equal(finalSnapshot.cash.reduce((n:number,r:any)=>n+(r.direction==='in'?1:-1)*Number(r.amount_iqd),0),370000);
  evidence.finished=true;evidence.end={companies:finalSnapshot.companies,shipments:finalSnapshot.shipments,cash:finalSnapshot.cash,expenses:finalSnapshot.expenses,reversals:finalSnapshot.reversals};
  return evidence;
}
