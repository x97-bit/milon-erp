import { beforeEach,describe,it,expect,vi } from 'vitest';
import { getTableName,sql } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
const h=vi.hoisted(()=>({state:{} as Record<string,any[]>,receipts:new Map<string,any>(),denyParty:false,failInsert:'',steps:[] as string[],cash:vi.fn(),journal:vi.fn(),till:vi.fn(),party:vi.fn(),period:vi.fn()}));
const dialect=new MySqlDialect();
function matching(table:any,condition:any,row:any){
  if(!condition)return true;
  const q=dialect.sqlToQuery(sql`SELECT * FROM ${table} WHERE ${condition}`);
  const names=[...q.sql.matchAll(/`[^`]+`\.`([^`]+)` = \?/g)].map(m=>m[1]);
  const columns=Object.entries(table).filter(([,v]:any)=>v&&typeof v==='object'&&typeof v.name==='string');
  return names.every((name,i)=>{const property=columns.find(([,v]:any)=>v.name===name)?.[0];return property!==undefined&&row[property]===q.params[i];});
}
function transaction(){
  return {
    select:()=>({from:(table:any)=>{
      let condition:any,limit:number|undefined,joined=false;
      const q:any={where:(c:any)=>{condition=c;return q;},limit:(n:number)=>{limit=n;return q;},for:()=>q,orderBy:()=>q,innerJoin:()=>{joined=true;return q;},then:(ok:any,no:any)=>{
        let rows=(h.state[getTableName(table)]??[]).filter(r=>matching(table,condition,r));
        if(joined)rows=rows.map(reversal=>({reversal,payment:(h.state.supplier_payments??[]).find(p=>p.id===reversal.sourceId)})).filter(r=>r.payment?.storeId===r.reversal.storeId);
        return Promise.resolve(limit===undefined?rows:rows.slice(0,limit)).then(ok,no);
      }};return q;
    }}),
    insert:(table:any)=>({values:async(value:any)=>{const name=getTableName(table);h.steps.push(`insert:${name}`);if(h.failInsert===name)throw Error('injected insert failure');(h.state[name]??=[]).push({...value});return [{affectedRows:1}];}}),
    update:(table:any)=>({set:(value:any)=>({where:async(condition:any)=>{const name=getTableName(table);h.steps.push(`update:${name}`);let affectedRows=0;for(const row of h.state[name]??[])if(matching(table,condition,row)){Object.assign(row,value);affectedRows++;}return [{affectedRows}];}})}),
  };
}
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{transaction:async(run:any)=>{const before=structuredClone(h.state),receipts=new Map(h.receipts);try{return await run(transaction());}catch(e){h.state=before;h.receipts=receipts;throw e;}}}}));
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{h.steps.push('store-lock');}}));
vi.mock('./accountingPeriodGuard',()=>({assertAccountingPeriodOpen:(input:any)=>{h.steps.push('period');return h.period(input);}}));
vi.mock('./partyAccess',()=>({requireParty:async(...args:any[])=>{h.steps.push('party-permission');h.party(...args);if(h.denyParty)throw Object.assign(Error('party denied'),{code:'FORBIDDEN'});return {name:'party',storeId:'store-a'};}}));
vi.mock('./operationReceipt',async()=>{const {createHash}=await import('node:crypto');return {withOperation:async(_:any,user:any,kind:string,input:any,run:any)=>{
  const key=`${user.storeId}:${user.userId}:${kind}:${input.requestId}`,fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex'),saved=h.receipts.get(key);
  if(saved){if(saved.fingerprint!==fingerprint)throw Object.assign(Error('changed request'),{code:'CONFLICT'});return saved.result;}
  const result=await run();h.receipts.set(key,{fingerprint,result});return result;
}};});
vi.mock('./partyObligation',()=>({partyFinanceEnabled:()=>process.env.MILON_PARTY_FINANCE==='1',assertPartyFinanceEnabled:()=>{if(process.env.MILON_PARTY_FINANCE!=='1')throw Object.assign(Error('legacy off'),{code:'PRECONDITION_FAILED'});}}));
vi.mock('./partyVouchers',()=>({checkVoucherEvidence:(v:any,c:any[],j:any[])=>c.length===1&&j.length===1&&c[0].id===v.cashTransactionId&&j[0].id===v.journalEntryId&&c[0].direction==='out'?[]:['mismatch']}));
vi.mock('./financePostingService',()=>({requireCashTransaction:(input:any)=>h.cash(input),addJournalEntry:(input:any)=>h.journal(input),assertSalesTillOpen:(...args:any[])=>h.till(...args)}));
vi.mock('./purchaseCorrection',()=>({loadPurchaseCorrections:async()=>[]}));
vi.mock('./supplierOpening',()=>({supplierOpening:async()=>undefined}));
const {advancesCommand,advancesStatement}=await import('./v2advancesService');
const user={storeId:'store-a',userId:'owner-a',role:'store_admin'},date='2026-12-24';
const base=(extra:any={})=>({supplierId:'supplier-a',requestId:'request-00000001',effectiveDate:date,reason:'verified document',approved:true,...extra});
const {calculateFreight}=await import('./v2freightCost');
beforeEach(()=>{
  vi.clearAllMocks();h.receipts.clear();h.steps=[];h.failInsert='';vi.stubEnv('NODE_ENV','test');vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"store-a":["advances","freight","preturn"]}');
  const purchase={id:'p',storeId:'store-a',supplierId:'supplier-a',name:'Synthetic purchase',purchaseDate:date,purchaseCurrency:'IQD',priceOriginal:'200000',priceIQD:200000,quantity:10};
  const common={basis:'value' as const,evidenceRef:'synthetic-document',partyName:'Synthetic party',treatment:'capitalize' as const};
  const result=calculateFreight('supplier-a','store-a','IQD',[{purchaseId:'p',inventoryId:'i',quantity:10,productUnits:2000000n}],[{...common,id:'discount',kind:'supplier-discount',amount:'50000',payeeKind:'supplier',partyId:'supplier-a'},{...common,id:'shipping',kind:'shipping',amount:'100000',payeeKind:'third-party',partyId:'carrier'}],'source-document');
  h.state={suppliers:[{id:'supplier-a',storeId:'store-a',name:'Supplier',balanceIQD:1950000,balanceUSD:'0.00'}],supplier_purchases:[purchase],supplier_payments:[],purchase_payment_terms:[],financial_reversals:[],audit_log:[],xm_v2_preturn_documents:[],xm_v2_preturn_credits:[],xm_v2_preturn_allocations:[],
    xm_v2_advances_funds:[{id:'fund',storeId:'store-a',supplierId:'supplier-a',currency:'IQD',kind:'credit',amount:'300000',effectiveDate:date,sourceReference:'existing-credit'}],xm_v2_advances_events:[],xm_v2_advances_allocations:[],
    xm_v2_freight_documents:[{id:'freight',storeId:'store-a',supplierId:'supplier-a',currency:'IQD',kind:'post',sourceRef:'source-document',effectiveDate:date,payload:JSON.stringify(result)}],
    xm_v2_freight_liabilities:result.liabilities.map((l,i)=>({...l,id:'liability-'+i,storeId:'store-a',documentId:'freight',currency:'IQD',effectiveDate:date,evidenceRef:'proof'}))};
});
describe('actual advances service; exact source-backed commercial obligations, synthetic executor only',()=>{
  it('allocates existing 300000 to 1950000 supplier principal without new cash, then reconciles payment and return reversal',async()=>{
    const before=await advancesStatement(user,{supplierId:'supplier-a'});expect(before.reconciliation.IQD).toBe(0);expect(before.invoices[0]).toMatchObject({total:'1950000',remaining:'1950000'});
    const input=base({fundId:'fund',targets:[{purchaseId:'p',amount:'300000',expectedRemaining:'1950000'}]});
    const allocated=await advancesCommand(user,input,'allocate');expect(allocated).toMatchObject({cashEffect:'0',remaining:'0'});expect(await advancesCommand(user,input,'allocate')).toEqual(allocated);expect(h.state.suppliers[0].balanceIQD).toBe(1650000);expect(h.cash).not.toHaveBeenCalled();expect(h.journal).not.toHaveBeenCalled();
    h.state.supplier_payments.push({id:'payment',storeId:'store-a',supplierId:'supplier-a',paymentDate:date,paymentCurrency:'IQD',amountOriginal:'500000',paymentMethod:'cash'});h.state.suppliers[0].balanceIQD=1150000;
    h.state.audit_log.push({id:'link',storeId:'store-a',action:'xm_preturn_payment_allocation',resource:'supplier_payments',resourceId:'payment',details:JSON.stringify({version:1,storeId:'store-a',supplierId:'supplier-a',purchaseId:'p',paymentId:'payment',currency:'IQD',units:'500000',effectiveDate:date,reference:'proof'})});
    const settled=await advancesStatement(user,{supplierId:'supplier-a'});expect(settled.reconciliation.IQD).toBe(0);expect(settled.unassignedPayments).toEqual([]);expect(settled.invoices[0].remaining).toBe('1150000');
    h.state.xm_v2_preturn_documents.push({id:'return',storeId:'store-a',supplierId:'supplier-a',purchaseId:'p',currency:'IQD',effectiveDate:date,status:'posted',reduceUnits:'390000',refundUnits:'0',futureUnits:'0',supplierUnits:'390000'});h.state.suppliers[0].balanceIQD=760000;
    expect((await advancesStatement(user,{supplierId:'supplier-a'})).invoices[0].remaining).toBe('760000');
    Object.assign(h.state.xm_v2_preturn_documents[0],{status:'reversed',reversalId:'reverse',reversalDate:date});h.state.suppliers[0].balanceIQD=1150000;
    const restored=await advancesStatement(user,{supplierId:'supplier-a'});expect(restored.reconciliation.IQD).toBe(0);expect(restored.invoices[0].remaining).toBe('1150000');expect(h.cash).not.toHaveBeenCalled();expect(h.journal).not.toHaveBeenCalled();
  });
  it('refuses missing liability provenance with no allocation changes',async()=>{h.state.xm_v2_freight_liabilities=[];const before=structuredClone(h.state);await expect(advancesCommand(user,base({fundId:'fund',targets:[{purchaseId:'p',amount:'300000',expectedRemaining:'1950000'}]}),'allocate')).rejects.toThrow('أدلة');expect(h.state).toEqual(before);expect(h.cash).not.toHaveBeenCalled();});
});
