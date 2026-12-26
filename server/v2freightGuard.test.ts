import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/mysql-proxy';
import { mysqlTable, varchar, int } from 'drizzle-orm/mysql-core';
import { and, eq } from 'drizzle-orm';
import { assertNoActiveFreight } from './v2freightGuard';

const inventory=mysqlTable('inventory',{id:varchar('id',{length:64}),storeId:varchar('store_id',{length:64}),cost:int('total_cost_dinar')});
const py=`import sqlite3,json,sys
c=sqlite3.connect(sys.argv[1]);q=json.loads(sys.argv[2]);p=json.loads(sys.argv[3])
if isinstance(q,list):
 for s in q:c.execute(s)
 r=[]
else:r=c.execute(q,p).fetchall()
c.commit();print(json.dumps(r))`;
let dir:string,file:string,queries:string[],tx:any;
const old=process.env.XM_V2_DEVELOPMENT_GRANTS;
function sql(q:string|string[],p:any[]=[]):any[]{return JSON.parse(execFileSync('python3',['-c',py,file,JSON.stringify(q),JSON.stringify(p)],{encoding:'utf8'}));}
async function rewrite(source:{purchaseId?:string;inventoryId?:string},cost=200001){await assertNoActiveFreight(tx,'A',source);await tx.update(inventory).set({cost}).where(and(eq(inventory.id,'i'),eq(inventory.storeId,'A')));}
function reversal(store='A',kind='reverse',id='d'){sql(`INSERT INTO xm_v2_freight_documents VALUES (?,?,?,?)`,['r'+store+kind+id,store,kind,id]);}
beforeEach(()=>{dir=mkdtempSync(join(tmpdir(),'freight-guard-'));file=join(dir,'sql.db');queries=[];process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({A:['freight']});sql([
 'CREATE TABLE xm_v2_freight_documents(id TEXT,store_id TEXT,kind TEXT,reverses_id TEXT)',
 'CREATE TABLE xm_v2_freight_allocations(document_id TEXT,store_id TEXT,purchase_id TEXT,inventory_id TEXT)',
 'CREATE TABLE inventory(id TEXT,store_id TEXT,total_cost_dinar INTEGER)',
 "INSERT INTO xm_v2_freight_documents VALUES ('d','A','post',NULL)",
 "INSERT INTO xm_v2_freight_allocations VALUES ('d','A','p','i')",
 "INSERT INTO inventory VALUES ('i','A',205000)"
]);tx=drizzle(async(q,p,method)=>{queries.push(q);const rows=sql(q,p);return {rows:method==='execute'?[{affectedRows:1,insertId:0}]:rows};});});
afterEach(()=>{if(old===undefined)delete process.env.XM_V2_DEVELOPMENT_GRANTS;else process.env.XM_V2_DEVELOPMENT_GRANTS=old;/* Keep synthetic evidence; no deletes permitted. */});
describe('freight destructive rewrite guard: actual synthetic SQL',()=>{
 it('blocks purchase correction before SQL UPDATE and retains landed cost/allocation',async()=>{await expect(rewrite({purchaseId:'p'})).rejects.toMatchObject({code:'CONFLICT'});expect(sql('SELECT total_cost_dinar FROM inventory')).toEqual([[205000]]);expect(sql('SELECT count(*) FROM xm_v2_freight_allocations')).toEqual([[1]]);expect(queries.some(q=>q.startsWith('update'))).toBe(false);});
 it('blocks direct inventory cost rewrite by inventory identity',async()=>{await expect(rewrite({inventoryId:'i'})).rejects.toMatchObject({code:'CONFLICT'});});
 it('does not release for a different-store, wrong-kind or wrong-source reversal',async()=>{reversal('B');reversal('A','post');reversal('A','reverse','other');await expect(rewrite({purchaseId:'p'})).rejects.toMatchObject({code:'CONFLICT'});});
 it('releases after a real reversal row and executes actual UPDATE without removing history',async()=>{reversal();await rewrite({purchaseId:'p'});expect(sql('SELECT total_cost_dinar FROM inventory')).toEqual([[200001]]);expect(sql('SELECT count(*) FROM xm_v2_freight_documents')).toEqual([[2]]);expect(sql('SELECT count(*) FROM xm_v2_freight_allocations')).toEqual([[1]]);});
 it('another active document keeps protection after the first reversal',async()=>{reversal();sql("INSERT INTO xm_v2_freight_documents VALUES ('d2','A','post',NULL)");sql("INSERT INTO xm_v2_freight_allocations VALUES ('d2','A','p','i')");await expect(rewrite({inventoryId:'i'})).rejects.toMatchObject({code:'CONFLICT'});});
 it('untouched historical rows are not locked',async()=>{await rewrite({purchaseId:'untouched',inventoryId:'untouched'});expect(sql('SELECT total_cost_dinar FROM inventory')).toEqual([[200001]]);});
 it('disabled stores never query undeployed freight tables',async()=>{process.env.XM_V2_DEVELOPMENT_GRANTS='{}';await rewrite({purchaseId:'p'});expect(queries.some(q=>q.includes('freight'))).toBe(false);});
 it('query failure fails closed before update',async()=>{await expect(assertNoActiveFreight({select(){throw Error('schema unavailable');}} as any,'A',{purchaseId:'p'})).rejects.toThrow('schema unavailable');expect(sql('SELECT total_cost_dinar FROM inventory')).toEqual([[205000]]);});
 it('missing source fails closed only for enabled stores',async()=>{await expect(assertNoActiveFreight(tx,'A',{})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});await expect(assertNoActiveFreight(tx,'B',{})).resolves.toBeUndefined();});
 it('production integrations preserve metadata and acquire finance lock before row reads',()=>{const text=(name:string)=>readFileSync(new URL(name,import.meta.url),'utf8');const supplier=text('./supplierRouter.ts');expect(supplier).toContain('if (moneyChanged) await assertNoActiveFreight');expect(text('./v2preturnRouter.ts')).toContain('await assertNoActiveFreight(tx,ctx.user.storeId,{purchaseId:input.purchaseId})');const writer=text('./inventoryCostEdit.ts');expect(writer.indexOf('if (!touchesInventoryCost(data))')).toBeLessThan(writer.indexOf('await assertNoActiveFreight'));expect(writer.indexOf('await lockStoreFinance')).toBeLessThan(writer.indexOf('const [item]'));const router=text('./inventoryRouter.ts');expect(router.match(/touchesInventoryCost\(input.data\) && v2Enabled/g)).toHaveLength(2);});
});
