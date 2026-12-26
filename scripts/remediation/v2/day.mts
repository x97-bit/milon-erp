import { sqlTotals } from './rcDayTotals.mts';
import assert from 'node:assert/strict';
export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any){
    let stage='day';
    const {writeFileSync,readFileSync}=await import('node:fs');
    const expected=JSON.parse(readFileSync(new URL('../expected.json',import.meta.url),'utf8'));

    const {suppliersListRouter,supplierPurchasesRouter,supplierPaymentsRouter}=await import('../../../server/supplierRouter.ts');
    const {salesRouter}=await import('../../../server/salesRouter.ts');
    const {returnsRouter}=await import('../../../server/returnsRouter.ts');
    const {debtRouter}=await import('../../../server/debtRouter.ts');
    const {accountingRouter}=await import('../../../server/accountingRouter.ts');
    const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
    const {deliveryRouter}=await import('../../../server/deliveryRouter.ts');
    const {externalMaintenanceRouter}=await import('../../../server/maintenanceRouter.ts');
    const {reportsRouter}=await import('../../../server/reportsRouter.ts');
    const {customerDirectoryRouter}=await import('../../../server/customerDirectoryRouter.ts');
    const {customerViewRouter}=await import('../../../server/customerViewRouter.ts');
    const {inventoryRouter}=await import('../../../server/inventoryRouter.ts');
    const {maintenanceAnalyticsRouter}=await import('../../../server/maintenanceAnalyticsRouter.ts');
    const c=ctx(),sup=suppliersListRouter.createCaller(c),pur=supplierPurchasesRouter.createCaller(c),pay=supplierPaymentsRouter.createCaller(c),sale=salesRouter.createCaller(c),ret=returnsRouter.createCaller(c),debt=debtRouter.createCaller(c),acc=accountingRouter.createCaller(c),cash=cashRegisterRouter.createCaller(c),del=deliveryRouter.createCaller(c),maint=externalMaintenanceRouter.createCaller(c),reports=reportsRouter.createCaller(c),directory=customerDirectoryRouter.createCaller(c),view=customerViewRouter.createCaller(c),analytics=maintenanceAnalyticsRouter.createCaller(c);
    const evidence:any={head:process.env.XM_ACCEPTANCE_REVISION??null,at:new Date().toISOString(),engine:'MySQL 8 isolated synthetic',date,method:'actual tRPC createCaller; no HTTP; remediation worktree',expected,steps:[],calls:[],reports:{},variants:[],limitations:[]};
    const save=()=>{};
    const call=async(name:string,fn:()=>Promise<any>)=>{stage=name;try{const value=await fn();evidence.calls.push({name,status:'fulfilled',value});save();return value}catch(e:any){evidence.calls.push({name,status:'rejected',code:e.code,message:e.message});save();throw e}};
    const optional=async(name:string,fn:()=>Promise<any>)=>{try{return await call(name,fn)}catch{return null}};
    const snapshot=async(label:string)=>{
      stage='snapshot '+label;
      const raw:any={inventory:await rows('SELECT id,product_type,quantity,status,total_cost_dinar,purchase_price_dinar FROM inventory WHERE store_id = ?',[storeA]),sales:await rows('SELECT id,saleDate,totalPriceDinar,sale_type,status,linked_debt_id,delivery_fee FROM sales WHERE store_id = ?',[storeA]),items:await rows('SELECT id,sale_id,quantity,returned_quantity,price_dinar,purchase_cost_dinar FROM sale_items WHERE store_id = ?',[storeA]),returns:await rows('SELECT id,saleId,quantity,refundAmountDinar,status FROM `returns` WHERE store_id = ?',[storeA]),debts:await rows('SELECT id,total_amount,paid_amount,remaining_amount,status FROM debts WHERE store_id = ?',[storeA]),suppliers:await rows('SELECT id,balance_iqd,balance_usd FROM suppliers WHERE store_id = ?',[storeA]),delivery:await rows('SELECT id,pending_balance_dinar,total_deliveries FROM delivery_companies WHERE store_id = ?',[storeA]),maintenance:await rows('SELECT id,status,parts_cost,labor_cost,charge_amount,payment_method FROM external_maintenance WHERE store_id = ?',[storeA]),expenses:await rows('SELECT id,category,amount_dinar,payment_method FROM expenses WHERE store_id = ?',[storeA]),cash:await rows('SELECT id,transaction_type,direction,amount_iqd,reference_type,reference_id FROM cash_register_transactions WHERE store_id = ?',[storeA]),journals:await rows('SELECT id,entry_type,debit_amount_iqd,credit_amount_iqd,reference_type,reference_id FROM journal_entries WHERE store_id = ?',[storeA])};
      const n=(x:any)=>Number(x||0),sum=(r:any[],fn:(x:any)=>number)=>r.reduce((a,x)=>a+fn(x),0);
      const inv=raw.inventory.filter((x:any)=>x.product_type==='phone'&&['in_stock','available'].includes(x.status));
      const posted=raw.sales.filter((x:any)=>x.status==='posted'),postedIds=new Set(posted.map((x:any)=>x.id));
      const refunds=sum(raw.returns.filter((x:any)=>x.status==='completed'),x=>n(x.refundAmountDinar));
      const completed=raw.maintenance.filter((x:any)=>['completed','delivered'].includes(x.status));
      const metrics:any={phones:sum(inv,x=>n(x.quantity)),phone_inventory:sum(inv,x=>n(x.quantity)*n(x.total_cost_dinar)),sales:sum(posted,x=>n(x.totalPriceDinar))-refunds,cogs:sum(raw.items.filter((x:any)=>postedIds.has(x.sale_id)),x=>(n(x.quantity)-n(x.returned_quantity))*n(x.purchase_cost_dinar)),maintenance:sum(completed,x=>n(x.charge_amount)),parts:sum(completed,x=>n(x.parts_cost)),technician:sum(completed,x=>n(x.labor_cost)),expense:sum(raw.expenses.filter((x:any)=>x.category!=='transport'),x=>n(x.amount_dinar)),fee:sum(raw.expenses.filter((x:any)=>x.category==='transport'),x=>n(x.amount_dinar)),cash:sum(raw.cash,x=>(x.direction==='in'?1:-1)*n(x.amount_iqd)),receivable:sum(raw.debts,x=>n(x.remaining_amount)),payable:sum(raw.suppliers,x=>n(x.balance_iqd)),carrier:sum(raw.delivery,x=>n(x.pending_balance_dinar))};
      metrics.net=metrics.sales-metrics.cogs+metrics.maintenance-metrics.parts-metrics.technician-metrics.expense-metrics.fee;
      const exp=expected.day.find((x:any)=>x.step===label),diff=exp?Object.fromEntries(Object.entries(metrics).filter(([k,v])=>exp[k]!==v).map(([k,v])=>[k,{expected:exp[k],actual:v}])):{};
      const independent=await sqlTotals(rows,storeA);
      assert.deepEqual(independent,metrics,'Independent SQL totals: '+label);
      const entry={label,metrics,independent,expected:exp||null,diff,raw};evidence.steps.push(entry);save();console.log('SNAP',label,JSON.stringify(metrics),'diff',JSON.stringify(diff));return entry;
    };
    await call('cash.openSession zero',()=>cash.openSession({requestId:key(),openingBalanceIQD:0}));
    const supplier=await call('suppliers.create',()=>sup.create({name:'مورد اصطناعي يومي',preferredCurrency:'IQD'}));
    const customer=await call('customerDirectory.create',()=>directory.create({name:'عميل يوم اصطناعي',scope:'sale',requestId:key()}));
    const repairCustomer=await call('customerDirectory.create repair',()=>directory.create({name:'عميل صيانة اصطناعي',scope:'maintenance',requestId:key()}));
    const carrier=await call('delivery.createCompany',()=>del.createCompany({name:'ناقل يوم اصطناعي'}));
    await add(s.inventory,[{id:storeA+'-part',storeId:storeA,productType:'spare_part',name:'قطعة افتتاحية اصطناعية',quantity:3,purchaseCurrency:'IQD',purchasePriceDinar:20000,totalCostDinar:20000,status:'in_stock',itemStatus:'ready',purchaseDate:date}]);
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
    assert.equal((await inventoryRouter.createCaller(ctx(storeB)).searchAvailable({query:'LabPhone'})).rows.length,0);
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
    const intake=await call('externalMaintenance.simpleReceive',()=>maint.simpleReceive({clientRequestId:key(),customerProfileId:repairCustomer.id,customerName:'عميل صيانة اصطناعي',deviceModel:'LabRepair',issueDescription:'إصلاح اصطناعي',privacyAcknowledged:true,pricing:{partSource:'inventory',inventoryId:storeA+'-part',quantity:1,partCharge:20000,laborCharge:55000,actualLaborCost:15000}}));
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
    const b=ctx(storeB),other=ctx(storeB); other.user.userId=storeB+'-second';
    const bCash=cashRegisterRouter.createCaller(b);
    await bCash.openSession({requestId:key(),openingBalanceIQD:0});
    const unit=storeB+'-last',imei='990000000000099';
    await add(s.inventory,[{id:unit,storeId:storeB,productType:'phone',name:'Race phone',model:'R',imei,quantity:1,purchaseCurrency:'IQD',purchasePriceDinar:200000,totalCostDinar:200000,status:'in_stock',itemStatus:'ready',purchaseDate:date}]);
    const attempt=()=>({...cashInput,requestId:key(),items:[{...item(0,250000),inventoryId:unit,name:'Race phone'}]});
    const bSales=[salesRouter.createCaller(b),salesRouter.createCaller(other)];
    const persisted=async()=>({
      units:await rows('SELECT id,imei,quantity,status,sold_to_sale_id FROM inventory WHERE store_id=?',[storeB]),
      sales:await rows('SELECT id,status,totalPriceDinar FROM sales WHERE store_id=?',[storeB]),
      lines:await rows('SELECT sale_id,price_dinar,purchase_cost_dinar,quantity FROM sale_items WHERE store_id=?',[storeB]),
      cash:await rows('SELECT reference_id,amount_iqd,direction FROM cash_register_transactions WHERE store_id=?',[storeB]),
      journal:await rows('SELECT reference_id,description,debit_amount_iqd FROM journal_entries WHERE store_id=? AND entry_type=?',[storeB,'sale']),
      movement:await rows('SELECT count(*) n FROM inventory_movements WHERE store_id=?',[storeB])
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
    await add(s.inventory,serials.map((imei,i)=>({id:storeB+'-edit-'+i,storeId:storeB,productType:'phone',name:'Identity fixture',imei,quantity:1,purchaseCurrency:'IQD',purchasePriceDinar:200000,totalCostDinar:200000,status:'in_stock',itemStatus:'ready',purchaseDate:date})));
    const threads:number[]=[];let go!:()=>void;const barrier=new Promise<void>(r=>go=r);
    const watchdog=setTimeout(go,8000);
    pool.getConnection=async()=>{const cn=await getConn.call(pool);if(threads.length<2){threads.push(cn.threadId);if(threads.length===2)go();await barrier;if(threads.length<2){cn.release();throw Error('IMEI overlap missing')}}return cn};
    const edits=await Promise.allSettled([b,other].map((u,i)=>inventoryRouter.createCaller(u).update({requestId:key(),id:storeB+'-edit-'+i,data:{imei:newSerial}}))).finally(()=>{pool.getConnection=getConn;clearTimeout(watchdog)});
    const current=await rows('SELECT id,imei,status,quantity FROM inventory WHERE store_id=? AND id IN (?,?) ORDER BY id',[storeB,storeB+'-edit-0',storeB+'-edit-1']);
    evidence.identity={threads,serials,newSerial,current,outcomes:edits.map(r=>r.status==='fulfilled'?{status:r.status}:{status:r.status,code:r.reason.code,message:r.reason.message})};save();
    assert.equal(new Set(threads).size,2);assert.ok(threads.every(x=>Number.isInteger(x)&&x>0));assert.equal(edits.filter(x=>x.status==='fulfilled').length,1);
    const changed=edits.findIndex(r=>r.status==='fulfilled');assert.equal(current.length,2);assert.equal(current[changed].imei,newSerial);assert.equal(current[1-changed].imei,serials[1-changed]);assert.ok(current.every((x:any)=>x.status==='in_stock'&&x.quantity===1));
    evidence.identity.verified=true;save();
    evidence.finished=true;save(); console.log('PASS exact day 11 checkpoints x 14 measures. No gross alternative.');
    for(const step of evidence.steps){assert.equal(Object.keys(step.metrics).length,14);assert.deepEqual({step:step.label,...step.metrics},step.expected)}
    return {head:evidence.head,storeId:storeA,steps:evidence.steps.map(({label,metrics,independent,expected,diff}:any)=>({label,metrics,independent,expected,diff})),replays:evidence.replays,calls:evidence.calls.map(({name,status}:any)=>({name,status})),race:evidence.race,identity:evidence.identity,injected:evidence.injected,closing:evidence.closing,cashInput,receiptId:cashSale.id,reportCount:Object.keys(evidence.reports.exact_net_settlement).length};
}
