import {describe,expect,it,vi} from 'vitest';
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{},queryCache:{},CACHE_TTL:{},metricsCollector:{}}));
import {validateV2PartySnapshot} from './v2partySnapshot';
function snapshot(currency='IQD') {
  const storeId='shop',partyId='party',effectiveDate='2026-12-25',common={storeId,partyId,currency,effectiveDate};
  const amount=currency==='IQD'?'100000':'100.01',part=currency==='IQD'?'20000':'20.01';
  const vouchers=['advance','advance_refund','reversal'].map((kind,i)=>({id:'v'+i,storeId,currency,effectiveDate,kind,partyKey:'party:party',amount:i?part:amount,direction:i===1?'out':'in',cashTransactionId:'c'+i,journalEntryId:'j'+i,journalSequence:i+1,sessionId:'session',reversalOf:i===2?'v1':null}));
  const refs=(i:number)=>({storeId,referenceId:'v'+i,referenceType:i===2?'party_voucher_reversal':'party_voucher'});
  return {xm_parties:{rows:[{storeId,id:partyId}]},xm_v2_party_legs:{rows:[]},xm_v2_party_vouchers:{rows:vouchers},
    xm_v2_party_advances:{rows:[{...common,id:'a',voucherId:'v0',amount,remaining:amount,direction:'in'}]},
    xm_v2_party_settlements:{rows:[{...common,id:'s1',kind:'advance_refund',advanceId:'a',voucherId:'v1',amount:part,reversalOf:null},{...common,id:'s2',kind:'refund_reversal',advanceId:'a',voucherId:'v2',amount:part,reversalOf:'s1'}]},
    cash_register_transactions:{rows:vouchers.map((v,i)=>({...refs(i),currency,id:v.cashTransactionId,amountIQD:currency==='IQD'?v.amount:0,amountUSD:currency==='USD'?v.amount:0,direction:v.direction,sessionId:v.sessionId}))},
    journal_entries:{rows:vouchers.map((v,i)=>({...refs(i),id:v.journalEntryId,entryDate:effectiveDate,sequenceNumber:i+1,debitAmountIQD:i!==1&&currency==='IQD'?v.amount:0,creditAmountIQD:i===1&&currency==='IQD'?v.amount:0,debitAmountUSD:i!==1&&currency==='USD'?v.amount:0,creditAmountUSD:i===1&&currency==='USD'?v.amount:0}))}};
}
describe('same snapshot validator used by backupPartyDirectory',()=>{
  it.each(['IQD','USD'])('validates a reversal with its genuine voucher, cash, journal and restored %s balance',currency=>expect(validateV2PartySnapshot(snapshot(currency))).toMatchObject({installed:true,advances:1,settlements:2,vouchers:3}));
  it.each(['wrong amount','foreign','duplicate','wrong voucher','wrong origin','wrong date','orphan','corrupt balance','wrong reference'])('rejects %s',kind=>{
    const d=snapshot(),s=d.xm_v2_party_settlements.rows,v=d.xm_v2_party_vouchers.rows;
    if(kind==='wrong amount')s[1].amount='20001';if(kind==='foreign')v[2].storeId='elsewhere';if(kind==='duplicate')s.push({...s[1],id:'s3'});
    if(kind==='wrong voucher')v[2].reversalOf='v0';if(kind==='wrong origin')s[1].reversalOf='s2';if(kind==='wrong date')s[1].effectiveDate='2026-12-24';
    if(kind==='orphan')s.pop();if(kind==='corrupt balance')d.xm_v2_party_advances.rows[0].remaining='80000';if(kind==='wrong reference')d.journal_entries.rows[2].referenceType='party_voucher';
    expect(()=>validateV2PartySnapshot(d)).toThrow(/Restore reconciliation/);
  });
});
