import {it,expect,vi} from 'vitest';
vi.mock('./db',async()=>({db:{},schema:await import('../drizzle/schema')}));
import {schema} from './db';
import {loadDailyMoneyReport} from './dailyMoneyReport';
const date='2026-12-24',now=new Date('2026-12-24T09:00:00Z');
function simulation(source:keyof typeof schema,count:number){
  const limits:number[]=[];
  const executor={select(){let table:unknown;
    const builder:any={from(t:unknown){table=t;return builder},leftJoin(){return builder},innerJoin(){return builder},where(){return builder},groupBy(){return Promise.resolve([])},orderBy(){return builder},limit(n:number){
      if(table!==schema[source])return Promise.resolve([]);
      limits.push(n);
      return Promise.resolve(Array.from({length:Math.min(n,count)},(_,i)=>({id:'s'+i,sessionDate:date,status:'open',openedAt:now,openingBalanceIQD:0,openingBalanceUSD:0,createdAt:now,approvedAt:now,qty:1,priceIQD:1,currency:'IQD',amount:1,total:1,down:0,iqd:1,usd:0,party:'fixture'})));
    }};return builder;
  }};
  return {limits,report:loadDailyMoneyReport({storeId:'test',date,now,storeName:'fixture',executor:executor as any})};
}
for(const name of ['debtTransactions','installments','deliveryTransactions','supplierPurchases','hrAdvances'] as const){
  it.each([2999,3000])(`${name}: all %i deferred records stay separate from cash`,async n=>{
    const {report,limits}=simulation(name,n);const out=await report;
    expect(limits).toEqual([3001]); expect(out.deferred).toHaveLength(n); expect(out.deferredTotals.IQD).toBe(name==='hrAdvances'?0:n);
    expect(out.cashReconciliation.inIQD).toBe(0);expect(out.cashReconciliation.outIQD).toBe(0);
  });
  it(`${name}: no normal report at 3001`,async()=>{await expect(simulation(name,3001).report).rejects.toThrow('تجاوزت التزامات اليوم')});
}
it.each([49,50])('does not hide any of %i sessions',async n=>{const s=simulation('cashRegisterSessions',n);expect((await s.report).sessions).toHaveLength(n);expect(s.limits).toEqual([51])});
it('stops reconciliation at 51 sessions rather than reporting an incomplete count',async()=>{await expect(simulation('cashRegisterSessions',51).report).rejects.toThrow('جلسات القاصة')});
