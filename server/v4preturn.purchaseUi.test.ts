// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
const h=vi.hoisted(()=>({calls:[] as any[],mutations:[] as any[],permissions:{} as any,isAdmin:false,data:null as any,success:false,refreshFail:false,invalidations:[] as string[]}));
vi.mock('../client/src/hooks/usePermissions',()=>({usePermissions:()=>({permissions:h.permissions,isAdmin:h.isAdmin})}));
vi.mock('../client/src/lib/trpc',()=>{
  const mutation=(kind:string)=>({useMutation:(callbacks:any)=>({isPending:false,isSuccess:h.success,mutate:(input:any)=>{h.mutations.push({kind,input});h.success=true;void callbacks.onSuccess?.({id:'committed',supplierAmount:'48000',currency:'IQD',refund:'16000',bankRefund:'12000',settlementDate:'2026-12-24'});},reset:()=>{h.success=false;}})});
  const invalidate=(name:string)=>({invalidate:async()=>{h.invalidations.push(name);if(h.refreshFail&&name==='inventory')throw Error('offline inventory reader');}});
  return {trpc:{v2bank:{list:{useQuery:()=>({data:[{id:'bank',currency:'IQD',name:'Bank',balance:'1000'},{id:'foreign-currency',currency:'USD',name:'Other',balance:'1.00'}]})}},useUtils:()=>Object.fromEntries(['v2preturn','supplierPurchases','suppliers','inventory','cashRegister','v2bank','accounting'].map(name=>[name,invalidate(name)])),v2preturn:{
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
it('normal purchase action stays silent for OFF and unauthorized operators',async()=>{await render('p',false);expect(container.textContent).toBe('');expect(h.calls).toEqual([]);h.permissions.accountingView=false;await render();expect(container.textContent).toBe('');expect(h.calls).toEqual([]);});
it('normal purchase action preselects only the selected original receipt after explicit opt-in',async()=>{await render();expect(h.calls).toEqual([]);await open();expect(h.calls.some(c=>c.purchaseId==='p')).toBe(true);expect(container.textContent).toContain('أصل الفاتورة المحفوظ: 10000');expect(container.textContent).toContain('supplier-advance');expect(container.textContent).toContain('2026-12-23');});
it('switching selected purchase resets the source snapshot draft and approval controls',async()=>{await render('p');await open();await click(label('راجعت المستند').querySelector('input')!);await render('other');expect(container.textContent).not.toContain('اعتماد مرتجع المورد');expect(h.mutations).toEqual([]);await click(container.querySelector('input[type=checkbox]')!);expect((container.querySelector('form input') as HTMLInputElement).value).toBe('other');});
it('posts an exact four-channel corrected-cost settlement and preserves committed receipt if a reader refresh fails',async()=>{
  await render();await open();await change('الكمية','4');await change('خفض الذمة','12000');await change('استرداد نقدي مثبت','16000');await change('استرداد بنكي مثبت','12000');const account=label('الحساب المالي غير النقدي').querySelector('select')!;
  expect([...account.options].map(option=>option.value)).toEqual(['','bank']);
  await act(async()=>{account.value='bank';account.dispatchEvent(new Event('change',{bubbles:true}));});await change('مرجع التحويل البنكي','wire');await change('رصيد مورد مستقبلي','8000');await change('مرجع إشعار المورد','credit-note');await change('سبب المرتجع','original goods returned');
  expect(container.textContent).toContain('قيمة المرتجع 48000 IQD');expect(container.textContent).toContain('التسوية متوازنة');expect(container.textContent).toContain('أثر كلفة المخزون 48000 IQD');
  h.refreshFail=true;await click(label('راجعت المستند').querySelector('input')!);await click(button('اعتماد مرتجع المورد'));
  expect(h.mutations).toHaveLength(1);expect(h.mutations[0].input).toMatchObject({purchaseId:'p',expectedSnapshot:'a'.repeat(64),quantity:4,reducePayable:'12000',refund:'16000',bankRefund:'12000',futureCredit:'8000',bankAccountId:'bank',bankReference:'wire'});
  expect(container.textContent).toContain('تم الاعتماد: committed');expect(container.textContent).toContain('ثبت إيصال العملية');expect(button('إعادة الطلب نفسه').disabled).toBe(true);expect(h.invalidations).toEqual(expect.arrayContaining(['supplierPurchases','suppliers','inventory','cashRegister','v2bank','accounting']));
  h.refreshFail=false;await click(button('تجديد القراءات فقط'));expect(h.mutations).toHaveLength(1);expect(container.textContent).not.toContain('ثبت إيصال العملية');
});
it('administrator uses the same server-authorized normal purchase controls despite absent employee grants',async()=>{h.permissions={};h.isAdmin=true;await render();await open();expect(button('اعتماد مرتجع المورد')).toBeTruthy();});
