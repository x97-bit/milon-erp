import { describe,it,expect } from 'vitest';
import { partyAdvanceReference,reviewPartyAdvanceSource } from './v2advancesParty';
const advance={id:'advance-a',storeId:'store-a',partyId:'party-a',direction:'out',currency:'IQD',amount:'500.00',remaining:'500.00',voucherId:'voucher-a',effectiveDate:'2026-12-20'};
const voucher={id:'voucher-a',storeId:'store-a',partyKey:'party:party-a',kind:'advance',direction:'out',currency:'IQD',amount:'500',effectiveDate:'2026-12-20',sessionId:'session-a',cashTransactionId:'cash-a',journalEntryId:'journal-a'};
const base={storeId:'store-a',partyId:'party-a',effectiveDate:'2026-12-24',advance,voucher,reversed:false,settlements:[] as any[]};
const event=(id:string,kind:string,amount:string,extra:any={})=>({id,kind,amount,storeId:'store-a',partyId:'party-a',advanceId:'advance-a',currency:'IQD',effectiveDate:'2026-12-21',...extra});
describe('party source receipt eligibility',()=>{
  it('compares canonical units rather than decimal strings and returns original evidence',()=>expect(reviewPartyAdvanceSource(base)).toEqual({currency:'IQD',amount:'500',remaining:'500',units:500n,voucherId:'voucher-a',cashTransactionId:'cash-a',journalEntryId:'journal-a'}));
  it('transfers only the reconciled residual after multiple allocations and partial refund',()=>expect(reviewPartyAdvanceSource({...base,advance:{...advance,remaining:'220.00'},settlements:[event('a','advance_allocation','200'),event('b','advance_allocation','50'),event('c','advance_refund','30')]}).units).toBe(220n));
  it('keeps original settlement history after a later allocation reversal',()=>expect(reviewPartyAdvanceSource({...base,advance:{...advance,remaining:'470'},settlements:[event('a','advance_allocation','200'),event('b','advance_refund','30'),event('c','allocation_reversal','200',{reversalOf:'a',effectiveDate:'2026-12-22'})]}).units).toBe(470n));
  it('handles exact fractional USD independently of IQD',()=>expect(reviewPartyAdvanceSource({...base,advance:{...advance,currency:'USD',amount:'0.30',remaining:'0.20'},voucher:{...voucher,currency:'USD',amount:'0.3'},settlements:[event('a','advance_allocation','0.10',{currency:'USD'})]}).units).toBe(20n));
  it.each([{storeId:'other'},{partyId:'other'},{currency:'EUR'},{direction:'in'},{voucherId:'wrong'},{remaining:'501'},{remaining:'0'},{remaining:null},{effectiveDate:'2026-12-25'}])('rejects invalid advance %j',patch=>expect(()=>reviewPartyAdvanceSource({...base,advance:{...advance,...patch}})).toThrow());
  it.each([{storeId:'other'},{partyKey:'party:other'},{kind:'payment'},{direction:'in'},{currency:'USD'},{amount:'499'},{cashTransactionId:null},{journalEntryId:null},{effectiveDate:'2026-12-19'},{reversalOf:'old'}])('rejects altered receipt %j',patch=>expect(()=>reviewPartyAdvanceSource({...base,voucher:{...voucher,...patch}})).toThrow());
  it('rejects reversed original receipt',()=>expect(()=>reviewPartyAdvanceSource({...base,reversed:true})).toThrow());
  it('rejects a stored residual with missing consumption',()=>expect(()=>reviewPartyAdvanceSource({...base,advance:{...advance,remaining:'300'}})).toThrow());
  it.each([{storeId:'other'},{partyId:'other'},{advanceId:'other'},{currency:'USD'},{kind:'mystery'},{effectiveDate:'2026-12-25'},{effectiveDate:'2026-12-19'},{amount:'0'}])('rejects foreign or invalid consumption %j',patch=>expect(()=>reviewPartyAdvanceSource({...base,advance:{...advance,remaining:'300'},settlements:[event('a','advance_allocation','200',patch)]})).toThrow());
  it('rejects duplicate reversals and refund disguised as allocation reversal',()=>{
    expect(()=>reviewPartyAdvanceSource({...base,settlements:[event('a','advance_allocation','200'),event('r1','allocation_reversal','200',{reversalOf:'a'}),event('r2','allocation_reversal','200',{reversalOf:'a'})]})).toThrow();
    expect(()=>reviewPartyAdvanceSource({...base,settlements:[event('a','advance_refund','200'),event('r','allocation_reversal','200',{reversalOf:'a'})]})).toThrow();
  });
  it('rejects reversal amount mismatch and backdated history even when current sum matches',()=>{
    expect(()=>reviewPartyAdvanceSource({...base,advance:{...advance,remaining:'400'},settlements:[event('a','advance_allocation','200'),event('r','allocation_reversal','100',{reversalOf:'a'})]})).toThrow();
    expect(()=>reviewPartyAdvanceSource({...base,effectiveDate:'2026-12-21',settlements:[event('a','advance_allocation','200'),event('r','allocation_reversal','200',{reversalOf:'a',effectiveDate:'2026-12-22'})]})).toThrow();
  });
  it('preserves legacy identifiers and isolates identical V2 source IDs',()=>{
    expect(partyAdvanceReference('legacy','a','v')).toEqual({partyAdvanceId:'a',sourceReference:'v'});
    expect(partyAdvanceReference('v2','a','v')).toEqual({partyAdvanceId:'v2:a',sourceReference:'v2:v'});
    const long=partyAdvanceReference('v2','a'.repeat(64),'v'.repeat(64));expect(long.partyAdvanceId.length).toBe(64);expect(long.partyAdvanceId).toMatch(/^v2h:/);expect(long.partyAdvanceId).not.toBe(partyAdvanceReference('v2',long.partyAdvanceId.slice(4),'v').partyAdvanceId);expect(long.sourceReference.length).toBe(67);expect(partyAdvanceReference('v2','a'.repeat(64),'v'.repeat(64))).toEqual(long);
  });
});
