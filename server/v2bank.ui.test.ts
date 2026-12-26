// @vitest-environment jsdom
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { beforeEach,afterEach,it,expect,vi } from 'vitest';
const lab=vi.hoisted(()=>({queries:[] as any[],post:vi.fn(),create:vi.fn(),reverse:vi.fn(),reconcile:vi.fn(),refetch:vi.fn(async()=>undefined)}));
vi.mock('../client/src/lib/trpc',()=>({trpc:{v2bank:{
 list:{useQuery:(_:any,options:any)=>{lab.queries.push({kind:'list',options});return {data:[{id:'a',name:'مصرف المختبر',balance:'1000',currency:'IQD'}],error:null,refetch:lab.refetch};}},
 statement:{useQuery:(_:any,options:any)=>{lab.queries.push({kind:'statement',options});return {data:undefined,error:null,refetch:lab.refetch};}},
 reviews:{useQuery:(_:any,options:any)=>{lab.queries.push({kind:'reviews',options});return {data:[],error:null,refetch:lab.refetch};}},
 createAccount:{useMutation:()=>({mutateAsync:lab.create})},post:{useMutation:()=>({mutateAsync:lab.post})},reverse:{useMutation:()=>({mutateAsync:lab.reverse})},reconcile:{useMutation:()=>({mutateAsync:lab.reconcile})},
}}}));
const {default:Panel}=await import('../client/src/components/v2/bank');
let root:Root,container:HTMLDivElement;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;container=document.createElement('div');document.body.append(container);root=createRoot(container);lab.queries=[];lab.post.mockReset();lab.create.mockReset();lab.refetch.mockClear();});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
function labels(text:string){return [...container.querySelectorAll('label')].find(x=>x.textContent?.startsWith(text))!;}
async function click(element:Element){await act(async()=>{(element as HTMLElement).click();});}
async function input(text:string,value:string){const field=labels(text).querySelector('input,select') as HTMLInputElement|HTMLSelectElement;const prototype=field.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;await act(async()=>{Object.getOwnPropertyDescriptor(prototype,'value')!.set!.call(field,value);field.dispatchEvent(new Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));});}
const button=(text:string)=>[...container.querySelectorAll('button')].find(x=>x.textContent===text)!;
it('renders OFF with no enabled server reads and activates only on explicit checkbox consent',async()=>{
 await act(async()=>root.render(React.createElement(Panel)));
 expect(container.textContent).toContain('متوقف');expect(lab.queries.every(x=>x.options.enabled===false)).toBe(true);expect(container.querySelectorAll('button')).toHaveLength(0);
 await click(container.querySelector('input[type=checkbox]')!);expect(container.textContent).toContain('ترحيل الحركة الداخلية');expect(lab.queries.some(x=>x.kind==='list'&&x.options.enabled===true)).toBe(true);expect(lab.post).not.toHaveBeenCalled();
});
it('requires per-operation confirmation, serializes double clicks and retries the identical uncertain request',async()=>{
 await act(async()=>root.render(React.createElement(Panel)));await click(container.querySelector('input[type=checkbox]')!);
 await input('الحساب','a');await input('المبلغ بعملة الحساب','15');await input('مرجع فريد','lab-reference');await input('سبب موثق','مستند داخلي معتمد');
 expect(button('ترحيل الحركة الداخلية').disabled).toBe(true);await click(button('ترحيل الحركة الداخلية'));expect(lab.post).not.toHaveBeenCalled();
 await click(labels('أؤكد المستند').querySelector('input')!);
 let reject!:(e:Error)=>void;lab.post.mockImplementationOnce(()=>new Promise((_,r)=>reject=r));
 await act(async()=>{button('ترحيل الحركة الداخلية').click();button('ترحيل الحركة الداخلية').click();});expect(lab.post).toHaveBeenCalledTimes(1);const payload=lab.post.mock.calls[0][0];expect(payload).toMatchObject({confirmed:true,accountId:'a',amount:'15',reference:'lab-reference'});expect(payload.requestId).toMatch(/^[a-f0-9-]{36}$/);
 await act(async()=>reject(Error('انقطاع الرد بعد إرسال المستند')));expect(container.textContent).toContain('إعادة محاولة الطلب نفسه');expect(button('ترحيل الحركة الداخلية').disabled).toBe(true);
 lab.post.mockResolvedValueOnce({id:'operation-1',balance:'1015'});await click(button('إعادة محاولة الطلب نفسه'));expect(lab.post).toHaveBeenCalledTimes(2);expect(lab.post.mock.calls[1][0]).toEqual(payload);expect(container.textContent).toContain('operation-1');expect(container.textContent).not.toContain('طلب محفوظ بمرجع');
});
