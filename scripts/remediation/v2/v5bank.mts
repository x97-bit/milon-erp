import assert from 'node:assert/strict';
/** Parent campaign only: isolated synthetic database, actual business callers, no payment providers. */
export default async function run({ctx,storeA,storeB,date,key}:any) {
  const old=process.env.XM_V2_DEVELOPMENT_GRANTS;
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['bank'],[storeB]:['bank']});
  try {
    const [{v2bankRouter},{cashRegisterRouter},{debtRouter},{suppliersListRouter,supplierPaymentsRouter,supplierPurchasesRouter},{accountingRouter}]=await Promise.all([
      import('../../../server/v2bankRouter.ts'),import('../../../server/cashRegisterRouter.ts'),import('../../../server/debtRouter.ts'),import('../../../server/supplierRouter.ts'),import('../../../server/accountingRouter.ts'),
    ]);
    const c=ctx(storeA),bank=v2bankRouter.createCaller(c),cash=cashRegisterRouter.createCaller(c),debt=debtRouter.createCaller(c),sup=suppliersListRouter.createCaller(c),pay=supplierPaymentsRouter.createCaller(c),acc=accountingRouter.createCaller(c);
    await cash.openSession({requestId:key(),openingBalanceIQD:500000});
    const create=(name:string,kind:'bank'|'wallet',openingAmount:string)=>bank.createAccount({requestId:key(),confirmed:true,name,kind,currency:'IQD',openingAmount,openingDate:date,openingReference:storeA+'-'+kind+'-opening',overdraftPolicy:'forbid'});
    const b=await create('بنك اصطناعي '+storeA,'bank','1000000'),w=await create('محفظة اصطناعية '+storeA,'wallet','300000');
    const account=(accountId:string,reference:string)=>({accountId,currency:'IQD' as const,reference,confirmed:true as const});
    const {customerDirectoryRouter}=await import('../../../server/customerDirectoryRouter.ts');
    const profile=await customerDirectoryRouter.createCaller(c).create({requestId:key(),name:'عميل بنك اصطناعي '+storeA,scope:'sale'});
    const customer=await debt.create({customerProfileId:profile.id,customerName:profile.name,currency:'IQD',totalAmount:250000,direction:'receivable'});
    const supplier=await sup.create({name:'مورد محفظة اصطناعي '+storeA,preferredCurrency:'IQD'});
    await supplierPurchasesRouter.createCaller(c).create({requestId:key(),supplierId:supplier.id,purchaseDate:date,productType:'accessory',name:'مخزون اصطناعي لبناء مستحق المورد',quantity:1,purchaseCurrency:'IQD',priceOriginal:100000,payment:{method:'credit'}});
    const collectionInput={requestId:key(),debtId:customer.id,customerProfileId:profile.id,amount:250000,paymentDate:date,paymentMethod:'transfer',bank:account(b.id,storeA+'-collection'),notes:'تحصيل اصطناعي موثق'};
    const collection=await debt.recordPayment(collectionInput);assert.deepEqual(await debt.recordPayment(collectionInput),collection);
    const supplierInput={requestId:key(),supplierId:supplier.id,paymentDate:date,paymentCurrency:'IQD' as const,amountOriginal:100000,paymentMethod:'bank_transfer' as const,reference:storeA+'-supplier-wire',bank:account(w.id,storeA+'-supplier-payment')};
    const payment=await pay.create(supplierInput);assert.deepEqual(await pay.create(supplierInput),payment);
    const expenseInput={requestId:key(),category:'other',description:'مصروف بنك اصطناعي',amountDinar:50000,expenseDate:date,paymentMethod:'transfer' as const,bank:account(b.id,storeA+'-expense')};
    const expense=await acc.expenses.create(expenseInput);assert.deepEqual(await acc.expenses.create(expenseInput),expense);
    assert.equal(collection.cashTransactionId,null);assert.equal(payment.cashTransactionId,null);assert.equal(expense.cashTransactionId,null);
    const balances=async()=>Object.fromEntries((await bank.list()).map(a=>[a.id,a.balance]));
    const before=await balances();assert.equal(Number(before[b.id]),1200000);assert.equal(Number(before[w.id]),200000);
    const statement=await bank.statement({accountId:b.id,from:date,to:date});assert.equal(Number(statement.closing),1200000);assert.ok(statement.history.every(e=>e.provenanceValid));
    await assert.rejects(()=>v2bankRouter.createCaller(ctx(storeB)).statement({accountId:b.id,from:date,to:date}));
    const reversalInput={requestId:key(),id:expense.id,reason:'عكس المصروف الاصطناعي الموثق',refundConfirmed:true as const};
    const reversal=await acc.expenses.reverse(reversalInput);assert.deepEqual(await acc.expenses.reverse(reversalInput),reversal);
    await assert.rejects(()=>acc.expenses.reverse({...reversalInput,requestId:key()}));
    const after=await balances();assert.equal(Number(after[b.id]),1250000);assert.equal(Number(after[w.id]),200000);
    const finalStatement=await bank.statement({accountId:b.id,from:date,to:date});assert.ok(finalStatement.history.every(e=>e.provenanceValid));
    const {getLiveTillBalance}=await import('../../../server/financePostingService.ts');
    const live=await getLiveTillBalance(storeA);assert.equal(Number((live as any).expectedIQD),500000);
    console.log('V5 BANK',JSON.stringify({cash:500000,before:{bank:1200000,wallet:200000},after:{bank:1250000,wallet:200000},replays:4,statementRows:finalStatement.history.length}));
    let pos=null;
    if(process.env.XM_DISPOSABLE_LAB){
      const {inventoryRouter}=await import('../../../server/inventoryRouter.ts');const {salesRouter}=await import('../../../server/salesRouter.ts');
      const item=await inventoryRouter.createCaller(c).create({requestId:key(),name:'ملحق تجريبي للدفع',productType:'accessory',quantity:5,purchaseCurrency:'IQD',purchasePriceDinar:1000,purchasePricePerUnit:1000});
      const sales=salesRouter.createCaller(c);
      const common={saleDate:date,sellerName:'Synthetic owner',paymentMethod:'electronic' as const,items:[{inventoryId:item.id,productType:'accessory' as const,name:'ملحق تجريبي للدفع',quantity:1,priceDinar:4000}]};
      const paid={...common,requestId:key(),saleType:'cash' as const,guest:true,customerName:'عميل عابر',paymentReference:key(),bank:account(b.id,key())};
      const full=await sales.create(paid);assert.equal((await sales.create(paid)).id,full.id);
      const partial={...common,requestId:key(),saleType:'partial' as const,customerProfileId:profile.id,customerName:profile.name,paidNow:1500,paymentReference:key(),bank:account(w.id,key())};
      await assert.rejects(()=>sales.create({...partial,requestId:key()}),(e:any)=>e.code==='CONFLICT'&&e.message.includes('رصيد العميل'));
      const {customerViewRouter}=await import('../../../server/customerViewRouter.ts');const balance=await customerViewRouter.createCaller(c).balance({id:profile.id});
      const reviewed={...partial,customerBalanceVersion:balance.version};const part=await sales.create(reviewed);assert.equal((await sales.create(reviewed)).id,part.id);
      const end=await balances();assert.equal(Number(end[b.id]),1254000);assert.equal(Number(end[w.id]),201500);assert.equal(Number((await getLiveTillBalance(storeA) as any).expectedIQD),500000);
      for(const accountId of [b.id,w.id])assert.ok((await bank.statement({accountId,from:date,to:date})).history.every(r=>r.provenanceValid));
      pos={cash:500000,bank:1254000,wallet:201500,replays:2,provenance:true};
    }
    return {pos,cash:500000,before,after,collection,payment,expense,reversal,statement:finalStatement};
  } finally { if(old===undefined) delete process.env.XM_V2_DEVELOPMENT_GRANTS; else process.env.XM_V2_DEVELOPMENT_GRANTS=old; }
}
