// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
const h=vi.hoisted(()=>({calls:[] as any[],mutations:[] as any[],sourceError:false,data:null as any}));
vi.mock('../client/src/hooks/usePermissions',()=>({usePermissions:()=>({permissions:{purchasesView:true,accountingView:true,purchasesManage:true,inventoryManage:true,accountingManage:true}})}));
vi.mock('../client/src/lib/trpc',()=>{
 const mutation=(kind:string)=>({useMutation:()=>({isPending:false,isSuccess:false,mutate:(input:any)=>h.mutations.push({kind,input}),reset:()=>{}})});
 return {trpc:{v2bank:{list:{useQuery:()=>({data:[{id:'bank-a',kind:'wallet',currency:'IQD',name:'Wallet',balance:'20000'}]})}},useUtils:()=>({v2preturn:{invalidate:async()=>undefined}}),v2preturn:{
  source:{useQuery:(input:any,options:any)=>{h.calls.push(input);return {data:options.enabled?h.data:undefined,isFetching:false,isError:h.sourceError,error:{message:'source offline'},refetch:vi.fn()};}},
  list:{useQuery:()=>({data:{documents:[],credits:[],allocations:[]},isPending:false,isError:false})},
  create:mutation('create'),allocateCredit:mutation('allocate'),reverse:mutation('reverse'),reverseAllocation:mutation('reverseAllocation'),reconcilePayment:mutation('reconcile'),
 }}};
});
const {default:Panel}=await import('../client/src/components/v2/preturn');
let container:HTMLDivElement,root:Root;
const render=async(bankEnabled=false,enabled=true)=>{await act(async()=>{root.render(React.createElement(Panel,{enabled,bankEnabled,initialPurchaseId:'receipt-a'}));});};
const click=async(el:Element|null|undefined)=>{expect(el).toBeTruthy();await act(async()=>{(el as HTMLElement).click();});};
const label=(text:string)=>[...container.querySelectorAll('label')].find(l=>l.textContent?.includes(text))!;
const button=(text:string)=>[...container.querySelectorAll('button')].find(b=>b.textContent?.includes(text))!;
const change=async(el:HTMLInputElement,value:string)=>{await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));});};
const preview=async()=>{await click(container.querySelector('input[type=checkbox]'));await act(async()=>{container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});};
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;h.calls=[];h.mutations=[];h.sourceError=false;h.data={inventoryId:'item-a',snapshot:'a'.repeat(64),name:'Source',supplierName:'Supplier',originalQuantity:10,eligibleQuantity:8,priorQuantity:2,originalUnitCost:'10000',originalUnitCostIqd:10000,currency:'IQD',outstanding:'80000',sourceOutstanding:'80000',refundable:'80000',paymentReferences:[],ambiguousPaymentIds:[]};container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
it('bank-enabled parent never bypasses default OFF or explicit operator opt-in',async()=>{await render(true,false);expect(h.calls).toEqual([]);await render(true);expect(h.calls).toEqual([]);expect(container.textContent).not.toContain('استرداد بنكي مثبت');await preview();expect(label('استرداد بنكي مثبت')).toBeTruthy();expect((container.querySelector('form input') as HTMLInputElement).value).toBe('receipt-a');});
it('full mode selects every remaining original unit rather than an arbitrary quantity',async()=>{await render();await preview();const select=container.querySelector('select')!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')!.set!.call(select,'full');select.dispatchEvent(new Event('change',{bubbles:true}));});expect((label('الكمية').querySelector('input') as HTMLInputElement).value).toBe('8');});
it('freezes bank amount, account, reference and operation ID across a source failure',async()=>{await render(true);await preview();await change(label('استرداد بنكي مثبت').querySelector('input')!,'10000');const pick=label('الحساب المالي غير النقدي').querySelector('select')!;expect(pick.options[1].textContent).toContain('Wallet');await act(async()=>{pick.value='bank-a';pick.dispatchEvent(new Event('change',{bubbles:true}));});await change(label('مرجع التحويل البنكي').querySelector('input')!,'supplier-wire');await click(label('راجعت المستند').querySelector('input'));await click(button('اعتماد مرتجع'));expect(h.mutations[0].input).toMatchObject({purchaseId:'receipt-a',bankRefund:'10000',bankAccountId:'bank-a',bankReference:'supplier-wire'});h.sourceError=true;await render(true);expect(button('إعادة الطلب نفسه').disabled).toBe(false);await click(button('إعادة الطلب نفسه'));expect(h.mutations[1].input).toEqual(h.mutations[0].input);});
it('does not mount reconciliation until requested and displays ambiguous payment references',async()=>{h.data.ambiguousPaymentIds=['unallocated-payment'];await render();await preview();expect(container.textContent).toContain('unallocated-payment');expect(container.querySelector('[aria-label="مصالحة دفعة المورد"]')).toBeNull();await click(button('مصالحة الدفعات اللاحقة'));expect(container.querySelector('[aria-label="مصالحة دفعة المورد"]')).toBeTruthy();expect(h.mutations).toEqual([]);});
