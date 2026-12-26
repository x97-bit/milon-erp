import assert from 'node:assert/strict';
export default async function run({rows,ctx}:any){const {v2stockRouter}=await import('../../../server/v2stockRouter.ts');
 const damaged=await rows("SELECT store_id,inventory_item_id FROM inventory_movements WHERE notes=?",['تغيير مصدر اصطناعي لاختبار كشف الدليل']);assert.equal(damaged.length,2);
 const all=await rows('SELECT store_id,identity FROM xm_v2_stock_openings');let valid=0, rejected=0;
 for(const item of all){const {store_id,identity}=item;process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[store_id]:['stock']});const result=await v2stockRouter.createCaller(ctx(store_id)).reconcile({identity});const injected=damaged.some((r:any)=>r.store_id===store_id&&'inventory:'+r.inventory_item_id===identity);assert.equal(result.verified,!injected);assert.equal(result.unposted,0);if(!injected)assert.deepEqual(result.atomicCoverage.deferredSources,[]);if(injected)rejected++;else valid++;}
 assert.equal(rejected,damaged.length);return {valid,rejected,all:all.length,onlyInjectedRefused:true,unposted:0};}
