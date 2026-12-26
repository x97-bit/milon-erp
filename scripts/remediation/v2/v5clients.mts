import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
/** Two Playwright profiles over a closed stdio transport. Real typed router calls and real lab SQL.
 * Never starts a server, shares a cookie or accepts client-provided database or user identifiers. */
export default async function run({s,ctx,storeA,storeB,add,rows,date,key}:any){
  assert.equal(process.env.NODE_ENV,'test');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {salesRouter}=await import('../../../server/salesRouter.ts');
  const {inventoryRouter}=await import('../../../server/inventoryRouter.ts');
  const ids=[storeA,storeB], products=ids.map((id:string)=>id+'-item');
  for(const [i,id] of ids.entries()){
    await cashRegisterRouter.createCaller(ctx(id)).openSession({requestId:key(),openingBalanceIQD:i?7000:0});
    await add(s.inventory,[{id:products[i],storeId:id,productType:'accessory',name:'وحدة تجريبية',quantity:i?8:3,purchaseCurrency:'IQD',purchasePriceDinar:15000,totalCostDinar:15000,salePriceDinar:25000,status:'in_stock',itemStatus:'ready',purchaseDate:date}]);
  }
  const request={requestId:key(),guest:true,sellerName:'اختبار',customerName:'',saleDate:date,paymentMethod:'cash' as const,saleType:'cash' as const,items:[{inventoryId:products[0],productType:'accessory' as const,name:'وحدة تجريبية',quantity:1,priceDinar:25000}]};
  const {router}=await import('../../../server/trpc.ts');
  const {businessFreshnessRouter}=await import('../../../server/businessFreshnessRouter.ts');
  const api=router({sales:salesRouter}).createCaller(ctx(storeA)).sales;assert.equal((await api.receiptStatus(request)).state,'unknown');
  const child=spawn('python3',[fileURLToPath(new URL('./v5clients.py',import.meta.url))],{stdio:['pipe','pipe','inherit'],env:{PATH:process.env.PATH!,HOME:process.env.HOME!,TMPDIR:process.env.TMPDIR!,LANG:'C.UTF-8',CLIENTS:process.env.XM_CLIENTS??'5',LAB_A:storeA,LAB_B:storeB}});
  let switched=false, committed=false, result:any;const counts:Record<string,number>={};
  const exited=new Promise(resolve=>child.on('exit',resolve));
  try{
    for await (const line of createInterface({input:child.stdout!})){
      const {id,client,op,evidence,cursor}=JSON.parse(line);assert.ok([0,1,2,3,4].includes(client));
      if(op==='done'){result=evidence;break;}
      const i=client===1&&switched?1:0; const actor=ctx(ids[i]);let value:unknown;
      if(op==='hints'){ const hint=await businessFreshnessRouter.createCaller(actor).changes({cursor});assert.equal(hint.store,ids[i]);value=hint;}else if(op==='switch'){assert.ok(client===1&&!switched);switched=true;value=1;}
      else if(op==='sell'){
        assert.ok(client===0&&!committed);const receipt=await api.create(request);committed=true;
        const check=await api.receiptStatus(request);assert.ok(check.state==='committed'&&receipt.id===check.result.id);value=1;
      }else if(op==='cash'){
        const session=await cashRegisterRouter.createCaller(actor).activeSession();assert.ok(session);value=Number(session.expectedIQD);
      }else{
        assert.equal(op,'stock');const scoped=await inventoryRouter.createCaller(actor).availableByIds({ids:products});assert.equal(scoped.length,1);assert.equal(scoped[0].id,products[i]);value=scoped[0].quantity;
      }
      if(op!=='hints')assert.ok(Number.isFinite(value));counts[op]=(counts[op]??0)+1;child.stdin!.write(JSON.stringify({id,value})+'\n');
    }
    assert.equal(await exited,0);assert.ok(result&&committed&&switched);assert.equal(counts.sell,1);
    for(const table of ['sales','sale_items','cash_register_transactions']){
      const [x]=await rows('SELECT count(*) n FROM '+table+' WHERE store_id=?',[storeA]);assert.equal(Number(x.n),1);
    }
    return {verified:true,counts,methods:'isolated Playwright profiles → stdio → real tRPC callers → MySQL',...result};
  }finally{if(child.exitCode===null)child.kill();}
}
