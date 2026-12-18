import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
const root=process.cwd(), out=path.resolve(root,'../preview/B6'); await mkdir(out,{recursive:true});
const require=createRequire(import.meta.url); const twRequire=createRequire(require.resolve('@tailwindcss/vite'));
const {compile}=twRequire('@tailwindcss/node');
const mock=`import React from 'react';
const snapshot={id:'synthetic-plan',planKey:'basic',name:'Synthetic plan',status:'retired',annualAmountIQD:75000,maxUsers:3,maxProducts:100,maxMonthlySales:100,storageQuotaMB:200};
const baseHash='a'.repeat(64);const proposal={id:'synthetic-proposal',status:'pending',baseVersion:0,baseHash:'b'.repeat(64),draft:JSON.stringify({...snapshot,name:'Synthetic revised',annualAmountIQD:90000})};
export const trpc={superAdmin:{finance:{
planReview:{useQuery:()=>({data:{snapshot,version:1,hash:baseHash,proposals:[proposal]},refetch:async()=>null,isLoading:false,isFetching:false,error:null})},
settlementReview:{useMutation:(o)=>({isPending:false,mutate:input=>o.onSuccess({agentName:'Synthetic agent',beneficiary:'Platform owner / administrator',amount:input.amount,currency:'IQD',balanceBefore:'100.01',balanceAfter:'60.00',reviewToken:'a'.repeat(64),allocations:[{commissionId:'synthetic-line',amount:input.amount,remainingAfter:'60.00'}]})})},
settlementCommit:{useMutation:(o)=>({isPending:false,mutate:()=>o.onError(new Error('Synthetic stale conflict: amount and notes retained; review again. No financial state changed.'))})},
planPropose:{useMutation:(o)=>({isPending:false,mutate:()=>o.onError(new Error('Synthetic stale pricing conflict: local draft retained.'))})},
planApprove:{useMutation:(o)=>({isPending:false,mutate:()=>o.onError(new Error('Synthetic stale pricing conflict: saved proposal retained.'))})},
planSuspend:{useMutation:(o)=>({isPending:false,mutate:()=>o.onError(new Error('Synthetic suspended state; no change.'))})},
planReactivate:{useMutation:(o)=>({isPending:false,mutate:()=>o.onError(new Error('Synthetic reactivation preview only; no service connected.'))})}
}}};`;
const entry=`import React from 'react';import{createRoot}from'react-dom/client';import AtomicSettlementDialog from '${root}/client/src/components/platformFinance/AtomicSettlementDialog.tsx';import VersionedPlanDialog from '${root}/client/src/components/platformFinance/VersionedPlanDialog.tsx';import{WorkspaceLocaleProvider}from'${root}/client/src/contexts/WorkspaceLocale.tsx';
const mode=new URLSearchParams(location.search).get('mode')||'settlement';const lang=new URLSearchParams(location.search).get('lang')||'en';localStorage.setItem('milon-workspace-locale',lang);
const plan={id:'synthetic-plan',name:'Synthetic plan',annualAmountIQD:90000,maxUsers:3,maxProducts:100,maxMonthlySales:100,storageQuotaMB:200};
createRoot(document.getElementById('root')).render(<WorkspaceLocaleProvider>{mode==='plan'?<VersionedPlanDialog plan={plan} onClose={()=>{}} onSaved={()=>{}}/>:<AtomicSettlementDialog agent={{id:'synthetic-agent',name:'Synthetic agent'}} defaultAmount='40.01' onClose={()=>{}} onSaved={()=>{}}/>}</WorkspaceLocaleProvider>);`;
await build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},outfile:path.join(out,'bundle.js'),bundle:true,format:'iife',platform:'browser',jsx:'automatic',alias:{'@':path.join(root,'client/src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'offline-finance-mock',setup(b){b.onResolve({filter:/^@\/lib\/trpc$/},()=>({path:'mock-finance',namespace:'synthetic'}));b.onLoad({filter:/.*/,namespace:'synthetic'},()=>({contents:mock,loader:'js',resolveDir:root}));}}]});
const files=['client/src/components/platformFinance/AtomicSettlementDialog.tsx','client/src/components/platformFinance/VersionedPlanDialog.tsx','client/src/components/ui/button.tsx','client/src/components/ui/input.tsx','client/src/components/ui/dialog.tsx','client/src/components/ui/label.tsx'];
const candidates=new Set();for(const f of files){const s=await readFile(path.join(root,f),'utf8');for(const q of s.matchAll(/"([^"\n]+)"/g)){for(const t of q[1].split(/\s+/)) candidates.add(t);}}
const css=await readFile(path.join(root,'client/src/index.css'),'utf8');const compiler=await compile(css,{base:path.join(root,'client/src'),onDependency:()=>{}});
const compiled=compiler.build([...candidates]);
const counter=await readFile(path.join(root,'client/src/styles/counter-system.css'),'utf8');
const financeCss=await readFile(path.join(root,'client/src/components/platformFinance/platformFinance.css'),'utf8');
await writeFile(path.join(out,'style.css'),compiled+'\n'+counter+'\n'+financeCss+'\n:root{--milon-line:#c9c3b8;--milon-danger:#a7272f;--milon-muted:#5d625f}body{background:#f2efe9} .counter-system{font-size:16px}');
await writeFile(path.join(out,'index.html'),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>B6 synthetic component preview — no live service</title><link rel="stylesheet" href="style.css"></head><body><div id="root"></div><script src="bundle.js"></script></body></html>\n');
console.log('B6 actual component bundle complete; all finance API calls synthetic mocks, no server/network/live service. '+out);
