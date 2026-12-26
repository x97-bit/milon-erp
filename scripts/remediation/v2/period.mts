import assert from 'node:assert/strict';

export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any) {
  const {externalMaintenanceRouter,maintenanceListRouter}=await import('../../../server/maintenanceRouter.ts');
  const {warrantyRouter}=await import('../../../server/warrantyRouter.ts');
  const {accountingRouter}=await import('../../../server/accountingRouter.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {inventoryRouter}=await import('../../../server/inventoryRouter.ts');
  const {reportsRouter}=await import('../../../server/reportsRouter.ts');
  const {salesRouter}=await import('../../../server/salesRouter.ts');
  const {createSimpleMaintenanceSnapshot}=await import('../../../shared/simpleMaintenance.ts');
  const {addBusinessDays}=await import('../../../shared/businessDate.ts');
  const a=ctx(storeA),b=ctx(storeB),maint=externalMaintenanceRouter.createCaller(a),internal=maintenanceListRouter.createCaller(a),war=warrantyRouter.createCaller(a),acc=accountingRouter.createCaller(a);
  const evidence:any={scenarios:[],checks:[],financialSnapshots:[],limitations:['No browser or native desktop verification; actual tRPC callers and isolated MySQL connections only.']};
  const id=(label:string)=>`${storeA}-${label}-${key().slice(0,8)}`;
  const previous=addBusinessDays(date,-1);
  const checklist:any=Object.fromEntries(['repairedIssue','powerAndBoot','displayAndTouch','chargingAndBattery','audio','cameras','connectivity','biometrics','privacyAndCustomerData'].map(k=>[k,'pass']));
  const qa=(repairId:string)=>({requestId:key(),id:repairId,checklist,overrideReason:'اعتماد مالك المختبر بعد فحص مستقل موثق'});
  async function repair(label:string,overrides:any={}) {
    const rid=id(label);
    await add(s.externalMaintenance,[{id:rid,storeId:storeA,customerName:storeA+' synthetic customer',deviceModel:storeA+' test repair',receivedDate:date,status:'in_progress',privacyAcknowledged:true,...overrides}]);
    return rid;
  }
  async function claim(label:string,maintenanceId:string|null,overrides:any={}) {
    const wid=id('w-'+label),cid=id('c-'+label);
    await add(s.warranties,[{id:wid,storeId:storeA,saleId:id('sale-ref'),warrantyNumber:storeA+'-'+label,customerName:storeA+' customer',deviceName:storeA+' phone',startDate:previous,endDate:addBusinessDays(date,30)}]);
    await add(s.warrantyClaims,[{id:cid,storeId:storeA,warrantyId:wid,claimNumber:storeA+'-'+label,problemDescription:storeA+' synthetic defect',problemCategory:'screen',claimDate:date,decision:'approved',status:'in_progress',maintenanceId,...overrides}]);
    return cid;
  }
  async function state() {
    return {
      repairs:await rows('SELECT id,status,completed_date,parts_cost,labor_cost,charge_amount,qa_status,payment_method FROM external_maintenance WHERE store_id=? ORDER BY id',[storeA]),
      claims:await rows('SELECT id,status,resolution,resolved_date,cost_dinar,refund_amount,resolution_inventory_id FROM warranty_claims WHERE store_id=? ORDER BY id',[storeA]),
      inventory:await rows('SELECT id,status,quantity,total_cost_dinar,maintenance_cost_dinar,parts_cost,labor_cost FROM inventory WHERE store_id=? ORDER BY id',[storeA]),
      events:await rows('SELECT id,event_type,metadata FROM maintenance_events WHERE store_id=? ORDER BY id',[storeA]),
      parts:await rows('SELECT p.* FROM external_maintenance_parts p JOIN external_maintenance m ON m.id=p.external_maintenance_id WHERE m.store_id=? ORDER BY p.id',[storeA]),
      movements:await rows('SELECT id,inventory_item_id,movement_type,quantity,reference_type,reference_id FROM inventory_movements WHERE store_id=? ORDER BY id',[storeA]),
      warranties:await rows('SELECT id,status FROM warranties WHERE store_id=? ORDER BY id',[storeA]),
      inspections:await rows('SELECT id,result,external_maintenance_id FROM maintenance_qa_inspections WHERE store_id=? ORDER BY id',[storeA]),
      expenses:await rows('SELECT id,amount_dinar FROM expenses WHERE store_id=? ORDER BY id',[storeA]),
      cash:await rows('SELECT id,amount_iqd,direction,reference_type,reference_id FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]),
      journal:await rows('SELECT id,debit_amount_iqd,credit_amount_iqd,reference_type,reference_id FROM journal_entries WHERE store_id=? ORDER BY id',[storeA]),
      receipts:await rows('SELECT id,operation_type,request_id,result_json FROM xm_operation_receipts WHERE store_id=? ORDER BY id',[storeA]),
    };
  }
  // Hold the real first transaction immediately AFTER its store row lock.
  // The second connection reaches that SQL while the first is still active.
  async function ordered(label:string,leading:()=>Promise<any>,trailing:()=>Promise<any>) {
    const original=pool.getConnection,restore:Array<()=>void>=[],threads:number[]=[];
    let release!:()=>void,firstLocked!:()=>void,secondAttempt!:()=>void;
    const gate=new Promise<void>(r=>release=r),locked=new Promise<void>(r=>firstLocked=r),attempt=new Promise<void>(r=>secondAttempt=r);
    let secondReturned=false,held=false;
    const timer=setTimeout(()=>{release();firstLocked();secondAttempt();},8000);
    pool.getConnection=async()=>{
      const cn=await original.call(pool),index=threads.length;threads.push(cn.threadId);const query=cn.query;
      cn.query=async function(...args:any[]) {
        const sql=String(args[0]?.sql??args[0]);
        if (/\bfrom `stores`.*for update/i.test(sql)) {
          if(index===0&&!held) {held=true;const result=await query.apply(cn,args);firstLocked();await gate;return result;}
          if(index===1) {secondAttempt();const result=await query.apply(cn,args);secondReturned=true;return result;}
        }
        return query.apply(cn,args);
      };
      restore.push(()=>{cn.query=query;});return cn;
    };
    const capture=(fn:()=>Promise<any>)=>fn().then(value=>({status:'fulfilled',value}),reason=>({status:'rejected',reason}));
    try {
      const first=capture(leading);await locked;
      assert.ok(held,label+' must acquire the store lock');
      const second=capture(trailing);await attempt;
      assert.equal(threads.length,2);assert.equal(new Set(threads).size,2);assert.ok(threads.every(x=>Number.isInteger(x)&&x>0));
      await new Promise(r=>setTimeout(r,60));assert.equal(secondReturned,false,label+' second write must wait for COMMIT');
      release();const result=await Promise.all([first,second]);
      evidence.scenarios.push({label,threads,observer:conn.threadId,blockedBeforeCommit:true,outcomes:result.map((r:any)=>r.status==='fulfilled'?{status:r.status,value:r.value}:{status:r.status,code:r.reason.code,message:r.reason.message})});
      return result;
    } finally {release();pool.getConnection=original;restore.forEach(f=>f());clearTimeout(timer);}
  }
  async function simultaneous(label:string,commands:Array<()=>Promise<any>>) {
    const original=pool.getConnection,threads:number[]=[];let release!:()=>void;
    const gate=new Promise<void>(r=>release=r),timer=setTimeout(release,8000);
    pool.getConnection=async()=>{const cn=await original.call(pool);threads.push(cn.threadId);if(threads.length===2)release();await gate;assert.equal(threads.length,2,'two overlapping transactions required');return cn;};
    try {
      const result=await Promise.allSettled(commands.map(fn=>fn()));
      assert.equal(new Set(threads).size,2);assert.ok(threads.every(x=>Number.isInteger(x)&&x>0));assert.ok(!threads.includes(conn.threadId));
      evidence.scenarios.push({label,threads,observer:conn.threadId,outcomes:result.map((r:any)=>r.status==='fulfilled'?{status:r.status,value:r.value}:{status:r.status,code:r.reason.code,message:r.reason.message})});
      return result;
    } finally {pool.getConnection=original;clearTimeout(timer);}
  }
  const close=()=>acc.periods.close({periodStart:date,periodEnd:date,closingNotes:storeA+' concurrent period test'});
  const reopen=async(period:any)=>acc.periods.reopen({id:period.id,reason:storeA+' reopen for next isolated scenario'});
  async function refuses(label:string,command:()=>Promise<any>) {
    const before=await state();await assert.rejects(command,(e:any)=>e.code==='CONFLICT',label);assert.deepEqual(await state(),before,label+' must leave zero partial effects');evidence.checks.push({label,zeroPartialEffects:true});
  }

  // Scenario 11: independently connected duplicate payment returns its exact receipt.
  await cashRegisterRouter.createCaller(a).openSession({requestId:key(),openingBalanceIQD:100000});
  const technicianRepair=await repair('tech',{status:'completed',completedDate:date,laborCost:15000,chargeAmount:75000,qaStatus:'legacy_passed'});
  await maint.recordTechnicianObligation({requestId:key(),id:technicianRepair,technicianKind:'external',beneficiaryId:storeA+'-tech',beneficiaryName:storeA+' independent technician',costTreatment:'independent',effectiveDate:date});
  const payment={requestId:key(),id:technicianRepair,amountIqd:15000,paymentMethod:'cash' as const,effectiveDate:date};
  const paid=await simultaneous('scenario 11 same operation identity technician payment',[()=>maint.settleTechnician(payment),()=>externalMaintenanceRouter.createCaller(ctx(storeA)).settleTechnician(payment)]);
  assert.ok(paid.every(r=>r.status==='fulfilled'));assert.deepEqual((paid[0] as any).value,(paid[1] as any).value);
  const paymentResult=(paid[0] as any).value;
  assert.equal((await maint.technicianAccount({id:technicianRepair})).outstandingIqd,0);
  let snapshot=await state();
  assert.equal(snapshot.events.filter((x:any)=>x.event_type==='technician_payment').length,1);
  assert.equal(snapshot.cash.filter((x:any)=>x.reference_id===paymentResult.paymentEventId).length,1);
  assert.equal(snapshot.journal.filter((x:any)=>x.reference_id===paymentResult.paymentEventId).length,1);
  assert.equal(snapshot.cash.find((x:any)=>x.reference_id===paymentResult.paymentEventId).amount_iqd,15000);
  assert.equal(snapshot.journal.find((x:any)=>x.reference_id===paymentResult.paymentEventId).credit_amount_iqd,15000);
  assert.equal(snapshot.expenses.length,0);
  assert.deepEqual(await maint.settleTechnician(payment),paymentResult);assert.deepEqual(await state(),snapshot);
  const distinctRepair=await repair('tech-distinct',{status:'completed',completedDate:date,laborCost:15000,qaStatus:'legacy_passed'});
  await maint.recordTechnicianObligation({requestId:key(),id:distinctRepair,technicianKind:'external',beneficiaryId:storeA+'-tech2',beneficiaryName:storeA+' technician two',costTreatment:'independent',effectiveDate:date});
  const different=await simultaneous('scenario 11 distinct identities cannot overpay the same obligation',[()=>maint.settleTechnician({...payment,id:distinctRepair,requestId:key()}),()=>maint.settleTechnician({...payment,id:distinctRepair,requestId:key()})]);
  assert.equal(different.filter(r=>r.status==='fulfilled').length,1);assert.equal(different.filter(r=>r.status==='rejected').length,1);
  assert.equal((await maint.technicianAccount({id:distinctRepair})).paidIqd,15000);
  evidence.checks.push({label:'technician duplicate and distinct-key settlement',exactlyOnePaymentPerObligation:true,noDuplicateExpense:true});

  // Closure first: a financial completion waits and is rejected after COMMIT.
  const rejectedRepair=await repair('blocked-complete');await claim('blocked',rejectedRepair);
  let race=await ordered('scenario 26 close wins against external completion',close,()=>maint.complete({requestId:key(),id:rejectedRepair,completedDate:date,laborCost:15000,chargeAmount:0}));
  assert.equal(race[0].status,'fulfilled');assert.equal(race[1].status,'rejected');assert.equal((race[1] as any).reason.code,'CONFLICT');
  let closedPeriod=(race[0] as any).value;
  assert.equal((await rows('SELECT status,labor_cost FROM external_maintenance WHERE store_id=? AND id=?',[storeA,rejectedRepair]))[0].status,'in_progress');
  await refuses('closed period completion',()=>maint.complete({requestId:key(),id:rejectedRepair,completedDate:date,laborCost:15000,chargeAmount:0}));
  const qaRepair=await repair('blocked-qa',{status:'qa_pending',qaStatus:'pending',completedDate:date,partsCost:20000,laborCost:15000});
  await claim('qa',qaRepair);
  await refuses('closed period QA and linked warranty resolution',()=>maint.submitQa(qa(qaRepair)));
  await refuses('closed period cancellation',()=>maint.delete({requestId:key(),id:rejectedRepair,reason:storeA+' synthetic cancellation'}));
  const simpleRepair=await repair('simple',{workflowTemplateSnapshot:JSON.stringify(createSimpleMaintenanceSnapshot({partSource:'none',quantity:1,partCharge:0,laborCharge:75000,chargeAmount:75000,actualPartCost:null,actualLaborCost:15000}))});
  await refuses('closed period simple completion',()=>maint.simpleComplete({requestId:key(),id:simpleRepair}));
  await refuses('closed period simple cancellation',()=>maint.simpleCancel({requestId:key(),id:simpleRepair,reason:storeA+' synthetic cancellation'}));
  const replacementId=id('replacement');
  await add(s.inventory,[{id:replacementId,storeId:storeA,name:storeA+' replacement',productType:'phone',quantity:1,status:'in_stock',purchaseCurrency:'IQD',purchasePriceDinar:200000,totalCostDinar:235000,purchaseDate:date}]);
  const replacementClaim=await claim('replace',null);
  await refuses('closed period warranty replacement',()=>war.resolveClaim({requestId:key(),id:replacementClaim,resolution:'replaced',inventoryId:replacementId,resolutionNotes:storeA+' replacement approved',resolutionEvidence:storeA+' signed document'}));
  await refuses('closed period warranty refund',()=>war.resolveClaim({requestId:key(),id:replacementClaim,resolution:'refunded',refundAmount:10000,refundPaymentMethod:'cash',resolutionNotes:storeA+' refund approved',resolutionEvidence:storeA+' signed document'}));
  await refuses('closed period technician payment',()=>maint.settleTechnician({...payment,requestId:key()}));
  // A committed receipt remains recoverable after closure, without another effect.
  snapshot=await state();assert.deepEqual(await maint.settleTechnician(payment),paymentResult);assert.deepEqual(await state(),snapshot);
  const bRepair=id('b-open');
  await add(s.externalMaintenance,[{id:bRepair,storeId:storeB,customerName:storeA+' other-store customer',deviceModel:storeA+' other-store phone',receivedDate:date,status:'completed',laborCost:15000,qaStatus:'legacy_passed'}]);
  await externalMaintenanceRouter.createCaller(b).recordTechnicianObligation({requestId:key(),id:bRepair,technicianKind:'external',beneficiaryId:storeA+'-btech',beneficiaryName:storeA+' other store technician',costTreatment:'independent',effectiveDate:date});
  await assert.rejects(()=>warrantyRouter.createCaller(b).resolveClaim({requestId:key(),id:replacementClaim,resolution:'replaced',inventoryId:replacementId,resolutionNotes:storeA+' approval',resolutionEvidence:storeA+' document'}),(e:any)=>e.code==='NOT_FOUND');
  evidence.checks.push({label:'storeB remains financially open while storeA is closed',storeIsolated:true});
  await reopen(closedPeriod);

  // Financial completion wins; the closing transaction waits for its committed source.
  const acceptedRepair=await repair('accepted-complete');await claim('complete',acceptedRepair);
  race=await ordered('scenario 26 external completion wins before period close',()=>maint.complete({requestId:key(),id:acceptedRepair,completedDate:date,laborCost:15000,chargeAmount:0}),close);
  assert.ok(race.every(r=>r.status==='fulfilled'));closedPeriod=(race[1] as any).value;
  assert.equal((await rows('SELECT status,labor_cost FROM external_maintenance WHERE store_id=? AND id=?',[storeA,acceptedRepair]))[0].status,'qa_pending');
  await reopen(closedPeriod);
  race=await ordered('scenario 26 QA warranty recognition wins before close',()=>maint.submitQa(qa(acceptedRepair)),close);
  assert.ok(race.every(r=>r.status==='fulfilled'));closedPeriod=(race[1] as any).value;
  const qaClaim=(await rows('SELECT status,resolved_date,cost_dinar FROM warranty_claims WHERE store_id=? AND maintenance_id=?',[storeA,acceptedRepair]))[0];
  assert.equal(qaClaim.status,'resolved');assert.equal(qaClaim.resolved_date,date);assert.equal(qaClaim.cost_dinar,15000);
  await reopen(closedPeriod);

  // Replacement carries the capitalized source value, one movement only.
  const replacementInput={requestId:key(),id:replacementClaim,resolution:'replaced' as const,inventoryId:replacementId,resolutionNotes:storeA+' approved replacement',resolutionEvidence:storeA+' signed receipt'};
  race=await ordered('scenario 26 warranty replacement wins before close',()=>war.resolveClaim(replacementInput),close);
  assert.ok(race.every(r=>r.status==='fulfilled'));closedPeriod=(race[1] as any).value;
  assert.equal((race[0] as any).value.costDinar,235000);
  snapshot=await state();assert.deepEqual(await war.resolveClaim(replacementInput),(race[0] as any).value);assert.deepEqual(await state(),snapshot);
  assert.equal(snapshot.movements.filter((x:any)=>x.reference_id===replacementClaim).length,1);
  await reopen(closedPeriod);
  const blockedReplacement=id('blocked-replace-item');await add(s.inventory,[{id:blockedReplacement,storeId:storeA,name:storeA+' blocked phone',productType:'phone',quantity:1,status:'in_stock',totalCostDinar:300000}]);
  const blockedReplacementClaim=await claim('rep-block',null);
  race=await ordered('scenario 26 close wins against warranty replacement',close,()=>war.resolveClaim({requestId:key(),id:blockedReplacementClaim,resolution:'replaced',inventoryId:blockedReplacement,resolutionNotes:storeA+' decision',resolutionEvidence:storeA+' evidence'}));
  assert.equal(race[0].status,'fulfilled');assert.equal(race[1].status,'rejected');assert.equal((race[1] as any).reason.code,'CONFLICT');closedPeriod=(race[0] as any).value;
  assert.equal((await rows('SELECT quantity FROM inventory WHERE store_id=? AND id=?',[storeA,blockedReplacement]))[0].quantity,1);
  await reopen(closedPeriod);

  const syncRepair=await repair('sync-race',{status:'completed',completedDate:date,partsCost:20000,laborCost:15000,qaStatus:'legacy_passed'});
  const syncClaim=await claim('sync-race',syncRepair);
  const syncInput={requestId:key(),claimId:syncClaim};
  race=await ordered('scenario 26 close wins against first warranty synchronization',close,()=>war.syncMaintenanceStatus(syncInput));
  assert.equal(race[0].status,'fulfilled');assert.equal(race[1].status,'rejected');assert.equal((race[1] as any).reason.code,'CONFLICT');closedPeriod=(race[0] as any).value;
  assert.equal((await rows('SELECT status,resolved_date,cost_dinar FROM warranty_claims WHERE store_id=? AND id=?',[storeA,syncClaim]))[0].resolved_date,null);
  await reopen(closedPeriod);
  race=await ordered('scenario 26 first warranty synchronization wins before close',()=>war.syncMaintenanceStatus(syncInput),close);
  assert.ok(race.every(r=>r.status==='fulfilled'));closedPeriod=(race[1] as any).value;
  assert.deepEqual((await rows('SELECT status,resolved_date,cost_dinar FROM warranty_claims WHERE store_id=? AND id=?',[storeA,syncClaim]))[0],{status:'resolved',resolved_date:date,cost_dinar:35000});
  await reopen(closedPeriod);

  // Real sale receipts establish the cap for a warranty cash refund.
  const refundDevice=id('refund-sale-device');
  await add(s.inventory,[{id:refundDevice,storeId:storeA,productType:'phone',name:storeA+' refund sale phone',quantity:1,status:'in_stock',itemStatus:'ready',purchaseCurrency:'IQD',purchasePriceDinar:100000,totalCostDinar:100000,purchaseDate:date}]);
  const refundSale=await salesRouter.createCaller(a).create({requestId:key(),sellerName:storeA+' owner',customerName:storeA+' refund customer',guest:true,saleDate:date,paymentMethod:'cash',saleType:'cash',items:[{inventoryId:refundDevice,productType:'phone',name:storeA+' refund sale phone',quantity:1,priceDinar:200000}]});
  const refundWarranty=id('refund-warranty'),refundClaim=id('refund-claim');
  await add(s.warranties,[{id:refundWarranty,storeId:storeA,saleId:refundSale.id,warrantyNumber:storeA+'-refund',customerName:storeA+' refund customer',deviceName:storeA+' refund phone',startDate:date,endDate:addBusinessDays(date,30)}]);
  await add(s.warrantyClaims,[{id:refundClaim,storeId:storeA,warrantyId:refundWarranty,claimNumber:storeA+'-refund',problemDescription:storeA+' refund defect',problemCategory:'screen',claimDate:date,decision:'approved',status:'in_progress'}]);
  const refundInput={requestId:key(),id:refundClaim,resolution:'refunded' as const,refundAmount:50000,refundPaymentMethod:'cash' as const,resolutionNotes:storeA+' refund decision',resolutionEvidence:storeA+' signed refund receipt'};
  race=await ordered('scenario 26 close wins against cash warranty refund',close,()=>war.resolveClaim(refundInput));
  assert.equal(race[0].status,'fulfilled');assert.equal(race[1].status,'rejected');assert.equal((race[1] as any).reason.code,'CONFLICT');closedPeriod=(race[0] as any).value;
  assert.equal((await state()).cash.filter((x:any)=>x.reference_id===refundClaim).length,0);
  await reopen(closedPeriod);
  race=await ordered('scenario 26 cash warranty refund wins before close',()=>war.resolveClaim(refundInput),close);
  assert.ok(race.every(r=>r.status==='fulfilled'));closedPeriod=(race[1] as any).value;
  snapshot=await state();assert.equal(snapshot.cash.filter((x:any)=>x.reference_id===refundClaim).length,1);assert.equal(snapshot.journal.filter((x:any)=>x.reference_id===refundClaim).length,1);
  assert.equal(snapshot.cash.find((x:any)=>x.reference_id===refundClaim).amount_iqd,50000);assert.equal(snapshot.cash.find((x:any)=>x.reference_id===refundClaim).direction,'out');
  assert.deepEqual(await war.resolveClaim(refundInput),(race[0] as any).value);assert.deepEqual(await state(),snapshot);
  await reopen(closedPeriod);

  // First synchronization also obeys the historical repair completion date.
  const historicalPeriod=await acc.periods.close({periodStart:previous,periodEnd:previous,closingNotes:storeA+' historical date guard'});
  const historicalRepair=await repair('historical',{status:'completed',completedDate:previous,partsCost:20000,laborCost:15000,qaStatus:'legacy_passed'});
  const historicalClaim=await claim('historical',historicalRepair);
  await refuses('warranty sync cannot recognise a closed historical completion',()=>war.syncMaintenanceStatus({requestId:key(),claimId:historicalClaim}));
  const reworkRepair=await repair('rework',{status:'qa_pending',completedDate:date,partsCost:20000,laborCost:15000});
  await claim('rework',reworkRepair,{status:'resolved',resolution:'repaired',resolvedDate:previous,costDinar:12000});
  await refuses('QA cannot rewrite the old warranty cost in a closed period',()=>maint.submitQa(qa(reworkRepair)));
  race=await ordered('scenario 26 close wins against QA and warranty recognition',close,()=>maint.submitQa(qa(qaRepair)));
  assert.equal(race[0].status,'fulfilled');assert.equal(race[1].status,'rejected');assert.equal((race[1] as any).reason.code,'CONFLICT');closedPeriod=(race[0] as any).value;
  assert.equal((await rows('SELECT status FROM external_maintenance WHERE store_id=? AND id=?',[storeA,qaRepair]))[0].status,'qa_pending');
  assert.equal((await state()).inspections.filter((x:any)=>x.external_maintenance_id===qaRepair).length,0);
  await reopen(closedPeriod);
  const deliveredRepair=await repair('custody-sync',{status:'delivered',completedDate:date,partsCost:99000,laborCost:40000,qaStatus:'legacy_passed'});
  const custodyClaim=await claim('custody',deliveredRepair,{status:'resolved',resolution:'repaired',resolvedDate:previous,costDinar:35000});
  await war.syncMaintenanceStatus({requestId:key(),claimId:custodyClaim});
  const custody=(await rows('SELECT status,resolved_date,cost_dinar FROM warranty_claims WHERE store_id=? AND id=?',[storeA,custodyClaim]))[0];
  assert.deepEqual(custody,{status:'closed',resolved_date:previous,cost_dinar:35000});
  const deliverRepair=await repair('custody-deliver',{status:'completed',completedDate:previous,partsCost:20000,laborCost:15000,chargeAmount:0,qaStatus:'legacy_passed'});
  const deliverClaim=await claim('delivery',deliverRepair,{status:'resolved',resolution:'repaired',resolvedDate:previous,costDinar:35000});
  const deliveryInput={requestId:key(),id:deliverRepair,paymentMethod:'card' as const};
  const delivered=await maint.deliver(deliveryInput);
  assert.equal(delivered.amountCollected,0);
  assert.deepEqual((await rows('SELECT status,resolved_date,cost_dinar FROM warranty_claims WHERE store_id=? AND id=?',[storeA,deliverClaim]))[0],{status:'closed',resolved_date:previous,cost_dinar:35000});
  snapshot=await state();await maint.deliver(deliveryInput);assert.deepEqual(await state(),snapshot);
  evidence.checks.push({label:'closed historical warranty cost/date preserved on sync and delivery',costIqd:35000,recognizedDate:previous,noDuplicateRevenue:true});
  await acc.periods.reopen({id:historicalPeriod.id,reason:storeA+' complete historical test'});

  // Capitalized internal completion, reports/export and the subsequent sale agree.
  const purchaseId=id('purchase'),deviceId=id('internal-device'),cycleId=id('cycle');
  await add(s.supplierPurchases,[{id:purchaseId,storeId:storeA,supplierId:id('supplier'),purchaseDate:date,productType:'phone',name:storeA+' capitalized phone',quantity:1,purchaseCurrency:'IQD',priceOriginal:'200000',priceIQD:200000,status:'in_maintenance'}]);
  await add(s.inventory,[{id:deviceId,storeId:storeA,purchaseId,productType:'phone',name:storeA+' capitalized phone',quantity:1,status:'in_maintenance',purchaseCurrency:'IQD',purchasePriceDinar:200000,totalCostDinar:235000,maintenanceCostDinar:35000,partsCost:20000,laborCost:15000,purchaseDate:date}]);
  await add(s.maintenance,[{id:cycleId,storeId:storeA,purchaseId,inventoryId:deviceId,activePurchaseId:purchaseId,maintenanceDate:date,status:'in_progress'}]);
  await add(s.maintenanceParts,[{id:id('internal-part'),maintenanceId:cycleId,inventoryId:id('used-part-ref'),partName:storeA+' used part',quantity:1,costDinar:20000}]);
  const internalInput={requestId:key(),maintenanceId:cycleId,laborCostDinar:15000};
  race=await ordered('scenario 26 close wins against capitalized internal completion',close,()=>internal.complete(internalInput));
  assert.equal(race[0].status,'fulfilled');assert.equal(race[1].status,'rejected');assert.equal((race[1] as any).reason.code,'CONFLICT');closedPeriod=(race[0] as any).value;
  assert.deepEqual((await rows('SELECT status,quantity,total_cost_dinar FROM inventory WHERE store_id=? AND id=?',[storeA,deviceId]))[0],{status:'in_maintenance',quantity:1,total_cost_dinar:235000});
  await reopen(closedPeriod);
  race=await ordered('scenario 26 capitalized internal completion wins before close',()=>internal.complete(internalInput),close);
  assert.ok(race.every(r=>r.status==='fulfilled'));closedPeriod=(race[1] as any).value;
  const device=(await rows('SELECT quantity,total_cost_dinar,maintenance_cost_dinar FROM inventory WHERE store_id=? AND id=?',[storeA,deviceId]))[0];
  assert.deepEqual(device,{quantity:1,total_cost_dinar:270000,maintenance_cost_dinar:70000});
  const inventoryList=await inventoryRouter.createCaller(a).list({productType:'phone'});
  assert.equal(inventoryList.items.find((x:any)=>x.id===deviceId).totalCostDinar,270000);
  const maintenanceList=await internal.list();
  assert.equal(maintenanceList.find((x:any)=>x.id===cycleId).totalDeviceCostDinar,270000);
  const stock=await reportsRouter.createCaller(a).stock({startDate:date,endDate:date,productType:'phone',completeExport:{}});
  assert.equal(stock.items.find((x:any)=>x.id===deviceId).inventoryBookValueIQD,270000);
  snapshot=await state();assert.deepEqual(await internal.complete(internalInput),(race[0] as any).value);assert.deepEqual(await state(),snapshot);
  await reopen(closedPeriod);
  const sale=await salesRouter.createCaller(a).create({requestId:key(),sellerName:storeA+' owner',customerName:storeA+' guest',guest:true,saleDate:date,paymentMethod:'cash',saleType:'cash',items:[{inventoryId:deviceId,productType:'phone',name:storeA+' capitalized phone',quantity:1,priceDinar:350000}]});
  const sold=(await rows('SELECT purchase_cost_dinar,quantity FROM sale_items WHERE store_id=? AND sale_id=?',[storeA,sale.id]))[0];
  assert.equal(sold.purchase_cost_dinar,270000);assert.equal(sold.quantity,1);
  const profit=await salesRouter.createCaller(a).profitStats();assert.equal(profit.netProfitDinar,180000);assert.equal(profit.totalPurchaseCostDinar,370000);
  const saleProfit=(await rows('SELECT s.totalPriceDinar - SUM(si.purchase_cost_dinar * si.quantity) AS profit FROM sales s JOIN sale_items si ON si.sale_id=s.id AND si.store_id=s.store_id WHERE s.store_id=? AND s.id=? GROUP BY s.id',[storeA,sale.id]))[0];assert.equal(Number(saleProfit.profit),80000);
  evidence.financialSnapshots.push({label:'capitalized device reconciliation',purchaseCost:200000,priorCapitalizedCost:35000,currentParts:20000,currentLabor:15000,deviceValue:270000,maintenanceListValue:270000,inventoryListValue:270000,stockExportValue:270000,saleCostOfGoods:270000,salePrice:350000,profit:80000,quantity:1});
  evidence.final=await state();
  evidence.verified=true;console.log('PASS period: independent concurrent locks, technician exactly once, closed-period rollback, warranty historical snapshots and capitalized COGS');
  return evidence;
}
