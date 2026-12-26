// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
const h=vi.hoisted(()=>({calls:[] as any[],mutations:[] as any[],permissions:{} as any,isAdmin:false,data:null as any,success:false,refreshFail:false,invalidations:[] as string[]}));
vi.mock('../client/src/hooks/usePermissions',()=>({usePermissions:()=>({permissions:h.permissions,isAdmin:h.isAdmin})}));
vi.mock('../client/src/lib/trpc',()=>{
  const mutation=(kind:string)=>({useMutation:(callbacks:any)=>({isPending:false,isSuccess:h.success,mutate:(input:any)=>{h.mutations.push({kind,input});h.success=true;void callbacks.onSuccess?.({id:'committed',supplierAmount:'48000',currency:'IQD',refund:'16000',bankRefund:'12000',settlementDate:'2026-12-24'});},reset:()=>{h.success=false;}})});
  const invalidate=(name:string)=>({invalidate:async()=>{h.invalidations.push(name);if(h.refreshFail&&name==='inventory')throw Error('offline inventory reader');}});
  return {trpc:{useUtils:()=>Object.fromEntries(['v2preturn','supplierPurchases','suppliers','inventory','cashRegister','v2bank','accounting'].map(name=>[name,invalidate(name)])),v2preturn:{
    source:{useQuery:(input:any,options:any)=>{h.calls.push(input);return {data:options.enabled?h.data:undefined,isFetching:false,isError:false};}},
    list:{useQuery:()=>({data:{documents:[],credits:[],allocations:[]},isPending:false,isError:false})},
    create:mutation('create'),allocateCredit:mutation('allocate'),reverse:mutation('reverse'),reverseAllocation:mutation('reverseAllocation'),reconcilePayment:mutation('reconcile'),
  }}};
});
const {default:Action}=await import('../client/src/components/v2/preturnPurchaseAction');
let container:HTMLDivElement,root:Root;
const render=async(purchaseId='p',enabled=true)=>{await act(async()=>{root.render(React.createElement(Action,{purchaseId,enabled,bankEnabled:true}));});};
const button=(name:string)=>[...container.querySelectorAll('button')].find(b=>b.textContent?.includes(name))!;
const label=(name:string)=>[...container.querySelectorAll('label')].find(l=>l.textContent?.includes(name))!;
const click=async(element:Element)=>{expect(element).toBeTruthy();await act(async()=>{(element as HTMLElement).click();});};
const change=async(name:string,value:string)=>{const input=label(name).querySelector('input')!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});};
const open=async()=>{await click(button('مرتجع الفاتورة المحددة'));await click(container.querySelector('input[type=checkbox]')!);await act(async()=>{container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});};
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;h.calls=[];h.mutations=[];h.isAdmin=false;h.success=false;h.refreshFail=false;h.invalidations=[];h.permissions={purchasesView:true,accountingView:true,purchasesManage:true,inventoryManage:true,accountingManage:true};h.data={inventoryId:'i',snapshot:'a'.repeat(64),name:'Source',supplierName:'Supplier',currency:'IQD',originalQuantity:10,eligibleQuantity:8,priorQuantity:2,originalUnitCost:'12000',originalUnitCostIqd:12000,originalReceiptUnitCost:'10000',originalReceiptUnitCostIqd:10000,correctionCount:1,outstanding:'55000',sourceOutstanding:'55000',refundable:'45000',minimumEffectiveDate:'2026-12-23',paymentReferences:[{paymentId:'advance',kind:'supplier-advance',reference:'advance-leg',units:'10000'}],ambiguousPaymentIds:[]};container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
const policy='proportional-nonrecoverable-freight-v1';
async function proportional(){
  h.data={...h.data,policy,currency:'IQD',originalQuantity:10,eligibleQuantity:10,priorQuantity:0,originalUnitCost:'195000',originalUnitCostIqd:205000,originalReceiptUnitCost:'200000',originalReceiptUnitCostIqd:200000,correctionCount:0,outstanding:'1150000',sourceOutstanding:'1150000',refundable:'800000',physicalQuantity:10,soldQuantity:0,historicalSoldCostIqd:'0',costPolicy:{policy,originalQuantity:10,supplierUnit:195000,inventoryUnit:205000,supplierFreightUnit:0,nonRecoverableFreightUnit:10000,previouslyExpensedUnits:'0'}};
  await render();await open();const select=label('سياسة تخصيص المرتجع').querySelector('select')!;
  await act(async()=>{select.value=policy;select.dispatchEvent(new Event('change',{bubbles:true}));});
  await change('الكمية','2');await change('خفض الذمة','390000');await change('مرجع إشعار المورد','supplier-note');await change('سبب المرتجع','physical goods returned');
}
it('normal purchase action previews explicit supplier vs freight cost before posting only selected policy',async()=>{
  await proportional();expect(h.calls.at(-1)).toMatchObject({purchaseId:'p',policy});
  expect(container.textContent).toContain('قيمة المرتجع 390000 IQD');expect(container.textContent).toContain('أثر كلفة المخزون 410000 IQD');expect(container.textContent).toContain('الشحن غير المسترد 20000 IQD');expect(container.textContent).toContain('كلفة المخزون المتبقي 1640000');expect(container.textContent).toContain('أثر مطالبة الناقل 0 IQD');
  await click(label('راجعت المستند').querySelector('input')!);expect(button('اعتماد مرتجع المورد').disabled).toBe(true);
  await click(label('راجعت أن الشحن المستقل').querySelector('input')!);await click(label('راجعت المستند').querySelector('input')!);await click(button('اعتماد مرتجع المورد'));
  expect(h.mutations).toHaveLength(1);expect(h.mutations[0]).toMatchObject({kind:'create',input:{purchaseId:'p',policy,quantity:2,reducePayable:'390000'}});
});
it('source without proportional evidence cannot be confirmed even with checkbox acknowledgements',async()=>{
  await proportional();h.data={...h.data,costPolicy:null};await change('سبب المرتجع','new reason');
  await click(label('راجعت أن الشحن المستقل').querySelector('input')!);await click(label('راجعت المستند').querySelector('input')!);
  expect(button('اعتماد مرتجع المورد').disabled).toBe(true);expect(container.textContent).toContain('دليل السياسة النسبية غير متاح');expect(h.mutations).toEqual([]);
});
it('changing any reviewed quantity or settlement clears approval and cannot silently reuse review',async()=>{
  await proportional();await click(label('راجعت أن الشحن المستقل').querySelector('input')!);await click(label('راجعت المستند').querySelector('input')!);expect(button('اعتماد مرتجع المورد').disabled).toBe(false);
  await change('الكمية','3');expect((label('راجعت المستند').querySelector('input') as HTMLInputElement).checked).toBe(false);expect(button('اعتماد مرتجع المورد').disabled).toBe(true);expect(h.mutations).toEqual([]);
});
