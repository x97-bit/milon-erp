/* @vitest-environment jsdom */
import * as React from 'react';
import {act, createElement} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {vi, beforeEach, afterEach, it,expect} from 'vitest';
const x=vi.hoisted(()=>({debt:{} as any, post:vi.fn(),relieve:vi.fn(),success:vi.fn(),close:vi.fn(),refresh:vi.fn(),locale:'en'}));
vi.mock('@/contexts/WorkspaceLocale',()=>({useWorkspaceLanguage:()=>({locale:x.locale,isRtl:x.locale!=='en'})}));
vi.mock('sonner',()=>({toast:{success:x.success}}));
vi.mock('@/lib/trpc',()=>({trpc:{debts:{getById:{useQuery:()=>({data:x.debt})},correctPayment:{useMutation:()=>({mutateAsync:x.post})},relieve:{useMutation:()=>({mutateAsync:x.relieve})}}}}));
import {DebtControls} from '@/components/debts/DebtControls';
let root:Root;let el:HTMLDivElement;
const render=()=>act(async()=>root.render(createElement(DebtControls,{id:'d',close:x.close,refresh:x.refresh})));
const button=(name:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===name)!;
async function change(selector:string,value:string){const elem=document.querySelector(selector)!;await act(async()=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(elem),'value')!.set!.call(elem,value);elem.dispatchEvent(new Event(selector==='select'?'change':'input',{bubbles:true}));});}
const click=(key:string)=>act(async()=>button(key).click());
beforeEach(()=>{
 vi.stubGlobal('React',React);vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.clearAllMocks();x.locale='en';
 x.debt={id:'d',customerName:'Synthetic',customerProfileId:'p',currency:'IQD',direction:'receivable',totalAmount:'500000.00',paidAmount:'150000.00',remainingAmount:'350000.00',transactions:[],payments:[{id:'dpay-0123456789',paymentDate:'2026-12-16',amount:'150000.00',paymentMethod:'cash'}]};
 el=document.createElement('div');document.body.appendChild(el);root=createRoot(el);
});
afterEach(async()=>{await act(async()=>root.unmount());el.remove();vi.unstubAllGlobals();});
it('previews precise IQD, preserves request and reason on failure, confirms once',async()=>{
 x.post.mockRejectedValueOnce(Error('Connection lost')).mockResolvedValueOnce({success:true});await render();
 await change('textarea','Mistake');await change('input','200.11');expect(button('Review changes').disabled).toBe(true);await change('input','٥٠٠٠٠');
 expect(document.body.textContent).toContain('450,000 IQD');expect(document.body.textContent).toContain('-100,000 IQD');
 await click('Review changes');expect(x.post).not.toHaveBeenCalled();await click('Confirm correction');expect(x.success).not.toHaveBeenCalled();expect(x.close).not.toHaveBeenCalled();expect(document.body.textContent).toContain('Mistake');
 await act(async()=>{const b=button('Confirm correction');b.click();b.click();});expect(x.post).toHaveBeenCalledTimes(2);expect(x.post.mock.calls[0][0]).toEqual(x.post.mock.calls[1][0]);expect(x.post.mock.calls[1][0]).toMatchObject({debtId:'d',customerProfileId:'p',paymentId:'dpay-0123456789',replacementAmount:50000});expect(x.refresh).toHaveBeenCalledOnce();expect(x.success).toHaveBeenCalledOnce();
});
it('voids without replacement, payable cash is returned to till',async()=>{
 x.debt.direction='payable';await render();await change('select','void');expect(document.body.textContent).toContain('+150,000 IQD');await change('textarea','Void duplicate');await click('Review changes');await click('Confirm correction');expect(x.post.mock.calls[0][0]).not.toHaveProperty('replacementAmount');
});
it('USD card correction never suggests a cash refund',async()=>{
 Object.assign(x.debt,{currency:'USD',totalAmount:'8.35',remainingAmount:'5.25',paidAmount:'3.10'});Object.assign(x.debt.payments[0],{amount:'3.10',paymentMethod:'card'});await render();await change('input','۲٫۰۱');expect(document.body.textContent).toContain('6.34 USD');expect(document.body.textContent).toContain('0.00 USD');
});
it('cancels only unpaid manual balances and does not submit a payment',async()=>{
 Object.assign(x.debt,{payments:[],remainingAmount:'500000.00',paidAmount:'0.00'});await render();await change('select','cancel');await change('textarea','Wrong person');await click('Review changes');await click('Confirm correction');expect(x.relieve.mock.calls[0][0]).toMatchObject({action:'cancel',amount:500000});expect(x.post).not.toHaveBeenCalled();
});
it('excludes maintenance and already-reversed receipts from action choices',async()=>{
 x.debt.transactions=[{saleId:'sale'}];x.debt.payments.push({id:'dpay-reversal-'+'a'.repeat(40),amount:'-150000.00',notes:JSON.stringify({kind:'debt_payment_reversal',version:1,originalPaymentId:x.debt.payments[0].id,reason:'voided'})});await render();expect(document.querySelector('select')).toBeNull();expect(document.body.textContent).not.toContain('originalPaymentId');
});
it.each([['ar','إدارة الحساب'],['ckb','بەڕێوەبردنی هەژمار']])('supports RTL copy %s',async(lang,title)=>{x.locale=lang;await render();expect(document.querySelector('[role="dialog"]')?.getAttribute('dir')).toBe('rtl');expect(document.body.textContent).toContain(title);});
