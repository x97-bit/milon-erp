import { describe, it, expect, vi } from 'vitest';
vi.mock('./db',async()=>({db:{},schema:await import('../drizzle/schema')}));
import { bindLedgerBankIdentity } from './v4ledgerBankIdentity';
import { mappedLines } from './v2ledgerService';
import { transferDocument } from './v4ledgerSources';
const fake=(batches:any[][])=>{let i=0;return {select:()=>{const rows=batches[i++]??[];const q:any={from:()=>q,where:()=>q,limit:()=>q,then:(resolve:any,reject:any)=>Promise.resolve(rows).then(resolve,reject)};return q;}};};
const source:any={type:'expense',id:'expense',date:'2026-12-31',kind:'payment',legs:[{eventKey:'expense.noncash',currency:'USD',amountMinor:'10',sourceRowRef:'expense'}],evidence:{}};
const op={id:'operation',sourceType:'expense',sourceId:'expense',currency:'USD',amount:'0.10',effectiveDate:source.date,journalEntryId:'journal'};
const movement={id:'movement',operationId:op.id,accountId:'wallet',signedAmount:'-0.10',effectiveDate:source.date};
const account={id:'wallet',currency:'USD',kind:'wallet',openingDate:source.date};
describe('V4 noncash original financial account mapping',()=>{
 it('binds a source to the original wallet without creating a second financial event',async()=>{const r=await bindLedgerBankIdentity(fake([[op],[movement],[account]]),'store',source);expect(r.legs[0].creditCode).toBe('financial_account:wallet');expect(r.evidence.financialAccounts).toEqual([{eventKey:'expense.noncash',sourceRowRef:'expense',operationId:'operation',movementId:'movement',accountId:'wallet',accountKind:'wallet',currency:'USD',amountMinor:'10'}]);expect(source.legs[0].creditCode).toBeUndefined();});
 it('uses bank_source journal identity rather than pretending it is a new expense',async()=>{const r=await bindLedgerBankIdentity(fake([[{...op,sourceType:'bank_source',sourceId:'journal'}],[movement],[account]]),'store',{...source,evidence:{journalEntryId:'journal'}});expect(r.legs[0].creditCode).toBe('financial_account:wallet');});
 it('legacy unmapped bank identity keeps explicit chart mapping but does not invent financial account evidence',async()=>expect(await bindLedgerBankIdentity(fake([[]]),'store',source)).toEqual(source));
 it.each([{amount:'0.11'},{effectiveDate:'2027-01-01'},{currency:'IQD'},{reversalOf:'original'}])('rejects unmatched bank original %j',async change=>expect(bindLedgerBankIdentity(fake([[{...op,...change}],[movement],[account]]),'store',source)).rejects.toThrow());
 it.each([{signedAmount:'0.10'},{signedAmount:'-0.09'},{effectiveDate:'2027-01-01'}])('rejects altered movement %j',async change=>expect(bindLedgerBankIdentity(fake([[op],[{...movement,...change}],[account]]),'store',source)).rejects.toThrow());
 it.each([{currency:'IQD'},{kind:'cash'},{openingDate:'2027-01-01'}])('rejects invalid original financial account %j',async change=>expect(bindLedgerBankIdentity(fake([[op],[movement],[{...account,...change}]]),'store',source)).rejects.toThrow());
 it('does not hide duplicate bank operations',async()=>expect(bindLedgerBankIdentity(fake([[op,{...op,id:'duplicate'}]]),'store',source)).rejects.toThrow('واحدة بلا تكرار'));
 it('does not hide duplicate financial movements',async()=>expect(bindLedgerBankIdentity(fake([[op],[movement,{...movement,id:'duplicate'}]]),'store',source)).rejects.toThrow('لا تطابق'));
 it('requires actual mapped wallet code, not another approved wallet with same control',async()=>{
  const projected={...source,legs:[{...source.legs[0],creditCode:'financial_account:wallet'}]};const mapping={debitAccountId:'expense-gl',creditAccountId:'wrong-gl',approvalRef:'approved'},debit={id:'expense-gl',code:'operating',control:'operating',category:'expense',currency:'USD',approvalRef:'approved'},wrong={id:'wrong-gl',code:'financial_account:another-wallet',control:'wallet',category:'asset',currency:'USD',approvalRef:'approved'};
  await expect(mappedLines(fake([[mapping],[debit],[wrong]]),'store',projected,'entry')).rejects.toThrow('لا يطابق هوية');
 });
 it('incoming collection binds bank on debit and never touches physical cash',async()=>{const incoming={...source,type:'debt_payment',id:'payment',legs:[{...source.legs[0],eventKey:'debt_payment.noncash'}]};const r=await bindLedgerBankIdentity(fake([[{...op,sourceType:'debt_payment',sourceId:'payment'}],[{...movement,signedAmount:'0.10'}],[account]]),'store',incoming);expect(r.legs[0].debitCode).toBe('financial_account:wallet');expect(r.legs[0].creditCode).toBeUndefined();});
 it('internal transfer rejects informational second currency instead of netting',()=>expect(()=>transferDocument({id:'transfer',kind:'transfer',sourceType:'v2_bank',sourceId:'transfer',currency:'USD',amount:'0.10',effectiveDate:source.date,journalEntryId:'journal'},[{id:'from',operationId:'transfer',accountId:'bank',signedAmount:'-0.10',effectiveDate:source.date},{id:'to',operationId:'transfer',accountId:'wallet',signedAmount:'0.10',effectiveDate:source.date}],[{id:'bank',currency:'USD',kind:'bank',openingDate:source.date},account],{id:'journal',entryDate:source.date,referenceType:'v2_bank',referenceId:'transfer',debitAmountUSD:'0.10',creditAmountUSD:'0.10',debitAmountIQD:1})).toThrow('عملة ثانية'));
});
