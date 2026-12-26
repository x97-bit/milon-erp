import {provedVoidUnits} from '../../../server/v6VoidRestore.ts';
import assert from 'node:assert/strict';
import {v2partyRouter} from '../../../server/v2partyRouter.ts';
import {v2stockRouter} from '../../../server/v2stockRouter.ts';
import {collectConsistentBackupSnapshot,validateBackupForRestore,sealVerifiedSnapshot} from '../../../server/scheduledBackup.ts';
export default async function verify({rows,ctx}:any){
  const data=await collectConsistentBackupSnapshot();
  const {metadata}=validateBackupForRestore(sealVerifiedSnapshot(data));
  const parties=await rows(`SELECT DISTINCT l.party_id partyId,l.store_id storeId FROM xm_party_links l INNER JOIN debts d ON d.store_id=l.store_id AND BINARY l.source_key=BINARY CONCAT('customer:',d.customer_profile_id) INNER JOIN customer_purchases cp ON cp.store_id=d.store_id AND cp.debt_id=d.id WHERE l.role='customer' AND cp.debt_transaction_id LIKE 'dtx-cp6-%'`);
  assert.equal(parties.length,1);const [{partyId,storeId}]=parties;
  const openings=await rows('SELECT identity,store_id storeId FROM xm_v2_stock_openings');assert.ok(openings.length>=3);
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify(Object.fromEntries([...new Set([storeId,...openings.map((o:any)=>o.storeId)])].map(s=>[s,['stock','party','advances']])));
  const api=v2partyRouter.createCaller(ctx(storeId));
  const statement=await api.statement({partyId,optedIn:true,role:'all'});
  const iqd=statement.totals.find(x=>x.currency==='IQD')!;
  assert.equal(iqd.supplierPaid,'12000');
  const sellers=await rows('SELECT id,purchase_id purchaseId,currency,status FROM customer_purchases WHERE store_id=? AND debt_transaction_id LIKE ?', [storeId,'dtx-cp6-%']);
  assert.equal(sellers.length,2);
  for(const row of sellers){assert.equal(row.status,'voided');const source=await api.sellerDocument({partyId,optedIn:true,documentId:row.id,currency:row.currency});assert.equal(source.purchaseId,row.purchaseId);}
  const [joins]=await rows(`SELECT COUNT(*) n FROM xm_v2_party_legs l JOIN xm_v2_party_settlements s ON s.id=l.settlement_id AND s.store_id=l.store_id WHERE s.store_id=? AND s.party_id=?`,[storeId,partyId]);assert.ok(Number(joins.n)>=8);
  const inventory=[];
  for(const opening of openings){const r=await v2stockRouter.createCaller(ctx(opening.storeId)).reconcile({identity:opening.identity});assert.equal(r.verified,true);assert.equal(r.unposted,0);inventory.push({kind:opening.identity.split(':')[0],physical:r.reconstructed.physical,available:r.reconstructed.available,value:r.reconstructed.value,events:r.events.length});}
  const read=(table:string)=>(data as any)[table].rows;
  const proven=provedVoidUnits(read);assert.equal(proven.size,1);assert.deepEqual([...proven.values()],[2]);
  for(const table of ['journal_entries','inventory_movements','cash_register_transactions']){
    assert.throws(()=>provedVoidUnits(name=>name===table?read(name).filter((row:any)=>row.referenceType!=='sale_void'):read(name)),/sale_void evidence/);
  }
  assert.throws(()=>provedVoidUnits(name=>name==='inventory_movements'?read(name).map((r:any)=>r.referenceType==='sale_void'?{...r,quantity:r.quantity+1}:r):read(name)),/sale_void evidence/);
  const [inverse]=await rows(`SELECT COUNT(*) n FROM xm_v2_ledger_lines l JOIN xm_v2_ledger_entries e ON l.entry_id=e.id AND l.store_id=e.store_id JOIN xm_v2_ledger_lines o ON o.entry_id=e.reversal_of AND o.store_id=e.store_id AND l.reverses_line_id=o.id AND l.account_id=o.account_id AND l.currency=o.currency AND l.debit_minor=o.credit_minor AND l.credit_minor=o.debit_minor WHERE e.source_type='sale_cancellation'`);assert.equal(Number(inverse.n),4);
  const documents=read('xm_v2_preturn_documents');assert.equal(documents.length,2);
  const mixedStore=documents[0].storeId;
  assert.equal(new Set(documents.map((d:any)=>d.purchaseId)).size,2);
  for(const d of documents){
    assert.equal(d.storeId,mixedStore);assert.ok(d.reversalId);
    const lines=read('xm_v2_preturn_lines').filter((l:any)=>l.storeId===mixedStore&&l.documentId===d.id&&l.purchaseId===d.purchaseId);
    assert.equal(lines.length,1);const [line]=lines;assert.equal(line.quantity,4);
    assert.ok(line.reversalMovementId&&line.movementId!==line.reversalMovementId);
    for(const id of [line.movementId,line.reversalMovementId])assert.equal(read('inventory_movements').filter((r:any)=>r.id===id&&r.storeId===mixedStore&&r.inventoryItemId===line.inventoryId&&r.quantity===4&&r.movementType===(id===line.movementId?'out':'in')).length,1);
    assert.equal(read('inventory').find((r:any)=>r.storeId===mixedStore&&r.id===line.inventoryId).quantity,10);
  }
  const [supplier]=await rows('SELECT balance_iqd amount FROM suppliers WHERE store_id=? AND id=?',[mixedStore,documents[0].supplierId]);assert.equal(Number(supplier.amount),100000);
  const [cash]=await rows("SELECT SUM(IF(direction='in',amount_iqd,-amount_iqd)) n FROM cash_register_transactions WHERE store_id=?",[mixedStore]);assert.equal(Number(cash.n),-100000);
  const {v2bankRouter}=await import('../../../server/v2bankRouter.ts');
  const funds=read('xm_v2_bank_accounts');const ids=[...new Set<string>(funds.map((r:any)=>r.storeId))];
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify(Object.fromEntries(ids.map(s=>[s,['bank']])));
  let matched=false;
  for(const sid of ids){const accounts=await v2bankRouter.createCaller(ctx(sid)).list();
    const balances=accounts.map(a=>Number(a.balance)).sort((a,b)=>a-b);
    if(sid===mixedStore)assert.deepEqual(balances,[0,0]);
    else if(accounts.length===2){assert.deepEqual(balances,[201500,1254000]);matched=true;}
  }
  assert.equal(matched,true);
  return {mixedRestored:{documents:2,reversedMovementPairs:2,quantities:[10,10],payable:100000,cashDelta:-100000,bank:0,wallet:0},posRestored:{bank:1254000,wallet:201500},voidProof:{units:2,inverseLines:4,tamperRefusals:4},tables:metadata.tables,rows:metadata.totalRows,receipts:data.xm_operation_receipts.count,inventory,partyLegs:Number(joins.n),sellers:sellers.length,supplierPaid:iqd.supplierPaid,statementComplete:statement.positionComplete,positions:statement.totals.map(t=>({currency:t.currency,claims:t.claimNet,economic:t.economicNet,observed:t.observedEconomicNet}))};
}
