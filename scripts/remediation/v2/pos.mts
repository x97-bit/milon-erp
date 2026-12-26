import assert from 'node:assert/strict';
export default async function run({s,ctx,storeA,storeB,add,rows,date,key}:any) {
  const {salesRouter}=await import('../../../server/salesRouter.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {inventoryRouter}=await import('../../../server/inventoryRouter.ts');
  const sale=salesRouter.createCaller(ctx(storeA));
  await cashRegisterRouter.createCaller(ctx(storeA)).openSession({requestId:key(),openingBalanceIQD:0});
  const inventoryId=storeA+'-pos-unit-'+key();
  await add(s.inventory,[{id:inventoryId,storeId:storeA,productType:'accessory',name:storeA+' synthetic POS unit',quantity:3,purchaseCurrency:'IQD',purchasePriceDinar:15000,totalCostDinar:15000,salePriceDinar:25000,status:'in_stock',itemStatus:'ready',purchaseDate:date}]);
  const input={guest:true,sellerName:storeA+' cashier',customerName:'',saleDate:date,paymentMethod:'cash' as const,saleType:'cash' as const,requestId:key(),items:[{inventoryId,productType:'accessory' as const,name:storeA+' synthetic POS unit',quantity:1,priceDinar:25000}]};
  assert.deepEqual(await sale.receiptStatus(input),{state:'unknown'});
  const committed=await sale.create(input);
  const snapshot=async()=>({
    sales:await rows('SELECT id,status,totalPriceDinar FROM sales WHERE store_id=?',[storeA]),
    items:await rows('SELECT sale_id,quantity,price_dinar,purchase_cost_dinar FROM sale_items WHERE store_id=?',[storeA]),
    inventory:await rows('SELECT id,quantity,status FROM inventory WHERE store_id=?',[storeA]),
    cash:await rows('SELECT reference_id,amount_iqd,direction FROM cash_register_transactions WHERE store_id=?',[storeA]),
    journal:await rows('SELECT reference_id,debit_amount_iqd,description FROM journal_entries WHERE store_id=? AND entry_type=?',[storeA,'sale'])
  });
  const first=await snapshot();
  // Simulates reopening the application after the committed response was lost.
  const reopened=salesRouter.createCaller(ctx(storeA));
  const status=await reopened.receiptStatus(input);
  assert.equal(status.state,'committed');assert.equal(status.result!.id,committed.id);
  assert.equal((await reopened.create(input)).id,committed.id);
  assert.deepEqual(await snapshot(),first);
  assert.equal(first.sales.length,1);assert.equal(first.sales[0].status,'posted');assert.equal(first.sales[0].totalPriceDinar,25000);
  assert.equal(first.items.length,1);assert.equal(first.items[0].quantity,1);assert.equal(first.items[0].purchase_cost_dinar,15000);
  assert.equal(first.inventory[0].quantity,2);assert.equal(first.cash.length,1);assert.equal(first.cash[0].amount_iqd,25000);assert.equal(first.cash[0].reference_id,committed.id);
  assert.equal(first.journal.length,1);assert.equal(first.journal[0].debit_amount_iqd,25000);
  await assert.rejects(reopened.receiptStatus({...input,customerName:storeA+' conflicting intent'}),{code:'CONFLICT'});
  const otherActor=ctx(storeA);otherActor.user.userId=storeA+'-other-'+key();
  await assert.rejects(salesRouter.createCaller(otherActor).receiptStatus(input),{code:'CONFLICT'});
  assert.deepEqual(await salesRouter.createCaller(ctx(storeB)).receiptStatus(input),{state:'unknown'});
  assert.deepEqual(await snapshot(),first);
  assert.equal((await rows('SELECT id FROM sales WHERE store_id=?',[storeB])).length,0);
  // Identical contents are legitimate independent sales with a new identity.
  const independent=await reopened.create({...input,requestId:key()});assert.notEqual(independent.id,committed.id);
  const final=await snapshot();assert.equal(final.sales.length,2);assert.equal(final.cash.length,2);assert.equal(final.journal.length,2);assert.equal(final.inventory[0].quantity,1);
  // Final availability is rechecked inside the posting transaction, not trusted
  // from a prior picker page. These are tiny isolated lab fixtures; large POS
  // inventories/baskets are exercised by the separate synthetic unit tests.
  const inv=inventoryRouter.createCaller(ctx(storeA));
  const reservedId=storeA+'-pos-reserved-'+key(),foreignId=storeB+'-pos-foreign-'+key(),barcode='POS-'+key();
  const reservedRow={id:reservedId,storeId:storeA,productType:'accessory',name:'شاحن محجوز '+reservedId,barcode,quantity:5,reservedQuantity:4,purchaseCurrency:'IQD',purchasePriceDinar:15000,totalCostDinar:15000,salePriceDinar:25000,status:'in_stock',itemStatus:'ready',purchaseDate:date};
  await add(s.inventory,[reservedRow,{...reservedRow,id:foreignId,storeId:storeB,name:'متجر آخر',reservedQuantity:0}]);
  const found=await inv.findAvailableExact({code:barcode});assert.equal(found!.id,reservedId);assert.equal(found!.quantity-found!.reservedQuantity,1);
  assert.equal((await inventoryRouter.createCaller(ctx(storeB)).findAvailableExact({code:barcode}))!.id,foreignId);
  const arabic=await inv.searchAvailable({query:'شاحن محجوز '+reservedId,productType:'accessory'});
  assert.deepEqual(arabic.rows.map((r:any)=>r.id),[reservedId]);assert.ok(arabic.rows.length<=50);
  const offPage=await inv.availableByIds({ids:[inventoryId,reservedId,foreignId]});
  assert.deepEqual(new Set(offPage.map((r:any)=>r.id)),new Set([inventoryId,reservedId]));
  const reservedInput={...input,requestId:key(),items:[{...input.items[0],inventoryId:reservedId,name:reservedRow.name,quantity:2}]};
  const beforeRejected=await snapshot();
  await assert.rejects(reopened.create(reservedInput),{code:'CONFLICT'});
  assert.deepEqual(await snapshot(),beforeRejected);assert.deepEqual(await reopened.receiptStatus(reservedInput),{state:'unknown'});
  const availableInput={...reservedInput,requestId:key(),items:[{...reservedInput.items[0],quantity:1}]};
  const reservedSale=await reopened.create(availableInput);
  const reservedStock=await rows('SELECT quantity,reserved_quantity AS reservedQuantity FROM inventory WHERE store_id=? AND id=?',[storeA,reservedId]);
  assert.equal(reservedStock[0].quantity,4);assert.equal(reservedStock[0].reservedQuantity,4);
  assert.equal(await inv.findAvailableExact({code:barcode}),null);
  assert.deepEqual((await inv.availableByIds({ids:[reservedId]})).map((r:any)=>r.id),[]);
  const beforeReplay=await snapshot();assert.equal((await reopened.create(availableInput)).id,reservedSale.id);assert.deepEqual(await snapshot(),beforeReplay);
  // The original item now has only one unit; a stale two-unit basket cannot post.
  await assert.rejects(reopened.create({...input,requestId:key(),items:[{...input.items[0],quantity:2}]}),{code:'CONFLICT'});
  assert.deepEqual(await snapshot(),beforeReplay);
  return {verified:true,receipt:status,first,final,reservedStock,conflictRetained:true,actorAndStoreIsolation:true,readOnlyRecovery:true,stableRetryNoDuplicate:true,independentIdenticalSale:true,arabicSearch:true,barcodeIsolation:true,offPageRecovery:true,reservationLimit:true,fullyReservedExcluded:true,finalAvailabilityRollback:true,retryAfterStockChange:true};
}
