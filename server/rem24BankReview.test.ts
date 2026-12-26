import {it,expect} from 'vitest';
import {reconcileBankTransfers as review} from './rem24BankReview';
const date='2026-12-24', storeId='a', currency='USD' as const;
const account={storeId,id:'bank1',currency,approvedOpening:'opening-01',openingUnits:3000n,closingStatementUnits:3000n,from:date,to:date};
const payment={id:'p',storeId,paymentDate:date,paymentMethod:'bank_transfer',reference:'wire1',paymentCurrency:currency,amountOriginal:'20.13',cashTransactionId:null,journalEntryId:'j'};
const undo={id:'r',storeId,sourceId:'p',sourceType:'supplier_payment',reversalDate:date,sourceCashTransactionId:null,reversalCashTransactionId:null,sourceJournalEntryId:'j',reversalJournalEntryId:'u',amountIQD:0,amountUSD:'20.13'};
const debit={statementLineId:'A',storeId,accountId:'bank1',source:'payment' as const,sourceId:'p',currency,signedUnits:-2013n,date};
const credit={...debit,statementLineId:'B',source:'reversal' as const,sourceId:'r',signedUnits:2013n};
it('links the original journal and its reversal without hiding either',()=>{
 const result=review(account,[payment],[undo],[credit,debit]);expect(result.matched).toBe(true);expect(result.history.map(e=>e.journal)).toEqual(['j','u']);
 expect(review(account,[payment],[],[debit])).toMatchObject({matched:false,projected:987n,difference:2013n});
});
it('a zero closing difference alone is not reconciliation',()=>{
 expect(review(account,[payment],[undo],[])).toMatchObject({matched:false,difference:0n,exceptions:['payment:p','reversal:r']});
 expect(review(account,[payment],[undo],[credit,{...debit,signedUnits:-2012n}]).matched).toBe(false);
});
it.each([{storeId:'b'},{currency:'IQD' as const},{accountId:'other'},{date:'2026-12-25'}])('rejects foreign statement rows: %s',patch=>{expect(()=>review(account,[payment],[],[{...debit,...patch}])).toThrow('BANK_STATEMENT_SCOPE')});
it('rejects duplicate and conflicting documents',()=>{
 expect(()=>review(account,[payment],[undo,undo],[])).toThrow();expect(()=>review(account,[payment],[],[debit,debit])).toThrow();
 expect(()=>review(account,[{...payment,cashTransactionId:'fake'}],[],[])).toThrow();expect(()=>review(account,[payment],[{...undo,amountIQD:1}],[])).toThrow();
 expect(()=>review(account,[payment],[{...undo,sourceJournalEntryId:'foreign'}],[])).toThrow();
 expect(()=>review({...account,approvedOpening:''},[],[],[])).toThrow();
});
it('accepts integer dinars in DECIMAL storage; refuses an IQD fraction',()=>{
 const iq={...account,currency:'IQD' as const,closingStatementUnits:2800n};const p={...payment,paymentCurrency:'IQD',amountOriginal:'200.00'};
 expect(review(iq,[p],[],[{...debit,currency:'IQD',signedUnits:-200n}]).matched).toBe(true);
 expect(()=>review(iq,[{...p,amountOriginal:'200.90'}],[],[])).toThrow();
});
