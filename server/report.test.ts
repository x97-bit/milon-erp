import { describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
vi.mock('./db', () => ({ db: { execute: vi.fn() } }));
import { cumulativeInvoiceShare, compareInvoiceItemIds, allocatedInvoiceRevenueSqlText } from './invoiceRevenueMath';
import { buildAccountingItemBreakdown } from './accountingItemCategories';
import { historicalProductEvents } from './historicalProductReport';
import { reportAllocatedSaleItems } from './reportsRevenueAllocation';
import { discountStateFor, discountFactorSqlText } from './discountFactor';
import { buildSalesDocument } from '../client/src/utils/reportsHubDocuments';
import { buildReportSheets, buildReportPdfHtml } from '../client/src/utils/reportsHubExports';

const dialect = new MySqlDialect();
describe('XM-10-01 / XM-10-03 shared invoice allocation', () => {
  it.each([2, -2, 210, 0, 2147483647])('integer shares reconcile for total %i and multiple quantities', total => {
    const weights = [2, 5, 0, 3]; let before = 0;
    const shares = weights.map(w => { const v = cumulativeInvoiceShare(before + w, total, 10) - cumulativeInvoiceShare(before, total, 10); before += w; return v; });
    expect(shares.reduce((a, b) => a + b, 0)).toBe(total);
    const breakdown = buildAccountingItemBreakdown(weights.map((quantity, i) => ({ invoiceId: 'one', invoiceRevenue: total, itemId: String(i), quantity, priceDinar: 1, purchaseCostDinar: 0, productType: ['phone','accessory','spare_part','other'][i] })), [], []);
    expect(Object.values(breakdown.categories).map(c => c.revenue).reduce((a,b)=>a+b,0)).toBe(total);
    expect([breakdown.categories.phones.revenue, breakdown.categories.accessories.revenue, breakdown.categories.spareParts.revenue, breakdown.categories.other.revenue]).toEqual(shares);
  });
  it('binary ID order is identical for accounting and SQL, not locale collation', () => {
    const ids = ['item_a', 'item-b', 'item-Z'];
    expect([...ids].sort(compareInvoiceItemIds)).toEqual(['item-Z', 'item-b', 'item_a']);
    const breakdown = buildAccountingItemBreakdown(ids.map((id,i)=>({invoiceId:'one',invoiceRevenue:2,itemId:id,quantity:1,priceDinar:1,purchaseCostDinar:0,productType:['phone','accessory','spare_part'][i]})),[],[]);
    expect([breakdown.categories.spareParts.revenue,breakdown.categories.accessories.revenue,breakdown.categories.phones.revenue]).toEqual([1,0,1]);
    const q = dialect.sqlToQuery(reportAllocatedSaleItems('tenant', sql``));
    expect(q.sql).toContain('ORDER BY BINARY itemId ROWS UNBOUNDED PRECEDING');
    expect(q.sql).toContain(allocatedInvoiceRevenueSqlText());
  });
  it('product filters apply after whole-invoice allocation and returns retain event dates', () => {
    const q = dialect.sqlToQuery(historicalProductEvents({storeId:'tenant',dateFrom:'2026-10-01',dateTo:'2026-10-31',productType:'phone',limit:10}));
    expect(q.sql).toContain('a.allocatedRevenueDinar AS revenueDinar');
    expect(q.sql).toContain(') a WHERE a.productType = ?');
    expect(q.sql).not.toContain('AND si.product_type = ? AND s.saleDate');
    expect(q.sql).toContain('-r.refundAmountDinar');
    expect(q.sql).toContain('r.returnDate >= ?');
    expect(q.sql).not.toContain('returned_quantity');
    expect(q.params).toEqual(['tenant','tenant','2026-10-01','2026-10-31','phone','tenant','phone','2026-10-01','2026-10-31']);
  });
  it('preserves free and no-line invoice adjustments without fabricated stock', () => {
    const b=buildAccountingItemBreakdown([{invoiceId:'free',invoiceRevenue:7,itemId:'zero',productType:'phone',priceDinar:0,quantity:2,purchaseCostDinar:0},{invoiceId:'empty',invoiceRevenue:9}],[],[]);
    expect(b.totals.grossRevenue).toBe(16);expect(b.categories.invoiceAdjustments.revenue).toBe(16);expect(b.categories.invoiceAdjustments.quantity).toBe(0);
  });
});
describe('XM-14-07 legacy discount diagnosis and export projection', () => {
  it.each([
    [{subtotalDinar:100,totalPriceDinar:100,discountAmount:0},1,false],
    [{subtotalDinar:100,totalPriceDinar:0,discountAmount:100},0,false],
    [{subtotalDinar:null,totalPriceDinar:70,discountAmount:30},0.7,false],
    [{subtotalDinar:0,totalPriceDinar:70,discountAmount:30},0.7,false],
    [{subtotalDinar:100,totalPriceDinar:0,discountAmount:150},0,true],
    [{subtotalDinar:0,totalPriceDinar:-30,discountAmount:30},1,true],
    [{subtotalDinar:100,totalPriceDinar:100,discountAmount:-5},1,true],
  ] as const)('explicit policy %j', (sale,factor,invalid)=> {expect(discountStateFor(sale).factor).toBeCloseTo(factor);expect(discountStateFor(sale).invalid).toBe(invalid);});
  it('rejects unsafe SQL aliases rather than interpolating them',()=>expect(()=>discountFactorSqlText('s; SELECT')).toThrow('INVALID_SQL_ALIAS'));
  it('carries monetary shares and invalid diagnostics unchanged into PDF and Excel projections', () => {
    const data:any={summary:{salesCount:1,totalDinar:2,totalUSD:0,discountDinar:1,itemsSold:3,costDinar:0,profitDinar:2,profitStatus:'complete',marginPercent:100,returnsCount:0},bySeller:[{sellerName:'S',salesCount:1,totalDinar:2,totalUSD:0,profitDinar:2}],topItems:[{label:'A',productType:'phone',quantity:1,revenueDinar:1,revenueUSD:0,profitDinar:1},{label:'B',productType:'accessory',quantity:1,revenueDinar:0,revenueUSD:0,profitDinar:0},{label:'C',productType:'spare_part',quantity:1,revenueDinar:1,revenueUSD:0,profitDinar:1}],rows:[{id:'one',invoiceNumber:'ONE',saleDate:'2026-12-24',sellerName:'S',customerName:'C',saleType:'cash',paymentMethod:'cash',itemsCount:3,totalDinar:2,totalUSD:0,profitDinar:2}],truncated:false,diagnostics:{invoiceLineMismatchCount:1,invalidDiscountCount:1,invoicesWithoutItems:0,missingCostCount:0,revenueFormulaDifferenceDinar:1},exportPage:{verified:true,snapshot:'a'.repeat(64),rowCount:1}};
    const d=buildSalesDocument(data,{text:(_ar,en)=>en,storeName:'Synthetic',periodLabel:'day',generatedAt:'fixed'});
    expect(d.tables[1].rows.reduce((sum,r)=>sum+Number(r[3]),0)).toBe(2);
    expect(d.tables[2].rows[0][8]).toBe(2);
    expect(buildReportPdfHtml(d)).toContain('invalid discount 1');
    expect(JSON.stringify(buildReportSheets(d))).toContain('invalid discount 1');
  });
});
