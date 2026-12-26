import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { initTRPC } from '@trpc/server';
import { internalMaintenanceCompletionCosts, internalMaintenanceDisplayCosts } from './internalMaintenanceCompletionCost';
import { buildStockDocument } from '../client/src/utils/reportsHubDocuments';
import { buildReportSheets, buildReportPdfHtml } from '../client/src/utils/reportsHubExports';

const state=vi.hoisted(()=>({queries:[] as Array<{sql:string,params:unknown[]}>, results:[] as any[]}));
vi.mock('./trpc',()=>{const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure};});
vi.mock('./permissionMiddleware',()=>({requirePermission:()=>async({next}:any)=>next()}));
vi.mock('./db',()=>({db:{execute:async(q:any)=>{state.queries.push(new MySqlDialect().sqlToQuery(q));return [state.results.shift()||[],[]];}}}));
const {reportsRouter}=await import('./reportsRouter');
const caller=reportsRouter.createCaller({user:{storeId:'synthetic-cycle-store',userId:'synthetic-cycle-owner'}} as any);
const cycle={laborCostDinar:15000,partsCostDinar:20000,totalMaintenanceCostDinar:35000};
beforeEach(()=>{state.queries=[];state.results=[];});

describe('cycles: one capitalized unit basis',()=>{
  it('accumulates three cycles without re-adding finished or cancelled cycles or changing acquisition price',()=>{
    let saved={totalCostDinar:200000,maintenanceCostDinar:0,partsCost:0,laborCost:0,purchasePriceDinar:200000};
    for(let n=1;n<=3;n++){
      expect(internalMaintenanceDisplayCosts(saved,'pending',999999,35000).totalDeviceCostDinar).toBe(200000+n*35000);
      expect(internalMaintenanceDisplayCosts(saved,'in_progress',999999,35000).accumulatedDeviceCostDinar).toBe(200000+(n-1)*35000);
      saved={...saved,...internalMaintenanceCompletionCosts(saved,cycle)};
      for(const status of ['completed','cancelled'])expect(internalMaintenanceDisplayCosts(saved,status,999999,35000).totalDeviceCostDinar).toBe(saved.totalCostDinar);
      expect(saved.purchasePriceDinar).toBe(200000);
    }
    expect(saved).toMatchObject({totalCostDinar:305000,maintenanceCostDinar:105000,partsCost:60000,laborCost:45000});
  });
  it('uses documented purchase cost for legacy zero total consistently with stock and sale basis',()=>{
    expect(internalMaintenanceCompletionCosts({totalCostDinar:0,purchasePriceDinar:200000},cycle).totalCostDinar).toBe(235000);
    expect(internalMaintenanceDisplayCosts({totalCostDinar:0},'pending',200000,35000).totalDeviceCostDinar).toBe(235000);
    expect(internalMaintenanceDisplayCosts(undefined,'pending',200000,35000).totalDeviceCostDinar).toBe(235000);
    expect(internalMaintenanceDisplayCosts(undefined,'cancelled',200000,35000).totalDeviceCostDinar).toBe(200000);
  });
  it.each([NaN,Infinity,-1,0.5,2147483648])('does not hide invalid stored cost %s behind fallback',bad=>{
    expect(()=>internalMaintenanceCompletionCosts({totalCostDinar:bad,purchasePriceDinar:200000},cycle)).toThrow();
    expect(()=>internalMaintenanceDisplayCosts({totalCostDinar:bad},'pending',200000,35000)).toThrow();
  });
});

describe('cycles: stock router and shared screen/export document',()=>{
  it('projects capitalized IQD alongside unchanged original IQD and USD in every valuation query and export surface',async()=>{
    const item={id:'device',name:'Synthetic repaired phone',productType:'phone',quantity:1,purchaseCurrency:'IQD',valueIQD:200000,valueUSD:0,inventoryBookValueIQD:270000};
    state.results=[
      [{itemsCount:2,quantity:4,valueIQD:200000,valueUSD:30,inventoryBookValueIQD:315000}],
      [{productType:'phone',itemsCount:1,quantity:1,valueIQD:200000,valueUSD:0,inventoryBookValueIQD:270000}],
      [{...item,value:200000,idleDays:70}],[],[item],[],[{total:1}],[{}],[],[{total:0}],
    ];
    const report=await caller.stock({productType:'all'});
    expect(report.summary).toMatchObject({valueIQD:200000,valueUSD:30,inventoryBookValueIQD:315000});
    expect(report.items[0]).toMatchObject({valueIQD:200000,valueUSD:0,inventoryBookValueIQD:270000});
    expect(report.byType[0].inventoryBookValueIQD).toBe(270000);
    expect(report.slowItems[0].inventoryBookValueIQD).toBe(270000);
    expect(report.valuationBasis).toBe('stored_unit_cost_iqd_including_capitalized_maintenance');
    for(const index of [0,1,2,4,5]){
      expect(state.queries[index].sql).toContain('COALESCE(NULLIF(i.total_cost_dinar, 0), i.purchase_price_dinar, 0) * i.quantity');
      expect(state.queries[index].sql).not.toContain('* i.quantity * i.quantity');
      expect(state.queries[index].params).toContain('synthetic-cycle-store');
    }
    expect(state.queries[0].sql).toContain("i.purchase_currency = 'USD'");
    const doc=buildStockDocument(report,{text:ar=>ar,storeName:'synthetic',periodLabel:'today',generatedAt:'today'});
    expect(doc.metrics.find(m=>m.label==='القيمة الدفترية المرسملة')?.value).toBe('315,000 IQD');
    const count=doc.tables.find(t=>t.title.startsWith('قائمة الجرد'))!;
    expect(count.rows[0]).toContain(270000);
    expect(count.rows[0]).toContain(200000);
    const sheets=buildReportSheets(doc);
    expect(sheets.some(s=>s.rows.some(r=>r.includes(270000)))).toBe(true);
    const pdf=buildReportPdfHtml(doc);
    expect(pdf).toContain('270,000');expect(pdf).toContain('200,000');expect(pdf).toContain('القيمة الدفترية المرسملة');
  });
});
