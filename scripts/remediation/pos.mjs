import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {build}=require('esbuild');
await build({plugins:[{name:'isolated-test-styles',setup(b){b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}],stdin:{contents:`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {observable} from '@trpc/server/observable';
import {TRPCClientError} from '@trpc/client';
import {trpc} from './client/src/lib/trpc';
import NewSale from './client/src/pages/NewSale';
import {OperationRecovery} from './client/src/components/OperationRecovery';
import {StoreAccessBoundary} from './client/src/components/ProtectedRoute';
import {WorkspaceLocaleProvider} from './client/src/contexts/WorkspaceLocale';
import {operationLink,listPending} from './client/src/lib/operationPending';
import {storeAccessLink} from './client/src/lib/storeAccessGate';
import {publishSessionChange} from './client/src/lib/sessionEvents';
localStorage.setItem('milon-workspace-locale','en');
localStorage.setItem('milon-permission-language','en');
sessionStorage.setItem('authDisplayName','Synthetic cashier');
const principal=()=>JSON.parse(localStorage.getItem('labPrincipal')||'{"store":"lab-A","user":"lab-user"}');
sessionStorage.setItem('authOpenId',principal().user);sessionStorage.setItem('currentStoreId',principal().store);
const record=(path,input)=>{const trace=JSON.parse(localStorage.getItem('labTrace')||'[]');trace.push({path,input});localStorage.setItem('labTrace',JSON.stringify(trace));};
const stock={id:'lab-unit',name:'Synthetic charger',productType:'accessory',barcode:'6900001',quantity:5,reservedQuantity:0,salePriceDinar:25000,purchasePriceDinar:15000,status:'in_stock',itemStatus:'ready'};
const transport=()=>({op})=>observable(observer=>{
 record(op.path,op.input);
 const send=data=>{observer.next({result:{data}});observer.complete();};
 const failure=code=>observer.error(new TRPCClientError('Synthetic '+code,{result:{error:{message:'Synthetic '+code,code:-32000,data:{code}}}}));
 const mode=localStorage.getItem('labMode');
 switch(op.path){
 case 'users.checkSubscription':{const p=principal();send({status:'active',reason:null,endDate:'2031-01-01',storeName:'Synthetic',actorId:p.user,storeId:p.store,audience:'owner',expiryOrigin:'paid'});break;}
 case 'users.me':{const p=principal();send({openId:p.user,storeId:p.store});break;}
 case 'settings.getStoreSettings':send({storeNumber:'LAB'});break;
 case 'sales.list':send({items:[],pagination:{page:1,limit:50,total:0,totalPages:0,hasNext:false,hasPrev:false}});break;
 case 'inventory.searchAvailable':send({rows:[stock],nextCursor:null});break;
 case 'inventory.availableByIds':send([stock]);break;
 case 'inventory.findAvailableExact':send(stock);break;
 case 'inventory.listAvailable':send([stock]);break;
 case 'cashRegister.salesGate':send({state:'open',openedBy:'Synthetic cashier',sessionDate:'2026-12-24',today:'2026-12-24'});break;
 case 'customerDirectory.availability':send({enabled:false,workflow:true});break;
 case 'unified.capabilities':send({enabled:false});break;
 case 'delivery.listCompanies':send([]);break;
 case 'permissions.get':send({salesAdd:true});break;
 case 'sales.create':{
   const drafts=Object.keys(localStorage).filter(k=>k.startsWith('xm:pos-draft:v1:')).map(k=>JSON.parse(localStorage.getItem(k)));
   if(!drafts.some(d=>d.pending?.data.requestId===op.input.requestId))throw Error('exact intent missing before transport');
   if(mode==='unconfirmed'){send(null);break;}
   const ledger=JSON.parse(localStorage.getItem('labLedger')||'{}');
   ledger[op.input.requestId]??={id:'LAB-SALE-'+Object.keys(ledger).length,invoiceNumber:'LAB-POS-0042',totalPriceDinar:25000};
   localStorage.setItem('labLedger',JSON.stringify(ledger));
   setTimeout(()=>failure('INTERNAL_SERVER_ERROR'),80);break;
 }
 case 'sales.receiptStatus':{
   if(mode==='conflict'){failure('CONFLICT');break;}
   if(mode==='unknown'){send({state:'unknown'});break;}
   const ledger=JSON.parse(localStorage.getItem('labLedger')||'{}');
   send(ledger[op.input.requestId]?{state:'committed',result:ledger[op.input.requestId]}:{state:'unknown'});break;
 }
 case 'delivery.recordSettlement':
   if(!listPending().length)throw Error('missing pending before transport');
   setTimeout(()=>failure('INTERNAL_SERVER_ERROR'),80);break;
 case 'operations.status':
   if(mode==='hold'){window.releaseRead=()=>send({state:'committed',result:{id:'LAB-OP-RECEIPT'}});break;}
   if(mode==='conflict'){failure('CONFLICT');break;}
   send({state:'committed',result:{id:'LAB-OP-RECEIPT'}});break;
 default:throw Error('Unexpected synthetic transport path: '+op.path);
 }
});
const cache=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false,refetchOnReconnect:false,networkMode:'always'},mutations:{retry:false,networkMode:'always'}}});
const api=trpc.createClient({links:[storeAccessLink,operationLink,transport]});
window.sendOperation=()=>api.delivery.recordSettlement.mutate({companyId:'lab-carrier',amountDinar:50000,settlementDate:'2026-12-24'}).catch(e=>e.message);
window.switchPrincipal=(store,user)=>{localStorage.setItem('labPrincipal',JSON.stringify({store,user}));publishSessionChange();};
createRoot(document.getElementById('root')).render(<trpc.Provider client={api} queryClient={cache}><QueryClientProvider client={cache}><WorkspaceLocaleProvider><StoreAccessBoundary><NewSale/></StoreAccessBoundary><OperationRecovery/></WorkspaceLocaleProvider></QueryClientProvider></trpc.Provider>);
window.loaded=true;
`,loader:'tsx',resolveDir:process.cwd()},tsconfig:'tsconfig.json',outfile:process.argv[2],bundle:true,minify:true,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
