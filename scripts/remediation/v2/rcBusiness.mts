import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

/** Voucher-only acceptance; launched solely by rc25/sql + guarded rcMysql. No DDL or historical writes. */
export default async function run({ctx,storeA,storeB,rows,date,key,conn}:any) {
  assert.equal(process.env.NODE_ENV,'test');
  assert.match(process.env.XM_DISPOSABLE_LAB!,/\/rc25\/db-[a-z0-9_-]{8}$/);
  process.env.MILON_UNIFIED_PARTIES='1';
  process.env.MILON_PARTY_FINANCE='1';
  const {partyVouchersRouter}=await import('../../../server/partyVouchers.ts');
  const {partyDirectoryRouter}=await import('../../../server/partyDirectory.ts');
  const {customerDirectoryRouter}=await import('../../../server/customerDirectoryRouter.ts');
  const {suppliersListRouter}=await import('../../../server/supplierRouter.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {unifiedRouter}=await import('../../../server/unifiedRouter.ts');
  const {v2partyRouter}=await import('../../../server/v2partyRouter.ts');
  const c=ctx(),api=partyVouchersRouter.createCaller(c),directory=partyDirectoryRouter.createCaller(c),unified=unifiedRouter.createCaller(c);
  const [ddl]=await rows('SHOW CREATE TABLE xm_party_vouchers');
  const originalDDL=JSON.stringify(ddl);
  assert.match(originalDDL,/xm_pv_kind_ck/);assert.match(originalDDL,/receipt/);assert.doesNotMatch(originalDDL,/advance/);
  await cashRegisterRouter.createCaller(c).openSession({requestId:key(),openingBalanceIQD:100000,openingBalanceUSD:100});
  const party=await directory.create({requestId:key(),kind:'person',name:'Voucher acceptance '+storeA,category:'other',phone:'',address:'',note:''});
  const customer=await customerDirectoryRouter.createCaller(c).create({requestId:key(),name:'Voucher customer '+storeA,scope:'sale'});
  const supplierName='Voucher supplier '+storeA;
  const supplier=await suppliersListRouter.createCaller(c).create({name:supplierName,preferredCurrency:'IQD'});
  const customerReview=await directory.check({name:customer.name,phone:''});
  const linked=await directory.create({requestId:key(),review:customerReview.version,kind:'person',name:customer.name,category:'other',phone:'',address:'',note:''});
  let detail=await directory.detail({key:'party:'+linked.id});
  await directory.link({id:linked.id,version:detail.profile!.version,sourceKey:'customer:'+customer.id,expectedName:customer.name,confirmed:true});
  const supplierReview=await directory.check({name:supplierName,phone:''});
  const supplierParty=await directory.create({requestId:key(),review:supplierReview.version,kind:'person',name:supplierName,category:'other',phone:'',address:'',note:''});
  detail=await directory.detail({key:'party:'+supplierParty.id});
  await directory.link({id:supplierParty.id,version:detail.profile!.version,sourceKey:'supplier:'+supplier.id,expectedName:supplierName,confirmed:true});
  const tables=['xm_party_vouchers','xm_party_advances','xm_party_settlements','cash_register_transactions','journal_entries','journal_sequences','xm_operation_receipts','xm_v2_party_vouchers','xm_v2_party_advances','xm_v2_party_settlements','suppliers','store_customers'];
  async function snapshot(){const hash=createHash('sha256'),counts:any={};for(const table of tables){const rs=await rows('SELECT * FROM `'+table+'` WHERE store_id=?',[storeA]);counts[table]=rs.length;hash.update(JSON.stringify(rs.map((r:any)=>JSON.stringify(r)).sort()));}return {digest:hash.digest('hex'),counts};}
  const checks:any[]=[];
  async function unchanged(label:string,fn:()=>Promise<any>){const before=await snapshot();await fn();assert.deepEqual(await snapshot(),before,label);checks.push({label,unchanged:true});}
  async function proof(id:string,kind:string,direction:string,amount:string,currency:string,table='xm_party_vouchers'){
    const vs=await rows('SELECT * FROM `'+table+'` WHERE store_id=? AND id=?',[storeA,id]);assert.equal(vs.length,1);const v=vs[0];assert.equal(v.kind,kind);assert.equal(v.direction,direction);assert.equal(v.currency,currency);assert.equal(Number(v.amount),Number(amount));
    const cash=await rows('SELECT * FROM cash_register_transactions WHERE store_id=? AND id=?',[storeA,v.cash_transaction_id]);
    const journal=await rows('SELECT * FROM journal_entries WHERE store_id=? AND id=?',[storeA,v.journal_entry_id]);assert.equal(cash.length,1);assert.equal(journal.length,1);
    const cr=cash[0],j=journal[0],iqd=currency==='IQD'?Number(amount):0,usd=currency==='USD'?Number(amount):0;
    assert.equal(cr.reference_id,id);assert.equal(j.reference_id,id);assert.equal(cr.direction,direction);assert.equal(cr.session_id,v.session_id);assert.equal(j.sequence_number,v.journal_sequence);
    assert.equal(Number(cr.amount_iqd),iqd);assert.equal(Number(cr.amount_usd),usd);
    assert.equal(Number(j.debit_amount_iqd),direction==='in'?iqd:0);assert.equal(Number(j.credit_amount_iqd),direction==='out'?iqd:0);
    assert.equal(Number(j.debit_amount_usd),direction==='in'?usd:0);assert.equal(Number(j.credit_amount_usd),direction==='out'?usd:0);
    return {id,kind,direction,currency,amount,cashId:cr.id,journalId:j.id};
  }
  const voucher=(partyKey:string,direction='in',currency='IQD',amount='300')=>({partyKey,idempotencyKey:key(),direction,currency,amount,effectiveDate:date,description:'Voucher real transaction acceptance'} as any);
  const reversals:any[]=[];
  for(const [partyKey,direction,currency,amount] of [['customer:'+customer.id,'in','IQD','25'],['supplier:'+supplier.id,'out','USD','0.30']]){
    const input=voucher(partyKey,direction,currency,amount),result=await api.create(input);
    await proof(result.voucher.id,direction==='in'?'receipt':'payment',direction,amount,currency);
    await unchanged('ordinary voucher exact replay',async()=>{const replay=await api.create(input);assert.equal(replay.voucher.id,result.voucher.id);assert.equal(replay.replayed,true);});
    const reverse={partyKey,voucherId:result.voucher.id,idempotencyKey:key(),effectiveDate:date,reason:'Voucher correction acceptance'};
    const rev=await api.reverse(reverse);reversals.push(await proof(rev.voucher.id,'reversal',direction==='in'?'out':'in',amount,currency));
    await unchanged('reversal exact replay',async()=>assert.equal((await api.reverse(reverse)).voucher.id,rev.voucher.id));
    await unchanged('duplicate reversal refused',()=>assert.rejects(api.reverse({...reverse,idempotencyKey:key()}),{code:'CONFLICT'}));
    const reconciliation=await api.reconciliation({partyKey});assert.equal(reconciliation.matched,true);assert.equal(reconciliation.totals.IQD.cash,'0');assert.equal(reconciliation.totals.USD.cash,'0.00');
  }
  const advances:any[]=[];
  for(const [partyId,direction,currency,amount,refundAmount] of [[linked.id,'in','IQD','300','100'],[supplierParty.id,'out','USD','0.30','0.10']]){
    const input={...voucher('party:'+partyId,direction,currency,amount),approved:true};
    const before=await snapshot();const result=await api.createAdvance(input);const after=await snapshot();
    for(const table of ['xm_party_vouchers','xm_party_advances','cash_register_transactions','journal_entries'])assert.equal(after.counts[table]-before.counts[table],1,table);
    advances.push(await proof(result.voucher.id,direction==='in'?'receipt':'payment',direction,amount,currency));
    const advanceRows=await rows('SELECT * FROM xm_party_advances WHERE store_id=? AND id=?',[storeA,result.advanceId]);assert.equal(advanceRows.length,1);assert.equal(advanceRows[0].voucher_id,result.voucher.id);assert.equal(Number(advanceRows[0].remaining),Number(amount));
    await unchanged('advance exact replay',async()=>{const replay=await api.createAdvance(input);assert.equal(replay.advanceId,result.advanceId);assert.equal(replay.replayed,true);});
    await unchanged('changed advance request refused',()=>assert.rejects(api.createAdvance({...input,description:'Changed request'}),{code:'CONFLICT'}));
    await unchanged('cross-store advance refused',()=>assert.rejects(partyVouchersRouter.createCaller(ctx(storeB)).createAdvance(input)));
    const reverse={partyKey:input.partyKey,voucherId:result.voucher.id,idempotencyKey:key(),effectiveDate:date,reason:'Must use advance lifecycle'};
    for(const flag of ['1','0']){process.env.MILON_PARTY_FINANCE=flag;await unchanged('linked advance independent reversal refused flag='+flag,()=>assert.rejects(api.reverse(reverse),{code:'PRECONDITION_FAILED'}));}process.env.MILON_PARTY_FINANCE='1';
    const refund={partyId,advanceId:result.advanceId,amount:refundAmount,requestId:key(),effectiveDate:date,reason:'Refund only original unallocated advance',approved:true as const};
    const refunded=await unified.refundAdvance(refund);
    await proof(refunded.voucherId,direction==='in'?'payment':'receipt',direction==='in'?'out':'in',refundAmount,currency);
    const settlements=await rows('SELECT * FROM xm_party_settlements WHERE store_id=? AND id=?',[storeA,refunded.id]);assert.equal(settlements.length,1);assert.equal(settlements[0].kind,'advance_refund');assert.equal(settlements[0].advance_id,result.advanceId);assert.equal(settlements[0].voucher_id,refunded.voucherId);
    const cents=(value:string)=>{const [whole,fraction='']=String(value).split('.');return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));};
    const [remaining]=await rows('SELECT remaining FROM xm_party_advances WHERE store_id=? AND id=?',[storeA,result.advanceId]);assert.equal(cents(remaining.remaining),cents(amount)-cents(refundAmount));
    await unchanged('refund lost-response replay',async()=>assert.deepEqual(await unified.refundAdvance(refund),refunded));
    await unchanged('over-refund refused',()=>assert.rejects(unified.refundAdvance({...refund,requestId:key(),amount}),{code:'CONFLICT'}));
    process.env.MILON_PARTY_FINANCE='0';await unchanged('retained refund independent reversal refused',()=>assert.rejects(api.reverse({...reverse,voucherId:refunded.voucherId,idempotencyKey:key()}),{code:'PRECONDITION_FAILED'}));process.env.MILON_PARTY_FINANCE='1';
    const original=await rows('SELECT * FROM xm_party_vouchers WHERE store_id=? AND id=?',[storeA,result.voucher.id]);assert.equal(original[0].amount,advanceRows[0].amount);
  }
  const concurrent={...voucher('party:'+party.id),approved:true};const beforeConcurrent=await snapshot();
  const identical=await Promise.all([api.createAdvance(concurrent),api.createAdvance(concurrent)]);assert.equal(identical[0].advanceId,identical[1].advanceId);
  const afterConcurrent=await snapshot();for(const t of ['xm_party_vouchers','xm_party_advances','cash_register_transactions','journal_entries'])assert.equal(afterConcurrent.counts[t]-beforeConcurrent.counts[t],1);
  // The existing immutable CHECK remains enforced, not expanded or skipped.
  await unchanged('unsupported advance kind rejected by original CHECK',async()=>{
    const id=identical[0].voucher.id;
    await conn.beginTransaction();try{await assert.rejects(conn.query("INSERT INTO xm_party_vouchers SELECT ?,store_id,party_key,party_name,?,request_hash,'advance',reversal_of,direction,currency,amount,effective_date,description,user_id,session_id,?,?,journal_sequence,created_at FROM xm_party_vouchers WHERE id=?",[key(),key(),key(),key(),id]),(e:any)=>e.code==='ER_CHECK_CONSTRAINT_VIOLATED');}finally{await conn.rollback();}
  });
  const v2=v2partyRouter.createCaller(c),base=()=>({partyId:party.id,optedIn:true as const,approved:true as const,requestId:key(),effectiveDate:date,reason:'Separate v2 generation acceptance'});
  const v2Input={...base(),direction:'in' as const,currency:'IQD' as const,amount:'100'};
  const v2Advance=await v2.createAdvance(v2Input);await proof(v2Advance.voucherId,'advance','in','100','IQD','xm_v2_party_vouchers');
  const v2RefundInput={...base(),advanceId:v2Advance.id,amount:'25'},v2Refund=await v2.refundAdvance(v2RefundInput);await proof(v2Refund.voucherId,'advance_refund','out','25','IQD','xm_v2_party_vouchers');
  const v2ReverseInput={...base(),settlementId:v2Refund.id},v2Reverse=await v2.reverseRefundAdvance(v2ReverseInput);await proof(v2Reverse.voucherId,'reversal','in','25','IQD','xm_v2_party_vouchers');
  await unchanged('v2 refund reversal replay',async()=>assert.deepEqual(await v2.reverseRefundAdvance(v2ReverseInput),v2Reverse));
  await unchanged('v2 second refund reversal refused',()=>assert.rejects(v2.reverseRefundAdvance({...v2ReverseInput,requestId:key()}),{code:'CONFLICT'}));
  const [v2Remaining]=await rows('SELECT remaining FROM xm_v2_party_advances WHERE store_id=? AND id=?',[storeA,v2Advance.id]);assert.equal(Number(v2Remaining.remaining),100);
  assert.equal(JSON.stringify((await rows('SHOW CREATE TABLE xm_party_vouchers'))[0]),originalDDL);
  const [cashTotal]=await rows("SELECT SUM(CASE WHEN direction='in' THEN amount_iqd ELSE -amount_iqd END) iqd,SUM(CASE WHEN direction='in' THEN amount_usd ELSE -amount_usd END) usd FROM cash_register_transactions WHERE store_id=?",[storeA]);
  assert.equal(Number(cashTotal.iqd),600);assert.equal(Number(cashTotal.usd),-0.20);
  const [journalTotal]=await rows("SELECT SUM(debit_amount_iqd-credit_amount_iqd) iqd,SUM(debit_amount_usd-credit_amount_usd) usd FROM journal_entries WHERE store_id=? AND reference_type IN ('party_voucher','party_voucher_reversal')",[storeA]);assert.equal(Number(journalTotal.iqd),600);assert.equal(Number(journalTotal.usd),-0.20);
  return {id:'voucher26',passed:true,checks,advances,reversals,concurrentExactlyOnce:true,v2PurposePreserved:true,v2RefundReversalRestored:'100',cashNet:{IQD:'600',USD:'-0.20'},journalNet:{IQD:'600',USD:'-0.20'},originalDDLUnchanged:true,noMigration:true,limits:['Synthetic actors; no login/browser acceptance','Main advance refund has no dedicated reversal API; independent reversal remains correctly refused','Non-production finance gate unchanged']};
}
