import assert from 'node:assert/strict';
import {and,eq} from 'drizzle-orm';
export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any){
  const {v2freightRouter}=await import('../../../server/v2freightRouter.ts');
  const {assertNoActiveFreight}=await import('../../../server/v2freightGuard.ts');
  const {lockStoreFinance}=await import('../../../server/storeFinanceLock.ts');
  const {v2bankRouter}=await import('../../../server/v2bankRouter.ts');
  const {db}=await import('../../../server/db.ts');
  const guardedRewrite=async(id:string,cost:number)=>db.transaction(async tx=>{await lockStoreFinance(storeA,tx);await assertNoActiveFreight(tx,storeA,{inventoryId:id});await tx.update(s.inventory).set({totalCostDinar:cost}).where(and(eq(s.inventory.id,id),eq(s.inventory.storeId,storeA)));});
  const {inventoryRouter}=await import('../../../server/inventoryRouter.ts');
  const {salesRouter}=await import('../../../server/salesRouter.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {customerDirectoryRouter}=await import('../../../server/customerDirectoryRouter.ts');
  const {accountingRouter}=await import('../../../server/accountingRouter.ts');
  const {clearPermissionsCache}=await import('../../../server/permissionMiddleware.ts');
  const api=v2freightRouter.createCaller(ctx(storeA)),other=v2freightRouter.createCaller(ctx(storeB)),supplierId=storeA+'-supplier';
  const later='2027-01-10',evidence:any={checks:[],limits:[]};
  const check=(name:string)=>{evidence.checks.push(name);console.log('PASS freight '+name);};
  const attempt=(change:any={})=>({optIn:true as const,supplierId,sourceRef:storeA+'-cost-main',effectiveDate:date,currency:'IQD' as const,reason:'تخصيص شحن وخصم موثق في المختبر',lines:[{purchaseId:storeA+'-p-main'}],components:[{id:storeA+'-shipping',kind:'shipping',amount:'100000',treatment:'capitalize',payeeKind:'third-party',partyId:storeA+'-carrier',partyName:'ناقل اصطناعي موثق',evidenceRef:storeA+'-carrier-invoice',basis:'value'},{id:storeA+'-discount',kind:'supplier-discount',amount:'50000',treatment:'capitalize',payeeKind:'supplier',partyId:supplierId,partyName:'مورد اصطناعي',evidenceRef:storeA+'-discount-note',basis:'value'}],...change});
  process.env.XM_V2_DEVELOPMENT_GRANTS='{}';
  await assert.rejects(api.list({optIn:true}),{code:'FORBIDDEN'});check('server OFF blocks new capability');
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['freight','bank'],[storeB]:['freight']});
  await assert.rejects(api.list({optIn:false} as any),{code:'BAD_REQUEST'});check('UI opt-in required in server DTO');
  await add(s.suppliers,[{id:supplierId,storeId:storeA,name:'مورد اصطناعي',preferredCurrency:'IQD',balanceIQD:2000000,balanceUSD:'0'}]);
  async function fixture(slug:string,quantity=10,currency='IQD',unit='200000',unitIQD=200000,status='in_stock'){
    const p=storeA+'-p-'+slug,i=storeA+'-i-'+slug;
    await add(s.supplierPurchases,[{id:p,storeId:storeA,supplierId,purchaseDate:date,productType:'accessory',name:'بضاعة اصطناعية '+slug,quantity,purchaseCurrency:currency,priceOriginal:unit,priceIQD:unitIQD,priceUSD:currency==='USD'?unit:'0',exchangeRateAtPurchase:currency==='USD'?'1500':'1',status}]);
    await add(s.inventory,[{id:i,storeId:storeA,purchaseId:p,supplierId,productType:'accessory',name:'بضاعة اصطناعية '+slug,quantity,purchaseCurrency:currency,purchasePricePerUnit:unit,purchasePriceOriginal:unit,purchasePriceDinar:unitIQD,purchasePriceUSD:currency==='USD'?unit:'0',totalCostDinar:unitIQD,exchangeRateAtPurchase:currency==='USD'?'1500':'1',status,itemStatus:'ready',purchaseDate:date}]);
    await add(s.inventoryMovements,[{id:storeA+'-receipt-'+slug,storeId:storeA,inventoryItemId:i,productType:'accessory',productName:'بضاعة اصطناعية '+slug,movementType:'in',quantity,source:'purchase',destination:'inventory',referenceType:'purchase',referenceId:p,movementDate:date}]);
    return {p,i};
  }
  const main=await fixture('main');
  const rawBefore=await rows('SELECT * FROM supplier_purchases WHERE id=?',[main.p]);
  const finance=async()=>({sup:await rows('SELECT balance_iqd,balance_usd FROM suppliers WHERE id=?',[supplierId]),stock:await rows('SELECT id,quantity,total_cost_dinar,purchase_price_usd FROM inventory WHERE store_id=? ORDER BY id',[storeA]),docs:await rows('SELECT id,kind FROM xm_v2_freight_documents WHERE store_id=? ORDER BY id',[storeA]),alloc:await rows('SELECT * FROM xm_v2_freight_allocations WHERE store_id=? ORDER BY id',[storeA]),liabilities:await rows('SELECT * FROM xm_v2_freight_liabilities WHERE store_id=? ORDER BY id',[storeA]),ledger:await rows("SELECT * FROM xm_inventory_ledger WHERE store_id=? AND source_type='v2freight' ORDER BY id",[storeA]),expenses:await rows('SELECT * FROM expenses WHERE store_id=? ORDER BY id',[storeA]),receipts:await rows("SELECT id FROM xm_operation_receipts WHERE store_id=? AND operation_type LIKE 'v2freight.%' ORDER BY id",[storeA])});
  const start=await finance(),preview=await api.preview(attempt());
  assert.equal(preview.lines[0].acquisitionUnits,'2050000');assert.equal(preview.lines[0].snapshot.afterIQD,205000);assert.deepEqual(await finance(),start);check('preview exact 2,050,000 and zero writes');
  await assert.rejects(other.preview(attempt()),{code:'NOT_FOUND'});assert.deepEqual(await other.list({optIn:true}),[]);check('cross-store source and reads isolated');
  const employee=ctx(storeA);employee.user.role='user';employee.user.userId=storeA+'-employee';
  await assert.rejects(v2freightRouter.createCaller(employee).post({...attempt(),requestId:key(),expectedSnapshot:preview.snapshot}),{code:'FORBIDDEN'});check('existing permissions enforced');
  const input={...attempt(),requestId:key(),expectedSnapshot:preview.snapshot},getConn=pool.getConnection,restores:Array<()=>void>=[];let fault='';
  pool.getConnection=async()=>{const cn=await getConn.call(pool),q=cn.query;cn.query=async function(...args:any[]){const sql=String(args[0]?.sql??args[0]);if(!fault&&/^insert into `xm_v2_freight_liabilities`/i.test(sql)){try{await q.call(cn,'SELECT rem25_missing_freight_column FROM inventory LIMIT 0')}catch(e:any){fault=e.code;throw e;}}return q.apply(cn,args);};restores.push(()=>{cn.query=q;});return cn;};
  try{await assert.rejects(api.post(input));}finally{pool.getConnection=getConn;restores.forEach(f=>f());}
  assert.equal(fault,'ER_BAD_FIELD_ERROR');assert.deepEqual(await finance(),start);check('failure after inventory/supplier writes rolls back all effects and receipt');
  const posted=await api.post(input),committed=await finance();
  assert.equal(committed.sup[0].balance_iqd,1950000);assert.equal(committed.stock[0].total_cost_dinar,205000);assert.equal(committed.docs.length,1);assert.equal(committed.alloc.length,1);assert.equal(committed.liabilities.length,2);assert.equal(committed.expenses.length,0);assert.deepEqual(await rows('SELECT * FROM supplier_purchases WHERE id=?',[main.p]),rawBefore);
  assert.equal(committed.ledger.length,1);assert.equal(committed.ledger[0].valuation_delta_dinar,'50000');assert.equal(committed.ledger[0].signed_delta,0);assert.equal(committed.ledger[0].physical_delta,0);assert.equal(committed.ledger[0].ownership_delta,0);assert.equal(committed.ledger[0].reservation_delta,0);check('shared stock ledger recognizes valuation only with zero quantity effects');
  await assert.rejects(guardedRewrite(main.i,200001),{code:'CONFLICT'});assert.deepEqual(await finance(),committed);check('actual guarded SQL cost rewrite rejects active freight with no effects');
  const liab=await api.liabilities({optIn:true,currency:'IQD'});assert.equal(liab.balances.find((p:any)=>p.partyId===storeA+'-carrier')?.amountUnits,'100000');assert.equal(liab.balances.find((p:any)=>p.partyId===supplierId)?.amountUnits,'-50000');check('post exact cost, supplier reduction, documented third-party liability, original immutable');
  assert.deepEqual(await api.post(input),posted);assert.deepEqual(await finance(),committed);await assert.rejects(api.post({...input,reason:'different payload'}),{code:'CONFLICT'});check('lost-response replay is exact and different payload rejected');
  employee.user.userId=ctx(storeA).user.userId;clearPermissionsCache(employee.user.userId);await assert.rejects(v2freightRouter.createCaller(employee).post(input),{code:'FORBIDDEN'});assert.deepEqual(await finance(),committed);check('role change blocks recovery without duplicate posting');
  const cash=cashRegisterRouter.createCaller(ctx(storeA));await cash.openSession({requestId:key(),openingBalanceIQD:0});
  await add(s.accountingPeriods,[{id:storeA+'-closed-original',storeId:storeA,periodStart:date,periodEnd:date,status:'closed',closingNotes:'مختبر'}]);
  assert.deepEqual(await api.post(input),posted);await assert.rejects(api.preview(attempt({sourceRef:storeA+'-closed-new'})),{code:'CONFLICT'});check('closed original period rejects new write, committed recovery allowed');
  const ri={optIn:true as const,id:posted.id,effectiveDate:later,reason:'عكس في فترة لاحقة موثقة',requestId:key()},reversed=await api.reverse(ri);
  assert.deepEqual(await api.reverse(ri),reversed);await assert.rejects(api.reverse({...ri,requestId:key()}),{code:'CONFLICT'});
  const afterReverse=await finance();assert.equal(afterReverse.sup[0].balance_iqd,2000000);assert.equal(afterReverse.stock[0].total_cost_dinar,200000);assert.equal(afterReverse.docs.length,2);assert.equal(afterReverse.liabilities.reduce((sum:number,l:any)=>sum+Number(l.amount_units),0),0);
  assert.equal(afterReverse.ledger.length,2);assert.equal(afterReverse.ledger.reduce((sum:number,l:any)=>sum+Number(l.valuation_delta_dinar),0),0);assert.ok(afterReverse.ledger.every((l:any)=>l.signed_delta===0));
  const historical=await api.liabilities({optIn:true,currency:'IQD',asOf:date}),current=await api.liabilities({optIn:true,currency:'IQD',asOf:later});assert.equal(historical.balances.find((p:any)=>p.partyId===storeA+'-carrier').amountUnits,'100000');assert.ok(current.balances.every((p:any)=>p.amountUnits==='0'));check('later reversal preserves original date liability and cancels current balance once');
  await guardedRewrite(main.i,200001);assert.equal((await rows('SELECT total_cost_dinar FROM inventory WHERE id=?',[main.i]))[0].total_cost_dinar,200001);await guardedRewrite(main.i,200000);check('actual authorized reversal releases guarded SQL write without removing history');
  await fixture('expense',1);const exp=attempt({sourceRef:storeA+'-expense-source',effectiveDate:later,lines:[{purchaseId:storeA+'-p-expense'}],components:[{...attempt().components[0],id:storeA+'-capital',amount:'100'},{...attempt().components[0],id:storeA+'-expense',kind:'third-party-expense',amount:'50',treatment:'expense',partyId:storeA+'-handler',partyName:'طرف تحميل مستقل'}]});
  const ep=await api.preview(exp),er=await api.post({...exp,expectedSnapshot:ep.snapshot,requestId:key()});
  let expenses=await rows('SELECT amount_dinar,payment_method FROM expenses WHERE store_id=?',[storeA]);assert.deepEqual(expenses,[{amount_dinar:50,payment_method:'accrual'}]);assert.equal((await rows('SELECT total_cost_dinar FROM inventory WHERE id=?',[storeA+'-i-expense']))[0].total_cost_dinar,200100);
  await api.reverse({optIn:true,id:er.id,effectiveDate:'2027-02-10',reason:'عكس مصروف الاستحقاق',requestId:key()});expenses=await rows('SELECT amount_dinar FROM expenses WHERE store_id=?',[storeA]);assert.equal(expenses.reduce((sum:number,e:any)=>sum+e.amount_dinar,0),0);assert.equal(expenses.length,2);check('expense-only recognition, capitalization excluded, dated expense reversal');
  await fixture('usd',2,'USD','10.00',15000);const usd=attempt({sourceRef:storeA+'-usd-source',effectiveDate:later,currency:'USD',lines:[{purchaseId:storeA+'-p-usd'}],components:[{...attempt().components[0],id:storeA+'-usd-component',amount:'0.02'}]});const up=await api.preview(usd);assert.equal(up.lines[0].snapshot.afterIQD,15015);const ur=await api.post({...usd,requestId:key(),expectedSnapshot:up.snapshot});assert.equal((await rows('SELECT purchase_price_usd FROM inventory WHERE id=?',[storeA+'-i-usd']))[0].purchase_price_usd,'10.01');await api.reverse({optIn:true,id:ur.id,effectiveDate:later,reason:'عكس دولار مستقل',requestId:key()});check('USD cents and exact historical FX preserve currency independence');
  const fractional=attempt({...usd,sourceRef:storeA+'-fraction',components:[{...usd.components[0],amount:'0.01'}]});await assert.rejects(api.preview(fractional),{code:'CONFLICT'});check('unrepresentable unit/FX remainder rejected rather than rounded');
  const raceFixture=await fixture('race',1);const race=attempt({sourceRef:storeA+'-race',effectiveDate:later,lines:[{purchaseId:raceFixture.p}],components:[{...attempt().components[0],amount:'100'}]});const rp=await api.preview(race),raceInput={...race,requestId:key(),expectedSnapshot:rp.snapshot};
  const threads:number[]=[];let release!:()=>void;const barrier=new Promise<void>(resolve=>release=resolve),timer=setTimeout(release,8000);let overlap=false;
  pool.getConnection=async()=>{const cn=await getConn.call(pool);if(threads.length<2){threads.push(cn.threadId);if(threads.length===2){overlap=true;release();}await barrier;if(threads.length<2){cn.release();throw Error('No independent overlap');}}return cn;};
  const raced=await Promise.all([api.post(raceInput),api.post(raceInput)]).finally(()=>{pool.getConnection=getConn;clearTimeout(timer);});assert.ok(overlap);assert.equal(new Set(threads).size,2);assert.deepEqual(raced[0],raced[1]);assert.equal((await rows('SELECT id FROM xm_v2_freight_documents WHERE store_id=? AND source_ref=?',[storeA,race.sourceRef])).length,1);check('two real independent connections same request post once');evidence.concurrency={threads,overlap,documentId:raced[0].id};
  await fixture('reserved',1);await conn.query('UPDATE inventory SET reserved_quantity=1 WHERE id=?',[storeA+'-i-reserved']);await assert.rejects(api.preview(attempt({sourceRef:storeA+'-reserved',effectiveDate:later,lines:[{purchaseId:storeA+'-p-reserved'}]})),{code:'CONFLICT'});
  await fixture('sold',1,'IQD','200000',200000,'sold');await assert.rejects(api.preview(attempt({sourceRef:storeA+'-sold',effectiveDate:later,lines:[{purchaseId:storeA+'-p-sold'}]})),{code:'CONFLICT'});check('reserved or sold inventory cannot be revalued');
  const stale=await fixture('stale',1),sp=attempt({sourceRef:storeA+'-stale',effectiveDate:later,lines:[{purchaseId:stale.p}],components:[{...attempt().components[0],amount:'100'}]}),snap=await api.preview(sp);await conn.query('UPDATE inventory SET total_cost_dinar=200001 WHERE id=?',[stale.i]);await assert.rejects(api.post({...sp,requestId:key(),expectedSnapshot:snap.snapshot}),{code:'CONFLICT'});check('stale preview prevents changed-source posting');
  const channelFixture=await fixture('channels',1),longRefA='a'.repeat(160),longRefB='b'.repeat(160),carrierId=storeA+'-all-channels-carrier';
  const carrier={...attempt().components[0],partyId:carrierId,partyName:'ناقل جميع القنوات'};
  const channels=attempt({sourceRef:storeA+'-channels',effectiveDate:later,lines:[{purchaseId:channelFixture.p}],components:[
    {...carrier,id:'a-shipping',amount:'100',evidenceRef:longRefA},
    {...carrier,id:'b-handling',kind:'handling',amount:'20',evidenceRef:longRefB},
    {...attempt().components[0],id:'c-transport',kind:'transportation',payeeKind:'supplier',partyId:supplierId,partyName:'مورد اصطناعي',amount:'30'},
    {...carrier,id:'d-other',kind:'other-eligible',amount:'40'},
    {...carrier,id:'e-service',kind:'third-party-expense',treatment:'expense',amount:'50'},
    {...attempt().components[1],id:'f-discount',amount:'10'},
  ]});
  const cashBeforeChannels=await rows('SELECT * FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]);
  const channelOriginal=await rows('SELECT * FROM supplier_purchases WHERE id=?',[channelFixture.p]);
  const supplierBeforeChannels=(await rows('SELECT balance_iqd FROM suppliers WHERE store_id=? AND id=?',[storeA,supplierId]))[0].balance_iqd;
  const cp=await api.preview(channels);assert.equal(cp.capitalizedUnits,'180');assert.equal(cp.expenseUnits,'50');assert.equal(cp.supplierDeltaUnits,'20');assert.equal(cp.thirdPartyUnits,'210');
  const cd=await api.post({...channels,requestId:key(),expectedSnapshot:cp.snapshot});
  const channelStatement=await api.liabilities({optIn:true,currency:'IQD',partyId:carrierId,asOf:later});
  assert.equal(channelStatement.cashUnits,'0');assert.equal(channelStatement.balances[0].amountUnits,'210');assert.equal(channelStatement.entries.length,1);
  const ce=channelStatement.entries[0];assert.equal(ce.sourceRef,channels.sourceRef);assert.equal(ce.documentKind,'post');assert.equal(ce.capitalizedUnits,'160');assert.equal(ce.expenseUnits,'50');assert.equal(ce.runningBalanceUnits,'210');assert.equal(ce.components.length,4);
  assert.deepEqual(ce.evidenceRefs.slice(0,2),[longRefA,longRefB]);assert.equal(ce.components.find((c:any)=>c.id==='e-service')?.treatment,'expense');
  const channelExpenses=await rows('SELECT amount_dinar,payment_method FROM expenses WHERE store_id=? AND reference=?',[storeA,cd.id]);assert.deepEqual(channelExpenses,[{amount_dinar:50,payment_method:'accrual'}]);
  assert.equal((await rows('SELECT total_cost_dinar FROM inventory WHERE store_id=? AND id=?',[storeA,channelFixture.i]))[0].total_cost_dinar,200180);
  assert.equal((await rows('SELECT balance_iqd FROM suppliers WHERE store_id=? AND id=?',[storeA,supplierId]))[0].balance_iqd,supplierBeforeChannels+20);
  assert.deepEqual(await rows('SELECT * FROM supplier_purchases WHERE id=?',[channelFixture.p]),channelOriginal);assert.deepEqual(await rows('SELECT * FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]),cashBeforeChannels);
  await assert.rejects(api.preview({...channels,sourceRef:storeA+'-channels-duplicate'}),{code:'CONFLICT'});
  const bankApi=v2bankRouter.createCaller(ctx(storeA));
  const paymentAccount=await bankApi.createAccount({confirmed:true,requestId:key(),name:'حساب سداد ناقل '+storeA,kind:'bank',currency:'IQD',openingAmount:'1000',openingDate:later,openingReference:storeA+'-freight-bank-opening',overdraftPolicy:'forbid'});
  const settlementInput={optIn:true as const,requestId:key(),documentId:cd.id,partyId:carrierId,amount:'100',channel:'bank_transfer' as const,accountId:paymentAccount.id,effectiveDate:later,reference:storeA+'-carrier-bank-payment',reason:'سداد جزئي موثق لمطالبة الناقل فقط'};
  const settled=await api.settle(settlementInput);
  assert.deepEqual(await api.settle(settlementInput),settled);
  const afterPayment=await api.liabilities({optIn:true,currency:'IQD',partyId:carrierId,asOf:later});
  assert.equal(afterPayment.balances[0].amountUnits,'110');assert.equal(afterPayment.bankUnits,'-100');assert.equal(afterPayment.cashUnits,'0');
  assert.equal(afterPayment.entries.find((e:any)=>e.documentKind==='settlement')?.capitalizedUnits,'0');assert.equal(afterPayment.entries.find((e:any)=>e.documentKind==='settlement')?.expenseUnits,'0');
  assert.equal((await rows('SELECT total_cost_dinar FROM inventory WHERE store_id=? AND id=?',[storeA,channelFixture.i]))[0].total_cost_dinar,200180);
  assert.equal((await rows('SELECT signed_amount FROM xm_v2_bank_movements WHERE store_id=? AND operation_id=?',[storeA,settled.id]))[0].signed_amount,'-100.00');
  await assert.rejects(api.settle({...settlementInput,requestId:key(),reference:storeA+'-carrier-overpay',amount:'111'}),{code:'CONFLICT'});
  await assert.rejects(api.reverse({optIn:true,id:cd.id,effectiveDate:later,reason:'يمنع العكس قبل عكس السداد',requestId:key()}),{code:'CONFLICT'});
  const undoInput={optIn:true as const,requestId:key(),id:settled.id,effectiveDate:later,reference:storeA+'-carrier-bank-undo',reason:'عكس السداد إلى الحساب الأصلي'};
  const paymentUndo=await api.reverseSettlement(undoInput);assert.deepEqual(await api.reverseSettlement(undoInput),paymentUndo);
  await assert.rejects(api.reverseSettlement({...undoInput,requestId:key(),reference:storeA+'-carrier-bank-undo-again'}),{code:'CONFLICT'});
  const afterUndo=await api.liabilities({optIn:true,currency:'IQD',partyId:carrierId,asOf:later});assert.equal(afterUndo.balances[0].amountUnits,'210');assert.equal(afterUndo.bankUnits,'0');
  assert.deepEqual(await rows('SELECT * FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]),cashBeforeChannels);
  evidence.settlement={settled,paymentUndo,afterPayment,afterUndo};check('linked bank settlement exact replay, overpayment rejection, reversal dependency and source-only statement without expense duplication');
  await api.reverse({optIn:true,id:cd.id,effectiveDate:'2027-02-10',reason:'عكس جميع قنوات تكلفة الوصول',requestId:key()});
  const channelHistorical=await api.liabilities({optIn:true,currency:'IQD',partyId:carrierId,asOf:later}),channelCurrent=await api.liabilities({optIn:true,currency:'IQD',partyId:carrierId,asOf:'2027-02-10'});
  assert.equal(channelHistorical.balances[0].amountUnits,'210');assert.equal(channelCurrent.balances[0].amountUnits,'0');assert.equal(channelCurrent.entries.length,4);const costUndo=channelCurrent.entries.find((e:any)=>e.documentKind==='reverse');assert.equal(costUndo.reversesId,cd.id);assert.equal(costUndo.expenseUnits,'-50');assert.equal(costUndo.capitalizedUnits,'-160');
  assert.equal((await rows('SELECT balance_iqd FROM suppliers WHERE store_id=? AND id=?',[storeA,supplierId]))[0].balance_iqd,supplierBeforeChannels);
  assert.equal((await rows('SELECT total_cost_dinar FROM inventory WHERE store_id=? AND id=?',[storeA,channelFixture.i]))[0].total_cost_dinar,200000);
  assert.deepEqual(await rows('SELECT * FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]),cashBeforeChannels);evidence.channels={documentId:cd.id,statement:channelStatement,historical:channelHistorical,current:channelCurrent,expense:channelExpenses};check('all cost channels reconcile source, full evidence, statement, expense-only recognition and dated reversal without cash');
  await accountingRouter.createCaller(ctx(storeA)).periods.reopen({id:storeA+'-closed-original',reason:'إعادة فتح مختبرية موثقة لتاريخ جلسة القاصة قبل اختبار البيع اللاحق'});
  const customer=await customerDirectoryRouter.createCaller(ctx(storeA)).create({name:'عميل كلفة وصول',scope:'sale',requestId:key()});
  const sale=await salesRouter.createCaller(ctx(storeA)).create({requestId:key(),sellerName:'مختبر',customerName:'عميل كلفة وصول',customerProfileId:customer.id,saleDate:later,paymentMethod:'cash',saleType:'cash',items:[{inventoryId:raceFixture.i,productType:'accessory',name:'بضاعة اصطناعية',quantity:1,priceDinar:250000,priceUSD:0}]});
  const saleCosts=await rows('SELECT purchase_cost_dinar,quantity FROM sale_items WHERE store_id=? AND sale_id=?',[storeA,sale.id]);assert.equal(saleCosts[0].purchase_cost_dinar,200100);await assert.rejects(api.reverse({optIn:true,id:raced[0].id,effectiveDate:'2027-02-10',reason:'لا يجوز إفساد تكلفة بيع لاحق',requestId:key()}),{code:'CONFLICT'});assert.deepEqual(await rows('SELECT purchase_cost_dinar,quantity FROM sale_items WHERE store_id=? AND sale_id=?',[storeA,sale.id]),saleCosts);check('actual subsequent sale snapshots landed cost and blocks reversal after sale');
  const beforeOff=await finance();process.env.XM_V2_DEVELOPMENT_GRANTS='{}';await assert.rejects(api.post(input),{code:'FORBIDDEN'});assert.deepEqual(await finance(),beforeOff);check('OFF rollback preserves existing financial state');
  evidence.original={purchase:main.p,sourceCost:preview.lines[0].productUnits,capitalized:preview.capitalizedUnits,acquisition:preview.lines[0].acquisitionUnits,supplierAfter:committed.sup[0].balance_iqd,carrier:historical.balances,ledger:committed.ledger};evidence.afterReversal={supplier:afterReverse.sup[0],stock:afterReverse.stock,documents:afterReverse.docs,ledger:afterReverse.ledger};evidence.sale={id:sale.id,costs:saleCosts};evidence.noFreightCash=await rows("SELECT count(*) n FROM cash_register_transactions WHERE store_id=? AND reference_id IN (SELECT id FROM xm_v2_freight_documents WHERE store_id=?)",[storeA,storeA]);assert.equal(Number(evidence.noFreightCash[0].n),0);evidence.limits=['No native/browser acceptance from this database probe','Revaluation limited to untouched eligible stock and representable per-unit IQD/USD','Third-party settlement excluded; documented accrual only'];return evidence;
}
