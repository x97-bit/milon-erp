import { afterEach,describe,expect,it,vi } from 'vitest';
import { readFileSync } from 'node:fs';
vi.mock('./db',async()=>({db:{},schema:await import('../drizzle/schema')}));
import { v2ledgerRouter } from './v2ledgerRouter';
import { minor,trial,financialSource,defaultChart,assertMappingPolicy } from './v2ledgerService';
import { shadowRowsToOffEntry,validateLedgerCandidate,denyLedgerActivation } from './rem24LedgerOff';
const user={storeId:'test-ledger',userId:'test-admin',role:'admin',name:'Synthetic'},ctx:any={user,req:{get:()=>undefined},res:{}};
const api=v2ledgerRouter.createCaller(ctx);
afterEach(()=>vi.unstubAllEnvs());
const inputs:any={
 configuration:{},configure:{requestId:'test-ledger-policy',cutoverDate:'2026-12-24',policyRef:'test-policy',seedDefaultChart:true},
 addAccount:{requestId:'test-ledger-account',code:'cash',name:'Cash',category:'asset',currency:'IQD',control:'cash',approvalRef:'test-ref'},
 map:{requestId:'test-ledger-map',eventKey:'sale.cash',currency:'IQD',debitAccountId:'cash',creditAccountId:'sales',approvalRef:'test-ref'},
 createPeriod:{requestId:'test-ledger-period',from:'2026-12-24',through:'2026-12-24',approvalRef:'test-ref'},
 setPeriodStatus:{requestId:'test-ledger-close',id:'period',status:'closed',reason:'test-reason'},
 opening:{requestId:'test-ledger-opening',date:'2026-12-24',approvalRef:'test-ref',basisRef:'test-basis',lines:[{accountId:'cash',currency:'IQD',debitMinor:'1',creditMinor:'0',sourceRowRef:'test-cash'},{accountId:'equity',currency:'IQD',debitMinor:'0',creditMinor:'1',sourceRowRef:'test-equity'}]},
 adjustment:{requestId:'test-ledger-adjustment',date:'2026-12-24',reference:'test-fx',reason:'test-reason',approvalRef:'test-ref',basisRef:'test-basis',lines:[{accountId:'fx',currency:'IQD',debitMinor:'1',creditMinor:'0',sourceRowRef:'test-fx'},{accountId:'bank',currency:'IQD',debitMinor:'0',creditMinor:'1',sourceRowRef:'test-bank'}]},
 preview:{type:'sale',id:'test-sale'},post:{requestId:'test-ledger-post',type:'sale',id:'test-sale',approvalRef:'test-ref'},
 reverse:{requestId:'test-ledger-reverse',id:'entry',date:'2026-12-24',reason:'test-reason',approvalRef:'test-ref'},
 sources:{from:'2026-12-24',through:'2026-12-24',type:'sale'},trialBalance:{from:'2026-12-24',through:'2026-12-24'},
 statement:{from:'2026-12-24',through:'2026-12-24',accountId:'cash'},reconciliation:{from:'2026-12-24',through:'2026-12-24',types:['sale']},
};
describe('ledger exact monetary projection and trial balance',()=>{
 it.each([['0.10','USD',10n],['200000.00','IQD',200000n],['9007199254740993','IQD',9007199254740993n]])('preserves %s %s',(v,c,n)=>expect(minor(v,c as any)).toBe(n));
 it.each([['0.5','IQD'],['1.005','USD'],['-1','IQD'],['1e3','IQD'],['9'.repeat(31),'IQD']])('rejects lossy/invalid %s %s',(v,c)=>expect(()=>minor(v,c as any)).toThrow());
 it('trial separates opening/movement and never nets IQD with USD',()=>{
  const result=trial([{accountId:'cash',currency:'IQD',debitMinor:'100',creditMinor:'0',effectiveDate:'2026-12-23'},{accountId:'cash',currency:'IQD',debitMinor:'0',creditMinor:'30',effectiveDate:'2026-12-24'},{accountId:'equity',currency:'IQD',debitMinor:'0',creditMinor:'100',effectiveDate:'2026-12-23'},{accountId:'expense',currency:'IQD',debitMinor:'30',creditMinor:'0',effectiveDate:'2026-12-24'},{accountId:'usd',currency:'USD',debitMinor:'10',creditMinor:'0',effectiveDate:'2026-12-24'}],[{id:'cash',currency:'IQD'},{id:'equity',currency:'IQD'},{id:'expense',currency:'IQD'},{id:'usd',currency:'USD'}],'2026-12-24','2026-12-24');
  expect(result.rows[0]).toMatchObject({openingMinor:'100',debitMinor:'0',creditMinor:'30',closingMinor:'70'});expect(result.totals).toEqual([{currency:'IQD',debitMinor:'100',creditMinor:'100',differenceMinor:'0'},{currency:'USD',debitMinor:'10',creditMinor:'0',differenceMinor:'10'}]);
 });
 it('default accounts cover the approved development categories',()=>{expect(new Set(defaultChart.map(a=>a[2]))).toEqual(new Set(['asset','liability','equity','revenue','expense','cogs']));expect(defaultChart.map(a=>a[0])).toEqual(expect.arrayContaining(['cash','bank','wallet','employee_advance','technician_payable','customer_advance','supplier_advance','fx']));});
 it('additive OFF bridge validates persisted units without allowing activation',()=>{
  const entry=shadowRowsToOffEntry({id:'test-entry',storeId:'test-ledger',sourceType:'sale',sourceId:'test-sale',effectiveDate:'2026-12-24',periodId:'test-period',approvalRef:'test-ref',kind:'recognition',lines:[{id:'one',accountId:'cash',currency:'IQD',debitMinor:'100',creditMinor:'0',sourceRowRef:'test-cash'},{id:'two',accountId:'sales',currency:'IQD',debitMinor:'0',creditMinor:'100',sourceRowRef:'test-sale'}]});
  expect(validateLedgerCandidate(entry,{storeId:'test-ledger',accounts:['cash','sales'].map(id=>({id,storeId:'test-ledger',currency:'IQD',mappingRef:'test-ref',approvalRef:'test-ref'})),periods:[{storeId:'test-ledger',id:'test-period',start:'2026-12-24',end:'2026-12-24',status:'open'}]}).totals[0].debitMinor).toBe(100n);expect(()=>denyLedgerActivation()).toThrow();
 });
});
describe('every new endpoint has explicit opt-in on both boundaries',()=>{
 it.each(Object.keys(inputs))('%s server OFF denies before any DB write',async name=>{vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{}');await expect((api as any)[name]({...inputs[name],optIn:true})).rejects.toMatchObject({code:'FORBIDDEN'});});
 it.each(Object.keys(inputs))('%s missing UI opt-in denies',async name=>{vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({'test-ledger':['ledger']}));await expect((api as any)[name](inputs[name])).rejects.toMatchObject({code:'BAD_REQUEST'});});
 it('production never accepts a development grant',async()=>{vi.stubEnv('NODE_ENV','production');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({'test-ledger':['ledger']}));await expect(api.configuration({optIn:true})).rejects.toMatchObject({code:'FORBIDDEN'});});
 it('UI does not mount hooks until the checkbox opts in',()=>{const source=readFileSync('client/src/components/v2/ledger.tsx','utf8');expect(source).toContain('useState(false)');expect(source).toContain('{optIn?<LedgerTools/>');expect(source).toContain('trpc.v2ledger.');expect(source).toContain('requestId:crypto.randomUUID()');});
});
function fake(rows:any[]){let calls=0;return {select:()=>{const selected=calls++===0?rows:[];const q:any={from:()=>q,where:()=>q,limit:async()=>selected,then:(resolve:any)=>Promise.resolve(selected).then(resolve)};return q;}};}
describe('legacy journal selection cannot duplicate source revenue',()=>{
 it.each(['sale','expense','supplier_payment','debt','installment','maintenance','sale_down_payment'])('denies legacy %s as journal source',async entryType=>{await expect(financialSource(fake([{id:'test-source',storeId:'test-ledger',entryType}]),'test-ledger','journal_event','test-source')).rejects.toThrow('مصدر اليومية غير مدعوم');});
 it('maps employee advance disbursement without reinterpreting as expense',async()=>{const result=await financialSource(fake([{id:'test-advance',entryType:'advance_disbursement',entryDate:'2026-12-24',creditAmountIQD:100000,debitAmountIQD:0,creditAmountUSD:'0.00',debitAmountUSD:'0.00'}]),'test-ledger','journal_event','test-advance');expect(result.legs).toEqual([{eventKey:'journal.advance_disbursement.credit',currency:'IQD',amountMinor:'100000',sourceRowRef:'test-advance'}]);});
 it('receipt mapping refuses a second recognition of revenue',()=>expect(()=>assertMappingPolicy('debt_payment.cash',{category:'asset',control:'cash'},{category:'revenue',control:'sales'})).toThrow('لا يعيد إثبات الإيراد'));
 it('noncash channel refuses physical till',()=>expect(()=>assertMappingPolicy('expense.noncash',{category:'expense',control:'operating'},{category:'asset',control:'cash'})).toThrow('لا تستخدم حساب القاصة'));
 it('valid receipt settles the receivable',()=>expect(()=>assertMappingPolicy('debt_payment.cash',{category:'asset',control:'cash'},{category:'asset',control:'receivable'})).not.toThrow());
});
