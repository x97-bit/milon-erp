import React, { useRef, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { usePermissions } from '@/hooks/usePermissions';

const Record = React.lazy(()=>import('@/components/sales/pos/CustomerRecord').then(m=>({default:m.CustomerRecord})));
type Kind='sale'|'maintenance'|'debt'|'installment';
export function PartyDocumentAction({partyId,kind,id,currency,payment=false,onClosed}:{partyId:string;kind:Kind;id:string;currency:'IQD'|'USD';payment?:boolean;onClosed?:()=>void}){
  const access=usePermissions(),[open,setOpen]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),lock=useRef(false);
  const q=trpc.v2party.document.useQuery({partyId,optedIn:true,kind,sourceId:id,currency},{enabled:false,retry:false,gcTime:0,staleTime:0});
  const p=access.permissions;
  const allowed=!access.isLoading&&!access.isError&&p.accountingView&&(kind==='sale'?p.salesView:kind==='maintenance'?p.maintenanceView&&p.maintenancePrice:kind==='debt'?p.debtsView:p.installmentsView)&&(!payment||(kind==='debt'?p.debtsManage&&p.accountingManage:kind==='installment'&&p.installmentsManage));
  if(!allowed)return null;
  async function verify(){
    if(lock.current)return;lock.current=true;setBusy(true);setError('');
    try{const r=await q.refetch();if(r.error||!r.data||r.data.id!==id)throw r.error??Error('تعذر التحقق من المصدر');setOpen(true);}catch(e){setError((e as Error).message);}finally{lock.current=false;setBusy(false);}
  }
  return <><button type="button" disabled={busy} onClick={()=>void verify()}>{payment?'تحصيل / سداد المصدر الأصلي':'فتح المستند الأصلي'}</button>{error&&<p role="alert">{error}</p>}{open&&q.data&&<React.Suspense fallback={<p role="status">فتح المستند…</p>}><Record kind={q.data.kind} id={id} payment={payment} onClose={()=>{setOpen(false);onClosed?.();}}/></React.Suspense>}</>;
}

export function PartySellerDocumentAction({partyId,documentId,currency}:{partyId:string;documentId:string;currency:'IQD'|'USD'}){
  const access=usePermissions(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[purchaseId,setPurchaseId]=useState(''),lock=useRef(false);
  const q=trpc.v2party.sellerDocument.useQuery({partyId,optedIn:true,documentId,currency},{enabled:false,retry:false,gcTime:0,staleTime:0});
  if(access.isLoading||access.isError||!access.permissions.accountingView||!access.permissions.purchasesView||!access.permissions.debtsView)return null;
  async function verify(){
    if(lock.current)return;lock.current=true;setBusy(true);setError('');
    try{const r=await q.refetch();if(r.error||!r.data||r.data.id!==documentId||r.data.currency!==currency||!r.data.purchaseId||!r.data.debtTransactionId)throw r.error??Error('تعذر إثبات مستند شراء الجهاز');setPurchaseId(r.data.purchaseId);}catch(e){setPurchaseId('');setError((e as Error).message);}finally{lock.current=false;setBusy(false);}
  }
  return <><button type="button" disabled={busy} onClick={()=>void verify()}>التحقق من مستند شراء الجهاز الأصلي</button>{purchaseId&&<a href={`/purchases?purchaseId=${encodeURIComponent(purchaseId)}`}>فتح شراء الجهاز الأصلي — {documentId}</a>}{error&&<p role="alert">{error}</p>}</>;
}

type StatementLine={section:string;eventKey:string;sourceId:string;ref:string;label?:string;currency?:string;financialSourceType?:string|null;financialSourceId?:string|null};
type FinancialSource='debt'|'supplier'|'installment'|'delivery'|'technician_internal'|'technician_external';
export function partyFinancialSource(line:StatementLine):{sourceType:FinancialSource;sourceId:string;currency:'IQD'|'USD'}|null{
  if(line.currency!=='IQD'&&line.currency!=='USD')return null;
  if(line.financialSourceType&&line.financialSourceId&&['debt','supplier','installment','delivery','technician_internal','technician_external'].includes(line.financialSourceType))return {sourceType:line.financialSourceType as FinancialSource,sourceId:line.financialSourceId,currency:line.currency};
  const doc=partyStatementOriginal(line);
  if(doc&&(doc.kind==='debt'||doc.kind==='installment'))return {sourceType:doc.kind,sourceId:doc.id,currency:line.currency};
  if(line.section==='technician'&&['technician_internal','technician_external'].includes(line.label??''))return {sourceType:line.label as FinancialSource,sourceId:line.sourceId,currency:line.currency};
  if(line.section==='allocation'){const type=line.label?.split(':')[1];if(type&&['supplier','delivery','technician_internal','technician_external'].includes(type))return {sourceType:type as FinancialSource,sourceId:line.sourceId,currency:line.currency};}
  if(line.section==='supplier'&&line.eventKey.startsWith('supplier-balance:')||line.section==='delivery'&&line.eventKey.startsWith('delivery:balance:'))return {sourceType:line.section as FinancialSource,sourceId:line.sourceId,currency:line.currency};
  return null;
}
export function partyStatementOriginal(line:StatementLine):{kind:Kind;id:string}|null{
  if(line.section==='sale'||line.section==='maintenance')return {kind:line.section as Kind,id:line.sourceId};
  if(line.financialSourceId&&(line.financialSourceType==='debt'||line.financialSourceType==='installment'))return {kind:line.financialSourceType,id:line.financialSourceId};
  if(line.section==='document'&&line.eventKey.startsWith('party-document:'))return {kind:'debt' as const,id:line.sourceId};
  if(line.section==='debt'&&line.eventKey.startsWith('debt:'))return {kind:'debt' as const,id:line.sourceId};
  if(line.section==='debt'&&line.eventKey.startsWith('debt-payment:'))return {kind:'debt' as const,id:line.ref};
  if(line.section==='installment'&&line.eventKey.startsWith('installment:'))return {kind:'installment' as const,id:line.sourceId};
  if(line.section==='installment'&&line.eventKey.startsWith('installment-payment:'))return {kind:'installment' as const,id:line.ref};
  if(line.section==='allocation'){const kind=line.label?.split(':')[1];if(kind==='debt'||kind==='installment')return {kind,id:line.sourceId};}
  return null;
}
const escape=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const csv=(v:unknown)=>{let s=String(v??'');if(/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
export function partyStatementCSV(rows:unknown[][]){return '\uFEFF'+rows.map(r=>r.map(csv).join(',')).join('\r\n');}
export function partyNet(receivable:string,payable:string,currency:'IQD'|'USD'){
  const minor=(s:string)=>{if(!/^\d+(\.\d{1,2})?$/.test(s))throw Error('Invalid statement balance');const [a,b='']=s.split('.');if(currency==='IQD'&&BigInt(b||'0')!==0n)throw Error('Invalid IQD');return BigInt(a)*(currency==='USD'?100n:1n)+(currency==='USD'?BigInt(b.padEnd(2,'0')):0n);};
  const n=minor(receivable)-minor(payable),v=n<0n?-n:n;
  return `${currency==='USD'?`${v/100n}.${(v%100n).toString().padStart(2,'0')}`:v.toString()} ${currency} ${n<0n?'علينا':n>0n?'لنا':'متوازن'}`;
}
export function partyEconomicNet(t:{receivable:string;payable:string;unallocatedIn?:string;unallocatedOut?:string;positionComplete?:boolean},currency:'IQD'|'USD'){
  const add=(a:string,b:string)=>{
    const minor=(s:string)=>{if(!/^\d+(\.\d{1,2})?$/.test(s))throw Error('Invalid statement balance');const [w,f='']=s.split('.');if(currency==='IQD'&&BigInt(f||'0')!==0n)throw Error('Invalid IQD');return BigInt(w)*(currency==='USD'?100n:1n)+(currency==='USD'?BigInt(f.padEnd(2,'0')):0n);};
    const n=minor(a)+minor(b);return currency==='IQD'?n.toString():`${n/100n}.${(n%100n).toString().padStart(2,'0')}`;
  };
  return partyNet(add(t.receivable,t.unallocatedOut??'0'),add(t.payable,t.unallocatedIn??'0'),currency);
}

/** One bounded full read, never a client concatenation of inconsistent pages. */
export function PartyStatementExport({partyId,role,currency}:{partyId:string;role:'all'|'customer'|'supplier'|'delivery'|'technician'|'party';currency?:'IQD'|'USD'}){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),lock=useRef(false);
  const q=trpc.v2party.statement.useQuery({partyId,optedIn:true,role,currency,fullExport:true},{enabled:false,retry:false,staleTime:0,gcTime:0});
  async function run(print:boolean){
    if(lock.current)return;lock.current=true;setBusy(true);setError('');
    // Open synchronously so the browser does not block the requested print window.
    const popup=print?window.open('','_blank'):null;
    try{
      const r=await q.refetch(),d=r.data;if(r.error||!d?.fullExport||d.hasMore||d.incomplete||d.restricted)throw r.error??Error('الكشف ناقص أو مقيد؛ لا يمكن تصدير كشف موحد كامل');
      const rows:unknown[][]=[['الطرف',d.party.name,partyId],['الصفات',d.party.roles.join(' / ')],['النطاق',role,currency??'IQD و USD مستقلتان']];
      for(const t of d.totals)if(t.currency==='IQD'||t.currency==='USD')rows.push([t.currency,'مطالبات لنا',t.receivable,'مطالبات علينا',t.payable,'صافي المطالبات',partyNet(t.receivable,t.payable,t.currency),'الموقف الاقتصادي شاملاً المقدمات',t.positionComplete===false?'غير مكتمل — إجمالي المصادر المعروضة فقط: '+partyEconomicNet(t,t.currency):partyEconomicNet(t,t.currency)]);
      for(const t of d.totals)if(t.currency==='IQD'||t.currency==='USD')rows.push([t.currency,'مقدم مقبوض غير مخصص',t.unallocatedIn??'0','مقدم مدفوع غير مخصص',t.unallocatedOut??'0',...(t.supplierPaid==null?[]:['منه رصيد المورد',t.supplierPaid])]);
      rows.push(['المصدر','المستند','المرجع','التاريخ','الوصف','العملة','المبلغ','المتبقي','الاتجاه','المدفوع','الطريقة','أصل العكس','دفتر المصدر الأصلي','حساب المصدر الأصلي','مستند شراء الجهاز']);
      rows.push(...d.items.map(l=>[l.section,l.sourceId,l.ref,l.eventDate,l.label,l.currency,l.amount,l.remaining,l.side,l.paid,l.method,l.reversalOf,l.financialSourceType,l.financialSourceId,l.sellerDocumentId]));
      if(print){if(!popup)throw Error('اسمح بنافذة الطباعة');popup.document.write(`<!doctype html><html dir="rtl"><head><meta charset="utf-8"><title>كشف الطرف ${escape(d.party.name)}</title><style>body{font-family:sans-serif}table{width:100%;border-collapse:collapse}td{border:1px solid #777;padding:5px;font-size:10px}@page{size:A4 landscape}</style></head><body><h1>كشف الطرف الموحد</h1><p>لا مقاصة تلقائية؛ العملات مستقلة. المقدمات والتخصيصات مراجع منفصلة بلا مضاعفة للذمم.</p><table>${rows.map(row=>'<tr>'+row.map(cell=>'<td>'+escape(cell)+'</td>').join('')+'</tr>').join('')}</table></body></html>`);popup.document.close();popup.focus();popup.print();}
      else{const url=URL.createObjectURL(new Blob([partyStatementCSV(rows)],{type:'text/csv;charset=utf-8'}));try{const a=document.createElement('a');a.href=url;a.download=`party-${partyId}-${role}.csv`;a.click();}finally{URL.revokeObjectURL(url);}}
    }catch(e){popup?.close();setError((e as Error).message);}finally{lock.current=false;setBusy(false);}
  }
  return <div><button type="button" disabled={busy} onClick={()=>void run(true)}>طباعة كشف الطرف الكامل</button><button type="button" disabled={busy} onClick={()=>void run(false)}>تصدير كشف الطرف الكامل CSV</button>{error&&<p role="alert">{error}</p>}</div>;
}
