import type { inferRouterInputs } from '@trpc/server';
import type { AppRouter } from '../../../../server/routers';
import { businessDate, isCanonicalBusinessDate } from '@shared/businessDate';
import { parseUnits, formatUnits, type Currency } from '@shared/operationMoney';
import { computePaymentSplit } from '@shared/purchasePayment';
import { buildPaymentPayload, emptyPurchasePayment, validatePurchasePayment, type PurchasePaymentValue } from './PurchasePaymentSection';

export type CombinedCommand = inferRouterInputs<AppRouter>['supplierPurchases']['createInvoice'];
export type CombinedLine = { id:string; productType:'phone'|'accessory'|'spare_part'|'other'; name:string; imei:string; quantity:string; price:string; acquisition:string; payment:PurchasePaymentValue };
export type CombinedComponent = {id:string; kind:'supplier-discount'|'shipping'|'handling'; amount:string; payeeKind:'supplier'|'third-party'; partyId:string; partyName:string; evidenceRef:string; basis:'value'|'quantity'};
export type CombinedDraft = {supplierId:string; currency:Currency; date:string; sourceRef:string; reason:string; lines:CombinedLine[]; components:CombinedComponent[]; advance:{enabled:boolean;fundId:string;index:string;amount:string;expectedRemaining:string}};
export type CombinedFund = {id:string;currency:string;remaining:string;effectiveDate:string};
export const combinedLine = ():CombinedLine => ({id:crypto.randomUUID(),productType:'phone',name:'',imei:'',quantity:'1',price:'',acquisition:'',payment:emptyPurchasePayment()});
export const combinedComponent = ():CombinedComponent => ({id:crypto.randomUUID(),kind:'shipping',amount:'',payeeKind:'third-party',partyId:'',partyName:'',evidenceRef:'',basis:'value'});
export const combinedDraft = ():CombinedDraft => ({supplierId:'',currency:'IQD',date:businessDate(),sourceRef:'',reason:'',lines:[combinedLine()],components:[combinedComponent()],advance:{enabled:false,fundId:'',index:'',amount:'',expectedRemaining:''}});
const fail=(s:string):never=>{throw new Error(s);};
const ref=(s:string,min:number,max:number,label:string)=>{const value=s.trim();if(value.length<min||value.length>max)fail(label);return value;};
const money=(s:string,c:Currency,max=999999999999n)=>{if(!/^\d+(?:\.\d{1,2})?$/.test(s))return fail('أدخل مبلغاً صريحاً بدقة العملة');return parseUnits(s,c,max);};

/** No guessed allocation: users confirm the acquisition total per row. The
 * authoritative server computes allocations after assigning real purchase IDs.
 * Remainder ties can depend on those IDs, so the UI must not silently invent them. */
export function buildCombinedCommand(d:CombinedDraft, suppliers:readonly {id:string;name:string}[], funds:readonly CombinedFund[], options:{bank:boolean;advances:boolean}, requestId:string):CombinedCommand {
  const supplier=suppliers.find(s=>s.id===d.supplierId&&!s.id.startsWith('__'));
  if(!supplier)fail('اختر مورداً مثبتاً من القائمة');
  if(!['IQD','USD'].includes(d.currency))fail('عملة غير صالحة');
  if(!isCanonicalBusinessDate(d.date)||d.date>businessDate())fail('تاريخ الشراء غير صالح أو مستقبلي');
  if(d.lines.length<1||d.lines.length>25||d.components.length<1||d.components.length>30)fail('عدد البنود أو مكونات التكلفة خارج الحد');
  if(new Set(d.lines.map(l=>l.id)).size!==d.lines.length||new Set(d.components.map(c=>c.id)).size!==d.components.length)fail('هوية بند مكررة');
  const base:bigint[]=[], paid:bigint[]=[], acquisition:bigint[]=[], imeis=new Set<string>();
  const lines=d.lines.map(l=>{
    if(!['phone','accessory','spare_part','other'].includes(l.productType))fail('نوع صنف غير صالح');
    const quantity=Number(l.quantity);
    if(!/^\d+$/.test(l.quantity)||!Number.isSafeInteger(quantity)||quantity<1||quantity>100000||(l.productType==='phone'&&quantity!==1))fail('كمية الصنف غير صالحة؛ الهاتف قطعة واحدة');
    const imei=l.imei.trim().replace(/\s/g,'');
    if(imei&&(quantity!==1||imeis.has(imei)))fail('الرقم التسلسلي مكرر أو كميته ليست واحدة');
    if(imei)imeis.add(imei);
    const unit=money(l.price,d.currency,d.currency==='USD'?9999999999n:999999999999n),total=unit*BigInt(quantity);
    if(total<=0n||total>(d.currency==='IQD'?2147483647n:999999999999n))fail('إجمالي الصنف خارج السعة');
    const totalNumber=Number(formatUnits(total,d.currency));
    const problem=validatePurchasePayment({value:l.payment,total:totalNumber,currency:d.currency,purchaseDate:d.date,allowBankTransfer:options.bank,bankSelectionEnabled:options.bank,lang:'ar'});
    if(problem)fail(problem);
    const split=computePaymentSplit({total:totalNumber,currency:d.currency,method:l.payment.method,paidAmount:l.payment.paidAmount===''?undefined:Number(l.payment.paidAmount)});
    if(!split.ok)return fail('تقسيم دفع غير صالح');
    const expected=money(l.acquisition,d.currency);
    if(expected<=0n||expected%BigInt(quantity)!==0n)fail('تكلفة الاقتناء المعتمدة يجب أن تقبل تكلفة وحدة دقيقة وموجبة');
    if(d.currency==='IQD'&&expected/BigInt(quantity)>2147483647n)fail('تكلفة الوحدة تتجاوز سعة المخزون');
    base.push(total);paid.push(parseUnits(split.paid,d.currency));acquisition.push(expected);
    return {supplierId:supplier!.id,purchaseDate:d.date,purchaseCurrency:d.currency,productType:l.productType,name:ref(l.name,1,255,'أدخل اسم الصنف'),imei:imei||undefined,quantity,priceOriginal:Number(formatUnits(unit,d.currency)),destination:'inventory' as const,payment:buildPaymentPayload(l.payment,split,options.bank,options.bank)};
  });
  let capitalized=0n,discount=0n,supplierDelta=0n;
  const identities=new Map<string,string>();identities.set(supplier!.id,supplier!.name);
  const components=d.components.map(c=>{
    if(!['shipping','handling','supplier-discount'].includes(c.kind)||!['value','quantity'].includes(c.basis)||!['supplier','third-party'].includes(c.payeeKind))fail('مكون تكلفة أو أساس توزيع غير صالح');
    const amount=money(c.amount,d.currency);if(amount<=0n)fail('قيمة المكون يجب أن تكون موجبة');
    const partyId=c.payeeKind==='supplier'?supplier!.id:ref(c.partyId,1,64,'أدخل هوية الطرف الثالث المستقلة');
    const partyName=c.payeeKind==='supplier'?supplier!.name:ref(c.partyName,1,255,'أدخل اسم الطرف الثالث');
    if(c.payeeKind==='third-party'&&partyId===supplier!.id)fail('الطرف الثالث مستقل عن المورد');
    if(identities.has(partyId)&&identities.get(partyId)!==partyName)fail('هوية طرف متعارضة');identities.set(partyId,partyName);
    if(c.kind==='supplier-discount'&&c.payeeKind!=='supplier')fail('خصم المورد يخص المورد فقط');
    const signed=c.kind==='supplier-discount'?-amount:amount;
    if(c.kind==='supplier-discount')discount+=amount;
    capitalized+=signed;if(c.payeeKind==='supplier')supplierDelta+=signed;
    return {id:ref(c.id,1,64,'هوية مكون غير صالحة'),kind:c.kind,amount:formatUnits(amount,d.currency),treatment:'capitalize' as const,payeeKind:c.payeeKind,partyId,partyName,evidenceRef:ref(c.evidenceRef,3,160,'أدخل مرجع إثبات التكلفة'),basis:c.basis};
  });
  const total=base.reduce((s,v)=>s+v,0n);
  if(discount>total)fail('الخصم يتجاوز أصل الشراء');
  if(acquisition.reduce((s,v)=>s+v,0n)!==total+capitalized)fail('مجموع تكاليف الاقتناء لا يساوي البضاعة بعد الخصم والشحن والمناولة');
  let advance:CombinedCommand['advance'];
  if(d.advance.enabled){
    if(!options.advances)fail('قدرة السلف غير مفعلة');
    const index=Number(d.advance.index);
    if(!/^\d+$/.test(d.advance.index)||!Number.isInteger(index)||index<0||index>=lines.length)fail('اختر بند تخصيص السلفة صراحة');
    const fund=funds.find(f=>f.id===d.advance.fundId&&f.currency===d.currency&&f.effectiveDate<=d.date);
    if(!fund)fail('اختر أصل سلفة موثقاً بنفس المورد والعملة والتاريخ');
    const amount=money(d.advance.amount,d.currency),remaining=money(d.advance.expectedRemaining,d.currency);
    if(amount<=0n||amount>money(fund!.remaining,d.currency)||amount>remaining)fail('التخصيص يتجاوز السلفة أو المتبقي المعتمد');
    if(remaining>base[index]+supplierDelta-paid[index] && lines.length===1)fail('المتبقي المعتمد يتجاوز ذمة البند');
    if(remaining>total+supplierDelta-paid.reduce((s,v)=>s+v,0n))fail('المتبقي المعتمد يتجاوز ذمة الفاتورة');
    advance={fundId:fund!.id,index,amount:formatUnits(amount,d.currency),expectedRemaining:formatUnits(remaining,d.currency)};
  }
  if(!/^[A-Za-z0-9_-]{16,36}$/.test(requestId))fail('هوية الطلب غير صالحة');
  // Keep the original reference visible; a durable, unique suffix lets the
  // existing read-only freight list recover this exact atomic invoice.
  const sourceRef=`${ref(d.sourceRef,3,120,'أدخل مرجع الفاتورة الأصلية (حتى 120 حرفاً)')} / ${requestId}`;
  return {optIn:true,approved:true,requestId,sourceRef,reason:ref(d.reason,3,300,'أدخل سبب الاعتماد'),lines,components,expectedAcquisitionUnits:acquisition.map(String),...(advance?{advance}:{})};
}

export type CombinedSaved = {version:1;draft:CombinedDraft;pending?:CombinedCommand;receipt?:string};
export function readCombinedSaved(raw:string|null):CombinedSaved|null {
  if(raw===null)return null;
  const s=JSON.parse(raw) as CombinedSaved;
  if(s?.version!==1||!s.draft||!Array.isArray(s.draft.lines)||!Array.isArray(s.draft.components)||!s.draft.advance||!s.draft.lines.every(l=>l&&typeof l.name==='string'&&l.payment)||!s.draft.components.every(c=>c&&typeof c.id==='string')||s.receipt!==undefined&&typeof s.receipt!=='string'||s.pending&&(!s.pending.requestId||s.pending.optIn!==true||s.pending.approved!==true||!Array.isArray(s.pending.lines)||!s.pending.sourceRef))fail('مسودة محفوظة غير صالحة؛ لا تنشئ بديلاً قبل مراجعتها');
  return s;
}

/** A missing recent document is not proof of rollback. Never auto-resend. */
export function combinedReceipt(p:CombinedCommand, docs:readonly {id:string;kind:string;supplierId:string;sourceRef:string;currency:string;effectiveDate:string}[]):string|null {
  const found=docs.filter(d=>d.kind==='post'&&d.supplierId===p.lines[0].supplierId&&d.sourceRef===p.sourceRef&&d.currency===p.lines[0].purchaseCurrency&&d.effectiveDate===p.lines[0].purchaseDate);
  return found.length===1?found[0].id:null;
}
