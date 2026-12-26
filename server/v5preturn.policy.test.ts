import { beforeEach, describe, it, expect, vi } from 'vitest';
vi.mock('./db',()=>({schema:{},db:{}}));
const {calculateFreight}=await import('./v2freightCost');
const {PROPORTIONAL_PRETURN_POLICY:policy,validatePreturnFreightBasis,proportionalPreturnEnabled,preturnProportionalCalculation,validatePersistedPreturnPolicy}=await import('./v5preturnPolicy');
const {advanceCommercialAdjustments,advanceStatementCorrections}=await import('./v2advancesCommercial');
const {buildSupplierStatement}=await import('./supplierStatement');
const {preturnPreview}=await import('../client/src/components/v2/preturnPreview');
export function fixture(){
  const purchase={id:'p',storeId:'a',supplierId:'s',purchaseCurrency:'IQD',quantity:10,priceOriginal:'200000',priceIQD:200000,productType:'accessory',imei:null,purchaseDate:'2026-12-20',status:'in_stock',correctionCount:0};
  const stock={id:'i',storeId:'a',supplierId:'s',purchaseId:'p',purchaseCurrency:'IQD',quantity:10,productType:'accessory',imei:null,totalCostDinar:200000,purchasePriceDinar:200000,status:'in_stock',itemStatus:'ready',reservedQuantity:0};
  const common={basis:'value' as const,evidenceRef:'document-evidence',partyName:'Synthetic party',treatment:'capitalize' as const};
  const result=calculateFreight('s','a','IQD',[{purchaseId:'p',inventoryId:'i',quantity:10,productUnits:2000000n}],[{...common,id:'discount',kind:'supplier-discount',amount:'50000',payeeKind:'supplier',partyId:'s'},{...common,id:'shipping',kind:'shipping',amount:'100000',payeeKind:'third-party',partyId:'carrier'}],'source-document');
  const snapshot={purchase,stock,receiptId:'receipt',quantity:10,beforeIQD:200000,afterIQD:205000};
  const payload={...result,lines:result.lines.map(l=>({...l,inventoryDeltaIQD:'50000',snapshot}))};
  const document={id:'freight',storeId:'a',supplierId:'s',currency:'IQD',kind:'post',sourceRef:'source-document',effectiveDate:'2026-12-21',payload:JSON.stringify(payload)};
  const allocation={id:'allocation',storeId:'a',documentId:'freight',purchaseId:'p',inventoryId:'i',capitalizedUnits:'50000',expenseUnits:'0',inventoryDeltaIQD:'50000',snapshot:JSON.stringify(snapshot)};
  const liabilities=result.liabilities.map((l,i)=>({...l,id:'liability-'+i,storeId:'a',documentId:'freight',currency:'IQD',effectiveDate:document.effectiveDate,evidenceRef:'evidence'}));
  return {purchase,item:{...stock,totalCostDinar:205000},document,allocation,payload,liabilities};
}
const basis=(f=fixture())=>validatePreturnFreightBasis('a',f.purchase,f.item,[f.document],[f.allocation]);
beforeEach(()=>{vi.stubEnv('NODE_ENV','test');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"a":["preturn","freight"]}');vi.stubEnv('XM_V5_PRETURN_DEVELOPMENT_POLICIES',JSON.stringify({a:policy}));});
describe('XM-07-06/07/08 exact documented development return cost policy',()=>{
  it('preserves supplier 1950000 vs inventory 2050000; carrier cost is never automatically recovered',()=>{
    const f=fixture(),before=JSON.stringify(f),b=basis(f);expect(b).toMatchObject({supplierUnit:195000,inventoryUnit:205000,nonRecoverableFreightUnit:10000,originalSupplierUnits:'1950000',originalInventoryCostIqd:'2050000'});
    expect(preturnProportionalCalculation(b,2,10,0,0n,0)).toMatchObject({supplierCostIqd:'390000',inventoryCostIqd:'410000',nonRecoverableFreightIqd:'20000',remainingInventoryCostIqd:'1640000',recoverableThirdPartyFreightIqd:'0',freightObligationEffectIqd:'0'});expect(JSON.stringify(f)).toBe(before);
  });
  it('keeps historical sold cost separate and never reallocates consumed cost into remaining inventory',()=>{expect(preturnProportionalCalculation(basis(),2,7,0,600000n,3)).toMatchObject({historicalSoldCostIqd:'600000',remainingInventoryCostIqd:'1025000',previouslyConsumedCostIqd:'0',soldQuantity:3});expect(()=>preturnProportionalCalculation(basis(),2,7,0,600000n,2)).toThrow('الكميات');});
  it.each(['{}','{"*":"proportional-nonrecoverable-freight-v1"}','[]','bad','{"b":"proportional-nonrecoverable-freight-v1"}','{"a":true}'])('refuses absent malformed wildcard or foreign policy %s',config=>{vi.stubEnv('XM_V5_PRETURN_DEVELOPMENT_POLICIES',config);expect(proportionalPreturnEnabled('a')).toBe(false);});
  it('requires both development capabilities and never enables in production',()=>{expect(proportionalPreturnEnabled('a')).toBe(true);vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"a":["preturn"]}');expect(proportionalPreturnEnabled('a')).toBe(false);vi.stubEnv('NODE_ENV','production');expect(proportionalPreturnEnabled('a')).toBe(false);});
  it.each(['currency','correction','cost','maintenance','foreign','reversed','duplicate','missing-receipt','remainder','forged-component'])('fails closed for %s',kind=>{
    const f=fixture();let docs:any[]=[f.document],allocs:any[]=[f.allocation];
    if(kind==='currency')f.purchase.purchaseCurrency='USD';if(kind==='correction')f.purchase.correctionCount=1;if(kind==='cost')f.item.totalCostDinar=205001;if(kind==='maintenance')(f.item as any).partsCost=1;if(kind==='foreign')f.allocation.storeId='b';
    if(kind==='reversed')docs.push({...f.document,id:'reverse',kind:'reverse',reversesId:'freight'});if(kind==='duplicate')allocs.push({...f.allocation,id:'duplicate'});
    if(kind==='missing-receipt'){const s=JSON.parse(f.allocation.snapshot);delete s.receiptId;f.allocation.snapshot=JSON.stringify(s);}
    if(kind==='remainder')f.allocation.inventoryDeltaIQD='50001';if(kind==='forged-component'){f.payload.components[1].allocations[0].units='99999';f.document.payload=JSON.stringify(f.payload);}
    expect(()=>validatePreturnFreightBasis('a',f.purchase,f.item,docs,allocs)).toThrow();
  });
  it('revalidates saved and live policy evidence before reversal and rejects forged value',()=>{const f=fixture(),b=basis(f),doc={storeId:'a',quantity:2,supplierUnits:'390000',inventoryCostIqd:'410000'},saved={policy,costPolicy:b,purchase:f.purchase,inventory:f.item};validatePersistedPreturnPolicy(doc,saved,b);expect(()=>validatePersistedPreturnPolicy({...doc,inventoryCostIqd:'400000'},saved,b)).toThrow('قيمة');expect(()=>validatePersistedPreturnPolicy(doc,saved,{...b,documentId:'replacement'})).toThrow('تغير');});
  it('preconfirmation UI calculation exactly matches server and refuses missing policy evidence',()=>{const b=basis(),s={currency:'IQD',originalUnitCost:'195000',originalUnitCostIqd:205000,eligibleQuantity:10,outstanding:'1150000',sourceOutstanding:'1150000',refundable:'800000',policy,costPolicy:b,physicalQuantity:10,priorQuantity:0,soldQuantity:0,historicalSoldCostIqd:'0'};expect(preturnPreview(s,'2','390000','0','0','0')).toMatchObject({balanced:true,supplierAmount:'390000',inventoryCostIqd:'410000',calculation:{nonRecoverableFreightIqd:'20000',remainingInventoryCostIqd:'1640000'}});expect(preturnPreview({...s,costPolicy:null},'2','390000','0','0','0').error).toContain('دليل');});
});
describe('advance supplier payable includes source-backed landed costs and returns without extra cash',()=>{
  it('reconciles 1950000 before settlement, 1150000 after allocation/payment and exact return reversal',()=>{
    const f=fixture(),adjust=advanceCommercialAdjustments('a','s',[f.purchase],[f.document],f.liabilities,[],[]);
    expect(adjust.map(a=>a.deltaUnits)).toEqual([-50000n]);
    const payments=[{id:'advance',paymentDate:'2026-12-22',paymentCurrency:'IQD',amountOriginal:'300000'},{id:'payment',paymentDate:'2026-12-22',paymentCurrency:'IQD',amountOriginal:'500000'}];
    const stmt=(r:any[])=>buildSupplierStatement({purchases:[f.purchase],payments,reversals:[],corrections:advanceStatementCorrections(advanceCommercialAdjustments('a','s',[f.purchase],[f.document],f.liabilities,r,[])) as any});
    expect(stmt([]).totalsByCurrency.IQD.current).toBe(1150000);
    const doc={id:'return',storeId:'a',supplierId:'s',purchaseId:'p',currency:'IQD',effectiveDate:'2026-12-23',status:'posted',reduceUnits:'390000',refundUnits:'0',futureUnits:'0',supplierUnits:'390000'};
    expect(stmt([doc]).totalsByCurrency.IQD.current).toBe(760000);expect(stmt([{...doc,status:'reversed',reversalId:'reverse',reversalDate:'2026-12-24'}]).totalsByCurrency.IQD.current).toBe(1150000);
  });
  it('rejects missing freight liability provenance rather than trusting supplier balance',()=>{const f=fixture();expect(()=>advanceCommercialAdjustments('a','s',[f.purchase],[f.document],[],[],[])).toThrow('أدلة');});
});
