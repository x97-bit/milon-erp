import { normalizeCashInput, cashMinor, cashDecimal, CASH_IQD_MAX, CASH_USD_MAX_MINOR } from "./cashMoney";
export type Currency='IQD'|'USD';
export const limits={int:CASH_IQD_MAX,expenseUSD:9999999999n,journalUSD:CASH_USD_MAX_MINOR,debt:99999999999999n};
export function parseUnits(value:string|number,currency:Currency,max?:bigint):bigint {
  const text=normalizeCashInput(String(value).trim());
  if(text.length>50 || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) throw new RangeError('صيغة المبلغ غير صالحة');
  const [whole,fraction='']=text.replace(/,/g,'').split('.');
  if(currency!=='IQD'&&currency!=='USD') throw new RangeError('عملة غير صالحة');
  if(currency==='IQD' && fraction) throw new RangeError('الدينار عدد صحيح بلا كسور');
  const units=cashMinor(text.replace(/,/g,''),currency);
  if(max!==undefined&&units>max) throw new RangeError('المبلغ يتجاوز السعة المسموحة');
  return units;
}
export function withinMoney(value:number,currency:Currency,max:bigint){try{parseUnits(value,currency,max);return true;}catch{return false;}}
export const formatUnits=cashDecimal;
// Conversion is explicit. Both numerator and denominator must come from the document snapshot, in minor units.
export function convertAtSnapshot(amount:bigint,numerator:bigint,denominator:bigint){
  if(numerator<=0n||denominator<=0n)throw new RangeError('سعر تحويل غير صالح');
  const positive=amount<0n?-amount:amount;
  return (amount<0n?-1n:1n)*((positive*numerator+denominator/2n)/denominator);
}
export function allocateUnits(total:bigint,weights:readonly bigint[]){
  const sum=weights.reduce((s,w)=>s+w,0n);
  if(sum<=0n||weights.some(w=>w<0n))throw new RangeError('أوزان التوزيع غير صالحة');
  const sign=total<0n?-1n:1n, magnitude=total*sign;
  const result=weights.map(w=>magnitude*w/sum);
  const remainder=Number(magnitude-result.reduce((s,v)=>s+v,0n));
  weights.map((w,i)=>({i,r:w*magnitude%sum})).sort((a,b)=>a.r===b.r?a.i-b.i:a.r>b.r?-1:1).slice(0,remainder).forEach(({i})=>result[i]++);
  return result.map(v=>v*sign);
}
