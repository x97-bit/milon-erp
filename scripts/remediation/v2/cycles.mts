import assert from 'node:assert/strict';

export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any) {
  const { supplierPurchasesRouter, suppliersListRouter } = await import('../../../server/supplierRouter.ts');
  const { maintenanceListRouter } = await import('../../../server/maintenanceRouter.ts');
  const { inventoryRouter } = await import('../../../server/inventoryRouter.ts');
  const { reportsRouter } = await import('../../../server/reportsRouter.ts');
  const { salesRouter } = await import('../../../server/salesRouter.ts');
  const { cashRegisterRouter } = await import('../../../server/cashRegisterRouter.ts');
  const { buildStockDocument } = await import('../../../client/src/utils/reportsHubDocuments.ts');
  const { buildReportSheets, buildReportPdfHtml } = await import('../../../client/src/utils/reportsHubExports.ts');
  const { createExcelWorkbook, addWorksheetFromRows } = await import('../../../client/src/utils/excelWorkbook.ts');
  const api = (store:string) => ({
    suppliers: suppliersListRouter.createCaller(ctx(store)), purchases: supplierPurchasesRouter.createCaller(ctx(store)),
    maintenance: maintenanceListRouter.createCaller(ctx(store)), inventory: inventoryRouter.createCaller(ctx(store)),
    reports: reportsRouter.createCaller(ctx(store)), sales: salesRouter.createCaller(ctx(store)), cash: cashRegisterRouter.createCaller(ctx(store)),
  });
  const a=api(storeA), b=api(storeB), evidence:any={cycles:[],checks:[],limitations:[]};
  const supplier=await a.suppliers.create({name:storeA+' supplier',preferredCurrency:'IQD'});
  const purchased=await a.purchases.create({requestId:key(),supplierId:supplier.id,purchaseDate:date,productType:'phone',name:storeA+' phone',model:storeA+' phone',imei:storeA+'-imei',quantity:1,purchaseCurrency:'IQD',priceOriginal:200000,salePriceDinar:320000,destination:'inventory',payment:{method:'credit'}});
  const inventoryId=purchased.inventoryId;
  assert.ok(inventoryId);
  const part=await a.inventory.create({requestId:key(),productType:'spare_part',name:storeA+' part',quantity:2,purchaseCurrency:'IQD',purchasePriceDinar:20000});
  const snapshot=async()=>({
    inventory:await rows('SELECT id,quantity,status,item_status,imei,purchase_price_dinar,total_cost_dinar,maintenance_cost_dinar FROM inventory WHERE store_id=? AND id=?',[storeA,inventoryId]),
    movements:await rows('SELECT id,movement_type,quantity,source,destination,reference_type,reference_id FROM inventory_movements WHERE store_id=? AND inventory_item_id=? ORDER BY created_at,id',[storeA,inventoryId]),
  });
  for(let cycle=1;cycle<=2;cycle++) {
    const {maintenanceId}=await a.purchases.sendToMaintenance({purchaseId:purchased.id,maintenanceDate:date,description:storeA+' cycle '+cycle});
    const out=await snapshot();assert.equal(out.inventory[0].quantity,1);assert.equal(out.inventory[0].status,'in_maintenance');
    assert.equal(out.movements.filter((m:any)=>m.reference_id===maintenanceId&&m.movement_type==='out'&&m.destination==='maintenance').length,1);
    await assert.rejects(a.purchases.sendToMaintenance({purchaseId:purchased.id,maintenanceDate:date}),{code:'CONFLICT'});
    await a.maintenance.addPart({requestId:key(),maintenanceId,inventoryId:part.id,quantity:1});
    await a.maintenance.update({id:maintenanceId,data:{status:'in_progress',costDinar:15000}});
    const active=(await a.maintenance.list()).find((r:any)=>r.id===maintenanceId)!;
    assert.equal(active.purchaseCostDinar,200000);assert.equal(active.accumulatedDeviceCostDinar,200000+(cycle-1)*35000);
    assert.equal(active.totalMaintenanceCostDinar,35000);assert.equal(active.totalDeviceCostDinar,200000+cycle*35000);
    const request={requestId:key(),maintenanceId,laborCostDinar:15000};
    assert.equal((await a.maintenance.complete(request)).inventoryId,inventoryId);
    const completed=await snapshot();assert.equal(completed.inventory.length,1);assert.equal(completed.inventory[0].quantity,1);assert.equal(completed.inventory[0].status,'in_stock');
    assert.equal(completed.inventory[0].imei,storeA+'-imei');assert.equal(completed.inventory[0].purchase_price_dinar,200000);
    assert.equal(completed.inventory[0].total_cost_dinar,200000+cycle*35000);assert.equal(completed.inventory[0].maintenance_cost_dinar,cycle*35000);
    assert.equal(completed.movements.reduce((n:number,m:any)=>n+(m.movement_type==='out'?-m.quantity:m.quantity),0),1);
    assert.equal(completed.movements.filter((m:any)=>m.reference_id===maintenanceId&&m.movement_type==='in'&&m.source==='maintenance').length,1);
    assert.deepEqual(await a.maintenance.complete(request),{inventoryId});assert.deepEqual(await snapshot(),completed);
    await assert.rejects(a.maintenance.complete({...request,requestId:key()}),{code:'CONFLICT'});assert.deepEqual(await snapshot(),completed);
    const done=(await a.maintenance.list()).find((r:any)=>r.id===maintenanceId)!;assert.equal(done.totalDeviceCostDinar,200000+cycle*35000);
    const summary=await a.inventory.summary({productType:'phone'}), report=await a.reports.stock({productType:'phone'});
    assert.equal(summary.inventoryBookValueIQD,200000+cycle*35000);assert.equal(summary.purchaseValueDinar,200000);
    assert.equal(report.summary.inventoryBookValueIQD,summary.inventoryBookValueIQD);assert.equal(report.summary.valueIQD,200000);
    assert.equal(report.items[0].inventoryBookValueIQD,summary.inventoryBookValueIQD);assert.equal(report.byType[0].inventoryBookValueIQD,summary.inventoryBookValueIQD);
    const doc=buildStockDocument(report,{text:(ar:string)=>ar,storeName:storeA,periodLabel:date,generatedAt:date});
    const sheet=doc.tables.find((t:any)=>t.title.startsWith('قائمة الجرد'))!;
    const bookColumn=sheet.columns.findIndex((c:any)=>c.label==='القيمة الدفترية المرسملة');
    assert.equal(sheet.rows[0][bookColumn],200000+cycle*35000);
    const excel=buildReportSheets(doc), pdf=buildReportPdfHtml(doc);
    assert.ok(excel.some((s:any)=>s.rows.some((r:any[])=>r[bookColumn]===200000+cycle*35000)));
    assert.ok(pdf.includes((200000+cycle*35000).toLocaleString('en-US')));assert.ok(pdf.includes('القيمة الدفترية المرسملة'));
    const workbook=await createExcelWorkbook();
    const countSheet=excel.find((s:any)=>s.name.startsWith('قائمة الجرد'))!;
    addWorksheetFromRows(workbook,countSheet.name,countSheet.rows,countSheet.widths);
    const bytes=await workbook.xlsx.writeBuffer(), reloaded=await createExcelWorkbook();
    await reloaded.xlsx.load(bytes);
    assert.equal(reloaded.worksheets[0].getRow(2).getCell(bookColumn+1).value,200000+cycle*35000);
    evidence.cycles.push({cycle,maintenanceId,active,done,completed,summary,report,exportBookValue:sheet.rows[0][bookColumn],excelAndPdfMappingVerified:true,xlsxRoundTripBytes:bytes.byteLength});
  }
  // Mixed original currencies and multi-unit rows retain a single IQD book basis.
  await add(s.inventory,[{id:storeA+'-usd',storeId:storeA,productType:'accessory',name:storeA+' USD batch',quantity:3,purchaseCurrency:'USD',purchasePriceUSD:'10.00',purchasePriceDinar:14800,totalCostDinar:15000,status:'in_stock',itemStatus:'ready',purchaseDate:date}]);
  const mixed=await a.reports.stock({}), mixedSummary=await a.inventory.summary({});
  assert.equal(mixed.summary.inventoryBookValueIQD,315000);assert.equal(mixedSummary.inventoryBookValueIQD,315000);
  assert.equal(mixed.summary.valueIQD,200000);assert.equal(mixed.summary.valueUSD,30);
  assert.equal(mixed.items.find((r:any)=>r.id===storeA+'-usd')!.inventoryBookValueIQD,45000);
  assert.equal((await b.reports.stock({})).summary.inventoryBookValueIQD,0);
  evidence.mixed={report:mixed,summary:mixedSummary};
  await a.cash.openSession({requestId:key(),openingBalanceIQD:0});
  const sale=await a.sales.create({requestId:key(),guest:true,sellerName:storeA+' owner',customerName:storeA+' guest',saleDate:date,paymentMethod:'cash',saleType:'cash',items:[{inventoryId,productType:'phone',name:storeA+' phone',quantity:1,priceDinar:320000}]});
  const lines=await rows('SELECT sale_id,quantity,purchase_cost_dinar,price_dinar FROM sale_items WHERE store_id=? AND sale_id=?',[storeA,sale.id]);
  assert.equal(lines.length,1);assert.equal(lines[0].purchase_cost_dinar,270000);assert.equal(lines[0].price_dinar,320000);
  const salesReport=await a.reports.sales({startDate:date,endDate:date});assert.equal(salesReport.summary.costDinar,270000);assert.equal(salesReport.summary.profitDinar,50000);
  const afterSale=await snapshot();assert.equal(afterSale.inventory[0].status,'sold');assert.equal(afterSale.movements.reduce((n:number,m:any)=>n+(m.movement_type==='out'?-m.quantity:m.quantity),0),0);
  assert.equal((await a.reports.stock({productType:'phone'})).summary.inventoryBookValueIQD,0);
  evidence.sale={sale,lines,salesReport,afterSale};
  // First entry from a purchase sent straight to repair must remain one receipt.
  const direct=await a.purchases.create({requestId:key(),supplierId:supplier.id,purchaseDate:date,productType:'phone',name:storeA+' direct',imei:storeA+'-direct-imei',quantity:1,purchaseCurrency:'IQD',priceOriginal:100000,destination:'maintenance',payment:{method:'credit'}});
  const directRecord=(await a.maintenance.list()).find((r:any)=>r.purchaseId===direct.id)!;assert.ok(directRecord);
  await a.maintenance.update({id:directRecord.id,data:{status:'in_progress'}});
  const directDone=await a.maintenance.complete({requestId:key(),maintenanceId:directRecord.id,laborCostDinar:5000});
  const directMovements=await rows('SELECT movement_type,quantity FROM inventory_movements WHERE store_id=? AND inventory_item_id=?',[storeA,directDone.inventoryId]);
  assert.deepEqual(directMovements,[{movement_type:'in',quantity:1}]);evidence.direct={directDone,directMovements};
  // Hold the same store finance row on an independent connection while closing.
  const periodId=storeA+'-b-period', bSupplier=await b.suppliers.create({name:storeA+' B supplier',preferredCurrency:'IQD'});
  const bPurchase=await b.purchases.create({requestId:key(),supplierId:bSupplier.id,purchaseDate:date,productType:'phone',name:storeA+' B phone',imei:storeA+'-b-imei',quantity:1,purchaseCurrency:'IQD',priceOriginal:200000,destination:'maintenance',payment:{method:'credit'}});
  const bRepair=(await b.maintenance.list()).find((r:any)=>r.purchaseId===bPurchase.id)!;
  await b.maintenance.update({id:bRepair.id,data:{status:'in_progress'}});
  await add(s.accountingPeriods,[{id:periodId,storeId:storeB,periodStart:date,periodEnd:date,status:'open'}]);
  await conn.beginTransaction();
  try {
    await conn.query('SELECT id FROM stores WHERE id=? FOR UPDATE',[storeB]);
    await conn.query("UPDATE accounting_periods SET status='closed',closing_notes=? WHERE store_id=? AND id=?",[storeA+' synthetic concurrent closure',storeB,periodId]);
    let settled=false;const pending=b.maintenance.complete({requestId:key(),maintenanceId:bRepair.id,laborCostDinar:35000}).then(()=>({ok:true}), (e:any)=>({ok:false,code:e.code})).finally(()=>{settled=true});
    await new Promise(resolve=>setTimeout(resolve,120));assert.equal(settled,false,'completion must wait for closure lock');
    await conn.commit();const result=await pending;assert.deepEqual(result,{ok:false,code:'CONFLICT'});
    const untouched=await rows('SELECT status,cost_dinar,inventory_id FROM maintenance WHERE store_id=? AND id=?',[storeB,bRepair.id]);
    assert.deepEqual(untouched,[{status:'in_progress',cost_dinar:0,inventory_id:null}]);
    assert.equal((await rows('SELECT id FROM inventory WHERE store_id=? AND purchase_id=?',[storeB,bPurchase.id])).length,0);
    evidence.concurrentClosure={observer:conn.threadId,result,untouched,waitedForClosure:true};
  } catch(e) {await conn.rollback();throw e;}
  evidence.checks=['two cycles: physical phone=1, balanced shelf transfers, unchanged IMEI and original cost','capitalized values: 235000 then 270000 IQD','mixed USD batch: 3 x 15000 IQD, original USD=30 separate','sale COGS=270000, revenue=320000, profit=50000','first direct repair receipt=1','independent concurrent closure blocks completion without financial or inventory effects'];
  evidence.limitations.push('Actual MySQL callers and pure screen/export document mapping; not a Chromium or native desktop acceptance test.');
  return evidence;
}
