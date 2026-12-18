import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assertDatabaseIntegrationEnvironment } from '../vitest.integration.config';
import { businessDate, addBusinessDays } from '../shared/businessDate';

// Opt-in, local scratch schema only. No production credentials, DDL or table resets.
const target = new URL(assertDatabaseIntegrationEnvironment(process.env));
if (target.host !== '127.0.0.1:3306' || target.username !== 'audit1218lab' ||
    target.pathname !== '/milon_audit_1218_test' || target.search || target.hash ||
    process.env.NODE_ENV !== 'test' || process.env.MILON_CUSTOMER_DIRECTORY_ENABLED !== '1' ||
    process.env.MILON_CUSTOMER_WORKFLOW_ENABLED !== '1') throw new Error('Local synthetic warranty lab only');

// Force ONLY the two WR ids to coincide. MySQL itself rejects the second row;
// no mocked SQL, transactions, counter, inventory, journal or cash operations.
const fault = vi.hoisted(() => ({ duplicate: '', calls: 0 }));
vi.mock('nanoid', async original => {
  const real = await original<typeof import('nanoid')>();
  return { ...real, nanoid: (size?: number) => {
    if (fault.duplicate && size === 10) { fault.calls++; return fault.duplicate; }
    return real.nanoid(size);
  }};
});
vi.mock('./auth', async original => ({ ...await original<typeof import('./auth')>(), logAuditEvent: async () => undefined }));
vi.mock('./notificationRouter', () => ({ createStoreNotification: async () => undefined }));
const { pool } = await import('./db');
const { salesRouter } = await import('./salesRouter');
const { warrantyRouter } = await import('./warrantyRouter');
const uid = () => randomUUID();
const scope = `wrtest-${uid().slice(0, 12)}`;
const day = businessDate(), year = day.slice(0, 4), prefix = `WR-${year}-`;
const query = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args))[0] as any;
const ctx = (storeId: string) => ({req:{}, res:{}, user:{role:'admin', storeId, userId:storeId, name:'Test'}} as any);
const sales = (id: string) => salesRouter.createCaller(ctx(id));
const manual = (id: string, saleId: string) => warrantyRouter.createCaller(ctx(id)).create({
  saleId, customerName: 'Test', deviceName:'Manual', startDate:day, durationDays:30,
});
async function store(suffix: string) {
  const id = `${scope}-${suffix}`;
  await query('INSERT INTO stores (id,name,slug,owner_open_id) VALUES (?,?,?,?)',[id,id,id,id]);
  await query("INSERT INTO cash_register_sessions(id,store_id,opened_by,session_date,status) VALUES (?,?,?,?,'open')",[uid(),id,id,day]);
  return id;
}
async function inventory(id: string, types: string[]) {
  const items = types.map((type, index) => ({inventoryId:uid(), name:`Test ${index}`, priceDinar:1000, type}));
  await query('INSERT INTO inventory(id,store_id,name,product_type,imei,sale_price_dinar,quantity) VALUES ?',
    [items.map(i=>[i.inventoryId,id,i.name,i.type,i.type==='phone'?i.inventoryId:null,1000,i.type==='phone'?1:3])]);
  return {requestId:uid(), guest:true, saleDate:day, customerName:'', sellerName:'Test', warrantyDays:30,
    items:items.map(({type: _type,...item})=>item)};
}
async function seedSale(storeId: string, name = 'Test', profileId: string | null = null) {
  const id = uid();
  await query('INSERT INTO sales (id,store_id,sellerName,customerName,customer_profile_id,saleDate,invoiceNumber,totalPriceDinar) VALUES (?,?,?,?,?,?,?,?)',
    [id,storeId,'Test',name,profileId,day,`X${id.slice(0,16)}`,1000]);
  return id;
}
async function existing(storeId: string, saleId: string, numbers: string[]) {
  await query('INSERT INTO warranties (id,store_id,sale_id,warranty_number,customer_name,device_name,start_date,end_date) VALUES ?',
    [numbers.map(n=>[uid(),storeId,saleId,n,'Test','Legacy',day,day])]);
}
beforeAll(async () => {
  expect((await query('SELECT DATABASE() AS db'))[0].db).toBe('milon_audit_1218_test');
});
afterAll(async () => { await pool.end(); });

describe('Warranty and customer count SQL integration', () => {
  it('rolls back the entire cash sale on a second WR conflict, then posts once with an idempotent replay', async () => {
    const id = await store('rollback');
    const request = await inventory(id, ['phone','phone','accessory']);
    fault.duplicate = uid();
    try { await expect(sales(id).create(request)).rejects.toThrow('تعذر تسجيل ضمان الأجهزة'); }
    finally { fault.duplicate = ''; }
    expect(fault.calls).toBe(2);
    for (const table of ['sales','sale_items','customer_guest_sales','warranties','cash_register_transactions','journal_entries','inventory_movements']) {
      expect(await query(`SELECT * FROM ${table} WHERE store_id=?`,[id]),table).toHaveLength(0);
    }
    expect(await query("SELECT * FROM inventory WHERE store_id=? AND status='in_stock' AND sold_to_sale_id IS NULL AND ((product_type='phone' AND quantity=1) OR (product_type='accessory' AND quantity=3))",[id])).toHaveLength(3);
    const result = await sales(id).create(request);
    expect((await sales(id).create(request)).id).toBe(result.id);
    const rows = await query(`SELECT w.warranty_number AS n,w.end_date AS endDate,i.product_type AS type,i.imei=w.device_imei AS matchesImei
      FROM warranties w JOIN sale_items i ON i.id=w.sale_item_id AND i.store_id=w.store_id AND i.sale_id=w.sale_id
      WHERE w.store_id=? AND w.sale_id=? ORDER BY w.warranty_number`,[id,result.id]);
    expect(rows).toEqual(['0001','0002'].map(n=>({n:prefix+n,endDate:addBusinessDays(day,30),type:'phone',matchesImei:1})));
    expect(await query('SELECT DISTINCT sale_item_id FROM warranties WHERE store_id=?',[id])).toHaveLength(2);
    expect(await query('SELECT * FROM sales WHERE store_id=?',[id])).toHaveLength(1);
    expect(await query('SELECT amount_iqd FROM cash_register_transactions WHERE store_id=?',[id])).toEqual([{amount_iqd:3000}]);
    expect(await query('SELECT debit_amount_iqd FROM journal_entries WHERE store_id=?',[id])).toEqual([{debit_amount_iqd:3000}]);
    expect(await query('SELECT * FROM inventory_movements WHERE store_id=?',[id])).toHaveLength(3);
  });
  it('reserves consecutive numbers across concurrent manual and automatic issuance beyond 9999', async () => {
    const id = await store('concurrent'), saleId = await seedSale(id);
    await existing(id,saleId,[prefix+'9999',prefix+'10000',prefix+'999999junk',`WR-${Number(year)-1}-900000`]);
    const request = await inventory(id,['phone','phone']);
    const [first, second] = await Promise.all([manual(id,saleId), sales(id).create(request)]);
    const rows = await query('SELECT warranty_number AS n FROM warranties WHERE store_id=? AND sale_id=?',[id,second.id]);
    expect([first.warrantyNumber,...rows.map((r:any)=>r.n)].sort()).toEqual(['10001','10002','10003'].map(n=>prefix+n));
    expect((await manual(id,saleId)).warrantyNumber).toBe(prefix+'10004');
  });
  it('keeps store sequences isolated, recovers imported high water, and skips uncovered phones and accessories', async () => {
    const id = await store('isolated');
    const sale = await sales(id).create({...await inventory(id,['phone']),warrantyDays:0});
    await sales(id).create(await inventory(id,['accessory']));
    expect(await query('SELECT * FROM warranties WHERE store_id=?',[id])).toHaveLength(0);
    expect((await manual(id,sale.id)).warrantyNumber).toBe(prefix+'0001');
    await existing(id,sale.id,[prefix+'9998']);
    for (const n of ['9999','10000','10001']) expect((await manual(id,sale.id)).warrantyNumber).toBe(prefix+n);
  });
  it('uses profile IDs across pages and separates confirmed guests from unlinked invoices within each store', async () => {
    const id = await store('stats'), other = await store('other');
    const a=uid(), b=uid();
    await query('INSERT INTO store_customers(id,store_id,name,name_key,public_code,request_key_hash,payload_hash) VALUES ?',
      [[a,b].map(profile=>[profile,id,'Ali','ali',profile,profile,profile])]);
    await seedSale(id,'Ali',a); await seedSale(id,'Ali',b); await seedSale(id,'Renamed',a);
    await seedSale(id,'Ali'); const guest = await seedSale(id,'Ali');
    await query('INSERT INTO customer_guest_sales (store_id,sale_id) VALUES (?,?)',[id,guest]);
    await seedSale(other,'Ali');
    const all = await sales(id).list({includeSummary:true,limit:1});
    expect(all.items).toHaveLength(1);
    expect(all.summary).toMatchObject({totalSales:5,uniqueCustomers:2,guestInvoiceCount:1,unlinkedInvoiceCount:1});
    const filtered = await sales(id).list({includeSummary:true,search:'Renamed'});
    expect(filtered.summary).toMatchObject({totalSales:1,uniqueCustomers:1,guestInvoiceCount:0,unlinkedInvoiceCount:0});
  });
});
