import { describe, expect, it } from 'vitest';
import { consistentSellerParty, matchesSellerSource, sellerMovementId } from './v6SellerSource';
import { customerPurchaseDebtNote } from '../shared/customerPurchase';

const source={storeId:'tenant',id:'cpur-v6',purchaseId:'purchase-1',debtId:'d1',currency:'IQD',settlement:'payable',amount:'100000.00'};
const debt={id:'d1',storeId:'tenant',direction:'payable',currency:'IQD',customerProfileId:'seller-1'};
const id=sellerMovementId(source,debt.customerProfileId,100000);
const record={...source,debtTransactionId:id};
const original={id,type:'purchase',debtId:'d1',notes:customerPurchaseDebtNote(source.id),amount:'100000.00'};
describe('seller payable reversal evidence',()=>{
  it('accepts a central profile previously rejected by the blanket guard',()=>{
    expect(Boolean(debt.customerProfileId)).toBe(true);
    expect(matchesSellerSource(record,debt,original,100000)).toBe(true);
    expect(id.length).toBeLessThanOrEqual(64);
  });
  it('accepts a USD partial only for the unpaid amount',()=>{
    const s={...record,currency:'USD',settlement:'partial',amount:'200.50'};
    const key=sellerMovementId(s,'seller-1',100.25);
    const valid=(amt:number)=>matchesSellerSource({...s,debtTransactionId:key},{...debt,currency:'USD'},{...original,id:key,amount:amt},amt);
    expect(valid(100.25)).toBe(true);expect(valid(200.50)).toBe(false);expect(valid(100.26)).toBe(false);
  });
  it.each([{customerProfileId:'seller-2'},{customerProfileId:null},{direction:'receivable'},{currency:'USD'},{id:'other'},{storeId:'another'}])('rejects changed owner %j',x=>{
    expect(matchesSellerSource(record,{...debt,...x},original,100000)).toBe(false);
  });
  it.each([{type:'adjustment'},{id:'wrong'},{amount:'90000'},{saleId:'sale'},{externalMaintenanceId:'repair'},{notes:null},{debtId:'d2'}])('rejects changed movement %j',x=>{
    expect(matchesSellerSource(record,debt,{...original,...x},100000)).toBe(false);
  });
  it('does not conflate equal purchases or a source in another store',()=>{
    expect(matchesSellerSource({...record,purchaseId:'purchase-2'},debt,original,100000)).toBe(false);
    expect(matchesSellerSource({...record,storeId:'alt'},{...debt,storeId:'alt'},original,100000)).toBe(false);
  });
  it('retains strict historical guest provenance without retroactive ownership',()=>{
    const legacy='dtx-1234567890';
    const accept=(customerProfileId:string|null)=>matchesSellerSource({...record,debtTransactionId:legacy},{...debt,customerProfileId},{...original,id:legacy},100000);
    expect(accept(null)).toBe(true);expect(accept('seller-1')).toBe(false);
  });
  it('denies ambiguous or inconsistent explicit party links',()=>{
    const link={partyId:'p',sourceKey:'customer:s',role:'customer'};
    expect(consistentSellerParty('s',[link],[{partyId:'p'}])).toBe(true);
    expect(consistentSellerParty('s',[link],[{partyId:'q'}])).toBe(false);
    expect(consistentSellerParty('s',[],[{partyId:'p'}])).toBe(false);
    expect(consistentSellerParty('s',[link,link],[])).toBe(false);
  });
});
