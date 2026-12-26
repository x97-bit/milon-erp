// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({write:true,queries:[] as any[],create:vi.fn(),adopt:vi.fn(),allocate:vi.fn(),invalidate:vi.fn(async()=>{}),refetch:vi.fn(async()=>({})),sources:[] as any[],hasMore:false,ineligibleCount:0}));
vi.mock('@/hooks/usePermissions',()=>({usePermissions:()=>({permissions:{accountingManage:h.write,suppliersManage:h.write,purchasesManage:h.write}})}));
vi.mock('@/lib/trpc',()=>({trpc:{useUtils:()=>Object.fromEntries(['v2advances','v2party','partyVouchers','unified','supplierPayments','supplierPurchases','suppliers','accounting','cashRegister'].map(k=>[k,{invalidate:h.invalidate}])),suppliers:{list:{useQuery:(_:any,o:any)=>{h.queries.push(['suppliers',o]);return {data:[{id:'supplier-a',name:'مورد'}]};}}},v2advances:{
 statement:{useQuery:(_:any,o:any)=>{h.queries.push(['statement',o]);return {refetch:h.refetch,data:undefined};}},
 partySources:{useQuery:(input:any,o:any)=>{h.queries.push(['sources',o,input]);return {data:{items:h.sources,hasMore:h.hasMore,ineligibleCount:h.ineligibleCount},refetch:h.refetch,isFetching:false};}},
 create:{useMutation:()=>({mutateAsync:h.create})},adoptPartyAdvance:{useMutation:()=>({mutateAsync:h.adopt})},allocate:{useMutation:()=>({mutateAsync:h.allocate})},refund:{useMutation:()=>({mutateAsync:h.create})},reverseAllocation:{useMutation:()=>({mutateAsync:h.create})},reverseRefund:{useMutation:()=>({mutateAsync:h.create})},reverseFund:{useMutation:()=>({mutateAsync:h.create})}
}}}));
import Panel from '../client/src/components/v2/advances';
import Picker from '../client/src/components/v2/advances-party';
let root:Root,node:HTMLDivElement;
const storageKey='xm-v2-advances:["store-a","user-a"]';
const source={partyId:'party-a',partyAdvanceId:'advance-a',sourceLedger:'v2',remaining:'50',currency:'IQD',voucherId:'voucher-a',amount:'100',effectiveDate:'2026-12-20',cashTransactionId:'cash-a',journalEntryId:'journal-a'};
const pending={kind:'adoptPartyAdvance',input:{supplierId:'supplier-a',requestId:'request-source-0001',effectiveDate:'2026-12-24',reason:'سبب معتمد',approved:true,partyId:'party-a',partyAdvanceId:'advance-a',sourceLedger:'v2',expectedRemaining:'50'}};
async function render(){await act(async()=>root.render(React.createElement(Panel)));}
async function enable(){await act(async()=>node.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());}
async function change(select:HTMLSelectElement,value:string){await act(async()=>{select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));});}
async function retry(){await act(async()=>[...node.querySelectorAll('button')].find(b=>b.textContent==='إعادة الطلب الأصلي بنفس المفتاح')!.click());}
beforeEach(()=>{vi.stubGlobal('React',React);(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.clearAllMocks();h.write=true;h.queries.length=0;h.sources=[source];h.hasMore=false;h.ineligibleCount=0;localStorage.clear();sessionStorage.clear();sessionStorage.setItem('currentStoreId','store-a');sessionStorage.setItem('authOpenId','user-a');node=document.createElement('div');document.body.append(node);root=createRoot(node);});
afterEach(async()=>{await act(async()=>root.unmount());node.remove();vi.unstubAllGlobals();});
describe('supplier advance real source workflow',()=>{
 it('does not query source receipts or post until explicit local opt-in and action choice',async()=>{await render();expect(h.queries.every(([,o])=>o.enabled===false)).toBe(true);expect(h.queries.some(([name])=>name==='sources')).toBe(false);await enable();expect(h.adopt).not.toHaveBeenCalled();expect(h.queries.some(([name])=>name==='sources')).toBe(false);});
 it('selects actual source receipt rather than accepting hand-typed party identifiers',async()=>{
  await render();await enable();await change(node.querySelector<HTMLSelectElement>('[aria-label="المورد"]')!,'supplier-a');await change([...node.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='adoptPartyAdvance'))!,'adoptPartyAdvance');
  const select=[...node.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='v2:advance-a'))!;expect(select).toBeDefined();await change(select,'v2:advance-a');
  expect(node.textContent).toContain('حركة أصلية cash-a');expect(node.textContent).toContain('قيد أصلي journal-a');expect(node.textContent).not.toContain('معرّف الطرف');
  const boxes=node.querySelectorAll<HTMLInputElement>('input[type=checkbox]');await act(async()=>boxes[boxes.length-1].click());h.adopt.mockResolvedValue({id:'transferred'});await act(async()=>node.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
  expect(h.adopt).toHaveBeenCalledTimes(1);expect(h.adopt.mock.calls[0][0]).toMatchObject({supplierId:'supplier-a',partyId:'party-a',partyAdvanceId:'advance-a',sourceLedger:'v2',expectedRemaining:'50',approved:true});expect(h.adopt.mock.calls[0][0].requestId).toMatch(/^[a-f0-9-]{36}$/);expect(h.create).not.toHaveBeenCalled();
 });
 it('replays the exact stored source/remaining with no new identity or automatic submission',async()=>{localStorage.setItem(storageKey,JSON.stringify(pending));h.adopt.mockResolvedValue({id:'saved-source'});await render();await enable();expect(h.adopt).not.toHaveBeenCalled();await retry();expect(h.adopt).toHaveBeenCalledTimes(1);expect(h.adopt).toHaveBeenCalledWith(pending.input);expect(localStorage.getItem(storageKey)).toBeNull();});
 it('retains uncertain transfer payload and blocks creating another operation',async()=>{localStorage.setItem(storageKey,JSON.stringify(pending));h.adopt.mockRejectedValue(Error('lost reply'));await render();await enable();await retry();expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual(pending);expect(node.querySelector('fieldset')?.disabled).toBe(true);});
 it.each(['{}','{"kind":"adoptPartyAdvance"}','{"kind":"invalid","input":{"requestId":"a"}}','"junk"','null'])('malformed saved request %s fails closed without crashing or replacement',async value=>{localStorage.setItem(storageKey,value);await render();await enable();expect(node.textContent).toContain('بيانات تخزين غير صالحة');expect(node.querySelector('fieldset')?.disabled).toBe(true);await retry();expect(h.adopt).not.toHaveBeenCalled();expect(h.create).not.toHaveBeenCalled();expect(localStorage.getItem(storageKey)).toBe(value);});
 it('source picker reports partial and rejected evidence, and stale selection visibly',async()=>{
  h.hasMore=true;h.ineligibleCount=2;await act(async()=>root.render(React.createElement(Picker,{supplierId:'supplier-a',effectiveDate:'2026-12-24',value:{partyId:'party-a',partyAdvanceId:'advance-a',sourceLedger:'v2',expectedRemaining:'49',currency:'IQD',voucherId:'voucher-a'},onChange:()=>{}})));
  expect(node.textContent).toContain('قائمة المصادر محدودة');expect(node.textContent).toContain('استُبعدت 2 سلفة');expect(node.textContent).toContain('تغير المصدر أو المتبقي');
 });
 it('refetch failure after committed source transfer cannot become financial failure',async()=>{localStorage.setItem(storageKey,JSON.stringify(pending));h.adopt.mockResolvedValue({id:'saved'});h.invalidate.mockRejectedValueOnce(Error('refresh'));await render();await enable();await retry();expect(node.textContent).toContain('تم اعتماد العملية saved؛ تعذر تحديث العرض');expect(node.textContent).not.toContain('نتيجة الطلب غير مؤكدة');expect(h.adopt).toHaveBeenCalledTimes(1);});
 it('permission loss disables transfer replay',async()=>{h.write=false;localStorage.setItem(storageKey,JSON.stringify(pending));await render();await enable();await retry();expect(h.adopt).not.toHaveBeenCalled();expect(node.querySelector('form')).toBeNull();});
});
