import { describe,it,expect,vi } from 'vitest';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateFreight, freightComponent } from './v2freightCost';

const hook=vi.hoisted(()=>({queries:[] as any[],mutation:()=>({mutateAsync:vi.fn(),isPending:false})}));
vi.mock('../client/src/lib/trpc',()=>({trpc:{useUtils:()=>({}),v2freight:{list:{useQuery:(_x:any,options:any)=>{hook.queries.push(options);return {};}},liabilities:{useQuery:(_x:any,options:any)=>{hook.queries.push(options);return {};}},preview:{useMutation:hook.mutation},post:{useMutation:hook.mutation},reverse:{useMutation:hook.mutation}}}}));
import FreightPanel from '../client/src/components/v2/freight';

const source=(purchaseId:string,quantity:number,productUnits:bigint,weight?:bigint)=>({purchaseId,inventoryId:'i-'+purchaseId,quantity,productUnits,weight});
const component=(change:Record<string,unknown>={})=>freightComponent.parse({id:'shipping',kind:'shipping',amount:'100',treatment:'capitalize',payeeKind:'third-party',partyId:'carrier',partyName:'ناقل موثق',evidenceRef:'freight-invoice',basis:'value',...change});
const calc=(sources:any[],components:any[],currency:'IQD'|'USD'='IQD')=>calculateFreight('supplier','store',currency,sources,components,'invoice-cost-001');

describe('XM-07-07 exact landed-cost development policy',()=>{
  it('reconciles original 10-unit case: 2,000,000 +100,000 -50,000 =2,050,000; supplier differs from carrier',()=>{
    const r=calc([source('p',10,2000000n)],[component({amount:'100000'}),component({id:'discount',kind:'supplier-discount',amount:'50000',payeeKind:'supplier',partyId:'supplier',partyName:'مورد'})]);
    expect(r.lines[0].acquisitionUnits).toBe('2050000');expect(r.capitalizedUnits).toBe('50000');expect(r.supplierDeltaUnits).toBe('-50000');expect(r.thirdPartyUnits).toBe('100000');expect(r.expenseUnits).toBe('0');
  });
  it('defaults to net purchase values after discount with stable ID ties, independent of caller order',()=>{
    const c=[component({id:'discount',kind:'supplier-discount',amount:'1',payeeKind:'supplier',partyId:'supplier',partyName:'مورد'}),component({amount:'1'})];
    const r=calc([source('b',1,100n),source('a',1,100n)],c);
    expect(r.lines.map(l=>[l.purchaseId,l.capitalizedUnits])).toEqual([['a','-1'],['b','1']]);
    expect(calc([source('a',1,100n),source('b',1,100n)],c)).toEqual(r);
  });
  it('supports quantity, value, evidenced weight and explicit manual allocation exactly',()=>{
    const lines=[source('a',1,100n,2n),source('b',3,900n,3n)];
    expect(calc(lines,[component({basis:'quantity'})]).lines.map(l=>l.capitalizedUnits)).toEqual(['25','75']);
    expect(calc(lines,[component()]).lines.map(l=>l.capitalizedUnits)).toEqual(['10','90']);
    expect(calc(lines,[component({basis:'weight'})]).lines.map(l=>l.capitalizedUnits)).toEqual(['40','60']);
    expect(calc(lines,[component({basis:'manual',weights:[{purchaseId:'b',weight:'45'},{purchaseId:'a',weight:'55'}]})]).lines.map(l=>l.capitalizedUnits)).toEqual(['55','45']);
  });
  it('supports percentage supplier discounts and USD cents with deterministic half-up percentage rounding',()=>{
    const r=calc([source('a',1,101n)],[component({id:'discount',kind:'supplier-discount',amount:'0',discountPercent:'50',payeeKind:'supplier',partyId:'supplier',partyName:'مورد'}),component({amount:'0.01'})],'USD');
    expect(r.supplierDeltaUnits).toBe('-51');expect(r.thirdPartyUnits).toBe('1');expect(r.lines[0].acquisitionUnits).toBe('51');
  });
  it('separates a capitalized component and an unpaid third-party operating expense without double recognition',()=>{
    const r=calc([source('a',1,1000n)],[component({amount:'100'}),component({id:'expense',kind:'third-party-expense',treatment:'expense',partyId:'handler',partyName:'تحميل',amount:'50'})]);
    expect(r.capitalizedUnits).toBe('100');expect(r.expenseUnits).toBe('50');expect(r.thirdPartyUnits).toBe('150');expect(r.lines[0].acquisitionUnits).toBe('1100');
  });
  it('refuses manual mismatches, missing weights, wrong payee, mixed treatments and over-discounts',()=>{
    const lines=[source('a',1,100n)];
    expect(()=>calc(lines,[component({basis:'weight'})])).toThrow('أوزان');
    expect(()=>calc(lines,[component({basis:'manual',weights:[{purchaseId:'a',weight:'99'}]})])).toThrow('مجموع');
    expect(()=>calc(lines,[component({kind:'supplier-discount',partyId:'supplier',payeeKind:'supplier',amount:'101'})])).toThrow();
    expect(()=>calc(lines,[component({kind:'third-party-expense',treatment:'capitalize'})])).toThrow();
    expect(()=>calc(lines,[component({payeeKind:'third-party',partyId:'supplier'})])).toThrow('مستقلاً');
    expect(()=>calc(lines,[component({amount:'0.01'})])).toThrow();
    expect(()=>calc(lines,[component(),component()])).toThrow('مكررة');
  });
  it('conserves minor units across deterministic remainder cases',()=>{
    for(let n=1;n<=16;n++)for(let amount=1;amount<=17;amount++){
      const r=calc(Array.from({length:n},(_,i)=>source('p'+String(i).padStart(2,'0'),1,BigInt(i+1))),[component({amount:String(amount)})]);
      expect(r.lines.reduce((sum,l)=>sum+BigInt(l.capitalizedUnits),0n)).toBe(BigInt(amount));
      expect(BigInt(r.capitalizedUnits)+BigInt(r.expenseUnits)).toBe(BigInt(r.supplierDeltaUnits)+BigInt(r.thirdPartyUnits));
    }
  });
});
describe('freight integration safety contracts',()=>{
  it('every endpoint calls shared opt-in guard, uses authorization, and mutations use store/period/receipt locks',()=>{
    const text=readFileSync(new URL('./v2freightRouter.ts',import.meta.url),'utf8');
    const endpoints=text.match(/^  \w+:(?:views|writes)\.input/gm)??[];
    expect(endpoints).toEqual(['  preview:views.input','  post:writes.input','  reverse:writes.input','  settle:writes.input','  reverseSettlement:writes.input','  list:views.input','  liabilities:views.input']);
    expect(text.match(/requireV2\(ctx.user.storeId,'freight'\)/g)).toHaveLength(endpoints.length);
    expect(text).toContain("requirePermission('purchasesManage','accountingManage')");
    expect(text).toContain("withOperation(tx,ctx.user,'v2freight.post'");
    expect(text).toContain("withOperation(tx,ctx.user,'v2freight.reverse'");
    expect(text).toContain("withOperation(tx,ctx.user,'v2freight.settle'");
    expect(text).toContain("withOperation(tx,ctx.user,'v2freight.reverseSettlement'");
    expect(text).toContain('buildFreightStatement(ctx.user.storeId,d.currency as Currency,entries,history)');
    expect(text).toContain('expectedSnapshot');expect(text).toContain(".for('update')");
  });
  it('new schema is additive CREATE only and uses unique freight namespace',()=>{
    const sql=readFileSync(new URL('../deploy/compatibility/rem25freight.sql',import.meta.url),'utf8');
    const statements=sql.split(';').map(x=>x.trim()).filter(Boolean);
    expect(statements).toHaveLength(3);for(const st of statements)expect(st).toMatch(/^CREATE TABLE IF NOT EXISTS xm_v2_freight_/);
    expect(sql).not.toMatch(/\b(ALTER|DROP|DELETE)\b|--|\/\*/);
  });
  it('Arabic RTL panel is OFF initially and all data queries are disabled',()=>{
    hook.queries=[];const html=renderToStaticMarkup(React.createElement(FreightPanel));
    expect(html).toContain('dir="rtl"');expect(html).toContain('أوافق صراحة');expect(html).toContain('متوقف.');expect(html).not.toContain('اعتماد تكلفة الوصول والمطالبات');
    expect(hook.queries).toHaveLength(2);expect(hook.queries.every(x=>x.enabled===false)).toBe(true);
  });
});
