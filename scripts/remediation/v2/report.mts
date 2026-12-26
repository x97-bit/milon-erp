import assert from 'node:assert/strict';
export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any) {
  const {sql}=await import('drizzle-orm');
  const {MySqlDialect}=await import('drizzle-orm/mysql-core');
  const {reportsRouter}=await import('../../../server/reportsRouter.ts');
  const {accountingRouter}=await import('../../../server/accountingRouter.ts');
  const {salesRouter}=await import('../../../server/salesRouter.ts');
  const {reportAllocatedSaleItems}=await import('../../../server/reportsRevenueAllocation.ts');
  const {buildAccountingItemBreakdown}=await import('../../../server/accountingItemCategories.ts');
  const {discountStateFor,discountFactorSqlText,invalidDiscountSqlText}=await import('../../../server/discountFactor.ts');
  const {buildSalesDocument}=await import('../../../client/src/utils/reportsHubDocuments.ts');
  const {buildReportSheets,buildReportPdfHtml}=await import('../../../client/src/utils/reportsHubExports.ts');
  const shift=(days:number)=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)};
  const d0=shift(-2),d1=shift(-1),d2=date;
  const hub=reportsRouter.createCaller(ctx(storeA)),acc=accountingRouter.createCaller(ctx(storeA)),sales=salesRouter.createCaller(ctx(storeA));
  const names=['Phone','Accessory','Spare'];const types=['phone','accessory','spare_part'];
  const facts:any[]=[],lines:any[]=[],refunds:any[]=[],exchangeRows:any[]=[];
  const invoice=async (i:number,total:number,subtotal:any,discount:number,items:any[],day=d0,status='posted',store=storeA)=>{
    const id=`${storeA}-s${i}`;
    const sale={id,storeId:store,sellerName:`${storeA}-Seller${i%3}`,customerName:`${storeA}-Synthetic`,saleDate:day,invoiceNumber:`${storeA}-${i}`,totalPriceDinar:total,totalPriceUSD:0,subtotalDinar:subtotal,discountAmount:discount,status};
    await add(s.sales,[sale]);facts.push(sale);
    const records=items.map((item:any,j:number)=>({id:`${storeA}-${i}-${item.suffix??j}`,storeId:store,saleId:id,inventoryId:`${storeA}-inv${i}-${j}`,name:names[item.type??j%3],model:names[item.type??j%3],productType:types[item.type??j%3],quantity:item.q??1,returnedQuantity:item.returned??0,priceDinar:item.price,priceUSD:0,purchaseCostDinar:item.cost,status:'sold',...item.fields}));
    if(records.length)await add(s.saleItems,records);lines.push(...records);return {sale,items:records};
  };
  const mismatch=await invoice(0,210,0,0,[{price:100,cost:20},{price:50,cost:10,returned:1}]);
  const rounding=await invoice(1,2,3,1,[{price:1,cost:0,suffix:'Z',returned:1},{price:1,cost:0,suffix:'b'},{price:1,cost:0,suffix:'a'}]);
  await invoice(2,70,null,30,[{price:100,cost:40}]);
  await invoice(3,70,0,30,[{price:100,cost:40}]);
  await invoice(4,7,0,0,[{price:0,cost:1,q:2}]);
  await invoice(5,9,null,0,[]);
  const exchange=await invoice(6,110000,120000,10000,[{price:100000,cost:60000,suffix:'old'},{price:120000,cost:70000,suffix:'new',returned:1}]);
  exchangeRows.push({id:`${storeA}-exchange`,storeId:storeA,saleId:exchange.sale.id,originalItemId:exchange.items[0].id,newItemId:exchange.items[1].id,exchangeDate:d0,priceDifferenceDinar:10000,status:'completed'});
  await add(s.exchanges,exchangeRows);
  await invoice(7,0,100,150,[{price:100,cost:0}]);
  await invoice(8,95,100,-5,[{price:100,cost:0}]);
  await invoice(9,-30,0,30,[{price:0,cost:0}]);
  await invoice(10,5,5,0,[{price:5,cost:null}]);
  await invoice(11,100,100,0,[{price:100,cost:20}],d2);
  const voided=await invoice(12,1000,1000,0,[{price:1000,cost:999}],d0,'voided');
  await invoice(13,2000000,2000000,0,[{price:2000000,cost:999999}],d0,'posted',storeB);
  for (const [i,source,item,amount,status] of [[0,mismatch,mismatch.items[1],40,'completed'],[1,exchange,exchange.items[1],55000,'completed'],[2,rounding,rounding.items[0],1,'completed'],[3,voided,voided.items[0],1000,'completed'],[4,mismatch,mismatch.items[0],999,'cancelled']] as any[]) {
    refunds.push({id:`${storeA}-return${i}`,storeId:storeA,saleId:source.sale.id,saleItemId:item.id,returnDate:d1,quantity:1,refundAmountDinar:amount,refundAmountUSD:0,status});
  }
  await add(s.returns,refunds);
  const snapshot=async()=>({sales:await rows('SELECT * FROM sales WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),items:await rows('SELECT * FROM sale_items WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),returns:await rows('SELECT * FROM `returns` WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),exchanges:await rows('SELECT * FROM exchanges WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),cash:await rows('SELECT * FROM cash_register_transactions WHERE store_id IN (?,?)',[storeA,storeB]),journal:await rows('SELECT * FROM journal_entries WHERE store_id IN (?,?)',[storeA,storeB]),stock:await rows('SELECT * FROM inventory WHERE store_id IN (?,?)',[storeA,storeB])});
  const before=await snapshot();const dialect=new MySqlDialect();
  const execute=async(query:any)=>{const q=dialect.sqlToQuery(query);return rows(q.sql,q.params)};
  // Independent connection executes the exact production SQL (not a JS SQL mock).
  const allocated=await execute(reportAllocatedSaleItems(storeA,sql``));
  for(const sale of facts.filter(x=>x.storeId===storeA&&x.status==='posted')) {
    assert.equal(allocated.filter((x:any)=>x.invoiceId===sale.id).reduce((n:number,x:any)=>n+Number(x.allocatedRevenueDinar),0),sale.totalPriceDinar,'invoice SQL shares');
  }
  assert.ok(!allocated.some((x:any)=>x.itemId===exchange.items[0].id));
  const roundActual=allocated.filter((x:any)=>x.invoiceId===rounding.sale.id).sort((a:any,b:any)=>a.itemId<b.itemId?-1:1);
  assert.deepEqual(roundActual.map((x:any)=>Number(x.allocatedRevenueDinar)),[1,0,1]);
  const discountedCases=[
    {subtotalDinar:100,totalPriceDinar:100,discountAmount:0},
    {subtotalDinar:100,totalPriceDinar:0,discountAmount:100},
    {subtotalDinar:null,totalPriceDinar:70,discountAmount:30},
    {subtotalDinar:0,totalPriceDinar:70,discountAmount:30},
    {subtotalDinar:100,totalPriceDinar:0,discountAmount:150},
    {subtotalDinar:0,totalPriceDinar:-30,discountAmount:30},
    {subtotalDinar:100,totalPriceDinar:100,discountAmount:-5},
    {subtotalDinar:-10,totalPriceDinar:0,discountAmount:3},
  ];
  const discountEvidence:any[]=[];
  for(const sale of discountedCases){
    const [actual]=await rows(`SELECT ${discountFactorSqlText('legacy')} AS factor, ${invalidDiscountSqlText('legacy')} AS invalid FROM (SELECT ? AS subtotalDinar, ? AS totalPriceDinar, ? AS discountAmount) legacy`,[sale.subtotalDinar,sale.totalPriceDinar,sale.discountAmount]);
    const expected=discountStateFor(sale);assert.ok(Math.abs(Number(actual.factor)-expected.factor)<0.00001);assert.equal(Boolean(Number(actual.invalid)),expected.invalid);discountEvidence.push({sale,actual,expected});
  }
  const evidence:any[]=[];
  const activeInvoices=facts.filter(x=>x.storeId===storeA&&x.status==='posted');const postedIds=new Set(activeInvoices.map(x=>x.id));const outgoing=new Set(exchangeRows.map(x=>x.originalItemId));
  for(const range of [{startDate:d0,endDate:d0},{startDate:d1,endDate:d1},{startDate:d2,endDate:d2},{startDate:d0,endDate:d2}]) {
    const inRange=(d:string)=>d>=range.startDate&&d<=range.endDate;
    const sold=activeInvoices.filter(x=>inRange(x.saleDate));
    const returned=refunds.filter(x=>x.status==='completed'&&postedIds.has(x.saleId)&&inRange(x.returnDate));
    const ir=sold.flatMap(x=>{const itemRows=lines.filter(i=>i.storeId===storeA&&i.saleId===x.id&&!outgoing.has(i.id));return itemRows.length?itemRows.map(i=>({invoiceId:x.id,invoiceRevenue:x.totalPriceDinar,itemId:i.id,productType:i.productType,quantity:i.quantity,priceDinar:i.priceDinar,purchaseCostDinar:i.purchaseCostDinar})):[{invoiceId:x.id,invoiceRevenue:x.totalPriceDinar}];});
    const rr=returned.map(r=>{const i=lines.find(i=>i.id===r.saleItemId)!;return {returnId:r.id,refundAmountDinar:r.refundAmountDinar,quantity:r.quantity,itemId:i.id,productType:i.productType,purchaseCostDinar:i.purchaseCostDinar}});
    const reference=buildAccountingItemBreakdown(ir,rr,[]);
    const expectedRevenue=sold.reduce((n,x)=>n+x.totalPriceDinar,0)-returned.reduce((n,x)=>n+x.refundAmountDinar,0);
    const expectedCost=lines.filter(i=>i.storeId===storeA&&sold.some(x=>x.id===i.saleId)&&!outgoing.has(i.id)).reduce((n,i)=>n+(i.purchaseCostDinar??0)*i.quantity,0)-rr.reduce((n,x)=>n+(x.purchaseCostDinar??0)*x.quantity,0);
    assert.equal(reference.totals.netRevenue,expectedRevenue);assert.equal(reference.totals.netCost,expectedCost);
    const screen=await hub.sales(range),period=await acc.reports.period(range),pnl=await acc.profitAndLoss({dateFrom:range.startDate,dateTo:range.endDate}),products=await sales.productTurnover({dateFrom:range.startDate,dateTo:range.endDate,limit:100}),top=await acc.reports.topItems({...range,limit:100});
    assert.equal(screen.reconciliation.netRevenueDinar,expectedRevenue);assert.equal(screen.summary.costDinar,expectedCost);assert.equal(screen.summary.profitDinar,expectedRevenue-expectedCost);
    assert.equal(period.itemBreakdown.totals.netRevenue,expectedRevenue);assert.equal(period.itemBreakdown.totals.netCost,expectedCost);assert.equal(period.profit.net??period.profit.knownNet,expectedRevenue-expectedCost);assert.equal(pnl.knownNetProfit,expectedRevenue-expectedCost);
    assert.equal(products.stats.totalRevenueDinar,expectedRevenue);assert.equal(products.stats.totalProfitDinar,expectedRevenue-expectedCost);
    assert.equal(products.topSellers.reduce((n:any,x:any)=>n+x.totalRevenueDinar,0),expectedRevenue);assert.equal(products.topSellers.reduce((n:any,x:any)=>n+x.totalProfitDinar,0),expectedRevenue-expectedCost);
    assert.equal(top.phones.reduce((n:any,x:any)=>n+x.revenue,0),expectedRevenue);assert.equal(top.phones.reduce((n:any,x:any)=>n+x.profit,0),expectedRevenue-expectedCost);
    assert.equal(screen.topItems.reduce((n:any,x:any)=>n+x.revenueDinar,0),expectedRevenue);assert.equal(screen.bySeller.reduce((n:any,x:any)=>n+x.profitDinar,0),expectedRevenue-expectedCost);
    const filtered=await sales.productTurnover({dateFrom:range.startDate,dateTo:range.endDate,productType:'phone',limit:100});
    assert.equal(filtered.stats.totalRevenueDinar,reference.categories.phones.netRevenue);assert.equal(filtered.stats.totalProfitDinar,reference.categories.phones.netRevenue-reference.categories.phones.netCost);
    if(range.startDate===range.endDate){const daily=await acc.reports.daily({date:range.startDate});assert.equal(daily.itemBreakdown.totals.netRevenue,expectedRevenue);assert.equal(daily.itemBreakdown.totals.netCost,expectedCost);}
    const exported=await hub.sales({...range,exportPage:{offset:0}});assert.deepEqual(exported.summary,screen.summary);assert.deepEqual(exported.topItems,screen.topItems);
    assert.equal(exported.rows.reduce((n:any,x:any)=>n+x.profitDinar,0)+screen.reconciliation.externalReturnProfitImpactDinar,expectedRevenue-expectedCost);
    const verified=await hub.sales({...range,exportPage:{offset:0,snapshot:exported.exportPage!.snapshot,verifyOnly:true}});assert.equal(verified.exportPage!.verified,true);
    const doc=buildSalesDocument({...exported,exportPage:{...verified.exportPage!,rowCount:exported.rows.length}} as any,{text:(_ar:string,en:string)=>en,storeName:`${storeA}-Synthetic`,periodLabel:range.startDate+' / '+range.endDate,generatedAt:'fixture'});
    assert.equal(doc.tables[1].rows.reduce((n,x)=>n+Number(x[3]),0),expectedRevenue);assert.equal(doc.tables[2].rows.reduce((n,x)=>n+Number(x[8]),0)+screen.reconciliation.externalReturnProfitImpactDinar,expectedRevenue-expectedCost);
    const sheets=buildReportSheets(doc),html=buildReportPdfHtml(doc);assert.ok(sheets.length>0&&html.includes('Sales report'));
    evidence.push({range,expectedRevenue,expectedCost,expectedProfit:expectedRevenue-expectedCost,screen:screen.summary,diagnostics:screen.diagnostics,products:products.stats,accounting:period.itemBreakdown.totals,exportRows:exported.rows.length,exportVerified:true,excelSheets:sheets.length,pdfHtml:true});
  }
  const today=await acc.overview({period:'today'});assert.equal(today.profit.net,80);
  const perLine=await acc.reports.saleProfit({saleId:rounding.sale.id});assert.equal(perLine.reduce((n:any,x:any)=>n+x.profit,0),1);assert.deepEqual([...perLine].sort((a:any,b:any)=>a.id<b.id?-1:1).map((x:any)=>x.allocatedRevenueDinar),[1,0,1]);
  const invalidReport=await hub.sales({startDate:d0,endDate:d0});assert.equal(invalidReport.diagnostics.invalidDiscountCount,3);assert.equal(invalidReport.diagnostics.invoicesWithoutItems,1);assert.equal(invalidReport.summary.profitStatus,'incomplete');assert.equal(invalidReport.summary.finalProfitDinar,null);
  await assert.rejects(sales.create({sellerName:`${storeA}-Synthetic`,customerName:`${storeA}-Guest`,saleDate:d2,paymentMethod:'cash',saleType:'cash',guest:true,requestId:key(),discountAmount:150,items:[{inventoryId:`${storeA}-missing`,productType:'phone',name:`${storeA}-Synthetic`,quantity:1,priceDinar:100}]}), (e:any)=>e.code==='BAD_REQUEST'&&e.message.includes('الخصم'));
  const foreign=await reportsRouter.createCaller(ctx(storeB)).sales({startDate:d0,endDate:d2});assert.equal(foreign.summary.totalDinar,2000000);assert.ok(foreign.rows.every((r:any)=>r.id===`${storeA}-s13`));
  assert.deepEqual(await snapshot(),before,'all report/export/API rejection paths must be read only');
  return {verified:true,method:'Actual MySQL 8 production SQL + tRPC callers + independent connection observer + Excel/PDF projections; synthetic facts only',periods:evidence,discountEvidence,rounding:roundActual.map((x:any)=>({itemId:x.itemId,revenue:Number(x.allocatedRevenueDinar)})),exchangeExcluded:true,todayDashboardProfit:today.profit.net,invalidDiscountCount:3,readOnly:true,twoStores:true,apiExcessDiscountRejected:true,limitations:['No browser/native UI run (forbidden); verified document projections, not interactive download. Historical exchange fixtures represent the current mutable posted invoice projection.']};
}
