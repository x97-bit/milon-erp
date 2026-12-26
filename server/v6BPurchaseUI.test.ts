// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({data:{} as Record<string,any>,calls:[] as any[],mutations:[] as any[],permissions:{} as any,fresh:true,deny:false,refreshFailed:false,grant:['advances','preturn'],saveFailure:false}));
vi.mock('../client/src/hooks/usePermissions',()=>({usePermissions:()=>({permissions:h.permissions,isAdmin:false})}));
vi.mock('../client/src/contexts/WorkspaceLocale',()=>({useWorkspaceLanguage:()=>({text:(ar:string)=>ar})}));
vi.mock('../client/src/lib/trpc',()=>{
  const invalidate=async()=>{if(h.refreshFailed)throw Error('refresh failed');};
  return {trpc:{useUtils:()=>({v2preturn:{invalidate},supplierPurchases:{invalidate},suppliers:{invalidate},supplierPayments:{invalidate},inventory:{invalidate},cashRegister:{invalidate},accounting:{invalidate}}),
    v2Capabilities:{useQuery:(_input:any,options:any)=>({data:options.enabled?h.grant:undefined})},
    v2preturn:{source:{useQuery:(input:any)=>{h.calls.push(input);return {data:h.data[input.purchaseId],isError:false,isFetching:!h.fresh,isPlaceholderData:false,error:{message:'source failed'}};}},createMany:{useMutation:()=>({mutateAsync:async(input:any)=>{h.mutations.push(input);if(h.deny)throw Error('unknown outcome');return {id:input.requestId,documents:[{id:'return-1'},{id:'return-2'}]};}})},},
  }};
});
const {default:Multi}=await import('../client/src/components/v2/v6BPurchaseReturns');
const {usePurchaseDocumentOperations,purchaseSource}=await import('../client/src/components/purchases/PurchaseDocumentOperations');
const choices=[{id:'p1',supplierId:'s',name:'Accessory',purchaseCurrency:'IQD',status:'in_stock',quantity:10},{id:'p2',supplierId:'s',name:'Phone',purchaseCurrency:'IQD',status:'in_stock',quantity:1}];
let container:HTMLDivElement,root:Root;
async function render(canManage=true){await act(async()=>root.render(React.createElement(Multi,{choices,canManage,bankEnabled:false})));}
const click=async(el:Element|null|undefined)=>{expect(el).toBeTruthy();await act(async()=>{(el as HTMLElement).click();});};
const button=(label:string)=>[...container.querySelectorAll('button')].find(b=>b.textContent?.includes(label))!;
const label=(text:string)=>[...container.querySelectorAll('label')].find(l=>l.textContent?.includes(text))!;
async function change(input:HTMLInputElement,value:string){await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});}
async function prepare(){
  await click(label('Accessory').querySelector('input'));await click(label('Phone').querySelector('input'));
  await change(container.querySelector('[aria-label="reducePayable p1"]')!,'100');await change(container.querySelector('[aria-label="reducePayable p2"]')!,'100');
  await change(label('مرجع إشعار المورد').querySelector('input')!,'supplier-note');await change(label('سبب المرتجع المتعدد').querySelector('input')!,'physical return');
  await click(label('راجعت كل البنود').querySelector('input'));
}
beforeEach(()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();sessionStorage.clear();h.calls=[];h.mutations=[];h.fresh=true;h.deny=false;h.refreshFailed=false;h.grant=['advances','preturn'];h.permissions={accountingView:true,purchasesView:true,suppliersView:true};
  h.data=Object.fromEntries(choices.map(c=>[c.id,{purchaseId:c.id,inventoryId:'i'+c.id,snapshot:'a'.repeat(64),name:c.name,currency:'IQD',eligibleQuantity:c.quantity,originalQuantity:c.quantity,priorQuantity:0,originalUnitCost:'100',originalUnitCostIqd:100,sourceOutstanding:'1000',outstanding:'2000',refundable:'0',minimumEffectiveDate:'2026-12-20',ambiguousPaymentIds:[]} ]));
  container=document.createElement('div');document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.restoreAllMocks();});
describe('V6B ordinary purchase React entry and same-request safeguards',()=>{
  it('selects real purchase choices and posts a single API operation with two independently verified snapshots',async()=>{
    await render();expect(h.calls).toEqual([]);await prepare();expect(button('اعتماد المرتجع المتعدد').disabled).toBe(false);await click(button('اعتماد المرتجع المتعدد'));
    expect(h.mutations).toHaveLength(1);expect(h.mutations[0]).toMatchObject({optIn:true,policy:'original-cost-v1',supplierReference:'supplier-note',reason:'physical return',items:[{purchaseId:'p1',inventoryId:'ip1',expectedSnapshot:'a'.repeat(64),quantity:1,reducePayable:'100',refund:'0',futureCredit:'0'},{purchaseId:'p2',inventoryId:'ip2',quantity:1,reducePayable:'100'}]});
    expect(container.textContent).toContain('return-1، return-2');expect(localStorage.length).toBe(0);expect(button('اعتماد المرتجع المتعدد').disabled).toBe(true);
  });
  it('persists uncertain result and retries every item with the exact same request after remount',async()=>{
    h.deny=true;await render();await prepare();await click(button('اعتماد المرتجع المتعدد'));expect(h.mutations).toHaveLength(1);expect(localStorage.length).toBe(1);const original=h.mutations[0];
    await act(async()=>root.unmount());root=createRoot(container);await render();expect(button('اعتماد المرتجع المتعدد').disabled).toBe(true);h.deny=false;await click(button('إعادة جميع البنود بنفس المفتاح'));expect(h.mutations).toEqual([original,original]);expect(localStorage.length).toBe(0);
  });
  it('a failed refresh after commit is not presented as a failed financial operation or retried',async()=>{h.refreshFailed=true;await render();await prepare();await click(button('اعتماد المرتجع المتعدد'));expect(container.textContent).toContain('الإيصال ثابت');expect(h.mutations).toHaveLength(1);h.refreshFailed=false;await click(button('تحديث القراءات فقط'));expect(h.mutations).toHaveLength(1);});
  it('storage failure causes no posting and does not replace request identity',async()=>{await render();await prepare();vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('no storage');});await click(button('اعتماد المرتجع المتعدد'));expect(h.mutations).toEqual([]);expect(container.textContent).toContain('لم يحدث ترحيل');});
  it('fresh source is required and view-only operators cannot submit',async()=>{await render();await prepare();h.fresh=false;await render();expect(button('اعتماد المرتجع المتعدد').disabled).toBe(true);expect(container.textContent).toContain('ليس الرصيد صفراً');h.fresh=true;await render(false);expect(button('اعتماد المرتجع المتعدد').disabled).toBe(true);expect(h.mutations).toEqual([]);});
  it('session-scope changes stop an already rendered draft from posting',async()=>{await render();await prepare();sessionStorage.setItem('currentStoreId','other');await render();await click(button('اعتماد المرتجع المتعدد'));expect(h.mutations).toEqual([]);});
  function Harness(){const operations=usePurchaseDocumentOperations(),action=operations.supplierAction({id:'s',name:'No purchases supplier',preferredCurrency:'USD'});return React.createElement('div',null,action&&React.createElement('button',null,action.label),React.createElement('span',null,String(operations.actions({...choices[0],supplierId:'__historical'}).length)));}
  it('offers advances for a supplier before first purchase without inventing a source purchase',async()=>{await act(async()=>root.render(React.createElement(Harness)));expect(button('سلفة المورد')).toBeTruthy();expect(container.textContent).toContain('0');expect(purchaseSource({...choices[0],id:''})).toBeNull();expect(purchaseSource({...choices[0],customerPurchase:{id:'seller'}})).toBeNull();});
  it('capability and supplier read permission remain necessary for the supplier-only advance action',async()=>{h.grant=[];await act(async()=>root.render(React.createElement(Harness)));expect(button('سلفة المورد')).toBeUndefined();h.grant=['advances'];h.permissions.suppliersView=false;await act(async()=>root.render(React.createElement(Harness)));expect(button('سلفة المورد')).toBeUndefined();expect(h.mutations).toEqual([]);});
});
