// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({data:{} as Record<string,any>,calls:[] as any[],mutations:[] as any[],fresh:true,deny:false,refreshFailed:false,permissions:{} as any,seenChoices:[] as any[]}));
vi.mock('../client/src/hooks/usePermissions',()=>({usePermissions:()=>({permissions:h.permissions,isAdmin:false})}));
vi.mock('../client/src/contexts/WorkspaceLocale',()=>({useWorkspaceLanguage:()=>({text:(ar:string)=>ar})}));
vi.mock('../client/src/components/v2/preturn',()=>({default:(props:any)=>{h.seenChoices=props.purchaseChoices;return React.createElement('p',null,'return-panel');}}));
vi.mock('../client/src/lib/trpc',()=>{
  const invalidate=async()=>{if(h.refreshFailed)throw Error('refresh failed');};
  return {trpc:{useUtils:()=>Object.fromEntries(['v2preturn','supplierPurchases','suppliers','supplierPayments','inventory','cashRegister','accounting','v2bank','v2advances','v2freight','reports','unified'].map(key=>[key,{invalidate}])),
    v2Capabilities:{useQuery:(_input:any,options:any)=>({data:options.enabled?['preturn']:undefined})},
    v2preturn:{source:{useQuery:(input:any)=>{h.calls.push(input);return {data:h.data[input.purchaseId],isError:false,isFetching:!h.fresh,isPlaceholderData:false,error:{message:'source failed'},refetch:async()=>undefined};}},createMany:{useMutation:()=>({mutateAsync:async(input:any)=>{h.mutations.push(input);if(h.deny)throw Error('unknown outcome');return {id:input.requestId,documents:[{id:'return-phone'},{id:'return-accessory'},{id:'return-part'}]};}})},},
  }};
});
const {default:Multi,reviewPreturnSelection}=await import('../client/src/components/v2/v6BPurchaseReturns');
const {usePurchaseDocumentOperations}=await import('../client/src/components/purchases/PurchaseDocumentOperations');
const policy='proportional-nonrecoverable-freight-v1' as const;
const choices=[{id:'phone',supplierId:'s',name:'Phone',purchaseCurrency:'IQD',status:'in_stock',quantity:1},{id:'accessory',supplierId:'s',name:'Accessory',purchaseCurrency:'IQD',status:'in_stock',quantity:4},{id:'part',supplierId:'s',name:'Part',purchaseCurrency:'IQD',status:'in_stock',quantity:4}];
let container:HTMLDivElement,root:Root;
async function render(bankEnabled=false){await act(async()=>root.render(React.createElement(Multi,{choices,canManage:true,bankEnabled})));}
const click=async(el:Element|null|undefined)=>{expect(el).toBeTruthy();await act(async()=>{(el as HTMLElement).click();});};
const button=(text:string)=>[...container.querySelectorAll('button')].find(b=>b.textContent?.includes(text))!;
const label=(text:string)=>[...container.querySelectorAll('label')].find(l=>l.textContent?.includes(text))!;
async function change(input:HTMLInputElement,value:string){await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});}
async function select(input:HTMLSelectElement,value:string){await act(async()=>{input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));});}
async function prepare(){
  for(const c of choices)await click(label(c.name).querySelector('input'));
  await select(container.querySelector('[aria-label="نوع المرتجع phone"]')!,'full');
  await select(container.querySelector('[aria-label="نوع المرتجع part"]')!,'full');
  await change(container.querySelector('[aria-label="كمية accessory"]')!,'2');
  for(const [id,amount] of [['phone','1000'],['accessory','2000'],['part','4000']])await change(container.querySelector(`[aria-label="reducePayable ${id}"]`)! ,amount);
  await change(label('مرجع إشعار المورد').querySelector('input')!,'supplier-note');await change(label('سبب المرتجع المتعدد').querySelector('input')!,'physical mixed return');
  await click(label('راجعت كل البنود').querySelector('input'));
}
beforeEach(()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();sessionStorage.clear();h.calls=[];h.mutations=[];h.fresh=true;h.deny=false;h.refreshFailed=false;h.seenChoices=[];h.permissions={accountingView:true,purchasesView:true};
  h.data=Object.fromEntries(choices.map(c=>[c.id,{purchaseId:c.id,supplierId:'s',inventoryId:'i-'+c.id,snapshot:'a'.repeat(64),name:c.name,currency:'IQD',eligibleQuantity:c.quantity,originalQuantity:c.quantity,priorQuantity:0,originalUnitCost:'1000',originalUnitCostIqd:1000,sourceOutstanding:String(c.quantity*1000),outstanding:'9000',refundable:'0',minimumEffectiveDate:'2026-12-20',ambiguousPaymentIds:[],policy:'original-cost-v1'}]));
  container=document.createElement('div');document.body.append(container);root=createRoot(container);globalThis.requestAnimationFrame=(fn:any)=>{fn();return 0;};
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.restoreAllMocks();});
describe('actual mixed purchase-return React controls',()=>{
  it('posts serialized full, accessory partial and parts full with separate source snapshots and quantities',async()=>{
    await render();await prepare();expect(button('اعتماد المرتجع المتعدد').disabled).toBe(false);expect((container.querySelector('[aria-label="كمية part"]') as HTMLInputElement).readOnly).toBe(true);await click(button('اعتماد المرتجع المتعدد'));
    expect(h.mutations).toHaveLength(1);expect(h.mutations[0].items).toEqual(expect.arrayContaining([expect.objectContaining({purchaseId:'phone',mode:'full',quantity:1}),expect.objectContaining({purchaseId:'accessory',mode:'partial',quantity:2}),expect.objectContaining({purchaseId:'part',mode:'full',quantity:4})]));
    expect(localStorage.length).toBe(0);expect(container.textContent).toContain('return-phone');
  });
  it('explicit policy change reloads every source and requires acknowledgement before multi-item posting',async()=>{
    await render();await prepare();
    for(const c of choices)h.data[c.id]={...h.data[c.id],policy,proportionalPolicyEnabled:true,originalUnitCostIqd:1100,costPolicy:{policy,supplierUnit:1000,inventoryUnit:1100,supplierFreightUnit:100,nonRecoverableFreightUnit:100,previouslyExpensedUnits:'0',originalQuantity:c.quantity},physicalQuantity:c.quantity,soldQuantity:0,historicalSoldCostIqd:'0'};
    await select(container.querySelector('[aria-label="سياسة تكلفة جميع البنود"]')!,policy);
    await click(label('راجعت كل البنود').querySelector('input'));expect(button('اعتماد المرتجع المتعدد').disabled).toBe(true);
    await click(label('راجعت سياسة كل مصدر').querySelector('input'));await click(label('راجعت كل البنود').querySelector('input'));expect(button('اعتماد المرتجع المتعدد').disabled).toBe(false);
    await click(button('اعتماد المرتجع المتعدد'));expect(h.mutations[0].policy).toBe(policy);expect(h.calls.filter(c=>c.policy===policy).map(c=>c.purchaseId)).toEqual(expect.arrayContaining(['phone','accessory','part']));expect(container.textContent).not.toContain('لا تشمل هذه الدفعة');
  });
  it('stale sources clear financial approval and stop submission until operator approves the new preview',async()=>{
    await render();await prepare();h.fresh=false;await render();expect(button('اعتماد المرتجع المتعدد').disabled).toBe(true);expect((label('راجعت كل البنود').querySelector('input') as HTMLInputElement).checked).toBe(false);
    h.fresh=true;h.data.accessory={...h.data.accessory,snapshot:'b'.repeat(64)};await render();expect(button('اعتماد المرتجع المتعدد').disabled).toBe(true);expect(h.mutations).toEqual([]);
  });
  it('keeps all original lines/modes and request identity across uncertain response and remount',async()=>{
    h.deny=true;await render();await prepare();await click(button('اعتماد المرتجع المتعدد'));expect(h.mutations).toHaveLength(1);const original=h.mutations[0];expect(localStorage.length).toBe(1);
    await act(async()=>root.unmount());root=createRoot(container);await render();h.deny=false;await click(button('إعادة جميع البنود بنفس المفتاح'));expect(h.mutations).toEqual([original,original]);expect(localStorage.length).toBe(0);
  });
  it('committed receipt survives report refresh failure without financial retry',async()=>{h.refreshFailed=true;await render();await prepare();await click(button('اعتماد المرتجع المتعدد'));expect(container.textContent).toContain('الإيصال ثابت');h.refreshFailed=false;await click(button('تحديث القراءات فقط'));expect(h.mutations).toHaveLength(1);});
  it('ordinary purchase entry always retains selected source and deduplicates choices even beyond the 25-line cap',async()=>{
    function Harness(){const ops=usePurchaseDocumentOperations(),other=Array.from({length:30},(_,i)=>({...choices[1],id:'other-'+i}));return React.createElement('div',null,React.createElement('button',{onClick:()=>ops.actions(choices[0],[...other,choices[0],choices[0]])[0].onSelect()},'open'),ops.panel);}
    await act(async()=>root.render(React.createElement(Harness)));await click(button('open'));expect(h.seenChoices).toHaveLength(25);expect(h.seenChoices[0].id).toBe('phone');expect(new Set(h.seenChoices.map(c=>c.id)).size).toBe(25);
  });
});
describe('preconfirmation source/account settlement checks',()=>{
  const line=(quantity='1',amount='1000')=>({quantity,mode:'partial' as const,reducePayable:amount,refund:'0',futureCredit:'0',bankRefund:'0',bankAccountId:'',bankReference:''});
  const selected=()=>({phone:line(),accessory:line('2','2000')});
  it('accepts explicit per-item split, not an invented cross-invoice allocation',()=>{expect(reviewPreturnSelection(selected(),h.data,'2026-12-24','original-cost-v1',false)).toBe('');});
  it.each(['supplier','currency','source','inventory','aggregate','ambiguous','full','date','invalid-money','policy'])('blocks %s before API post',kind=>{
    const values=selected(),sources=structuredClone(h.data);let date='2026-12-24';
    if(kind==='supplier')sources.accessory.supplierId='other';if(kind==='currency')sources.accessory.currency='USD';if(kind==='source')sources.phone.purchaseId='other';if(kind==='inventory')sources.accessory.inventoryId=sources.phone.inventoryId;
    if(kind==='aggregate')for(const s of Object.values(sources))s.outstanding='2500';
    if(kind==='ambiguous')sources.phone.ambiguousPaymentIds=['unassigned'];if(kind==='full')values.accessory.mode='full' as any;if(kind==='date')date='2026-02-30';if(kind==='invalid-money')values.phone.reducePayable='1e3';if(kind==='policy')sources.phone.policy=policy;
    expect(reviewPreturnSelection(values,sources,date,'original-cost-v1',false)).not.toBe('');
  });
  it('rejects bank metadata at zero and duplicate references across separate source refunds',()=>{
    const values=selected();values.phone.bankAccountId='bank';expect(reviewPreturnSelection(values,h.data,'2026-12-24','original-cost-v1',true)).toContain('دون مبلغ');
    for(const [id,v] of Object.entries(values)){h.data[id].refundable=v.reducePayable;v.bankRefund=v.reducePayable;v.reducePayable='0';v.bankReference='same-ref';v.bankAccountId='bank';}
    expect(reviewPreturnSelection(values,h.data,'2026-12-24','original-cost-v1',true)).toContain('مكرر');
  });
});
