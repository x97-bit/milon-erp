import { describe, expect, it, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';
vi.mock('./db',async()=>({db:{},schema:await import('../drizzle/schema')}));
vi.mock('./accountingPeriodGuard',()=>({assertAccountingPeriodOpen:async()=>{}}));
import { saveEntry } from './v2ledgerService';
const storeId='synthetic-v5-persist',user={storeId,userId:'owner'};
const period={id:'dec',storeId,periodStart:'2026-12-01',periodEnd:'2026-12-31',status:'open'};
const chart=['expense','bank'].map(id=>({id,storeId,currency:'IQD',approvalRef:'approved'}));
const lines=[{id:'debit',storeId,entryId:'entry',accountId:'expense',currency:'IQD',debitMinor:'9007199254740993',creditMinor:'0',sourceRowRef:'source',mappingSnapshot:'original approved mapping'},{id:'credit',storeId,entryId:'entry',accountId:'bank',currency:'IQD',debitMinor:'0',creditMinor:'9007199254740993',sourceRowRef:'source',mappingSnapshot:'original approved mapping'}];
const params={id:'entry',sourceType:'expense',sourceId:'source',date:'2026-12-31',kind:'payment',source:{original:'immutable'},approvalRef:'approved'};
function executor(options:{mode?:string;cutover?:string;period?:any;chart?:any[];failInsert?:boolean}={}){
 const writes:any[]=[],batches=[[{mode:options.mode??'SHADOW',cutoverDate:options.cutover??'2026-12-01'}],[options.period??period],options.chart??chart,[options.period??period]];let i=0;
 const tx={select:()=>{const rows=batches[i++]??[];const q:any={from:()=>q,where:()=>q,then:(resolve:any,reject:any)=>Promise.resolve(rows).then(resolve,reject)};return q;},insert:(table:any)=>({values:async(value:any)=>{writes.push({table:getTableName(table),value});if(options.failInsert)throw new Error('synthetic shadow insert failure');}}),update:()=>{throw Error('operational update forbidden');},delete:()=>{throw Error('operational delete forbidden');},execute:()=>{throw Error('operational SQL forbidden');}};
 return {tx,writes};
}
describe('V5 shared financial posting has no second financial business effect',()=>{
 it('persists only shadow entry and shadow lines, with exact approved units and immutable source evidence',async()=>{const e=executor(),before=structuredClone([params,lines]);const result=await saveEntry(e.tx,user,params,lines);expect(result).toMatchObject({mode:'SHADOW',lineCount:2,effectiveDate:'2026-12-31'});expect(e.writes.map(w=>w.table)).toEqual(['xm_v2_ledger_entries','xm_v2_ledger_lines']);expect(e.writes[0].value).toMatchObject({sourceType:'expense',sourceId:'source',periodId:'dec',sourceSnapshot:JSON.stringify(params.source)});expect(e.writes[1].value[0].debitMinor).toBe('9007199254740993');expect([params,lines]).toEqual(before);});
 it('independent candidate validation prevents any insert on unbalanced entry',async()=>{const e=executor();await expect(saveEntry(e.tx,user,params,[lines[0],{...lines[1],creditMinor:'1'}])).rejects.toThrow();expect(e.writes).toEqual([]);});
 it('closed-period candidates never write even when debit and credit are equal',async()=>{const e=executor({period:{...period,status:'closed'}});await expect(saveEntry(e.tx,user,params,lines)).rejects.toThrow();expect(e.writes).toEqual([]);});
 it('pre-cutover history and non-shadow mode never write',async()=>{for(const options of [{cutover:'2027-01-01'},{mode:'LIVE'}]){const e=executor(options);await expect(saveEntry(e.tx,user,params,lines)).rejects.toThrow();expect(e.writes).toEqual([]);}});
 it('missing approved account or mismatched currency never writes',async()=>{for(const accountChart of [chart.slice(0,1),chart.map(a=>({...a,currency:'USD'}))]){const e=executor({chart:accountChart});await expect(saveEntry(e.tx,user,params,lines)).rejects.toThrow();expect(e.writes).toEqual([]);}});
 it('propagates shadow write failures rather than reporting successful business effects',async()=>{const e=executor({failInsert:true});await expect(saveEntry(e.tx,user,params,lines)).rejects.toThrow('synthetic shadow insert failure');expect(e.writes.map(w=>w.table)).toEqual(['xm_v2_ledger_entries']);});
});
