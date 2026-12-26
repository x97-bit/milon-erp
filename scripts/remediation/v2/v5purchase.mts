import assert from 'node:assert/strict';

/** Parent-owned restored synthetic SQL harness only. This module does not connect, migrate, delete or deploy. */
export default async function run({s,ctx,storeA,storeB,add,rows,date,key}:any){
  const {v2freightRouter}=await import('../../../server/v2freightRouter.ts');
  const {v2advancesRouter}=await import('../../../server/v2advancesRouter.ts');
  const {v2preturnRouter}=await import('../../../server/v2preturnRouter.ts');
  const {PROPORTIONAL_PRETURN_POLICY:policy}=await import('../../../server/v5preturnPolicy.ts');
  const {suppliersListRouter,supplierPurchasesRouter,supplierPaymentsRouter}=await import('../../../server/supplierRouter.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const grants=process.env.XM_V2_DEVELOPMENT_GRANTS,policies=process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES;
  const checks:string[]=[],check=(name:string)=>{checks.push(name);console.log('PASS v5purchase '+name);};
  const c=ctx(storeA),sup=suppliersListRouter.createCaller(c),purchase=supplierPurchasesRouter.createCaller(c),payments=supplierPaymentsRouter.createCaller(c),cash=cashRegisterRouter.createCaller(c);
  const freight=v2freightRouter.createCaller(c),advance=v2advancesRouter.createCaller(c),returns=v2preturnRouter.createCaller(c);
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['freight','advances','preturn'],[storeB]:['freight','advances','preturn']});
  process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES=JSON.stringify({[storeA]:policy});
  try{
    const session=await cash.activeSession();
    if(!session)await cash.openSession({requestId:key(),openingBalanceIQD:4000000,openingBalanceUSD:0});
    const supplier=await sup.create({name:storeA+'-v5purchase-supplier',preferredCurrency:'IQD'});
    const cashRows=()=>rows('SELECT id,direction,amount_iqd,reference_type,reference_id FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]);
    const balance=async()=>Number((await rows('SELECT balance_iqd FROM suppliers WHERE store_id=? AND id=?',[storeA,supplier.id]))[0].balance_iqd);
    // The existing advance precedes purchase recognition and is applied without paying cash again.
    const fund=await advance.create({approved:true,requestId:key(),supplierId:supplier.id,effectiveDate:date,reason:'سلفة نقدية قائمة قبل شراء الفاتورة',currency:'IQD',amount:'300000',kind:'cash_advance',sourceReference:storeA+'-v5-existing-advance'});
    assert.equal(fund.cashEffect,'-300000');assert.equal(await balance(),0);
    const p=await purchase.create({requestId:key(),supplierId:supplier.id,purchaseDate:date,productType:'accessory',name:storeA+'-v5purchase-10-units',quantity:10,purchaseCurrency:'IQD',priceOriginal:200000,destination:'inventory',payment:{method:'credit'}});
    assert.equal(await balance(),2000000);
    const original=await rows('SELECT * FROM supplier_purchases WHERE store_id=? AND id=?',[storeA,p.id]);
    const carrierId=storeA+'-v5purchase-carrier';
    const offer={optIn:true as const,supplierId:supplier.id,sourceRef:storeA+'-v5purchase-landed-cost',effectiveDate:date,currency:'IQD' as const,reason:'خصم مورد وشحن مستقل مثبتان دون افتراض استرداد',lines:[{purchaseId:p.id}],components:[
      {id:'v5-discount',kind:'supplier-discount',amount:'50000',treatment:'capitalize',payeeKind:'supplier',partyId:supplier.id,partyName:supplier.name??'مورد اصطناعي',evidenceRef:storeA+'-v5-discount-note',basis:'value'},
      {id:'v5-freight',kind:'shipping',amount:'100000',treatment:'capitalize',payeeKind:'third-party',partyId:carrierId,partyName:'ناقل اصطناعي مستقل',evidenceRef:storeA+'-v5-freight-invoice',basis:'value'},
    ]};
    const preview=await freight.preview(offer as any);assert.equal(preview.lines[0].acquisitionUnits,'2050000');assert.equal(preview.lines[0].snapshot.afterIQD,205000);
    const freightInput={...offer,requestId:key(),expectedSnapshot:preview.snapshot},cost=await freight.post(freightInput as any);
    assert.deepEqual(await freight.post(freightInput as any),cost);assert.equal(await balance(),1950000);
    const liabilities=()=>freight.liabilities({optIn:true,currency:'IQD',partyId:carrierId});
    assert.equal((await liabilities()).balances[0].amountUnits,'100000');
    check('10 x 200000 gross; discount 50000; freight 100000; inventory 2050000; supplier payable 1950000; unpaid independent freight 100000');
    const beforeAllocate=await cashRows(),a=await advance.statement({supplierId:supplier.id});
    assert.equal(a.reconciliation.IQD,0);assert.equal(a.invoices.find((i:any)=>i.purchaseId===p.id).remaining,'1950000');
    const allocateInput={approved:true as const,requestId:key(),supplierId:supplier.id,fundId:fund.id,effectiveDate:date,reason:'تخصيص السلفة القائمة دون نقد مكرر',targets:[{purchaseId:p.id,amount:'300000',expectedRemaining:'1950000'}]};
    const allocated=await advance.allocate(allocateInput);assert.equal(allocated.cashEffect,'0');assert.deepEqual(await advance.allocate(allocateInput),allocated);assert.deepEqual(await cashRows(),beforeAllocate);assert.equal(await balance(),1650000);
    check('existing advance 300000 allocated once with zero additional cash');
    const reference=storeA+'-v5purchase-payment-500000';
    const payment=await payments.create({requestId:key(),supplierId:supplier.id,paymentDate:date,paymentCurrency:'IQD',amountOriginal:500000,paymentMethod:'cash',reference});
    assert.equal(await balance(),1150000);
    const beforeReconcile=await cashRows();
    await returns.reconcilePayment({optIn:true,policy,requestId:key(),paymentId:payment.id,purchaseId:p.id,amount:'500000',effectiveDate:date,reference,reason:'تخصيص الدفعة الإضافية المثبتة إلى الفاتورة'});
    assert.deepEqual(await cashRows(),beforeReconcile);
    const source=await returns.source({optIn:true,policy,purchaseId:p.id});assert.equal(source.sourceOutstanding,'1150000');assert.equal(source.refundable,'800000');assert.equal(source.originalUnitCost,'195000');assert.equal(source.originalUnitCostIqd,205000);assert.equal(source.paymentReferences.length,2);
    const state=await advance.statement({supplierId:supplier.id});assert.equal(state.reconciliation.IQD,0);assert.equal(state.invoices.find((i:any)=>i.purchaseId===p.id).remaining,'1150000');
    check('additional cash payment 500000; source-linked 800000 settlement; exact remaining payable 1150000; source reconciliation no financial effect');
    const input={optIn:true as const,policy,requestId:key(),purchaseId:p.id,inventoryId:source.inventoryId,expectedSnapshot:source.snapshot,quantity:2,mode:'partial' as const,effectiveDate:date,reducePayable:'390000',refund:'0',futureCredit:'0',supplierReference:storeA+'-v5-return-note',reason:'إرجاع وحدتين مع توزيع تكلفة وصول غير مستردة موثق'};
    const before=await cashRows();
    const strict={...input,policy:'original-cost-v1' as const,requestId:key()};await assert.rejects(returns.create(strict),{code:'CONFLICT'});
    process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES='{}';await assert.rejects(returns.create(input),{code:'FORBIDDEN'});process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES=JSON.stringify({[storeA]:policy});
    await assert.rejects(v2preturnRouter.createCaller(ctx(storeB)).source({optIn:true,policy,purchaseId:p.id}),{code:'NOT_FOUND'});
    const posted=await returns.create(input);assert.deepEqual(await returns.create(input),posted);
    assert.equal(posted.supplierAmount,'390000');assert.equal(posted.inventoryCostIqd,'410000');assert.equal(posted.calculation?.nonRecoverableFreightIqd,'20000');assert.equal(posted.calculation?.remainingInventoryCostIqd,'1640000');assert.equal(posted.calculation?.recoverableThirdPartyFreightIqd,'0');assert.equal(posted.calculation?.freightObligationEffectIqd,'0');assert.equal(await balance(),760000);
    assert.deepEqual(await cashRows(),before);assert.equal((await liabilities()).balances[0].amountUnits,'100000');
    const item=await rows('SELECT quantity,total_cost_dinar FROM inventory WHERE store_id=? AND id=?',[storeA,source.inventoryId]);assert.equal(item[0].quantity,8);assert.equal(item[0].total_cost_dinar,205000);
    const entries=await rows('SELECT account,debit_units,credit_units FROM xm_v2_preturn_entries WHERE store_id=? AND posting_id=? ORDER BY account',[storeA,posted.id]);
    assert.equal(entries.find((e:any)=>e.account==='nonrecoverable_freight').debit_units,'20000');assert.equal(entries.find((e:any)=>e.account==='inventory_original_cost').credit_units,'410000');assert.equal(entries.reduce((n:number,e:any)=>n+Number(e.debit_units)-Number(e.credit_units),0),0);
    check('partial return 2 units: recoverable supplier 390000; acquisition removed 410000; nonrecoverable freight 20000 expensed; remaining inventory 1640000; carrier unchanged');
    process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES='{}';await assert.rejects(returns.reverse({optIn:true,requestId:key(),id:posted.id,effectiveDate:date,reason:'رفض عكس دون سياسة تطوير',physicallyReceived:true}),{code:'FORBIDDEN'});process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES=JSON.stringify({[storeA]:policy});
    const reverseInput={optIn:true as const,requestId:key(),id:posted.id,effectiveDate:date,reason:'استلام فعلي وعكس كامل للأثر المثبت',physicallyReceived:true as const};
    const reversed=await returns.reverse(reverseInput);assert.deepEqual(await returns.reverse(reverseInput),reversed);
    assert.equal(await balance(),1150000);assert.deepEqual(await rows('SELECT quantity,total_cost_dinar FROM inventory WHERE store_id=? AND id=?',[storeA,source.inventoryId]),[{quantity:10,total_cost_dinar:205000}]);assert.equal((await liabilities()).balances[0].amountUnits,'100000');assert.deepEqual(await cashRows(),before);
    assert.deepEqual(await rows('SELECT * FROM supplier_purchases WHERE store_id=? AND id=?',[storeA,p.id]),original);
    const ledger=await rows("SELECT valuation_delta_dinar FROM xm_inventory_ledger WHERE store_id=? AND source_type IN ('preturn','preturn_reversal') ORDER BY id",[storeA]);assert.equal(ledger.reduce((n:number,r:any)=>n+Number(r.valuation_delta_dinar),0),0);
    const final=await advance.statement({supplierId:supplier.id});assert.equal(final.reconciliation.IQD,0);assert.equal(final.invoices.find((i:any)=>i.purchaseId===p.id).remaining,'1150000');
    check('return reversal restores 10 units / 2050000 inventory, 1150000 supplier payable, zero return cash, exact zero net valuation and unchanged carrier obligation');
    return {method:'actual tRPC callers with parent-provided independent synthetic SQL observer',checks,purchaseId:p.id,freightId:cost.id,advanceId:fund.id,allocationId:allocated.id,paymentId:payment.id,returnId:posted.id,reversalId:reversed.id,calculation:posted.calculation,final:{inventoryAcquisitionIqd:'2050000',supplierPayableIqd:'1150000',thirdPartyObligationIqd:'100000',advanceAllocationCashEffect:'0'},limitations:['Module not executed by implementation subagent; parent must run against independent restored synthetic databases.','No browser/native screen acceptance performed by this SQL harness.','Exact IQD unit allocation only; one source inventory identity, one active freight document; no corrected/merged/ambiguous sources or automatic third-party recovery.']};
  }finally{
    if(grants===undefined)delete process.env.XM_V2_DEVELOPMENT_GRANTS;else process.env.XM_V2_DEVELOPMENT_GRANTS=grants;
    if(policies===undefined)delete process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES;else process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES=policies;
  }
}
