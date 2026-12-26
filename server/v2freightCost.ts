import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { allocateUnits, parseUnits, formatUnits, type Currency } from '../shared/operationMoney';
import { reviewSupplierLandedCosts } from './rem24SupplierReview';

const ref = z.string().trim().min(1).max(64);
export const freightComponent = z.object({
  id: ref, kind: z.enum(['supplier-discount','shipping','handling','transportation','other-eligible','third-party-expense']),
  amount: z.string().max(30).regex(/^\d+(?:\.\d{1,2})?$/),
  discountPercent: z.string().regex(/^\d{1,3}(?:\.\d{1,2})?$/).optional(),
  treatment: z.enum(['capitalize','expense']),
  payeeKind: z.enum(['supplier','third-party']), partyId: ref, partyName: z.string().trim().min(1).max(255),
  evidenceRef: z.string().trim().min(3).max(160),
  basis: z.enum(['value','quantity','weight','manual']).default('value'),
  weights: z.array(z.object({purchaseId: ref, weight: z.string().regex(/^\d+$/).max(18)})).max(100).optional(),
}).strict();
export type CostComponent = z.infer<typeof freightComponent>;
export type CostSource = {purchaseId:string; inventoryId:string; quantity:number; productUnits:bigint; weight?:bigint};
const bad = (message:string):never => {throw new TRPCError({code:'BAD_REQUEST', message});};
const sum = (a:bigint[]) => a.reduce((s,v)=>s+v,0n);
export function calculateFreight(supplierId:string, storeId:string, currency:Currency, sources:CostSource[], components:CostComponent[], sourceRef:string) {
  const validated=z.array(freightComponent).min(1).max(30).safeParse(components);
  if(!validated.success)bad('مكونات التكلفة غير صالحة أو خارج الحد المسموح');
  components=validated.data!;
  const lines=[...sources].sort((a,b)=>a.purchaseId<b.purchaseId?-1:a.purchaseId>b.purchaseId?1:0);
  if (!lines.length || lines.length>100 || new Set(lines.map(l=>l.purchaseId)).size!==lines.length || new Set(lines.map(l=>l.inventoryId)).size!==lines.length || new Set(components.map(c=>c.id)).size!==components.length) bad('بنود فارغة أو مكررة');
  if (lines.some(l=>!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>100000||l.productUnits<0n)) bad('بنود الشراء غير صالحة');
  const evidence={storeId,supplierId,snapshotVersion:sourceRef,evidenceRef:sourceRef};
  // Preserve the read-only review dependency. Its closed proposal gates are NOT changed or used as authorization.
  reviewSupplierLandedCosts({storeId,supplierId,expectedSnapshotVersion:sourceRef},{currency,lines:lines.map(l=>({purchaseId:l.purchaseId,purchaseItemId:l.purchaseId,quantity:l.quantity,productUnits:l.productUnits,currency,evidence})),components:[],reviewEvidence:evidence});
  const capitalized=lines.map(()=>0n), expenses=lines.map(()=>0n), discounts=lines.map(()=>0n);
  const results:any[]=[];
  let supplierDelta=0n;
  const parties=new Map<string,{partyId:string;partyName:string;partyKind:string;amountUnits:bigint;evidenceRefs:string[]}>();
  // Stable component identities, never incidental client array order, own sequential percentage discounts.
  const stable=[...components].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const ordered=[...stable.filter(c=>c.kind==='supplier-discount'),...stable.filter(c=>c.kind!=='supplier-discount')];
  for(const c of ordered) {
    if(c.payeeKind==='supplier' && c.partyId!==supplierId) bad('مرجع المورد غير مطابق');
    if(c.payeeKind==='third-party' && c.partyId===supplierId) bad('الطرف الثالث يجب أن يكون مستقلاً عن المورد');
    if(c.kind==='supplier-discount' && (c.payeeKind!=='supplier'||c.treatment!=='capitalize')) bad('الخصم يخفض كلفة الأصل وذمة المورد فقط');
    if(c.kind==='third-party-expense' && (c.payeeKind!=='third-party'||c.treatment!=='expense')) bad('مصروف الطرف الثالث لا يرسمل');
    let amount=parseUnits(c.amount,currency,999999999999n);
    if(c.discountPercent!==undefined){
      if(c.kind!=='supplier-discount'||amount!==0n) bad('للخصم النسبي أرسل المبلغ صفرًا');
      const bp=parseUnits(c.discountPercent,'USD',10000n);
      amount=(sum(lines.map((l,i)=>l.productUnits-discounts[i]))*bp+5000n)/10000n;
    }
    if(amount<=0n) bad('قيمة المكون يجب أن تكون موجبة');
    const sign=c.kind==='supplier-discount'?-1n:1n;
    let weights:bigint[];
    if(c.basis==='quantity') weights=lines.map(l=>BigInt(l.quantity));
    else if(c.basis==='value') weights=lines.map((l,i)=>l.productUnits-discounts[i]);
    else if(c.basis==='weight') {
      if(lines.some(l=>l.weight===undefined||l.weight<=0n)) bad('لا توجد أوزان مستندية لكل الأصناف');
      weights=lines.map(l=>l.weight!);
    } else {
      if(!c.weights || c.weights.length!==lines.length || new Set(c.weights.map(w=>w.purchaseId)).size!==lines.length) bad('التوزيع اليدوي يجب أن يغطي كل بند مرة واحدة');
      weights=lines.map(l=>{const w=c.weights!.find(w=>w.purchaseId===l.purchaseId);if(!w)bad('بند توزيع مفقود');return BigInt(w!.weight);});
      if(sum(weights)!==amount) bad('مجموع التوزيع اليدوي لا يطابق المكون');
    }
    if(c.basis!=='manual' && c.weights?.length) bad('أوزان الطلب مسموحة للتوزيع اليدوي فقط؛ الوزن يؤخذ من مستند المصدر');
    let allocations:bigint[];
    try { allocations=c.basis==='manual'?weights.map(w=>w*sign):allocateUnits(amount*sign,weights); }
    catch {return bad('أساس توزيع غير صالح');}
    if(c.basis==='value'||c.basis==='quantity') {
      const checked=reviewSupplierLandedCosts({storeId,supplierId,expectedSnapshotVersion:sourceRef},{currency,lines:lines.map((l,i)=>({purchaseId:l.purchaseId,purchaseItemId:l.purchaseId,quantity:l.quantity,productUnits:l.productUnits-discounts[i],currency,evidence})),components:[{id:c.id,kind:c.kind,amountUnits:amount,currency,payee:c.payeeKind==='supplier'?{kind:'supplier'}:{kind:'third-party',partyId:c.partyId},treatment:c.treatment,selectedPolicy:{basis:c.basis,weights:lines.map((l,i)=>({purchaseItemId:l.purchaseId,weight:weights[i]})),evidence},evidence}],reviewEvidence:evidence});
      if(checked.components[0].allocations.some((a,i)=>a.units!==allocations[i])) bad('عدم تطابق المراجعة المستقلة');
    }
    allocations.forEach((a,i)=>{
      if(c.kind==='supplier-discount'){discounts[i]-=a;if(discounts[i]>lines[i].productUnits)bad('الخصم يتجاوز صافي الشراء');}
      if(c.treatment==='capitalize')capitalized[i]+=a;else expenses[i]+=a;
    });
    if(c.payeeKind==='supplier')supplierDelta+=amount*sign;
    const prior=parties.get(c.partyId);
    if(prior && (prior.partyName!==c.partyName||prior.partyKind!==c.payeeKind))bad('هوية طرف متعارضة');
    parties.set(c.partyId,{partyId:c.partyId,partyName:c.partyName,partyKind:c.payeeKind,amountUnits:(prior?.amountUnits??0n)+amount*sign,evidenceRefs:[...(prior?.evidenceRefs??[]),c.evidenceRef]});
    results.push({...c,amount:formatUnits(amount,currency),signedUnits:String(amount*sign),allocations:lines.map((l,i)=>({purchaseId:l.purchaseId,units:String(allocations[i])}))});
  }
  const capitalizedUnits=sum(capitalized),expenseUnits=sum(expenses),thirdPartyUnits=sum([...parties.values()].filter(p=>p.partyKind==='third-party').map(p=>p.amountUnits));
  if(capitalizedUnits+expenseUnits!==supplierDelta+thirdPartyUnits)bad('مصالحة تكلفة الوصول غير متوازنة');
  return {version:1 as const,sourceRef,currency,components:results,lines:lines.map((l,i)=>({purchaseId:l.purchaseId,inventoryId:l.inventoryId,quantity:l.quantity,productUnits:String(l.productUnits),capitalizedUnits:String(capitalized[i]),expenseUnits:String(expenses[i]),acquisitionUnits:String(l.productUnits+capitalized[i])})),capitalizedUnits:String(capitalizedUnits),expenseUnits:String(expenseUnits),supplierDeltaUnits:String(supplierDelta),thirdPartyUnits:String(thirdPartyUnits),supplierProductUnits:String(sum(lines.map(l=>l.productUnits))),liabilities:[...parties.values()].map(p=>({...p,amountUnits:String(p.amountUnits)}))};
}
