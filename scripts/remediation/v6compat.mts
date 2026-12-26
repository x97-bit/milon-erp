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
 assert.match(folder,/^\/home\/ubuntu\/xm-repair24\/v6\/compat-[a-z0-9_-]{8}$/);
 assert.equal(realpathSync(folder),folder);const dir=statSync(folder);assert.equal(dir.uid,process.getuid!());assert.equal(dir.mode&0o077,0);
 assert.deepEqual(Object.keys(networkInterfaces()),['lo']);
 const marker=JSON.parse(readFileSync(folder+'/scope','utf8'));assert.ok([marker.source,marker.target].includes(dbName));
 assert.notEqual(marker.source,marker.target);assert.equal(marker.pid,Number(readFileSync(folder+'/lab.pid','utf8')));
 const reserve=()=>{const st=statfsSync(folder);assert.ok(st.bavail*st.bsize>8600000,'storage limit');};reserve();
  // The browser lab also has an ephemeral Redis Unix socket inside the same private directory.
  const hints = process.env.V2_MODULE==='finalRetail' ? folder+'/hints.sock' : null;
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
  process.env.MILON_CUSTOMER_WORKFLOW_ENABLED = '1';process.env.MILON_UNIFIED_PARTIES=['party','v5party','v6party','v6verify','finalRead','finalParty'].includes(process.env.V2_MODULE!)?'1':'read';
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
  assert.ok(['source','target','day','v6party','v5party','v5bank','v5stock','v4calendar','ledger','recover','advances','preturn','freight','v6restore','bank','v6faults','v6mixed','v6sale','v6verify','stock','party','finalParty','finalRead','finalRetail','finalFunding','finalPurchase'].includes(moduleName));
  const provisioning=moduleName==='source'||moduleName==='target';
  const conn=await mysql.createConnection({uri:url,timezone:'Z',multipleStatements:false});let pool:any;
  try {
    const rows=async(q:string,params:any[]=[])=>{reserve();return (await conn.query(q,params))[0] as any[];};
    const [r]=await rows('SELECT @@datadir dir, CURRENT_USER() owner, DATABASE() db, VERSION() ver, @@innodb_flush_log_at_trx_commit durable, @@port port');
    assert.equal(r.dir,folder+'/data/');assert.equal(r.db,dbName);assert.equal(r.port,3306);assert.equal(r.owner,username+'@127.0.0.1');assert.equal(r.durable,1);assert.match(r.ver,/^10\.11\..*MariaDB/);
    const grants=(await rows('SHOW GRANTS')).map(x=>String(Object.values(x)[0]));
    const schemaName=dbName.replaceAll('_','\\_');
    const allowVoid=['v6party','finalParty'].includes(moduleName);
    assert.ok(grants.length===(allowVoid?3:2)&&grants.some(x=>x.startsWith('GRANT USAGE ON *.* TO ')&&!x.includes('WITH GRANT OPTION'))&&grants.some(x=>x.startsWith('GRANT SELECT, INSERT, UPDATE, CREATE ON `'+schemaName+'`.* TO ')&&!x.includes('WITH GRANT OPTION')));
    if(allowVoid)assert.ok(grants.some(x=>x.startsWith('GRANT DELETE ON `'+dbName+'`.`inventory` TO ')&&!x.includes('WITH GRANT OPTION')));
    const target=moduleName==='target';assert.equal(target||['v6verify','finalRead'].includes(moduleName)?marker.target:marker.source,dbName);
    const currentTables=async()=> (await rows('SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()')).map(x=>x.n).sort();
    const owned=new Set<string>(await currentTables());if(provisioning||moduleName==='v6restore')assert.equal(owned.size,0);else {assert.equal(owned.size,164);assert.equal((await rows("SELECT name FROM stores WHERE id='v2-lab-marker'"))[0].name,'Synthetic V2 only');}
    const {TABLES_TO_BACKUP}=await import('../../server/scheduledBackup.ts');
    const {platformBackupTables}=await import('../../server/platformBackupGroups.ts');
    const catalog=Object.entries(TABLES_TO_BACKUP).filter(([name])=>!Object.hasOwn(platformBackupTables,name)&&!name.startsWith('renewal_request')&&!name.startsWith('xm_'));
    const allowed=new Set(catalog.map(([k])=>k));const dialect=new MySqlDialect();
    const qid=(k:string)=>{assert.match(k,/^[a-zA-Z_][a-zA-Z0-9_]*$/);return '`'+k+'`';};
    if(moduleName==='ledger')for(const t of [(await import('../../drizzle/rem24inventory.ts')).rem24InventoryLedger,(await import('../../drizzle/v2preturn.ts')).preturnDocuments])allowed.add(getTableConfig(t).name);
    if(moduleName==='advances')allowed.add(getTableConfig((await import('../../drizzle/partyDirectory.ts')).xmPartyLinks).name);
    const storage=provisioning;const compactStats={compressed:0,standard:0};
    const ddl = async (statement:string) => {
      if (!storage) return conn.query(statement);
      assert.match(statement,/^CREATE TABLE /i);
      assert.doesNotMatch(statement,/;|ROW_FORMAT|KEY_BLOCK_SIZE/i);
      // Only the disposable lab changes physical page compression; never
      // shorten an index, remove constraints or change application DDL.
      for (const size of [2,4]) {
        try {
          const result=await conn.query(`${statement} ROW_FORMAT=COMPRESSED KEY_BLOCK_SIZE=${size}`);
          compactStats.compressed++;return result;
        } catch(e:any) {
          if(![1071,1118,1709].includes(e.errno))throw e;
        }
      }
      compactStats.standard++;return conn.query(statement);
    };
    // Recheck the entire namespace before EVERY write; never adopt existing tables.
    const write = async (verb: 'CREATE' | 'INSERT', name: string, sql: string, params: any[] = []) => {
      assert.ok(allowed.has(name));
      assert.deepEqual(await currentTables(), [...owned].sort(), 'Schema changed externally: stop writing');
      assert.ok(verb === 'CREATE' ? !owned.has(name) : owned.has(name));
      assert.ok(sql.startsWith(`${verb === 'CREATE' ? 'CREATE TABLE' : 'INSERT INTO'} ${qid(name)} `));
      if(verb==='CREATE')await ddl(sql);else await conn.query(sql, params);
      if (verb === 'CREATE') owned.add(name);
    };
    const create = async (table: any) => {
      const cfg = getTableConfig(table);
      assert.ok(!cfg.schema && cfg.foreignKeys.length === 0 && cfg.checks.length === 0, 'Unexpected schema constraint');
      const fields = cfg.columns.map((c: any) => {
        let def = `${qid(c.name)} ${c.getSQLType()}${c.notNull ? ' NOT NULL' : ' NULL'}`;
        if (c.default !== undefined) {
          if (c.default !== null && typeof c.default === 'object') {
            const raw = dialect.sqlToQuery(c.default);
            assert.ok(raw.params.length === 0 && /^(?:\(now\(\)\)|now\(\))$/i.test(raw.sql), 'Unsupported SQL default');
            def += ' DEFAULT CURRENT_TIMESTAMP';
          } else def += ' DEFAULT ' + mysql.escape(c.default);
        }
        if(c.autoIncrement)def+=' AUTO_INCREMENT';
        if (c.primary) def += ' PRIMARY KEY';

        return def;
      });
      for(const c of cfg.columns)if(c.isUnique)fields.push(`UNIQUE INDEX ${qid(c.uniqueName)} (${qid(c.name)})`);
      for (const key of cfg.primaryKeys) fields.push(`PRIMARY KEY (${key.columns.map(c => qid(c.name)).join(',')})`);
      for (const key of cfg.uniqueConstraints) fields.push(`UNIQUE (${key.columns.map(c => qid(c.name)).join(',')})`);
      for(const k of cfg.indexes)fields.push((k.config.unique?'UNIQUE ':'')+'INDEX '+qid(k.config.name)+' ('+k.config.columns.map(c=>qid(c.name)).join(',')+')');await write('CREATE', cfg.name, `CREATE TABLE ${qid(cfg.name)} (${fields.join(',')})`);
    };
    const add = async (table: any, rows: Record<string, any>[]) => {
      const cfg = getTableConfig(table);
      for (const row of rows) {
        const keys = Object.keys(row);
        assert.ok(keys.length > 0 && keys.every(k => table[k] && cfg.columns.includes(table[k])));
        await write('INSERT', cfg.name, `INSERT INTO ${qid(cfg.name)} (${keys.map(k => qid(table[k].name)).join(',')}) VALUES (${keys.map(() => '?').join(',')})`, keys.map(k => row[k]));
      }
    };

    if(provisioning){
      for(const [name,t] of catalog){reserve();await create(t);}
      const {readdirSync}=await import('node:fs');const folderSql='deploy/compatibility/';
      const names=readdirSync(folderSql).filter(f=>/^rem24.*[.]sql$|^rem25[a-z]+[.]sql$/.test(f)).sort();assert.equal(names.length,18);
      for(const file of names){const text=readFileSync(folderSql+file,'utf8').replace(/^\s*--.*$/gm,'');
        for(const statement of text.split(';').map(s=>s.trim()).filter(Boolean)){
          assert.match(statement,/^CREATE TABLE IF NOT EXISTS `?xm_\w+`?\s*\(/i);reserve();await ddl(statement);
        }
      }
      const actual=await currentTables();assert.equal(actual.length,164);
      if(!target)await conn.query("INSERT INTO stores (id,name,slug,owner_open_id,is_active) VALUES ('v2-lab-marker','Synthetic V2 only','v2-marker','synthetic',0)");
      console.log('V6DATA '+JSON.stringify({tableCount:actual.length,compactStats}));return;
    }
    if(moduleName==='recover'||moduleName==='v6restore'){
      const dest=process.env.BACKUP_RESTORE_DRILL_DATABASE_URL!;
      assert.match(dest,/^mysql:\/\/ac[a-f0-9]{12}:[a-f0-9]{48}@127\.0\.0\.1:3306\/milon_ac[a-f0-9]{12}_test$/);
      assert.equal(new URL(dest).pathname,'/'+marker.target);assert.equal('milon_'+new URL(dest).username+'_test',marker.target);
      const check=await mysql.createConnection(dest);try {const [id]:any=await check.query('SELECT DATABASE() db, @@datadir dir');assert.equal(id[0].db,marker.target);assert.equal(id[0].dir,folder+'/data/');
        if(moduleName==='v6restore'){
          const [tables]:any=await check.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');assert.equal(tables.length,164);
          const [acl]:any=await check.query('SHOW GRANTS');assert.equal(acl.length,2);assert.ok(acl.some((r:any)=>String(Object.values(r)[0]).startsWith('GRANT SELECT, INSERT, UPDATE, CREATE ON `'+marker.target.replaceAll('_','\\_')+'`.* TO ')));
        }}finally{await check.end();}
    }
    if(moduleName==='v6restore'){
      const report=await (await import('./v2/v6restore.mts')).default();console.log('V6DATA '+JSON.stringify(report));return;
    }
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
