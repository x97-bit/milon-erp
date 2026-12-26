import { beforeEach, describe, it, expect, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
const h=vi.hoisted(()=>({rows:{} as Record<string,any[]>,receipts:new Map<string,any>(),fault:'',docWrites:0}));
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{transaction:async(run:any)=>{
  const before=structuredClone(h.rows),receipts=new Map(h.receipts);try{return await run(executor());}catch(e){h.rows=before;h.receipts=receipts;throw e;}
}}}));
vi.mock('./trpc',async()=>{const {initTRPC}=await import('@trpc/server');const t=initTRPC.context<any>().create();return {router:t.router,middleware:t.middleware,protectedProcedure:t.procedure};});
vi.mock('./permissionMiddleware',async()=>{const {middleware}=await import('./trpc');const {TRPCError}=await import('@trpc/server');return {requirePermission:()=>middleware(({ctx,next}:any)=>{if(ctx.user.role!=='store_admin')throw new TRPCError({code:'FORBIDDEN'});return next();})};});
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{}}));
vi.mock('./accountingPeriodGuard',async(original)=>({...await original<any>(),assertAccountingPeriodOpen:async()=>{}}));
vi.mock('./v2freightGuard',()=>({assertNoActiveFreight:async()=>{if(h.rows.xm_v2_freight_documents?.length)throw Error('Active freight refusal');}}));
vi.mock('./imeiGuard',()=>({assertImeisAvailable:async()=>{}}));
vi.mock('./operationSettlement',()=>({operationSettlementDates:async()=>({settlementDate:'2026-12-24'})}));
vi.mock('./operationReceipt',async(original)=>({...await original<any>(),withOperation:async(_tx:any,actor:any,kind:string,input:any,run:any)=>{
  const key=actor.storeId+':'+kind+':'+input.requestId,hash=JSON.stringify(input),saved=h.receipts.get(key);
  if(saved){if(saved.hash!==hash)throw Error('changed request');return saved.result;}
  const result=await run();h.receipts.set(key,{hash,result});return result;
}}));
vi.mock('./purchaseCorrection',async(original)=>({...await original<any>(),loadPurchaseCorrections:async()=>[]}));
vi.mock('./purchasePaymentTerms',()=>({loadPurchaseTermsState:async(_tx:any,_store:string,id:string)=>{const terms=h.rows.purchase_payment_terms.find(t=>t.purchaseId===id);return terms?{terms}:null;}}));
vi.mock('./financePostingService',()=>({getActiveSession:async()=>({id:'session'}),getLiveTillBalance:async()=>({expectedIQD:1000000,expectedUSD:1000}),
  requireCashTransaction:async(args:any)=>{const row={id:'cash-'+h.rows.cash_register_transactions.length,...args};delete row.executor;await args.executor.insert({memoryTable:'cash_register_transactions'}).values(row);return row;},
  addJournalEntry:async(args:any)=>{const row={id:'journal-'+h.rows.journal_entries.length,debitAmountIQD:0,creditAmountIQD:0,debitAmountUSD:0,creditAmountUSD:0,...args};delete row.executor;await args.executor.insert({memoryTable:'journal_entries'}).values(row);return row;}
}));
const {v2preturnRouter,calculatePreturnBatch}=await import('./v2preturnRouter');
const {calculateFreight}=await import('./v2freightCost');
const {PROPORTIONAL_PRETURN_POLICY:policy}=await import('./v5preturnPolicy');
const {validatePreturnSettlement,validatePreturnEntries,decodePreturnPaymentLinks}=await import('./v2preturnEvidence');
const {projectPreturnBank}=await import('./v2preturnBank');
const user={storeId:'a',userId:'owner',role:'store_admin'},api=v2preturnRouter.createCaller({user} as any);
const dialect=new MySqlDialect();
const name=(t:any)=>t.memoryTable||getTableName(t);
const camel=(f:string)=>f.replace(/_([a-z])/g,(_m,c)=>c.toUpperCase()).replace(/Iqd$/,'IQD').replace(/Usd$/,'USD');
function predicate(condition:any){
  if(!condition)return (_row:any)=>true;
  const {sql,params}=dialect.sqlToQuery(condition);let i=0;const tests:Array<(r:any)=>boolean>=[];
  for(const match of sql.matchAll(/`[^`]+`\.`([^`]+)`\s*(=\s*\?|IS NULL)/gi)){
    const field=camel(match[1]);if(match[2].toUpperCase()==='IS NULL')tests.push(r=>r[field]==null);else{const value=params[i++];tests.push(r=>r[field]===value);}
  }
  return (row:any)=>tests.every(test=>test(row));
}
function executor():any{return {
  select:()=>{let table='',condition:any;const q:any={from:(t:any)=>{table=name(t);return q;},where:(c:any)=>{condition=c;return q;}};for(const method of ['limit','for','orderBy'])q[method]=()=>q;q.then=(ok:any,no:any)=>Promise.resolve((h.rows[table]||[]).filter(predicate(condition)).map(r=>({...r}))).then(ok,no);return q;},
  insert:(t:any)=>({values:async(value:any)=>{const table=name(t);if(table==='xm_v2_preturn_documents')h.docWrites++;if(h.fault===table||(h.fault==='second-document'&&h.docWrites===2&&table==='xm_v2_preturn_documents'))throw Error('Injected '+table);(h.rows[table]??=[]).push({...value});return [{affectedRows:1}];}}),
  update:(t:any)=>({set:(values:any)=>({where:async(condition:any)=>{let affectedRows=0;for(const row of h.rows[name(t)]||[])if(predicate(condition)(row)){Object.assign(row,values);affectedRows++;}return [{affectedRows}];}})}),
};}
function seed(){
  h.rows=Object.fromEntries(['supplier_purchases','suppliers','inventory','maintenance','sale_items','supplier_payments','purchase_payment_terms','financial_reversals','audit_log','xm_v2_advances_allocations','xm_v2_advances_events','xm_v2_preturn_documents','xm_v2_preturn_lines','xm_v2_preturn_credits','xm_v2_preturn_allocations','xm_v2_preturn_entries','journal_entries','cash_register_transactions','xm_inventory_ledger','inventory_movements','expenses','xm_v2_bank_accounts','xm_v2_bank_operations','xm_v2_bank_movements','xm_v2_freight_documents','xm_v2_freight_allocations','xm_v2_freight_liabilities'].map(t=>[t,[]]));
  const shapes=[{id:'phone',type:'phone',quantity:1,imei:'990012345678901'},{id:'accessory',type:'accessory',quantity:4,imei:null},{id:'part',type:'spare_part',quantity:4,imei:null}];
  for(const shape of shapes){
    const purchase={id:shape.id,storeId:'a',supplierId:'s',name:shape.id,productType:shape.type,imei:shape.imei,purchaseCurrency:'IQD',quantity:shape.quantity,status:'in_stock',purchaseDate:'2026-12-20',priceOriginal:'1000',priceIQD:1000};
    const stock={...purchase,id:'i-'+shape.id,purchaseId:shape.id,reservedQuantity:0,itemStatus:'ready',totalCostDinar:1000,purchasePriceDinar:1000};
    h.rows.supplier_purchases.push(purchase);h.rows.inventory.push(stock);
    h.rows.inventory_movements.push({id:'receipt-'+shape.id,storeId:'a',inventoryItemId:stock.id,referenceType:'purchase',referenceId:shape.id,source:'purchase',destination:'inventory',movementType:'in',quantity:shape.quantity,productType:shape.type,imei:shape.imei,movementDate:'2026-12-20'});
  }
  const lines=h.rows.supplier_purchases.map(p=>({purchaseId:p.id,inventoryId:'i-'+p.id,quantity:p.quantity,productUnits:BigInt(p.quantity)*1000n}));
  const common={basis:'quantity' as const,evidenceRef:'source-cost-evidence',partyName:'Supplier',treatment:'capitalize' as const,payeeKind:'supplier' as const,partyId:'s'};
  // Existing quantity policy: explicit documented allocation, never a new distribution rule.
  const result=calculateFreight('s','a','IQD',lines,[{...common,id:'discount',kind:'supplier-discount',amount:'900'},{...common,id:'shipping',kind:'shipping',amount:'450'},{...common,id:'extra',kind:'handling',amount:'450'},{...common,id:'carrier',kind:'transportation',amount:'900',payeeKind:'third-party',partyId:'carrier',partyName:'Carrier'},{...common,id:'expense',kind:'third-party-expense',amount:'90',treatment:'expense',payeeKind:'third-party',partyId:'carrier',partyName:'Carrier'}],'documented-mixed-source');
  h.rows.xm_v2_freight_documents.push({id:'freight',storeId:'a',supplierId:'s',currency:'IQD',kind:'post',sourceRef:result.sourceRef,effectiveDate:'2026-12-21',payload:JSON.stringify(result)});
  for(const p of h.rows.supplier_purchases){const stock=h.rows.inventory.find(i=>i.purchaseId===p.id);const l=result.lines.find(l=>l.purchaseId===p.id)!;const snapshot={purchase:p,stock:{...stock},receiptId:'receipt-'+p.id,quantity:p.quantity,beforeIQD:1000,afterIQD:1100};h.rows.xm_v2_freight_allocations.push({id:'a-'+p.id,storeId:'a',documentId:'freight',purchaseId:p.id,inventoryId:stock.id,capitalizedUnits:l.capitalizedUnits,expenseUnits:l.expenseUnits,inventoryDeltaIQD:l.capitalizedUnits,snapshot:JSON.stringify(snapshot)});stock.totalCostDinar=1100;}
  h.rows.xm_v2_freight_liabilities=result.liabilities.map((l,i)=>({...l,id:'liability-'+i,storeId:'a',documentId:'freight',currency:'IQD',effectiveDate:'2026-12-21',evidenceRef:'cost-proof'}));
  const payment=(id:string,amountOriginal:string,paymentMethod:string,extra:any={})=>({id,storeId:'a',supplierId:'s',paymentCurrency:'IQD',amountOriginal,paymentDate:'2026-12-22',paymentMethod,...extra});
  h.rows.supplier_payments=[payment('cash-now','400','cash'),payment('bank-payment','500','bank_transfer',{reference:'supplier-wire'}),payment('advance-pay','600','party_allocation',{reference:'advance-event'})];
  h.rows.purchase_payment_terms=[{id:'terms-phone',storeId:'a',purchaseId:'phone',sourceType:'supplier',currency:'IQD',paidNow:'400',supplierPaymentId:'cash-now'}];
  h.rows.audit_log=[{id:'bank-link',storeId:'a',action:'xm_preturn_payment_allocation',resource:'supplier_payments',resourceId:'bank-payment',details:JSON.stringify({version:1,storeId:'a',supplierId:'s',purchaseId:'accessory',paymentId:'bank-payment',currency:'IQD',units:'500',effectiveDate:'2026-12-22',reference:'supplier-wire'})}];
  h.rows.xm_v2_advances_allocations=[{id:'advance-leg',storeId:'a',supplierId:'s',fundId:'fund',eventId:'advance-event',purchaseId:'part',paymentId:'advance-pay',currency:'IQD',amount:'600'}];
  h.rows.xm_v2_advances_events=[{id:'advance-event',storeId:'a',supplierId:'s',fundId:'fund',kind:'allocation',currency:'IQD',amount:'600',effectiveDate:'2026-12-22'}];
  h.rows.suppliers=[{id:'s',storeId:'a',name:'Supplier',balanceIQD:'7500',balanceUSD:'0.00'}];
  h.rows.xm_v2_bank_accounts=[{id:'bank',storeId:'a',currency:'IQD',openingAmount:'1000',openingDate:'2026-12-20',overdraftPolicy:'forbid'}];
}
async function offer(full=false){
  const items=[];
  for(const purchaseId of ['phone','accessory','part']){const s=await api.source({optIn:true,policy,purchaseId});const quantity=purchaseId==='phone'?1:full?4:2;items.push({purchaseId,inventoryId:s.inventoryId,expectedSnapshot:s.snapshot,quantity,mode:(purchaseId==='phone'||full?'full':'partial') as 'full'|'partial',reducePayable:String(quantity*1000),refund:'0',futureCredit:'0'});}
  Object.assign(items[0],{reducePayable:'500',refund:'400',futureCredit:'100'});
  Object.assign(items[1],{reducePayable:full?'3000':'1000',refund:'0',bankRefund:'500',bankAccountId:'bank',bankReference:'return-bank-transfer',futureCredit:'500'});
  Object.assign(items[2],{reducePayable:full?'3000':'1000',refund:'600',futureCredit:'400'});
  return {optIn:true as const,policy,requestId:'mixed-'+(full?'full':'partial')+'-request',effectiveDate:'2026-12-24',supplierReference:'supplier-credit-note',reason:'physical mixed goods returned',items};
}
const undo=(id:string)=>api.reverse({optIn:true,requestId:'reverse-'+id,id,effectiveDate:'2026-12-24',reason:'physically received back',physicallyReceived:true});
beforeEach(()=>{h.fault='';h.docWrites=0;h.receipts.clear();vi.stubEnv('NODE_ENV','test');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"a":["preturn","freight","advances","bank"]}');vi.stubEnv('XM_V5_PRETURN_DEVELOPMENT_POLICIES',JSON.stringify({a:policy}));seed();});
describe('XM-07-06 actual router, synthetic transaction executor only',()=>{
  it.each([false,true])('posts mixed serialized/accessory/part partial/full=%s with established cost, advance/cash/bank/credit then exact reverse',async full=>{
    const originals=structuredClone([h.rows.supplier_purchases,h.rows.supplier_payments,h.rows.xm_v2_freight_documents,h.rows.xm_v2_freight_liabilities]);
    const input=await offer(full),posted=await api.createMany(input);
    expect(posted.documents).toHaveLength(3);
    expect(h.rows.inventory.map(i=>[i.quantity,i.status])).toEqual(full?[[1,'returned'],[0,'returned'],[0,'returned']]:[[1,'returned'],[2,'in_stock'],[2,'in_stock']]);
    expect(h.rows.suppliers[0].balanceIQD).toBe(full?'1000':'5000');
    expect(h.rows.xm_v2_bank_movements.map(m=>m.signedAmount)).toEqual(['500']);expect(h.rows.cash_register_transactions.map(c=>c.amountIQD)).toEqual([600,400]);
    expect(h.rows.xm_v2_preturn_credits.map(c=>c.totalUnits).sort()).toEqual(['100','400','500']);
    expect(h.rows.expenses.map(e=>e.amountDinar).sort((a,b)=>a-b)).toEqual(full?[100,400,400]:[100,200,200]);
    expect(h.rows.xm_v2_preturn_documents.every(d=>JSON.parse(d.snapshotJson).batchRequestId===input.requestId)).toBe(true);
    expect(await api.createMany(input)).toEqual(posted);expect(h.rows.journal_entries).toHaveLength(3);
    for(const d of posted.documents){await undo(d.id);expect(await undo(d.id)).toMatchObject({status:'reversed'});}
    expect(h.rows.inventory.map(i=>[i.quantity,i.status])).toEqual([[1,'in_stock'],[4,'in_stock'],[4,'in_stock']]);
    expect(h.rows.suppliers[0].balanceIQD).toBe('7500');expect(h.rows.xm_v2_bank_movements.map(m=>m.signedAmount)).toEqual(['500','-500']);expect(h.rows.expenses.reduce((n,e)=>n+e.amountDinar,0)).toBe(0);
    expect(h.rows.xm_inventory_ledger.reduce((n,e)=>n+BigInt(e.valuationDeltaDinar),0n)).toBe(0n);expect(h.rows.xm_v2_preturn_credits.every(c=>c.status==='reversed')).toBe(true);
    for(const journal of h.rows.journal_entries)expect(h.rows.xm_v2_preturn_entries.filter(e=>e.postingId===journal.referenceId).reduce((n,e)=>n+BigInt(e.debitUnits)-BigInt(e.creditUnits),0n)).toBe(0n);
    expect([h.rows.supplier_purchases,h.rows.supplier_payments,h.rows.xm_v2_freight_documents,h.rows.xm_v2_freight_liabilities]).toEqual(originals);
  });
  it('allocates documented return credit against landed-cost purchase without cash then requires allocation reversal first',async()=>{
    const posted=await api.createMany(await offer()),phone=posted.documents.find(d=>d.creditId&&d.quantity===1)!,cashCount=h.rows.cash_register_transactions.length;
    const allocated=await api.allocateCredit({optIn:true,policy,requestId:'credit-allocation-request',creditId:phone.creditId!,purchaseId:'part',amount:'100',effectiveDate:'2026-12-24'});
    expect(h.rows.suppliers[0].balanceIQD).toBe('4900');expect(h.rows.cash_register_transactions).toHaveLength(cashCount);
    const snapshot=structuredClone(h.rows);await expect(undo(phone.id)).rejects.toThrow('تخصيص');expect(h.rows).toEqual(snapshot);
    await api.reverseAllocation({optIn:true,requestId:'undo-credit-allocation-request',id:allocated.id,effectiveDate:'2026-12-24',reason:'restore original supplier credit'});
    expect(h.rows.suppliers[0].balanceIQD).toBe('5000');expect(h.rows.xm_v2_preturn_credits.find(c=>c.id===phone.creditId).allocatedUnits).toBe('0');
    for(const d of posted.documents)await undo(d.id);expect(h.rows.suppliers[0].balanceIQD).toBe('7500');
  });
  it('returns full remaining bulk quantities after partial return and reverses both generations without cumulative cost drift',async()=>{
    const first=await api.createMany(await offer()),items=[];
    for(const purchaseId of ['accessory','part']){const s=await api.source({optIn:true,policy,purchaseId});expect(s).toMatchObject({priorQuantity:2,eligibleQuantity:2,originalUnitCostIqd:1100});items.push({purchaseId,inventoryId:s.inventoryId,expectedSnapshot:s.snapshot,quantity:2,mode:'full' as const,reducePayable:'2000',refund:'0',futureCredit:'0'});}
    const second=await api.createMany({optIn:true,policy,requestId:'remaining-full-request',items,effectiveDate:'2026-12-24',supplierReference:'remaining-credit-note',reason:'all remaining goods returned'});
    expect(h.rows.inventory.map(i=>i.status)).toEqual(['returned','returned','returned']);expect(h.rows.suppliers[0].balanceIQD).toBe('1000');
    for(const d of second.documents)await undo(d.id);for(const d of first.documents)await undo(d.id);
    expect(h.rows.inventory.map(i=>i.quantity)).toEqual([1,4,4]);expect(h.rows.suppliers[0].balanceIQD).toBe('7500');expect(h.rows.xm_inventory_ledger.reduce((n,e)=>n+BigInt(e.valuationDeltaDinar),0n)).toBe(0n);
  });
  it.each(['second-document','xm_v2_preturn_lines','xm_inventory_ledger','expenses'])('rolls back all mixed lines and receipt after %s',async fault=>{const input=await offer(),before=structuredClone(h.rows);h.fault=fault;await expect(api.createMany(input)).rejects.toThrow('Injected');expect(h.rows).toEqual(before);expect(h.receipts.size).toBe(0);});
  it.each(['policy','duplicate','ambiguous','stale','full-sold','missing-cost','reversal-entries','reversal-bank','reversal-movement'])('rejects invalid source or settlement %s without new effects',async kind=>{
    const input=await offer();
    if(kind.startsWith('reversal-')){const posted=await api.createMany(input),doc=posted.documents.find(d=>d.bankRefund==='500')!;if(kind==='reversal-entries')h.rows.xm_v2_preturn_entries.find(e=>e.postingId===doc.id).account='invented';else{const d=h.rows.xm_v2_preturn_documents.find(d=>d.id===doc.id),s=JSON.parse(d.snapshotJson);if(kind==='reversal-bank')s.refundSettlement.bank.operationId='other-return';else s.refundSettlement.bank.movementId='other-movement';d.snapshotJson=JSON.stringify(s);}const before=structuredClone(h.rows);await expect(undo(doc.id)).rejects.toThrow();expect(h.rows).toEqual(before);return;}
    if(kind==='policy')vi.stubEnv('XM_V5_PRETURN_DEVELOPMENT_POLICIES','{}');
    if(kind==='duplicate')input.items[1]={...input.items[0]};
    if(kind==='ambiguous')h.rows.supplier_payments.push({id:'unknown',storeId:'a',supplierId:'s',paymentCurrency:'IQD',amountOriginal:'1',paymentDate:'2026-12-22'});
    if(kind==='stale')input.items[0].expectedSnapshot='b'.repeat(64);
    if(kind==='full-sold'){input.items[1].mode='full';}
    if(kind==='missing-cost')h.rows.xm_v2_freight_allocations.pop();
    const before=structuredClone(h.rows);await expect(api.createMany(input)).rejects.toThrow();expect(h.rows).toEqual(before);expect(h.receipts.size).toBe(0);
  });
  it('refuses repeated inventory and aggregate payable before posting',()=>{
    const source=(id:string)=>({purchase:{id,storeId:'a',supplierId:'s',quantity:2},supplier:{id:'s'},item:{id:'i-'+id,productType:'accessory'},currency:'IQD',unitSupplier:100n,unitCost:100,priorQuantity:0,priorSupplier:0n,priorCost:0n,eligible:2,outstanding:150n,sourceOutstanding:200n,refundable:0n,snapshot:'a'.repeat(64)});
    const input=(id:string)=>({policy:'original-cost-v1',purchaseId:id,inventoryId:'i-'+id,expectedSnapshot:'a'.repeat(64),quantity:1,mode:'partial',reducePayable:'100',refund:'0',futureCredit:'0'} as any);
    expect(()=>calculatePreturnBatch([source('one'),source('two')],[input('one'),input('two')])).toThrow('مجموع خفض الذمة');
    expect(()=>calculatePreturnBatch([source('one'),source('two')],[input('one'),{...input('two'),inventoryId:'i-one'}])).toThrow('مكرر');
  });
});
describe('source validation for settlement/account evidence',()=>{
  const doc={id:'return',storeId:'a',currency:'USD',effectiveDate:'2026-12-24',reduceUnits:'1',refundUnits:'2',futureUnits:'1',supplierUnits:'4',cashId:'cash'};
  it('supports old cash-only snapshots without bank fabrication',()=>{expect(validatePreturnSettlement(doc,{})).toMatchObject({cash:2n,bank:0n});});
  it.each([null,{refundSettlement:{cashUnits:'1',bankUnits:'1',bank:{operationId:'other',accountId:'bank',movementId:'leg'}}},{refundSettlement:{cashUnits:'-1',bankUnits:'3'}},{refundSettlement:{cashUnits:'2',bankUnits:'0',bank:{accountId:'bank'}}}])('rejects corrupted settlement %#',snapshot=>{expect(()=>validatePreturnSettlement(doc,snapshot)).toThrow('تسوية');});
  it('requires each original account once for USD as well as IQD',()=>{
    const rows=[['supplier_payable','1','0'],['cash','2','0'],['supplier_credit','1','0'],['inventory_original_cost','0','4']].map(([account,debitUnits,creditUnits])=>({storeId:'a',postingId:'return',currency:'USD',effectiveDate:doc.effectiveDate,account,debitUnits,creditUnits}));
    validatePreturnEntries(doc,rows,{cash:2n,bank:0n,reduce:1n,future:1n},4n,0n);
    expect(()=>validatePreturnEntries(doc,[...rows,rows[0]],{cash:2n,bank:0n,reduce:1n,future:1n},4n,0n)).toThrow('بنود');
  });
  it.each(['null','[]','{"version":1}'])('rejects malformed link shape %s',details=>{expect(()=>decodePreturnPaymentLinks([{id:'a',storeId:'a',details}],'a')).toThrow('غير متطابق');});
  it('rejects invalid bank dates/currency and opening exposure before refund can mask it',()=>{
    const account={id:'bank',storeId:'a',currency:'IQD',openingDate:'2026-12-20',openingAmount:'-1',overdraftPolicy:'forbid'};
    expect(()=>projectPreturnBank(account,[],100n,'2026-12-24')).toThrow('افتتاح');
    expect(()=>projectPreturnBank({...account,openingAmount:'0',currency:'EUR'},[],1n,'2026-12-24')).toThrow('غير صالح');
    expect(()=>projectPreturnBank({...account,openingAmount:'0'},[{storeId:'a',accountId:'bank',effectiveDate:'2026-02-30',signedAmount:'1'}],1n,'2026-12-24')).toThrow('تاريخ');
  });
});
