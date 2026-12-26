import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {build}=require('esbuild');
await build({stdin:{contents:`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {observable} from '@trpc/server/observable';
import {trpc} from './client/src/lib/trpc';
import {OperationRecovery} from './client/src/components/OperationRecovery';
import {operationLink,listPending} from './client/src/lib/operationPending';
import {storeAccessLink} from './client/src/lib/storeAccessGate';
const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
sessionStorage.setItem('authOpenId','lab-oper');sessionStorage.setItem('currentStoreId','lab-A');
const transport=()=>({op})=>observable(observer=>{
 if(op.path==='users.me'){
  observer.next({result:{data:{openId:'lab-oper',storeId:'lab-A'}}});observer.complete();return;
 }
 const record=JSON.parse(localStorage.getItem('trace')||'[]');record.push([op.path,op.input.requestId]);localStorage.setItem('trace',JSON.stringify(record));
 if(op.path==='delivery.recordSettlement'){
   if(!listPending().length)throw Error('missing intent before submission');
   setTimeout(()=>observer.error(new Error('lost response after commit')),80);
 }else{
  observer.next({result:{data:{state:'committed',result:{id:'LAB-RECEIPT-0042'}}}});observer.complete();
 }
});
const api=trpc.createClient({links:[storeAccessLink,operationLink,transport]});
window.send=()=>api.delivery.recordSettlement.mutate({companyId:'carrier',amountDinar:50000,settlementDate:'2026-12-24'}).catch(e=>e.message);
createRoot(document.getElementById('root')).render(<trpc.Provider client={api} queryClient={client}><QueryClientProvider client={client}><OperationRecovery/></QueryClientProvider></trpc.Provider>);
window.loaded=true;`,loader:'tsx',resolveDir:process.cwd()},tsconfig:'tsconfig.json',outfile:process.argv[2],bundle:true,minify:true,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
