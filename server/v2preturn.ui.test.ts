// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
const h=vi.hoisted(()=>({calls:[] as any[],mutations:[] as any[],permissions:{} as any,listError:false,sourceError:false,data:null as any,success:false}));
vi.mock('../client/src/hooks/usePermissions',()=>({usePermissions:()=>({permissions:h.permissions})}));
vi.mock('../client/src/lib/trpc',()=>{
 const mutation=(kind:string)=>({useMutation:()=>({isPending:false,isSuccess:h.success,mutate:(input:any)=>h.mutations.push({kind,input}),reset:()=>{h.success=false}})});
 return {trpc:{useUtils:()=>({v2preturn:{invalidate:async()=>undefined}}),v2preturn:{
  source:{useQuery:(input:any,options:any)=>{h.calls.push({kind:'source',input,enabled:options.enabled});return {data:options.enabled?h.data:undefined,isFetching:false,isError:h.sourceError,error:{message:'source unavailable'},refetch:vi.fn()}}},
  list:{useQuery:(input:any)=>{h.calls.push({kind:'list',input});return {data:h.listError?undefined:{documents:[],credits:[]},isPending:false,isError:h.listError,error:{message:'history unavailable'},refetch:vi.fn()}}},
  create:mutation('create'),allocateCredit:mutation('allocate'),reverse:mutation('reverse'),reverseAllocation:mutation('reverseAllocation'),
 }}};
});
const {default:Panel}=await import('../client/src/components/v2/preturn');
let container:HTMLDivElement,root:Root;
const render=async(enabled?:boolean)=>{await act(async()=>{root.render(React.createElement(Panel,{enabled}));});};
const click=async(el:Element|null)=>{expect(el).not.toBeNull();await act(async()=>{(el as HTMLElement).click();});};
const text=()=>container.textContent||'';
const button=(label:string)=>[...container.querySelectorAll('button')].find(e=>e.textContent?.includes(label))!;
const change=async(input:HTMLInputElement,value:string)=>{await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});};
beforeEach(()=>{
 (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;h.calls=[];h.mutations=[];h.listError=false;h.sourceError=false;h.data=null;h.success=false;
 h.permissions={purchasesView:true,accountingView:true,purchasesManage:true,inventoryManage:true,accountingManage:true};
 container=document.createElement('div');document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
describe('preturn panel opt-in and actual React interaction',()=>{
 it('default and explicit OFF never invoke V2 query or mutation hooks',async()=>{await render();expect(text()).toContain('غير مفعلة');expect(h.calls).toEqual([]);await render(false);expect(h.calls).toEqual([]);expect(h.mutations).toEqual([]);});
 it('server-enabled UI still requires explicit operator opt-in before any V2 read',async()=>{await render(true);expect(h.calls).toEqual([]);await click(container.querySelector('input[type=checkbox]'));expect(h.calls.some(c=>c.kind==='list'&&c.input.optIn===true)).toBe(true);expect(h.mutations).toEqual([]);expect(text()).toContain('لا توجد مرتجعات');});
 it('switching operator opt-in back OFF unmounts financial controls',async()=>{await render(true);await click(container.querySelector('input[type=checkbox]'));expect(button('اعتماد مرتجع')).toBeDefined();await click(container.querySelector('input[type=checkbox]'));expect(text()).not.toContain('اعتماد مرتجع');expect(h.mutations).toEqual([]);});
 it('denied read permission prevents V2 hooks despite server enabled',async()=>{h.permissions.accountingView=false;await render(true);expect(text()).toContain('ليس لديك صلاحية');expect(h.calls).toEqual([]);});
 it('view-only user cannot post return or allocate/reverse credit',async()=>{h.permissions.accountingManage=false;await render(true);await click(container.querySelector('input[type=checkbox]'));expect(button('اعتماد مرتجع').disabled).toBe(true);expect(button('تخصيص الرصيد').disabled).toBe(true);expect(button('عكس المرتجع').disabled).toBe(true);expect(h.mutations).toEqual([]);});
 it('history failure is not shown as a successful empty ledger',async()=>{h.listError=true;await render(true);await click(container.querySelector('input[type=checkbox]'));expect(text()).toContain('تعذر تحميل السجل');expect(text()).not.toContain('لا توجد مرتجعات مسجلة');expect(button('إعادة المحاولة')).toBeDefined();});
 it('requires valid source and explicit confirmation before posting',async()=>{await render(true);await click(container.querySelector('input[type=checkbox]'));expect(button('اعتماد مرتجع').disabled).toBe(true);await click(button('اعتماد مرتجع'));expect(h.mutations).toEqual([]);});
 it('actual form submits original snapshot, currency split and mandatory policy once confirmed',async()=>{
   h.data={inventoryId:'item-a',snapshot:'a'.repeat(64),name:'Original',supplierName:'Supplier',imei:null,originalQuantity:10,eligibleQuantity:8,priorQuantity:2,originalUnitCost:'200000',originalUnitCostIqd:200000,currency:'IQD',outstanding:'1600000',refundable:'0'};
   await render(true);await click(container.querySelector('input[type=checkbox]'));
   const purchase=container.querySelector('form input') as HTMLInputElement;await change(purchase,'purchase-a');
   await act(async()=>{container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
   expect(text()).toContain('المتاح 8');expect(button('اعتماد مرتجع').disabled).toBe(true);
   const confirmation=[...container.querySelectorAll('label')].find(l=>l.textContent?.includes('راجعت المستند'))!.querySelector('input')!;await click(confirmation);
   await click(button('اعتماد مرتجع'));expect(h.mutations).toHaveLength(1);expect(h.mutations[0]).toMatchObject({kind:'create',input:{optIn:true,policy:'original-cost-v1',purchaseId:'purchase-a',inventoryId:'item-a',expectedSnapshot:'a'.repeat(64),reducePayable:'0',refund:'0',futureCredit:'0'}});
   await click(button('إعادة الطلب نفسه'));expect(h.mutations).toHaveLength(2);expect(h.mutations[1].input).toEqual(h.mutations[0].input);
   await click(button('عملية جديدة'));expect(button('اعتماد مرتجع').disabled).toBe(true);
 });
});
