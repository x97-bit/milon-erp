import assert from 'node:assert/strict';

export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any) {
  const { externalMaintenanceRouter } = await import('../../../server/maintenanceRouter.ts');
  const { loyaltyRouter } = await import('../../../server/loyaltyRouter.ts');
  const { publicGameRouter } = await import('../../../server/publicGameRouter.ts');
  const { createHash } = await import('node:crypto');
  const evidence:any = { method:'Actual tRPC callers, independent MySQL transactions, independent SQL observer', stores:[storeA,storeB], races:[], failures:[], cases:[], limitations:[] };
  const prefix = (suffix:string) => {
    const value = `${storeA}-${suffix}`;
    return value.length <= 64 ? value : value.slice(0,51)+'-'+createHash('sha256').update(value).digest('hex').slice(0,12);
  };
  const numeric = () => 2 + parseInt(createHash('sha256').update(prefix(key())).digest('hex').slice(0,7),16);
  const apis = new Map<string,any>();
  const openings = new Map<string,number>();
  for (const storeId of [storeA,storeB]) {
    const c=ctx(storeId), owner=c.user.userId;
    const m=externalMaintenanceRouter.createCaller(c), l=loyaltyRouter.createCaller(c);
    const phone='07'+String(numeric()).padStart(9,'0');
    await add(s.loyaltyCustomers,[{id:numeric(),storeId,userId:owner,phone,name:prefix('customer-'+storeId),totalPoints:10,lifetimePoints:10}]);
    await l.settings.update({isActive:true,spinLimitPerDay:0,minInvoiceForSpin:1000,maxLoyaltyCostPct:0.6});
    const link=await l.settings.generateGameLink();
    apis.set(storeId,{m,l,phone,token:link.token,owner});
  }
  const stock = async (storeId:string,label:string,quantity=1,extra:any={}) => {
    const id=prefix(label+'-'+storeId+'-'+key());
    await add(s.inventory,[{id,storeId,userId:apis.get(storeId).owner,productType:'spare_part',name:prefix(label),quantity,reservedQuantity:0,status:'in_stock',itemStatus:'ready',purchaseCurrency:'IQD',purchasePriceDinar:1000,totalCostDinar:1000,purchaseDate:date,...extra}]);
    openings.set(id,quantity);
    return id;
  };
  const repair = async (storeId:string,inventoryId:string,quantity=1) => {
    const id=prefix('repair-'+key()),estimateId=prefix('estimate-'+key());
    await add(s.externalMaintenance,[{id,storeId,customerName:prefix('customer'),deviceModel:prefix('device'),receivedDate:date,status:'awaiting_approval'}]);
    await add(s.maintenanceEstimates,[{id:estimateId,storeId,externalMaintenanceId:id,diagnosisId:prefix('diagnosis-'+key()),version:1,status:'sent',scopeSummary:prefix('repair scope'),partsTotal:quantity*2000,totalAmount:quantity*2000,validUntil:date,expectedDurationDays:1}]);
    await add(s.maintenanceEstimateItems,[{id:prefix('estimate-line-'+key()),storeId,estimateId,itemType:'part',inventoryId,description:prefix('part'),quantity,unitPrice:2000,lineTotal:quantity*2000}]);
    const input={id,estimateId,decision:'approved' as const,customerName:prefix('customer'),evidence:prefix('synthetic customer approved')};
    return {id,estimateId,input,run:()=>apis.get(storeId).m.decideEstimate(input)};
  };
  const raffle = async (storeId:string,inventoryId:string) => {
    const title=prefix('raffle-'+key()), l=apis.get(storeId).l;
    await l.raffles.create({title,inventoryId,prizeCost:1000});
    const item=(await l.raffles.list()).find((r:any)=>r.title===title);
    assert.ok(item);
    await l.raffles.generateLink({raffleId:item.id});
    const input={raffleId:item.id,requestId:key()};
    return {id:item.id,input,run:()=>l.raffles.draw(input)};
  };
  const wheel = async (storeId:string,inventoryId:string) => {
    const a=apis.get(storeId),name=prefix('wheel-'+key());
    // Keep one deterministic active inventory prize per store, without deleting history.
    for(const p of await a.l.wheel.prizes()) if(p.isActive)await a.l.wheel.updatePrize({id:p.id,isActive:false});
    await a.l.wheel.addPrize({name,nameAr:name,realCost:1000,probability:1,prizeType:'inventory_item',inventoryId});
    const id=prefix('invoice-'+key());
    await add(s.sales,[{id,storeId,userId:a.owner,sellerName:prefix('owner'),customerName:prefix('customer'),customerPhone:a.phone,saleDate:date,invoiceNumber:prefix(key()).slice(0,20),totalPriceDinar:10000,subtotalDinar:10000,status:'posted'}]);
    await add(s.saleItems,[{id:prefix('sale-line-'+key()),storeId,userId:a.owner,saleId:id,inventoryId,productType:'spare_part',name:prefix('sold fixture'),quantity:1,priceDinar:10000,purchaseCostDinar:1000}]);
    const input={invoiceId:id,requestId:key()};
    const publicCtx:any={req:{get:()=>undefined,headers:{},socket:{remoteAddress:'127.0.0.1'}},res:{},user:null};
    return {id,input,private:()=>a.l.wheel.spin(input),public:()=>publicGameRouter.createCaller(publicCtx).spin({token:a.token,phone:a.phone})};
  };
  const snapshot=async(storeId:string)=>({
    inventory:await rows('SELECT id,quantity,reserved_quantity,status,total_cost_dinar FROM inventory WHERE store_id=? ORDER BY id',[storeId]),
    requests:await rows('SELECT id,external_maintenance_id,inventory_id,quantity,status FROM maintenance_part_requests WHERE store_id=? ORDER BY id',[storeId]),
    repairs:await rows('SELECT id,status FROM external_maintenance WHERE store_id=? ORDER BY id',[storeId]),
    estimates:await rows('SELECT id,status FROM maintenance_estimates WHERE store_id=? ORDER BY id',[storeId]),
    raffles:await rows('SELECT id,status,winner_phone,winner_name FROM raffles WHERE store_id=? ORDER BY id',[storeId]),
    spins:await rows('SELECT id,invoice_id,prize_type FROM spin_log WHERE store_id=? ORDER BY id',[storeId]),
    movements:await rows('SELECT id,inventory_item_id,movement_type,quantity,reference_type,reference_id FROM inventory_movements WHERE store_id=? ORDER BY id',[storeId]),
    ledger:await rows('SELECT id,inventory_identity,posting_id,signed_delta,physical_delta,ownership_delta,reservation_delta,unit_cost_dinar,valuation_delta_dinar,source_type,source_document,snapshot_json FROM xm_inventory_ledger WHERE store_id=? ORDER BY id',[storeId]),
    receipts:await rows('SELECT id,operation_type,request_id,result_json FROM xm_operation_receipts WHERE store_id=? ORDER BY id',[storeId]),
    cash:await rows('SELECT id FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeId]),
    journal:await rows('SELECT id FROM journal_entries WHERE store_id=? ORDER BY id',[storeId]),
  });
  const itemState=async(storeId:string,id:string)=>{
    const r=await rows('SELECT id,quantity,reserved_quantity,status FROM inventory WHERE store_id=? AND id=?',[storeId,id]);
    assert.equal(r.length,1);assert.ok(r[0].reserved_quantity>=0 && r[0].reserved_quantity<=r[0].quantity);return r[0];
  };
  const race=async(label:string,tasks:Array<()=>Promise<any>>)=>{
    const original=pool.getConnection,threads:number[]=[];
    let release!:()=>void;const gate=new Promise<void>(r=>release=r);
    const timeout=setTimeout(release,6000);
    pool.getConnection=async()=>{const c=await original.call(pool);if(threads.length<2){threads.push(c.threadId);if(threads.length===2)release();await gate;if(threads.length<2){c.release();throw Error('Independent transaction overlap missing');}}return c;};
    let results:any[];
    try{results=await Promise.allSettled(tasks.map(f=>f()));}finally{pool.getConnection=original;clearTimeout(timeout);}
    assert.equal(new Set(threads).size,2);assert.ok(threads.every(t=>t>0&&t!==conn.threadId));
    evidence.races.push({label,threads,observer:conn.threadId,outcomes:results.map(r=>r.status==='fulfilled'?{status:r.status}:{status:r.status,code:r.reason.code})});
    return results;
  };
  const fault=async(label:string,storeId:string,table:string,run:()=>Promise<any>)=>{
    const before=await snapshot(storeId),original=pool.getConnection,restores:Array<()=>void>=[];let code='';
    pool.getConnection=async()=>{const c=await original.call(pool),query=c.query;
      c.query=async function(...args:any[]){const text=String(args[0]?.sql??args[0]);
        if(!code&&new RegExp('^insert into `'+table+'`','i').test(text)){
          try{await query.call(c,'SELECT reserve_injected_missing_column FROM inventory LIMIT 0');}catch(e:any){code=e.code;throw e;}
        }
        return query.apply(c,args);
      };
      restores.push(()=>{c.query=query;});return c;
    };
    try{await assert.rejects(run());}finally{pool.getConnection=original;restores.forEach(f=>f());}
    assert.equal(code,'ER_BAD_FIELD_ERROR');assert.deepEqual(await snapshot(storeId),before);
    evidence.failures.push({label,table,code,unchanged:true});
  };
  const assertReward=async(storeId:string,inventoryId:string,type:string,source:string)=>{
    const moves=await rows('SELECT * FROM inventory_movements WHERE store_id=? AND inventory_item_id=? AND reference_type=?',[storeId,inventoryId,type]);
    const ledger=await rows('SELECT * FROM xm_inventory_ledger WHERE store_id=? AND inventory_identity=? AND source_type=?',[storeId,'inventory:'+inventoryId,type]);
    assert.equal(moves.length,1);assert.equal(ledger.length,1);
    assert.equal(moves[0].movement_type,'out');assert.equal(moves[0].quantity,1);assert.equal(moves[0].reference_id,source);
    assert.equal(ledger[0].posting_id,moves[0].id);assert.equal(ledger[0].signed_delta,-1);assert.equal(ledger[0].physical_delta,-1);assert.equal(ledger[0].ownership_delta,-1);assert.equal(ledger[0].reservation_delta,0);
    assert.equal(ledger[0].unit_cost_dinar,1000);assert.equal(Number(ledger[0].valuation_delta_dinar),-1000);assert.equal(ledger[0].source_document,source);
    assert.equal(JSON.parse(ledger[0].snapshot_json).inventoryId,inventoryId);
  };

  for (const storeId of [storeA,storeB]) {
    const a=apis.get(storeId);
    // A last unit must go to either one repair or one reward, never both.
    const last=await stock(storeId,'last-unit'),r=await repair(storeId,last),f=await raffle(storeId,last);
    const outcomes=await race(storeId+' last unit maintenance vs raffle',[r.run,f.run]);
    assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
    const state=await itemState(storeId,last);
    if(outcomes[0].status==='fulfilled'){
      assert.equal(state.quantity,1);assert.equal(state.reserved_quantity,1);
      const before=await snapshot(storeId);await assert.rejects(f.run(),{code:'CONFLICT'});assert.deepEqual(await snapshot(storeId),before);
    }else{
      assert.equal(state.quantity,0);assert.equal(state.reserved_quantity,0);assert.equal(state.status,'sold');
      await assertReward(storeId,last,'raffle_reward',String(f.id));
    }
    const reverseLast=await stock(storeId,'reward-first'),reverseRepair=await repair(storeId,reverseLast),reverseDraw=await raffle(storeId,reverseLast);
    const reverse=await race(storeId+' last unit raffle first vs maintenance',[reverseDraw.run,reverseRepair.run]);
    assert.equal(reverse.filter(x=>x.status==='fulfilled').length,1);
    const reverseState=await itemState(storeId,reverseLast);
    if(reverse[0].status==='fulfilled'){
      assert.equal(reverseState.quantity,0);assert.equal(reverseState.reserved_quantity,0);
      await assertReward(storeId,reverseLast,'raffle_reward',String(reverseDraw.id));
    }else{
      assert.equal(reverseState.quantity,1);assert.equal(reverseState.reserved_quantity,1);
    }
    // A reservation and reward can both commit only if there are two units.
    const shared=await stock(storeId,'shared-two',2),owned=await repair(storeId,shared),draw=await raffle(storeId,shared);
    const two=await race(storeId+' two units maintenance vs raffle',[owned.run,draw.run]);
    assert.ok(two.every(x=>x.status==='fulfilled'));
    const sharedState=await itemState(storeId,shared);assert.equal(sharedState.quantity,1);assert.equal(sharedState.reserved_quantity,1);
    await assertReward(storeId,shared,'raffle_reward',String(draw.id));
    const committed=await snapshot(storeId);await draw.run();assert.deepEqual(await snapshot(storeId),committed);
    const otherDraw=await raffleSetupWithoutLink(storeId,shared);
    const reservedBefore=await snapshot(storeId);await assert.rejects(otherDraw.run(),{code:'CONFLICT'});assert.deepEqual(await snapshot(storeId),reservedBefore);
    // Two repairs compete for one part; no double reservation.
    const single=await stock(storeId,'two-repairs'),one=await repair(storeId,single),second=await repair(storeId,single);
    const reservations=await race(storeId+' two repairs one unit',[one.run,second.run]);
    assert.equal(reservations.filter(x=>x.status==='fulfilled').length,1);
    assert.equal((await itemState(storeId,single)).reserved_quantity,1);
    // Consume this repair's reservation while the raffle cannot use it.
    const completeInput={id:owned.id,requestId:key(),laborCost:0,chargeAmount:2000,completedDate:date,parts:[{inventoryId:shared,quantity:1}]};
    await a.m.complete(completeInput);
    const consumed=await itemState(storeId,shared);assert.equal(consumed.quantity,0);assert.equal(consumed.reserved_quantity,0);
    const issued=await a.m.partRequestList({id:owned.id});assert.equal(issued.length,1);assert.equal(issued[0].status,'issued');
    const completed=await snapshot(storeId);await a.m.complete(completeInput);assert.deepEqual(await snapshot(storeId),completed);
    const physicalMoves=await rows('SELECT movement_type,quantity FROM inventory_movements WHERE store_id=? AND inventory_item_id=?',[storeId,shared]);
    assert.equal(2+physicalMoves.reduce((n:number,m:any)=>n+(m.movement_type==='out'?-1:1)*m.quantity,0),0);

    // Both wheel consumers compete with a real maintenance reservation.
    for(const path of ['private','public'] as const){
      const id=await stock(storeId,'wheel-'+path,2),reservation=await repair(storeId,id),spin=await wheel(storeId,id);
      const attempts=await race(storeId+' '+path+' wheel vs reservation',[reservation.run,spin[path]]);
      assert.ok(attempts.every(x=>x.status==='fulfilled'));
      const now=await itemState(storeId,id);assert.equal(now.quantity,1);assert.equal(now.reserved_quantity,1);
      const type=path==='private'?'wheel_reward':'public_game_reward';
      const spinRows=await rows('SELECT id,invoice_id FROM spin_log WHERE store_id=? ORDER BY id DESC LIMIT 1',[storeId]);
      await assertReward(storeId,id,type,path==='private'?spin.id:String(spinRows[0].id));
      const baseline=await snapshot(storeId);
      if(path==='private')assert.deepEqual(await spin.private(),attempts[1].value);
      else await assert.rejects(spin.public(),{code:'CONFLICT'});
      assert.deepEqual(await snapshot(storeId),baseline);
    }
    // The ledger and legacy movement are both part of the same stock/winner transaction.
    for(const table of ['inventory_movements','xm_inventory_ledger']){
      const id=await stock(storeId,'raffle-fault-'+table),draw=await raffle(storeId,id);
      await fault(storeId+' raffle '+table,storeId,table,draw.run);
      await draw.run();await assertReward(storeId,id,'raffle_reward',String(draw.id));
      const baseline=await snapshot(storeId);await draw.run();assert.deepEqual(await snapshot(storeId),baseline);
    }
    for(const path of ['private','public'] as const){
      const id=await stock(storeId,'wheel-fault-'+path),spin=await wheel(storeId,id);
      await fault(storeId+' '+path+' wheel ledger',storeId,'xm_inventory_ledger',spin[path]);
      await spin[path]();
      const spinRows=await rows('SELECT id FROM spin_log WHERE store_id=? ORDER BY id DESC LIMIT 1',[storeId]);
      await assertReward(storeId,id,path==='private'?'wheel_reward':'public_game_reward',path==='private'?spin.id:String(spinRows[0].id));
    }
    // Serialized reward preserves the identity row but has zero physical stock.
    const phoneId=await stock(storeId,'serialized-phone',1,{productType:'phone',imei:prefix(key()).slice(0,50)}),phoneDraw=await raffle(storeId,phoneId);
    const duplicate=await race(storeId+' duplicate serialized raffle',[
      phoneDraw.run,()=>a.l.raffles.draw({raffleId:phoneDraw.id,requestId:key()}),
    ]);
    assert.ok(duplicate.every(x=>x.status==='fulfilled'));
    const phone=await itemState(storeId,phoneId);assert.equal(phone.quantity,1);assert.equal(phone.status,'sold');assert.equal(phone.reserved_quantity,0);
    await assertReward(storeId,phoneId,'raffle_reward',String(phoneDraw.id));
    const phoneLedger=await rows('SELECT tracking_type,quantity_before,quantity_after FROM xm_inventory_ledger WHERE store_id=? AND inventory_identity=?',[storeId,'inventory:'+phoneId]);
    assert.deepEqual(phoneLedger,[{tracking_type:'serialized',quantity_before:1,quantity_after:0}]);
    const rewardFirstPart=await stock(storeId,'reward-committed-first'),rewardFirstRepair=await repair(storeId,rewardFirstPart),rewardFirstDraw=await raffle(storeId,rewardFirstPart);
    await rewardFirstDraw.run();await assertReward(storeId,rewardFirstPart,'raffle_reward',String(rewardFirstDraw.id));
    const rewardFirstBaseline=await snapshot(storeId);await assert.rejects(rewardFirstRepair.run(),{code:'BAD_REQUEST'});assert.deepEqual(await snapshot(storeId),rewardFirstBaseline);
    const faultPart=await stock(storeId,'failed-reservation'),faultRepair=await repair(storeId,faultPart);
    await fault(storeId+' reservation request posting',storeId,'maintenance_part_requests',faultRepair.run);
    await faultRepair.run();assert.equal((await itemState(storeId,faultPart)).reserved_quantity,1);
    // Cancelling one valid special-order reservation preserves another repair's unit.
    const releasePart=await stock(storeId,'release-two',2,{reservedQuantity:2}),releaseRepair=prefix('release-repair-'+key()),releaseRequest=prefix('release-request-'+key());
    await add(s.externalMaintenance,[{id:releaseRepair,storeId,customerName:prefix('customer'),deviceModel:prefix('device'),receivedDate:date,status:'waiting_for_parts'}]);
    await add(s.maintenancePartRequests,[{id:releaseRequest,storeId,externalMaintenanceId:releaseRepair,inventoryId:releasePart,requestType:'special_order',status:'received',description:prefix('reserved part'),quantity:1}]);
    await a.m.updatePartRequest({id:releaseRepair,requestId:releaseRequest,status:'cancelled',reason:prefix('customer cancelled')});
    const released=await itemState(storeId,releasePart);assert.equal(released.quantity,2);assert.equal(released.reserved_quantity,1);
    const releasedBaseline=await snapshot(storeId);await assert.rejects(a.m.updatePartRequest({id:releaseRepair,requestId:releaseRequest,status:'cancelled',reason:prefix('customer cancelled')}),{code:'CONFLICT'});assert.deepEqual(await snapshot(storeId),releasedBaseline);
    // Status validation is enforced in both estimate approval and special-order receipt.
    for(const extra of [{status:'sold'},{status:'in_maintenance'},{itemStatus:'needs_maintenance'}]){
      const id=await stock(storeId,'unavailable',1,extra),bad=await repair(storeId,id),before=await snapshot(storeId);
      await assert.rejects(bad.run(),{code:'BAD_REQUEST'});assert.deepEqual(await snapshot(storeId),before);
    }
    const requestRepair=prefix('special-repair-'+key()),requestId=prefix('special-request-'+key()),unavailable=await stock(storeId,'special-sold',1,{status:'sold'});
    await add(s.externalMaintenance,[{id:requestRepair,storeId,customerName:prefix('customer'),deviceModel:prefix('device'),receivedDate:date,status:'waiting_for_parts'}]);
    await add(s.maintenancePartRequests,[{id:requestId,storeId,externalMaintenanceId:requestRepair,requestType:'special_order',status:'ordered',description:prefix('special part'),quantity:1}]);
    const beforeReceipt=await snapshot(storeId);
    await assert.rejects(a.m.updatePartRequest({id:requestRepair,requestId,status:'received',inventoryId:unavailable}),{code:'BAD_REQUEST'});assert.deepEqual(await snapshot(storeId),beforeReceipt);
    // An inconsistent release must fail atomically, not reset the shelf reservation.
    const mismatchStock=await stock(storeId,'mismatch'),mismatchRepair=prefix('mismatch-repair-'+key()),mismatchRequest=prefix('mismatch-request-'+key());
    await add(s.externalMaintenance,[{id:mismatchRepair,storeId,customerName:prefix('customer'),deviceModel:prefix('device'),receivedDate:date,status:'waiting_for_parts'}]);
    await add(s.maintenancePartRequests,[{id:mismatchRequest,storeId,externalMaintenanceId:mismatchRepair,inventoryId:mismatchStock,requestType:'special_order',status:'received',description:prefix('inconsistent reservation fixture'),quantity:1}]);
    const beforeRelease=await snapshot(storeId);await assert.rejects(a.m.updatePartRequest({id:mismatchRepair,requestId:mismatchRequest,status:'cancelled',reason:prefix('cancel mismatch')}),{code:'CONFLICT'});assert.deepEqual(await snapshot(storeId),beforeRelease);
    const mismatchCompletion=prefix('mismatch-completion-'+key()),mismatchCompletionRequest=prefix('mismatch-completion-request-'+key());
    await add(s.externalMaintenance,[{id:mismatchCompletion,storeId,customerName:prefix('customer'),deviceModel:prefix('device'),receivedDate:date,status:'in_progress'}]);
    await add(s.maintenancePartRequests,[{id:mismatchCompletionRequest,storeId,externalMaintenanceId:mismatchCompletion,inventoryId:mismatchStock,requestType:'inventory',status:'reserved',description:prefix('missing reservation fixture'),quantity:1}]);
    await add(s.warrantyClaims,[{id:prefix('warranty-claim-'+key()),storeId,warrantyId:prefix('warranty-'+key()),claimNumber:prefix(key()).slice(0,30),claimDate:date,problemDescription:prefix('warranty test'),problemCategory:prefix('test'),decision:'approved',maintenanceId:mismatchCompletion}]);
    const beforeMismatchCompletion=await snapshot(storeId);await assert.rejects(a.m.complete({id:mismatchCompletion,requestId:key(),laborCost:0,chargeAmount:0,completedDate:date,parts:[{inventoryId:mismatchStock,quantity:1}]}),{code:'CONFLICT'});assert.deepEqual(await snapshot(storeId),beforeMismatchCompletion);
    const final=await snapshot(storeId);
    assert.equal(final.cash.length,0);assert.equal(final.journal.length,0);
    const rewards=final.ledger.filter((l:any)=>['raffle_reward','wheel_reward','public_game_reward'].includes(l.source_type));
    for(const reward of rewards){
      const item=JSON.parse(reward.snapshot_json),inventoryRow=final.inventory.find((i:any)=>i.id===item.inventoryId);assert.ok(inventoryRow);
      const allMoves=final.movements.filter((m:any)=>m.inventory_item_id===item.inventoryId);
      const opening=openings.get(item.inventoryId);assert.notEqual(opening,undefined);
      const physical=inventoryRow.status==='sold'?0:inventoryRow.quantity;
      assert.equal(opening!+allMoves.reduce((n:number,m:any)=>n+(m.movement_type==='out'?-m.quantity:m.quantity),0),physical);
    }
    evidence.cases.push({storeId,lastUnit:state,reverseLastUnit:reverseState,sharedUnitAfterConsumption:consumed,serializedPhone:phone,validRelease:released,rewardPostings:rewards.length,rewardSignedDelta:rewards.reduce((n:number,l:any)=>n+l.signed_delta,0),rewardValueDelta:rewards.reduce((n:number,l:any)=>n+Number(l.valuation_delta_dinar),0),rewardLedger:rewards,rewardMovements:final.movements.filter((m:any)=>['raffle_reward','wheel_reward','public_game_reward'].includes(m.reference_type)),replay:rewards.map((l:any)=>{const id=JSON.parse(l.snapshot_json).inventoryId;const current=final.inventory.find((i:any)=>i.id===id);return {inventoryId:id,opening:openings.get(id),rawQuantity:current.quantity,physicalQuantity:current.status==='sold'?0:current.quantity,reservedQuantity:current.reserved_quantity};}),cashEffects:0,journalEffects:0,verified:true});
  }
  async function raffleSetupWithoutLink(storeId:string,inventoryId:string){
    const a=apis.get(storeId),title=prefix('blocked-draw-'+key());await a.l.raffles.create({title,inventoryId});
    const r=(await a.l.raffles.list()).find((x:any)=>x.title===title);assert.ok(r);
    return {run:()=>a.l.raffles.draw({raffleId:r.id,requestId:key()})};
  }
  // Foreign-store reads and writes cannot consume or alter the first store's part.
  const first=await stock(storeA,'tenant-boundary'),foreignRaffle=await raffle(storeA,first),firstRepair=await repair(storeA,first);
  const beforeA=await snapshot(storeA),beforeB=await snapshot(storeB),b=apis.get(storeB);
  await assert.rejects(b.l.raffles.draw({raffleId:foreignRaffle.id,requestId:key()}),{code:'NOT_FOUND'});
  await assert.rejects(b.l.raffles.create({title:prefix('foreign'),inventoryId:first}),{code:'NOT_FOUND'});
  await assert.rejects(b.m.decideEstimate(firstRepair.input),{code:'NOT_FOUND'});
  assert.deepEqual(await snapshot(storeA),beforeA);assert.deepEqual(await snapshot(storeB),beforeB);
  evidence.isolation={verified:true,foreignAttempts:3};
  evidence.verified=true;
  evidence.limitations.push('No browser or native desktop was exercised; evidence covers actual server workflows and isolated MySQL only.');
  return evidence;
}
