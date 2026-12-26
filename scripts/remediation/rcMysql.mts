import assert from 'node:assert/strict';
import net from 'node:net';
import { readFileSync,statSync,realpathSync,statfsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
async function main(){
 const url=process.env.DATABASE_URL??'';
 assert.equal(process.env.NODE_ENV,'test');
 assert.match(url,/^mysql:\/\/ac[a-f0-9]{12}:[a-f0-9]{48}@127\.0\.0\.1:3306\/milon_ac[a-f0-9]{12}_test$/);
 const parsed=new URL(url),dbName=parsed.pathname.slice(1),username=parsed.username,port=3306;
 assert.equal(dbName,`milon_${username}_test`);assert.equal(dbName,process.env.DB_NAME);
 const folder=process.env.XM_DISPOSABLE_LAB!;
 assert.match(folder,/^\/home\/ubuntu\/xm-repair24\/rc25\/db-[a-z0-9_-]{8}$/);
 assert.equal(realpathSync(folder),folder);const dir=statSync(folder);assert.equal(dir.uid,process.getuid!());assert.equal(dir.mode&0o077,0);
 assert.deepEqual(Object.keys(networkInterfaces()),['lo']);
 const marker=JSON.parse(readFileSync(folder+'/scope','utf8'));assert.ok([marker.source,marker.target].includes(dbName));
 assert.notEqual(marker.source,marker.target);assert.equal(marker.pid,Number(readFileSync(folder+'/lab.pid','utf8')));
 const reserve=()=>{const st=statfsSync(folder);assert.ok(st.bavail*st.bsize>540000000,'storage limit');};reserve();
  // The browser lab also has an ephemeral Redis Unix socket inside the same private directory.
  const hints = process.env.REDIS_URL===folder+'/hints.sock' ? folder+'/hints.sock' : null;
  if(hints){assert.equal(realpathSync(hints),hints);assert.ok(statSync(hints).isSocket());assert.equal(statSync(hints).uid,dir.uid);}
  // No other TCP or local sockets are accepted.
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args: any[]) {
    const first = Array.isArray(args[0]) ? args[0] : args;
    const opt = typeof first[0] === 'object' && first[0] !== null
      ? first[0] : { port: first[0], host: first[1] };
    assert.ok((hints && opt.path===hints && !opt.fd && !opt.socketPath) || !opt.path && !opt.socketPath && !opt.fd && opt.host === '127.0.0.1'
      && Number(opt.port) === port, 'Non-lab socket blocked');
    return (connect as any).apply(this, args);
  } as any;
  globalThis.fetch = (async () => { throw new Error('HTTP disabled in probe'); }) as typeof fetch;
  process.env.NODE_ENV = 'test';
  process.env.MILON_CUSTOMER_DIRECTORY_ENABLED = '1';
  process.env.MILON_CUSTOMER_DIRECTORY_DEGRADED = '0';
  process.env.MILON_CUSTOMER_WORKFLOW_ENABLED = '1';process.env.MILON_UNIFIED_PARTIES=['rcLedger','rcRefund','rcStock','party','v5party','v6party','v6verify','finalRead','finalParty'].includes(process.env.V2_MODULE!)?'1':'read';
  process.env.PLATFORM_OWNER_ACCESS_ENABLED = '0';
  process.env.PLATFORM_DELEGATION_ENABLED = '0';
  process.env.PLATFORM_ACCOUNT_GUARDS_ENABLED = '0';
  process.env.REDIS_URL = hints || 'redis://127.0.0.1:1';
  delete process.env.BUILT_IN_FORGE_API_URL;
  delete process.env.BUILT_IN_FORGE_API_KEY;
  const { default: Redis } = await import('ioredis');
  const offline = async () => { throw new Error('Redis disabled by local probe'); };
  if(!hints) (Redis.prototype as any).connect = offline;
  if(!hints) (Redis.prototype as any).ping = offline;

  const { default: mysql } = await import('mysql2/promise');
  const { getTableConfig, MySqlDialect } = await import('drizzle-orm/mysql-core');
  const s = await import('../../drizzle/schema.ts');
  const { storeCustomers } = await import('../../drizzle/customerDirectorySchema.ts');
  const { customerGuestSales } = await import('../../drizzle/customerGuests.ts');
  const moduleName=process.env.V2_MODULE!,seed=process.env.V2_SEED!;
  assert.match(seed,/^[a-f0-9]{8}$/);
  assert.ok(['rcRefund','rcLedger','rcStock','rcRoots','day','recover','v6party','v5stock','v5bank','v6faults','v6mixed','v6sale','finalFunding','finalPurchase','finalRetail','finalParty','ledger','bank','advances','freight','stock','preturn','v4calendar','rcRestore','rcBusiness'].includes(moduleName));
  const conn=await mysql.createConnection({uri:url,timezone:'Z',multipleStatements:false});let pool:any;
  try {
    const rows=async(q:string,params:any[]=[])=>{reserve();return (await conn.query(q,params))[0] as any[];};
    const [r]=await rows('SELECT @@datadir dir, CURRENT_USER() owner, DATABASE() db, VERSION() ver, @@innodb_flush_log_at_trx_commit durable, @@port port, @@server_uuid uuid');
    assert.equal(r.dir,folder+'/data/');assert.equal(r.db,dbName);assert.equal(r.port,3306);assert.equal(r.owner,username+'@127.0.0.1');assert.equal(r.durable,1);assert.ok(r.ver.startsWith('8.0.46'));assert.equal(r.uuid,marker.uuid);assert.equal(marker.source,dbName);
    const features=moduleName.startsWith('rc')?['ledger','bank','preturn','freight','advances','party','stock']:['bank','ledger','advances','preturn','freight','stock','v4calendar'].includes(moduleName)?[moduleName==='v4calendar'?'advances':moduleName]:[];
    process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({['a'+seed]:features,['b'+seed]:features});
    const qid=(k:string)=>{assert.match(k,/^[a-zA-Z_][a-zA-Z0-9_]*$/);return '`'+k+'`';};
    const write=async(verb:string,name:string,statement:string,params:any[])=>{assert.equal(verb,'INSERT');assert.ok(statement.startsWith('INSERT INTO '+qid(name)));return conn.query(statement,params)};
    const add = async (table: any, rows: Record<string, any>[]) => {
      const cfg = getTableConfig(table);
      for (const row of rows) {
        const keys = Object.keys(row);
        assert.ok(keys.length > 0 && keys.every(k => table[k] && cfg.columns.includes(table[k])));
        await write('INSERT', cfg.name, `INSERT INTO ${qid(cfg.name)} (${keys.map(k => qid(table[k].name)).join(',')}) VALUES (${keys.map(() => '?').join(',')})`, keys.map(k => row[k]));
      }
    };

    const storeA='a'+seed,storeB='b'+seed;
    assert.deepEqual((await conn.query('SELECT id FROM stores WHERE id IN (?,?)',[storeA,storeB]))[0],[]);
    if(!['v6verify','finalRead'].includes(moduleName))await add(s.stores,[storeA,storeB].map(id=>({id,name:`Lab-${id}`,slug:`lab-${id.toLowerCase()}`,ownerOpenId:'lab-'+id,isActive:true})));
    if(!['v6verify','finalRead'].includes(moduleName))await add(s.subscriptions,[storeA,storeB].map(id=>({id:'sub'+id,storeId:id,plan:'pro',status:'active',endDate:'2031-01-01'})));
    // Authenticated synthetic actors must be recoverable. Party fixtures seed A themselves.
    const actors=['party','v5party','v6party','finalParty'].includes(moduleName)?[storeB]:[storeA,storeB];
    if(!['v6verify','finalRead'].includes(moduleName))await add(s.users,actors.map(id=>({storeId:id,openId:'lab-'+id,name:'Synthetic owner',role:'store_admin',isActive:false})));

    const {randomUUID:key}=await import('node:crypto');
    const {pool:actual}=await import('../../server/db.ts');pool=actual;
    const {businessDate}=await import('../../shared/businessDate.ts');const date=businessDate();
    const ctx=(storeId=storeA):any=>({req:{get:()=>undefined},res:{},user:{storeId,role:'store_admin',userId:'lab-'+storeId,name:'Synthetic owner'}});
    const run=(await import(`./v2/${moduleName}.mts`)).default;
    const result=await run({sealForSeparateServer:moduleName==='recover'&&!!process.env.XM_V6_HANDOVER,s,ctx,storeA,storeB,conn,pool,add,rows,date,key});assert.notEqual(result,undefined);
    await new Promise<void>((resolve,reject)=>process.stdout.write('V6DATA '+JSON.stringify(result)+'\n',e=>e?reject(e):resolve()));
  }finally{if(pool)await pool.end();await conn.end();}
}
main().then(()=>process.exit(0)).catch(e=>{console.error('LAB_FAILED',e.code,e.cause?.code,e.cause?.cause?.code,String(e.cause?.cause?.sqlMessage??e.cause?.sqlMessage??e.sqlMessage??e.message).slice(0,290),(e.stack??'').split('\n').filter((s:string)=>s.includes(' at ')).slice(0,8).join('\n'));process.exit(1)});
