import assert from 'node:assert/strict';
import net from 'node:net';

let stage = 'configuration';
async function main() {
  const [engine, ...extra] = process.argv.slice(2);
  assert.ok((engine === 'm') && extra.length === 0, 'Use m');
  const url = process.env.DATABASE_URL ?? '';
  const pattern = /^mysql:\/\/ac[a-f0-9]{12}:[a-f0-9]{48}@127\.0\.0\.1:3306\/milon_ac[a-f0-9]{12}_test$/;
  assert.ok(pattern.test(url), 'Unsafe DATABASE_URL rejected'); // Never print URL.
  const parsed = new URL(url), port = 3306;
  const dbName = parsed.pathname.slice(1), username = parsed.username;
  assert.ok(Number(parsed.port) === port, 'Engine/port mismatch');
  assert.ok(dbName === `milon_${username}_test` && process.env.DB_NAME === dbName, 'DB_NAME mismatch');
  assert.ok(process.env.NODE_ENV === 'test', 'Do not run in production mode');

  // Install before importing application code: no sockets except this loopback DB.
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args: any[]) {
    const first = Array.isArray(args[0]) ? args[0] : args;
    const opt = typeof first[0] === 'object' && first[0] !== null
      ? first[0] : { port: first[0], host: first[1] };
    assert.ok(!opt.path && !opt.socketPath && !opt.fd && opt.host === '127.0.0.1'
      && Number(opt.port) === port, 'Non-lab socket blocked');
    return (connect as any).apply(this, args);
  } as any;
  globalThis.fetch = (async () => { throw new Error('HTTP disabled in probe'); }) as typeof fetch;
  process.env.NODE_ENV = 'test';
  process.env.MILON_CUSTOMER_DIRECTORY_ENABLED = '1';
  process.env.MILON_CUSTOMER_DIRECTORY_DEGRADED = '0';
  process.env.MILON_CUSTOMER_WORKFLOW_ENABLED = '1';process.env.MILON_UNIFIED_PARTIES=process.env.V2_MODULE==='party'?'1':'read';
  process.env.PLATFORM_OWNER_ACCESS_ENABLED = '0';
  process.env.PLATFORM_DELEGATION_ENABLED = '0';
  process.env.PLATFORM_ACCOUNT_GUARDS_ENABLED = '0';
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  delete process.env.BUILT_IN_FORGE_API_URL;
  delete process.env.BUILT_IN_FORGE_API_KEY;
  const { default: Redis } = await import('ioredis');
  const offline = async () => { throw new Error('Redis disabled by local probe'); };
  (Redis.prototype as any).connect = offline;
  (Redis.prototype as any).ping = offline;

  const { default: mysql } = await import('mysql2/promise');
  const { getTableConfig, MySqlDialect } = await import('drizzle-orm/mysql-core');
  const s = await import('../../drizzle/schema.ts');
  const { storeCustomers } = await import('../../drizzle/customerDirectorySchema.ts');
  const { customerGuestSales } = await import('../../drizzle/customerGuests.ts');
  const party = await import('../../drizzle/partyDirectory.ts'); const tables = [...Object.values(await import("../../drizzle/rem24opening.ts")),...Object.values(await import("../../drizzle/rem24delivery.ts")),...Object.values(await import("../../drizzle/rem24hr.ts")),...Object.values(await import("../../drizzle/rem24inventory.ts")),...Object.values(await import("../../drizzle/rem24party.ts")),...Object.values(await import("../../drizzle/rem24return.ts")),...Object.values(await import("../../drizzle/rem24warranty.ts")),(await import("../../drizzle/operationReceipts.ts")).operationReceipts,s.stores,s.subscriptions,s.debts,s.debtTransactions,s.debtPayments,s.accountingPeriods,s.auditLog,s.suppliers,s.supplierPurchases,s.supplierPayments,s.deliveryCompanies,s.deliveryTransactions,s.financialReversals,s.users,s.cashRegisterSessions,s.cashRegisterTransactions,s.journalEntries,s.journalSequences,s.expenses,s.hrEmployees,s.hrPayroll,s.hrAdvances,s.sales,s.saleItems,s.returns,s.exchanges,s.installments,s.installmentPayments,s.installmentTransactions,s.externalMaintenance,s.externalMaintenanceParts,s.externalMaintenancePhotos,s.maintenanceReceivableLocks,s.maintenanceEvents,s.maintenancePartRequests,s.maintenanceEstimates,s.maintenanceEstimateItems,s.maintenanceDiagnoses,s.maintenanceQaInspections,s.maintenance,s.inventory,s.inventoryMovements,s.userPermissions,s.settings,s.loyaltySettings,s.loyaltyCustomers,s.pointsTransactions,s.warranties,s.warrantyClaims,s.accessoriesSales,s.accessoriesInventory,s.purchasePaymentTerms,s.customerPurchases,s.inventoryManualBatches,s.inventoryManualEntries,s.inventoryManualAudit,s.inventoryImeiLocks,s.storeNotifications,s.notificationPreferences,storeCustomers,customerGuestSales,party.xmParties,party.xmPartyLinks,party.xmPartyEvents,party.xmPartyPrefs,party.xmPartyDocs,(await import('../../drizzle/customerContractLinks.ts')).customerContractLinks];
  const extraTables=[s.raffles,s.wheelPrizes,s.spinLog,s.hrAdvanceInstallments,s.hrAttendance,s.hrDepartments,s.hrHolidays,s.hrLeaveApplications,s.hrLeaveBalances,s.hrLeaveTypes,s.hrNotifications,s.hrRewardsPenalties,s.hrShiftDays,s.hrShifts,s.storeMembers,s.maintenanceParts,s.dailyFinancialSummary,s.exchangeRateHistory,s.attendanceCheckoutCorrections,s.attendanceFullDayApprovals,s.attendancePunches,s.attendanceSettings,s.accessoriesCategories,s.productCategories,s.trash];
  tables.push(...extraTables);
  const allowed = new Set([...tables, customerGuestSales].map(t => getTableConfig(t).name));
  if (process.env.V2_MODULE==='ledger') allowed.add(getTableConfig((await import('../../drizzle/v2preturn.ts')).preturnDocuments).name);
  const owned = new Set<string>();
  const qid = (v: string) => { assert.ok(/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(v), 'Unsafe identifier'); return '`' + v + '`'; };
  const dialect = new MySqlDialect();
  const reads: string[] = [];
  let pool: any;
  let conn: any;
  const deadline = setTimeout(() => { console.error('FAIL timeout; leave DB untouched, use a new DB'); process.exit(1); }, 90000);
  deadline.unref();
  try {
    stage = 'connect/identity';
    conn = await mysql.createConnection({ host: '127.0.0.1', port, user: username,
      password: parsed.password, database: dbName, timezone: 'Z', multipleStatements: false,
      connectTimeout: 5000, enableKeepAlive: false });
    const [identity] = await conn.query('SELECT DATABASE() AS db, CURRENT_USER() AS principal, USER() AS login, VERSION() AS version');
    assert.ok(identity.length === 1 && identity[0].db === dbName
      && identity[0].principal.split('@')[0] === username && identity[0].login.split('@')[0] === username,
      'Unexpected database/account');
    assert.ok(/tidb/i.test(identity[0].version) === (engine === 't'), 'Wrong server engine');
    const account = identity[0].principal.split('@');
    assert.ok(account.length === 2, 'Unsupported account identity');
    const grantee = `'${account[0]}'@'${account[1]}'`;
    stage = 'privileges/empty-schema';
    const [globalGrants] = await conn.query('SELECT PRIVILEGE_TYPE, IS_GRANTABLE FROM information_schema.USER_PRIVILEGES WHERE GRANTEE = ?', [grantee]);
    assert.ok(globalGrants.every((r: any) => r.PRIVILEGE_TYPE === 'USAGE' && r.IS_GRANTABLE === 'NO'), 'Global privileges forbidden');
    const [schemaGrants] = await conn.query('SELECT TABLE_SCHEMA, PRIVILEGE_TYPE, IS_GRANTABLE FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE = ?', [grantee]);
    const schemaName = (v: string) => v.replace(/\\_/g, '_');
    const literalGrantPattern = dbName.replace(/_/g, '\\_');
    assert.ok(schemaGrants.length === 4 && schemaGrants.every((r: any) => schemaName(r.TABLE_SCHEMA) === dbName
      && ['CREATE', 'INSERT', 'SELECT', 'UPDATE'].includes(r.PRIVILEGE_TYPE) && r.IS_GRANTABLE === 'NO')
      && new Set(schemaGrants.map((r: any) => r.PRIVILEGE_TYPE)).size === 4, 'Require exactly four direct schema grants');
    const [tableGrants] = await conn.query('SELECT TABLE_SCHEMA FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE = ?', [grantee]);
    assert.ok(tableGrants.length === 0, 'Separate table grants forbidden');
    const [columnGrants] = await conn.query('SELECT TABLE_SCHEMA FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE = ?', [grantee]);
    assert.ok(columnGrants.length === 0, 'Column grants forbidden');
    const [grants] = await conn.query('SHOW GRANTS'); // Own grants only; never print them.
    assert.ok(grants.length >= 1 && grants.every((r: any) => {
      const line = Object.values(r)[0];
      if (typeof line !== 'string') return false;
      const match = /^GRANT ([A-Z, ]+) ON (\*\.\*|`([^`]+)`\.\*) TO (?:`[^`]+`@`[^`]+`|'[^']+'@'[^']+')$/.exec(line);
      if (!match) return false; // Roles, proxy, grant option, restrictions: fail closed.
      return match[2] === '*.*' ? match[1] === 'USAGE' : match[3] === literalGrantPattern
        && match[1].split(/,\s*/).sort().join(',') === 'CREATE,INSERT,SELECT,UPDATE';
    }), 'Non-direct or unexpected grants forbidden');
    const currentTables = async (): Promise<string[]> => {
      const [rows] = await conn.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?', [dbName]);
      return rows.map((r: any) => r.TABLE_NAME).sort();
    };
    const moduleName=process.env.V2_MODULE!,seed=process.env.V2_SEED!;
    assert.match(moduleName,/^[a-z][a-z0-9]{0,20}$/);assert.match(seed,/^[a-f0-9]{8}$/);
    const initial=moduleName==='init';
    const provisioning=['source','target','reapply'].includes(moduleName);
    if(provisioning){
      for (const name of await currentTables()) owned.add(name);
      if(moduleName==='target')assert.equal(owned.size,0,'Only a brand new destination may be provisioned');
      if(owned.size && moduleName!=='target'){
        assert.equal((await conn.query("SELECT name FROM stores WHERE id='v2-lab-marker'"))[0][0]?.name,'Synthetic V2 only');
      }
    } else if(initial)assert.deepEqual(await currentTables(),[]);
    else {
      const [m]=await conn.query('SELECT id,name FROM stores WHERE id=?',['v2-lab-marker']);
      assert.deepEqual(m,[{id:'v2-lab-marker',name:'Synthetic V2 only'}]);
      for(const k of await currentTables())owned.add(k);
    }
    // V4 storage profile for newly allocated local synthetic schemas only. No global settings,
    // no existing table changes. Never change any type, key, constraint or migration file.
    const storage = process.env.XM_V4_COMPACT_LAB === 'new-local-innodb' && provisioning;
    const compactStats={compressed:0,standard:0};
    const ddl = async (statement:string) => {
      if (!storage) return conn.query(statement);
      assert.match(statement,/^CREATE TABLE /i);
      assert.doesNotMatch(statement,/;|ROW_FORMAT|KEY_BLOCK_SIZE/i);
      try {
        const result=await conn.query(`${statement} ROW_FORMAT=COMPRESSED KEY_BLOCK_SIZE=4`);
        compactStats.compressed++;return result;
      } catch(e:any) {
        if(![1071,1118,1709].includes(e.errno))throw e;
        compactStats.standard++;return conn.query(statement);
      }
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
      const {TABLES_TO_BACKUP}=await import('../../server/scheduledBackup.ts');
      const {platformBackupTables}=await import('../../server/platformBackupGroups.ts');
      const {readdirSync,readFileSync}=await import('node:fs');
      const {createHash}=await import('node:crypto');
      const {readPhysicalSchema,expectedSchema,compareSchema,compareSchemaCompatibility}=await import('../../server/schemaCompleteness.ts');
      const target=moduleName==='target';
      const catalog=Object.entries(TABLES_TO_BACKUP).filter(([name])=>!Object.hasOwn(platformBackupTables,name)&&!name.startsWith('renewal_request')&&!name.startsWith('xm_'));
      for(const [name,t] of catalog){
        allowed.add(name);
        if(!owned.has(name))await create(t);
      }
      if(!target&&moduleName==='source'&&!(await conn.query('SELECT id FROM stores LIMIT 1'))[0].length){
        await add(s.stores,[{id:'v2-lab-marker',name:'Synthetic V2 only',slug:'v2-marker',ownerOpenId:'synthetic',isActive:false}]);
        await add(s.inventory,[{id:'snapshot-pre-v2',storeId:'v2-lab-marker',productType:'phone',name:'Pre-upgrade',imei:'998877665544332',quantity:1,purchaseCurrency:'IQD',purchasePriceDinar:210000,totalCostDinar:210000,status:'in_stock',itemStatus:'ready',purchaseDate:'2024-01-23'}]);
      }
      const history=async()=>JSON.stringify((await conn.query('SELECT * FROM inventory ORDER BY id'))[0]);
      const previous=await history();
      const folder='deploy/compatibility/';const names=readdirSync(folder).filter(f=>/^rem24.*[.]sql$/.test(f)).sort();assert.equal(names.length,10);
      const more=readdirSync(folder).filter(f=>/^rem25[a-z]+[.]sql$/.test(f)).sort();
      assert.deepEqual(more,['advances','bank','freight','ledger','party','preturn','purchase','stock'].map(x=>'rem25'+x+'.sql'));
      names.push(...more);
      const observations=[];
      for(const count of [4,10,10,18,18]){
        for(const file of names.slice(0,count)){
          const text=readFileSync(folder+file,'utf8').replace(/^\s*--.*$/gm,'');
          for(const sql of text.split(';').map(s=>s.trim()).filter(Boolean)){
            assert.match(sql,/^CREATE TABLE IF NOT EXISTS `?xm_\w+`?\s*\(/i);await ddl(sql);
          }
        }
        const physical=await readPhysicalSchema(conn);
        assert.equal(await history(),previous);
        observations.push({count,tables:physical.tables?.length,hash:createHash('sha256').update(JSON.stringify([physical.columns,physical.indexes].map(group=>group.map(x=>JSON.stringify(x)).sort()))).digest('hex')});
      }
      assert.equal(observations[1].hash,observations[2].hash);
      assert.equal(observations[3].hash,observations[4].hash);
      if(target)for(const table of await currentTables())assert.equal((await conn.query('SELECT 1 FROM '+qid(table)+' LIMIT 1'))[0].length,0);
      const physical=await readPhysicalSchema(conn);const check=compareSchemaCompatibility(expectedSchema().filter(x=>physical.tables!.some(y=>y.table===x.name)),physical);
      console.log('V2RESULT '+JSON.stringify({moduleName,observations,storageProfile:storage?'isolated-compressed':'default',compactStats,preRows:JSON.parse(previous).length,preserved:true,check,gap:compareSchema(expectedSchema().filter(x=>physical.tables!.some(y=>y.table===x.name)),physical)}));return;
    }
    if(initial){
      stage='schema';for(const table of tables)await create(table);
      await add(s.stores,[{id:'v2-lab-marker',name:'Synthetic V2 only',slug:'v2-marker',ownerOpenId:'synthetic',isActive:false}]);
      console.log('Prepared isolated tables',owned.size);return;
    }
    for(const t of extraTables)if(!owned.has(getTableConfig(t).name))await create(t);
    const storeA='a'+seed,storeB='b'+seed;
    assert.deepEqual((await conn.query('SELECT id FROM stores WHERE id IN (?,?)',[storeA,storeB]))[0],[]);
    await add(s.stores,[storeA,storeB].map(id=>({id,name:`Lab-${id}`,slug:`lab-${id.toLowerCase()}`,ownerOpenId:'lab-'+id,isActive:true})));
    await add(s.subscriptions,[storeA,storeB].map(id=>({id:'sub'+id,storeId:id,plan:'pro',status:'active',endDate:'2031-01-01'})));
    // Authenticated synthetic actors must be recoverable. Party fixtures seed A themselves.
    const actors=['party','v5party'].includes(moduleName)?[storeB]:[storeA,storeB];
    await add(s.users,actors.map(id=>({storeId:id,openId:'lab-'+id,name:'Synthetic owner',role:'store_admin',isActive:false})));
    stage=moduleName;
    const {randomUUID:key}=await import('node:crypto');
    const {pool:actual}=await import('../../server/db.ts');pool=actual;
    const {businessDate}=await import('../../shared/businessDate.ts');const date=businessDate();
    const ctx=(storeId=storeA):any=>({req:{get:()=>undefined},res:{},user:{storeId,role:'store_admin',userId:'lab-'+storeId,name:'Synthetic owner'}});
    const rows=async(sql:string,params:any[]=[])=>{const [r]=await conn.query(sql,params);return r};
    const run=(await import(`./v2/${moduleName}.mts`)).default;
    const result=await run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key});
    assert.notEqual(result,undefined);
    await new Promise<void>((resolve,reject)=>process.stdout.write('V2RESULT '+JSON.stringify({moduleName,date,storeA,storeB,observer:conn.threadId,result})+'\n',error=>error?reject(error):resolve()));
  }finally{if(pool)await pool.end();if(conn)await conn.end()}
}
main().then(()=>process.exit(0)).catch((e:any)=>{console.error('FAIL',stage,e?.code,e?.message?.slice(-530),e.cause?.message?.slice(-350),e.stack?.split('\n').slice(-4).join('\n'));process.exit(1)})
