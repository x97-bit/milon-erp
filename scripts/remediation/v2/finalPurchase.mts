import assert from 'node:assert/strict';
import {PROPORTIONAL_PRETURN_POLICY as policy} from '../../../server/v5preturnPolicy.ts';
import {suppliersListRouter,supplierPurchasesRouter} from '../../../server/supplierRouter.ts';
import {cashRegisterRouter} from '../../../server/cashRegisterRouter.ts';
import {v2bankRouter} from '../../../server/v2bankRouter.ts';
import {v2freightRouter} from '../../../server/v2freightRouter.ts';
import {v2advancesRouter} from '../../../server/v2advancesRouter.ts';
import {v2preturnRouter} from '../../../server/v2preturnRouter.ts';

/** Use the existing multi-source landed-cost document as the common invoice
 * reference. All line IDs, costs and allocation commit under one operation. */
export default async function run({ctx,storeA,date,rows,key}:any){
  assert.ok(process.env.XM_DISPOSABLE_LAB);assert.equal(process.env.NODE_ENV,'test');
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['bank','preturn','advances','freight']});
  process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES=JSON.stringify({[storeA]:policy});
  const c=ctx(),cash=cashRegisterRouter.createCaller(c),bank=v2bankRouter.createCaller(c),buy=supplierPurchasesRouter.createCaller(c),freight=v2freightRouter.createCaller(c),funds=v2advancesRouter.createCaller(c),returns=v2preturnRouter.createCaller(c);
  await cash.openSession({requestId:key(),openingBalanceIQD:500000});
  const account=await bank.createAccount({requestId:key(),confirmed:true,name:'حساب الشراء',kind:'bank',currency:'IQD',openingAmount:'1000000',openingDate:date,openingReference:key(),overdraftPolicy:'forbid'});
  const supplier=await suppliersListRouter.createCaller(c).create({name:'مورد الفاتورة '+storeA,preferredCurrency:'IQD'});
  const supplierId=supplier.id,sourceRef=key(),base={approved:true as const,supplierId,effectiveDate:date,reason:'سلفة مورد موثقة للفـاتورة'};
  const fund=await funds.create({...base,requestId:key(),amount:'10000',kind:'cash_advance',sourceReference:key(),currency:'IQD'});
  const ref=key();const lines=[{productType:'phone',quantity:1,priceOriginal:100000,imei:'SER-'+storeA,payment:{method:'partial',paidAmount:20000,channel:'cash'}},{productType:'accessory',quantity:10,priceOriginal:10000,payment:{method:'partial',paidAmount:30000,channel:'bank_transfer',reference:ref,bank:{accountId:account.id,reference:ref,currency:'IQD',confirmed:true}}},{productType:'spare_part',quantity:5,priceOriginal:20000,payment:{method:'credit'}}];
  const carrier=key();const command={optIn:true,approved:true,requestId:key(),sourceRef,reason:'فاتورة أصلية موحدة بثلاثة أصناف وتكاليفها',
    lines:lines.map(line=>({...line,supplierId,name:'عينة '+line.productType,purchaseCurrency:'IQD',purchaseDate:date})),
    expectedAcquisitionUnits:['110000','110000','110000'],advance:{fundId:fund.id,index:2,amount:'10000',expectedRemaining:'95000'},
    components:['supplier-discount','shipping','handling'].map((kind,i)=>({id:key(),kind,amount:['15000','30000','15000'][i],treatment:'capitalize',payeeKind:i?'third-party':'supplier',partyId:i?carrier:supplierId,partyName:i?'الناقل':'مورد الفاتورة '+storeA,evidenceRef:key(),basis:'value'}))};
  await assert.rejects(buy.createInvoice({...command,requestId:key(),advance:{...command.advance,expectedRemaining:'94999'}} as any),/تغير المتبقي/);
  const [rolledBack]=await rows('SELECT (SELECT COUNT(*) FROM inventory WHERE store_id=?) items,(SELECT COUNT(*) FROM supplier_purchases WHERE store_id=?) purchases,(SELECT COUNT(*) FROM xm_inventory_ledger WHERE store_id=?) ledger,balance_iqd due FROM suppliers WHERE id=? AND store_id=?',[storeA,storeA,storeA,supplierId,storeA]);
  assert.deepEqual(Object.values(rolledBack).map(Number),[0,0,0,0]);assert.equal(Number((await cash.activeSession())?.expectedIQD),490000);assert.equal(Number((await bank.list())[0].balance),1000000);
  const cost=await buy.createInvoice(command as any);assert.deepEqual(await buy.createInvoice(command as any),cost);
  const {receipts,allocation:applied}=cost;assert.equal(applied?.cashEffect,'0');assert.equal(new Set(receipts.map(r=>r.id)).size,3);
  await assert.rejects(buy.createInvoice({...command,reason:'محتوى متغير بنفس الطلب'} as any));
  async function read(){
    const records=await rows('SELECT status,product_type,quantity,total_cost_dinar price FROM inventory WHERE store_id=? ORDER BY total_cost_dinar',[storeA]);
    assert.equal(records.length,3);const stock=records.filter((r:any)=>r.status==='in_stock');
    for(const row of records.filter((r:any)=>r.status!=='in_stock'))assert.deepEqual([row.status,row.product_type,Number(row.quantity)],['returned','phone',1]);
    const [balance]=await rows('SELECT balance_iqd balance FROM suppliers WHERE store_id=? AND id=?',[storeA,supplierId]);
    const [ledger]=await rows('SELECT SUM(valuation_delta_dinar) value FROM xm_inventory_ledger WHERE store_id=?',[storeA]);
    const [credits]=await rows("SELECT COALESCE(SUM(total_units-allocated_units),0) n FROM xm_v2_preturn_credits WHERE store_id=? AND status='active'",[storeA]);
    const actual=stock.reduce((n:number,r:any)=>n+Number(r.quantity)*Number(r.price),0);assert.equal(Number(ledger.value),actual);
    return {stock:stock.map((r:any)=>[Number(r.quantity),Number(r.price)]),value:actual,payable:Number(balance.balance),cash:Number((await cash.activeSession())?.expectedIQD),bank:Number((await bank.list())[0].balance),credit:Number(credits.n)};
  }
  const before=await read();assert.deepEqual(before,{stock:[[10,11000],[5,22000],[1,110000]],value:330000,payable:225000,cash:470000,bank:970000,credit:0});
  const statement=await funds.statement({supplierId});assert.equal(statement.reconciliation.IQD,0);
  const outstanding=statement.invoices.map((l:any)=>Number(l.remaining)).sort((a:number,b:number)=>a-b);assert.deepEqual(outstanding,[65000,75000,85000]);
  const carrierDue=(await freight.liabilities({optIn:true,partyId:carrier,currency:'IQD'})).balances[0].amountUnits;assert.equal(String(carrierDue),'45000');
  const stages=[];
  for(const [i,quantity,mode,reducePayable,futureCredit,value,payable] of [[1,2,'partial','9000','10000',308000,216000],[0,1,'full','75000','20000',220000,150000]] as const){
    const purchaseId=receipts[i].id;const src=await returns.source({optIn:true,policy,purchaseId});
    const intent={optIn:true as const,policy,requestId:key(),purchaseId,inventoryId:src.inventoryId,expectedSnapshot:src.snapshot,quantity,mode,effectiveDate:date,reducePayable,refund:'0',futureCredit,supplierReference:key(),reason:'استرداد موثق وذمة دائنة منفصلة'};
    const posted=await returns.create(intent);assert.deepEqual(await returns.create(intent),posted);assert.ok(posted.creditId);
    const after=await read();assert.deepEqual([after.value,after.payable,after.credit,after.cash,after.bank],[value,payable,Number(futureCredit),before.cash,before.bank]);
    const reverse={optIn:true as const,requestId:key(),id:posted.id,effectiveDate:date,reason:'عودة بضاعة فعلية وإلغاء الإشعار',physicallyReceived:true as const};const result=await returns.reverse(reverse);assert.deepEqual(await returns.reverse(reverse),result);const restored=await read();assert.deepEqual(restored,before);stages.push({mode,after,restored});
  }
  return {sourceRef,document:cost.id,policy,receiptCount:receipts.length,scope:'one atomic invoice, three native lines; supplier advance pre-funded',rolledBack,replayed:true,changedRequestRejected:true,scopeDetail:'same DB transaction',before,outstanding,carrierDue,stages};
}
