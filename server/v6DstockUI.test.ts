/* @vitest-environment jsdom */
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({queries:0,calls:[] as any[],invalidated:[] as string[],fail:false,pending:false,refresh:0,identity:'',refetchFailure:false,
  reconcile:null as any,legacy:{id:'legacy-a',name:'Imported lot',status:'active',quantity:8,purchasePriceDinar:1000},granted:true,
  oldCalls:[] as any[],oldFail:false,oldOptions:null as any,locations:[] as string[],defer:false,resolve:null as any}));
function mutate(kind:string){return {isPending:h.pending,mutateAsync:async(payload:any)=>{h.calls.push({kind,payload});if(h.fail)throw Error('lost response');if(h.defer)await new Promise(resolve=>{h.resolve=resolve;});return {id:'receipt-a',inventoryChanged:false,postingId:'reversal-a',inventoryId:'unified-a'};}};}
const refetch=async()=>{h.refresh++;if(h.refetchFailure)throw Error('refresh unavailable');};
vi.mock('@/lib/trpc',()=>({trpc:{useUtils:()=>Object.fromEntries(['v2stock','inventory','inventoryMovements','accessories','reports','accounting'].map(k=>[k,{invalidate:async()=>{h.invalidated.push(k);if(h.refetchFailure)throw Error('refresh unavailable');}}])),
  v2stock:{list:{useQuery:()=>{h.queries++;return {data:{inventory:[{id:'unified-a',name:'Imported lot',imei:null,status:'in_stock'}],legacy:[h.legacy],openings:[{id:'opening-a',identity:'legacy_accessory:legacy-a'}],writeoffs:[],historicalIdentities:[]},refetch};}},
    previewOpening:{useQuery:({identity}:any)=>{h.identity=identity;return {data:{state:{owned:8,physical:8,reserved:0,value:'8000',maintenance:'0'},sourceCount:0,approvalToken:'a'.repeat(64)},refetch};}},
    reconcile:{useQuery:()=>({data:h.reconcile,refetch})},writeOffDocument:{useQuery:()=>({data:undefined})},
    approveOpening:{useMutation:()=>mutate('opening')},rebuild:{useMutation:()=>mutate('rebuild')},linkLegacy:{useMutation:()=>mutate('link')},
    writeOff:{useMutation:()=>mutate('writeoff')},reverseWriteOff:{useMutation:()=>mutate('reverse')},reverseLegacyCount:{useMutation:()=>mutate('reverseLegacyCount')},
  },accessories:{categories:{list:{useQuery:()=>({data:[{id:'cat-a',name:'Accessories'}]})}},
    inventory:{list:{useQuery:()=>({data:[{...h.legacy,categoryId:'cat-a'}],isLoading:false,refetch})},stats:{useQuery:()=>({data:{totalItems:1,totalValue:8000},refetch})},lowStock:{useQuery:()=>({data:[],refetch})},
      reconcile:{useMutation:(options:any)=>{h.oldOptions=options;return {isPending:false,mutate:(payload:any)=>{h.oldCalls.push(structuredClone(payload));if(h.oldFail)options.onError(Error('lost transfer response'));else options.onSuccess({inventoryId:'unified-a'});}};}},
      create:{useMutation:()=>({isPending:false,mutate:vi.fn()})},update:{useMutation:()=>({isPending:false,mutate:vi.fn()})},delete:{useMutation:()=>({isPending:false,mutate:vi.fn()})},addStock:{useMutation:()=>({isPending:false,mutate:vi.fn()})},stockCount:{useMutation:()=>({isPending:false,mutate:vi.fn()})}},sales:{create:{useMutation:()=>({isPending:false,mutate:vi.fn()})}}},
}}));
vi.mock('@/hooks/usePermissions',()=>({usePermissions:()=>({permissions:{inventoryView:h.granted,inventoryManage:h.granted,accessoriesManage:h.granted,salesAdd:false},isAdmin:h.granted})}));
vi.mock('wouter',()=>({useLocation:()=>['/accessories',(url:string)=>h.locations.push(url)]}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn()}}));
vi.mock('@/components/counter/CounterPage',()=>({CounterPage:({children}:any)=>React.createElement('main',null,children),CounterPageHeader:({title,actions}:any)=>React.createElement('header',null,title,actions),CounterPanel:({title,children}:any)=>React.createElement('section',null,title,children),CounterToolbar:({children}:any)=>React.createElement('div',null,children)}));
vi.mock('@/components/ui/dialog',()=>({Dialog:({open,children,onOpenChange}:any)=>open?React.createElement('div',{role:'dialog'},children,React.createElement('button',{onClick:()=>onOpenChange(false)},'close-dialog')):null,DialogContent:({children}:any)=>React.createElement('div',null,children),DialogHeader:({children}:any)=>React.createElement('div',null,children),DialogTitle:({children}:any)=>React.createElement('h2',null,children),useDialogComposition:()=>({justEndedComposing:()=>false,setComposing:vi.fn(),markCompositionEnd:vi.fn()})}));
vi.mock('@/components/SearchableSelect',()=>({SearchableSelect:()=>null}));
const {default:Stock}=await import('../client/src/components/v2/stock');
const {default:Accessories}=await import('../client/src/pages/Accessories');
let root:Root,host:HTMLDivElement;
async function render(component:React.ReactNode=React.createElement(Stock)){await act(async()=>root.render(component));}
async function click(el:HTMLElement){expect(el).toBeTruthy();await act(async()=>el.click());}
async function input(label:string,value:string){const el=host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;expect(el).toBeTruthy();await act(async()=>{Object.getOwnPropertyDescriptor(el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value')!.set!.call(el,value);el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));});}
function button(text:string){return [...host.querySelectorAll<HTMLButtonElement>('button')].find(x=>x.textContent?.trim()===text)!;}
function position(){return {owned:8,physical:8,reserved:2,available:6,value:'8000',location:'inventory'};}
function reconciliation(){return {verified:true,historicalVerified:false,reconstructed:position(),actual:position(),unposted:0,metadataCoverage:'documented_after_snapshots',gaps:[],differences:{},counterparts:[{id:'link-a',legacyIdentity:'legacy_accessory:legacy-a',inventoryIdentity:'inventory:unified-a',mode:'move_to_unified',quantity:10}],events:[{evidence:JSON.stringify({source:{postingId:'count-a',eventType:'stock_count',quantityBefore:10,quantityAfter:8}})}]};}
beforeEach(()=>{Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});Object.assign(h,{queries:0,calls:[],invalidated:[],fail:false,pending:false,refresh:0,reconcile:null,identity:'',refetchFailure:false,oldCalls:[],oldFail:false,granted:true,locations:[],defer:false,resolve:null});host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});

describe('V6 D actual operational stock UI',()=>{
  it('remains explicitly gated and accepts an exact legacy identity without a query before opt-in',async()=>{
    await render(React.createElement(Stock,{initialIdentity:'legacy_accessory:legacy-a'}));expect(h.queries).toBe(0);expect(host.querySelector('section')?.dir).toBe('rtl');
    await click(host.querySelector<HTMLInputElement>('input[type=checkbox]')!);expect(h.identity).toBe('legacy_accessory:legacy-a');expect(h.queries).toBeGreaterThan(0);
  });
  it('shows physical/owned/reserved/available/value positions and cross-identity source navigation without pretending full history',async()=>{
    h.reconcile=reconciliation();await render(React.createElement(Stock,{initialIdentity:'legacy_accessory:legacy-a'}));await click(host.querySelector('input[type=checkbox]')!);
    const section=host.querySelector('[aria-label="الرصيد التشغيلي والهوية المرتبطة"]')!;expect(section.textContent).toContain('ما قبل الافتتاح غير معاد البناء');expect(section.textContent).toContain('حيازة فقط');expect(section.textContent).toContain('link-a');
    const row=section.querySelector('tbody tr')!;expect(row.textContent).toContain('8000');expect([...row.querySelectorAll('td')].map(c=>c.textContent)).toEqual(['8','8','2','6','8000','inventory']);
    await click(button('فتح الهوية المقابلة inventory:unified-a'));expect(h.identity).toBe('inventory:unified-a');expect(h.calls).toEqual([]);
  });
  it('count reversal needs approval, freezes the uncertain reference and refreshes all operational consumers after success',async()=>{
    h.reconcile=reconciliation();h.fail=true;await render(React.createElement(Stock,{initialIdentity:'legacy_accessory:legacy-a'}));await click(host.querySelector('input[type=checkbox]')!);
    await input('سند الجرد القديم للعكس','count-a');await input('سبب الاعتماد','Owner approved counted restoration');expect(button('عكس الجرد بعد تأكيد الكمية').disabled).toBe(true);
    await click(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]);await click(button('عكس الجرد بعد تأكيد الكمية'));expect(h.calls[0]).toMatchObject({kind:'reverseLegacyCount',payload:{postingId:'count-a',confirmCount:true}});
    expect(host.textContent).toContain('lost response');expect(host.querySelector<HTMLInputElement>('[aria-label="سبب الاعتماد"]')!.disabled).toBe(true);
    await click(button('عكس الجرد بعد تأكيد الكمية'));expect(h.calls[1]).toEqual(h.calls[0]);h.fail=false;await click(button('عكس الجرد بعد تأكيد الكمية'));expect(h.calls[2]).toEqual(h.calls[0]);expect(h.invalidated.sort()).toEqual(['accessories','accounting','inventory','inventoryMovements','reports','v2stock']);expect(button('عكس الجرد بعد تأكيد الكمية').disabled).toBe(true);
  });
  it('post-commit refresh failure stays a saved-result warning, not an ambiguous operation',async()=>{
    h.reconcile=reconciliation();h.refetchFailure=true;await render(React.createElement(Stock,{initialIdentity:'legacy_accessory:legacy-a'}));await click(host.querySelector('input[type=checkbox]')!);
    await input('سبب الاعتماد','Approved rebuild sources');await click(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]);await click(button('ترحيل المصادر وإعادة البناء'));
    expect(host.textContent).toContain('حُفظت العملية، لكن تحديث العرض تعذر');expect(host.textContent).toContain('نتيجة عملية مؤكدة من الخادم');expect(host.querySelector<HTMLInputElement>('[aria-label="سبب الاعتماد"]')!.disabled).toBe(false);expect(h.calls).toHaveLength(1);
  });
  it('local in-flight guard prevents repeated mutation even before query pending state changes',async()=>{
    h.defer=true;await render();await click(host.querySelector('input[type=checkbox]')!);await input('هوية المخزون','inventory:unified-a');await input('سبب الاعتماد','Approved exact opening');await click(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]);
    await act(async()=>{button('اعتماد افتتاح دون إضافة كمية').click();button('اعتماد افتتاح دون إضافة كمية').click();});expect(h.calls).toHaveLength(1);expect(button('اعتماد افتتاح دون إضافة كمية').disabled).toBe(true);
    await act(async()=>{h.resolve();});expect(h.calls).toHaveLength(1);
  });
});

describe('V6 D ordinary accessory entrypoint',()=>{
  it('mounts operational ledger only for inventory viewers and makes no V2 requests until opted in',async()=>{
    await render(React.createElement(Accessories));expect(host.textContent).toContain('دفتر المخزون التجريبي');expect(h.queries).toBe(0);
    h.granted=false;await render(React.createElement(Accessories));expect(host.textContent).not.toContain('دفتر المخزون التجريبي');expect(h.queries).toBe(0);
  });
  it('legacy transfer lost response keeps same identity and request key; successful retry refreshes counts and points to unified ledger',async()=>{
    h.oldFail=true;await render(React.createElement(Accessories));await click(button('تسوية Imported lot (legacy-a)'));
    await input('سبب واعتماد التسوية','Owner counted exact physical identity');const dialog=host.querySelector('[role="dialog"]')!;await click(dialog.querySelector('input[type=checkbox]')!);await click(button('اعتماد التسوية'));
    expect(h.oldCalls).toHaveLength(1);expect(host.textContent).toContain('النتيجة غير مؤكدة');expect(host.querySelector<HTMLInputElement>('[aria-label="سبب واعتماد التسوية"]')!.disabled).toBe(true);
    await click(button('close-dialog'));expect(host.querySelector('[role="dialog"]')).toBeTruthy();await click(button('اعتماد التسوية'));expect(h.oldCalls[1]).toEqual(h.oldCalls[0]);
    h.oldFail=false;await click(button('اعتماد التسوية'));expect(h.oldCalls[2]).toEqual(h.oldCalls[0]);expect(host.querySelector('[role="dialog"]')).toBeNull();expect(h.refresh).toBe(3);
    await click([...host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].find(el=>el.parentElement?.textContent?.includes('أوافق صراحة'))!);expect(h.identity).toBe('inventory:unified-a');
  });
});
