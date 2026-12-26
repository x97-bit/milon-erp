// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { businessDate } from '../shared/businessDate';
import { buildCombinedCommand, combinedDraft, combinedReceipt, readCombinedSaved, type CombinedDraft, type CombinedSaved } from '../client/src/components/purchases/CombinedPurchaseModel';
import { calculateFreight } from './v2freightCost';

const h=vi.hoisted(()=>({mutate:vi.fn(),docs:vi.fn(),queries:[] as any[],grants:['freight','advances','bank'],allowed:true,invalidates:vi.fn(async()=>{}),suppliers:[{id:'supplier',name:'مورد'}]}));
vi.mock('../client/src/contexts/WorkspaceLocale',()=>({useWorkspaceLanguage:()=>({text:(_a:string,b:string)=>b,isRtl:false,language:'en'})}));
vi.mock('../client/src/lib/displayCopy',()=>({useDisplayCopy:()=>((s:TemplateStringsArray)=>s.join(''))}));
vi.mock('../client/src/hooks/usePermissions',()=>({usePermissions:()=>({permissions:{purchasesManage:h.allowed,purchasesView:h.allowed,accountingView:h.allowed,accountingManage:h.allowed,suppliersManage:h.allowed,suppliersView:h.allowed}})}));
vi.mock('../client/src/lib/navigationLeaveGuard',()=>({useWorkspaceLeaveGuard:()=>{}}));
vi.mock('../client/src/lib/storeAccessGate',()=>({storeAccessTicket:()=>()=>{}}));
vi.mock('../client/src/components/v2/bankDocument',()=>({BankDocumentControl:()=>null}));
vi.mock('../client/src/components/ui/dialog',async()=>{
  const R=await import('react');
  return {useDialogComposition:()=>({justEndedComposing:()=>false,setComposing:()=>{},markCompositionEnd:()=>{}}),Dialog:({open,children}:any)=>open?R.createElement('div',null,children):null,DialogContent:({children,...p}:any)=>R.createElement('section',p,children),DialogTitle:({children}:any)=>R.createElement('h2',null,children),DialogDescription:({children}:any)=>R.createElement('p',null,children)};
});
vi.mock('../client/src/lib/trpc',()=>({trpc:{
  useUtils:()=>Object.assign(Object.fromEntries(['supplierPurchases','suppliers','supplierPayments','inventory','inventoryMovements','accounting','cashRegister','v2freight','v2advances','v2bank'].map(k=>[k,{invalidate:h.invalidates}])),{client:{operations:{status:{query:h.docs}}}}),
  v2Capabilities:{useQuery:(_x:any,o:any)=>{h.queries.push(o);return {data:h.grants,isError:false,isFetching:false};}},
  users:{me:{useQuery:(_x:any,o:any)=>{h.queries.push(o);return {data:{openId:'user',storeId:'store'},isFetching:false,isError:false};}}},
  suppliers:{list:{useQuery:()=>({data:h.suppliers,isFetching:false,isError:false})}},
  v2advances:{statement:{useQuery:()=>({data:{funds:[],unassignedPayments:[]},isFetching:false,isError:false})}},
  supplierPurchases:{createInvoice:{useMutation:()=>({mutateAsync:h.mutate,isPending:false})}}
}}));
import { CombinedPurchaseForm, CombinedPurchaseInvoice } from '../client/src/components/purchases/CombinedPurchaseInvoice';
import { sessionChangeStamp } from '../client/src/lib/sessionEvents';

const key='xm:combined-purchase:1:store:user';
const request='11111111-1111-4111-8111-111111111111';
// Existing shared payment/label controls rely on Vite's automatic React runtime;
// this narrowly scoped Vitest config uses classic JSX transformation instead.
(globalThis as any).React=React;
function draft():CombinedDraft {
  const d=combinedDraft();d.supplierId='supplier';d.sourceRef='invoice-001';d.reason='اعتماد موثق';
  Object.assign(d.lines[0],{id:'phone',name:'هاتف',imei:'SER-1',price:'100000',acquisition:'110000',payment:{method:'partial',paidAmount:'20000',channel:'cash',reference:'',dueDate:''}});
  d.lines.push({...d.lines[0],id:'accessory',name:'إكسسوار',imei:'',productType:'accessory',quantity:'10',price:'10000',payment:{...d.lines[0].payment,paidAmount:'30000',channel:'bank_transfer',reference:'bank-ref',bank:{accountId:'bank',currency:'IQD',reference:'bank-ref',confirmed:true}}});
  d.lines.push({...d.lines[0],id:'part',name:'قطعة',imei:'',productType:'spare_part',quantity:'5',price:'20000',payment:{method:'credit',paidAmount:'',channel:'cash',reference:'',dueDate:''}});
  const c={id:'discount',kind:'supplier-discount' as const,amount:'15000',payeeKind:'supplier' as const,partyId:'',partyName:'',evidenceRef:'evidence-ref',basis:'value' as const};
  d.components=[c,{...c,id:'shipping',kind:'shipping',amount:'30000',payeeKind:'third-party',partyId:'carrier',partyName:'ناقل'},{...c,id:'handling',kind:'handling',amount:'15000',payeeKind:'third-party',partyId:'carrier',partyName:'ناقل'}];
  d.advance={enabled:true,fundId:'fund',index:'2',amount:'10000',expectedRemaining:'95000'};
  return d;
}
const funds=()=>[{id:'fund',currency:'IQD',remaining:'10000',effectiveDate:businessDate()}];
const build=(d=draft(),f=funds(),options={bank:true,advances:true})=>buildCombinedCommand(d,h.suppliers,f,options,request);
let root:Root|undefined,host:HTMLDivElement;
async function mount(){host=document.createElement('div');document.body.append(host);root=createRoot(host);await act(async()=>root!.render(React.createElement(CombinedPurchaseForm,{scope:'store:user',stamp:sessionChangeStamp(),blocked:false,bank:true,advances:true})));await click('Combined purchase invoice');}
async function click(text:string){const b=[...host.querySelectorAll('button')].find(x=>x.textContent===text);expect(b).toBeTruthy();await act(async()=>b!.click());}
async function approve(){const label=[...host.querySelectorAll('label')].find(l=>l.textContent?.includes('I reviewed the supplier'));expect(label).toBeTruthy();await act(async()=>label!.querySelector('input')!.click());}
async function submit(){await act(async()=>host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));}
function save(d:CombinedDraft,pending?:ReturnType<typeof build>){localStorage.setItem(key,JSON.stringify({version:1,draft:d,...(pending?{pending}:{})} satisfies CombinedSaved));}

beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();sessionStorage.clear();sessionStorage.setItem('authOpenId','user');sessionStorage.setItem('currentStoreId','store');h.allowed=true;h.grants=['freight','advances','bank'];h.queries=[];h.mutate.mockReset();h.docs.mockReset();h.invalidates.mockClear();Object.defineProperty(navigator,'onLine',{value:true,configurable:true});Object.defineProperty(navigator,'locks',{value:{request:async(_k:string,fn:()=>unknown)=>fn()},configurable:true});});
afterEach(async()=>{if(root){await act(async()=>root!.unmount());root=undefined;}host?.remove();vi.restoreAllMocks();});

describe('combined purchase real payload and allocations',()=>{
  it('matches the three-line finalPurchase contract, all channel inputs and explicit advance',()=>{
    const c=build();expect(c.lines.map(l=>[l.productType,l.quantity,l.priceOriginal])).toEqual([['phone',1,100000],['accessory',10,10000],['spare_part',5,20000]]);
    expect(c.lines[1].payment?.bank?.accountId).toBe('bank');expect(c.lines[2].payment?.method).toBe('credit');
    expect(c.advance).toEqual({fundId:'fund',index:2,amount:'10000',expectedRemaining:'95000'});expect(c.expectedAcquisitionUnits).toEqual(['110000','110000','110000']);
    expect(c.sourceRef).toBe(`invoice-001 / ${request}`);expect(c.optIn&&c.approved).toBe(true);expect(c.lines.every(l=>l.supplierId==='supplier'&&l.destination==='inventory'&&!l.requestId)).toBe(true);
    const r=calculateFreight('supplier','store','IQD',c.lines.map((l,i)=>({purchaseId:String(i),inventoryId:'i'+i,quantity:l.quantity!,productUnits:BigInt(l.priceOriginal)*BigInt(l.quantity!)})),c.components as any,c.sourceRef);
    expect(r.lines.map(l=>l.acquisitionUnits)).toEqual(c.expectedAcquisitionUnits);expect(r.supplierDeltaUnits).toBe('-15000');expect(r.thirdPartyUnits).toBe('45000');
  });
  it('rejects missing supplier, invalid date/quantity/IMEI and money precision',()=>{
    for(const change of [(d:CombinedDraft)=>{d.supplierId='';},(d:CombinedDraft)=>{d.date='2026-02-30';},(d:CombinedDraft)=>{d.lines[0].quantity='2';},(d:CombinedDraft)=>{d.lines[2].imei='SER-1';},(d:CombinedDraft)=>{d.lines[0].price='100000.01';}]){const d=draft();change(d);expect(()=>build(d)).toThrow();}
  });
  it('rejects nonconserving or nonrepresentable acquisition allocations, conflicts and wrong payee',()=>{
    const d=draft();d.lines[0].acquisition='110001';expect(()=>build(d)).toThrow('مجموع');
    d.lines[0].acquisition='110000';d.lines[1].acquisition='110001';expect(()=>build(d)).toThrow('دقيقة');
    d.lines[1].acquisition='110000';d.components[1].partyId='supplier';expect(()=>build(d)).toThrow('مستقل');
    d.components[1].partyId='carrier';d.components[2].partyName='مختلف';expect(()=>build(d)).toThrow('متعارضة');
  });
  it('denies unavailable bank/advance grants, unknown funds, wrong currency and over-allocation',()=>{
    expect(()=>build(draft(),funds(),{bank:false,advances:true})).toThrow();expect(()=>build(draft(),funds(),{bank:true,advances:false})).toThrow();
    expect(()=>build(draft(),[])).toThrow('موثقاً');expect(()=>build(draft(),[{...funds()[0],currency:'USD'}])).toThrow();
    const d=draft();d.advance.amount='10001';expect(()=>build(d)).toThrow('يتجاوز');d.advance.index='';expect(()=>build(d)).toThrow('صراحة');
  });
  it('rejects corrupt durable records instead of discarding pending identities',()=>{
    expect(readCombinedSaved(null)).toBeNull();expect(()=>readCombinedSaved('{')).toThrow();expect(()=>readCombinedSaved('{"version":1}')).toThrow();
    const p=build();expect(readCombinedSaved(JSON.stringify({version:1,draft:draft(),pending:p}))?.pending).toEqual(p);
  });
});

describe('actual combined purchase UI',()=>{
  it('is mounted from existing purchases UI, never bypasses grants or writes an alternate API',async()=>{
    const page=readFileSync('client/src/pages/SupplierPurchases.tsx','utf8');expect(page).toContain('<CombinedPurchaseInvoice blocked=');
    host=document.createElement('div');document.body.append(host);root=createRoot(host);h.allowed=false;
    await act(async()=>root!.render(React.createElement(CombinedPurchaseInvoice)));expect(host.textContent).toBe('');expect(h.queries.every(q=>q.enabled===false)).toBe(true);
    h.allowed=true;h.grants=[];await act(async()=>root!.render(React.createElement(CombinedPurchaseInvoice)));expect(host.textContent).toBe('');
  });
  it('persists immutable real input before mutation and blocks a duplicate submit and unknown retry',async()=>{
    const d=draft();d.advance.enabled=false;save(d);let reject!:(e:Error)=>void;
    h.mutate.mockImplementation((c:any)=>{expect(readCombinedSaved(localStorage.getItem(key))?.pending).toEqual(c);return new Promise((_resolve,no)=>{reject=no;});});
    await mount();await approve();await submit();await submit();expect(h.mutate).toHaveBeenCalledTimes(1);
    await act(async()=>reject(new Error('lost response after COMMIT')));expect(host.textContent).toContain('لم تتأكد');expect(readCombinedSaved(localStorage.getItem(key))?.pending?.requestId).toBeTruthy();
    await submit();expect(h.mutate).toHaveBeenCalledTimes(1);
  });
  it('recovers committed invoice through read-only request identity after reload, never replaying',async()=>{
    const d=draft();d.advance.enabled=false;const pending=build(d);save(d,pending);
    h.docs.mockResolvedValue({state:'committed',result:{id:'posted-invoice'}});
    await mount();expect(host.textContent).toContain(pending.requestId);await click('Check document only');
    expect(h.docs).toHaveBeenCalledWith({kind:'supplierPurchases.createInvoice',requestId:pending.requestId});expect(h.mutate).not.toHaveBeenCalled();expect(readCombinedSaved(localStorage.getItem(key))?.receipt).toBe('posted-invoice');expect(host.textContent).toContain('posted-invoice');
  });
  it('does not equate a missing recent document with rollback or allow a new draft',async()=>{
    const d=draft();d.advance.enabled=false;save(d,build(d));h.docs.mockResolvedValue({state:'unknown'});await mount();await click('Check document only');
    expect(host.textContent).toContain('لا يثبت عدم التنفيذ');expect(h.mutate).not.toHaveBeenCalled();expect([...host.querySelectorAll('button')].find(b=>b.textContent==='Confirm clear draft')?.disabled).toBe(true);
  });
  it('does not post offline or when durable storage fails',async()=>{
    const d=draft();d.advance.enabled=false;save(d);await mount();await approve();Object.defineProperty(navigator,'onLine',{value:false,configurable:true});await submit();expect(h.mutate).not.toHaveBeenCalled();
    Object.defineProperty(navigator,'onLine',{value:true,configurable:true});vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('storage full');});await submit();expect(h.mutate).not.toHaveBeenCalled();expect(host.textContent).toContain('storage full');
  });
  it('a confirmed response and invalidation failure never permit another posting',async()=>{
    const d=draft();d.advance.enabled=false;save(d);h.mutate.mockResolvedValue({id:'document',receipts:[{id:'line-1'}]});h.invalidates.mockRejectedValueOnce(new Error('refresh unavailable'));await mount();await approve();await submit();
    expect(readCombinedSaved(localStorage.getItem(key))?.receipt).toBe('document');expect(host.textContent).toContain('لا تعِد الترحيل');await submit();expect(h.mutate).toHaveBeenCalledTimes(1);
  });
  it('refuses a stale tab reservation after another tab changes the durable draft',async()=>{
    const d=draft();d.advance.enabled=false;save(d);await mount();await approve();
    const other=draft();other.advance.enabled=false;other.sourceRef='other-tab';save(other);
    await submit();expect(h.mutate).not.toHaveBeenCalled();expect(readCombinedSaved(localStorage.getItem(key))?.draft.sourceRef).toBe('other-tab');expect(host.textContent).toContain('تبويب آخر');
  });
  it('fails closed without cross-tab locks, and never sends under a switched store',async()=>{
    const d=draft();d.advance.enabled=false;save(d);await mount();await approve();
    Object.defineProperty(navigator,'locks',{value:undefined,configurable:true});await submit();expect(h.mutate).not.toHaveBeenCalled();expect(host.textContent).toContain('قفل التبويبات');
    sessionStorage.setItem('currentStoreId','other-store');await submit();expect(h.mutate).not.toHaveBeenCalled();expect(readCombinedSaved(localStorage.getItem(key))?.pending).toBeUndefined();
  });
  it('saves real form edits durably and retains them when closing and reopening',async()=>{
    const d=draft();d.advance.enabled=false;save(d);await mount();
    const label=[...host.querySelectorAll('label')].find(l=>l.textContent?.startsWith('Original invoice reference'))!;
    const input=label.querySelector('input')!;
    await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'edited-reference');input.dispatchEvent(new Event('input',{bubbles:true}));});
    expect(readCombinedSaved(localStorage.getItem(key))?.draft.sourceRef).toBe('edited-reference');await click('Close and keep draft');await click('Combined purchase invoice');expect(host.querySelector<HTMLInputElement>('input[value="edited-reference"]')).toBeTruthy();
  });
});

it('receipt matching refuses another source, supplier, date or currency',()=>{
  const p=build(),doc={id:'doc',kind:'post',supplierId:'supplier',sourceRef:p.sourceRef,currency:'IQD',effectiveDate:businessDate()};
  expect(combinedReceipt(p,[doc])).toBe('doc');for(const change of [{supplierId:'other'},{sourceRef:'different'},{currency:'USD'},{effectiveDate:'2000-01-01'}])expect(combinedReceipt(p,[{...doc,...change}])).toBeNull();
});
