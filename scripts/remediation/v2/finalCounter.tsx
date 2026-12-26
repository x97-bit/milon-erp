import React from 'react';
import {createRoot} from 'react-dom/client';
import {createTRPCClient,httpLink} from '@trpc/client';
import superjson from 'superjson';
import {QueryClient,QueryClientProvider,useQuery} from '@tanstack/react-query';
import {SaleStockBalance} from '../../../client/src/components/sales/SaleStockBalance';
import {installBusinessServerFreshness} from '../../../client/src/lib/businessServerFreshness';
import {resetSessionQueriesForIdentityHandoff} from '../../../client/src/lib/sessionQueryCache';
const w=window as any;
const t:any=createTRPCClient<any>({links:[httpLink({url:'/trpc',transformer:superjson})]});
const q=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:300000,refetchOnWindowFocus:false}}});
let session=()=>{},scope:any=w.identity;
installBusinessServerFreshness(q,async(cursor,signal)=>{try{const d=await t.businessFreshness.changes.query({cursor},{signal});w.probe=[d.revision,d.reset,d.paths];return d}catch(e:any){w.probe=e.message;throw e}},{window,document,session:cb=>{session=cb;return ()=>{}},visible:()=>document.visibilityState==='visible',online:()=>w.reachable===true,scope:()=>scope,ready:()=>!!scope});
function read(group:string,method:string){return useQuery<any>({queryKey:[[group,method],{type:'query'}],queryFn:()=>t[group][method].query()});}
function Counter(){
  const items=read('inventory','listAvailable'),sales=read('sales','list'),till=read('cashRegister','activeSession');
  const [result,setResult]=React.useState('');
  const item=items.data?.[0];
  async function sell(){
    if(!item)return;
    try{await t.sales.create.mutate({requestId:crypto.randomUUID(),saleDate:w.day,guest:true,sellerName:'Synthetic owner',customerName:'عميل عابر',saleType:'cash',paymentMethod:'cash',items:[{inventoryId:item.id,productType:'accessory',name:item.name,quantity:1,priceDinar:10000}]});setResult('accepted');}
    catch(e:any){setResult(e.data?.code||'transport');}
  }
  return <><input aria-label="مسودة"/><button onClick={sell}>بيع</button><output>{result}</output>
    {items.isSuccess&&sales.isSuccess&&till.isSuccess?<section data-values={[items.data.length,sales.data.items.length,till.data.expectedIQD].join(':')}><SaleStockBalance compact productType="accessory" quantity={item?.quantity??0} selectedQuantity={0}/><div>{sales.data.items.length} / {till.data.expectedIQD}</div></section>:<div>{String(items.error||sales.error||till.error||'loading')}</div>}</>;
}
const root=createRoot(document.getElementById('app')!);
function render(){root.render(<QueryClientProvider client={q}><Counter key={scope.revision}/></QueryClientProvider>);}
render();w.expire=async()=>{await fetch('/expire',{method:'POST'});scope=null;session();root.render(null);resetSessionQueriesForIdentityHandoff(q);return fetch('/trpc/sales.list').then(r=>r.status)};
w.change=async()=>{scope=await fetch('/identity').then(r=>r.json());session();render()};
