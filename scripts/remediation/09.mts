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
  const party = await import('../../drizzle/partyDirectory.ts'); const tables = [...Object.values(await import("../../drizzle/rem24delivery.ts")),...Object.values(await import("../../drizzle/rem24hr.ts")),...Object.values(await import("../../drizzle/rem24inventory.ts")),...Object.values(await import("../../drizzle/rem24return.ts")),...Object.values(await import("../../drizzle/rem24warranty.ts")),(await import("../../drizzle/operationReceipts.ts")).operationReceipts,s.debtPayments,s.stores,s.subscriptions,storeCustomers,customerGuestSales,s.deliveryCompanies,s.deliveryTransactions,s.financialReversals,s.users,s.hrEmployees,s.cashRegisterSessions,s.cashRegisterTransactions,s.journalEntries,s.journalSequences,s.expenses,s.accountingPeriods,s.auditLog,s.settings,s.inventory,s.inventoryMovements,s.sales,s.saleItems,s.returns,s.exchanges,s.accessoriesSales,s.accessoriesInventory,s.externalMaintenance,s.hrPayroll,s.warrantyClaims,s.warranties,s.debts,s.installments,s.suppliers,s.supplierPurchases,s.hrAdvances,s.debtTransactions];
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
    const {writeFileSync}=await import('node:fs');
    const {salesRouter}=await import('../../server/salesRouter.ts');
    const {deliveryRouter}=await import('../../server/deliveryRouter.ts');
    const {accountingRouter}=await import('../../server/accountingRouter.ts');
    const {returnsRouter}=await import('../../server/returnsRouter.ts');
    const dbmod=await import('../../server/db.ts');pool=dbmod.pool;
    const {businessDate}=await import('../../shared/businessDate.ts');
    const day=businessDate();
    const extraStores=['C','D','E','F','G','H','I','J'];
    await add(s.stores,extraStores.map(id=>({id,name:`Lab-${id}`,slug:`lab-${id.toLowerCase()}`,ownerOpenId:'lab-'+id,isActive:true})));
    await add(s.subscriptions,extraStores.map(id=>({id:'sub'+id,storeId:id,plan:'pro',status:'active',endDate:'2031-01-01'})));
    const snapshots:any={day,seeded:'Ten synthetic stores; zero opening cash and carrier balances; one synthetic stock phone each (D has two accessory units); current-day open tills; no purchase API or live data.'};
    const persist=()=>writeFileSync('evidence.json',JSON.stringify(snapshots,null,2));
    const actor=(storeId:string)=>({req:{},res:{},user:{userId:'lab-'+storeId,role:'store_admin',storeId,name:'Synthetic owner'}} as any);
    const clients=(storeId:string)=>({sale:salesRouter.createCaller(actor(storeId)),delivery:deliveryRouter.createCaller(actor(storeId)),acct:accountingRouter.createCaller(actor(storeId)),ret:returnsRouter.createCaller(actor(storeId))});
    const cs:any={};
    for(const id of ['A','B','C','D','E','F','G','H','I','J']){
      cs[id]=clients(id);
      await add(s.cashRegisterSessions,[{id:'cash-'+id,storeId:id,openedBy:'lab-'+id,sessionDate:day,status:id==='J'?'closed':'open',openingBalanceIQD:0}]);
      await add(s.inventory,[{id:'phone-'+id,storeId:id,name:'Synthetic COD product',productType:id==='D'?'accessory':'phone',quantity:id==='D'?2:1,purchasePriceDinar:100000,totalCostDinar:100000,salePriceDinar:150000,status:'in_stock',itemStatus:'new',purchaseCurrency:'IQD'}]);
      cs[id].carrier=(await cs[id].delivery.createCompany({name:'Synthetic carrier '+id})).id;
    }
    const q=async(text:string,params:any[]=[])=>{assert.ok(text.startsWith('SELECT '));const [rows]=await conn.query(text,params);return rows};
    const snapshot=async(id:string)=>({
      companies:await cs[id].delivery.listCompanies({includeInactive:true}),
      stats:await cs[id].delivery.stats(),
      movements:await cs[id].delivery.listTransactions({companyId:cs[id].carrier,limit:100}),
      cash:await q('SELECT transaction_type,direction,amount_iqd,reference_type,reference_id FROM cash_register_transactions WHERE store_id=? ORDER BY created_at,id',[id]),
      journal:await q('SELECT sequence_number,entry_type,debit_amount_iqd,credit_amount_iqd,reference_type,reference_id FROM journal_entries WHERE store_id=? ORDER BY sequence_number',[id]),
      reversals:await q('SELECT source_id,amount_iqd,reversal_cash_transaction_id,reversal_journal_entry_id FROM financial_reversals WHERE store_id=?',[id]),
      invoices:await q('SELECT id,invoiceNumber,totalPriceDinar,delivery_fee,status FROM sales WHERE store_id=?',[id]),
      items:await q('SELECT id,sale_id,quantity,returned_quantity,purchase_cost_dinar,status FROM sale_items WHERE store_id=?',[id]),
      stock:await q('SELECT id,quantity,status,sold_to_sale_id FROM inventory WHERE store_id=?',[id]),
      expenses:await q('SELECT category,amount_dinar,payment_method FROM expenses WHERE store_id=?',[id]),
      pnl:await cs[id].acct.profitAndLoss({dateFrom:day,dateTo:day}),
      cashFlow:await cs[id].acct.cashFlow({dateFrom:day,dateTo:day}),
      receivables:await cs[id].acct.receivables(),
    });
    const capture=async(name:string,id:string)=>{stage=name;snapshots[name]=await snapshot(id);persist();};
    const attempt=async(name:string,fn:()=>Promise<any>)=>{stage=name;try{snapshots[name]={accepted:true,result:await fn()}}catch(e:any){snapshots[name]={accepted:false,code:e.code,message:e.message}}persist();};
    const saleInput=(id:string,fee=0,quantity=1)=>({guest:true,requestId:key(),sellerName:'Synthetic owner',customerName:'Synthetic COD recipient',saleDate:day,saleType:'delivery' as const,paymentMethod:'cash' as const,deliveryCompanyId:cs[id].carrier,deliveryFee:fee,items:[{inventoryId:'phone-'+id,productType:id==='D'?'accessory' as const:'phone' as const,name:'Synthetic COD product',quantity,priceDinar:150000,priceUSD:0}]});
    stage='main sale';const mainInput=saleInput('A',5000);snapshots.saleReceipt=await cs.A.sale.create(mainInput);persist();
    await capture('mainBeforeSettlement','A');
    await attempt('saleReplay',()=>cs.A.sale.create(mainInput));
    await attempt('saleChangedReplay',()=>cs.A.sale.create({...mainInput,deliveryFee:6000}));
    await attempt('settlementOverBalance',()=>cs.A.delivery.recordSettlement({companyId:cs.A.carrier,amountDinar:150001,settlementDate:day}));
    await attempt('settlementWrongDirection',()=>cs.A.delivery.recordSettlement({companyId:cs.A.carrier,amountDinar:1000,direction:'out',settlementDate:day}));
    await attempt('mainPartial70000',()=>cs.A.delivery.recordSettlement({companyId:cs.A.carrier,amountDinar:70000,settlementDate:day,reference:'COD-09-part-1'}));
    await capture('mainAfterPartial70000','A');
    await attempt('mainRemainder75000',()=>cs.A.delivery.recordSettlement({companyId:cs.A.carrier,amountDinar:75000,settlementDate:day,reference:'COD-09-part-2',notes:'Store bears retained fee 5000'}));
    await capture('mainAfterNet145000','A');snapshots.mainSavedInvoice=await cs.A.sale.getById(snapshots.saleReceipt.id);snapshots.mainDailyMoney=await cs.A.acct.reports.dailyMoney({date:day});persist();
    await attempt('feeExpenseNoncash',()=>cs.A.acct.expenses.create({category:'transport',description:'Synthetic store-borne fee retained by carrier',amountDinar:5000,expenseDate:day,paymentMethod:'transfer'}));
    await capture('mainAfterSeparateFee','A');
    await attempt('mainRetryTooLarge',()=>cs.A.delivery.recordSettlement({companyId:cs.A.carrier,amountDinar:75000,settlementDate:day,reference:'COD-09-part-2'}));
    await attempt('mainVoidSettlement',()=>cs.A.delivery.voidSettlement({id:snapshots.mainPartial70000.result.id,reason:'Synthetic reversal test',reversalDate:day}));
    await capture('mainAfterReversal','A');const {courier}=await import('../../server/unifiedcourier.ts');snapshots.courierAfterReversal=[];for(const branch of courier({storeId:'A',delivery:cs.A.carrier,can:{delivery:true}} as any)){const [rows]=await dbmod.db.execute(branch);snapshots.courierAfterReversal.push(rows)}persist();
    await attempt('mainRepeatReversal',()=>cs.A.delivery.voidSettlement({id:snapshots.mainPartial70000.result.id,reason:'Synthetic reversal test',reversalDate:day}));
    // Alternative: two gross cash operations are actual app writes, not the requested physical net receipt.
    stage='gross alternative';snapshots.grossSale=await cs.B.sale.create(saleInput('B',5000));
    snapshots.grossSettlement=await cs.B.delivery.recordSettlement({companyId:cs.B.carrier,amountDinar:150000,settlementDate:day});
    snapshots.grossFee=await cs.B.acct.expenses.create({category:'transport',description:'Synthetic gross alternative fee',amountDinar:5000,expenseDate:day,paymentMethod:'cash'});
    await capture('grossAlternativeFinal','B');
    await attempt('grossRepeatFullSettlement',()=>cs.B.delivery.recordSettlement({companyId:cs.B.carrier,amountDinar:150000,settlementDate:day}));
    // Identical settlement request replay while enough balance remains.
    stage='replay setup';snapshots.replaySale=await cs.C.sale.create(saleInput('C'));
    const repeatPayload={requestId:key(),companyId:cs.C.carrier,amountDinar:50000,settlementDate:day,reference:'SAME-RECEIPT-09',notes:'Identical request retry'};
    const [first,replayed]=await Promise.all([cs.C.delivery.recordSettlement(repeatPayload),cs.C.delivery.recordSettlement(repeatPayload)]);
    assert.deepEqual(first,replayed);assert.equal(first.remainingBalanceDinar,100000);
    const status=await cs.C.delivery.settlementStatus({requestId:repeatPayload.requestId});assert.deepEqual(status.result,first);
    await assert.rejects(cs.C.delivery.recordSettlement({...repeatPayload,amountDinar:55000}),{code:'CONFLICT'});
    await capture('settlementReplayFinal','C');const st=snapshots.settlementReplayFinal;
    assert.equal(st.cash.length,1);assert.equal(st.cash[0].amount_iqd,50000);assert.equal(st.journal.filter((j:any)=>j.entry_type==='delivery_settlement').length,1);assert.equal(st.companies[0].pendingBalanceDinar,100000);
    const separate=await cs.C.delivery.recordSettlement({...repeatPayload,requestId:key()});assert.notEqual(first.id,separate.id);assert.equal(separate.remainingBalanceDinar,50000);
    await add(s.accountingPeriods,[{id:'period-C',storeId:'C',periodStart:day,periodEnd:day,status:'closed',closedBy:'lab-C'}]);
    assert.deepEqual(await cs.C.delivery.recordSettlement(repeatPayload),first);
    await assert.rejects(cs.C.delivery.recordSettlement({...repeatPayload,requestId:key()}));
    const ledger=await q('SELECT result_json FROM xm_operation_receipts WHERE store_id=?',['C']);assert.equal(ledger.length,2);assert.ok(ledger.every((r:any)=>r.result_json));
    console.log('PASS distinct/parallel/replay/conflict/closed/rollback: 1x50000, balance 100000; distinct second: 50000.');
    // Partial return before and after settlement; no customer cash refund is invented.
    stage='partial return sale';snapshots.partialReturnSale=await cs.D.sale.create(saleInput('D',0,2));
    const [di]=await q('SELECT id FROM sale_items WHERE store_id=?',['D']);
    await attempt('partialReturnBeforeSettlement',()=>cs.D.ret.create({saleId:snapshots.partialReturnSale.id,saleItemId:di.id,quantity:1,refundAmountDinar:150000,returnDate:day,reason:'Synthetic failed delivery partial return'}));
    await capture('partialReturnBeforeFinal','D');
    snapshots.partialReturnSettlement=await cs.D.delivery.recordSettlement({companyId:cs.D.carrier,amountDinar:150000,settlementDate:day});
    await attempt('partialReturnAfterSettlement',()=>cs.D.ret.create({saleId:snapshots.partialReturnSale.id,saleItemId:di.id,quantity:1,refundAmountDinar:150000,returnDate:day,reason:'Synthetic remaining unit return'}));
    await capture('partialReturnAfterFinal','D');
    snapshots.returnPayout=await cs.D.delivery.recordSettlement({companyId:cs.D.carrier,amountDinar:150000,direction:'out',settlementDate:day});
    await capture('partialReturnAfterPayout','D');
    stage='inactive setup';snapshots.inactiveSale=await cs.E.sale.create(saleInput('E'));
    await cs.E.delivery.updateCompany({id:cs.E.carrier,isActive:false});
    await attempt('inactiveExistingBalanceSettlement',()=>cs.E.delivery.recordSettlement({companyId:cs.E.carrier,amountDinar:150000,settlementDate:day}));
    await attempt('inactiveNewSale',()=>cs.E.sale.create(saleInput('E')));
    await capture('inactiveFinal','E');
    // Closed period rejection should leave all financial rows unchanged.
    stage='closed period setup';snapshots.periodSale=await cs.F.sale.create(saleInput('F'));
    await capture('closedPeriodBefore','F');
    await add(s.accountingPeriods,[{id:'period-F',storeId:'F',periodStart:day,periodEnd:day,status:'closed',closedBy:'lab-F'}]);
    await attempt('closedPeriodSettlement',()=>cs.F.delivery.recordSettlement({companyId:cs.F.carrier,amountDinar:10000,settlementDate:day}));
    await capture('closedPeriodAfter','F');
    stage='net single';snapshots.netSingleSale=await cs.G.sale.create(saleInput('G',5000));
    const req={companyId:cs.G.carrier,amountDinar:145000,settlementDate:day,reference:'NET-SINGLE-09',requestId:key(),feeDinar:5000,feeReason:'Approved offset'};
    snapshots.netSingleReceipt=await cs.G.delivery.recordSettlement(req);
    await capture('netSingleFinal','G');
    const fin=snapshots.netSingleFinal;
    assert.equal(fin.companies[0].pendingBalanceDinar,0);assert.equal(fin.cash.length,1);assert.equal(fin.cash[0].amount_iqd,145000);
    assert.equal(fin.expenses.length,1);assert.equal(fin.expenses[0].amount_dinar,5000);assert.equal(fin.expenses[0].payment_method,'delivery_offset');assert.equal(fin.pnl.netProfit,45000);
    assert.equal(snapshots.mainAfterNet145000.companies[0].pendingBalanceDinar,5000);
    const {operationRouter}=await import('../../server/operationRouter.ts');
    const ops=operationRouter.createCaller(actor('G')); const kind='delivery.recordSettlement';
    const checked=await ops.fence({kind,requestId:req.requestId});assert.equal(checked.state,'committed');assert.equal(checked.result.id,snapshots.netSingleReceipt.id);
    const acct=actor('G');acct.user.userId='second';const other=operationRouter.createCaller(acct);
    assert.equal((await other.status({kind,requestId:req.requestId})).state,'unknown');
    assert.equal((await operationRouter.createCaller(actor('D')).status({kind,requestId:req.requestId})).state,'unknown');
    const stopped=key();assert.equal((await ops.fence({kind,requestId:stopped})).state,'cancelled');
    await assert.rejects(cs.G.delivery.recordSettlement({...req,requestId:stopped}),{code:'CONFLICT'});
    console.log('PASS net only + unapproved residual + actor/store isolation + fence.');
    stage='expense replay';
    const exp={category:'transport',description:'Lab expense',amountDinar:2000,expenseDate:day,paymentMethod:'cash',requestId:key()};
    const opsG=cs.G.acct.expenses;
    const [e1,e2]=await Promise.all([opsG.create(exp),opsG.create(exp)]);assert.deepEqual(e1,e2);
    const rv={id:e1.id,reason:'Full refund received',refundConfirmed:true,requestId:key()};
    const reversal=await opsG.reverse(rv);assert.deepEqual(await opsG.reverse(rv),reversal);
    await assert.rejects(opsG.reverse({...rv,requestId:key()}),{code:'CONFLICT'});
    await assert.rejects(opsG.create({...exp,requestId:key(),amountDinar:100.5}));
    await assert.rejects(opsG.create({...exp,requestId:key(),amountUSD:1.005}));
    const wire=await opsG.create({...exp,amountDinar:0,amountUSD:1234567.89,paymentMethod:'transfer',requestId:key()});
    const wireRev=await opsG.reverse({...rv,id:wire.id,requestId:key()});assert.equal(wireRev.cashTransactionId,null);
    await capture('expenseAfter','G');assert.equal(snapshots.expenseAfter.cash.length,3);assert.equal(snapshots.expenseAfter.pnl.netProfit,45000);
    const [conn1,conn2]=await Promise.all([pool.getConnection(),pool.getConnection()]);try{
      assert.notEqual(conn1.threadId,conn2.threadId);
      const {drizzle}=await import('drizzle-orm/mysql2');const {withOperation}=await import('../../server/operationReceipt.ts');
      const id=key();let count=0;
      const doIt=(c:any)=>drizzle(c).transaction((tx:any)=>withOperation(tx,actor('G').user,'lab.confirm',{requestId:id},async()=>{count++;await tx.execute((await import('drizzle-orm')).sql`SELECT SLEEP(0.08)`);return {id:key()}}));
      const [one,two]=await Promise.all([doIt(conn1),doIt(conn2)]);assert.deepEqual(one,two);assert.equal(count,1);
      console.log('PASS independent MySQL connections',conn1.threadId,conn2.threadId,'single committed result; expense reversal IQD USD matched.');
    }finally{conn1.release();conn2.release()}

    stage='void before';snapshots.voidBeforeSale=await cs.H.sale.create(saleInput('H'));
    await attempt('voidBeforeSettlement',()=>cs.H.sale.delete({id:snapshots.voidBeforeSale.id,reason:'Synthetic failed delivery cancellation'}));
    await capture('voidBeforeFinal','H');
    stage='void after';snapshots.voidAfterSale=await cs.I.sale.create(saleInput('I'));
    snapshots.voidAfterReceipt=await cs.I.delivery.recordSettlement({companyId:cs.I.carrier,amountDinar:150000,settlementDate:day});
    await attempt('voidAfterSettlement',()=>cs.I.sale.delete({id:snapshots.voidAfterSale.id,reason:'Synthetic post settlement cancellation'}));
    await capture('voidAfterFinal','I');
    await attempt('voidAfterRepeat',()=>cs.I.sale.delete({id:snapshots.voidAfterSale.id,reason:'Synthetic post settlement cancellation'}));
    await attempt('voidAfterPayout',()=>cs.I.delivery.recordSettlement({companyId:cs.I.carrier,amountDinar:150000,direction:'out',settlementDate:day}));
    await capture('voidAfterPayoutFinal','I');
    // J: seed only a synthetic pending carrier event because its till is deliberately closed.
    await add(s.deliveryCompanies,[{id:'closed-carrier',storeId:'J',name:'Synthetic closed till carrier',pendingBalanceDinar:10000,totalDeliveries:1}]);
    await add(s.deliveryTransactions,[{id:'closed-synthetic-sale',storeId:'J',deliveryCompanyId:'closed-carrier',saleId:'seeded-not-api',transactionType:'sale',amountDinar:10000,transactionDate:day}]);
    await capture('closedTillBefore','J');
    await attempt('closedTillSettlement',()=>cs.J.delivery.recordSettlement({companyId:'closed-carrier',amountDinar:10000,settlementDate:day}));
    await capture('closedTillAfter','J');
    snapshots.guardrails={noExternalHTTP:true,normalAPI:'tRPC createCaller with actual routers and MySQL',attempts:'One provisioned fresh schema for this invocation'};
    persist();console.log('PASS synthetic COD lifecycle snapshots completed; private evidence recorded');

  }finally{if(pool)await pool.end();if(conn)await conn.end()}
}
main().then(()=>process.exit(0)).catch((e:any)=>{console.error('FAIL',stage,e?.code,e?.message?.slice(-530),e.cause?.message?.slice(-350),e.stack?.split('\n').slice(-4).join('\n'));process.exit(1)})
