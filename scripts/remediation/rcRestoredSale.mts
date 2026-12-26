import assert from 'node:assert/strict';
import {readFileSync,readlinkSync,realpathSync,statSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import mysql from 'mysql2/promise';

// Only the newly created private target is supplied. Source credentials are not inherited.
async function run(){
  const root=process.env.XM_DISPOSABLE_LAB!,url=process.env.DATABASE_URL!;
  assert.equal(process.env.NODE_ENV,'test');assert.deepEqual(Object.keys(networkInterfaces()),['lo']);
  assert.match(root,/^\/home\/ubuntu\/xm-repair24\/rc25\/db-[a-z0-9_-]{8}$/);assert.equal(realpathSync(root),root);
  assert.equal(statSync(root).mode&0o077,0);assert.equal(statSync(root).uid,process.getuid!());
  const scope=JSON.parse(readFileSync(root+'/scope','utf8'));
  assert.notEqual(scope.hostNet,scope.labNet);assert.equal(scope.labNet,readlinkSync('/proc/self/ns/net'));
  assert.match(url,/^mysql:\/\/ac[a-f0-9]{12}:[a-f0-9]{48}@127\.0\.0\.1:3306\/milon_ac[a-f0-9]{12}_test$/);
  const dest=new URL(url);assert.equal(scope.target,'milon_'+dest.username+'_test');assert.equal(dest.pathname,'/'+scope.target);assert.notEqual(scope.target,scope.source);
  assert.equal(process.env.REDIS_URL,root+'/hints.sock');assert.ok(statSync(root+'/hints.sock').isSocket());
  const sql=await mysql.createConnection({uri:url,timezone:'Z'});
  try{
    const read=async(query:string,params:any[]=[])=>((await sql.query(query,params))[0] as any[]);
    const [r]=await read('SELECT @@datadir dir, @@server_uuid uuid, DATABASE() dest, CURRENT_USER() owner, @@innodb_flush_log_at_trx_commit durable');
    assert.equal(r.dir,root+'/data/');assert.equal(r.uuid,scope.uuid);assert.equal(r.dest,scope.target);assert.equal(r.owner,dest.username+'@127.0.0.1');assert.equal(r.durable,1);
    const {offer,saleId,userId,storeId,inventoryId}=JSON.parse(readFileSync(root+'/winner.json','utf8'));
    assert.match(storeId,/^b[a-f0-9]{8}$/);assert.ok(['lab-'+storeId,storeId+'-second'].includes(userId));assert.equal(offer.items[0].inventoryId,inventoryId);
    const [sale]=await read('SELECT id FROM sales WHERE id=? AND store_id=?',[saleId,storeId]);assert.equal(sale.id,saleId);
    const [item]=await read('SELECT sold_to_sale_id owner,status FROM inventory WHERE id=? AND store_id=?',[inventoryId,storeId]);assert.equal(item.owner,saleId);assert.equal(item.status,'sold');
    Object.assign(process.env,{MILON_CUSTOMER_DIRECTORY_ENABLED:'1',MILON_CUSTOMER_WORKFLOW_ENABLED:'1',MILON_UNIFIED_PARTIES:'1',XM_V2_DEVELOPMENT_GRANTS:JSON.stringify({[storeId]:['stock']})});
    const {salesRouter}=await import('../../server/salesRouter.ts'),{pool}=await import('../../server/db.ts');
    try{
      const api=salesRouter.createCaller({user:{storeId,userId,name:'Synthetic owner',role:'store_admin'},req:{get:()=>undefined},res:{}} as any);
      const replay=await api.create(offer);assert.equal(replay.id,saleId);
      console.log('RESTORED_SALE '+JSON.stringify({target:scope.target,storeId,saleId,inventoryId,sameReceipt:true,sameSerializedOwner:true}));
    }finally{await pool.end();}
  }finally{await sql.end()}
}
run().then(()=>process.exit(0)).catch(e=>{console.error('Restored replay failed',e.code,e.message?.slice(0,220));process.exit(1)});
