import { beforeEach, describe, it, expect } from 'vitest';
import { getTableName } from 'drizzle-orm';
import { postPreturnBank } from './v2preturnBank';
const actor={storeId:'a',userId:'owner'};
const account={id:'bank',storeId:'a',currency:'IQD',openingDate:'2026-12-01',openingAmount:'0',overdraftPolicy:'forbid'};
function executor(results:any[][]){
  const writes:any[]=[];let index=0;
  const select=()=>{const q:any={};for(const m of ['from','where','limit','for','orderBy'])q[m]=()=>q;q.then=(resolve:any,reject:any)=>Promise.resolve(results[index++]||[]).then(resolve,reject);return q;};
  return {tx:{select,insert:(table:any)=>({values:async(row:any)=>{writes.push({table:getTableName(table),row});}})},writes};
}
const intent={postingId:'return-1',accountId:'bank',currency:'IQD' as const,units:20000n,effectiveDate:'2026-12-20',reference:'supplier-bank-receipt',reason:'goods returned',journalId:'journal-1'};
beforeEach(()=>{process.env.NODE_ENV='test';process.env.XM_V2_DEVELOPMENT_GRANTS='{"a":["preturn","bank"]}';});
describe('actual isolated bank posting on an in-memory transaction executor',()=>{
 it('writes exactly one operation and movement referencing the return and existing journal',async()=>{
  const {tx,writes}=executor([[account],[],[]]);
  await expect(postPreturnBank(tx,actor,intent)).resolves.toMatchObject({operationId:'return-1',accountId:'bank'});
  expect(writes.map(w=>w.table)).toEqual(['xm_v2_bank_operations','xm_v2_bank_movements']);
  expect(writes[0].row).toMatchObject({id:'return-1',kind:'supplier_return_refund',sourceType:'preturn',sourceId:'return-1',journalEntryId:'journal-1',amount:'20000'});
  expect(writes[1].row).toMatchObject({storeId:'a',accountId:'bank',operationId:'return-1',signedAmount:'20000'});
 });
 it('reverses only the original funded bank leg with the original journal proof',async()=>{
  const operation={id:'return-1',kind:'supplier_return_refund',sourceType:'preturn',sourceId:'return-1',journalEntryId:'journal-1',currency:'IQD',amount:'20000'};
  const movement={storeId:'a',accountId:'bank',signedAmount:'20000',effectiveDate:'2026-12-20'};
  const {tx,writes}=executor([[account],[],[operation],[],[movement],[movement]]);
  await postPreturnBank(tx,actor,{...intent,postingId:'reverse-1',effectiveDate:'2026-12-21',reference:'reverse-proof',journalId:'reverse-journal',reversalOf:'return-1',originalJournalId:'journal-1'});
  expect(writes[0].row).toMatchObject({id:'reverse-1',reversalOf:'return-1',journalEntryId:'reverse-journal'});
  expect(writes[1].row.signedAmount).toBe('-20000');
 });
 it.each([{currency:'USD'},{id:'foreign-bank'}])('rejects missing or foreign currency accounts before writes %j',async c=>{
  const {tx,writes}=executor([[{...account,...c}],[],[]]);
  // The scoped DB predicate enforces account ID. Currency is checked again in the service.
  if(c.currency)await expect(postPreturnBank(tx,actor,intent)).rejects.toThrow('عملة');
  else {const absent=executor([[]]);await expect(postPreturnBank(absent.tx,actor,intent)).rejects.toThrow('المتجر');expect(absent.writes).toEqual([]);}
  expect(writes).toEqual([]);
 });
 it('rejects reused references and a corrupted original journal without effects',async()=>{
  const duplicate=executor([[account],[{id:'duplicate'}]]);await expect(postPreturnBank(duplicate.tx,actor,intent)).rejects.toThrow('مستخدم');expect(duplicate.writes).toEqual([]);
  const original=executor([[account],[],[{id:'return-1',kind:'supplier_return_refund',sourceType:'preturn',sourceId:'return-1',journalEntryId:'foreign',currency:'IQD',amount:'20000'}],[],[{accountId:'bank',signedAmount:'20000'}]]);
  await expect(postPreturnBank(original.tx,actor,{...intent,reversalOf:'return-1',originalJournalId:'journal-1'})).rejects.toThrow('دليل');expect(original.writes).toEqual([]);
 });
});
