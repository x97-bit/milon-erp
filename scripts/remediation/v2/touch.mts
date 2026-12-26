import assert from 'node:assert/strict';
export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any){
  const {supplierPaymentsRouter,supplierPurchasesRouter,suppliersListRouter}=await import('../../../server/supplierRouter.ts');
  const supplierId=storeA+'-touch-supplier',otherSupplierId=storeB+'-touch-supplier';
  await add(s.suppliers,[{id:supplierId,storeId:storeA,name:storeA+' مورد اصطناعي',preferredCurrency:'IQD',balanceIQD:120000,balanceUSD:'0'},{id:otherSupplierId,storeId:storeB,name:storeB+' مورد معزول',preferredCurrency:'IQD'}]);
  await add(s.supplierPurchases,[{id:storeA+'-touch-purchase',storeId:storeA,userId:storeA+'-actor',supplierId,purchaseDate:date,productType:'accessory',name:storeA+' بند اصطناعي',quantity:2,purchaseCurrency:'IQD',priceOriginal:'60000',priceIQD:60000}]);
  const reader=storeA+'-touch-reader',denied=storeA+'-touch-denied';
  await add(s.userPermissions,[{id:storeA+'-touch-perms',userId:reader,purchasesView:true,purchasesManage:false,suppliersView:true,suppliersManage:false,accountingView:false},{id:storeA+'-touch-deny-perms',userId:denied,purchasesView:false,purchasesManage:false,suppliersView:true,suppliersManage:false,accountingView:false}]);
  const limited=ctx(storeA);limited.user.role='user';limited.user.userId=reader;
  const forbidden=ctx(storeA);forbidden.user.role='user';forbidden.user.userId=denied;
  const snapshot=async()=>({supplier:await rows('SELECT id,preferred_currency,balance_iqd,balance_usd FROM suppliers WHERE store_id=?',[storeA]),purchases:await rows('SELECT * FROM supplier_purchases WHERE store_id=?',[storeA]),payments:await rows('SELECT * FROM supplier_payments WHERE store_id=?',[storeA]),cash:await rows('SELECT * FROM cash_register_transactions WHERE store_id=?',[storeA]),journal:await rows('SELECT * FROM journal_entries WHERE store_id=?',[storeA]),inventory:await rows('SELECT * FROM inventory WHERE store_id=?',[storeA])});
  const before=await snapshot();
  const directory=await suppliersListRouter.createCaller(limited).list();assert.equal(directory.length,1);assert.equal(directory[0].id,supplierId);assert.equal(directory[0].preferredCurrency,'IQD');
  const purchases=await supplierPurchasesRouter.createCaller(limited).list({page:1,limit:50,supplierId});assert.equal(purchases.items.length,1);assert.equal(purchases.items[0].supplierId,supplierId);
  const statement=await supplierPaymentsRouter.createCaller(limited).accountStatement({supplierId,dateFrom:date,dateTo:date});assert.equal(statement.summary.closingBalanceIQD,120000);assert.equal(statement.timeline.length,1);
  await assert.rejects(supplierPaymentsRouter.createCaller(limited).accountStatement({supplierId:otherSupplierId}),{code:'NOT_FOUND'});
  await assert.rejects(supplierPaymentsRouter.createCaller(ctx(storeB)).accountStatement({supplierId}),{code:'NOT_FOUND'});
  await assert.rejects(supplierPaymentsRouter.createCaller(limited).accountStatement({supplierId:storeA+'-absent'}),{code:'NOT_FOUND'});
  await assert.rejects(supplierPaymentsRouter.createCaller(forbidden).accountStatement({supplierId}),{code:'FORBIDDEN'});
  await assert.rejects(supplierPaymentsRouter.createCaller(limited).create({requestId:key(),supplierId,paymentDate:date,paymentCurrency:'IQD',amountOriginal:1000,paymentMethod:'cash'}),{code:'FORBIDDEN'});
  assert.deepEqual(await snapshot(),before);
  return {verified:true,method:'real isolated MySQL tRPC createCaller, no HTTP; separate from browser synthetic RPC fixture',supplierId,restricted:{purchasesView:true,purchasesManage:false,accountingView:false,suppliersManage:false},directorySameSupplier:true,purchasesSameSupplier:true,statementRows:statement.timeline.length,closingBalanceIQD:statement.summary.closingBalanceIQD,noFinancialOrInventoryWrites:true,preferredCurrencyPreserved:'IQD',unknownAndOtherStoreRejected:true,unauthorizedReadAndMutationRejected:true,limitations:['No physical phone or screen-reader audio','No native Electron test']};
}
