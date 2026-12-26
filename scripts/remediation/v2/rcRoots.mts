import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createExistingStockBatch,voidExistingStockEntry} from '../../../server/existingStock.ts';
import {suppliersListRouter,supplierPurchasesRouter} from '../../../server/supplierRouter.ts';
import {backupDataRouter,trashRouter} from '../../../server/backupRouter.ts';
import {issueInventoryReward} from '../../../server/rem24inventoryPosting.ts';
import {v2preturnRouter} from '../../../server/v2preturnRouter.ts';
import {v2freightRouter} from '../../../server/v2freightRouter.ts';
import {db} from '../../../server/db.ts';

/** Loaded exclusively after rcMysql's network, schema, server UUID, user and durability checks. */
export default async function run({ctx,storeA,storeB,pool,rows,date,key,add,s}:any){
 assert.equal(process.env.NODE_ENV,'test');assert.ok(process.env.XM_DISPOSABLE_LAB);
 const actor=ctx().user,c=ctx(),supplier=await suppliersListRouter.createCaller(c).create({name:'RC Roots Supplier',preferredCurrency:'IQD'}),supplierId=supplier.id;
 const buy=supplierPurchasesRouter.createCaller(c),returns=v2preturnRouter.createCaller(c),freight=v2freightRouter.createCaller(c);
 const purchase=(name:string)=>buy.create({requestId:key(),supplierId,purchaseDate:date,productType:'accessory',name,quantity:10,purchaseCurrency:'IQD',priceOriginal:10000,payment:{method:'credit'},destination:'inventory'});
 const state=async(id:string)=>{const [item]=await rows('SELECT quantity,total_cost_dinar cost,store_id store FROM inventory WHERE id=?',[id]);assert.equal(item.store,storeA);return [Number(item.quantity),Number(item.cost)]};
 const balance=async()=>Number((await rows('SELECT balance_iqd b FROM suppliers WHERE id=? AND store_id=?',[supplierId,storeA]))[0].b);
 const evidence:any={verified:false,faults:[],success:[],errors:[],storeA,storeB};
 const tables=(await rows('SHOW TABLES')).map((r:any)=>String(Object.values(r)[0])).filter((t:string)=>/^(inventory|accessories_inventory|supplier|purchase|xm_|journal|cash_register|expenses|trash|maintenance|external_maintenance|sales|sale_items|financial_reversals)/.test(t));
 assert.ok(tables.length>=30);evidence.observer=tables;
 async function snapshot(){const h=createHash('sha256');for(const t of tables){assert.match(t,/^\w+$/);const items=await rows('SELECT * FROM `'+t+'`');h.update(JSON.stringify([t,items.map((v:any)=>JSON.stringify(v)).sort()]));}return h.digest('hex');}
 async function exercise(id:string,action:()=>Promise<any>,names:string[]){
  const initial=await snapshot(),passed:string[]=[];
  for(const name of [...names,'commit'])for(const when of name==='commit'?['before']:['before','after']){
   assert.ok(name==='commit'||tables.includes(name),name);const checkout=pool.getConnection,undo:Array<()=>void>=[];let fired=false,rolled=false;
   const pattern=name==='commit'?/^commit\b/i:new RegExp('^(?:insert into|update|delete from) `'+name+'`','i');
   pool.getConnection=async function(){const cn=await checkout.call(pool),q=cn.query;let active=false;undo.push(()=>{cn.query=q;});cn.query=async function(...args:any[]){
    const text=String(args[0]?.sql??args[0]).trim();if(/^(?:begin|start transaction)/i.test(text))active=true;
    const match=active&&!fired&&pattern.test(text);if(match&&when==='before'){fired=true;throw Error('RC roots injected '+name);}
    const out=await q.apply(cn,args);if(fired&&/^rollback/i.test(text))rolled=true;
    if(match&&when==='after'){fired=true;throw Error('RC roots injected '+name);}return out;
   };return cn;};
   try{await assert.rejects(action(),(e:any)=>{if(!fired)console.log('UNEXPECTED',id,name,e.message,e.cause?.cause?.code);return fired},id+' '+name+' '+when);}
   finally{pool.getConnection=checkout;undo.reverse().forEach(f=>f());}
   assert.ok(fired&&rolled,id+':'+name+' rollback');assert.equal(await snapshot(),initial,id+' leaked an effect at '+name);passed.push(when+':'+name);
  }
  const value=await action();evidence.faults.push({id,passed,observerTables:tables.length,allRowsUnchanged:true});return value;
 }
 async function scenario(ids:string,fn:()=>Promise<any>){try{const result=await fn();evidence.success.push({ids,result});console.log('ROOTS PASS',ids)}catch(e:any){const error={ids,message:String(e.message).slice(0,260),code:e.cause?.cause?.code,at:e.stack?.split('\n').filter((x:string)=>x.includes('rcRoots')).slice(0,2)};console.error('ROOTS FAIL',error);evidence.errors.push(error)}}
 await scenario('I009,I010',async()=>{
  const command={storeId:storeA,actor,origin:'single' as const,requestId:key(),rows:[{productType:'phone',name:'RC initial',model:'RC phone',color:'أسود',storage:'128GB',imei:'350000000000081',unitCost:300000,currency:'IQD',condition:'used',reason:'opening_balance',destination:'inventory'}]};
  // Production creates this permanent serialization mutex before BEGIN. Include it in both snapshots.
  const imeiKey=createHash('sha256').update(command.rows[0].imei).digest('hex');
  await add(s.inventoryImeiLocks,[{imeiKey}]);evidence.preexistingMutex=imeiKey;
  const opened=await exercise('I009',()=>createExistingStockBatch(command),['inventory_manual_batches','inventory','supplier_purchases','inventory_manual_entries','inventory_manual_audit','journal_entries']);
  assert.equal((await createExistingStockBatch(command)).replayed,true);const {entryId,inventoryId}=opened.entries[0];assert.deepEqual(await state(inventoryId),[1,300000]);
  const cancel=()=>voidExistingStockEntry({storeId:storeA,actor,entryId,reason:'إلغاء افتتاح اختباري مكرر بعد التحقق'});
  const result=await exercise('I010',cancel,['inventory','inventory_manual_entries','inventory_manual_audit','journal_entries']);assert.ok(result.voidJournalEntryId);await assert.rejects(cancel());assert.equal((await rows('SELECT id FROM inventory WHERE id=?',[inventoryId])).length,0);return {entryId,opening:300000,replayed:true,voided:true};
 });
 await scenario('I043,I044',async()=>{
  const p=await purchase('Roots archive'),before=await balance();const request={id:p.id,expectedSupplierId:supplierId,expectedQuantity:10,expectedCurrency:'IQD' as const,expectedUnitPrice:'10000',reason:'إيصال مختبري غير مستخدم'};
  await exercise('I043',()=>buy.delete(request),['trash','inventory_movements','inventory','supplier_purchases','suppliers']);assert.equal(await balance(),before-100000);
  const [t]=await rows('SELECT id FROM trash WHERE store_id=? AND original_id=?',[storeA,p.id]);const restore=()=>trashRouter.createCaller(c).restore({trashId:t.id,userId:actor.userId});
  await exercise('I044',restore,['inventory','supplier_purchases','inventory_movements','suppliers','trash']);assert.deepEqual(await state(p.inventoryId),[10,10000]);assert.equal(await balance(),before);await assert.rejects(restore());return {before,after:await balance(),quantity:10};
 });
 await scenario('I046',async()=>{
  const p=await purchase('Roots correction'),before=await balance(),command={requestId:key(),id:p.id,expectedCorrectionCount:0,correctionDate:date,correctionReason:'تصحيح كلفة مثبت بالمختبر',data:{priceOriginal:12000}};
  const saved=await exercise('I046',()=>buy.update(command),['inventory','suppliers','xm_operation_receipts']);assert.deepEqual(await buy.update(command),saved);assert.deepEqual(await state(p.inventoryId),[10,12000]);assert.equal(await balance(),before+20000);return {before,after:await balance(),cost:12000};
 });
 await scenario('I049,I050',async()=>{
  const p=await purchase('Roots preturn'),before=await balance(),src=await returns.source({optIn:true,purchaseId:p.id});
  const offer={optIn:true as const,policy:'original-cost-v1' as const,requestId:key(),purchaseId:p.id,inventoryId:src.inventoryId,expectedSnapshot:src.snapshot,quantity:2,mode:'partial' as const,effectiveDate:date,reducePayable:'20000',refund:'0',futureCredit:'0',supplierReference:storeA+'-note',reason:'إرجاع بضاعة أصلية للمورد'};
  const names=['inventory','suppliers','xm_v2_preturn_documents','xm_v2_preturn_entries','inventory_movements','xm_operation_receipts'];
  const posted=await exercise('I049',()=>returns.create(offer),names);assert.deepEqual(await returns.create(offer),posted);assert.deepEqual(await state(p.inventoryId),[8,10000]);assert.equal(await balance(),before-20000);
  const rev={optIn:true as const,requestId:key(),id:posted.id,effectiveDate:date,reason:'عكس بعد استلام البضاعة',physicallyReceived:true as const};
  const reversed=await exercise('I050',()=>returns.reverse(rev),names);assert.deepEqual(await returns.reverse(rev),reversed);assert.deepEqual(await state(p.inventoryId),[10,10000]);assert.equal(await balance(),before);return {before,after:await balance(),returned:2,restored:2};
 });
 await scenario('I048',async()=>{
  const p=await purchase('Roots freight'),before=await balance();const offer:any={optIn:true,supplierId,sourceRef:storeA+'-freight',effectiveDate:date,currency:'IQD',reason:'توزيع كلفة نقل موثقة',lines:[{purchaseId:p.id}],components:[{id:storeA+'-shipping',kind:'shipping',amount:'10000',treatment:'capitalize',payeeKind:'third-party',partyId:storeA+'-carrier',partyName:'ناقل مختبري',evidenceRef:storeA+'-carrier-invoice',basis:'value'}]};
  const preview=await freight.preview(offer),input={...offer,expectedSnapshot:preview.snapshot,requestId:key()},names=['xm_v2_freight_documents','xm_v2_freight_allocations','inventory','xm_v2_freight_liabilities'];
  const posted=await exercise('I048.post',()=>freight.post(input),names);assert.deepEqual(await state(p.inventoryId),[10,11000]);const reverse={optIn:true as const,id:posted.id,effectiveDate:date,reason:'تصحيح اختبار الشحن',requestId:key()};
  await exercise('I048.reverse',()=>freight.reverse(reverse),names);assert.deepEqual(await state(p.inventoryId),[10,10000]);assert.equal(await balance(),before);return {unitCost:[10000,11000,10000],supplierUnchanged:true};
 });
 await scenario('I034',async()=>{
  const p=await purchase('Roots reward'),before=await balance();let n=10;
  for(const sourceType of ['raffle_reward','wheel_reward','public_game_reward'] as const){const doc=key();await exercise('I034.'+sourceType,()=>db.transaction(tx=>issueInventoryReward(tx,{actor,inventoryId:p.inventoryId,sourceType,sourceDocument:doc})),['inventory','inventory_movements','xm_inventory_ledger']);assert.deepEqual(await state(p.inventoryId),[--n,10000]);}
  assert.equal(await balance(),before);return {issued:3,remaining:n,rootOnly:true};
 });
 const {inventoryRouter}=await import('../../../server/inventoryRouter.ts');
 const {maintenanceListRouter,externalMaintenanceRouter}=await import('../../../server/maintenanceRouter.ts');
 const inv=inventoryRouter.createCaller(c),maint=maintenanceListRouter.createCaller(c),external=externalMaintenanceRouter.createCaller(c);
 const spare=()=>({requestId:key(),name:'RC intake part '+key(),productType:'spare_part' as const,quantity:4,purchaseCurrency:'IQD' as const,purchasePriceDinar:20000,purchasePricePerUnit:20000});
 await scenario('I013',async()=>{
  const a=spare(),p=await exercise('I013',()=>inv.create(a),['inventory','inventory_movements','xm_inventory_ledger','xm_operation_receipts']);assert.deepEqual(await inv.create(a),p);assert.deepEqual(await state(p.id),[4,20000]);return {id:p.id,quantity:4,cost:20000};
 });
 await scenario('I053',async()=>{
  const {v2stockRouter}=await import('../../../server/v2stockRouter.ts');const stock=v2stockRouter.createCaller(c);
  const a=await inv.create(spare()),identity='inventory:'+a.id,preview=await stock.previewOpening({identity});
  await stock.approveOpening({identity,approvalToken:preview.approvalToken,confirmCount:true,requestId:key(),businessDate:date,reason:'اعتماد افتتاح لإعادة بناء حركة قديمة'});
  // Simulate a source posted in a store on the original non-mirroring contract. No journal/event is deleted.
  const enabled=process.env.XM_V2_DEVELOPMENT_GRANTS!;
  try{process.env.XM_V2_DEVELOPMENT_GRANTS='{}';await inv.addStock({id:a.id,quantity:2,requestId:key()});}finally{process.env.XM_V2_DEVELOPMENT_GRANTS=enabled;}
  const pending=await stock.reconcile({identity});assert.equal(pending.unposted,1);
  const cmd={identity,requestId:key(),businessDate:date,reason:'إعادة بناء بالاستناد إلى حركة مثبتة'};
  const posted=await exercise('I053',()=>stock.rebuild(cmd),['xm_v2_stock_events','xm_operation_receipts']);assert.deepEqual(await stock.rebuild(cmd),posted);
  const final=await stock.reconcile({identity});assert.ok(final.verified);assert.equal(final.unposted,0);assert.equal(final.reconstructed.physical,6);assert.equal(String(final.reconstructed.value),'120000');return {priorUnposted:1,nowUnposted:0,confirmed:true};
 });
 await scenario('active-opening',async()=>{
  const result=await createExistingStockBatch({storeId:storeA,actor,origin:'single',requestId:key(),rows:[{productType:'accessory',name:'RC USD retained opening',quantity:4,unitCost:2.25,currency:'USD',condition:'new',reason:'inventory_surplus'}]});
  assert.equal(Number(result.totalUsd),9);return {openingUSD:9};
 });
 await scenario('I024',async()=>{
  const p=await buy.create({requestId:key(),supplierId,purchaseDate:date,productType:'phone',name:'RC intake phone',imei:'RC-'+key(),quantity:1,purchaseCurrency:'IQD',priceOriginal:200000,destination:'inventory',payment:{method:'credit'}});
  const repair=await buy.sendToMaintenance({requestId:key(),purchaseId:p.id,maintenanceDate:date,description:'RC reception for cancellation'});
  const cmd={requestId:key(),id:repair.maintenanceId,reason:'إلغاء صيانة الهاتف قبل صرف أي قطع'};
  const result=await exercise('I024',()=>maint.delete(cmd),['inventory','maintenance','trash','inventory_movements','supplier_purchases']);assert.deepEqual(await maint.delete(cmd),result);
  const [m]=await rows('SELECT status FROM maintenance WHERE store_id=? AND id=?',[storeA,cmd.id]);assert.equal(m.status,'cancelled');const [v]=await rows('SELECT status FROM inventory WHERE id=?',[p.inventoryId]);assert.equal(v.status,'in_stock');return {retained:m.status,device:v.status};
 });
 await scenario('I026',async()=>{
  const id=key(),part=await inv.create(spare());await add(s.externalMaintenance,[{id,storeId:storeA,customerName:'RC intake owner',deviceModel:'RC intake device',receivedDate:date,status:'in_progress'}]);
  const cmd={id,requestId:key(),laborCost:10000,chargeAmount:60000,completedDate:date,parts:[{inventoryId:part.id,quantity:1}]};
  const prior=await snapshot();await assert.rejects(external.complete(cmd),/اعتماد عرض سعر/);assert.equal(await snapshot(),prior);
  const diagnosisId=key();await add(s.maintenanceDiagnoses,[{id:diagnosisId,storeId:storeA,externalMaintenanceId:id,version:1,symptomSummary:'RC symptom',findings:'RC verified finding',proposedWork:'RC replace part',beforeChecks:'{}'}]);
  const estimate=await external.createEstimate({id,diagnosisId,scopeSummary:'RC intake approval',items:[{itemType:'part',inventoryId:part.id,description:'RC spare part',quantity:1,unitPrice:60000}],validUntil:date,expectedDurationDays:1});
  await external.sendEstimate({id,estimateId:estimate.id});await external.decideEstimate({id,estimateId:estimate.id,decision:'approved',customerName:'RC intake owner',evidence:'RC synthetic customer approval'});
  const done=await exercise('I026',()=>external.complete(cmd),['external_maintenance_parts','inventory','inventory_movements','external_maintenance','xm_operation_receipts']);assert.deepEqual(await external.complete(cmd),done);assert.deepEqual(await state(part.id),[3,20000]);
  const [m]=await rows('SELECT status FROM external_maintenance WHERE id=?',[id]);assert.equal(m.status,'qa_pending');return {status:m.status,quantityBefore:4,quantityAfter:3,cost:20000};
 });
 await scenario('I006',async()=>{
  const id=key(),command={requestId:key(),clearExisting:false,data:{inventory:[{id,storeId:storeA,name:'Synthetic import',quantity:3,reservedQuantity:0,productType:'accessory',purchasePriceDinar:4000,totalCostDinar:4000}]}};
  const second=ctx(storeB);second.user={...second.user,userId:storeB+'-importer'};
  await add(s.users,[{openId:second.user.userId,role:'store_admin',name:'Synthetic backup operator',storeId:storeB,isActive:true}]);
  const importer=backupDataRouter.createCaller(ctx(storeB)),other=backupDataRouter.createCaller(second);
  // Exercise all three failures under the actual store+user quota. Verify refusal, then use an independent operator.
  let calls=0;const act=async()=>{if(++calls<=3)return importer.import(command as any);await assert.rejects(importer.import(command as any),{code:'TOO_MANY_REQUESTS'});evidence.bulkLimitVerified=true;return other.import({...command,requestId:key()} as any);};const result=await exercise('I006',act,['inventory']);assert.equal(result.imported.inventory,1);
  const [row]=await rows('SELECT store_id store, quantity q,total_cost_dinar unit FROM inventory WHERE id=?',[id]);assert.deepEqual([row.store,Number(row.q),Number(row.unit)],[storeB,3,4000]);return {scopedToCaller:true,quantity:3,unit:4000};
 });
 evidence.assertedFaultBoundaries=evidence.faults.reduce((n:number,f:any)=>n+f.passed.length,0);evidence.verified=evidence.errors.length===0;assert.ok(evidence.verified,JSON.stringify(evidence.errors));return evidence;
}
