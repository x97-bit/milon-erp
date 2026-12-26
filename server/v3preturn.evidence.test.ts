import { describe, it, expect, vi } from 'vitest';
vi.mock('./db', () => ({ schema: {}, db: {} }));
const { sumPaymentEvidence, decodePreturnPaymentLinks } = await import('./v2preturnEvidence');
const { projectPreturnBank } = await import('./v2preturnBank');
const payment = (id: string, amount = '10000') => ({ id, storeId: 'a', supplierId: 's', paymentCurrency: 'IQD', amountOriginal: amount, paymentDate: '2026-12-20' });
const link = (paymentId: string, units: string, purchaseId = 'p') => ({ paymentId, units, purchaseId, supplierId: 's', currency: 'IQD', auditId: 'ref-' + paymentId });
const args = (extra: any = {}) => ({ storeId: 'a', supplierId: 's', purchaseId: 'p', currency: 'IQD' as const, terms: null, payments: [], reversals: [], links: [], ...extra });

describe('purchase return reliable payment evidence without a database', () => {
  it('counts multiple allocated later payments and never guesses a general payment', () => {
    const r = sumPaymentEvidence(args({ payments: [payment('one'), payment('two', '20000'), payment('unknown')], links: [link('one','10000'),link('two','20000')] }));
    expect(r.paid).toBe(30000n); expect(r.evidence.map(e=>e.paymentId)).toEqual(['one','two']); expect(r.ambiguous.map(p=>p.id)).toEqual(['unknown']);
  });
  it('does not count a payment allocated to another receipt', () => {
    expect(sumPaymentEvidence(args({payments:[payment('other')],links:[link('other','10000','other-receipt')]})).paid).toBe(0n);
  });
  it('a partially assigned payment remains ambiguous until every unit is reconciled', () => {
    const r=sumPaymentEvidence(args({payments:[payment('one')],links:[link('one','5000')]}));
    expect(r.paid).toBe(5000n); expect(r.ambiguous.map(p=>p.id)).toEqual(['one']);
  });
  it('excludes reversed payments but retains allocation history', () => {
    const r=sumPaymentEvidence(args({payments:[payment('one')],links:[link('one','10000')],reversals:[{sourceType:'supplier_payment',sourceId:'one'}]}));
    expect(r.paid).toBe(0n); expect(r.evidence).toEqual([]); expect(r.ambiguous).toEqual([]);
  });
  it('verifies paid-now against an actual supplier payment, not the numeric summary', () => {
    const terms={terms:{id:'t',storeId:'a',sourceType:'supplier',purchaseId:'p',currency:'IQD',paidNow:'10000',supplierPaymentId:'one'},activePaid:999999};
    expect(sumPaymentEvidence(args({terms,payments:[payment('one')]})).paid).toBe(10000n);
    expect(()=>sumPaymentEvidence(args({terms,payments:[]}))).toThrow('دفعة المصدر');
  });
  it.each([{storeId:'b'},{supplierId:'foreign'},{paymentCurrency:'USD'},{amountOriginal:'1'}])('rejects mismatched payment provenance %j', change => {
    expect(()=>sumPaymentEvidence(args({payments:[{...payment('one'),...change}],links:[link('one','10000')]}))).toThrow();
  });
  it('rejects aggregate over-allocation across two receipts', () => {
    expect(()=>sumPaymentEvidence(args({payments:[payment('one')],links:[link('one','10000'),link('one','1','other')]}))).toThrow('تتجاوز');
  });
  it('rejects allocating paid-now a second time', () => {
    const terms={terms:{id:'t',storeId:'a',sourceType:'supplier',purchaseId:'p',currency:'IQD',paidNow:'10000',supplierPaymentId:'one'}};
    expect(()=>sumPaymentEvidence(args({terms,payments:[payment('one')],links:[link('one','1')]}))).toThrow('مرة أخرى');
  });
  it('counts a source-linked supplier advance exactly once and excludes its reversal', () => {
    const advanceLinks=[{id:'al',purchaseId:'p',paymentId:'one',supplierId:'s',fundId:'fund',eventId:'event',currency:'IQD',amount:'10000'}];
    const advanceEvents=[{id:'event',kind:'allocation',fundId:'fund',currency:'IQD'}];
    const base=args({payments:[payment('one')],advanceLinks,advanceEvents});
    expect(sumPaymentEvidence(base).paid).toBe(10000n);
    expect(sumPaymentEvidence({...base,advanceEvents:[...advanceEvents,{id:'reverse',reversalOf:'event'}]}).paid).toBe(0n);
    expect(()=>sumPaymentEvidence({...base,links:[link('one','10000')]})).toThrow('السلفة');
  });
  it('rejects malformed historical JSON and cross-store records rather than creating zero values', () => {
    expect(()=>decodePreturnPaymentLinks([{details:'broken'}],'a')).toThrow('سجل تخصيص دفعة المورد غير قابل للقراءة');
    const d={version:1,storeId:'a',paymentId:'one',purchaseId:'p',supplierId:'s',currency:'IQD',units:'100',reference:'original'};
    expect(()=>decodePreturnPaymentLinks([{storeId:'b',resource:'supplier_payments',resourceId:'one',details:JSON.stringify(d)}],'a')).toThrow('غير متطابق');
    expect(decodePreturnPaymentLinks([{id:'audit',storeId:'a',resource:'supplier_payments',resourceId:'one',details:JSON.stringify(d)}],'a')[0]).toMatchObject({auditId:'audit',units:'100'});
  });
});

describe('purchase return bank projection uses same currency and every effective day', () => {
  const account={id:'bank',storeId:'a',currency:'IQD',openingDate:'2026-12-01',openingAmount:'10000',overdraftPolicy:'forbid'};
  const movement=(date:string,signedAmount:string)=>({accountId:'bank',storeId:'a',effectiveDate:date,signedAmount});
  it('accepts incoming refund and a funded exact reversal',()=>{
    expect(projectPreturnBank(account,[],20000n,'2026-12-20')).toBe(30000n);
    expect(projectPreturnBank(account,[movement('2026-12-20','20000')],-20000n,'2026-12-21')).toBe(10000n);
  });
  it('rejects a negative historical day even when the final balance is positive',()=>{
    expect(()=>projectPreturnBank(account,[movement('2026-12-22','100000')],-20000n,'2026-12-21')).toThrow('سالب');
  });
  it('rejects before-opening, cross-store and account overflow',()=>{
    expect(()=>projectPreturnBank(account,[],1n,'2026-11-30')).toThrow('افتتاح');
    expect(()=>projectPreturnBank(account,[{...movement('2026-12-20','1'),storeId:'b'}],1n,'2026-12-20')).toThrow('نطاق');
    expect(()=>projectPreturnBank(account,[],999999999999n,'2026-12-20')).toThrow('سعة');
  });
  it('preserves USD cents without exchange-rate lookup',()=>{
    expect(projectPreturnBank({...account,currency:'USD',openingAmount:'1.01'},[],202n,'2026-12-20')).toBe(303n);
  });
});
