/* @vitest-environment jsdom */
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
const state=vi.hoisted(()=>({settle:vi.fn(),reverse:vi.fn(),refresh:vi.fn()}));
vi.mock('../client/src/lib/trpc',()=>({trpc:{useUtils:()=>({}),v2freight:{list:{useQuery:()=>({})},liabilities:{useQuery:()=>({})},preview:{useMutation:()=>({isPending:false})},post:{useMutation:()=>({isPending:false})},reverse:{useMutation:()=>({isPending:false})},settle:{useMutation:()=>({mutateAsync:state.settle,isPending:false})},reverseSettlement:{useMutation:()=>({mutateAsync:state.reverse,isPending:false})}}}}));
import FreightPanel from '../client/src/components/v2/freight';
import FreightPayments from '../client/src/components/v2/freightPayments';
let root:Root,container:HTMLDivElement;
const full={canView:true,canManage:true};
const docs=[{id:'d',kind:'post',currency:'IQD',sourceRef:'cost-one',result:{liabilities:[{partyId:'carrier',partyName:'ناقل',partyKind:'third-party',amountUnits:'100'},{partyId:'supplier',partyName:'مورد',amountUnits:'-10'}]}},{id:'s',kind:'settlement',currency:'IQD',sourceRef:'pay-one',result:{partyName:'ناقل'}}];
async function render(access=full){await act(async()=>root.render(React.createElement(FreightPayments,{access,currency:'IQD',documents:docs,onComplete:state.refresh})));}
async function change(label:string,value:string){const l=[...container.querySelectorAll('label')].find(l=>l.textContent?.startsWith(label))!;expect(l).toBeDefined();const input=l.querySelector('input,select') as HTMLInputElement;await act(async()=>{Object.getOwnPropertyDescriptor(input.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});}
const button=(text:string)=>[...container.querySelectorAll('button')].find(b=>b.textContent===text)!;
async function click(text:string){expect(button(text)).toBeDefined();await act(async()=>button(text).click());}
async function fill(){await change('مستند المطالبة','d');await change('الطرف صاحب المطالبة','carrier');await change('مبلغ السداد','40');await change('تاريخ السداد','2026-12-24');await change('مرجع السداد','payment-one');await change('سبب السداد','سبب سداد موثق');}
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;container=document.createElement('div');document.body.appendChild(container);root=createRoot(container);state.settle.mockReset().mockResolvedValue({id:'posted'});state.reverse.mockReset().mockResolvedValue({id:'reversed'});state.refresh.mockReset().mockResolvedValue(undefined);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
describe('XM-07-07 ordinary purchase and payment controls',()=>{
 it('selects an ordinary purchase from supplied list without asking user for raw source identity',async()=>{
  await act(async()=>root.render(React.createElement(FreightPanel,{access:full,purchases:[{id:'purchase-one',supplierId:'supplier-one',supplierName:'المورد',name:'هاتف',purchaseCurrency:'USD',quantity:1,status:'in_stock'}]})));
  await act(async()=>(container.querySelector('input[type=checkbox]') as HTMLInputElement).click());await change('اختيار شراء من القائمة الحالية','purchase-one');
  const supplier=[...container.querySelectorAll('label')].find(l=>l.textContent?.startsWith('مرجع المورد'))!.querySelector('input')!;expect(supplier.value).toBe('supplier-one');expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('purchase-one');
 });
 it('sends a source-specific cash payment and excludes negative supplier discount from selectable parties',async()=>{
  await render();await fill();expect(container.querySelector('select')?.textContent).toContain('cost-one');expect([...container.querySelectorAll('option')].some(o=>o.value==='supplier')).toBe(false);await click('اعتماد سداد المطالبة');
  expect(state.settle.mock.calls[0][0]).toMatchObject({documentId:'d',partyId:'carrier',amount:'40',channel:'cash'});expect(state.settle.mock.calls[0][0]).not.toHaveProperty('accountId');expect(state.refresh).toHaveBeenCalledTimes(1);
 });
 it('retains exact identity and input after lost response and blocks editing and reversal until recovery',async()=>{
  state.settle.mockRejectedValueOnce(Error('lost response'));await render();await fill();await click('اعتماد سداد المطالبة');const first=structuredClone(state.settle.mock.calls[0][0]);expect(container.querySelector('fieldset')?.disabled).toBe(true);expect(button('عكس السداد s').disabled).toBe(true);await click('إعادة محاولة السداد بنفس الهوية');expect(state.settle.mock.calls[1][0]).toEqual(first);
 });
 it('requires explicit bank account and passes it without any cash proof',async()=>{
  await render();await fill();await change('قناة السداد','bank_transfer');await click('اعتماد سداد المطالبة');expect(state.settle).not.toHaveBeenCalled();await change('مرجع الحساب الموثق','bank-one');await click('اعتماد سداد المطالبة');expect(state.settle.mock.calls[0][0]).toMatchObject({channel:'bank_transfer',accountId:'bank-one'});expect(state.settle.mock.calls[0][0]).not.toHaveProperty('cashId');
 });
 it('does not repeat payment if downstream refresh fails and hides actions without manage access',async()=>{
  state.refresh.mockRejectedValue(Error('read failure'));await render();await fill();await click('اعتماد سداد المطالبة');expect(container.textContent).toContain('لا تعد السداد');expect(state.settle).toHaveBeenCalledTimes(1);await render({canView:true,canManage:false});expect(button('اعتماد سداد المطالبة')).toBeUndefined();
 });
 it('retries reversal of the exact settlement source with original request identity',async()=>{
  state.reverse.mockRejectedValueOnce(Error('lost reversal'));await render();await change('تاريخ السداد','2026-12-25');await change('مرجع السداد','reverse-one');await change('سبب السداد','سبب عكس موثق');await click('عكس السداد s');const first=structuredClone(state.reverse.mock.calls[0][0]);expect(first.id).toBe('s');expect(button('اعتماد سداد المطالبة').disabled).toBe(true);await click('إعادة محاولة عكس السداد بنفس الهوية');expect(state.reverse.mock.calls[1][0]).toEqual(first);
 });
});
