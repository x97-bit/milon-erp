import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../../../server/db.ts';
import { cashRegisterRouter } from '../../../server/cashRegisterRouter.ts';
import { inventoryRouter } from '../../../server/inventoryRouter.ts';
import { salesRouter } from '../../../server/salesRouter.ts';
import { returnsRouter } from '../../../server/returnsRouter.ts';
import { debtRouter } from '../../../server/debtRouter.ts';
import { installmentsInlineRouter } from '../../../server/installmentsInlineRouter.ts';
import { customerDirectoryRouter } from '../../../server/customerDirectoryRouter.ts';
import { customerViewRouter } from '../../../server/customerViewRouter.ts';
import { v2bankRouter } from '../../../server/v2bankRouter.ts';
import { operationRouter } from '../../../server/operationRouter.ts';
import { accountingRouter } from '../../../server/accountingRouter.ts';
import { lockStoreFinance } from '../../../server/storeFinanceLock.ts';
import { assertV6CRefundCapacity } from '../../../server/v6CReturnBank.ts';
import { addJournalEntry } from '../../../server/financePostingService.ts';
import { reverseV5BankDocument } from '../../../server/v5bankDocument.ts';

/** Real business callers + fresh MySQL 8, not transaction mocks. Run only with rc25/sql. */
export default async function run({ s, ctx, storeA, storeB, pool, rows, date, key }: any) {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.match(process.env.XM_DISPOSABLE_LAB!, /\/rc25\/db-[a-z0-9_-]{8}$/);
  const c=ctx(), user=c.user, cash=cashRegisterRouter.createCaller(c), bank=v2bankRouter.createCaller(c), sales=salesRouter.createCaller(c), ret=returnsRouter.createCaller(c), debts=debtRouter.createCaller(c), installments=installmentsInlineRouter.createCaller(c), directory=customerDirectoryRouter.createCaller(c), view=customerViewRouter.createCaller(c), status=operationRouter.createCaller(c), acc=accountingRouter.createCaller(c);
  const checks:any[]=[];
  await cash.openSession({requestId:key(),openingBalanceIQD:500000});
  const makeBank=(kind:'bank'|'wallet',suffix:string)=>bank.createAccount({requestId:key(),confirmed:true,name:'Refund '+kind+' '+suffix,kind,currency:'IQD',openingAmount:'1000000',openingDate:date,openingReference:key(),overdraftPolicy:'forbid'});
  const b=await makeBank('bank','original'), w=await makeBank('wallet','original'), wrong=await makeBank('bank','unfunded');
  const selection=(id=b.id)=>({accountId:id,currency:'IQD' as const,reference:key(),confirmed:true as const});
  const inventory=await inventoryRouter.createCaller(c).create({requestId:key(),name:'Refund acceptance accessory',productType:'accessory',quantity:200,purchaseCurrency:'IQD',purchasePriceDinar:1000,purchasePricePerUnit:1000});
  const tables=['returns','sales','sale_items','debts','installments','inventory','inventory_movements','journal_entries','journal_sequences','cash_register_transactions','xm_return_postings','xm_v2_bank_accounts','xm_v2_bank_operations','xm_v2_bank_movements','xm_operation_receipts','financial_reversals'];
  async function snapshot(){
    const hash=createHash('sha256'),counts:any={};
    for(const table of tables){const records=await rows('SELECT * FROM `'+table+'` WHERE store_id=?',[storeA]);counts[table]=records.length;hash.update(JSON.stringify(records.map((r:any)=>JSON.stringify(r)).sort()));}
    for(const [table,parent,fk] of [['debt_payments','debts','debt_id'],['installment_payments','installments','installment_id'],['debt_transactions','debts','debt_id'],['installment_transactions','installments','installment_id']]){
      const records=await rows('SELECT p.* FROM '+table+' p JOIN '+parent+' a ON a.id=p.'+fk+' WHERE a.store_id=?',[storeA]);counts[table]=records.length;hash.update(JSON.stringify(records.map((r:any)=>JSON.stringify(r)).sort()));
    }
    return {digest:hash.digest('hex'),counts};
  }
  async function unchanged(label:string,fn:()=>Promise<any>){const before=await snapshot();await fn();assert.deepEqual(await snapshot(),before,label);checks.push({label,unchanged:true});console.log('PASS refund',label);}
  async function metrics(){const accounts=await bank.list();return {cash:Number((await cash.activeSession())!.expectedIQD),bank:Number(accounts.find(a=>a.id===b.id)!.balance),wallet:Number(accounts.find(a=>a.id===w.id)!.balance)};}
  async function sqlProof(returnId:string){
    const [posting]=await rows('SELECT * FROM xm_return_postings WHERE store_id=? AND return_id=?',[storeA,returnId]);
    assert.ok(posting,'durable return posting');
    const payload=JSON.parse(posting.posting_json),ids=payload.effects.bankRefundJournalIds;
    const journals=await rows('SELECT id,entry_type,reference_type,reference_id,debit_amount_iqd,credit_amount_iqd FROM journal_entries WHERE store_id=? AND (reference_type=? AND reference_id=?'+(ids.length?' OR id IN ('+ids.map(()=>'?').join(',')+')':'')+') ORDER BY id',[storeA,'return',returnId,...ids]);
    const movements=ids.length?await rows('SELECT m.account_id,m.signed_amount,o.id operation_id,o.journal_entry_id FROM xm_v2_bank_movements m JOIN xm_v2_bank_operations o ON o.id=m.operation_id AND o.store_id=m.store_id WHERE m.store_id=? AND o.journal_entry_id IN ('+ids.map(()=>'?').join(',')+') ORDER BY m.account_id',[storeA,...ids]):[];
    const cashRows=await rows('SELECT id,direction,amount_iqd,reference_type,reference_id FROM cash_register_transactions WHERE store_id=? AND reference_type=? AND reference_id=?',[storeA,'return',returnId]);
    assert.equal(journals.filter((j:any)=>j.entry_type==='sale_return').length,1);
    assert.equal(movements.length,ids.length,'one original-account movement per electronic slice');
    for(const movement of movements){const j=journals.find((j:any)=>j.id===movement.journal_entry_id);assert.ok(j);assert.equal(Number(movement.signed_amount),-Number(j.credit_amount_iqd));assert.equal(Number(j.debit_amount_iqd),0);}
    return {returnId,payments:payload.payments,bankLinks:payload.effects.bankRefundLinks,journals,movements,cashRows};
  }
  async function recoveryProof(proof:any){
    const recovery=[];
    for(const movement of proof.movements){
      const records=await rows('SELECT f.source_journal_entry_id,f.reversal_journal_entry_id,j.entry_type,j.debit_amount_iqd,j.credit_amount_iqd,o.reversal_of,m.account_id,m.signed_amount FROM financial_reversals f JOIN journal_entries j ON j.id=f.reversal_journal_entry_id AND j.store_id=f.store_id JOIN xm_v2_bank_operations o ON o.journal_entry_id=j.id AND o.store_id=f.store_id JOIN xm_v2_bank_movements m ON m.operation_id=o.id AND m.store_id=f.store_id WHERE f.store_id=? AND f.source_journal_entry_id=?',[storeA,movement.journal_entry_id]);
      assert.equal(records.length,1,'exactly one linked electronic recovery');const r=records[0];assert.equal(r.account_id,movement.account_id);assert.equal(r.reversal_of,movement.operation_id);assert.equal(Number(r.signed_amount),-Number(movement.signed_amount));assert.equal(Number(r.debit_amount_iqd),Number(r.signed_amount));assert.equal(Number(r.credit_amount_iqd),0);assert.equal(r.entry_type,'sale_refund_reversal');recovery.push(r);
    }
    return recovery;
  }
  async function sell(type:'credit'|'partial'|'cash'|'installment'='credit',method='cash',total=100000,upfront=20000,accountId=b.id){
    const profile=type==='cash'?undefined:await directory.create({requestId:key(),name:'Refund customer '+key(),scope:'sale'});
    const balance=profile?await view.balance({id:profile.id}):undefined;
    const input:any={requestId:key(),saleDate:date,sellerName:'Synthetic owner',customerName:profile?.name||'Refund guest',paymentMethod:method,saleType:type,guest:!profile,items:[{inventoryId:inventory.id,productType:'accessory',name:'Refund acceptance accessory',quantity:10,priceDinar:total/10}],...(profile?{customerProfileId:profile.id,customerBalanceVersion:balance!.version}:{})};
    if(type==='partial')input.paidNow=upfront;
    if(type==='installment'){input.installmentMonths=10;input.installmentDownPayment=0;}
    if(method==='electronic'){input.paymentReference=key();input.bank=selection(accountId);}
    const doc=await sales.create(input),detail=await sales.getById(doc.id);assert.ok(detail);
    return {id:doc.id,detail,profile,input:(quantity:number,extra:any={})=>({requestId:key(),saleId:doc.id,saleItemId:detail.items[0].id,returnDate:date,quantity,refundAmountDinar:total/10*quantity,reason:'SQL refund acceptance',...extra})};
  }
  async function pay(doc:any,amount:number,method:string,accountId?:string){const common:any={requestId:key(),amount,paymentDate:date,paymentMethod:method,...(accountId?{bank:selection(accountId)}:{})};
    return doc.detail.saleType==='installment'?installments.addPayment({...common,installmentId:doc.detail.linkedInstallmentId,customerProfileId:doc.profile.id}):debts.recordPayment({...common,debtId:doc.detail.linkedDebtId,customerProfileId:doc.profile.id});
  }
  const split=()=>[{method:'cash',amountIQD:10000},{method:'transfer',amountIQD:25000,bank:selection()},{method:'card',amountIQD:15000,bank:selection(w.id)}];
  async function fund(doc:any,same=false){await pay(doc,30000,'cash');await pay(doc,50000,'transfer',b.id);await pay(doc,20000,same?'transfer':'card',w.id);}
  async function capacity(doc:any,amount:number,accountId=b.id,type='debt_payment'){
    const isInstallment=type==='installment_payment';
    const ids=type==='sale'?[doc.id]:(await rows('SELECT id FROM '+(isInstallment?'installment_payments':'debt_payments')+' WHERE '+(isInstallment?'installment_id':'debt_id')+'=?',[isInstallment?doc.detail.linkedInstallmentId:doc.detail.linkedDebtId])).map((r:any)=>r.id);
    return db.transaction(async tx=>{await lockStoreFinance(storeA,tx);return assertV6CRefundCapacity(tx,s,user,selection(accountId),type,ids,amount);});
  }
  async function reverse(doc:any){const input={requestId:key(),id:doc.id,reversalDate:date,reason:'Recovered original refund through exact channels',confirmRefundRecovered:true as const};const result=await ret.reverse(input);await unchanged('reversal replay',async()=>assert.deepEqual(await ret.reverse(input),result));return result;}
  const mandatory=await sell();await fund(mandatory);const funded=await metrics();
  await unchanged('ambiguous split rejected',()=>assert.rejects(ret.create(mandatory.input(5))));
  await unchanged('wrong original account rejected',()=>assert.rejects(ret.create(mandatory.input(5,{refundAllocations:[{method:'cash',amountIQD:10000},{method:'transfer',amountIQD:25000,bank:selection(wrong.id)},{method:'card',amountIQD:15000,bank:selection(w.id)}]}))));
  const input=mandatory.input(5,{refundAllocations:split()}),refunded=await ret.create(input),after=await metrics();
  assert.deepEqual(after,{cash:funded.cash-10000,bank:funded.bank-25000,wallet:funded.wallet-15000});
  console.log('PASS refund mandatory payout',JSON.stringify({funded,after}));
  const mandatoryProof=await sqlProof(refunded.id);
  assert.deepEqual(mandatoryProof.payments.map((p:any)=>Number(p.amount)).sort((a:number,b:number)=>a-b),[-25000,-15000,-10000]);
  assert.deepEqual(Object.fromEntries(mandatoryProof.movements.map((m:any)=>[m.account_id,Number(m.signed_amount)])),{[b.id]:-25000,[w.id]:-15000});
  assert.equal(mandatoryProof.cashRows.length,1);assert.equal(mandatoryProof.cashRows[0].direction,'out');assert.equal(Number(mandatoryProof.cashRows[0].amount_iqd),10000);
  await capacity(mandatory,25000);await capacity(mandatory,5000,w.id);
  await unchanged('bank capacity 25001 rejected',()=>assert.rejects(capacity(mandatory,25001),{code:'CONFLICT'}));
  await unchanged('wallet capacity 5001 rejected',()=>assert.rejects(capacity(mandatory,5001,w.id),{code:'CONFLICT'}));
  await unchanged('remaining cash capacity 20000 rejects 30000 payout',()=>assert.rejects(ret.create(mandatory.input(5,{refundAllocations:[{method:'cash',amountIQD:30000},{method:'transfer',amountIQD:15000,bank:selection()},{method:'card',amountIQD:5000,bank:selection(w.id)}]})),{code:'CONFLICT'}));
  await unchanged('remaining wallet capacity rejects actual payout',()=>assert.rejects(ret.create(mandatory.input(5,{refundAllocations:[{method:'cash',amountIQD:20000},{method:'transfer',amountIQD:24999,bank:selection()},{method:'card',amountIQD:5001,bank:selection(w.id)}]})),{code:'CONFLICT'}));
  await unchanged('underallocated refund rejected',()=>assert.rejects(ret.create(mandatory.input(5,{refundAllocations:[{method:'cash',amountIQD:10000},{method:'transfer',amountIQD:25000,bank:selection()}]})),{code:'CONFLICT'}));
  const receipts=await rows('SELECT payment_method,SUM(amount) amount FROM debt_payments WHERE debt_id=? GROUP BY payment_method ORDER BY payment_method',[mandatory.detail.linkedDebtId]);
  assert.deepEqual(Object.fromEntries(receipts.map((r:any)=>[r.payment_method,Number(r.amount)])),{card:5000,cash:20000,transfer:25000});
  const report=await acc.reports.dailyMoney({date});
  assert.ok(report.movements.some((m:any)=>m.amountIQD===25000&&m.direction==='out'));
  assert.equal(report.totals.cash.inIQD,30000);assert.equal(report.totals.cash.outIQD,10000);
  assert.equal(report.totals.nonCash.inIQD,70000);assert.equal(report.totals.nonCash.outIQD,40000);
  const accountAfter=(await rows('SELECT total_amount,paid_amount,remaining_amount FROM debts WHERE store_id=? AND id=?',[storeA,mandatory.detail.linkedDebtId]))[0];
  assert.deepEqual(Object.values(accountAfter).map(Number),[50000,50000,0]);
  assert.equal((await status.status({kind:'returns.create',requestId:input.requestId})).state,'committed');
  await unchanged('lost response exact replay',async()=>assert.deepEqual(await ret.create(input),refunded));
  await unchanged('changed payload same request conflicts',()=>assert.rejects(ret.create({...input,quantity:4}),{code:'CONFLICT'}));
  await unchanged('other store rejects return',()=>assert.rejects(returnsRouter.createCaller(ctx(storeB)).create({...input,requestId:key()})));
  const undone=await reverse(refunded);assert.deepEqual(await metrics(),funded);await capacity(mandatory,50000);await capacity(mandatory,20000,w.id);
  const twiceBefore=await snapshot();
  assert.deepEqual(await ret.reverse({requestId:key(),id:refunded.id,reversalDate:date,reason:'Recovered original refund through exact channels',confirmRefundRecovered:true}),undone);
  const twiceAfter=await snapshot();assert.deepEqual(await metrics(),funded);
  for(const table of Object.keys(twiceBefore.counts))assert.equal(twiceAfter.counts[table],twiceBefore.counts[table]+(table==='xm_operation_receipts'?1:0),table+' duplicate reversal');
  const restoredReport=await acc.reports.dailyMoney({date});assert.equal(restoredReport.totals.cash.netIQD,30000);assert.equal(restoredReport.totals.nonCash.netIQD,70000);
  checks.push({label:'new reversal request creates only acknowledgement receipt, no money movement',exactlyOnce:true});
  const mandatoryRecovery=await recoveryProof(mandatoryProof),restoredReceipts=await rows('SELECT payment_method,SUM(amount) amount FROM debt_payments WHERE debt_id=? GROUP BY payment_method',[mandatory.detail.linkedDebtId]);
  assert.deepEqual(Object.fromEntries(restoredReceipts.map((r:any)=>[r.payment_method,Number(r.amount)])),{cash:30000,transfer:50000,card:20000});
  checks.push({label:'mandatory 30000/50000/20000 -> 10000/25000/15000',funded,after,remaining:{cash:20000,bank:25000,wallet:5000},restored:await metrics(),receiptTotals:receipts,restoredReceipts,reportTotals:report.totals,sql:mandatoryProof,recovery:mandatoryRecovery});

  // Same method, different accounts: account proof, not a shared method balance.
  const shared=await sell();await fund(shared,true);const sharedSplit=split();sharedSplit[2].method='transfer';
  await unchanged('last account fails despite sufficient shared-method balance; full SQL rollback',()=>assert.rejects(ret.create(shared.input(5,{refundAllocations:[{method:'cash',amountIQD:10000},{method:'transfer',amountIQD:19999,bank:selection()},{method:'transfer',amountIQD:20001,bank:selection(w.id)}]})),{code:'CONFLICT'}));
  const sharedBefore=await metrics();const sharedReturn=await ret.create(shared.input(5,{refundAllocations:sharedSplit}));await capacity(shared,25000);await capacity(shared,5000,w.id);await reverse(sharedReturn);assert.deepEqual(await metrics(),sharedBefore);checks.push({label:'two accounts share transfer method',passed:true});

  // One document releases collected debt AND the distinct electronic down payment.
  const mixed=await sell('partial','electronic',120000,20000);await fund(mixed);const mixedBefore=await metrics();
  const mixedReturn=await ret.create(mixed.input(10,{bank:selection(),refundAllocations:[{method:'cash',amountIQD:30000},{method:'transfer',amountIQD:50000,bank:selection()},{method:'card',amountIQD:20000,bank:selection(w.id)}]}));
  const mixedAfter=await metrics();assert.deepEqual(mixedAfter,{cash:mixedBefore.cash-30000,bank:mixedBefore.bank-70000,wallet:mixedBefore.wallet-20000});assert.equal(mixedReturn.effects.bankRefundJournalIds.length,3);
  const mixedProof=await sqlProof(mixedReturn.id);assert.equal(mixedProof.movements.length,3);assert.deepEqual(mixedProof.movements.map((m:any)=>Number(m.signed_amount)).sort((a:number,b:number)=>a-b),[-50000,-20000,-20000]);
  await reverse(mixedReturn);assert.deepEqual(await metrics(),mixedBefore);await capacity(mixed,20000,b.id,'sale');checks.push({label:'same document excess 100000 plus upfront 20000',before:mixedBefore,after:mixedAfter,restored:await metrics(),bankSlices:3,sql:mixedProof,recovery:await recoveryProof(mixedProof)});

  const upfrontOnly=await sell('partial','electronic',120000,20000,w.id),upfrontBefore=await metrics();
  await unchanged('unpaid debt cannot be used as refund funding',()=>assert.rejects(ret.create(upfrontOnly.input(10,{bank:selection(w.id),refundAllocations:[{method:'cash',amountIQD:100000}]})),{code:'CONFLICT'}));
  const upfrontReturn=await ret.create(upfrontOnly.input(10,{bank:selection(w.id)})),upfrontProof=await sqlProof(upfrontReturn.id);
  assert.deepEqual(await metrics(),{...upfrontBefore,wallet:upfrontBefore.wallet-20000});assert.equal(upfrontProof.cashRows.length,0);assert.equal(upfrontProof.movements.length,1);assert.equal(Number(upfrontProof.movements[0].signed_amount),-20000);
  await reverse(upfrontReturn);assert.deepEqual(await metrics(),upfrontBefore);checks.push({label:'electronic down payment only; unpaid debt reduced without invented payout',sql:upfrontProof,recovery:await recoveryProof(upfrontProof)});

  const pendingSale=await sell('cash','electronic',100000,20000,w.id),pendingBefore=await metrics();
  const pending=await ret.create(pendingSale.input(2,{status:'pending'}));assert.deepEqual(await metrics(),pendingBefore);
  await unchanged('pending electronic return wrong account rejects approval',()=>assert.rejects(ret.updateStatus({requestId:key(),id:pending.id,status:'completed',bank:selection(wrong.id)}),{code:'CONFLICT'}));
  const approvalInput={requestId:key(),id:pending.id,status:'completed' as const,bank:selection(w.id)},approval=await ret.updateStatus(approvalInput);
  await unchanged('electronic approval lost-response replay',async()=>assert.deepEqual(await ret.updateStatus(approvalInput),approval));
  assert.deepEqual(await metrics(),{...pendingBefore,wallet:pendingBefore.wallet-20000});const pendingProof=await sqlProof(pending.id);assert.equal(pendingProof.cashRows.length,0);await reverse(pending);assert.deepEqual(await metrics(),pendingBefore);checks.push({label:'pending electronic wallet return approval and recovery',sql:pendingProof,recovery:await recoveryProof(pendingProof)});

  const inst=await sell('installment');await fund(inst);const instBefore=await metrics();const instReturn=await ret.create(inst.input(5,{refundAllocations:split()}));const instProof=await sqlProof(instReturn.id);assert.deepEqual(await metrics(),{cash:instBefore.cash-10000,bank:instBefore.bank-25000,wallet:instBefore.wallet-15000});await capacity(inst,25000,b.id,'installment_payment');await capacity(inst,5000,w.id,'installment_payment');await reverse(instReturn);assert.deepEqual(await metrics(),instBefore);checks.push({label:'installment split refund and recovery',passed:true,sql:instProof,recovery:await recoveryProof(instProof)});

  const race=await sell('cash','electronic'),raceBefore=await metrics();
  const originalGet=pool.getConnection,threads:number[]=[];let release!:()=>void;const gate=new Promise<void>(r=>release=r),watch=setTimeout(()=>release(),7000);
  pool.getConnection=async()=>{const cn=await originalGet.call(pool);if(threads.length<2){threads.push(cn.threadId);if(threads.length===2)release();await gate;assert.equal(threads.length,2,'two independent concurrent connections');}return cn;};
  let outcomes:PromiseSettledResult<any>[];
  const raceInputs=[race.input(7,{bank:selection()}),race.input(7,{bank:selection()})];
  try{outcomes=await Promise.allSettled(raceInputs.map(i=>ret.create(i)));}finally{pool.getConnection=originalGet;clearTimeout(watch);}
  assert.equal(new Set(threads).size,2);assert.equal(outcomes!.filter(r=>r.status==='fulfilled').length,1);assert.deepEqual(await metrics(),{...raceBefore,bank:raceBefore.bank-70000});await capacity(race,30000,b.id,'sale');await unchanged('race remaining 30001 rejected',()=>assert.rejects(capacity(race,30001,b.id,'sale'),{code:'CONFLICT'}));
  const accepted=outcomes!.find((r):r is PromiseFulfilledResult<any>=>r.status==='fulfilled')!.value,raceProof=await sqlProof(accepted.id);
  assert.equal(raceProof.cashRows.length,0);assert.equal(raceProof.movements.length,1);assert.equal(Number(raceProof.movements[0].signed_amount),-70000);
  const raceRecords=await rows('SELECT id,status,quantity,`refundAmountDinar` refund_amount_dinar FROM returns WHERE store_id=? AND `saleId`=?',[storeA,race.id]);assert.equal(raceRecords.length,1);assert.equal(raceRecords[0].quantity,7);assert.equal(raceRecords[0].refund_amount_dinar,70000);
  const raceReceipts=await rows('SELECT request_id FROM xm_operation_receipts WHERE store_id=? AND operation_type=? AND request_id IN (?,?)',[storeA,'returns.create',...raceInputs.map(i=>i.requestId)]);assert.equal(raceReceipts.length,1);assert.equal(raceReceipts[0].request_id,raceInputs[outcomes!.findIndex(r=>r.status==='fulfilled')].requestId);
  checks.push({label:'two 70000 refunds vs 100000',threads,outcomes:outcomes!.map(r=>r.status==='fulfilled'?'accepted':r.reason.code),remaining:30000,sql:raceProof,raceRecords,raceReceipts});

  // Drop the COMMIT acknowledgement, not the transaction. A durable receipt must recover it.
  const lost=await sell('cash','electronic'),lostInput=lost.input(2,{bank:selection()}),lostBefore=await metrics();let dropped=false;
  const restorers:Array<()=>void>=[];
  pool.getConnection=async()=>{const cn=await originalGet.call(pool),q=cn.query;cn.query=async function(...args:any[]){const result=await q.apply(cn,args);const sql=String(args[0]?.sql??args[0]);if(!dropped&&/^commit\s*;?$/i.test(sql)){dropped=true;const e:any=new Error('Injected lost COMMIT acknowledgement');e.code='ECONNRESET';throw e;}return result;};restorers.push(()=>{cn.query=q;});return cn;};
  try{await assert.rejects(ret.create(lostInput));}finally{pool.getConnection=originalGet;restorers.forEach(f=>f());}
  assert.ok(dropped);assert.equal((await status.status({kind:'returns.create',requestId:lostInput.requestId})).state,'committed');const durable=await snapshot(),recovered=await ret.create(lostInput);assert.ok(recovered.id);assert.deepEqual(await snapshot(),durable);assert.equal((await metrics()).bank,lostBefore.bank-20000);checks.push({label:'connection loss after COMMIT acknowledgement and receipt recovery',dropped,exactlyOne:true});

  // Linked native reversal of a positive original receipt; never relabel it as new funding.
  const reversed=await sell('cash','electronic');
  await db.transaction(async tx=>{await lockStoreFinance(storeA,tx);const [j]:any=await tx.select().from(s.journalEntries).where(eq(s.journalEntries.referenceId,reversed.id)).for('update');assert.equal(j.entryType,'sale');const id=key(),reason='Synthetic native receipt reversal';const r=await addJournalEntry({executor:tx,storeId:storeA,userId:user.userId,entryType:'sale_reversal',entryDate:date,description:reason,creditAmountIQD:Number(j.debitAmountIQD),referenceType:'financial_reversal',referenceId:id});await tx.insert(s.financialReversals).values({id,storeId:storeA,sourceType:'sale',sourceId:reversed.id,sourceJournalEntryId:j.id,reversalJournalEntryId:r.id,amountIQD:Number(j.debitAmountIQD),amountUSD:'0',reversalDate:date,reason,reversedBy:user.userId});await reverseV5BankDocument(tx,user,{originalJournalEntryId:j.id,reversalJournalEntryId:r.id,reference:key(),reason});});
  await unchanged('refund after positive original receipt reversal',async()=>{await assert.rejects(capacity(reversed,10000,b.id,'sale'),{code:'CONFLICT'});await assert.rejects(ret.create(reversed.input(1,{bank:selection()})),{code:'CONFLICT'});});
  const {externalMaintenanceRouter}=await import('../../../server/maintenanceRouter.ts');
  const maint=externalMaintenanceRouter.createCaller(c),serviceCustomer=await directory.create({requestId:key(),name:'Electronic advance '+key(),scope:'maintenance'});
  const repair=await maint.simpleReceive({clientRequestId:key(),customerProfileId:serviceCustomer.id,customerName:serviceCustomer.name,deviceModel:'Refund advance fixture',issueDescription:'Synthetic accepted repair',privacyAcknowledged:true,pricing:{partSource:'none',quantity:1,partCharge:0,laborCharge:100000,actualLaborCost:0}});
  const service=(action:'deposit'|'refund',amountIqd:number,accountId=b.id)=>({requestId:key(),id:repair.record.id,action,amountIqd,paymentMethod:'card' as const,bank:selection(accountId),paymentReference:key(),effectiveDate:date,...(action==='refund'?{reason:'Refund electronic advance to evidenced original account'}:{})});
  const advanceBefore=await metrics();await maint.servicePayment(service('deposit',40000));
  await unchanged('electronic advance wrong account rejected',()=>assert.rejects(maint.servicePayment(service('refund',10000,wrong.id)),{code:'CONFLICT'}));
  const advanceInput=service('refund',15000),advance=await maint.servicePayment(advanceInput);
  await unchanged('electronic advance refund replay',async()=>assert.deepEqual(await maint.servicePayment(advanceInput),advance));
  assert.equal((await metrics()).bank,advanceBefore.bank+25000);assert.equal((await metrics()).cash,advanceBefore.cash);
  assert.equal((await maint.customerPaymentHistory({id:repair.record.id})).netServiceDepositIqd,25000);
  await unchanged('electronic advance capacity exhausted',()=>assert.rejects(maint.servicePayment(service('refund',25001)),{code:'CONFLICT'}));
  checks.push({label:'electronic advance with original receipt',deposited:40000,refunded:15000,remaining:25000,cashUnchanged:true});
  for(const accountId of [b.id,w.id]){const statement=await bank.statement({accountId,from:date,to:date});assert.ok(statement.history.every(r=>r.provenanceValid),'bank statement provenance');checks.push({label:'bank statement proof',kind:accountId===b.id?'bank':'wallet',movements:statement.history.length,closing:statement.closing});}
  return {id:'refund',engine:'MySQL 8 isolated fresh lab',method:'real tRPC callers; SQL observer; two independent pool connections; injected post-COMMIT response loss',checks,final:await metrics(),sqlCounts:(await snapshot()).counts,limitations:['Positive original reversal uses a synthetic linked financial reversal through production services, not a sale cancellation.']};
}
