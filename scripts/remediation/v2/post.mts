import assert from 'node:assert/strict';
import {verifyRestoredFileOwnership,verifyRestoredFileContent,type RestoredFileEvidence} from '../../../server/v4backupPostFiles.ts';
import {execFileSync} from 'node:child_process';
export default async function run({ctx,rows,key,date}:any){
 const {storeA:store,result}=JSON.parse(process.env.V2_RECOVERY_CONTEXT!);
 const {readFile}=await import('node:fs/promises');const {createHash}=await import('node:crypto');
 const {join}=await import('node:path');const {tmpdir}=await import('node:os');
 const sha=(b:string|Buffer)=>createHash('sha256').update(b).digest('hex');
 const files=result.files as RestoredFileEvidence[];
 assert.ok(Array.isArray(files)&&files.length>=7);
 assert.match(result.fileFolder,/^xmfile-dst-[A-Za-z0-9_-]{6}$/);
 assert.equal(new Set(files.map(f=>f.key)).size,files.length);
 assert.ok(new Set(files.map(f=>f.storeId)).size>=2);
 assert.ok(files.some(f=>f.kind==='maintenance'&&f.size>500000));
 assert.ok(files.filter(f=>f.kind==='invoice').length>=2);
 assert.ok(files.some(f=>f.kind==='warranty'));
 let bytesTotal=0;const fileChecks=[];
 for(const file of files){
   await verifyRestoredFileOwnership(file,rows);
   const bytes=await readFile(join(tmpdir(),result.fileFolder,sha(file.key)));
   verifyRestoredFileContent(file,bytes);bytesTotal+=bytes.length;
   if(file.contentType==='application/pdf'){
     const text=execFileSync('pdftotext',['-','-'],{input:bytes,maxBuffer:32768}).toString();
     assert.match(text,file.kind==='invoice'?/Invoice recovery/:/Warranty recovery/);
     if(file.kind==='invoice')assert.match(text,/page 2/);
   }
   fileChecks.push({kind:file.kind,storeId:file.storeId,recordId:file.recordId,size:bytes.length,ownership:true,readable:true});
 }
 return {fileVerified:true,fileChecks,bytes:bytesTotal,...await verifyAfterRestore({ctx,rows,key,date})};
}
export async function verifyAfterRestore({ctx,rows,key,date}:any){
 const {storeA:store,result}=JSON.parse(process.env.V2_RECOVERY_CONTEXT!);
 const {day,fence}=result;
 const actor=ctx(store);
 const [{links,orphans}]=await rows('SELECT COUNT(*) AS links,SUM(s.id IS NULL) AS orphans FROM xm_v2_party_legs l LEFT JOIN xm_v2_party_settlements s ON l.store_id=s.store_id AND l.settlement_id=s.id');
 assert.ok(links>0);assert.equal(links,result.legs);assert.equal(Number(orphans),0);
 const {v2stockRouter}=await import('../../../server/v2stockRouter.ts');
 const stockResults=[];
 for(const o of await rows('SELECT store_id,identity FROM xm_v2_stock_openings ORDER BY store_id,identity')){
   process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[o.store_id]:['stock']});
   const match=await v2stockRouter.createCaller(ctx(o.store_id)).reconcile({identity:o.identity});
   stockResults.push({kind:o.identity.split(':')[0],verified:match.verified,expected:match.reconstructed,unposted:match.unposted});
 }
 assert.ok(stockResults.every(r=>r.verified && r.unposted===0));
 assert.ok(stockResults.some(r=>r.verified&&r.kind==='inventory'));
 assert.ok(stockResults.some(r=>r.verified&&r.kind==='legacy_accessory'));

 const {operationRouter}=await import('../../../server/operationRouter.ts');
 const {salesRouter}=await import('../../../server/salesRouter.ts');
 const {accountingRouter}=await import('../../../server/accountingRouter.ts');
 const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
 const value=async(sql:string)=>Number((await rows(sql,[store]))[0].v);
 async function totals(){
   return {cash:await value("SELECT SUM(IF(direction='in',1,-1)*amount_iqd) v FROM cash_register_transactions WHERE store_id=?"),inventory:await value("SELECT SUM(quantity*total_cost_dinar) v FROM inventory WHERE product_type='phone' AND status IN ('available','in_stock') AND store_id=?"),phones:await value("SELECT SUM(quantity) v FROM inventory WHERE product_type='phone' AND status IN ('available','in_stock') AND store_id=?"),customer:await value('SELECT SUM(remaining_amount) v FROM debts WHERE store_id=?'),supplier:await value('SELECT SUM(balance_iqd) v FROM suppliers WHERE store_id=?'),carrier:await value('SELECT SUM(pending_balance_dinar) v FROM delivery_companies WHERE store_id=?'),sales:await value('SELECT COUNT(*) v FROM sales WHERE store_id=?'),journal:await value('SELECT COUNT(*) v FROM journal_entries WHERE store_id=?'),receipts:await value('SELECT COUNT(*) v FROM xm_operation_receipts WHERE store_id=?')};
 }
 const before=await totals();assert.deepEqual([before.cash,before.inventory,before.phones,before.customer,before.supplier,before.carrier],[145000,1400000,7,160000,1500000,0]);
 assert.equal((await operationRouter.createCaller(actor).status(fence)).state,'cancelled');
 const old=await salesRouter.createCaller(actor).create(day.cashInput);assert.equal(old.id,day.receiptId);
 assert.deepEqual(await totals(),before);
 if(result.accountSpec){
   process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[store]:['bank']});
   const {v2bankRouter}=await import('../../../server/v2bankRouter.ts');
   const bank=v2bankRouter.createCaller(actor);
   const accounts=await bank.list();assert.equal(accounts.length,1);
   assert.equal(accounts[0].balance,'111.25');assert.equal(accounts[0].id,result.bankId);
   assert.equal((await bank.createAccount(result.accountSpec)).id,result.bankId);
   assert.deepEqual(await bank.list(),accounts);assert.deepEqual(await totals(),before);
 }
 const cash=cashRegisterRouter.createCaller(actor);
 await cash.openSession({requestId:key(),openingBalanceIQD:145000});
 const mutation={requestId:key(),category:'other' as const,description:'Post-restore test',amountDinar:1000,expenseDate:date,paymentMethod:'cash' as const};
 const expenses=accountingRouter.createCaller(actor).expenses;
 const posted=await expenses.create(mutation);assert.equal((await expenses.create(mutation)).id,posted.id);
 const after=await totals();assert.equal(after.cash,144000);assert.equal(after.receipts,before.receipts+2);assert.equal(after.sales,before.sales);assert.equal(after.inventory,before.inventory);
 const correction={id:posted.id,reason:'عكس مصروف تجريبي بعد استعادة مستقلة',refundConfirmed:true as const,requestId:key()};
 const reversal=await expenses.reverse(correction);assert.equal(reversal.sourceId,posted.id);
 const reversed=await totals();assert.equal(reversed.cash,before.cash);assert.equal(reversed.inventory,before.inventory);
 assert.equal(reversed.customer,before.customer);assert.equal(reversed.supplier,before.supplier);
 assert.deepEqual(await expenses.reverse(correction),reversal);assert.deepEqual(await totals(),reversed);
 const close=await cash.closeSession({requestId:key(),closingBalanceIQD:145000,closingBalanceUSD:0});assert.equal(close.differenceIQD,0);
 return {links,orphans:Number(orphans),stockResults,before,after,bankUSD:result.bankUSD,bankReplayVerified:!!result.accountSpec,oldSaleReplayUnchanged:true,fencePreserved:true,newExpenseOnce:true,reversalOnce:true,reversed,difference:close.differenceIQD};
}
