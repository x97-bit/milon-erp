import assert from 'node:assert/strict';
export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any){
  const {v2partyRouter}=await import('../../../server/v2partyRouter.ts');
  const {partyDirectoryRouter}=await import('../../../server/partyDirectory.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {deliveryRouter}=await import('../../../server/deliveryRouter.ts');
  const {customerDirectoryRouter}=await import('../../../server/customerDirectoryRouter.ts');
  const {suppliersListRouter,supplierPurchasesRouter}=await import('../../../server/supplierRouter.ts');
  const {validateV2PartySnapshot}=await import('../../../server/v2partySnapshot.ts');
  const {externalMaintenanceRouter}=await import('../../../server/maintenanceRouter.ts');
  const {customerContractLinks}=await import('../../../drizzle/customerContractLinks.ts');
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['party'],[storeB]:['party']});
  const api=v2partyRouter.createCaller(ctx()),cash=cashRegisterRouter.createCaller(ctx());
  const evidence:any={steps:[],negative:[],race:{},limitations:['Synthetic source fixtures are inserted explicitly; native purchase/sale/repair intake cycles are not all exercised. No production rollout or native desktop proof.']};
  const check=async(label:string,fn:()=>Promise<any>)=>{const result=await fn();evidence.steps.push(label);console.log('PASS',label);return result;};
  const reject=async(label:string,fn:()=>Promise<any>)=>{await assert.rejects(fn);evidence.negative.push(label);};
  await reject('OFF server before financial writes',()=>api.capabilities({optedIn:false} as any));
  process.env.XM_V2_DEVELOPMENT_GRANTS='{}';await reject('store allowlist OFF',()=>api.capabilities({optedIn:true}));
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['party'],[storeB]:['party']});
  await check('cash session',()=>cash.openSession({requestId:key(),openingBalanceIQD:1000000,openingBalanceUSD:100}));
  await add(s.users,[{storeId:storeA,openId:ctx().user.userId,name:'Lab owner',role:'store_admin',isActive:false}]);
  const directory=partyDirectoryRouter.createCaller(ctx());
  const created=await check('actual saved new Party account',()=>directory.create({requestId:key(),kind:'person',name:'حساب طرف جديد '+storeA,category:'service_provider',phone:'',address:'',note:''}));
  const partyId=created.id,selected={partyId,optedIn:true as const};
  const base=()=>({...selected,requestId:key(),effectiveDate:date,reason:'اعتماد مالي صريح من مختبر الأطراف',approved:true as const});
  const owed=await check('XM-04-01 payable new Party no customer snapshot inference',()=>api.createObligation({...base(),direction:'payable',currency:'IQD',amount:'100',relationship:'creditor',sourceReference:storeA+'-claim-payable'}));
  const owedIn={...base(),direction:'in' as const,currency:'IQD' as const,amount:'100'};
  const incoming=await check('cash-backed incoming advance',()=>api.createAdvance(owedIn));
  assert.deepEqual(await api.createAdvance(owedIn),incoming);
  const out=await check('cash-backed service-provider outgoing advance',()=>api.createAdvance({...base(),direction:'out',currency:'IQD',amount:'100'}));
  const t=(sourceType:any,sourceId:string,amount='100',remaining='100',currency:any='IQD')=>({sourceType,sourceId,amount,expectedRemaining:remaining,currency});
  const allocationInput={...base(),advanceId:out.id,targets:[t('debt',owed.id,'40')]};
  const initialCash=await rows('SELECT id,amount_iqd,amount_usd,direction FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]);
  const initialJournal=await rows('SELECT id,debit_amount_iqd,credit_amount_iqd FROM journal_entries WHERE store_id=? ORDER BY id',[storeA]);
  const partial=await check('partial payable allocation without cash',()=>api.allocateAdvance(allocationInput));
  assert.deepEqual(await api.allocateAdvance(allocationInput),partial);
  assert.equal((await rows('SELECT remaining_amount FROM debts WHERE id=?',[owed.id]))[0].remaining_amount,'60.00');
  const reverseInput={...base(),settlementId:partial.id};
  const reversed=await check('payable allocation reversal restores exact debt and advance',()=>api.reverseAllocation(reverseInput));assert.deepEqual(await api.reverseAllocation(reverseInput),reversed);
  assert.equal((await rows('SELECT remaining_amount FROM debts WHERE id=?',[owed.id]))[0].remaining_amount,'100.00');
  assert.deepEqual(await rows('SELECT id,amount_iqd,amount_usd,direction FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]),initialCash);
  assert.deepEqual(await rows('SELECT id,debit_amount_iqd,credit_amount_iqd FROM journal_entries WHERE store_id=? ORDER BY id',[storeA]),initialJournal);
  await reject('already reversed allocation cannot reverse twice',()=>api.reverseAllocation({...base(),settlementId:partial.id}));
  const receive=await check('receivable distinct source',()=>api.createObligation({...base(),direction:'receivable',currency:'IQD',amount:'100',relationship:'debtor',sourceReference:storeA+'-claim-receivable'}));
  const setoffInput={...base(),receivable:t('debt',receive.id,'50'),payable:t('debt',owed.id,'50')};
  const offset=await check('explicit authorized opposite debt setoff',()=>api.setoff(setoffInput));assert.deepEqual(await api.setoff(setoffInput),offset);
  assert.equal((await rows('SELECT remaining_amount FROM debts WHERE id=?',[receive.id]))[0].remaining_amount,'50.00');
  await check('setoff reversal restores both ledgers',()=>api.reverseAllocation({...base(),settlementId:offset.id}));
  await reject('false approval denied',()=>api.setoff({...setoffInput,approved:false} as any));
  await reject('source in other store masked',()=>v2partyRouter.createCaller(ctx(storeB)).allocateAdvance({...base(),advanceId:incoming.id,targets:[t('debt',receive.id)]}));
  const normal=ctx();normal.user={...normal.user,userId:storeA+'-employee-no-rights',role:'user'};
  await reject('read-only employee cannot authorize finance',()=>v2partyRouter.createCaller(normal).allocateAdvance(allocationInput));
  const granted=ctx();granted.user={...granted.user,userId:storeA+'-accountant',role:'user'};
  await add(s.userPermissions,[{id:storeA+'-permissions',userId:granted.user.userId,accountingView:true,accountingManage:true,debtsView:true,debtsManage:false}]);
  await reject('accounting rights alone cannot modify source',()=>v2partyRouter.createCaller(granted).allocateAdvance({...base(),advanceId:incoming.id,targets:[t('debt',receive.id)]}));
  await reject('same receipt changed payload conflicts',()=>api.createAdvance({...owedIn,amount:'101'}));
  const dollars=await check('USD cents independent advance',()=>api.createAdvance({...base(),direction:'in',currency:'USD',amount:'0.30'}));
  const dollarDebt=await api.createObligation({...base(),direction:'receivable',currency:'USD',amount:'0.30',relationship:'debtor',sourceReference:storeA+'-usd'});
  const usd=await api.allocateAdvance({...base(),advanceId:dollars.id,targets:[t('debt',dollarDebt.id,'0.30','0.30','USD')]});
  assert.equal(usd.remaining,'0.00');assert.equal((await rows('SELECT paid_amount FROM debts WHERE id=?',[dollarDebt.id]))[0].paid_amount,'0.30');
  await check('exact USD reversal',()=>api.reverseAllocation({...base(),settlementId:usd.id}));
  await reject('currency mixing refused',()=>api.allocateAdvance({...base(),advanceId:dollars.id,targets:[t('debt',receive.id,'1')]}));
  await reject('overpayment refused',()=>api.allocateAdvance({...base(),advanceId:incoming.id,targets:[t('debt',receive.id,'101')]}));
  await reject('duplicate source refused',()=>api.allocateAdvance({...base(),advanceId:incoming.id,targets:[t('debt',receive.id,'10'),t('debt',receive.id,'10')]}));
  const contractId=storeA+'-contract',carrierId=storeA+'-carrier',repairId=storeA+'-repair';
  const customer=await check('normal customer creation and explicit saved Party role link',()=>customerDirectoryRouter.createCaller(ctx()).create({requestId:key(),scope:'sale',name:'عميل متعدد الأدوار '+storeA,phone:''}));
  const linkRole=async(sourceKey:string,expectedName:string)=>{const detail=await directory.detail({key:`party:${partyId}`});assert.ok(detail.profile);return directory.link({id:partyId,version:detail.profile!.version,sourceKey,expectedName,confirmed:true});};
  await linkRole('customer:'+customer.id,customer.name);
  await add(s.installments,[{id:contractId,storeId:storeA,customerName:'عميل متعدد الأدوار',itemDescription:'عقد مختبري',currency:'IQD',totalPrice:'100',paidAmount:'0',remainingAmount:'100',monthlyPayment:'50',numberOfMonths:2,startDate:date,nextPaymentDate:date,status:'active'}]);
  await add(customerContractLinks,[{storeId:storeA,installmentId:contractId,customerProfileId:customer.id}]);
  const contract=await check('partial allocation real installment ledger and schedule',()=>api.allocateAdvance({...base(),advanceId:incoming.id,targets:[t('installment',contractId,'50')]}));
  assert.equal((await rows('SELECT paid_amount,paid_months FROM installments WHERE id=?',[contractId]))[0].paid_months,1);
  await check('installment reversal',()=>api.reverseAllocation({...base(),settlementId:contract.id}));
  assert.equal((await rows('SELECT paid_amount,paid_months FROM installments WHERE id=?',[contractId]))[0].paid_months,0);
  const fullContract=await check('completed installment full allocation removes next due date legitimately',()=>api.allocateAdvance({...base(),advanceId:incoming.id,targets:[t('installment',contractId)]}));
  const fullState=(await rows('SELECT paid_amount,remaining_amount,paid_months,next_payment_date,status FROM installments WHERE id=?',[contractId]))[0];
  assert.equal(fullState.status,'completed');assert.equal(fullState.next_payment_date,null);assert.equal(fullState.paid_months,2);
  await check('completed installment reversal restores original schedule',()=>api.reverseAllocation({...base(),settlementId:fullContract.id}));
  const restoredContract=(await rows('SELECT paid_amount,remaining_amount,paid_months,next_payment_date,status FROM installments WHERE id=?',[contractId]))[0];
  assert.equal(restoredContract.paid_amount,'0.00');assert.equal(restoredContract.remaining_amount,'100.00');assert.equal(restoredContract.paid_months,0);assert.notEqual(restoredContract.next_payment_date,null);
  await add(s.deliveryCompanies,[{id:carrierId,storeId:storeA,name:'شركة متعددة الأدوار',pendingBalanceDinar:100,pendingBalanceUSD:0}]);
  await add(s.deliveryTransactions,[{id:storeA+'-delivery-opening',storeId:storeA,deliveryCompanyId:carrierId,transactionType:'adjustment',amountDinar:100,amountUSD:0,transactionDate:date,notes:'مصدر موثق اصطناعي'}]);
  await reject('delivery role cannot belong to an individual',()=>linkRole('delivery:'+carrierId,'شركة متعددة الأدوار'));
  const firm=await directory.create({requestId:key(),kind:'company',name:'حساب شركة النقل '+storeA,category:'delivery',phone:'',address:'',note:''});
  const firmProfile=await directory.detail({key:`party:${firm.id}`});
  await directory.link({id:firm.id,version:firmProfile.profile!.version,sourceKey:'delivery:'+carrierId,expectedName:'شركة متعددة الأدوار',confirmed:true});
  const fleetBase=()=>({...base(),partyId:firm.id});
  const deposit=await api.createAdvance({...fleetBase(),currency:'IQD',direction:'in',amount:'100'});
  const delivery=await check('full delivery allocation to authoritative aggregate',()=>api.allocateAdvance({...fleetBase(),advanceId:deposit.id,targets:[t('delivery',carrierId)]}));
  assert.equal((await rows('SELECT pending_balance_dinar FROM delivery_companies WHERE id=?',[carrierId]))[0].pending_balance_dinar,0);
  const dl=(await rows('SELECT payment_id FROM xm_v2_party_legs WHERE settlement_id=?',[delivery.id]))[0];
  await reject('legacy delivery reversal cannot generate journal',()=>deliveryRouter.createCaller(ctx()).voidSettlement({requestId:key(),id:dl.payment_id,reason:'منع عكس مستقل',reversalDate:date}));
  await reject('allocated advance cannot be refunded as unused cash',()=>api.refundAdvance({...fleetBase(),advanceId:deposit.id,amount:'1'}));
  await check('full delivery reversal at zero restores source side',()=>api.reverseAllocation({...fleetBase(),settlementId:delivery.id}));
  await add(s.externalMaintenance,[{id:repairId,storeId:storeA,customerProfileId:customer.id,customerName:'عميل صيانة',deviceModel:'Lab',issueDescription:'خلل اصطناعي',receivedDate:date,status:'completed',laborCost:100,chargeAmount:100}]);
  await add(s.maintenanceEvents,[{id:storeA+'-tech-obligation',storeId:storeA,maintenanceType:'external',maintenanceId:repairId,eventType:'technician_obligation',performedByUserId:ctx().user.userId,metadata:JSON.stringify({version:1,amountIqd:100,technicianKind:'external',beneficiaryId:partyId,beneficiaryName:'فني طرف',costTreatment:'independent',effectiveDate:date,sourceCostRecognized:true})}]);
  const tech=await check('external technician allocation native event ledger no cash/journal',()=>api.allocateAdvance({...base(),advanceId:out.id,targets:[t('technician_external',repairId,'60')]}));
  assert.equal((await externalMaintenanceRouter.createCaller(ctx()).technicianAccount({id:repairId})).outstandingIqd,40);
  const techLeg=(await rows('SELECT payment_id FROM xm_v2_party_legs WHERE settlement_id=?',[tech.id]))[0];
  await reject('native technician cash reversal refused for allocation',()=>externalMaintenanceRouter.createCaller(ctx()).reverseTechnicianPayment({requestId:key(),id:repairId,paymentEventId:techLeg.payment_id,reason:'منع اليومية المصطنعة',effectiveDate:date}));
  await check('technician reversal verified source evidence',()=>api.reverseAllocation({...base(),settlementId:tech.id}));
  assert.equal((await externalMaintenanceRouter.createCaller(ctx()).technicianAccount({id:repairId})).outstandingIqd,100);
  const internalId=storeA+'-internal',employeeId=storeA+'-tech-employee';
  await add(s.hrEmployees,[{id:employeeId,storeId:storeA,name:'فني داخلي',hireDate:date}]);
  await linkRole('employee:'+employeeId,'فني داخلي');
  await add(s.suppliers,[{id:storeA+'-parts-vendor',storeId:storeA,name:'مورد عينة الفني'}]);
  await add(s.supplierPurchases,[{id:storeA+'-internal-purchase',storeId:storeA,supplierId:storeA+'-parts-vendor',purchaseDate:date,name:'عينة جهاز تاريخي للصيانة',priceOriginal:'100',purchaseCurrency:'IQD',priceIQD:100,status:'used'}]);
  await add(s.maintenance,[{id:internalId,storeId:storeA,purchaseId:storeA+'-internal-purchase',maintenanceDate:date,costDinar:100,status:'completed'}]);
  await add(s.maintenanceEvents,[{id:storeA+'-internal-obligation',storeId:storeA,maintenanceType:'internal',maintenanceId:internalId,eventType:'technician_obligation',performedByUserId:ctx().user.userId,metadata:JSON.stringify({version:1,amountIqd:100,technicianKind:'internal',beneficiaryId:employeeId,beneficiaryName:'فني داخلي',costTreatment:'independent',effectiveDate:date,sourceCostRecognized:true})}]);
  const internal=await check('internal technician exact employee role allocation',()=>api.allocateAdvance({...base(),advanceId:out.id,targets:[t('technician_internal',internalId,'30')]}));
  await check('internal technician allocation reversal',()=>api.reverseAllocation({...base(),settlementId:internal.id}));
  const nativeSupplier=await check('normal supplier creation and credit purchase workflow',()=>suppliersListRouter.createCaller(ctx()).create({name:'مورد متعدد الأدوار '+storeA,preferredCurrency:'IQD'}));
  await supplierPurchasesRouter.createCaller(ctx()).create({requestId:key(),supplierId:nativeSupplier.id,purchaseDate:date,productType:'spare_part',name:'فاتورة مثبتة',quantity:1,purchaseCurrency:'IQD',priceOriginal:100,salePriceDinar:300,destination:'inventory',payment:{method:'credit'}});
  await linkRole('supplier:'+nativeSupplier.id,'مورد متعدد الأدوار '+storeA);
  await reject('supplier invoice prepayment reserved to advances module',()=>api.createAdvance({...base(),direction:'out',currency:'IQD',amount:'10'}));
  await reject('supplier target cannot consume shared prepayment',()=>api.allocateAdvance({...base(),advanceId:out.id,targets:[t('supplier',nativeSupplier.id,'10')]}));
  const supplierOffset=await check('authorized debt/supplier multi-role setoff',()=>api.setoff({...base(),receivable:t('debt',receive.id,'20'),payable:t('supplier',nativeSupplier.id,'20')}));
  await check('supplier setoff reversal original payment proof',()=>api.reverseAllocation({...base(),settlementId:supplierOffset.id}));
  await reject('supplier or employee role cannot leak financial balances to accountant-only user',()=>v2partyRouter.createCaller(granted).balances(selected));
  assert.equal((await rows('SELECT balance_iqd FROM suppliers WHERE id=?',[nativeSupplier.id]))[0].balance_iqd,100);
  // This fixture represents the repair's canonical CUSTOMER debt, not a new
  // independent Party obligation. Its profile must equal the repair profile;
  // never weaken the snapshot ownership guard or relabel all Party obligations.
  const {debtRouter}=await import('../../../server/debtRouter.ts');
  const repairDebt=await debtRouter.createCaller(ctx()).create({customerProfileId:customer.id,customerName:customer.name,direction:'receivable',currency:'IQD',totalAmount:100,description:'ذمة الصيانة الأصلية في العينة'});
  await api.linkObligation({...base(),debtId:repairDebt.id,expectedCustomerProfileId:customer.id,relationship:'service_provider',sourceReference:repairId});
  await rows('UPDATE debt_transactions SET external_maintenance_id=? WHERE debt_id=?',[repairId,repairDebt.id]);
  await rows('UPDATE external_maintenance SET linked_debt_id=?,payment_method=? WHERE id=?',[repairDebt.id,'credit',repairId]);
  const repairOwners=await rows('SELECT m.store_id,m.customer_profile_id repair_profile,d.customer_profile_id debt_profile,d.store_id debt_store FROM external_maintenance m INNER JOIN debts d ON d.id=m.linked_debt_id WHERE m.id=?',[repairId]);
  assert.equal(repairOwners.length,1);assert.equal(repairOwners[0].store_id,storeA);assert.equal(repairOwners[0].debt_store,storeA);assert.equal(repairOwners[0].repair_profile,customer.id);assert.equal(repairOwners[0].debt_profile,customer.id);
  const repairAllocation=await check('maintenance credit through its sole canonical debt no duplicate claim',()=>api.allocateAdvance({...base(),advanceId:incoming.id,targets:[t('debt',repairDebt.id,'30')]}));
  await api.reverseAllocation({...base(),settlementId:repairAllocation.id});
  // Exact requested example, same explicit saved person, independent document
  // references, no automatic netting. These additional claims use the ordinary
  // account obligation API; they do not assert a native sale/repair lifecycle.
  const examplePay=await api.createObligation({...base(),direction:'payable',currency:'IQD',amount:'100000',relationship:'service_provider',sourceReference:storeA+'-service-100k'});
  const exampleProducts=await api.createObligation({...base(),direction:'receivable',currency:'IQD',amount:'60000',relationship:'debtor',sourceReference:storeA+'-products-60k'});
  const exampleMaintenance=await api.createObligation({...base(),direction:'receivable',currency:'IQD',amount:'20000',relationship:'service_provider',sourceReference:storeA+'-maintenance-20k'});
  const exampleIds=[examplePay.id,exampleProducts.id,exampleMaintenance.id];
  const exampleRows=()=>rows('SELECT id,direction,paid_amount,remaining_amount FROM debts WHERE store_id=? AND id IN (?,?,?) ORDER BY id',[storeA,...exampleIds]);
  const position=async()=>{const rs=await exampleRows();return {payable:rs.filter((r:any)=>r.direction==='payable').reduce((sum:number,r:any)=>sum+Number(r.remaining_amount),0),receivable:rs.filter((r:any)=>r.direction==='receivable').reduce((sum:number,r:any)=>sum+Number(r.remaining_amount),0)};};
  const statementAll=async(role:any='all',currency:any=undefined)=>{
    const items:any[]=[];let first:any;
    for(let offset=0;offset<=100000;offset+=50){const page=await api.statement({...selected,role,currency,offset});first??=page;items.push(...page.items);if(!page.hasMore)return {...first,items};}
    throw Error('Statement unexpectedly exceeds bounded pagination');
  };
  const statementBefore=await statementAll('party','IQD');
  for(const id of exampleIds)assert.ok(statementBefore.items.some((x:any)=>x.section==='debt'&&x.sourceId===id&&x.side));
  // A general Party obligation does not create a duplicate operational customer
  // receivable. Keep its explicit Party ownership through all linked roles.
  assert.ok((await rows('SELECT customer_profile_id FROM debts WHERE store_id=? AND id IN (?,?,?)',[storeA,...exampleIds])).every((r:any)=>r.customer_profile_id===null));
  const exampleBefore=await exampleRows(),cashBeforeExample=await rows('SELECT id,amount_iqd,amount_usd,direction FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]),journalBeforeExample=await rows('SELECT id,debit_amount_iqd,credit_amount_iqd FROM journal_entries WHERE store_id=? ORDER BY id',[storeA]);
  assert.deepEqual(await position(),{payable:100000,receivable:80000});
  await reject('100k example remains unchanged without explicit approval',()=>api.setoff({...base(),approved:false,receivable:t('debt',exampleProducts.id,'60000','60000'),payable:t('debt',examplePay.id,'60000','100000')} as any));
  assert.deepEqual(await exampleRows(),exampleBefore);
  const productOffset=await api.setoff({...base(),receivable:t('debt',exampleProducts.id,'60000','60000'),payable:t('debt',examplePay.id,'60000','100000')});
  const serviceOffset=await api.setoff({...base(),receivable:t('debt',exampleMaintenance.id,'20000','20000'),payable:t('debt',examplePay.id,'20000','40000')});
  assert.deepEqual(await position(),{payable:20000,receivable:0});
  const statementAfter=await statementAll('party','IQD'),beforeIQD=statementBefore.totals.find((x:any)=>x.currency==='IQD'),afterIQD=statementAfter.totals.find((x:any)=>x.currency==='IQD');
  assert.equal(Number(beforeIQD.receivable)-Number(afterIQD.receivable),80000);assert.equal(Number(beforeIQD.payable)-Number(afterIQD.payable),80000);
  for(const id of exampleIds){const line=statementAfter.items.find((x:any)=>x.section==='debt'&&x.sourceId===id&&x.side);assert.equal(Number(line?.remaining),id===examplePay.id?20000:0);}
  const payableSource=await api.source({...selected,sourceType:'debt',sourceId:examplePay.id,currency:'IQD'});
  assert.equal(payableSource.remaining,'20000');assert.equal(payableSource.paid,'80000');assert.equal(payableSource.side,'payable');assert.equal(payableSource.customerProfileId,null);
  for(const id of [productOffset.id,serviceOffset.id]){const ls=await rows('SELECT source_id,payment_id FROM xm_v2_party_legs WHERE store_id=? AND settlement_id=?',[storeA,id]);for(const l of ls)assert.ok(statementAfter.items.some((x:any)=>x.section==='allocation'&&x.sourceId===l.source_id&&x.ref===l.payment_id));}
  const exampleHistory=await api.settlementHistory({...selected,offset:0});
  for(const sid of [productOffset.id,serviceOffset.id]){const item=exampleHistory.items.find((x:any)=>x.id===sid);assert.equal(item?.legs.length,2);assert.ok(item?.legs.every((l:any)=>l.currency==='IQD'&&exampleIds.includes(l.sourceId)&&l.paymentId));}
  await api.reverseAllocation({...base(),settlementId:serviceOffset.id});await api.reverseAllocation({...base(),settlementId:productOffset.id});
  assert.deepEqual(await exampleRows(),exampleBefore);assert.deepEqual(await position(),{payable:100000,receivable:80000});
  assert.deepEqual(await rows('SELECT id,amount_iqd,amount_usd,direction FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]),cashBeforeExample);assert.deepEqual(await rows('SELECT id,debit_amount_iqd,credit_amount_iqd FROM journal_entries WHERE store_id=? ORDER BY id',[storeA]),journalBeforeExample);
  const statementReversed=await statementAll('party','IQD');
  assert.deepEqual(statementReversed.totals.map((x:any)=>({currency:x.currency,receivable:x.receivable,payable:x.payable})),statementBefore.totals.map((x:any)=>({currency:x.currency,receivable:x.receivable,payable:x.payable})));
  assert.ok(statementReversed.items.some((x:any)=>x.section==='allocation'&&x.reversalOf===`v2-settlement:${productOffset.id}`));
  evidence.statements={before:beforeIQD,after:afterIQD,reversed:statementReversed.totals,sourceIds:exampleIds,zeroAdditionalCash:true};
  evidence.example={before:{payable:100000,receivable:80000,netPayable:20000},after:{payable:20000,receivable:0,cashMovement:0},reversed:await position(),settlements:[productOffset.id,serviceOffset.id]};evidence.steps.push('100000/60000/20000 authorized offset and exact reversal; zero cash and journal movement');
  const multipleInput={...base(),advanceId:incoming.id,targets:[t('debt',exampleProducts.id,'60','60000'),t('debt',exampleMaintenance.id,'40','20000')]};
  const multi=await check('one incoming advance allocates partially across two independent documents',()=>api.allocateAdvance(multipleInput));assert.equal(multi.remaining,'0');assert.deepEqual(await api.allocateAdvance(multipleInput),multi);
  assert.equal((await rows('SELECT remaining_amount FROM debts WHERE id=?',[exampleProducts.id]))[0].remaining_amount,'59940.00');assert.equal((await rows('SELECT remaining_amount FROM debts WHERE id=?',[exampleMaintenance.id]))[0].remaining_amount,'19960.00');
  await api.reverseAllocation({...base(),settlementId:multi.id});assert.deepEqual(await exampleRows(),exampleBefore);
  const before=await rows('SELECT COUNT(*) n FROM xm_v2_party_settlements WHERE store_id=?',[storeA]);
  const get=pool.getConnection;let fired=false;const restores:any[]=[];
  pool.getConnection=async()=>{const cn=await get.call(pool),q=cn.query;cn.query=async function(...args:any[]){const sql=String(args[0]?.sql??args[0]);if(!fired&&/^insert into `debt_payments`/i.test(sql)){fired=true;throw Object.assign(Error('injected party allocation persistence fault'),{code:'PARTY_TEST_FAULT'});}return q.apply(cn,args);};restores.push(()=>cn.query=q);return cn;};
  try{await reject('database write fault atomic rollback after settlement insert',()=>api.allocateAdvance({...base(),advanceId:incoming.id,targets:[t('debt',receive.id,'10')]}));}finally{pool.getConnection=get;restores.forEach(f=>f());}
  assert.ok(fired);assert.deepEqual(await rows('SELECT COUNT(*) n FROM xm_v2_party_settlements WHERE store_id=?',[storeA]),before);
  const threads:number[]=[];let release!:()=>void;const barrier=new Promise<void>(r=>release=r),timer=setTimeout(release,7000);
  pool.getConnection=async()=>{const cn=await get.call(pool);if(threads.length<2){threads.push(cn.threadId);if(threads.length===2)release();await barrier;if(threads.length<2){cn.release();throw Error('No concurrent connections');}}return cn;};
  const offers=[{...base(),advanceId:incoming.id,targets:[t('debt',receive.id,'70')]},{...base(),advanceId:incoming.id,targets:[t('debt',receive.id,'70')]}];
  const other=ctx();other.user.userId=storeA+'-second-owner';
  const race=await Promise.allSettled([api.allocateAdvance(offers[0]),v2partyRouter.createCaller(other).allocateAdvance(offers[1])]).finally(()=>{pool.getConnection=get;clearTimeout(timer);});
  assert.equal(new Set(threads).size,2);assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  const persisted=(await rows('SELECT paid_amount,remaining_amount FROM debts WHERE id=?',[receive.id]))[0];assert.equal(persisted.paid_amount,'70.00');assert.equal(persisted.remaining_amount,'30.00');
  evidence.race={threads,outcomes:race.map(r=>r.status==='fulfilled'?{status:r.status,id:r.value.id}:{status:r.status,code:r.reason.code}),persisted,distinctRequests:offers[0].requestId!==offers[1].requestId};
  const winner=race.findIndex(r=>r.status==='fulfilled');const win=race[winner] as any;
  await check('race winner receipt stable replay',()=>winner===0?api.allocateAdvance(offers[0]):v2partyRouter.createCaller(other).allocateAdvance(offers[1]));
  await api.reverseAllocation({...base(),settlementId:win.value.id});
  const closedId=storeA+'-closed';await add(s.accountingPeriods,[{id:closedId,storeId:storeA,periodStart:date,periodEnd:date,status:'closed',closingNotes:'مختبر مغلق'}]);
  await reject('closed period rejects new allocation',()=>api.allocateAdvance({...base(),advanceId:incoming.id,targets:[t('debt',receive.id,'10')]}));
  assert.deepEqual(await api.allocateAdvance(allocationInput),partial);
  await rows('UPDATE accounting_periods SET status=? WHERE id=?',['open',closedId]);
  const visible=await check('live selection includes all permitted roles',async()=>{try{return await api.claims(selected);}catch(e:any){let c=e;for(let i=0;i<5&&c;i++,c=c.cause)console.log('PARTY_CAUSE',i,c.code,c.sqlMessage??String(c.message).slice(0,160));throw e;}});
  assert.ok(visible.items.some((x:any)=>x.sourceType==='installment'));assert.ok(!visible.items.some((x:any)=>x.sourceType==='delivery'));assert.ok((await api.claims({...selected,partyId:firm.id})).items.some((x:any)=>x.sourceType==='delivery'));assert.ok(visible.items.some((x:any)=>x.sourceType==='technician_external'));assert.ok(visible.items.some((x:any)=>x.sourceType==='supplier'));assert.ok(visible.items.some((x:any)=>x.sourceType==='debt'));
  assert.ok(visible.items.some((x:any)=>x.sourceType==='technician_internal'));
  const reader=ctx();reader.user={...reader.user,userId:storeA+'-party-reader',role:'user'};
  await add(s.userPermissions,[{id:storeA+'-reader-permissions',userId:reader.user.userId,accountingView:true,accountingManage:false,debtsView:true,debtsManage:false,installmentsView:true,installmentsManage:false,suppliersView:true,purchasesView:true,salesView:true,maintenanceView:true,maintenancePrice:true,hrEmployeesView:true,hrPayrollView:true,hrAdvancesView:true,hrRewardsView:true}]);
  const readerApi=v2partyRouter.createCaller(reader),readClaims=await check('read-only role permissions retain all eligible source claims without granting write',()=>readerApi.claims(selected));
  const fleetClaims=await readerApi.claims({...selected,partyId:firm.id});assert.ok(fleetClaims.items.some((x:any)=>x.sourceType==='delivery'));assert.ok(!readClaims.items.some((x:any)=>x.sourceType==='delivery'));
  for(const sourceType of ['debt','supplier','installment','technician_internal','technician_external'])assert.ok(readClaims.items.some((x:any)=>x.sourceType===sourceType));
  await readerApi.balances(selected);await readerApi.settlementHistory({...selected,offset:0});
  await reject('read-only multi-role reader cannot offset',()=>readerApi.setoff({...base(),receivable:t('debt',receive.id,'1'),payable:t('debt',owed.id,'1')}));
  const status=await api.status({...selected,operation:'allocateAdvance',requestId:allocationInput.requestId});assert.equal(status.state,'committed');if(status.state==='committed')assert.equal((status.result as any).id,partial.id);
  const history=await api.settlementHistory({...selected,offset:0});assert.ok(history.items.some((x:any)=>x.reversalOf));assert.ok(history.items.every((x:any)=>x.legs.every((l:any)=>l.paymentId&&l.sourceId&&l.currency===x.currency)));
  const beforeRefund=await rows('SELECT COUNT(*) n FROM cash_register_transactions WHERE store_id=?',[storeA]);
  await check('unused advance refund is one real cash movement',()=>api.refundAdvance({...base(),advanceId:dollars.id,amount:'0.30'}));
  assert.equal((await rows('SELECT COUNT(*) n FROM cash_register_transactions WHERE store_id=?',[storeA]))[0].n,beforeRefund[0].n+1);
  evidence.final={owed:(await rows('SELECT paid_amount,remaining_amount FROM debts WHERE id=?',[owed.id]))[0],receive:(await rows('SELECT paid_amount,remaining_amount FROM debts WHERE id=?',[receive.id]))[0],roles:visible.items.map((x:any)=>x.sourceType),cash:await rows('SELECT COUNT(*) n,SUM(CASE WHEN direction=? THEN amount_iqd ELSE -amount_iqd END) net FROM cash_register_transactions WHERE store_id=?',['in',storeA]),journals:await rows('SELECT COUNT(*) n FROM journal_entries WHERE store_id=?',[storeA]),vouchers:await rows('SELECT COUNT(*) n FROM xm_v2_party_vouchers WHERE store_id=?',[storeA])};
  // Four cash-backed advances plus one refund. Opening the till inserts a
  // journal only (cashRegisterRouter.openSession), not a cash movement.
  evidence.final.expected={cash:5,journal:6,vouchers:5,note:'4 advances + 1 refund; opening till is a journal-only seed'};
  assert.equal(evidence.final.cash[0].n,5);assert.equal(evidence.final.journals[0].n,6);assert.equal(evidence.final.vouchers[0].n,5);assert.equal(evidence.final.owed.remaining_amount,'100.00');assert.equal(evidence.final.receive.remaining_amount,'100.00');
  // Read-only consistent backup and JSON round-trip validation. Actual isolated
  // SQL restore belongs to the parent's recovery probe, never this module.
  const {collectConsistentBackupSnapshot}=await import('../../../server/scheduledBackup.ts');
  const snapshot=await collectConsistentBackupSnapshot(),roundTrip=JSON.parse(JSON.stringify(snapshot));
  // Whole-source recovery requires original tenant parents for EVERY retained
  // row, including earlier module fixtures. Diagnose; never delete children or
  // invent replacement owners merely to make the full snapshot pass.
  const tenantIds=new Set(roundTrip.stores.rows.map((x:any)=>x.id));
  const missingTenants=[];
  for(const [table,data] of Object.entries(roundTrip) as any)for(const row of data.rows)if(typeof row.storeId==='string'&&!tenantIds.has(row.storeId)&&!(['users','settings'].includes(table)&&['system','default','platform'].includes(row.storeId)))missingTenants.push({table,id:row.id,storeId:row.storeId});
  assert.deepEqual(missingTenants,[]);
  evidence.backup=validateV2PartySnapshot(roundTrip);
  for(const table of ['xm_v2_party_advances','xm_v2_party_settlements','xm_v2_party_legs','xm_v2_party_vouchers']){assert.deepEqual(roundTrip[table].rows,JSON.parse(JSON.stringify(snapshot[table].rows)));assert.equal(roundTrip[table].count,roundTrip[table].rows.length);}
  assert.ok(evidence.backup.legs>=4);evidence.limitations.push('Backup links validated after serialization; actual SQL restore must be executed centrally and validated with validateV2PartySnapshot on the restored snapshot.');
  // Parent must repeat these exact queries on an independently restored DB and
  // compare values/source links, not a hash. The module never performs restore.
  evidence.restoreStatementBaseline=[];
  for(const role of ['all','customer','supplier','technician','party'])for(const currency of ['IQD','USD']){
    const report=await statementAll(role,currency);
    evidence.restoreStatementBaseline.push({partyId,role,currency,totals:report.totals,restricted:report.restricted,incomplete:report.incomplete,items:report.items.map((x:any)=>({eventKey:x.eventKey,sourceId:x.sourceId,ref:x.ref,section:x.section,currency:x.currency,amount:x.amount,remaining:x.remaining,side:x.side,reversalOf:x.reversalOf}))});
  }
  await reject('statement preserves tenant boundary',()=>v2partyRouter.createCaller(ctx(storeB)).statement({...selected,role:'all'}));
  await reject('statement preserves retained supplier role permission after allocation',()=>v2partyRouter.createCaller(granted).statement({...selected,role:'all'}));
  evidence.verified=true;return evidence;
}
