import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {build} from 'esbuild';
import {nodeHTTPRequestHandler} from '@trpc/server/adapters/node-http';
import {router} from '../../../server/trpc.ts';
import {cashRegisterRouter} from '../../../server/cashRegisterRouter.ts';
import {salesRouter} from '../../../server/salesRouter.ts';
import {inventoryRouter} from '../../../server/inventoryRouter.ts';
import {businessFreshnessRouter} from '../../../server/businessFreshnessRouter.ts';

export default async function run({ctx,rows,key,storeA,storeB,s,add,date}:any){
  assert.equal(process.env.NODE_ENV,'test');assert.match(process.env.XM_DISPOSABLE_LAB!,/\/v6\/compat-[a-z0-9_-]{8}$/);
  const api=router({sales:salesRouter,inventory:inventoryRouter,cashRegister:cashRegisterRouter,businessFreshness:businessFreshnessRouter});
  for(const store of [storeA,storeB]){
    const agent=api.createCaller(ctx(store));await agent.cashRegister.openSession({requestId:key(),openingBalanceIQD:store===storeA?500000:200000});
    await agent.inventory.create({requestId:key(),name:'ملحق تجريبي '+store,productType:'accessory',quantity:store===storeA?1:3,purchaseCurrency:'IQD',purchasePriceDinar:1000,purchasePricePerUnit:1000});
  }
  const actors=[ctx(),ctx(),ctx(),ctx(storeB)];
  for(const i of [1,2]){const a=actors[i];a.user.userId='lab'+i+'-'+storeA;await add(s.users,[{storeId:storeA,openId:a.user.userId,name:a.user.name,role:a.user.role,isActive:false}]);}
  const tokens=actors.map(()=>key()),expired=new Set<string>();
  const script=(await build({entryPoints:['scripts/remediation/v2/finalCounter.tsx'],write:false,bundle:true,minify:true,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'}})).outputFiles[0].contents;
  let release!:()=>void;const blocked=new Promise<void>(r=>release=r);let contenders=0;const hits:Record<string,number>={};
  const server=createServer(async(req,res)=>{
    const id=req.headers.cookie?.match(/^lab=([\w-]+)$/)?.[1]||'',i=tokens.indexOf(id);
    res.setHeader('Cache-Control','no-store');
    if(i<0||expired.has(id)){res.writeHead(401);res.end();return;}
    const actor=actors[i],identity={store:actor.user.storeId,user:actor.user.userId,revision:String(i+1)};
    const path=req.url!.split('?')[0];
    if(path==='/'){res.setHeader('Content-Type','text/html;charset=utf-8');res.end(`<html lang="ar" dir="rtl"><body><div id="app"></div><script>window.identity=${JSON.stringify(identity)};window.day=${JSON.stringify(date)}</script><script src="/counter.js"></script></body></html>`);return;}
    if(path==='/counter.js'){res.setHeader('Content-Type','text/javascript');res.end(script);return;}
    if(path==='/expire'&&req.method==='POST'){expired.add(id);res.end();return;}
    if(path==='/identity'){res.end(JSON.stringify(identity));return;}
    if(!/^\/trpc\/(sales\.(create|list)|cashRegister\.activeSession|inventory\.listAvailable|businessFreshness\.changes)$/.test(path)){res.writeHead(404);res.end();return;}
    hits[path]=(hits[path]||0)+1;
    if(path==='/trpc/sales.create'){
      if(i>1||req.method!=='POST'){res.writeHead(403);res.end();return;}
      if(++contenders===2)release();await blocked;
    }
    await nodeHTTPRequestHandler({req,res,router:api,path:path.slice(6),createContext:()=>actor});
  });
  const observe=async(store:string)=>{
    const counts:Record<string,number>={};for(const name of ['sales','sale_items','xm_inventory_ledger','xm_operation_receipts','journal_entries','cash_register_transactions'])counts[name]=Number((await rows('SELECT COUNT(*) n FROM '+name+' WHERE store_id=?',[store]))[0].n);
    counts.posReceipts=Number((await rows("SELECT COUNT(*) n FROM sales a INNER JOIN journal_entries j ON j.store_id=a.store_id AND j.reference_id=a.id AND j.entry_type='sale' WHERE a.store_id=? AND a.id LIKE 'pos-%' AND j.debit_amount_iqd=10000",[store]))[0].n);
    counts.stock=Number((await rows('SELECT quantity FROM inventory WHERE store_id=?',[store]))[0].quantity);return counts;
  };
  const before=await observe(storeA),other=await observe(storeB);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const {PATH,HOME,TMPDIR,LANG}=process.env;
    const child=spawn('python3',['scripts/remediation/v2/finalCounter.py'],{env:{PATH,HOME,TMPDIR,LANG,NODE_ENV:'test',PYTHONDONTWRITEBYTECODE:'1'},timeout:65000});
    let body='',err='';child.stdout.on('data',d=>body+=d);child.stderr.on('data',d=>err+=d);
    child.stdin.end(JSON.stringify({url:'http://127.0.0.1:'+(server.address() as any).port,tokens}));
    const [code]=await once(child,'exit');if(code!==0)throw Error(JSON.stringify(hits)+' '+err.slice(-151));
    const after=await observe(storeA);assert.deepEqual(await observe(storeB),other);assert.equal(contenders,2);
    for(const field of Object.keys(before))assert.equal(after[field]-before[field],field==='stock'?-1:field==='xm_operation_receipts'?0:1,field+JSON.stringify({before,after}));
    return {scope:'React SaleStockBalance, QueryClient, HTTP tRPC, synthetic isolated sessions (not login), MariaDB',hits,before,after,otherStoreUnchanged:other,contenders,...JSON.parse(body)};
  }finally{release();server.closeAllConnections();server.close();}
}
