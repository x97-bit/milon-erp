import { isCanonicalBusinessDate } from '../shared/businessDate';
import { TRPCError } from '@trpc/server';
const fail=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
/** A report must not hide lines that no longer resolve to the approved chart. */
export function assertReportRows(rows:any[],chart:any[]){
 const accounts=new Map(chart.map(a=>[a.id,a]));if(accounts.size!==chart.length)fail('حساب مكرر في دليل الأستاذ');
 for(const l of rows){const a=accounts.get(l.accountId);if(!a||a.currency!==l.currency)fail('سطر تقرير بلا حساب مطابق للعملة؛ لا يجوز إخفاؤه');if(!isCanonicalBusinessDate(l.effectiveDate)||!/^\d{1,30}$/.test(String(l.debitMinor))||!/^\d{1,30}$/.test(String(l.creditMinor)))fail('سطر تقرير غير صالح');}
}
export function periodTrialBalance(rows:any[],chart:any[],periods:any[],from:string,through:string,trial:(rows:any[],chart:any[],from:string,through:string)=>any){
 if(!isCanonicalBusinessDate(from)||!isCanonicalBusinessDate(through)||from>through)fail('نطاق ميزان الفترات غير صالح');assertReportRows(rows,chart);
 const selected=periods.filter(p=>p.periodStart<=through&&p.periodEnd>=from).sort((a,b)=>a.periodStart.localeCompare(b.periodStart));
 if(!selected.length)fail('لا توجد فترة معتمدة تغطي التقرير');let expected=from;
 const next=(date:string)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);};
 const reports=selected.map(p=>{
  if(!isCanonicalBusinessDate(p.periodStart)||!isCanonicalBusinessDate(p.periodEnd)||p.periodStart>p.periodEnd||!['open','closed'].includes(p.status))fail('فترة محاسبية غير صالحة');
  const start=p.periodStart<from?from:p.periodStart,end=p.periodEnd>through?through:p.periodEnd;if(start!==expected)fail('فجوة أو تداخل بين فترات التقرير');expected=next(end);
  const report=trial(rows,chart,start,end),gross=new Map<string,{currency:string;opening:bigint;debit:bigint;credit:bigint;closing:bigint}>();
  for(const r of report.rows){const t=gross.get(r.currency)??{currency:r.currency,opening:0n,debit:0n,credit:0n,closing:0n};t.opening+=BigInt(r.openingMinor);t.debit+=BigInt(r.debitMinor);t.credit+=BigInt(r.creditMinor);t.closing+=BigInt(r.closingMinor);gross.set(r.currency,t);}
  return {periodId:p.id,status:p.status,...report,movementTotals:[...gross.values()].map(t=>({currency:t.currency,openingDifferenceMinor:String(t.opening),debitMinor:String(t.debit),creditMinor:String(t.credit),movementDifferenceMinor:String(t.debit-t.credit),closingDifferenceMinor:String(t.closing)}))};
 });
 if(expected!==next(through))fail('الفترات لا تغطي نهاية التقرير');
 const continuity=reports.slice(1).flatMap((r,i)=>r.rows.map((a:any)=>({periodId:r.periodId,accountId:a.accountId,currency:a.currency,previousClosingMinor:reports[i].rows.find((p:any)=>p.accountId===a.accountId).closingMinor,openingMinor:a.openingMinor})));
 const balanced=reports.every(r=>r.movementTotals.every((t:any)=>t.openingDifferenceMinor==='0'&&t.movementDifferenceMinor==='0'&&t.closingDifferenceMinor==='0'));
 return {mode:'SHADOW' as const,from,through,periods:reports,continuity,status:balanced&&continuity.every(c=>c.previousClosingMinor===c.openingMinor)?'BALANCED':'REVIEW',notCertification:true};
}
