import assert from 'node:assert/strict';
import {collectConsistentBackupSnapshot,sealVerifiedSnapshot,validateBackupForRestore} from '../../../server/scheduledBackup.ts';
import {validateRem24Snapshot} from '../../../server/backupRem24.ts';
export default async function run(){
 const data=await collectConsistentBackupSnapshot();
 const {metadata}=validateBackupForRestore(sealVerifiedSnapshot(data));
 const cases=['fundId','supplierId','storeId','currency','reversalOf'];
 for(const field of cases){
  const clone=structuredClone(data);const row=clone.xm_v2_advances_events.rows.find((e:any)=>e.kind===(field==='reversalOf'?'payment_review_reversal':'payment_review')) as any;
  assert.ok(row);row[field]='invalid-synthetic-parent';assert.throws(()=>validateRem24Snapshot(clone),/Restore reconciliation failed/);
 }
 const reversalChecks=['journalEntryId','cashTransactionId','returnId'];
 for(const field of reversalChecks){
  const clone=structuredClone(data);
  const r=clone.xm_return_postings.rows.find((p:any)=>p.resultJson && JSON.parse(p.resultJson).cashTransactionId) as any;
  assert.ok(r);r.resultJson=JSON.stringify({...JSON.parse(r.resultJson),[field]:'mismatched-reversal'});
  assert.throws(()=>validateRem24Snapshot(clone),/return reversal/);
 }
 const warrantyChecks=['id','key','value','storeId','absentOwner'];
 for(const field of warrantyChecks){
  const clone=structuredClone(data);
  const row=clone.settings.rows.find((v:any)=>v.key.startsWith('warranty_sequence:')) as any;
  assert.ok(row);
  if(field==='absentOwner'){
   row.key='warranty_sequence:2026:'+'0'.repeat(64);row.id='sys:wr:2026:'+'0'.repeat(48);
  }else row[field]=field==='storeId'?(clone.stores.rows[0] as any).id:'invalid-counter';
  assert.throws(()=>validateBackupForRestore(sealVerifiedSnapshot(clone)),/settings.storeId/);
 }
 const codChecks=['amountDinar','notes','transactionDate','reference'];
 for(const field of codChecks){
  const clone=structuredClone(data);
  const row=clone.delivery_transactions.rows.find((v:any)=>v.transactionType==='adjustment' && v.notes?.startsWith('عكس مرتجع ')) as any;
  assert.ok(row);row[field]=field==='amountDinar'?row.amountDinar+1:field==='transactionDate'?'2025-01-01':'wrong-parent';
  assert.throws(()=>validateBackupForRestore(sealVerifiedSnapshot(clone)),/sales.delivery source/);
 }
 return {reversalChecks,warrantyChecks,codChecks,tables:Object.keys(data).length,totalRows:metadata.totalRows,denied:cases};
}
