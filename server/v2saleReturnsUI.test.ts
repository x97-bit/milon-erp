/* @vitest-environment jsdom */
import * as React from 'react';
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({canReverse:true,pending:false,calls:[] as any[],options:null as any,invalidations:[] as string[]}));
vi.mock('@/lib/displayCopy',()=>({useDisplayCopy:()=>((x:string)=>x)}));
vi.mock('@/hooks/usePermissions',()=>({usePermissions:()=>({canManage:()=>true,permissions:{accountingManage:state.canReverse}})}));
vi.mock('@/hooks/usePermissionLanguage',()=>({usePermissionLanguage:()=>({text:(_:string,en:string)=>en,isRtl:false})}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn()}}));
vi.mock('@/lib/trpc',()=>({trpc:{useUtils:()=>Object.fromEntries(['returns','sales','inventory','customerView','accounting','installments','warranties'].map(name=>[name,{invalidate:()=>{state.invalidations.push(name);return Promise.resolve()}}])),
 returns:{list:{useQuery:()=>({data:[{id:'return-one',saleId:'sale-one',quantity:1,status:'completed',refundAmountDinar:100000,returnDate:'2026-12-24'}],isLoading:false})},
 reversalHistory:{useQuery:()=>({data:[]})},saleSummaries:{useQuery:()=>({data:[{id:'sale-one',customerName:'Synthetic',invoiceNumber:'SN1'}]})},
 updateStatus:{useMutation:()=>({mutate:vi.fn()})},delete:{useMutation:()=>({mutate:vi.fn()})},
 reverse:{useMutation:(options:any)=>{state.options=options;return {isPending:state.pending,mutate:(x:any)=>state.calls.push(x)}}}},
 exchanges:{list:{useQuery:()=>({data:[],isLoading:false})}}
}}));
vi.mock('@/components/ui/dialog',()=>({useDialogComposition:()=>null,Dialog:({open,children}:any)=>open?React.createElement('div',{role:'dialog'},children):null,
 DialogContent:({children,showCloseButton:_a,onEscapeKeyDown:_b,onPointerDownOutside:_c,...props}:any)=>React.createElement('div',props,children),
 DialogHeader:({children}:any)=>React.createElement('div',null,children),DialogTitle:({children}:any)=>React.createElement('h2',null,children),DialogDescription:({children}:any)=>React.createElement('p',null,children)}));
Object.assign(globalThis,{React});
const {default:Returns}=await import('../client/src/pages/Returns');
let root:Root|undefined,host:HTMLDivElement|undefined;
async function render(){if(!host){host=document.createElement('div');document.body.append(host);root=createRoot(host)}await act(async()=>root!.render(React.createElement(Returns)))}
function button(text:string){return [...host!.querySelectorAll<HTMLButtonElement>('button')].find(x=>x.textContent===text)!}
async function input(id:string,text:string){const el=host!.querySelector<HTMLInputElement|HTMLTextAreaElement>(id)!;await act(async()=>{Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value')!.set!.call(el,text);el.dispatchEvent(new Event('input',{bubbles:true}))})}
beforeEach(()=>{vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});state.canReverse=true;state.pending=false;state.calls=[];state.invalidations=[]});
afterEach(async()=>{await act(async()=>root?.unmount());host?.remove();host=undefined;root=undefined;vi.useRealTimers();vi.clearAllMocks()});
describe('XM-05-05 actual Returns DOM workflow (synthetic API)',()=>{
 it('requires explicit refund recovery and reason, retries same UUID after error, locks pending, then refreshes affected views',async()=>{
  await render();expect(button('Reverse')).toBeTruthy();await act(async()=>button('Reverse').click());
  expect(button('Approve reversal').disabled).toBe(true);await input('#return-reversal-reason','Synthetic approved correction');
  expect(button('Approve reversal').disabled).toBe(true);await act(async()=>host!.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  expect(button('Approve reversal').disabled).toBe(false);await act(async()=>button('Approve reversal').click());
  expect(state.calls[0]).toMatchObject({id:'return-one',reason:'Synthetic approved correction',confirmRefundRecovered:true,reversalDate:'2026-12-24'});expect(state.calls[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
  await act(async()=>state.options.onError(Error('lost response')));await act(async()=>button('Approve reversal').click());expect(state.calls[1]).toEqual(state.calls[0]);
  state.pending=true;await render();expect(button('Reversing…').disabled).toBe(true);expect(host!.querySelector<HTMLInputElement>('#return-reversal-date')!.disabled).toBe(true);
  state.pending=false;await act(async()=>state.options.onSuccess());expect(host!.querySelector('[role=dialog]')).toBeNull();
  expect(state.invalidations.sort()).toEqual(['accounting','customerView','installments','inventory','returns','sales','warranties']);
 });
 it('defaults to the Baghdad business day after local midnight, not the original return date',async()=>{
  vi.setSystemTime(new Date('2026-12-24T21:01:00Z'));
  await render();await act(async()=>button('Reverse').click());
  expect(host!.querySelector<HTMLInputElement>('#return-reversal-date')!.value).toBe('2026-12-25');
 });
 it('does not expose reversal to a returns-only employee or offer deletion of a completed return',async()=>{
  state.canReverse=false;await render();expect(button('Reverse')).toBeUndefined();expect(host!.querySelector('button[aria-label="حذف المرتجع"]')).toBeNull();expect(state.calls).toHaveLength(0);
 });
});
