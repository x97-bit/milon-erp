import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {db} from '../../../server/db.ts';
import {lockStoreFinance} from '../../../server/storeFinanceLock.ts';
import {addJournalEntry} from '../../../server/financePostingService.ts';
import {reverseV5BankDocument} from '../../../server/v5bankDocument.ts';
import {assertV6CRefundCapacity} from '../../../server/v6CReturnBank.ts';
import {v2bankRouter} from '../../../server/v2bankRouter.ts';
import {cashRegisterRouter} from '../../../server/cashRegisterRouter.ts';
import {salesRouter} from '../../../server/salesRouter.ts';
import {returnsRouter} from '../../../server/returnsRouter.ts';
import {inventoryRouter} from '../../../server/inventoryRouter.ts';

export default async function run({ctx,s,rows,storeA,date,key}:any){
  assert.equal(process.env.NODE_ENV,'test');assert.ok(process.env.XM_DISPOSABLE_LAB);
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['bank']});
  const c=ctx(),{user}=c,cash=cashRegisterRouter.createCaller(c),bank=v2bankRouter.createCaller(c),sales=salesRouter.createCaller(c),returns=returnsRouter.createCaller(c);
  await cash.openSession({requestId:key(),openingBalanceIQD:500000});
  const b=await bank.createAccount({requestId:key(),confirmed:true,name:'حساب اختبار الرد',kind:'bank',currency:'IQD',openingAmount:'1000000',openingDate:date,openingReference:key(),overdraftPolicy:'forbid'});
  const select=()=>({accountId:b.id,currency:'IQD' as const,reference:key(),confirmed:true as const});
  const name='ملحق اختبار السعة',item=await inventoryRouter.createCaller(c).create({requestId:key(),name,productType:'accessory',quantity:60,purchaseCurrency:'IQD',purchasePriceDinar:1000,purchasePricePerUnit:1000});
  async function sell(){
    const sale=await sales.create({requestId:key(),saleDate:date,sellerName:'Synthetic owner',paymentMethod:'electronic',items:[{inventoryId:item.id,productType:'accessory',name,quantity:10,priceDinar:10000}],saleType:'cash',guest:true,customerName:'عميل عابر',paymentReference:key(),bank:select()});
    const detail=await sales.getById(sale.id);
    return {id:sale.id,input:(quantity:number)=>({requestId:key(),saleId:sale.id,saleItemId:detail!.items[0].id,returnDate:date,quantity,refundAmountDinar:quantity*10000,reason:'استرجاع الملحق الموثق',bank:select()})};
  }
  const evidence:any[]=[];
  async function snap(){
    const hash=createHash('sha256');const counts:Record<string,number>={};
    for(const table of ['inventory','xm_inventory_ledger','returns','journal_entries','xm_operation_receipts','xm_v2_bank_movements','xm_v2_bank_operations','cash_register_transactions','sales','sale_items']){
      const records=await rows('SELECT * FROM '+table+' WHERE store_id=?',[storeA]);counts[table]=records.length;hash.update(JSON.stringify(records.map((x:any)=>JSON.stringify(x)).sort()));
    }
    return {balance:Number((await rows('SELECT a.opening_amount+COALESCE(SUM(m.signed_amount),0) n FROM xm_v2_bank_accounts a LEFT JOIN xm_v2_bank_movements m ON m.store_id=a.store_id AND m.account_id=a.id WHERE a.store_id=? AND a.id=? GROUP BY a.opening_amount',[storeA,b.id]))[0].n),counts,digest:hash.digest('hex')};
  }
  const cap=(sale:string,n:number)=>db.transaction(async tx=>{await lockStoreFinance(storeA,tx);await assertV6CRefundCapacity(tx,s,user,select(),'sale',[sale],n,undefined,'electronic');});
  // The sale/refund itself is not undone here. Exercise the linked bank service
  // with a native synthetic financial reversal, not a fabricated movement.
  async function undo(sale:string,type:string){
    const ids=await rows('SELECT id FROM journal_entries WHERE store_id=? AND reference_id=? AND entry_type=?',[storeA,sale,type]);assert.equal(ids.length,1);
    return db.transaction(async tx=>{
      await lockStoreFinance(storeA,tx);
      const [j]:any=await tx.select().from(s.journalEntries).where(eq(s.journalEntries.id,ids[0].id)).for('update');
      const id=key(),reason='عكس تمويل مختبري مرتبط بالأصل';
      const rev=await addJournalEntry({executor:tx,storeId:storeA,userId:user.userId,entryType:type+'_reversal',entryDate:date,description:reason,debitAmountIQD:Number(j.creditAmountIQD),creditAmountIQD:Number(j.debitAmountIQD),referenceType:'financial_reversal',referenceId:id});
      await tx.insert(s.financialReversals).values({id,storeId:storeA,sourceType:j.referenceType,sourceId:j.referenceId,sourceJournalEntryId:j.id,reversalJournalEntryId:rev.id,amountIQD:Number(j.creditAmountIQD)||Number(j.debitAmountIQD),amountUSD:'0',reversalDate:date,reason,reversedBy:user.userId});
      await reverseV5BankDocument(tx,user,{originalJournalEntryId:j.id,reversalJournalEntryId:rev.id,reference:key(),reason});
    });
  }
  async function unchanged(label:string,action:()=>Promise<any>){const before=await snap();await action();const after=await snap();assert.deepEqual(after,before);evidence.push({label,before,after});}
  const x=await sell();await cap(x.id,100000);
  await unchanged('100001 rejected by capacity',()=>assert.rejects(cap(x.id,100001),{code:'CONFLICT'}));
  const input=x.input(10),result=await returns.create(input);assert.equal((await snap()).balance,1000000);evidence.push({label:'100000 accepted',after:await snap()});
  await unchanged('lost response replay',async()=>assert.deepEqual(await returns.create(input),result));
  const y=await sell();await undo(y.id,'sale');assert.equal((await snap()).balance,1000000);
  await unchanged('reversed receipt',async()=>{await assert.rejects(cap(y.id,100000),{code:'CONFLICT'});await assert.rejects(returns.create(y.input(10)),{code:'CONFLICT'});});
  const z=await sell();await returns.create(z.input(2));await cap(z.id,80000);
  await unchanged('20000 used',()=>assert.rejects(cap(z.id,100000),{code:'CONFLICT'}));
  await undo(z.id,'sale_refund');await cap(z.id,100000);assert.equal((await snap()).balance,1100000);
  await unchanged('restore exactly once',async()=>{await assert.rejects(cap(z.id,100001),{code:'CONFLICT'});await assert.rejects(undo(z.id,'sale_refund'));});
  const r=await sell(),before=await snap();const attempts=await Promise.allSettled([returns.create(r.input(7)),returns.create(r.input(7))]);
  assert.equal(attempts.filter(a=>a.status==='fulfilled').length,1);const after=await snap();assert.equal(after.balance,before.balance-70000);assert.equal(after.counts.returns,before.counts.returns+1);await cap(r.id,30000);await assert.rejects(cap(r.id,30001),{code:'CONFLICT'});
  evidence.push({label:'70000 race',before,after,outcomes:attempts.map(a=>a.status==='fulfilled'?'accepted':a.reason.code)});
  return {evidence,scope:'synthetic linked financial reversal via reverseV5BankDocument, not a cash sale cancellation',remaining:30000};
}
