import { describe, it, expect, vi } from 'vitest';
vi.mock('./db', () => ({ schema: {}, db: {} }));
const { sumPaymentEvidence } = await import('./v2preturnEvidence');
const { validatePreturnAdvanceEvidence, preturnSettlementBoundary, validatePreturnReversalLine } = await import('./v4preturnEligibility');
const { preturnPreview } = await import('../client/src/components/v2/preturnPreview');
const payment = (id: string, amount = '10000', extra: any = {}) => ({ id, storeId:'a', supplierId:'s', paymentCurrency:'IQD', amountOriginal:amount, paymentDate:'2026-12-20', ...extra });
const link = (paymentId: string, units: string, effectiveDate = '2026-12-21') => ({ paymentId, units, purchaseId:'p', supplierId:'s', currency:'IQD', auditId:paymentId+'-'+effectiveDate, effectiveDate });
const advance = () => ({ legs:[{ id:'al',storeId:'a',supplierId:'s',purchaseId:'p',paymentId:'advance',fundId:'f',eventId:'e',currency:'IQD',amount:'10000' }], events:[{ id:'e',storeId:'a',supplierId:'s',kind:'allocation',fundId:'f',currency:'IQD',amount:'10000',effectiveDate:'2026-12-22' }], payments:[payment('advance','10000',{paymentMethod:'party_allocation',reference:'e',paymentDate:'2026-12-22'})] });
const args = (extra: any = {}) => ({storeId:'a',supplierId:'s',purchaseId:'p',currency:'IQD' as const,terms:null,payments:[],reversals:[],links:[],...extra});

describe('V4 combined return eligibility keeps immutable payment sources and settlement dates', () => {
  it('counts paid-now, two later payments and an allocated advance exactly once', () => {
    const a=advance(); validatePreturnAdvanceEvidence('a','s',a.legs,a.events,a.payments);
    const r=sumPaymentEvidence(args({terms:{terms:{id:'t',storeId:'a',purchaseId:'p',sourceType:'supplier',currency:'IQD',paidNow:'20000',supplierPaymentId:'now'}},payments:[payment('now','20000'),payment('later-one'),payment('later-two','15000'),...a.payments],links:[link('later-one','10000'),link('later-two','15000')],advanceLinks:a.legs,advanceEvents:a.events}));
    expect(r.paid).toBe(55000n); expect(r.ambiguous).toEqual([]); expect(r.evidence.map(e=>e.kind)).toEqual(['paid-now','reconciled-payment','reconciled-payment','supplier-advance']);
    expect(preturnSettlementBoundary({purchase:{purchaseDate:'2026-12-18',correctionDate:'2026-12-21'},paymentEvidence:{references:r.evidence},previous:[{effectiveDate:'2026-12-23'}],targetAllocations:[]})).toBe('2026-12-23');
  });
  it('uses EACH allocation date, not the first link for the same payment', () => {
    const r=sumPaymentEvidence(args({payments:[payment('later','20000')],links:[link('later','10000','2026-12-21'),link('later','10000','2026-12-24')]}));
    expect(r.evidence.map(e=>e.reconciliationDate)).toEqual(['2026-12-21','2026-12-24']);
    expect(preturnSettlementBoundary({purchase:{purchaseDate:'2026-12-18'},paymentEvidence:{references:r.evidence},previous:[],targetAllocations:[]})).toBe('2026-12-24');
  });
  it('rejects duplicated advance legs and paid-now reuse as an advance', () => {
    const a=advance(); expect(()=>sumPaymentEvidence(args({payments:a.payments,advanceLinks:[...a.legs,...a.legs],advanceEvents:a.events}))).toThrow('السلفة');
    expect(()=>sumPaymentEvidence(args({terms:{terms:{id:'t',storeId:'a',purchaseId:'p',sourceType:'supplier',currency:'IQD',paidNow:'10000',supplierPaymentId:'advance'}},payments:a.payments,advanceLinks:a.legs,advanceEvents:a.events}))).toThrow('السلفة');
  });
  it.each([{paymentMethod:'cash'},{cashTransactionId:'new-cash'},{journalEntryId:'new-journal'},{reference:'wrong'},{amountOriginal:'9999'},{storeId:'foreign'},{paymentDate:'2026-12-21'}])('rejects forged advance payment provenance %j', change => {
    const a=advance(); expect(()=>validatePreturnAdvanceEvidence('a','s',a.legs,a.events,[{...a.payments[0],...change}])).toThrow('السلفة');
  });
  it('checks aggregate advance event amount and exact reversal evidence', () => {
    const a=advance(); expect(()=>validatePreturnAdvanceEvidence('a','s',a.legs,[{...a.events[0],amount:'10001'}],a.payments)).toThrow('مجموع');
    const reversed={...a.events[0],id:'reverse',kind:'allocation_reversal',reversalOf:'e',effectiveDate:'2026-12-23'};
    validatePreturnAdvanceEvidence('a','s',a.legs,[...a.events,reversed],a.payments);
    expect(sumPaymentEvidence(args({payments:a.payments,advanceLinks:a.legs,advanceEvents:[...a.events,reversed]})).paid).toBe(0n);
    expect(()=>validatePreturnAdvanceEvidence('a','s',a.legs,[...a.events,{...reversed,amount:'1'}],a.payments)).toThrow('عكس');
  });
  it('allocation boundary includes prior returns and all prior credit allocations', () => {
    const s={purchase:{purchaseDate:'2026-12-18',correctionDate:'2026-12-19'},paymentEvidence:{references:[{date:'2026-12-20',reconciliationDate:'2026-12-23'}]},previous:[{effectiveDate:'2026-12-22'}],targetAllocations:[{effectiveDate:'2026-12-24'}]};
    expect(preturnSettlementBoundary(s)).toBe('2026-12-24'); expect(()=>preturnSettlementBoundary({...s,targetAllocations:[{effectiveDate:'2026-02-30'}]})).toThrow('تاريخ');
  });
});

function reversal(serial = false) {
  const doc={id:'r',storeId:'a',purchaseId:'p',supplierId:'s',currency:'IQD',quantity:serial?1:2,inventoryCostIqd:serial?'12000':'24000',effectiveDate:'2026-12-23'};
  const purchase={id:'p',storeId:'a',supplierId:'s',purchaseCurrency:'IQD',quantity:serial?1:10,priceIQD:12000};
  const item={id:'i',storeId:'a',purchaseId:'p',supplierId:'s',purchaseCurrency:'IQD',quantity:serial?1:8,status:serial?'returned':'in_stock',productType:serial?'phone':'accessory',imei:serial?'990001':null,totalCostDinar:12000};
  const line={storeId:'a',documentId:'r',purchaseId:'p',inventoryId:'i',quantity:doc.quantity,inventoryCostIqd:doc.inventoryCostIqd,identityJson:JSON.stringify(item),movementId:'m'};
  const movement={id:'m',storeId:'a',inventoryItemId:'i',referenceType:'preturn',referenceId:'r',movementType:'out',quantity:doc.quantity,movementDate:doc.effectiveDate,imei:item.imei};
  return {doc,line,snapshot:{purchase},item,movement};
}
const reverse=(r:ReturnType<typeof reversal>)=>validatePreturnReversalLine(r.doc,r.line,r.snapshot,r.item,r.movement);
describe('V4 exact stock and corrected-cost return reversal', () => {
  it('restores bulk corrected cost without mutating source purchase or original identity', () => { const r=reversal(),before=JSON.stringify(r);expect(reverse(r)).toEqual({before:8,next:10,unitCost:12000});expect(JSON.stringify(r)).toBe(before); });
  it('restores one original serial while treating returned sentinel quantity as zero physical stock', () => {expect(reverse(reversal(true))).toEqual({before:0,next:1,unitCost:12000});});
  it.each([{purchaseCurrency:'USD'},{imei:'foreign'},{partsCost:1},{maintenanceCostDinar:1},{laborCost:1},{totalCostDinar:13000},{quantity:9}])('rejects changed identity cost or quantity %j', change => {const r=reversal();r.item={...r.item,...change};expect(()=>reverse(r)).toThrow();});
  it('never truncates non-divisible historical cost or invents an absent movement', () => {const r=reversal();expect(()=>reverse({...r,line:{...r.line,inventoryCostIqd:'24001'}})).toThrow('كلفة');expect(()=>reverse({...r,movement:null as any})).toThrow('حركة');});
  it('rejects a sold/replaced serial made in-stock and a foreign historical movement', () => {const r=reversal(true);expect(()=>reverse({...r,item:{...r.item,status:'in_stock'}})).toThrow('رصيد');expect(()=>reverse({...r,movement:{...r.movement,storeId:'b'}})).toThrow('حركة');});
});

describe('V4 UI money preview uses corrected source and combined settlement exactly',()=>{
  const source={currency:'USD',originalUnitCost:'1.01',originalUnitCostIqd:1500,eligibleQuantity:8,sourceOutstanding:'6.06',outstanding:'100.00',refundable:'4.04'};
  it('shows exact cents and separate IQD stock valuation for a four-channel settlement',()=>{expect(preturnPreview(source,'4','1.01','1.01','1.01','1.01')).toMatchObject({balanced:true,supplierAmount:'4.04',inventoryCostIqd:'6000'});});
  it.each([['9','0','0','0','0'],['1','1e2','0','0','0'],['4','0','4.04','0.01','0'],['8','8.08','0','0','0']])('rejects excessive quantity malformed money refund or foreign payable %j',(...values)=>{expect(preturnPreview(source,...values as [string,string,string,string,string]).error).not.toBe('');});
  it('reports unbalanced settlement without pretending it is posted',()=>{expect(preturnPreview(source,'4','0','1.01','0','0')).toMatchObject({balanced:false,difference:'3.03'});});
});
