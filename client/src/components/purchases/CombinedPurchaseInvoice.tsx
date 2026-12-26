import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { trpc } from '@/lib/trpc';
import { usePermissions } from '@/hooks/usePermissions';
import { useWorkspaceLanguage } from '@/contexts/WorkspaceLocale';
import { useWorkspaceLeaveGuard } from '@/lib/navigationLeaveGuard';
import { sessionChangeStamp, subscribeToSessionChanges } from '@/lib/sessionEvents';
import { storeAccessTicket } from '@/lib/storeAccessGate';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { businessDate } from '@shared/businessDate';
import { parseUnits } from '@shared/operationMoney';
import { PurchasePaymentSection } from './PurchasePaymentSection';
import { buildCombinedCommand, combinedComponent, combinedDraft, combinedLine,  readCombinedSaved, type CombinedComponent, type CombinedDraft, type CombinedLine, type CombinedSaved } from './CombinedPurchaseModel';

/** Existing document opt-in only: build eligibility never substitutes for a
 * server capability, and the write permission set matches createInvoice. */
export function CombinedPurchaseInvoice({blocked=false}:{blocked?:boolean}) {
  const {permissions:p}=usePermissions();
  const stamp=useSyncExternalStore(subscribeToSessionChanges,sessionChangeStamp,sessionChangeStamp);
  const canWrite=!!(p.purchasesManage&&p.purchasesView&&p.accountingView&&p.accountingManage&&p.suppliersManage);
  const capable=import.meta.env.MODE==='development'||import.meta.env.MODE==='test'||import.meta.env.VITE_XM_DOCUMENT_WORKFLOWS==='approved';
  if(!capable || !canWrite || !sessionStorage.getItem('currentStoreId') || !sessionStorage.getItem('authOpenId'))return null;
  return <VerifiedPurchase stamp={stamp} blocked={blocked} canReadSupplier={p.suppliersView===true}/>;
}
function VerifiedPurchase({stamp,blocked,canReadSupplier}:{stamp:ReturnType<typeof sessionChangeStamp>;blocked:boolean;canReadSupplier:boolean}) {
  const enabled=true;
  const grants=trpc.v2Capabilities.useQuery(undefined,{enabled,retry:false,staleTime:0,refetchOnMount:'always'});
  const me=trpc.users.me.useQuery(undefined,{enabled,retry:false,staleTime:0,refetchOnMount:'always'});
  const user=sessionStorage.getItem('authOpenId'),store=sessionStorage.getItem('currentStoreId');
  const verified=!!user&&!!store&&me.data?.openId===user&&me.data?.storeId===store&&!me.isError&&!me.isFetching;
  if(!enabled||!verified||grants.isError||grants.isFetching||!grants.data?.includes('freight'))return null;
  return <CombinedPurchaseForm key={`${stamp}:${store}:${user}`} scope={`${encodeURIComponent(store!)}:${encodeURIComponent(user!)}`} stamp={stamp} blocked={blocked} bank={grants.data.includes('bank')} advances={grants.data.includes('advances')&&canReadSupplier}/>;
}

type Props={scope:string;stamp:string;blocked:boolean;bank:boolean;advances:boolean};
export function CombinedPurchaseForm({scope,stamp,blocked,bank,advances}:Props) {
  const {text,isRtl}=useWorkspaceLanguage();
  const storageKey=`xm:combined-purchase:1:${scope}`;
  const initial=useRef<{value:CombinedSaved;error:string;raw:string|null}|null>(null);
  if(!initial.current){
    try{const raw=localStorage.getItem(storageKey);initial.current={value:readCombinedSaved(raw)??{version:1,draft:combinedDraft()},error:'',raw};}
    catch(e){initial.current={value:{version:1,draft:combinedDraft()},error:e instanceof Error?e.message:'تعذر قراءة المسودة؛ الترحيل محجوب',raw:null};}
  }
  const durable=useRef(initial.current.raw);
  const [saved,setSaved]=useState(initial.current.value),current=useRef(saved);
  const [storageError,setStorageError]=useState(initial.current.error);
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[approved,setApproved]=useState(false);
  const inFlight=useRef(false),closed=useRef(false);
  const mutation=trpc.supplierPurchases.createInvoice.useMutation({retry:false});
  const utils=trpc.useUtils();
  const d=saved.draft;
  const hasDraft=!!saved.pending||!!saved.receipt||!!d.supplierId||!!d.sourceRef||!!d.reason||d.lines.length>1||d.lines.some(l=>!!l.name||!!l.imei||!!l.price||!!l.acquisition||l.payment.method!=='credit')||d.components.some(c=>!!c.amount||!!c.partyId||!!c.partyName||!!c.evidenceRef);
  useWorkspaceLeaveGuard(hasDraft,text('مسودة الفاتورة محفوظة محلياً؛ لا تكرر طلباً غير محسوم. هل تريد المغادرة؟','The invoice draft is saved locally. Never duplicate an unresolved request. Leave?'));
  useEffect(()=>{closed.current=false;return()=>{closed.current=true;};},[]);
  const sameScope=()=>!closed.current&&stamp===sessionChangeStamp()&&scope===`${encodeURIComponent(sessionStorage.getItem('currentStoreId')||'')}:${encodeURIComponent(sessionStorage.getItem('authOpenId')||'')}`;
  const suppliers=trpc.suppliers.list.useQuery(undefined,{enabled:open,retry:false,refetchOnMount:'always'});
  const statement=trpc.v2advances.statement.useQuery({supplierId:d.supplierId,dateTo:d.date},{enabled:open&&advances&&d.advance.enabled&&!!d.supplierId&&!!d.date&&d.date<=businessDate(),retry:false,refetchOnMount:'always'});
  const funds=statement.data?.currentFunds??statement.data?.funds??[];
  const historicalFunds=statement.data?.funds??[];
  const eligibleFunds=funds.filter(f=>f.currency===d.currency&&f.effectiveDate<=d.date);
  const disabled=blocked||busy||!!saved.pending||!!saved.receipt||!!storageError;
  function persist(next:CombinedSaved){
    if(!sameScope())return false;
    try{
      if(localStorage.getItem(storageKey)!==durable.current)throw new Error('تغيرت المسودة أو نتيجتها في تبويب آخر؛ أعد فتح الصفحة للتحقق منها، لا ترحّل بديلاً');
      const raw=JSON.stringify(next);localStorage.setItem(storageKey,raw);
      if(localStorage.getItem(storageKey)!==raw)throw new Error('لم يثبت حفظ المسودة');
      durable.current=raw;current.current=next;setSaved(next);return true;
    }catch(e){setStorageError(e instanceof Error?e.message:'تعذر حفظ المسودة؛ لم تُرسل العملية');return false;}
  }
  function change(patch:Partial<CombinedDraft>){
    if(disabled||!sameScope())return;
    if(persist({version:1,draft:{...current.current.draft,...patch}})){setApproved(false);setMessage('');}
  }
  const line=(id:string,patch:Partial<CombinedLine>)=>change({lines:d.lines.map(l=>l.id===id?{...l,...patch}:l)});
  const component=(id:string,patch:Partial<CombinedComponent>)=>change({components:d.components.map(c=>c.id===id?{...c,...patch}:c)});
  async function refresh(){
    await Promise.all([utils.supplierPurchases.invalidate(),utils.suppliers.invalidate(),utils.supplierPayments.invalidate(),utils.inventory.invalidate(),utils.inventoryMovements.invalidate(),utils.accounting.invalidate(),utils.cashRegister.invalidate(),utils.v2freight.invalidate(),utils.v2advances.invalidate(),utils.v2bank.invalidate()]);
  }
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(disabled||inFlight.current||current.current.pending||!approved||!sameScope())return;
    if(navigator.onLine===false){setMessage('الترحيل دون اتصال غير متاح؛ احتُفظ بالمسودة فقط.');return;}
    if(suppliers.isFetching||suppliers.isError||!suppliers.data){setMessage('تحقق من قائمة الموردين أولاً.');return;}
    if(d.advance.enabled&&(statement.isFetching||statement.isError||!statement.data)){setMessage('تحقق من كشف أصل السلفة أولاً.');return;}
    let command:ReturnType<typeof buildCombinedCommand>;
    try{
      storeAccessTicket('supplierPurchases.createInvoice')();
      command=buildCombinedCommand(d,suppliers.data,eligibleFunds,{bank,advances},crypto.randomUUID());
      if(command.advance){
        const historic=historicalFunds.find(f=>f.id===command.advance!.fundId);
        if(!historic||parseUnits(command.advance.amount,d.currency)>parseUnits(historic.periodRemaining??historic.remaining,d.currency))throw new Error('التخصيص يتجاوز المتاح بتاريخ الفاتورة');
        if(statement.data?.unassignedPayments.some(p=>p.currency===d.currency))throw new Error('توجد دفعات عامة غير منسوبة؛ راجع كشف المورد قبل التخصيص');
      }
    }catch(e){setMessage(e instanceof Error?e.message:'مدخلات غير صالحة');return;}
    const next:CombinedSaved={version:1,draft:d,pending:command};
    // Persist the full immutable command BEFORE calling the financial mutation.
    if(!navigator.locks){setMessage('قفل التبويبات غير متاح؛ لم تُرسل الفاتورة. استخدم متصفحاً يدعم Web Locks.');return;}
    inFlight.current=true;setBusy(true);setApproved(false);
    try{
      const reserved=await navigator.locks.request(storageKey,()=>persist(next));
      if(!reserved||!sameScope())return;
      setMessage('جارٍ اعتماد الفاتورة مرة واحدة…');
      const check=storeAccessTicket('supplierPurchases.createInvoice');
      check();
      const result=await mutation.mutateAsync(command);
      check();if(!sameScope())return;
      persist({...next,receipt:result.id});
      setMessage(`تم اعتماد الفاتورة ${result.id} وبنودها ${result.receipts.map(r=>r.id).join('، ')}. لا تعِد الدفع.`);
      try{await refresh();}catch{if(sameScope())setMessage(`تم اعتماد الفاتورة ${result.id}؛ تعذر تحديث العرض فقط. لا تعِد الترحيل.`);}
    }catch(e){
      if(!sameScope())return;
      const rejected=['BAD_REQUEST','NOT_FOUND','FORBIDDEN','UNAUTHORIZED','UNPROCESSABLE_CONTENT','PRECONDITION_FAILED'].includes((e as {data?:{code?:string}})?.data?.code??'');
      if(rejected)persist({version:1,draft:d});
      setMessage(rejected?`رُفض الطلب دون اعتماد: ${e instanceof Error?e.message:'راجع المدخلات'}`:'لم تتأكد النتيجة. احتُفظ بالطلب الأصلي وقُفل الترحيل؛ تحقق من المستند ولا تُنشئ بديلاً.');
    }finally{inFlight.current=false;if(!closed.current)setBusy(false);}
  }
  async function recover(){
    const pending=current.current.pending;
    if(!pending||busy||inFlight.current||!sameScope()||navigator.onLine===false)return;
    inFlight.current=true;setBusy(true);
    try{
      const check=storeAccessTicket('operations.status');check();
      const status=await utils.client.operations.status.query({kind:'supplierPurchases.createInvoice',requestId:pending.requestId});
      check();if(!sameScope())return;
      const receipt=status.state==='committed'?status.result.id:undefined;
      if(!receipt){setMessage('لم يظهر إيصال مؤكد؛ هذا لا يثبت عدم التنفيذ. الطلب باقٍ ومقفل؛ راجع مرجعه في الكشف.');return;}
      persist({...current.current,receipt});setMessage(`تأكد اعتماد المستند ${receipt}. لا تعِد الدفع.`);
      try{await refresh();}catch{if(sameScope())setMessage(`تأكد اعتماد المستند ${receipt}؛ تعذر تحديث العرض فقط. لا تعِد الدفع.`);}
    }catch{if(sameScope())setMessage('تعذر التحقق؛ احتُفظ بالطلب ولم تتم إعادة إرساله.');}
    finally{inFlight.current=false;if(!closed.current)setBusy(false);}
  }
  function newDraft(){
    if(busy||storageError||saved.pending&&!saved.receipt||!sameScope())return;
    if(!window.confirm(text('بدء مسودة جديدة؟ احتفظ بمرجع الفاتورة المسجلة ولا تكررها.','Start a new draft? Keep the posted receipt and never duplicate it.')))return;
    if(persist({version:1,draft:combinedDraft()})){setMessage('');setApproved(false);}
  }
  const field=(ar:string,en:string,value:string,onChange:(v:string)=>void,extra:React.ComponentProps<typeof Input>={})=><label className="block space-y-1"><span>{text(ar,en)}</span><Input value={value} onChange={e=>onChange(e.target.value)} {...extra}/></label>;
  return <>
    <Button type="button" variant="outline" className="counter-action-secondary min-h-11 flex-shrink-0" disabled={blocked} onClick={()=>setOpen(true)}>{text('فاتورة شراء موحّدة','Combined purchase invoice')}</Button>
    <Dialog open={open} onOpenChange={value=>{if(!busy)setOpen(value);}}>
      <DialogContent dir={isRtl?'rtl':'ltr'} className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogTitle>{text('فاتورة شراء موحّدة','Combined purchase invoice')}</DialogTitle>
        <DialogDescription>{text('مرجع واحد وبنود مخزون وخصم وشحن ومناولة ودفعات منفصلة داخل معاملة واحدة. السلفة اختيار صريح لا يصرف نقداً جديداً.','One atomic document for inventory lines, discount, shipping, handling and separate payments. An explicitly selected advance never spends cash again.')}</DialogDescription>
        {storageError&&<p role="alert">{storageError}. الترحيل محجوب حفاظاً على الطلب المحفوظ.</p>}
        {(saved.pending||saved.receipt)&&<aside className="rounded border p-3 space-y-2" role="status">
          <p>{saved.receipt?`فاتورة معتمدة: ${saved.receipt}`:'طلب غير محسوم: لا تُعد الإرسال أو الدفع.'}</p>
          <p dir="ltr" className="break-all">{saved.pending?.requestId} · {saved.pending?.sourceRef}</p>
          {!saved.receipt&&<Button type="button" disabled={busy} onClick={()=>void recover()}>{text('تحقق من المستند فقط','Check document only')}</Button>}
        </aside>}
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={disabled} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label>{text('المورد *','Supplier *')}<select className="w-full min-h-11 rounded border bg-background" required value={d.supplierId} onChange={e=>change({supplierId:e.target.value,advance:{...d.advance,fundId:'',amount:'',expectedRemaining:''}})}><option value="">{text('اختر المورد صراحة','Select supplier explicitly')}</option>{suppliers.data?.filter(s=>!s.id.startsWith('__')).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              <label>{text('العملة','Currency')}<select className="w-full min-h-11 rounded border bg-background" value={d.currency} onChange={e=>change({currency:e.target.value as CombinedDraft['currency'],advance:{...d.advance,fundId:'',amount:'',expectedRemaining:''},lines:d.lines.map(l=>({...l,acquisition:'',payment:{...l.payment,bank:undefined}}))})}><option>IQD</option><option>USD</option></select></label>
              {field('تاريخ الشراء','Purchase date',d.date,date=>change({date}),{type:'date',required:true,max:businessDate()})}
              {field('مرجع الفاتورة الأصلية','Original invoice reference',d.sourceRef,sourceRef=>change({sourceRef}),{required:true,minLength:3,maxLength:120})}
            </div>
            <h3 className="font-bold">{text('بنود الفاتورة','Invoice lines')}</h3>
            {d.lines.map((l,i)=><section key={l.id} className="rounded-xl border p-3 space-y-3" aria-label={`${text('بند','Line')} ${i+1}`}>
              <div className="flex justify-between"><b>{text('البند','Line')} {i+1}</b><Button type="button" variant="outline" disabled={d.lines.length<=1} onClick={()=>change({lines:d.lines.filter(x=>x.id!==l.id),advance:{...d.advance,index:'',expectedRemaining:''}})}>{text('إزالة البند','Remove line')}</Button></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>{text('نوع الصنف','Product type')}<select className="w-full min-h-11 rounded border bg-background" value={l.productType} onChange={e=>line(l.id,{productType:e.target.value as CombinedLine['productType'],quantity:e.target.value==='phone'?'1':l.quantity})}><option value="phone">{text('هاتف','Phone')}</option><option value="accessory">{text('إكسسوار','Accessory')}</option><option value="spare_part">{text('قطعة غيار','Spare part')}</option><option value="other">{text('أخرى','Other')}</option></select></label>
                {field('اسم الصنف / الموديل','Name / model',l.name,name=>line(l.id,{name}),{required:true,maxLength:255})}
                {field('IMEI / الرقم التسلسلي','IMEI / serial',l.imei,imei=>line(l.id,{imei}),{maxLength:64,dir:'ltr'})}
                {field('الكمية','Quantity',l.quantity,quantity=>line(l.id,{quantity}),{required:true,inputMode:'numeric',readOnly:l.productType==='phone'})}
                {field(`سعر الوحدة (${d.currency})`,`Unit price (${d.currency})`,l.price,price=>line(l.id,{price}),{required:true,inputMode:'decimal',dir:'ltr'})}
                {field(`إجمالي تكلفة الاقتناء المعتمد للبند (${d.currency})`,`Approved line acquisition total (${d.currency})`,l.acquisition,acquisition=>line(l.id,{acquisition}),{required:true,inputMode:'decimal',dir:'ltr'})}
              </div>
              <PurchasePaymentSection value={l.payment} onChange={payment=>line(l.id,{payment})} total={Number(l.price)*Number(l.quantity)||0} currency={d.currency} purchaseDate={d.date} idPrefix={`combined-${l.id}`} allowBankTransfer={bank} bankSelectionEnabled={bank} disabled={disabled}/>
            </section>)}
            <Button type="button" variant="outline" disabled={d.lines.length>=25} onClick={()=>change({lines:[...d.lines,combinedLine()]})}>{text('إضافة بند آخر','Add another line')}</Button>
            <h3 className="font-bold">{text('الخصم والتكاليف المستحقة','Discount and accrued costs')}</h3>
            <p className="text-sm">{text('المكونات أدناه مرسملة ومستحقة وليست دفعات نقدية. راجع حصة كل بند وأدخل إجمالي اقتنائه أعلاه. الخادم يتحقق من التوزيع وتكلفة الوحدة ويرفض أي اختلاف بلا أثر.','These components are capitalized accruals, not cash payments. Review each allocation and enter its acquisition total above. The server rejects any allocation or unit-cost mismatch atomically.')}</p>
            {d.components.map(c=><section key={c.id} className="rounded-xl border p-3 grid gap-3 sm:grid-cols-2">
              <label>{text('المكون','Component')}<select className="w-full min-h-11 rounded border bg-background" value={c.kind} onChange={e=>component(c.id,{kind:e.target.value as CombinedComponent['kind'],...(e.target.value==='supplier-discount'?{payeeKind:'supplier' as const}:{})})}><option value="supplier-discount">{text('خصم المورد','Supplier discount')}</option><option value="shipping">{text('شحن','Shipping')}</option><option value="handling">{text('مناولة','Handling')}</option></select></label>
              {field(`المبلغ (${d.currency})`,`Amount (${d.currency})`,c.amount,amount=>component(c.id,{amount}),{required:true,inputMode:'decimal',dir:'ltr'})}
              <label>{text('المستحق له','Payee')}<select className="w-full min-h-11 rounded border bg-background" value={c.payeeKind} disabled={c.kind==='supplier-discount'} onChange={e=>component(c.id,{payeeKind:e.target.value as CombinedComponent['payeeKind']})}><option value="supplier">{text('المورد المحدد','Selected supplier')}</option><option value="third-party">{text('طرف ثالث مستقل','Independent third party')}</option></select></label>
              <label>{text('أساس التوزيع المعتمد','Approved allocation basis')}<select className="w-full min-h-11 rounded border bg-background" value={c.basis} onChange={e=>component(c.id,{basis:e.target.value as CombinedComponent['basis']})}><option value="value">{text('القيمة بعد الخصم','Value after discount')}</option><option value="quantity">{text('الكمية','Quantity')}</option></select></label>
              {c.payeeKind==='third-party'&&<>{field('هوية الطرف الثالث المستقلة','Independent third-party ID',c.partyId,partyId=>component(c.id,{partyId}),{required:true,maxLength:64})}{field('اسم الطرف الثالث','Third-party name',c.partyName,partyName=>component(c.id,{partyName}),{required:true,maxLength:255})}</>}
              {field('مرجع إثبات المكون','Component evidence reference',c.evidenceRef,evidenceRef=>component(c.id,{evidenceRef}),{required:true,minLength:3,maxLength:160})}
              <Button type="button" variant="outline" disabled={d.components.length<=1} onClick={()=>change({components:d.components.filter(x=>x.id!==c.id)})}>{text('إزالة المكون','Remove component')}</Button>
            </section>)}
            <Button type="button" variant="outline" disabled={d.components.length>=30} onClick={()=>change({components:[...d.components,combinedComponent()]})}>{text('إضافة خصم أو تكلفة','Add discount or cost')}</Button>
            {advances&&<section className="rounded border p-3 space-y-3">
              <label><input type="checkbox" checked={d.advance.enabled} onChange={e=>change({advance:{...d.advance,enabled:e.target.checked,fundId:'',index:'',amount:'',expectedRemaining:''}})}/> {text('تخصيص صريح من سلفة مورد قائمة (بلا نقد جديد)','Explicitly allocate an existing supplier advance (no new cash)')}</label>
              {d.advance.enabled&&<>
                {statement.isError&&<p role="alert">{text('تعذر التحقق من السلف؛ الترحيل محجوب','Could not verify advances; posting blocked')}</p>}
                {statement.isFetching&&<p role="status">{text('جارٍ التحقق من أصل السلفة…','Checking advance source…')}</p>}
                <label>{text('السلفة','Advance')}<select className="w-full min-h-11 rounded border bg-background" required value={d.advance.fundId} onChange={e=>change({advance:{...d.advance,fundId:e.target.value}})}><option value="">{text('اختر الأصل صراحة','Select source explicitly')}</option>{eligibleFunds.map(f=><option key={f.id} value={f.id}>{f.id} · {f.remaining} {f.currency} · {f.sourceReference}</option>)}</select></label>
                <label>{text('بند التخصيص','Allocation target line')}<select className="w-full min-h-11 rounded border bg-background" required value={d.advance.index} onChange={e=>change({advance:{...d.advance,index:e.target.value,expectedRemaining:''}})}><option value="">{text('اختر البند','Select line')}</option>{d.lines.map((l,i)=><option key={l.id} value={i}>{i+1} · {l.name}</option>)}</select></label>
                {field('مبلغ تخصيص السلفة','Advance allocation amount',d.advance.amount,amount=>change({advance:{...d.advance,amount}}),{required:true,inputMode:'decimal',dir:'ltr'})}
                {field('متبقي ذمة البند المعتمد بعد خصم المورد ودفعة الشراء وقبل تخصيص السلفة','Confirmed line payable after supplier discount and purchase payment, before advance',d.advance.expectedRemaining,expectedRemaining=>change({advance:{...d.advance,expectedRemaining}}),{required:true,inputMode:'decimal',dir:'ltr'})}
              </>}
            </section>}
            {field('سبب الاعتماد','Approval reason',d.reason,reason=>change({reason}),{required:true,minLength:3,maxLength:300})}
            <label className="block"><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/> {text('راجعت المورد والعملة والبنود وتوزيع الخصم والتكاليف والدفعات والسلفة وأوافق على الأثر المالي مرة واحدة','I reviewed the supplier, currency, lines, cost allocations, payments and advance, and approve one financial posting')}</label>
            <Button type="submit" disabled={!approved||suppliers.isFetching||suppliers.isError||(d.advance.enabled&&(statement.isFetching||statement.isError||!statement.data))}>{text('اعتماد الفاتورة مرة واحدة','Post invoice once')}</Button>
          </fieldset>
        </form>
        {message&&<p role="status">{message}</p>}
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy} onClick={()=>setOpen(false)}>{text('إغلاق مع حفظ المسودة','Close and keep draft')}</Button><Button type="button" variant="outline" disabled={busy||!!storageError||!!saved.pending&&!saved.receipt} onClick={newDraft}>{text(saved.receipt?'فاتورة جديدة':'إفراغ المسودة بتأكيد',saved.receipt?'New invoice':'Confirm clear draft')}</Button></div>
      </DialogContent>
    </Dialog>
  </>;
}
