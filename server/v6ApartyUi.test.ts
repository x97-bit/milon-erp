// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({totals:[] as any[],items:[] as any[],incomplete:false,missing:[] as string[],rights:{accountingView:true,accountingManage:true,purchasesView:true,salesView:true,maintenanceView:true,maintenancePrice:true,debtsView:true,debtsManage:true,installmentsView:true,installmentsManage:true},seller:vi.fn(),doc:vi.fn(),refresh:vi.fn(),mutate:vi.fn(),export:vi.fn(),source:vi.fn()}));
vi.mock('@/hooks/usePermissions',()=>({usePermissions:()=>({isLoading:false,isError:false,permissions:h.rights})}));
vi.mock('../client/src/components/sales/pos/CustomerRecord',()=>({CustomerRecord:(p:any)=>React.createElement('section',{'data-native':p.kind+':'+p.id})}));
vi.mock('@/lib/trpc',()=>({trpc:{v2party:{
  capabilities:{useQuery:()=>({data:{enabled:true,canWrite:false,statement:true,documents:true,statementExport:false,recoveryScope:'store-a:owner',today:'2026-12-24'}})},
  balances:{useQuery:()=>({data:{advances:[],settlements:[],currencyBalances:[]},refetch:h.refresh})},
  claims:{useQuery:()=>({data:{items:[]},refetch:h.refresh})},
  statement:{useQuery:(i:any)=>({data:{party:{id:'person',name:'Same Party',roles:['customer','supplier']},items:h.items,totals:h.totals,restricted:false,incomplete:h.incomplete,missingSources:h.missing,hasMore:false,fullExport:i.fullExport===true},refetch:i.fullExport?h.export:h.refresh})},
  source:{useQuery:(i:any)=>{h.source(i);return {data:{...i,total:'100',paid:'20',remaining:'80',side:'payable'}};}},
  document:{useQuery:(i:any)=>({data:{...i,id:i.sourceId,kind:i.kind},refetch:()=>h.doc(i)})},
  sellerDocument:{useQuery:(i:any)=>({refetch:()=>h.seller(i)})},
  createAdvance:{useMutation:()=>({mutateAsync:h.mutate})},createObligation:{useMutation:()=>({mutateAsync:h.mutate})},allocateAdvance:{useMutation:()=>({mutateAsync:h.mutate})},setoff:{useMutation:()=>({mutateAsync:h.mutate})},reverseAllocation:{useMutation:()=>({mutateAsync:h.mutate})},refundAdvance:{useMutation:()=>({mutateAsync:h.mutate})},
}}}));
import Panel from '../client/src/components/v2/party';
import { partyEconomicNet, partyFinancialSource, partyStatementOriginal, PartySellerDocumentAction, PartyStatementExport } from '../client/src/components/v2/v5partyDocuments';
let node:HTMLDivElement,root:Root;
const click=async(el:Element|undefined|null)=>{expect(el).toBeTruthy();await act(async()=>{(el as HTMLElement).click();});};
const button=(s:string)=>[...node.querySelectorAll('button')].find(b=>b.textContent===s);
const render=()=>act(async()=>root.render(React.createElement(Panel,{normal:true,partyId:'person'})));
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.clearAllMocks();h.totals=[{currency:'IQD',receivable:'80000',payable:'100000',unallocatedIn:'50000',unallocatedOut:'0',positionComplete:true}];h.items=[];h.incomplete=false;h.missing=[];h.rights.purchasesView=true;h.rights.debtsView=true;h.rights.accountingView=true;h.seller.mockResolvedValue({data:{id:'cpur-original',currency:'IQD',purchaseId:'purchase-original',debtTransactionId:'native-transaction'}});h.refresh.mockResolvedValue({});h.doc.mockResolvedValue({});sessionStorage.clear();node=document.createElement('div');document.body.appendChild(node);root=createRoot(node);});
afterEach(async()=>{await act(async()=>root.unmount());node.remove();vi.restoreAllMocks();});
describe('V6 A active Party React economic statement',()=>{
  it('renders independent 20000 claim payable, 50000 advance, and 70000 economic payable without any automatic allocation',async()=>{
    await render();expect(node.textContent).toContain('الصافي المعلوماتي: 20000 IQD علينا');expect(node.textContent).toContain('مقدم مقبوض غير مخصص 50000');expect(node.textContent).toContain('الموقف الاقتصادي شاملاً المقدمات: 70000 IQD علينا');expect(node.textContent).toContain('صافي المطالبات فقط');expect(h.mutate).not.toHaveBeenCalled();
  });
  it('after allocation shows 60000 claim payable, 10000 advance and unchanged 70000 economic position, then restores',async()=>{
    Object.assign(h.totals[0],{receivable:'40000',unallocatedIn:'10000'});await render();expect(node.textContent).toContain('الصافي المعلوماتي: 60000 IQD علينا');expect(node.textContent).toContain('مقدم مقبوض غير مخصص 10000');expect(node.textContent).toContain('الموقف الاقتصادي شاملاً المقدمات: 70000 IQD علينا');
    Object.assign(h.totals[0],{receivable:'80000',unallocatedIn:'50000'});await render();expect(node.textContent).toContain('الصافي المعلوماتي: 20000 IQD علينا');expect(h.mutate).not.toHaveBeenCalled();
  });
  it('supplier advances unavailable is explicit, observed subtotal never labeled complete',async()=>{
    h.incomplete=true;h.missing=['supplier_advances'];h.totals[0].positionComplete=false;await render();expect(node.textContent).toContain('مقدمات المورد وأرصدة المورد الدائنة غير المخصصة غير متاحة');expect(node.textContent).toContain('غير مكتمل — صافي المصادر المعروضة فقط: 70000 IQD علينا');expect(h.mutate).not.toHaveBeenCalled();
  });
  it('original transaction source opens its server-projected parent instead of payment or invoice reference',async()=>{
    h.items=[{eventKey:'debt-transaction:native',section:'debt',sourceId:'native',ref:'invoice-actual',currency:'IQD',label:'purchase',financialSourceType:'debt',financialSourceId:'debt-parent',amount:'100',incomplete:0}];await render();await click(button('فتح المصدر المالي الأصلي'));expect(h.source).toHaveBeenCalledWith({partyId:'person',optedIn:true,sourceType:'debt',sourceId:'debt-parent',currency:'IQD'});expect(h.mutate).not.toHaveBeenCalled();
  });
  it('seller document action is reachable in active statement and navigates by exact supplier purchase ID after proof',async()=>{
    h.items=[{eventKey:'debt:payable',section:'debt',sourceId:'payable',ref:'payable',currency:'IQD',sellerDocumentId:'cpur-original',amount:'100',incomplete:0}];await render();expect(node.querySelector('a[href*="purchaseId"]')).toBeNull();await click(button('التحقق من مستند شراء الجهاز الأصلي'));
    expect(h.seller).toHaveBeenCalledWith({partyId:'person',optedIn:true,documentId:'cpur-original',currency:'IQD'});expect(node.querySelector('a[href="/purchases?purchaseId=purchase-original"]')).toBeTruthy();expect(h.mutate).not.toHaveBeenCalled();
  });
  it.each(['purchasesView','debtsView','accountingView'] as const)('revoked %s hides seller source navigation and never reads its original document',async permission=>{
    h.rights[permission]=false;await act(async()=>root.render(React.createElement(PartySellerDocumentAction,{partyId:'person',documentId:'cpur-original',currency:'IQD'})));expect(node.querySelector('button')).toBeNull();expect(h.seller).not.toHaveBeenCalled();
  });
  it.each(['wrong document','wrong currency','missing transaction','denied'])('seller proof %s cannot expose a navigation link',async kind=>{
    h.seller.mockResolvedValue(kind==='denied'?{error:Error('denied')}:{data:{id:kind==='wrong document'?'cpur-other':'cpur-original',currency:kind==='wrong currency'?'USD':'IQD',purchaseId:'purchase-original',debtTransactionId:kind==='missing transaction'?null:'native'}});
    await act(async()=>root.render(React.createElement(PartySellerDocumentAction,{partyId:'person',documentId:'cpur-original',currency:'IQD'})));await click(button('التحقق من مستند شراء الجهاز الأصلي'));expect(node.querySelector('a')).toBeNull();expect(node.querySelector('[role="alert"]')).toBeTruthy();
  });
  it('exact USD cents and independent paid advance asset are included once',()=>{
    expect(partyEconomicNet({receivable:'0.30',payable:'0.10',unallocatedIn:'0.20',unallocatedOut:'0.05'},'USD')).toBe('0.05 USD لنا');expect(partyEconomicNet({receivable:'0',payable:'100000',unallocatedIn:'0',unallocatedOut:'30000'},'IQD')).toBe('70000 IQD علينا');expect(()=>partyEconomicNet({receivable:'1.01',payable:'0'},'IQD')).toThrow();
  });
  it('ambiguous transaction refs are not guessed while authoritative parent IDs enable native debt/contract actions',()=>{
    const debt={section:'debt',eventKey:'debt-transaction:native',sourceId:'native',ref:'invoice',currency:'IQD'};
    expect(partyStatementOriginal(debt)).toBeNull();expect(partyFinancialSource(debt)).toBeNull();expect(partyStatementOriginal({...debt,financialSourceType:'debt',financialSourceId:'parent'})).toEqual({kind:'debt',id:'parent'});
    const installment={...debt,section:'installment',eventKey:'installment-transaction:native',ref:'sale'};expect(partyStatementOriginal(installment)).toBeNull();expect(partyStatementOriginal({...installment,financialSourceType:'installment',financialSourceId:'contract'})).toEqual({kind:'installment',id:'contract'});
    expect(partyFinancialSource({section:'delivery',eventKey:'delivery:balance:company:IQD',sourceId:'company',ref:'company',currency:'IQD'})).toMatchObject({sourceType:'delivery',sourceId:'company'});
  });
  it('export retains original reference and distinguishes economic from claim net in complete read',async()=>{
    h.export.mockResolvedValue({data:{fullExport:true,hasMore:false,incomplete:false,restricted:false,party:{name:'Same Party',roles:['customer']},totals:h.totals,items:[{section:'sale',sourceId:'sale-source',ref:'INV-original',currency:'IQD'}]}});
    const create=vi.fn(()=> 'blob:complete');Object.defineProperty(URL,'createObjectURL',{configurable:true,value:create});Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
    await act(async()=>root.render(React.createElement(PartyStatementExport,{partyId:'person',role:'all'})));await click(button('تصدير كشف الطرف الكامل CSV'));expect(create).toHaveBeenCalledTimes(1);
    const blob=create.mock.calls[0][0] as Blob,content=await new Promise<string>(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result as string);r.readAsText(blob);});expect(content).toContain('صافي المطالبات');expect(content).toContain('20000 IQD علينا');expect(content).toContain('70000 IQD علينا');expect(content).toContain('INV-original');
  });
});
