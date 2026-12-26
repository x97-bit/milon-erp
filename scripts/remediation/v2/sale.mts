import assert from 'node:assert/strict';

export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any) {
  const {salesRouter}=await import('../../../server/salesRouter.ts');
  const {returnsRouter}=await import('../../../server/returnsRouter.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {debtRouter}=await import('../../../server/debtRouter.ts');
  const {installmentsInlineRouter}=await import('../../../server/installmentsInlineRouter.ts');
  const {clearPermissionsCache}=await import('../../../server/permissionMiddleware.ts');
  const sale=salesRouter.createCaller(ctx(storeA)), ret=returnsRouter.createCaller(ctx(storeA)), cash=cashRegisterRouter.createCaller(ctx(storeA));
  const bSale=salesRouter.createCaller(ctx(storeB)), bRet=returnsRouter.createCaller(ctx(storeB)), bCash=cashRegisterRouter.createCaller(ctx(storeB));
  const evidence:any={issues:['XM-05-01','XM-05-05'],method:'actual tRPC callers + isolated MySQL 8 + independent observer connection',checks:[],limitations:['DOM tests are synthetic; no native Electron restart or real browser execution in this module','Anonymous legacy requests cannot guarantee deduplication; accepted only in legacy workflow mode','Legacy completed returns without posting evidence are intentionally refused']};
  const check=(name:string,details:any={})=>{evidence.checks.push({name,verified:true,...details});console.log('SALE PASS',name)};
  const originalFlag=process.env.MILON_CUSTOMER_WORKFLOW_ENABLED;
  const flag=(v:string)=>{process.env.MILON_CUSTOMER_WORKFLOW_ENABLED=v};
  const stockId=storeA+'-qty', phoneId=storeA+'-phone';
  const stock=(id:string,storeId:string,quantity=20,productType='accessory',imei:string|null=null)=>({id,storeId,productType,name:storeA+' synthetic '+id,quantity,reservedQuantity:0,purchaseCurrency:'IQD',purchasePriceDinar:50000,totalCostDinar:50000,salePriceDinar:100000,status:'in_stock',itemStatus:'ready',purchaseDate:date,...(imei?{imei}:{})});
  const item=(inventoryId=stockId,quantity=1,productType='accessory',imei?:string)=>({inventoryId,name:storeA+' item',productType,quantity,priceDinar:100000,priceUSD:0,...(imei?{imei}:{})});
  const base=(changes:any={})=>({requestId:key(),sellerName:storeA+' owner',customerName:storeA+' customer',saleDate:date,saleType:'cash',paymentMethod:'cash',items:[item()],...changes});
  const observed=async(storeId=storeA)=>({
    sales:await rows('SELECT id,status,totalPriceDinar,linked_debt_id,linked_installment_id FROM sales WHERE store_id=? ORDER BY id',[storeId]),
    items:await rows('SELECT id,sale_id,inventory_id,quantity,returned_quantity,status,purchase_cost_dinar FROM sale_items WHERE store_id=? ORDER BY id',[storeId]),
    inventory:await rows('SELECT id,quantity,reserved_quantity,status,sold_to_sale_id,imei,total_cost_dinar,purchase_price_dinar FROM inventory WHERE store_id=? ORDER BY id',[storeId]),
    cash:await rows('SELECT id,reference_id,reference_type,transaction_type,direction,amount_iqd FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeId]),
    journal:await rows('SELECT id,reference_id,entry_type,debit_amount_iqd,credit_amount_iqd FROM journal_entries WHERE store_id=? ORDER BY id',[storeId]),
    movements:await rows('SELECT id,inventory_item_id,movement_type,quantity,reference_id,reference_type FROM inventory_movements WHERE store_id=? ORDER BY id',[storeId]),
    returns:await rows('SELECT id,saleId,saleItemId,status,quantity,refundAmountDinar FROM `returns` WHERE store_id=? ORDER BY id',[storeId]),
    postings:await rows('SELECT return_id,reversal_id,reversal_date,reversal_reason FROM xm_return_postings WHERE store_id=? ORDER BY return_id',[storeId]),
  });
  const connections=async(tasks:Array<()=>Promise<any>>)=>{
    const get=pool.getConnection,ids:number[]=[];let go!:()=>void;const barrier=new Promise<void>(r=>go=r);const timeout=setTimeout(go,7000);
    pool.getConnection=async()=>{const cn=await get.call(pool);if(ids.length<tasks.length){ids.push(cn.threadId);if(ids.length===tasks.length)go();await barrier;if(ids.length<tasks.length){cn.release();throw Error('No concurrent overlap')}}return cn};
    try {const result=await Promise.allSettled(tasks.map(f=>f()));assert.equal(new Set(ids).size,tasks.length);assert.ok(ids.every(x=>x>0&&x!==conn.threadId));return {result,ids};}
    finally{pool.getConnection=get;clearTimeout(timeout)}
  };
  const fault=async(target:RegExp,afterCommit:boolean,fn:()=>Promise<any>)=>{
    const get=pool.getConnection,restore:Array<()=>void>=[];let hit=false;
    pool.getConnection=async()=>{const cn=await get.call(pool),q=cn.query;cn.query=async function(...args:any[]){const text=String(args[0]?.sql??args[0]);if(!hit&&target.test(text)){hit=true;if(afterCommit)await q.apply(cn,args);throw Object.assign(Error(afterCommit?'Synthetic lost COMMIT response':'Synthetic pre-COMMIT failure'),{code:afterCommit?'ECONNRESET':'V2_POSTING_FAILURE'})}return q.apply(cn,args)};restore.push(()=>cn.query=q);return cn};
    try {await assert.rejects(fn());assert.ok(hit,'Fault must reach actual SQL');}
    finally{pool.getConnection=get;restore.forEach(f=>f())}
  };
  try {
    flag('0');
    await cash.openSession({requestId:key(),openingBalanceIQD:0});await bCash.openSession({requestId:key(),openingBalanceIQD:0});
    await add(s.inventory,[stock(stockId,storeA),stock(phoneId,storeA,1,'phone',storeA+'-imei'),stock(storeA+'-bqty',storeB,20)]);
    assert.equal((await sale.creationCompatibility()).legacyWithoutRequestId,'accepted_unprotected');
    const request=base();const race=await connections([()=>sale.create(request),()=>sale.create(request)]);
    assert.ok(race.result.every((r:any)=>r.status==='fulfilled'));const won=race.result[0].value;assert.equal(race.result[1].value.id,won.id);
    let state=await observed();assert.equal(state.sales.length,1);assert.equal(state.items.length,1);assert.equal(state.inventory.find((r:any)=>r.id===stockId).quantity,19);assert.equal(state.cash.length,1);assert.equal(state.cash[0].amount_iqd,100000);assert.equal(state.journal.filter((r:any)=>r.entry_type==='sale').length,1);assert.equal(state.movements.length,1);
    check('same UUID / independent concurrent database connections: one invoice, one stock-out and one cash receipt',{threads:race.ids,observer:conn.threadId,invoice:won.id,cash:100000,quantity:19});
    const before=await observed();await assert.rejects(sale.create({...request,customerName:storeA+' changed'}),(e:any)=>e.code==='CONFLICT');assert.deepEqual(await observed(),before);
    assert.equal((await bSale.receiptStatus(request)).state,'unknown');
    await sale.create({...request,requestId:key()});assert.equal((await observed()).sales.length,2);
    const {requestId:_,...anonymous}=base();assert.equal((await sale.create(anonymous)).duplicatePrevention,'not_guaranteed');await sale.create(anonymous);assert.equal((await observed()).sales.length,4);
    check('different operation UUIDs and anonymous legacy requests remain legitimate independent identical sales; changed keyed intent rejected',{invoices:4});
    const failRequest=base();const pre=await observed();await fault(/^insert into `journal_entries`/i,false,()=>sale.create(failRequest));assert.deepEqual(await observed(),pre);assert.equal((await sale.receiptStatus(failRequest)).state,'unknown');await sale.create(failRequest);
    check('SQL journal failure before COMMIT leaves no partial financial/inventory effects; same key retries');
    const lost=base();const preLost=await observed();await fault(/^commit$/i,true,()=>sale.create(lost));const committed=await observed();assert.equal(committed.sales.length,preLost.sales.length+1);assert.equal(committed.cash.length,preLost.cash.length+1);assert.equal(committed.movements.length,preLost.movements.length+1);
    const receipt=await sale.receiptStatus(lost);assert.equal(receipt.state,'committed');
    await conn.query('UPDATE cash_register_sessions SET status=? WHERE store_id=?',['closed',storeA]);
    await conn.query('UPDATE inventory SET reserved_quantity=quantity WHERE id=? AND store_id=?',[stockId,storeA]);
    assert.equal((await sale.create(lost)).id,receipt.result!.id);assert.deepEqual(await observed(),{...committed,inventory:(await observed()).inventory});
    await add(s.userPermissions,[{id:storeA+'-perm',userId:ctx(storeA).user.userId,salesAdd:true,salesView:false}]);
    const demoted=ctx(storeA);demoted.user.role='user';const recovered=salesRouter.createCaller(demoted);assert.equal((await recovered.receiptStatus(lost)).state,'committed');assert.equal((await recovered.create(lost)).id,receipt.result!.id);
    await conn.query('UPDATE user_permissions SET sales_add=? WHERE user_id=?',[false,demoted.user.userId]);clearPermissionsCache(demoted.user.userId);await assert.rejects(recovered.receiptStatus(lost),(e:any)=>e.code==='FORBIDDEN');await assert.rejects(recovered.create(lost),(e:any)=>e.code==='FORBIDDEN');
    await conn.query('UPDATE cash_register_sessions SET status=? WHERE store_id=?',['open',storeA]);await conn.query('UPDATE inventory SET reserved_quantity=0 WHERE id=? AND store_id=?',[stockId,storeA]);clearPermissionsCache();
    check('actual lost COMMIT response recovered from independent observer; closed till/reserved stock/changed role cause no second effects; revoked permission denied',{invoice:receipt.result!.id});
    flag('1');assert.equal((await sale.creationCompatibility()).legacyWithoutRequestId,'upgrade_required');await assert.rejects(sale.create(anonymous),(e:any)=>e.code==='BAD_REQUEST');
    const modern=base({guest:true,customerName:''});const firstModern=await sale.create(modern);assert.equal((await sale.create(modern)).id,firstModern.id);flag('0');assert.equal((await sale.create(modern)).id,firstModern.id);
    check('workflow 0/1 transition enforces new identity but recovers a committed guest operation after flag rollback');

    // Real creation, return, reversal and reconciliation in each supported channel.
    const debt=debtRouter.createCaller(ctx(storeA)),inst=installmentsInlineRouter.createCaller(ctx(storeA));
    for(const [label,changes] of [
      ['cash-partial',{saleType:'cash',paymentMethod:'cash',items:[item(stockId,2)]}],
      ['electronic-full',{saleType:'cash',paymentMethod:'electronic',paymentReference:storeA+'-transfer'}],
      ['credit-full',{saleType:'credit'}],
      ['partial-full',{saleType:'partial',paidNow:30000}],
      ['installment-full',{saleType:'installment',installmentMonths:2,installmentDownPayment:20000}],
      ['delivery-full',{saleType:'delivery'}],
    ] as any[]) {
      const input=base({...changes,customerName:storeA+' '+label});
      if(label==='delivery-full'){
        const companyId=storeA+'-carrier';await add(s.deliveryCompanies,[{id:companyId,storeId:storeA,name:storeA+' carrier',isActive:true,pendingBalanceDinar:0,totalDeliveries:0}]);input.deliveryCompanyId=companyId;
      }
      const created=await sale.create(input),detail=await sale.getById(created.id);assert.ok(detail);
      if(label==='credit-full'||label==='partial-full')await debt.recordPayment({requestId:key(),debtId:detail.linkedDebtId!,amount:label==='partial-full'?70000:100000,paymentDate:date,paymentMethod:'transfer'});
      if(label==='installment-full')await inst.addPayment({requestId:key(),installmentId:detail.linkedInstallmentId!,amount:80000,paymentDate:date,paymentMethod:'transfer'});
      const beforeReturn=await observed();
      const beforeAccount=detail.linkedDebtId?await rows('SELECT total_amount,paid_amount,remaining_amount,status FROM debts WHERE id=? AND store_id=?',[detail.linkedDebtId,storeA]):detail.linkedInstallmentId?await rows('SELECT total_price,paid_amount,remaining_amount,status FROM installments WHERE id=? AND store_id=?',[detail.linkedInstallmentId,storeA]):[];
      const beforeCompany=detail.deliveryCompanyId?await rows('SELECT pending_balance_dinar,total_deliveries FROM delivery_companies WHERE id=? AND store_id=?',[detail.deliveryCompanyId,storeA]):[];
      const returned=await ret.create({requestId:key(),saleId:created.id,saleItemId:detail.items[0].id,returnDate:date,quantity:1,refundAmountDinar:100000,reason:storeA+' correction test'});
      const reverse={requestId:key(),id:returned.id,reversalDate:date,reason:storeA+' reverse '+label,confirmRefundRecovered:true as const};
      const replays=await connections([()=>ret.reverse(reverse),()=>ret.reverse({...reverse,requestId:key()})]);assert.ok(replays.result.every((r:any)=>r.status==='fulfilled'));assert.deepEqual(replays.result[0].value,replays.result[1].value);
      const after=await observed();assert.deepEqual(after.inventory,beforeReturn.inventory);assert.deepEqual(after.items,beforeReturn.items);assert.equal(after.returns.find((r:any)=>r.id===returned.id).status,'reversed');assert.equal(after.postings.filter((r:any)=>r.return_id===returned.id&&r.reversal_id).length,1);
      const originalOut=after.cash.filter((r:any)=>r.transaction_type==='return_refund'&&r.reference_id===returned.id).reduce((n:number,r:any)=>n+r.amount_iqd,0);
      const recoveredCash=after.cash.filter((r:any)=>!beforeReturn.cash.some((p:any)=>p.id===r.id)&&r.transaction_type==='return_reversal').reduce((n:number,r:any)=>n+r.amount_iqd,0);
      assert.equal(originalOut,label==='cash-partial'?100000:label==='partial-full'?30000:label==='installment-full'?20000:0);assert.equal(recoveredCash,originalOut);
      const channelJournals=after.journal.filter((r:any)=>!beforeReturn.journal.some((p:any)=>p.id===r.id)&&r.entry_type==='sale_refund');assert.equal(channelJournals.reduce((n:number,r:any)=>n+r.debit_amount_iqd-r.credit_amount_iqd,0),0);
      const returnMoves=after.movements.filter((r:any)=>!beforeReturn.movements.some((p:any)=>p.id===r.id));assert.equal(returnMoves.length,2);assert.equal(returnMoves.reduce((n:number,r:any)=>n+(r.movement_type==='in'?1:-1)*r.quantity,0),0);
      const netCash=(x:any)=>x.cash.reduce((n:number,r:any)=>n+(r.direction==='in'?1:-1)*r.amount_iqd,0);assert.equal(netCash(after),netCash(beforeReturn));
      const correctionJournals=after.journal.filter((r:any)=>r.entry_type==='sale_return'&&(r.reference_id===returned.id||r.reference_id===replays.result[0].value.id));assert.equal(correctionJournals.reduce((n:number,r:any)=>n+r.debit_amount_iqd-r.credit_amount_iqd,0),0);
      if(detail.linkedDebtId)assert.deepEqual(await rows('SELECT total_amount,paid_amount,remaining_amount,status FROM debts WHERE id=? AND store_id=?',[detail.linkedDebtId,storeA]),beforeAccount);
      if(detail.linkedInstallmentId)assert.deepEqual(await rows('SELECT total_price,paid_amount,remaining_amount,status FROM installments WHERE id=? AND store_id=?',[detail.linkedInstallmentId,storeA]),beforeAccount);
      if(detail.deliveryCompanyId)assert.deepEqual(await rows('SELECT pending_balance_dinar,total_deliveries FROM delivery_companies WHERE id=? AND store_id=?',[detail.deliveryCompanyId,storeA]),beforeCompany);
      const final=await observed();assert.deepEqual(await ret.reverse(reverse),replays.result[0].value);assert.deepEqual(await observed(),final);await assert.rejects(ret.updateStatus({id:returned.id,status:'completed'}),(e:any)=>e.code==='BAD_REQUEST');await assert.rejects(ret.delete(returned.id),(e:any)=>e.code==='BAD_REQUEST');assert.deepEqual(await observed(),final);
      check('return reversal '+label+' reconciles stock, cash, source charge and channel exactly once',{saleId:created.id,returnId:returned.id,threads:replays.ids,originalCashRefund:originalOut});
    }
    // Serialized phone + warranty: later sale must not steal its new owner.
    const phoneInput=base({items:[item(phoneId,1,'phone',storeA+'-imei')],warrantyDays:30});const phoneSale=await sale.create(phoneInput),phone=await sale.getById(phoneSale.id);assert.ok(phone);
    const warranties=await rows('SELECT id,status FROM warranties WHERE store_id=? AND sale_id=?',[storeA,phoneSale.id]);assert.equal(warranties.length,1);assert.equal(warranties[0].status,'active');
    const phoneReturn=await ret.create({requestId:key(),saleId:phoneSale.id,saleItemId:phone.items[0].id,returnDate:date,quantity:1,refundAmountDinar:100000});assert.equal((await rows('SELECT status FROM warranties WHERE id=?',[warranties[0].id]))[0].status,'voided');
    const reversePhone={requestId:key(),id:phoneReturn.id,reversalDate:date,reason:storeA+' phone recovery',confirmRefundRecovered:true as const};
    const phoneBefore=await observed();await fault(/^insert into `journal_entries`/i,false,()=>ret.reverse(reversePhone));assert.deepEqual(await observed(),phoneBefore);
    const duplicateId=storeA+'-reappeared-imei';await add(s.inventory,[stock(duplicateId,storeA,1,'phone',storeA+'-imei')]);const duplicateState=await observed();await assert.rejects(ret.reverse(reversePhone),(e:any)=>e.code==='CONFLICT');assert.deepEqual(await observed(),duplicateState);await conn.query('UPDATE inventory SET status=? WHERE id=? AND store_id=?',['sold',duplicateId,storeA]);
    await ret.reverse(reversePhone);const restored=(await observed()).inventory.find((r:any)=>r.id===phoneId);assert.equal(restored.status,'sold');assert.equal(restored.sold_to_sale_id,phoneSale.id);assert.equal((await rows('SELECT status FROM warranties WHERE id=?',[warranties[0].id]))[0].status,'active');
    check('serialized return restores same IMEI owner and only return-voided warranty; reappeared IMEI and actual SQL failure leave all reversal effects unchanged');
    const secondReturn=await ret.create({requestId:key(),saleId:phoneSale.id,saleItemId:phone.items[0].id,returnDate:date,quantity:1,refundAmountDinar:100000});await sale.create({...phoneInput,requestId:key(),customerName:storeA+' later buyer'});
    const resaleState=await observed();await assert.rejects(ret.reverse({...reversePhone,id:secondReturn.id,requestId:key()}),(e:any)=>e.code==='CONFLICT');assert.deepEqual(await observed(),resaleState);
    check('later resold serialized stock blocks reversal without changing new owner, warranty, cash or journal');
    // Quantity available in B, but financial period closes after original return.
    const bs=await bSale.create(base({items:[item(storeA+'-bqty')],customerName:storeA+' B buyer'})),bd=await bSale.getById(bs.id);assert.ok(bd);const br=await bRet.create({requestId:key(),saleId:bs.id,saleItemId:bd.items[0].id,returnDate:date,quantity:1,refundAmountDinar:100000});
    await add(s.accountingPeriods,[{id:storeA+'-period',storeId:storeB,periodStart:date,periodEnd:date,status:'closed'}]);const closed=await observed(storeB);
    await assert.rejects(bRet.reverse({requestId:key(),id:br.id,reversalDate:date,reason:storeA+' closed reversal',confirmRefundRecovered:true}),(e:any)=>e.code==='CONFLICT');assert.deepEqual(await observed(storeB),closed);
    await assert.rejects(ret.reverse({requestId:key(),id:br.id,reversalDate:date,reason:storeA+' foreign reversal',confirmRefundRecovered:true}),(e:any)=>e.code==='NOT_FOUND');assert.deepEqual(await observed(storeB),closed);
    check('closed financial period and foreign-store source refuse reversal atomically on actual MySQL');
    const final=await observed();evidence.final={invoices:final.sales.length,returns:final.returns.length,reversals:final.postings.filter((x:any)=>x.reversal_id).length,cashNet:final.cash.reduce((n:number,r:any)=>n+(r.direction==='in'?1:-1)*r.amount_iqd,0),stockQuantity:final.inventory.find((r:any)=>r.id===stockId).quantity};
    evidence.verified=true;return evidence;
  } finally {if(originalFlag===undefined)delete process.env.MILON_CUSTOMER_WORKFLOW_ENABLED;else process.env.MILON_CUSTOMER_WORKFLOW_ENABLED=originalFlag;clearPermissionsCache();}
}
