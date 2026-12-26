import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import { useWorkspaceLanguage } from '@/contexts/WorkspaceLocale';
import { trpc } from '@/lib/trpc';
import { sessionChangeStamp, subscribeToSessionChanges } from '@/lib/sessionEvents';
import type { FreightPurchaseChoice } from '@/components/v2/freight';

const Return = lazy(() => import('@/components/v2/preturn'));
const Cost = lazy(() => import('@/components/v2/freight'));
const Advance = lazy(() => import('@/components/v2/advances'));
export type PurchaseRow = FreightPurchaseChoice & {customerPurchase?:unknown};
type Kind = 'preturn'|'freight'|'advances';
type Target = {kind:Kind;row:FreightPurchaseChoice;scope:string;purchases?:FreightPurchaseChoice[]};
export function purchaseSource(row:PurchaseRow):FreightPurchaseChoice|null {
  if (!row || row.customerPurchase || !row.supplierId?.trim() || row.supplierId.startsWith('__') || !row.id?.trim() || row.status==='voided' || !['IQD','USD'].includes(row.purchaseCurrency)) return null;
  return {id:row.id,supplierId:row.supplierId,name:row.name,quantity:row.quantity,purchaseCurrency:row.purchaseCurrency,status:row.status};
}
/** One shared query and one lazily mounted form. A row only carries a source reference;
 * pricing, eligibility, store ownership and authorization are resolved again on the server. */
export function usePurchaseDocumentOperations(){
  const {permissions:p,isAdmin}=usePermissions();
  const {text}=useWorkspaceLanguage();
  const canRead=!!(isAdmin||(p.accountingView&&p.purchasesView));
  const [target,setTarget]=useState<Target|null>(null);
  const [busySource,setBusySource]=useState(false);
  const [expanded,setExpanded]=useState(true);
  const [discard,setDiscard]=useState(false);
  const ref=useRef<HTMLElement>(null);
  const [scope,setScope]=useState(sessionChangeStamp);
  useEffect(()=>subscribeToSessionChanges(()=>{setTarget(null);setDiscard(false);setBusySource(false);setScope(sessionChangeStamp());}),[]);
  // Build-time eligibility is not a grant. No capability query in unapproved builds.
  const capable=import.meta.env.MODE==='development'||import.meta.env.MODE==='test'||import.meta.env.VITE_XM_DOCUMENT_WORKFLOWS==='approved';
  const enabled=capable&&canRead;
  const grant=trpc.v2Capabilities?.useQuery?.(undefined,{enabled,retry:false,staleTime:30000,refetchOnWindowFocus:true});
  const granted=(key:Kind|'bank')=>!!(enabled&&!grant?.isError&&!grant?.isPlaceholderData&&grant?.data?.includes(key));
  const view=(key:Kind)=>granted(key)&&(key!=='advances'||isAdmin||p.suppliersView);
  const labels={preturn:text('مرتجع المورد','Supplier return'),freight:text('تكلفة الاقتناء','Landed costs'),advances:text('سلفة المورد','Supplier advance')};
  const open=(kind:Kind,row:FreightPurchaseChoice,purchases?:FreightPurchaseChoice[])=>{
    if(!view(kind)||scope!==sessionChangeStamp())return;
    if(target&&(target.kind!==kind||target.row.id!==row.id||target.row.supplierId!==row.supplierId))setBusySource(true);
    else {setTarget({kind,row,scope,purchases});setBusySource(false);}
    setExpanded(true);requestAnimationFrame(()=>{ref.current?.scrollIntoView({block:'nearest'});ref.current?.focus({preventScroll:true});});
  };
  function actions(row:PurchaseRow,purchases:PurchaseRow[]=[]){
    if(!enabled||!grant?.data?.length)return [];
    const source=purchaseSource(row);if(!source)return [];
    const choices=purchases.map(purchaseSource).filter((p):p is FreightPurchaseChoice=>!!p&&p.supplierId===source.supplierId&&p.purchaseCurrency===source.purchaseCurrency).slice(0,25);
    const returnChoices=[source,...purchases.map(purchaseSource).filter((p):p is FreightPurchaseChoice=>!!p&&p.supplierId===source.supplierId&&p.purchaseCurrency===source.purchaseCurrency)]
      .filter((p,index,all)=>all.findIndex(other=>other.id===p.id)===index).slice(0,25);
    return (['preturn','freight','advances'] as const).filter(view).map(kind=>({kind,label:labels[kind],onSelect:()=>open(kind,source,kind==='preturn'?returnChoices:choices)}));
  }
  function supplierAction(supplier:{id:string;name:string;preferredCurrency?:string|null}){
    if(!view('advances')||!supplier.id?.trim()||supplier.id.startsWith('__'))return null;
    return {label:labels.advances,onSelect:()=>open('advances',{id:'',supplierId:supplier.id,name:supplier.name,quantity:0,status:'',purchaseCurrency:supplier.preferredCurrency==='USD'?'USD':'IQD'})};
  }
  const show=target&&target.scope===scope&&view(target.kind);
  const panel=show&&target?<section tabIndex={-1} ref={ref} aria-label={labels[target.kind]} className="my-3 min-w-0 rounded-xl border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="min-h-11 font-bold" aria-expanded={expanded} onClick={()=>setExpanded(x=>!x)}>{labels[target.kind]} · <bdi>{target.row.name}</bdi> · <bdi>{target.row.id}</bdi></button>
      <button type="button" className="min-h-11 px-3" onClick={()=>setDiscard(true)}>{text('إغلاق العملية','Close operation')}</button>
    </div>
    {busySource&&<p role="status">{text('المسودة الحالية محفوظة هنا. أغلقها صراحةً قبل اختيار مستند آخر.','Your current draft is still open. Close it before choosing another source.')}</p>}
    {discard&&<div role="alert" className="flex flex-wrap gap-3"><p>{text('هل تريد إغلاق النموذج وفقدان المدخلات غير المحفوظة؟ الإغلاق لا يلغي عملية مرسلة. تحقّق من نتيجتها أولاً.','Discard unsaved entries? Closing never cancels a submitted request. Check its receipt first.')}</p>
      <button type="button" className="min-h-11" onClick={()=>setDiscard(false)}>{text('الرجوع للمسودة','Keep draft')}</button>
      <button type="button" className="min-h-11" onClick={()=>{setTarget(null);setDiscard(false);setBusySource(false);}}>{text('إغلاق النموذج','Close form')}</button></div>}
    <div hidden={!expanded}><Suspense fallback={<p role="status">{text('جارٍ تحميل المستند…','Loading document…')}</p>}>
      {target.kind==='preturn'?<Return key={target.row.id} enabled initialPurchaseId={target.row.id} purchaseChoices={target.purchases} bankEnabled={granted('bank')&&(isAdmin||p.accountingManage)}/>:
       target.kind==='freight'?<Cost key={target.row.id} purchases={[target.row]} access={{canView:true,canManage:!!(isAdmin||(p.accountingManage&&p.purchasesManage))}}/>:
       <Advance key={target.row.id||target.row.supplierId} initialSupplierId={target.row.supplierId} initialPurchaseId={target.row.id} access={{canView:true,canManage:!!(isAdmin||(p.accountingManage&&p.purchasesManage&&p.suppliersManage))}}/>}
    </Suspense></div>
  </section>:null;
  return {actions,panel,supplierAction,advancesEnabled:view('advances')};
}
