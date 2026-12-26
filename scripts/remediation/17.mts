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
  process.env.MILON_CUSTOMER_WORKFLOW_ENABLED = '1';process.env.MILON_UNIFIED_PARTIES='read';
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
  const allowed = new Set([...tables, customerGuestSales].map(t => getTableConfig(t).name));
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
    assert.deepEqual(await currentTables(), [], 'Existing table/view: no writes permitted');
    // Recheck the entire namespace before EVERY write; never adopt existing tables.
    const write = async (verb: 'CREATE' | 'INSERT', name: string, sql: string, params: any[] = []) => {
      assert.ok(allowed.has(name));
      assert.deepEqual(await currentTables(), [...owned].sort(), 'Schema changed externally: stop writing');
      assert.ok(verb === 'CREATE' ? !owned.has(name) : owned.has(name));
      assert.ok(sql.startsWith(`${verb === 'CREATE' ? 'CREATE TABLE' : 'INSERT INTO'} ${qid(name)} `));
      await conn.query(sql, params);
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
        if (c.primary) def += ' PRIMARY KEY';
        if (c.isUnique) def += ' UNIQUE';
        return def;
      });
      for (const key of cfg.primaryKeys) fields.push(`PRIMARY KEY (${key.columns.map(c => qid(c.name)).join(',')})`);
      for (const key of cfg.uniqueConstraints) fields.push(`UNIQUE (${key.columns.map(c => qid(c.name)).join(',')})`);
      for(const k of cfg.indexes.filter(x=>x.config.unique))fields.push('UNIQUE ('+k.config.columns.map(c=>qid(c.name)).join(',')+')');await write('CREATE', cfg.name, `CREATE TABLE ${qid(cfg.name)} (${fields.join(',')})`);
    };
    const add = async (table: any, rows: Record<string, any>[]) => {
      const cfg = getTableConfig(table);
      for (const row of rows) {
        const keys = Object.keys(row);
        assert.ok(keys.length > 0 && keys.every(k => table[k] && cfg.columns.includes(table[k])));
        await write('INSERT', cfg.name, `INSERT INTO ${qid(cfg.name)} (${keys.map(k => qid(table[k].name)).join(',')}) VALUES (${keys.map(() => '?').join(',')})`, keys.map(k => row[k]));
      }
    };

    stage='tables';for (const t of tables) await create(t);
    await add(s.stores,['A','B'].map(id=>({id,name:`Lab-${id}`,slug:`lab-${id.toLowerCase()}`,ownerOpenId:'lab-'+id,isActive:true})));
    await add(s.subscriptions,['A','B'].map(id=>({id:'sub'+id,storeId:id,plan:'pro',status:'active',endDate:'2031-01-01'})));
    stage='routes';
    const {randomUUID:key}=await import('node:crypto');
    const {writeFileSync,readFileSync}=await import('node:fs');
    const expected=JSON.parse(readFileSync(new URL('./expected.json',import.meta.url),'utf8'));
    const {pool:actual}=await import('../../server/db.ts');pool=actual;
    const {suppliersListRouter,supplierPurchasesRouter,supplierPaymentsRouter}=await import('../../server/supplierRouter.ts');
    const {salesRouter}=await import('../../server/salesRouter.ts');
    const {returnsRouter}=await import('../../server/returnsRouter.ts');
    const {debtRouter}=await import('../../server/debtRouter.ts');
    const {accountingRouter}=await import('../../server/accountingRouter.ts');
    const {cashRegisterRouter}=await import('../../server/cashRegisterRouter.ts');
    const {deliveryRouter}=await import('../../server/deliveryRouter.ts');
    const {externalMaintenanceRouter}=await import('../../server/maintenanceRouter.ts');
    const {reportsRouter}=await import('../../server/reportsRouter.ts');
    const {customerDirectoryRouter}=await import('../../server/customerDirectoryRouter.ts');
    const {customerViewRouter}=await import('../../server/customerViewRouter.ts');
    const {inventoryRouter}=await import('../../server/inventoryRouter.ts');
    const {maintenanceAnalyticsRouter}=await import('../../server/maintenanceAnalyticsRouter.ts');
    const {businessDate}=await import('../../shared/businessDate.ts');const date=businessDate();
    const ctx=(storeId='A'):any=>({req:{get:()=>undefined},res:{},user:{storeId,role:'store_admin',userId:'lab-'+storeId,name:'Synthetic owner'}});
    const c=ctx(),sup=suppliersListRouter.createCaller(c),pur=supplierPurchasesRouter.createCaller(c),pay=supplierPaymentsRouter.createCaller(c),sale=salesRouter.createCaller(c),ret=returnsRouter.createCaller(c),debt=debtRouter.createCaller(c),acc=accountingRouter.createCaller(c),cash=cashRegisterRouter.createCaller(c),del=deliveryRouter.createCaller(c),maint=externalMaintenanceRouter.createCaller(c),reports=reportsRouter.createCaller(c),directory=customerDirectoryRouter.createCaller(c),view=customerViewRouter.createCaller(c),analytics=maintenanceAnalyticsRouter.createCaller(c);
    const evidence:any={head:'378deefec4bdb2ab742f39faf9a4c55e37e213cf',at:new Date().toISOString(),engine:'MySQL 8 isolated synthetic',date,method:'actual tRPC createCaller; no HTTP; remediation worktree',expected,steps:[],calls:[],reports:{},variants:[],limitations:[]};
    const save=()=>writeFileSync('day.json',JSON.stringify(evidence,null,2));
    const call=async(name:string,fn:()=>Promise<any>)=>{stage=name;try{const value=await fn();evidence.calls.push({name,status:'fulfilled',value});save();return value}catch(e:any){evidence.calls.push({name,status:'rejected',code:e.code,message:e.message});save();throw e}};
    const optional=async(name:string,fn:()=>Promise<any>)=>{try{return await call(name,fn)}catch{return null}};
    const rows=async(sql:string,params:any[]=[])=>{const [r]=await conn.query(sql,params);return r};
    const snapshot=async(label:string)=>{
      stage='snapshot '+label;
      const raw:any={inventory:await rows('SELECT id,product_type,quantity,status,total_cost_dinar,purchase_price_dinar FROM inventory WHERE store_id = ?',['A']),sales:await rows('SELECT id,saleDate,totalPriceDinar,sale_type,status,linked_debt_id,delivery_fee FROM sales WHERE store_id = ?',['A']),items:await rows('SELECT id,sale_id,quantity,returned_quantity,price_dinar,purchase_cost_dinar FROM sale_items WHERE store_id = ?',['A']),returns:await rows('SELECT id,saleId,quantity,refundAmountDinar,status FROM `returns` WHERE store_id = ?',['A']),debts:await rows('SELECT id,total_amount,paid_amount,remaining_amount,status FROM debts WHERE store_id = ?',['A']),suppliers:await rows('SELECT id,balance_iqd,balance_usd FROM suppliers WHERE store_id = ?',['A']),delivery:await rows('SELECT id,pending_balance_dinar,total_deliveries FROM delivery_companies WHERE store_id = ?',['A']),maintenance:await rows('SELECT id,status,parts_cost,labor_cost,charge_amount,payment_method FROM external_maintenance WHERE store_id = ?',['A']),expenses:await rows('SELECT id,category,amount_dinar,payment_method FROM expenses WHERE store_id = ?',['A']),cash:await rows('SELECT id,transaction_type,direction,amount_iqd,reference_type,reference_id FROM cash_register_transactions WHERE store_id = ?',['A']),journals:await rows('SELECT id,entry_type,debit_amount_iqd,credit_amount_iqd,reference_type,reference_id FROM journal_entries WHERE store_id = ?',['A'])};
      const n=(x:any)=>Number(x||0),sum=(r:any[],fn:(x:any)=>number)=>r.reduce((a,x)=>a+fn(x),0);
      const inv=raw.inventory.filter((x:any)=>x.product_type==='phone'&&['in_stock','available'].includes(x.status));
      const posted=raw.sales.filter((x:any)=>x.status==='posted'),postedIds=new Set(posted.map((x:any)=>x.id));
      const refunds=sum(raw.returns.filter((x:any)=>x.status==='completed'),x=>n(x.refundAmountDinar));
      const completed=raw.maintenance.filter((x:any)=>['completed','delivered'].includes(x.status));
      const metrics:any={phones:sum(inv,x=>n(x.quantity)),phone_inventory:sum(inv,x=>n(x.quantity)*n(x.total_cost_dinar)),sales:sum(posted,x=>n(x.totalPriceDinar))-refunds,cogs:sum(raw.items.filter((x:any)=>postedIds.has(x.sale_id)),x=>(n(x.quantity)-n(x.returned_quantity))*n(x.purchase_cost_dinar)),maintenance:sum(completed,x=>n(x.charge_amount)),parts:sum(completed,x=>n(x.parts_cost)),technician:sum(completed,x=>n(x.labor_cost)),expense:sum(raw.expenses.filter((x:any)=>x.category!=='transport'),x=>n(x.amount_dinar)),fee:sum(raw.expenses.filter((x:any)=>x.category==='transport'),x=>n(x.amount_dinar)),cash:sum(raw.cash,x=>(x.direction==='in'?1:-1)*n(x.amount_iqd)),receivable:sum(raw.debts,x=>n(x.remaining_amount)),payable:sum(raw.suppliers,x=>n(x.balance_iqd)),carrier:sum(raw.delivery,x=>n(x.pending_balance_dinar))};
      metrics.net=metrics.sales-metrics.cogs+metrics.maintenance-metrics.parts-metrics.technician-metrics.expense-metrics.fee;
      const exp=expected.day.find((x:any)=>x.step===label),diff=exp?Object.fromEntries(Object.entries(metrics).filter(([k,v])=>exp[k]!==v).map(([k,v])=>[k,{expected:exp[k],actual:v}])):{};
      const entry={label,metrics,expected:exp||null,diff,raw};evidence.steps.push(entry);save();console.log('SNAP',label,JSON.stringify(metrics),'diff',JSON.stringify(diff));return entry;
    };
    await call('cash.openSession zero',()=>cash.openSession({requestId:key(),openingBalanceIQD:0}));
    const supplier=await call('suppliers.create',()=>sup.create({name:'مورد اصطناعي يومي',preferredCurrency:'IQD'}));
    const customer=await call('customerDirectory.create',()=>directory.create({name:'عميل يوم اصطناعي',scope:'sale',requestId:key()}));
    const repairCustomer=await call('customerDirectory.create repair',()=>directory.create({name:'عميل صيانة اصطناعي',scope:'maintenance',requestId:key()}));
    const carrier=await call('delivery.createCompany',()=>del.createCompany({name:'ناقل يوم اصطناعي'}));
    await add(s.inventory,[{id:'opening-part',storeId:'A',productType:'spare_part',name:'قطعة افتتاحية اصطناعية',quantity:3,purchaseCurrency:'IQD',purchasePriceDinar:20000,totalCostDinar:20000,status:'in_stock',itemStatus:'ready',purchaseDate:date}]);
    evidence.opening={cash:0,phone:0,partQuantity:3,partUnitCost:20000,partValue:60000,note:'Only direct business fixture is permitted pre-existing spare stock; actors/stores/subscriptions are synthetic setup'};save();
    evidence.replays=[];
    const twice=async (type:string, input:any, run:(payload:any)=>Promise<any>)=>{
      const one=await run(input),two=await run(input);
      assert.deepEqual(two,one,`unstable ${type} receipt`);evidence.replays.push(type);return one;
    };
    const phones:any[]=[];
    for(let i=0;i<10;i++)phones.push(await call('supplierPurchases.create phone '+i,()=>twice('pur.create',{requestId:key(),supplierId:supplier.id,purchaseDate:date,productType:'phone',name:'هاتف اصطناعي '+i,model:'LabPhone',imei:'9900000000000'+String(i).padStart(2,'0'),quantity:1,purchaseCurrency:'IQD',priceOriginal:200000,salePriceDinar:250000,destination:'inventory',payment:{method:'credit'}},x=>pur.create(x))));
    await snapshot('purchase');
    const pos=inventoryRouter.createCaller(c);
    const listed=await call('POS.search',()=>pos.searchAvailable({query:'LabPhone',productType:'phone'}));
    assert.equal(listed.rows.length,10);assert.equal(listed.nextCursor,null);
    const found=await call('POS.exact',()=>pos.findAvailableExact({code:'990000000000000'}));
    assert.equal(found.id,phones[0].inventoryId);
    assert.equal((await pos.availableByIds({ids:phones.slice(0,2).map(x=>x.inventoryId)})).length,2);
    assert.equal((await inventoryRouter.createCaller(ctx('B')).searchAvailable({query:'LabPhone'})).rows.length,0);
    const base={sellerName:'Synthetic owner',customerName:'عميل نقدي اصطناعي',saleDate:date,paymentMethod:'cash' as const,requestId:key(),guest:true};
    const item=(i:number,priceDinar:number)=>({inventoryId:phones[i].inventoryId,productType:'phone' as const,name:'هاتف اصطناعي '+i,quantity:1,priceDinar});
    const cashInput={...base,saleType:'cash' as const,items:[item(0,250000),item(1,250000)]};
    const cashSale=await call('sales.create cash 2 phones',()=>sale.create(cashInput));
    assert.equal((await sale.create(cashInput)).id,cashSale.id);evidence.replays.push('sales.create');
    assert.equal(await pos.findAvailableExact({code:'990000000000000'}),null);
    assert.equal((await pos.availableByIds({ids:phones.slice(0,2).map(x=>x.inventoryId)})).length,0);
    await snapshot('cash');
    const balance=await call('customerView.balance pre credit',()=>view.balance({id:customer.id}));
    const creditSale=await call('sales.create credit',()=>sale.create({...base,guest:false,requestId:key(),customerName:'عميل يوم اصطناعي',customerProfileId:customer.id,customerBalanceVersion:balance.version,saleType:'credit',items:[item(2,260000)]}));
    const creditDetail=await call('sales.getById credit',()=>sale.getById(creditSale.id));
    await snapshot('credit');
    await call('debts.recordPayment 100000',()=>twice('debt.recordPayment',{requestId:key(),debtId:creditDetail!.linkedDebtId!,customerProfileId:customer.id,amount:100000,paymentDate:date,paymentMethod:'cash'},x=>debt.recordPayment(x)));
    await snapshot('partial');
    const cashDetail=await call('sales.getById cash',()=>sale.getById(cashSale.id));
    await call('returns.create one cash phone full refund',()=>twice('ret.create',{requestId:key(),saleId:cashSale.id,saleItemId:cashDetail!.items[0].id,returnDate:date,quantity:1,refundAmountDinar:250000,reason:'محاكاة إرجاع كامل لجهاز من فاتورة جهازين'},x=>ret.create(x)));
    await snapshot('refund');
    const intake=await call('externalMaintenance.simpleReceive',()=>maint.simpleReceive({clientRequestId:key(),customerProfileId:repairCustomer.id,customerName:'عميل صيانة اصطناعي',deviceModel:'LabRepair',issueDescription:'إصلاح اصطناعي',privacyAcknowledged:true,pricing:{partSource:'inventory',inventoryId:'opening-part',quantity:1,partCharge:20000,laborCharge:55000,actualLaborCost:15000}}));
    const repairId=intake.record.id;
    await call('externalMaintenance.simpleStart',()=>maint.simpleStart({id:repairId}));
    await call('externalMaintenance.simpleComplete',()=>maint.simpleComplete({requestId:key(),id:repairId}));
    await call('externalMaintenance.deliver collect 75000',()=>twice('maint.deliver',{requestId:key(),id:repairId,paymentMethod:'cash'},x=>maint.deliver(x)));
    await call('externalMaintenance.recordTechnicianObligation',()=>maint.recordTechnicianObligation({id:repairId,requestId:key(),technicianKind:'external',beneficiaryId:'LAB-TECH-1',beneficiaryName:'فني مختبر مستقل',costTreatment:'independent',effectiveDate:date}));
    const tech={id:repairId,requestId:key(),amountIqd:15000,paymentMethod:'cash',effectiveDate:date};
    const payment=await call('externalMaintenance.settleTechnician',()=>maint.settleTechnician(tech));
    assert.deepEqual(await maint.settleTechnician(tech),payment);
    assert.equal((await maint.technicianAccount({id:repairId})).outstandingIqd,0);
    await snapshot('repair');
    await call('accounting.expenses.create general 30000',()=>twice('acc.expenses.create',{requestId:key(),category:'other',description:'مصروف يوم اصطناعي',amountDinar:30000,expenseDate:date,paymentMethod:'cash'},x=>acc.expenses.create(x)));
    await snapshot('expense');
    const codSale=await call('sales.create delivery 270000 declared fee 5000',()=>sale.create({...base,requestId:key(),customerName:'عميل توصيل اصطناعي',saleType:'delivery',deliveryCompanyId:carrier.id,deliveryFee:5000,items:[item(3,270000)]}));
    await snapshot('cod');
    const deduct=await call('delivery.recordSettlement explicit noncash deduction only',()=>twice('del.recordSettlement',{requestId:key(),companyId:carrier.id,amountDinar:0,feeDinar:5000,feeReason:'رسم شركة مقتطع بموافقة المتجر',settlementDate:date},x=>del.recordSettlement(x)));
    assert.equal(deduct.cashTransactionId,null);assert.equal(deduct.remainingBalanceDinar,265000);
    await snapshot('fee');
    await call('delivery.recordSettlement actual net 265000',()=>twice('del.recordSettlement',{requestId:key(),companyId:carrier.id,amountDinar:265000,settlementDate:date},x=>del.recordSettlement(x)));
    await snapshot('settle');
    const supplierPayment=await call('supplierPayments.create final 500000',()=>twice('pay.create',{requestId:key(),supplierId:supplier.id,paymentDate:date,paymentCurrency:'IQD',amountOriginal:500000,paymentMethod:'cash'},x=>pay.create(x)));
    await snapshot('supplier');
    const readReports=async(prefix:string)=>{
      const range={startDate:date,endDate:date},period={dateFrom:date,dateTo:date};
      const jobs:any[]=[['customerStatement',()=>acc.statements.customer({customerProfileId:customer.id,...period})],['supplierStatement',()=>acc.statements.supplier({supplierId:supplier.id,...period})],['supplierNativeStatement',()=>pay.accountStatement({supplierId:supplier.id,...period})],['daily',()=>acc.reports.daily({date})],['pnl',()=>acc.profitAndLoss(period)],['cashFlow',()=>acc.cashFlow(period)],['cashDaily',()=>cash.dailySummary({date})],['cashActive',()=>cash.activeSession()],['receivables',()=>acc.receivables()],['salesProfit',()=>sale.profitStats()],['maintenanceProfit',()=>maint.profitStats({month:date.slice(0,7)})],['maintenanceAnalytics',()=>analytics.dashboard(range)],['deliveryStats',()=>del.stats()],['deliveryTransactions',()=>del.listTransactions({companyId:carrier.id})],['stock',()=>reports.stock({...range,productType:'phone'})],['salesReport',()=>reports.sales(range)],['purchasesReport',()=>reports.purchases(range)],['returnsReport',()=>reports.returns(range)],['dailyMoney',()=>acc.reports.dailyMoney({date})],['overview',()=>acc.overview({period:'today'})]];
      jobs.push(['dashboardDecision',()=>acc.decisionToday()],['dashboardPaymentSummary',()=>sale.paymentSummary()],['dashboardPendingBalances',()=>sale.pendingBalances()],['dashboardSales',()=>sale.list({includeSummary:true})],['dashboardInventory',()=>inventoryRouter.createCaller(c).listAvailable()]);
      const result:any={};for(const [name,fn] of jobs)result[name]=await optional(prefix+' '+name,fn);
      evidence.reports[prefix]=result;save();
    };
    await readReports('exact_net_settlement');
    const measured=evidence.reports.exact_net_settlement;
    assert.ok(evidence.calls.every((x:any)=>x.status==='fulfilled'));
    assert.equal(measured.customerStatement.closingBalance,160000);
    assert.equal(measured.supplierStatement.closingBalance,1500000);
    assert.equal(measured.supplierNativeStatement.summary.closingBalanceIQD,1500000);
    assert.equal(measured.supplierNativeStatement.reconciliation.IQD.difference,0);
    const page=await call('supplierPage',()=>acc.statements.supplierPage({supplierId:supplier.id,dateFrom:date,dateTo:date,page:0}));
    assert.deepEqual(page.totalsByCurrency,measured.supplierStatement.totalsByCurrency);
    assert.equal(page.entries.length,11);assert.equal(page.paging.nextPage,null);
    assert.equal(measured.daily.profit.net,185000);assert.equal(measured.overview.profit.net,185000);
    assert.equal(measured.pnl.netProfit,185000);assert.equal(measured.cashFlow.netFlow,145000);
    assert.equal(measured.maintenanceProfit.totalProfit,40000);
    evidence.mainCompleted=true;save();
    for(const step of evidence.steps){assert.ok(step.expected);assert.deepEqual(step.diff,{},step.label)}
    assert.equal(evidence.steps.length,11);
    evidence.closing=await call('cashRegister.closeSession net day counted 145000',()=>cash.closeSession({requestId:key(),closingBalanceIQD:145000,closingBalanceUSD:0,notes:'إغلاق يوم اصطناعي كامل بعد البديل المدعوم؛ قبل المتغيرات'}));
    assert.equal(evidence.closing.expectedIQD,145000);assert.equal(evidence.closing.differenceIQD,0);assert.equal(evidence.closing.differenceUSD,0);
    evidence.closedCashReport=await call('accounting.reports.dailyMoney after main day close',()=>acc.reports.dailyMoney({date}));save();
    stage='isolated last phone setup';
    const b=ctx('B'),other=ctx('B'); other.user.userId='lab-B-second';
    const bCash=cashRegisterRouter.createCaller(b);
    await bCash.openSession({requestId:key(),openingBalanceIQD:0});
    const unit='B-final-unit',imei='990000000000099';
    await add(s.inventory,[{id:unit,storeId:'B',productType:'phone',name:'Race phone',model:'R',imei,quantity:1,purchaseCurrency:'IQD',purchasePriceDinar:200000,totalCostDinar:200000,status:'in_stock',itemStatus:'ready',purchaseDate:date}]);
    const attempt=()=>({...cashInput,requestId:key(),items:[{...item(0,250000),inventoryId:unit,name:'Race phone'}]});
    const bSales=[salesRouter.createCaller(b),salesRouter.createCaller(other)];
    const persisted=async()=>({
      units:await rows('SELECT id,imei,quantity,status,sold_to_sale_id FROM inventory WHERE store_id=?',['B']),
      sales:await rows('SELECT id,status,totalPriceDinar FROM sales WHERE store_id=?',['B']),
      lines:await rows('SELECT sale_id,price_dinar,purchase_cost_dinar,quantity FROM sale_items WHERE store_id=?',['B']),
      cash:await rows('SELECT reference_id,amount_iqd,direction FROM cash_register_transactions WHERE store_id=?',['B']),
      journal:await rows('SELECT reference_id,description,debit_amount_iqd FROM journal_entries WHERE store_id=? AND entry_type=?',['B','sale']),
      movement:await rows('SELECT count(*) n FROM inventory_movements WHERE store_id=?',['B'])
    });
    const initial=await persisted();assert.equal(initial.units.length,1);assert.equal(initial.units[0].imei,imei);
    const getConn=pool.getConnection;
    evidence.injected=[];
    for(const [label,target] of [['stock',/^update `inventory` set/i],['journal',/^insert into `journal_entries`/i]] as const){
      stage='fault '+label; let fault=''; const restore:Array<()=>void>=[];
      pool.getConnection=async()=>{const cn=await getConn.call(pool);const q=cn.query;
        cn.query=async function(...args:any[]){const sql=String(args[0]?.sql??args[0]);
          if(!fault&&target.test(sql)){try{await q.call(cn,'SELECT rem24_injected_missing_field FROM inventory LIMIT 0')}catch(e:any){fault=e.code;throw e}}
          return q.apply(cn,args)};restore.push(()=>{cn.query=q});return cn};
      try{await assert.rejects(bSales[0].create(attempt()))}finally{pool.getConnection=getConn;restore.forEach(f=>f())}
      assert.equal(fault,'ER_BAD_FIELD_ERROR');assert.deepEqual(await persisted(),initial);
      evidence.injected.push({label,fault,unchanged:true});save();
    }
    stage='last unit concurrency';
    const ids:number[]=[];let release!:()=>void;const gate=new Promise<void>(r=>release=r);
    const timer=setTimeout(release,7000);let overlap=false;
    pool.getConnection=async()=>{const cn=await getConn.call(pool);if(ids.length<2){ids.push(cn.threadId);if(ids.length===2){overlap=true;release()}await gate;if(ids.length<2){cn.release();throw Error('No overlap')}}return cn};
    const offers=[attempt(),attempt()];assert.notEqual(offers[0].requestId,offers[1].requestId);
    const race=await Promise.allSettled(bSales.map((api,i)=>api.create(offers[i]))).finally(()=>{pool.getConnection=getConn;clearTimeout(timer)});
    const end=await persisted();evidence.race={ids,overlap,initial,end,outcomes:race.map(r=>r.status==='fulfilled'?{status:r.status,id:r.value.id}:{status:r.status,code:r.reason.code,message:r.reason.message})};save();
    assert.ok(overlap);assert.equal(new Set(ids).size,2);assert.ok(ids.every(x=>Number.isInteger(x)&&x>0));
    assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
    const win=race.findIndex(x=>x.status==='fulfilled'),won=race[win];assert.ok(won.status==='fulfilled');const saleRef=won.value.id;
    assert.equal(end.units.length,1);assert.equal(end.units[0].imei,imei);assert.equal(end.units[0].status,'sold');assert.equal(end.units[0].sold_to_sale_id,saleRef);
    assert.equal(end.sales.length,1);assert.equal(end.sales[0].status,'posted');assert.equal(end.sales[0].id,saleRef);assert.equal(end.sales[0].totalPriceDinar,250000);
    assert.equal(end.lines.length,1);assert.equal(end.lines[0].sale_id,saleRef);assert.equal(end.lines[0].price_dinar,250000);assert.equal(end.lines[0].purchase_cost_dinar,200000);assert.equal(end.lines[0].quantity,1);
    assert.equal(end.cash.length,1);assert.equal(end.cash[0].direction,'in');assert.equal(end.cash[0].reference_id,saleRef);assert.equal(end.cash[0].amount_iqd,250000);
    assert.equal(end.journal.length,1);assert.equal(end.journal[0].reference_id,saleRef);assert.equal(end.journal[0].debit_amount_iqd,250000);assert.match(end.journal[0].description,/\[xm-sale-intent:[\da-f]{64}\]$/);
    assert.equal((await bSales[win].create(offers[win])).id,saleRef);assert.deepEqual(await persisted(),end);
    assert.equal(await inventoryRouter.createCaller(b).findAvailableExact({code:imei}),null);
    evidence.race.verified=true;save();console.log('PASS race and rollback',ids,end.movement);
    stage='XM-06-04 simultaneous IMEI reassignment';
    const serials=['990000000000097','990000000000098'],newSerial='990000000000096';
    await add(s.inventory,serials.map((imei,i)=>({id:'edit-'+i,storeId:'B',productType:'phone',name:'Identity fixture',imei,quantity:1,purchaseCurrency:'IQD',purchasePriceDinar:200000,totalCostDinar:200000,status:'in_stock',itemStatus:'ready',purchaseDate:date})));
    const threads:number[]=[];let go!:()=>void;const barrier=new Promise<void>(r=>go=r);
    const watchdog=setTimeout(go,8000);
    pool.getConnection=async()=>{const cn=await getConn.call(pool);if(threads.length<2){threads.push(cn.threadId);if(threads.length===2)go();await barrier;if(threads.length<2){cn.release();throw Error('IMEI overlap missing')}}return cn};
    const edits=await Promise.allSettled([b,other].map((u,i)=>inventoryRouter.createCaller(u).update({requestId:key(),id:'edit-'+i,data:{imei:newSerial}}))).finally(()=>{pool.getConnection=getConn;clearTimeout(watchdog)});
    const current=await rows('SELECT id,imei,status,quantity FROM inventory WHERE store_id=? AND id IN (?,?) ORDER BY id',['B','edit-0','edit-1']);
    evidence.identity={threads,serials,newSerial,current,outcomes:edits.map(r=>r.status==='fulfilled'?{status:r.status}:{status:r.status,code:r.reason.code,message:r.reason.message})};save();
    assert.equal(new Set(threads).size,2);assert.ok(threads.every(x=>Number.isInteger(x)&&x>0));assert.equal(edits.filter(x=>x.status==='fulfilled').length,1);
    const changed=edits.findIndex(r=>r.status==='fulfilled');assert.equal(current.length,2);assert.equal(current[changed].imei,newSerial);assert.equal(current[1-changed].imei,serials[1-changed]);assert.ok(current.every((x:any)=>x.status==='in_stock'&&x.quantity===1));
    evidence.identity.verified=true;save();
    evidence.finished=true;save(); console.log('PASS exact day 11 checkpoints x 14 measures. No gross alternative.');
  }finally{if(pool)await pool.end();if(conn)await conn.end()}
}
main().then(()=>process.exit(0)).catch((e:any)=>{console.error('FAIL',stage,e?.code,e?.message?.slice(-530),e.cause?.message?.slice(-350),e.stack?.split('\n').slice(-4).join('\n'));process.exit(1)})
