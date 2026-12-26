/* @vitest-environment jsdom */
import React, {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({queries:0,pending:false,calls:[] as any[],actions:[] as any[],invalidated:[] as string[],refresh:0,failed:true}));
vi.mock('@/lib/trpc',()=>({trpc:{useUtils:()=>Object.fromEntries(['v2stock','inventory','inventoryMovements','accessories','reports','accounting'].map(k=>[k,{invalidate:async()=>{h.invalidated.push(k);}}])),v2stock:{
 list:{useQuery:()=>{h.queries++;return {data:{inventory:[{id:'one',name:'هاتف',imei:'123',status:'in_stock'}],legacy:[],openings:[],writeoffs:[{id:'off-one',inventoryId:'one',businessDate:'2026-12-24',reason:'فقد نهائي',reversalId:null}]},refetch:async()=>{h.refresh++;}};}},
	 previewOpening:{useQuery:()=>({data:{state:{owned:1,physical:1,reserved:0,value:'200000',maintenance:'0'},sourceCount:1,approvalToken:'a'.repeat(64)},refetch:async()=>{h.refresh++;}})},
	 reconcile:{useQuery:()=>({data:undefined,refetch:async()=>{h.refresh++;}})},
	 writeOffDocument:{useQuery:({writeOffId}:any)=>({data:writeOffId?{id:writeOffId,storeId:'store-a',inventoryId:'one',name:'هاتف',imei:'123',businessDate:'2026-12-24',actorId:'owner',reason:'فقد نهائي',status:'written_off',quantityRemoved:1,costDinar:200000,maintenanceDinar:20000,valuationDeltaDinar:'-200000',movementId:'movement-one',financialTreatment:'stock_only_pending_accounting_review'}:undefined,refetch:async()=>{h.refresh++;}})},
	 approveOpening:{useMutation:()=>({isPending:h.pending,mutateAsync:async(p:any)=>{h.calls.push(p);if(h.failed)throw Error('lost response');return {id:'opening',inventoryChanged:false};}})},
 rebuild:{useMutation:()=>({isPending:false,mutateAsync:vi.fn()})},linkLegacy:{useMutation:()=>({isPending:false,mutateAsync:vi.fn()})},writeOff:{useMutation:()=>({isPending:false,mutateAsync:async(p:any)=>{h.actions.push({kind:'off',payload:p});return {id:'off-one',costDinar:200000,financialTreatment:p.financialTreatment};}})},reverseWriteOff:{useMutation:()=>({isPending:false,mutateAsync:async(p:any)=>{h.actions.push({kind:'reverse',payload:p});return {id:'reverse-one',writeOffId:p.writeOffId};}})}
}}}));
const {default:Stock}=await import('../client/src/components/v2/stock');
let root:Root,host:HTMLDivElement;
async function render(){await act(async()=>root.render(React.createElement(Stock)));}
async function click(el:HTMLElement){await act(async()=>el.click());}
async function input(label:string,value:string){const el=host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;await act(async()=>{Object.getOwnPropertyDescriptor(el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value')!.set!.call(el,value);el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));});}
function button(text:string){return [...host.querySelectorAll<HTMLButtonElement>('button')].find(x=>x.textContent===text)!;}
beforeEach(()=>{Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});h.queries=0;h.calls=[];h.actions=[];h.invalidated=[];h.refresh=0;h.pending=false;h.failed=true;host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
describe('stock explicit UI opt-in and stable receipts',()=>{
 it('makes no stock queries or mutations until explicitly checked and preserves RTL',async()=>{await render();expect(h.queries).toBe(0);expect(host.querySelector('section')?.dir).toBe('rtl');expect(host.querySelector('button')).toBeNull();await click(host.querySelector('input[type=checkbox]')!);expect(h.queries).toBeGreaterThan(0);expect(button('اعتماد افتتاح دون إضافة كمية').disabled).toBe(true);});
 it('requires reason and count confirmation, retries frozen payload after lost response and does not confuse refresh with commit',async()=>{
  await render();await click(host.querySelector('input[type=checkbox]')!);await input('هوية المخزون','inventory:one');await input('سبب الاعتماد','جرد واعتماد افتتاح موثق');
  expect(button('اعتماد افتتاح دون إضافة كمية').disabled).toBe(true);await click(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]);await click(button('اعتماد افتتاح دون إضافة كمية'));
  expect(h.calls[0]).toMatchObject({identity:'inventory:one',confirmCount:true,approvalToken:'a'.repeat(64)});expect(h.calls[0].requestId).toMatch(/^[0-9a-f-]{36}$/);expect(host.textContent).toContain('lost response');expect(host.querySelector<HTMLInputElement>('[aria-label="سبب الاعتماد"]')!.disabled).toBe(true);
  await click(button('اعتماد افتتاح دون إضافة كمية'));expect(h.calls[1]).toEqual(h.calls[0]);h.failed=false;await click(button('اعتماد افتتاح دون إضافة كمية'));expect(h.calls[2]).toEqual(h.calls[0]);expect(h.refresh).toBeGreaterThan(0);expect(host.textContent).toContain('نتيجة عملية مؤكدة من الخادم');expect(button('اعتماد افتتاح دون إضافة كمية').disabled).toBe(true);
  expect(h.invalidated.sort()).toEqual(['accessories','accounting','inventory','inventoryMovements','reports','v2stock']);
 });
 it('prevents repeated clicks while operation is pending',async()=>{await render();await click(host.querySelector('input[type=checkbox]')!);await input('هوية المخزون','inventory:one');await input('سبب الاعتماد','جرد واعتماد افتتاح موثق');await click(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]);h.pending=true;await render();expect(button('اعتماد افتتاح دون إضافة كمية').disabled).toBe(true);await click(button('اعتماد افتتاح دون إضافة كمية'));expect(h.calls).toHaveLength(0);});
 it('submits approved permanent stock-only writeoff and a distinct recovered-device reversal with another UUID',async()=>{
  await render();await click(host.querySelector('input[type=checkbox]')!);await input('هوية المخزون','inventory:one');await input('سبب الاعتماد','اعتماد فقد نهائي موثق');expect(button('اعتماد شطب مخزني واحد').disabled).toBe(true);await click(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]);await click(button('اعتماد شطب مخزني واحد'));
  expect(h.actions[0].payload).toMatchObject({inventoryId:'one',kind:'loss',confirmPermanent:true,financialTreatment:'stock_only_pending_accounting_review'});expect(host.textContent).toContain('200000');await input('سند الشطب للعكس','off-one');await input('سبب الاعتماد','إثبات استعادة نفس الجهاز');expect(button('عكس بعد إثبات استعادة الجهاز').disabled).toBe(true);await click(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]);await click(button('عكس بعد إثبات استعادة الجهاز'));
  expect(h.actions[1]).toMatchObject({kind:'reverse',payload:{writeOffId:'off-one',confirmRecovered:true}});expect(h.actions[1].payload.requestId).not.toBe(h.actions[0].payload.requestId);
 });
 it('prints a confirmed durable document with identity, quantity, cost and explicit pending accounting',async()=>{
  const print=vi.spyOn(window,'print').mockImplementation(()=>{});
  await render();await click(host.querySelector('input[type=checkbox]')!);
  expect(button('طباعة سند الشطب المؤكد').disabled).toBe(true);
  await input('سند الشطب للطباعة','off-one');
  const document=host.querySelector('[aria-label="سند الشطب المؤكد"]')!;
  expect(document.textContent).toContain('off-one');expect(document.textContent).toContain('123');expect(document.textContent).toContain('20000');expect(document.textContent).toContain('-200000');expect(document.textContent).toContain('movement-one');expect(document.textContent).toContain('لم يُعترف بمصروف أو دفع نقدي');expect(document.textContent).toContain('stock_only_pending_accounting_review');
  expect(button('طباعة سند الشطب المؤكد').disabled).toBe(false);await click(button('طباعة سند الشطب المؤكد'));expect(print).toHaveBeenCalledOnce();expect(h.actions).toEqual([]);print.mockRestore();
 });
});
