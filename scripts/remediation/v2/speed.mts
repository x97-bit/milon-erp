import assert from 'node:assert/strict';

export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any) {
  const {MySqlDialect}=await import('drizzle-orm/mysql-core');
  const {createHash}=await import('node:crypto');
  const {inventoryRouter}=await import('../../../server/inventoryRouter.ts');
  const {accountingRouter}=await import('../../../server/accountingRouter.ts');
  const {reportsRouter,STOCK_ITEMS_LIMIT}=await import('../../../server/reportsRouter.ts');
  const {buildSupplierStatement}=await import('../../../server/supplierStatement.ts');
  const {buildCustomerStatement}=await import('../../../server/customerStatement.ts');
  const {buildPosInventorySearchSql}=await import('../../../server/posInventorySearch.ts');
  const {buildSupplierStatementPageQueries}=await import('../../../server/supplierStatementPerformance.ts');
  const {buildCustomerStatementPageQueries}=await import('../../../server/customerStatementPerformance.ts');
  const {collectCompleteReport,verifyCompleteReport}=await import('../../../client/src/utils/reportsCompleteExport.ts');
  const {buildPurchasesDocument,buildReturnsDocument,buildStockDocument}=await import('../../../client/src/utils/reportsHubDocuments.ts');
  const {buildReportSheets,buildReportPdfHtml,renderReportPdfPages}=await import('../../../client/src/utils/reportsHubExports.ts');
  const {default:ExcelJS}=await import('exceljs');
  const {storeCustomers}=await import('../../../drizzle/customerDirectorySchema.ts');
  const dialect=new MySqlDialect(),id=(suffix:string)=>`${storeA}-${suffix}`;
  const stamp=(day:string)=>new Date(day+'T09:00:00Z');
  const dayFor=(i:number,recent:number)=>i>=recent?'2026-12-15':`202${i%6}-01-15`;
  const supplierId=id('supplier'),customerId=id('customer');
  const inv=inventoryRouter.createCaller(ctx(storeA)),acc=accountingRouter.createCaller(ctx(storeA)),reports=reportsRouter.createCaller(ctx(storeA));
  const evidence:any={method:'Actual isolated MySQL 8; actual tRPC createCaller; no HTTP; bounded synthetic rows; measured mysql2 query/execute calls including transaction control',date,measurements:[],plans:{},parity:{},exports:[],limitations:[]};
  let historical=0;
  const historyAdd=async(table:any,data:any[])=>{historical+=data.length;assert.ok(historical<=2000);await add(table,data)};
  await add(s.suppliers,[{id:supplierId,storeId:storeA,name:id('Synthetic supplier'),preferredCurrency:'IQD'}]);
  await add(storeCustomers,[{id:customerId,storeId:storeA,name:id('Synthetic customer'),nameKey:id('synthetic customer'),publicCode:id('C'),requestKeyHash:'1'.repeat(64),payloadHash:'2'.repeat(64)}]);
  const stock=Array.from({length:1600},(_,i)=>({id:id('inv'+String(i).padStart(4,'0')),storeId:storeA,productType:i===0?'accessory':'phone',name:`هاتف Phone ${String(i).padStart(4,'0')}`,model:'LabPhone',imei:i===0?null:`9911${String(i).padStart(11,'0')}`,barcode:`${storeA}-BAR-${i}`,sku:`${storeA}-SKU-${i}`,quantity:i===0?5:1,reservedQuantity:i===0?2:i===1?1:0,purchaseCurrency:'IQD',purchasePriceDinar:800,totalCostDinar:800,salePriceDinar:1000,status:'in_stock',itemStatus:'ready',purchaseDate:'2020-01-01',createdAt:stamp('2020-01-01'),...(i===3?{purchaseId:id('pur0000')}:{})}));
  await add(s.inventory,stock);
  await add(s.inventory,[{...stock[1599],id:id('b-inv'),storeId:storeB},{...stock[4],id:id('b-unique'),storeId:storeB,imei:'991199999999999',name:'Other store only'}]);
  await add(s.maintenance,[{id:id('maintenance'),storeId:storeA,inventoryId:stock[2].id,purchaseId:id('pur0000'),maintenanceDate:date,status:'pending'}]);
  const purchases=Array.from({length:1040},(_,i)=>{const d=dayFor(i,590);return {id:id('pur'+String(i).padStart(4,'0')),storeId:storeA,supplierId,purchaseDate:d,productType:'accessory',name:`شراء عربي ${i}`,quantity:1,purchaseCurrency:i%2?'USD':'IQD',priceOriginal:i%2?'1.25':'1000',priceUSD:i%2?'1.25':'0',priceIQD:1000,createdAt:stamp(d)}});
  const payments=[{id:id('advance'),storeId:storeA,supplierId,paymentDate:'2019-12-31',paymentCurrency:'IQD',amountOriginal:'5000',reference:'advance',createdAt:stamp('2019-12-31')},{id:id('usd-advance'),storeId:storeA,supplierId,paymentDate:'2019-12-31',paymentCurrency:'USD',amountOriginal:'10.25',createdAt:stamp('2019-12-31')},{id:id('pay-recent'),storeId:storeA,supplierId,paymentDate:'2026-12-20',paymentCurrency:'IQD',amountOriginal:'4000',createdAt:stamp('2026-12-20')},{id:id('pay-usd'),storeId:storeA,supplierId,paymentDate:'2026-12-20',paymentCurrency:'USD',amountOriginal:'25',createdAt:stamp('2026-12-20')},{id:id('pay-future'),storeId:storeA,supplierId,paymentDate:'2027-01-05',paymentCurrency:'IQD',amountOriginal:'2000',createdAt:stamp('2027-01-05')},{id:id('b-pay'),storeId:storeB,supplierId,paymentDate:'2026-12-20',paymentCurrency:'IQD',amountOriginal:'999999',createdAt:stamp('2026-12-20')}];
  await historyAdd(s.supplierPurchases,purchases);await historyAdd(s.supplierPayments,payments);
  const reversal={id:id('reversal'),storeId:storeA,sourceType:'supplier_payment',sourceId:payments[0].id,reversalDate:'2027-01-01',reason:'Later reversal',reversedBy:id('admin'),amountIQD:5000,createdAt:stamp('2027-01-01')};
  await historyAdd(s.financialReversals,[reversal]);
  const correction={id:id('correction'),purchaseId:purchases[0].id,supplierId,storeId:storeA,effectiveDate:'2026-12-21',currency:'IQD',reason:'Dated correction fixture',sequence:1,delta:300,before:{priceOriginal:1000,priceIQD:1000,priceUSD:0},after:{priceOriginal:1300,priceIQD:1300,priceUSD:0},inventoryPolicy:'remaining_stock_only',historicalSaleCostRecalculated:false,createdAt:stamp('2026-12-21')};
  await historyAdd(s.auditLog,[{id:correction.id,storeId:storeA,action:'supplier_purchase_financial_correction',resource:'supplier_purchases',resourceId:correction.purchaseId,details:JSON.stringify({...correction,version:2}),createdAt:correction.createdAt}]);
  const debtHistory=Array.from({length:140},(_,i)=>{const d=dayFor(i,110);return {id:id('dh'+String(i).padStart(4,'0')),debtId:id('debt-'+(i%2)),type:'purchase',amount:i%2?'1.25':'1000',description:'حركة دين',transactionDate:d,createdAt:stamp(d)}});
  const debtCollections=[{id:id('dp-before'),debtId:id('debt-0'),amount:'5000',paymentDate:'2019-12-31',createdAt:stamp('2019-12-31')},{id:id('dp-recent'),debtId:id('debt-1'),amount:'10.25',paymentDate:'2026-12-20',createdAt:stamp('2026-12-20')},{id:id('dp-after'),debtId:id('debt-0'),amount:'-2000',paymentDate:'2027-01-01',createdAt:stamp('2027-01-01')}];
  const debts=[{id:id('debt-0'),storeId:storeA,customerName:id('Synthetic customer'),customerProfileId:customerId,currency:'IQD',totalAmount:'70000',paidAmount:'3000',remainingAmount:'67000'},{id:id('debt-1'),storeId:storeA,customerName:id('Synthetic customer'),customerProfileId:customerId,currency:'USD',totalAmount:'87.50',paidAmount:'10.25',remainingAmount:'77.25'}];
  await historyAdd(s.debts,debts);await historyAdd(s.debtTransactions,debtHistory);await historyAdd(s.debtPayments,debtCollections);
  const saleId=id('sale'),lineId=id('line');
  await historyAdd(s.sales,[{id:saleId,storeId:storeA,sellerName:id('seller'),customerName:id('buyer'),invoiceNumber:id('INV-A'),saleDate:'2026-12-01',totalPriceDinar:780000,subtotalDinar:780000,status:'posted'},{id:id('b-sale'),storeId:storeB,sellerName:id('b-seller'),customerName:id('b-buyer'),invoiceNumber:id('INV-B'),saleDate:'2026-12-01',totalPriceDinar:999999,status:'posted'}]);
  await historyAdd(s.saleItems,[{id:lineId,storeId:storeA,saleId,inventoryId:id('sold-source'),name:'جهاز مرتجع عربي',quantity:780,priceDinar:1000,purchaseCostDinar:800,returnedQuantity:780},{id:id('line-old'),storeId:storeA,saleId,inventoryId:id('exchange-source'),name:'Old exchange item',quantity:1,priceDinar:1000,purchaseCostDinar:800},{id:id('line-new'),storeId:storeA,saleId,inventoryId:id('exchange-new'),name:'New exchange item',quantity:1,priceDinar:1000,purchaseCostDinar:800}]);
  const returns=Array.from({length:780},(_,i)=>({id:id('ret'+String(i).padStart(4,'0')),storeId:storeA,saleId,saleItemId:lineId,returnDate:'2026-12-22',quantity:1,refundAmountDinar:1000,status:'completed',reason:`مرتجع عربي ${i}`,createdAt:stamp('2026-12-22')}));
  await historyAdd(s.returns,returns);
  await historyAdd(s.exchanges,[{id:id('exchange'),storeId:storeA,saleId,originalItemId:id('line-old'),newItemId:id('line-new'),exchangeDate:'2026-12-23',priceDifferenceDinar:0,status:'completed'}]);
  evidence.fixture={inventory:1602,historicalRows:historical,purchases:1040,returns:780,customerMovements:140,years:'2019-2027',noExistingBusinessRows:true};
  console.log('speed fixtures ready',JSON.stringify(evidence.fixture));
  let active:any=null;
  const restore:Array<()=>void>=[],wrapped=new WeakSet<object>();
  const observe=(cn:any)=>{if(wrapped.has(cn))return;wrapped.add(cn);for(const method of ['query','execute']){const original=cn[method];if(typeof original!=='function')continue;cn[method]=function(...args:any[]){const m=active,text=String(args[0]?.sql??args[0]);if(m){m.databaseQueries++;if(/^\s*(?:select|with)\b/i.test(text))m.selectQueries++;else m.controlQueries++;}const result=original.apply(this,args);if(result&&typeof result.then==='function')return result.then((v:any)=>{if(m&&Array.isArray(v?.[0])){m.databaseRowsLoaded+=v[0].length;m.maxRowsOneQuery=Math.max(m.maxRowsOneQuery,v[0].length);}return v});return result};restore.push(()=>{cn[method]=original})}};
  observe(pool);const originalGet=pool.getConnection;
  pool.getConnection=async function(...args:any[]){const cn=await originalGet.apply(this,args);observe(cn);return cn};restore.push(()=>{pool.getConnection=originalGet});
  const measure=async(label:string,fn:()=>Promise<any>,outputRows:(r:any)=>number=()=>0)=>{assert.equal(active,null);const before=process.memoryUsage();const m:any={label,databaseQueries:0,selectQueries:0,controlQueries:0,databaseRowsLoaded:0,maxRowsOneQuery:0};let peak={...before};const sample=setInterval(()=>{const v=process.memoryUsage();for(const k of ['rss','heapUsed','external','arrayBuffers'])peak[k as keyof NodeJS.MemoryUsage]=Math.max(peak[k as keyof NodeJS.MemoryUsage],v[k as keyof NodeJS.MemoryUsage])},5);active=m;const started=performance.now();try{const result=await fn();m.elapsedMs=Number((performance.now()-started).toFixed(3));m.outputRows=outputRows(result);m.responseBytes=Buffer.byteLength(JSON.stringify(result) ?? 'null');const after=process.memoryUsage();for(const k of ['rss','heapUsed','external','arrayBuffers']){m[k+'BeforeBytes']=before[k as keyof NodeJS.MemoryUsage];m[k+'AfterBytes']=after[k as keyof NodeJS.MemoryUsage];m[k+'SampledPeakBytes']=Math.max(peak[k as keyof NodeJS.MemoryUsage],after[k as keyof NodeJS.MemoryUsage]);}evidence.measurements.push(m);console.log('speed measure',JSON.stringify(m));return result}finally{active=null;clearInterval(sample)}};
  try {
    const range={dateFrom:'2026-12-01',dateTo:'2026-12-31'},reportRange={startDate:'2026-12-01',endDate:'2026-12-31'};
    const legacyStock=await measure('inventory.listAvailable legacy full load',()=>inv.listAvailable(),r=>r.length);
    const first=await measure('POS.searchAvailable Arabic first page',()=>inv.searchAvailable({query:'هاتف',productType:'phone'}),r=>r.rows.length);
    assert.equal(first.rows.length,50);assert.ok(first.nextCursor);assert.ok(first.rows.every((r:any)=>![stock[1].id,stock[2].id,stock[3].id].includes(r.id)));
    const second=await measure('POS.searchAvailable next page',()=>inv.searchAvailable({query:'هاتف',productType:'phone',cursor:first.nextCursor}),r=>r.rows.length);
    assert.equal(second.rows.length,50);assert.equal(new Set([...first.rows,...second.rows].map((r:any)=>r.id)).size,100);
    const target=stock.at(-1)!;
    const exact=await measure('POS.findAvailableExact last IMEI',()=>inv.findAvailableExact({code:target.imei!}),r=>r?1:0);assert.equal(exact.id,target.id);
    const persian=target.imei!.replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
    assert.equal((await inv.findAvailableExact({code:persian})).id,target.id);
    assert.equal((await inv.findAvailableExact({code:target.barcode})).id,target.id);
    const english=await inv.searchAvailable({query:'Phone 1599'});assert.equal(english.rows[0].id,target.id);
    const partial=await inv.searchAvailable({query:'',productType:'accessory'});assert.equal(partial.rows[0].reservedQuantity,2);assert.equal(partial.rows[0].quantity,5);
    assert.equal(await inv.findAvailableExact({code:stock[1].imei!}),null);assert.equal(await inv.findAvailableExact({code:stock[2].imei!}),null);assert.equal(await inv.findAvailableExact({code:stock[3].imei!}),null);
    assert.equal((await inventoryRouter.createCaller(ctx(storeB)).findAvailableExact({code:target.imei!})).id,id('b-inv'));
    const restored=await measure('POS.availableByIds off-page cart recovery',()=>inv.availableByIds({ids:[first.rows[0].id,target.id,stock[1].id,stock[2].id]}),r=>r.length);
    assert.deepEqual(new Set(restored.map((r:any)=>r.id)),new Set([first.rows[0].id,target.id]));
    evidence.parity.pos={lastProduct:true,arEnSearch:true,asciiAndPersianImei:true,barcode:true,partialReservation:true,maintenanceExcluded:true,twoStores:true,cartRestoredOutsidePage:true,legacyRows:legacyStock.length};
    const supplierInput={supplierId,...range,page:0};
    const reference=buildSupplierStatement({purchases,payments:payments.filter(x=>x.storeId===storeA),reversals:[{payment:payments[0],reversal}],corrections:[correction],...range});
    const legacy=await measure('supplier complete selected period without historical row materialization',()=>acc.statements.supplier({supplierId,...range}),r=>r.entries.length);
    assert.deepEqual(legacy.totalsByCurrency,reference.totalsByCurrency);
    assert.deepEqual(legacy.entries,reference.entries);
    assert.ok(evidence.measurements.at(-1).maxRowsOneQuery<=201);
    const all:any[]=[];let next:any=0;
    while(next!==null){const current=next;const page=await measure('supplierPage '+current,()=>acc.statements.supplierPage({...supplierInput,page:current}),r=>r.entries.length);assert.deepEqual(page.totalsByCurrency,reference.totalsByCurrency);assert.deepEqual(page.entries,reference.entries.slice(current*200,(current+1)*200));assert.ok(page.entries.length<=200);assert.equal(page.paging.incomplete,false);const measurement=evidence.measurements.at(-1);assert.ok(measurement.maxRowsOneQuery<=201);assert.ok(measurement.databaseRowsLoaded<=210);all.push(...page.entries);next=page.paging.nextPage;assert.ok(all.length<=1000)}
    assert.deepEqual(all,reference.entries);assert.equal(reference.currentBalance-reference.closingBalance,3000);
    await assert.rejects(accountingRouter.createCaller(ctx(storeB)).statements.supplierPage(supplierInput),(e:any)=>e.code==='NOT_FOUND');
    evidence.parity.supplier={allPages:true,entries:all.length,totalsByCurrency:reference.totalsByCurrency,earlyAdvance:true,laterReversal:true,datedCorrection:true,twoCurrencies:true,twoStores:true};
    const customerReference=buildCustomerStatement({debts,installments:[],debtHistory,debtCollections:debtCollections.map(payment=>({payment,debt:debts.find(d=>d.id===payment.debtId)})),installmentHistory:[],installmentCollections:[],...range});
    const customer=await measure('customer recent month complete period without historical row materialization',()=>acc.statements.customer({customerProfileId:customerId,...range}),r=>r.entries.length);
    assert.deepEqual(customer.totalsByCurrency,customerReference.totalsByCurrency);assert.deepEqual(customer.entries,customerReference.entries);assert.deepEqual(customer.warnings,customerReference.warnings);
    const customerCompleteMeasurement=evidence.measurements.at(-1);assert.equal(customerCompleteMeasurement.selectQueries,6);assert.ok(customerCompleteMeasurement.databaseRowsLoaded<=customer.entries.length+10);assert.ok(customerCompleteMeasurement.maxRowsOneQuery<=201);
    const customerPages:any[]=[];next=0;
    while(next!==null){const current=next;const page=await measure('customerPage recent '+current,()=>acc.statements.customer({customerProfileId:customerId,...range,page:current}),r=>r.entries.length);const measurement=evidence.measurements.at(-1);assert.equal(measurement.selectQueries,6);assert.ok(measurement.maxRowsOneQuery<=201);assert.ok(measurement.databaseRowsLoaded<=page.entries.length+11);assert.deepEqual(page.totalsByCurrency,customerReference.totalsByCurrency);assert.deepEqual(page.warnings,customerReference.warnings);assert.equal(page.auditStatus,customerReference.auditStatus);assert.deepEqual(page.entries,customerReference.entries.slice(current*200,(current+1)*200));assert.equal(page.paging.incomplete,false);for(const currency of ['IQD','USD']){const own=customerReference.entries.filter((r:any)=>r.currency===currency);assert.equal(page.periodTotalsByCurrency[currency].increases,own.reduce((n:number,r:any)=>n+Math.round(r.debit*100),0)/100);assert.equal(page.periodTotalsByCurrency[currency].decreases,own.reduce((n:number,r:any)=>n+Math.round(r.credit*100),0)/100);assert.equal(page.periodTotalsByCurrency[currency].entryCount,own.length)}customerPages.push(...page.entries);next=page.paging.nextPage;assert.ok(customerPages.length<=1000)}
    assert.deepEqual(customerPages,customerReference.entries);
    await assert.rejects(accountingRouter.createCaller(ctx(storeB)).statements.customer({customerProfileId:customerId,...range,page:0}),(e:any)=>e.code==='NOT_FOUND');
    evidence.parity.customer={entries:customer.entries.length,totalsByCurrency:customer.totalsByCurrency,warningsPreserved:true,auditPreserved:true,allPages:true,stillLoadsHistory:false,queryCounts:customerCompleteMeasurement.selectQueries,loadedRows:customerCompleteMeasurement.databaseRowsLoaded,syntheticHistoryRows:debtHistory.length,twoStores:true};
    for(const [name,builder,sourceKey,expected] of [['purchases',buildPurchasesDocument,'rows',1040],['returns',buildReturnsDocument,'returns',780],['stock',buildStockDocument,'items',1600]] as any[]) {
      const scope=name==='stock'?{...reportRange,productType:'all'}:name==='purchases'?{}:reportRange;
      const fetch=(input:any)=>(reports as any)[name](input);
      const screen=await measure(name+' screen',()=>fetch(scope),r=>r[sourceKey].length);
      const complete=await measure(name+' complete export',()=>collectCompleteReport(scope,fetch),r=>r[sourceKey].length);
      assert.equal(complete[sourceKey].length,expected);assert.equal(new Set(complete[sourceKey].map((r:any)=>r.id)).size,expected);assert.equal(complete.truncated,false);
      if(name==='purchases'){assert.equal(screen.rows.length,1000);assert.equal(screen.truncated,true)}
      if(name==='stock'){assert.equal(screen.items.length,Math.min(expected,STOCK_ITEMS_LIMIT));assert.equal(screen.itemsTruncated,expected>STOCK_ITEMS_LIMIT);assert.equal(complete.itemsTruncated,false);assert.equal(complete.slowItems.length,1600)}
      const doc=builder(complete,{text:(_ar:string,en:string)=>en,storeName:id('Synthetic'),periodLabel:'December 2026',generatedAt:'fixed'});
      const rendered=await measure(name+' actual XLSX encode + PDF HTML',async()=>{const sheets=buildReportSheets(doc);const wb=new ExcelJS.Workbook();for(const sheet of sheets){const ws=wb.addWorksheet(sheet.name);sheet.rows.forEach((r:any)=>ws.addRow(r))}const buffer=await wb.xlsx.writeBuffer();const readback=new ExcelJS.Workbook();await readback.xlsx.load(buffer);assert.equal(readback.worksheets.length,sheets.length);for(let i=0;i<sheets.length;i++)assert.equal(readback.worksheets[i].rowCount,sheets[i].rows.length);const html=buildReportPdfHtml(doc);assert.ok(html.includes('dir="rtl"'));assert.ok(html.includes(name==='purchases'?'شراء عربي':name==='returns'?'جهاز مرتجع عربي':'LabPhone'));let pages=0;await renderReportPdfPages(doc,async()=>{pages++},{yieldToUi:async()=>{}});return {xlsxBytes:buffer.byteLength,xlsxSheets:sheets.length,htmlBytes:Buffer.byteLength(html),pdfHtmlPages:pages,tableRows:doc.tables.map((t:any)=>t.rows.length),xlsxReadBack:true}});
      await measure(name+' final unchanged recheck',()=>verifyCompleteReport(complete,scope,fetch));
      // Independent lab connection changes one visible value after file preparation.
      if(name==='purchases')await conn.query('UPDATE supplier_purchases SET name=? WHERE store_id=? AND id=?',[id('changed purchase'),storeA,purchases[0].id]);
      else if(name==='returns')await conn.query('UPDATE `returns` SET reason=? WHERE store_id=? AND id=?',[id('changed return'),storeA,returns[0].id]);
      else await conn.query('UPDATE inventory SET model=? WHERE store_id=? AND id=?',[id('changed stock'),storeA,target.id]);
      await assert.rejects(verifyCompleteReport(complete,scope,fetch),(e:any)=>e.code==='CONFLICT'&&e.message.includes('REPORT_EXPORT_CHANGED'));
      const foreign=await (reportsRouter.createCaller(ctx(storeB)) as any)[name]({...scope,completeExport:{}});assert.notEqual(foreign.completeExport.snapshot,complete.completeExport.snapshot);
      await assert.rejects((reportsRouter.createCaller(ctx(storeB)) as any)[name]({...scope,completeExport:{snapshot:complete.completeExport.snapshot}}),(e:any)=>e.code==='CONFLICT');
      evidence.exports.push({name,sourceRows:expected,screenRows:screen[sourceKey].length,encoded:rendered,changedSourceRejected:true,foreignSnapshotRejected:true,complete:true});
    }
    const customerQueries=buildCustomerStatementPageQueries(storeA,{debts,installments:[]},{...range,page:0});
    for(const [name,query] of [['pos',buildPosInventorySearchSql(storeA,{query:'هاتف',productType:'phone'})],['supplierTotals',buildSupplierStatementPageQueries(storeA,supplierInput).totals],['supplierDetails',buildSupplierStatementPageQueries(storeA,supplierInput).details],['customerAudit',customerQueries.audit],['customerTotals',customerQueries.totals],['customerDetails',customerQueries.details]] as any[]){const compiled=dialect.sqlToQuery(query);const plan=await rows('EXPLAIN FORMAT=JSON '+compiled.sql,compiled.params);const payload=String(Object.values(plan[0])[0]);const parsed=JSON.parse(payload);const tables:any[]=[];const walk=(v:any)=>{if(!v||typeof v!=='object')return;if(v.table_name)tables.push({table:v.table_name,accessType:v.access_type,key:v.key??null,possibleKeys:v.possible_keys??[],rowsExaminedPerScan:v.rows_examined_per_scan??null});Object.values(v).forEach(walk)};walk(parsed);evidence.plans[name]={tables,planHash:createHash('sha256').update(payload).digest('hex')}}
    const indices=await rows("SELECT TABLE_NAME tableName,INDEX_NAME indexName,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) columnsUsed FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('inventory','maintenance','supplier_purchases','supplier_payments','debt_transactions') GROUP BY TABLE_NAME,INDEX_NAME");evidence.indices=indices;
    assert.ok(indices.some((r:any)=>r.indexName==='supplier_purchases_store_supplier_idx'));
    evidence.readOnlyBusinessEffects={cashRows:Number((await rows('SELECT COUNT(*) n FROM cash_register_transactions WHERE store_id IN (?,?)',[storeA,storeB]))[0].n),journalRows:Number((await rows('SELECT COUNT(*) n FROM journal_entries WHERE store_id IN (?,?)',[storeA,storeB]))[0].n)};
    assert.equal(evidence.readOnlyBusinessEffects.cashRows,0);assert.equal(evidence.readOnlyBusinessEffects.journalRows,0);
    evidence.limitations=['1602 inventory and fewer than 2000 historical synthetic rows because disk is limited; no 100000-row SQL claim.','Single-run elapsed timings and sampled process RSS/heap/external/ArrayBuffer bytes include Node/import/GC noise; not isolated per-request allocation or browser memory.','Explicit customer/supplier pages are bounded; legacy consumers materialize only the full selected period, not pre-period history. SQL must still scan/aggregate historical evidence for exact opening/current and audit. Multi-request UI pages are independent snapshots, not one immutable snapshot.','PDF is real HTML/page preparation, not browser rasterization/native Electron PDF. XLSX bytes encoded and independently read back in memory; no file persisted.','Interactive browser keyboard/draft workflow not executed; targeted jsdom coverage is a separate verification level.','Returns corpus 780 (below screen limit), purchases 1040 (above the 1000-row screen limit), inventory 1602 (below the current 10000-row item screen limit). Query instrumentation counts SELECT and WITH reads, excludes pool checkout time_zone initialization, but includes measured application SQL and transaction control.'];
    evidence.verified=true;return evidence;
  } finally {restore.reverse().forEach(fn=>fn())}
}
