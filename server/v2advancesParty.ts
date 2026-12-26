import { TRPCError } from '@trpc/server';
import { createHash } from 'node:crypto';
import { parseUnits, formatUnits, limits, type Currency } from '../shared/operationMoney';

export type AdvanceSourceLedger = 'legacy'|'v2';
const deny=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
function units(value:unknown,currency:Currency):bigint {
  if(value===null||value===undefined)return deny('مبلغ مصدر السلفة مفقود');
  const text=String(value),canonical=currency==='IQD'?text.replace(/\.0{1,2}$/,''):text;
  try{return parseUnits(canonical,currency,currency==='IQD'?limits.int:limits.journalUSD);}
  catch{return deny('مبلغ مصدر السلفة أو عملته غير صالح');}
}
/** Namespaces isolate the two existing source ledgers without altering historical IDs. */
export function partyAdvanceReference(ledger:AdvanceSourceLedger,advanceId:string,voucherId:string){
  if(!['legacy','v2'].includes(ledger)||!/^[A-Za-z0-9_-]{1,64}$/.test(advanceId)||!/^[A-Za-z0-9_-]{1,64}$/.test(voucherId))return deny('هوية مصدر السلفة غير صالحة');
  const v2Id=advanceId.length<=61?`v2:${advanceId}`:`v2h:${createHash('sha256').update(advanceId).digest('hex').slice(0,60)}`;
  return {partyAdvanceId:ledger==='v2'?v2Id:advanceId,sourceReference:ledger==='v2'?`v2:${voucherId}`:voucherId};
}
/** Verify the original receipt and ALL consumption rows before moving only the remaining asset. */
export function reviewPartyAdvanceSource(input:{storeId:string;partyId:string;effectiveDate:string;advance:any;voucher:any;reversed:boolean;settlements:any[]}){
  const {storeId,partyId,effectiveDate,advance:a,voucher:v,settlements}=input;
  if(!a||!v||a.storeId!==storeId||v.storeId!==storeId||a.partyId!==partyId||v.partyKey!==`party:${partyId}`||a.voucherId!==v.id||a.direction!=='out'||v.direction!=='out'||v.kind!=='advance'||v.reversalOf||input.reversed||!['IQD','USD'].includes(a.currency)||v.currency!==a.currency||!v.cashTransactionId||!v.journalEntryId||!v.sessionId||a.effectiveDate!==v.effectiveDate||a.effectiveDate>effectiveDate)return deny('سند سلفة الطرف أو ملكيته أو تاريخه غير متطابق');
  const currency=a.currency as Currency,amount=units(a.amount,currency),remaining=units(a.remaining,currency);
  if(amount<=0n||units(v.amount,currency)!==amount||remaining<=0n||remaining>amount)return deny('أصل السلفة أو المتبقي غير صالح للنقل');
  let consumed=0n;const ids=new Set<string>(),reversedIds=new Set<string>();
  for(const s of settlements){
    if(!s.id||ids.has(s.id)||s.storeId!==storeId||s.partyId!==partyId||s.advanceId!==a.id||s.currency!==currency||s.effectiveDate<a.effectiveDate||s.effectiveDate>effectiveDate)return deny('ملكية أو تاريخ سجل استهلاك السلفة غير متطابق');
    ids.add(s.id);const value=units(s.amount,currency);if(value<=0n)return deny('حركة استهلاك السلفة غير موجبة');
    if(['advance_allocation','advance_refund','supplier_transfer'].includes(s.kind)){
      if(s.reversalOf)return deny('أصل الاستهلاك يحمل مرجع عكس غير صالح');
      consumed+=value;
    }else if(s.kind==='allocation_reversal'){
      const original=settlements.find(o=>o.id===s.reversalOf);
      if(!original||original.kind!=='advance_allocation'||original.effectiveDate>s.effectiveDate||original.reversalOf||reversedIds.has(original.id)||units(original.amount,currency)!==value)return deny('عكس استهلاك السلفة لا يطابق أصله');
      reversedIds.add(original.id);consumed-=value;
    }else return deny('حركة مصدر السلفة غير معروفة؛ يلزم مراجعة السجل');
  }
  if(amount-consumed!==remaining)return deny('المتبقي المخزن لا يطابق كامل سجل سلفة الطرف');
  return {currency,amount:formatUnits(amount,currency),remaining:formatUnits(remaining,currency),units:remaining,voucherId:v.id,cashTransactionId:v.cashTransactionId,journalEntryId:v.journalEntryId};
}
