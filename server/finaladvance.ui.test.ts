// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({data:undefined as any,fetching:false,error:false,placeholder:false,write:vi.fn(),queries:[] as any[],exposure:undefined as any}));
vi.mock('@/hooks/usePermissions',()=>({usePermissions:()=>({permissions:{accountingManage:true,suppliersManage:true,purchasesManage:true}})}));
vi.mock('@/contexts/WorkspaceLocale',()=>({useWorkspaceLanguage:()=>({text:(ar:string)=>ar})}));
vi.mock('../client/src/components/v2/advances-party',()=>({default:()=>null}));
vi.mock('../client/src/components/v2/advances-historical',()=>({default:()=>null}));
vi.mock('@/lib/trpc',()=>({trpc:{
 useUtils:()=>({}),suppliers:{list:{useQuery:()=>({data:[{id:'supplier-a',name:'مورد'}]})}},
 v2advances:{statement:{useQuery:(input:any,options:any)=>{h.queries.push({input,options});return {data:h.data,isFetching:h.fetching,error:h.error?Error('missing source'):undefined,refetch:async()=>({})};}},
 exposure:{useQuery:()=>({data:h.exposure,isFetching:h.fetching,isError:h.error,isLoading:false,isPlaceholderData:h.placeholder})},
 ...Object.fromEntries(['create','allocate','reverseAllocation','refund','reverseRefund','reverseFund','adoptPartyAdvance'].map(name=>[name,{useMutation:()=>({mutateAsync:h.write})}]))}
}}));
import Panel from '../client/src/components/v2/advances';
import {SupplierAdvanceSummaryProvider,SupplierAdvanceSummary} from '../client/src/components/purchases/SupplierAdvanceSummary';
let root:Root,host:HTMLDivElement;
const zero={opening:0,closing:0,current:0};
function statement(){return {supplier:{id:'supplier-a',name:'Supplier'},asOf:'2026-12-20',currentAsOf:'2026-12-24',payable:{totalsByCurrency:{IQD:zero,USD:zero},entries:[]},assetByCurrency:{IQD:{opening:'0',closing:'400',current:'250'},USD:{opening:'0.00',closing:'10.13',current:'10.00'}},reconciliation:{IQD:0,USD:0},invoices:[{purchaseId:'invoice',name:'invoice',currency:'IQD',total:'1000',remaining:'1000',paidAtPurchase:'0',allocated:'0',historicalAllocated:'0',evidenceComplete:true}],currentInvoices:[{purchaseId:'invoice',name:'invoice',currency:'IQD',remaining:'850',evidenceComplete:true}],funds:[],currentFunds:[],events:[],currentEvents:[],allocations:[],unassignedPayments:[],exposure:{complete:true,returnCreditsAvailable:true,returnCredits:{IQD:{opening:'0',closing:'400',current:'250'},USD:{opening:'0.00',closing:'10.13',current:'10.00'}},sources:[{eventKey:'supplier-return-credit:credit',eventDate:'2026-12-20',label:'ائتمان مرتجع',currency:'IQD',amount:'400',sourceId:'credit',ref:'return-original',remaining:'400',currentRemaining:'250'}]}};}
const renderPanel=()=>act(async()=>root.render(React.createElement(Panel,{access:{canView:true,canManage:true},initialSupplierId:'supplier-a'})));
const renderSummary=(id='supplier-a',enabled=true)=>act(async()=>root.render(React.createElement(SupplierAdvanceSummaryProvider,{enabled,supplierIds:[id],children:React.createElement(SupplierAdvanceSummary,{supplierId:id})})));
beforeEach(()=>{vi.stubGlobal('React',React);vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);h.data=statement();h.fetching=h.error=h.placeholder=false;h.queries=[];h.write.mockClear();h.exposure={items:[{supplierId:'supplier-a',available:{IQD:'100',USD:'5.00'},returnCreditsAvailable:true,returnCredits:{IQD:{current:'250'},USD:{current:'10.00'}},currentAsOf:'2026-12-24'}]};localStorage.clear();sessionStorage.clear();host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
describe('native advance/return sources are visible and never mislabeled current history',()=>{
 it('displays historical closing and current credit separately with stable original return IDs',async()=>{await renderPanel();expect(host.textContent).toContain('رصيد الفترة حتى 2026-12-20');expect(host.textContent).toContain('المتاح الحالي بتاريخ 2026-12-24');expect(host.textContent).toContain('ختامي 400، حالي 250');expect(host.textContent).toContain('مصدر credit / مرجع return-original');expect(host.textContent).toContain('متبقي نهاية الفترة 400 / المتاح اليوم 250');expect(h.write).not.toHaveBeenCalled();});
 it('withholds stale amounts and disables finance form on refresh/error',async()=>{await renderPanel();expect(host.textContent).toContain('return-original');h.fetching=true;await renderPanel();expect(host.textContent).not.toContain('return-original');expect(host.querySelector('fieldset')?.disabled).toBe(true);h.fetching=false;h.error=true;await renderPanel();expect(host.textContent).not.toContain('return-original');expect(host.querySelector('fieldset')?.disabled).toBe(true);});
 it('missing return-credit capability warns without hiding advance features or faking credit zero',async()=>{h.data.exposure.complete=false;h.data.exposure.returnCreditsAvailable=false;await renderPanel();expect(host.textContent).toContain('غير متاح؛ ليس صفراً');expect(host.textContent).toContain('لا يمكن اعتماد إجمالي الأصول');expect(host.querySelector('form')).toBeTruthy();});
});
describe('supplier summaries separate currencies and fail closed on incomplete credit',()=>{
 it('shows separate advances and return credits, never a combined legacy balance',async()=>{await renderSummary();expect(host.textContent).toContain('100 IQD · 5.00 USD');expect(host.textContent).toContain('250 IQD · 10.00 USD');expect(host.textContent).toContain('ائتمان المرتجعات غير المخصص');expect(host.textContent).not.toContain('350 IQD');expect(h.write).not.toHaveBeenCalled();});
 it.each(['fetching','error','placeholder'])('hides cached balances while %s',async state=>{if(state==='fetching')h.fetching=true;if(state==='error')h.error=true;if(state==='placeholder')h.placeholder=true;await renderSummary();expect(host.textContent).not.toContain('250 IQD');expect(host.textContent).toContain('ليس صفراً');});
 it('marks optional source unavailable without replacing advance amount or claiming final economic total',async()=>{h.exposure.items[0].returnCreditsAvailable=false;await renderSummary();expect(host.textContent).toContain('100 IQD');expect(host.textContent).not.toContain('250 IQD');expect(host.textContent).toContain('الإجمالي الاقتصادي غير مكتمل وليس صفراً');});
 it('new supplier or revoked enablement never carries over previous amounts',async()=>{await renderSummary();expect(host.textContent).toContain('250 IQD');await renderSummary('supplier-b');expect(host.textContent).not.toContain('250 IQD');await renderSummary('supplier-a',false);expect(host.textContent).not.toContain('250 IQD');});
});
