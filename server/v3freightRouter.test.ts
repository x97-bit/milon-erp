import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {getTableName} from 'drizzle-orm';
import {MySqlDialect} from 'drizzle-orm/mysql-core';
import {calculateFreight, freightComponent} from './v2freightCost';

const state = vi.hoisted(() => ({rows: {} as Record<string, any[]>, permissions: null as any, queries: [] as any[], events: [] as string[], transactions: 0, fail: ''}));
vi.mock('./trpc', async () => {
  const {initTRPC, TRPCError} = await import('@trpc/server'); const t = initTRPC.context<any>().create();
  return {router: t.router, middleware: t.middleware, protectedProcedure: t.procedure.use(t.middleware(async ({ctx, next}) => {
    if (!ctx.user?.storeId) throw new TRPCError({code: 'NOT_FOUND'}); return next({ctx});
  }))};
});
vi.mock('./db', async () => {
  const schema = await import('../drizzle/schema');
  const {getTableName} = await import('drizzle-orm');
  const {MySqlDialect} = await import('drizzle-orm/mysql-core');
  const select = () => {
    let name = '', condition: any;
    const chain: any = {from: (table: any) => {name = getTableName(table); return chain;}, where: (value: any) => {condition = value; return chain;}, orderBy: () => chain, limit: () => chain, for: () => chain,
      then: (resolve: any, reject: any) => {
        state.events.push('read:' + name); state.queries.push({name, condition: new MySqlDialect().sqlToQuery(condition)});
        if (state.fail === name) return Promise.reject(Error('source unavailable')).then(resolve, reject);
        return Promise.resolve(name === 'user_permissions' ? state.permissions ? [state.permissions] : [] : state.rows[name] ?? []).then(resolve, reject);
      }};
    return chain;
  };
  const db = {select, transaction: async (work: any) => {state.transactions++; state.events.push('transaction'); return work({select});}};
  return {db, schema};
});
vi.mock('./storeFinanceLock', () => ({lockStoreFinance: async () => {state.events.push('store-lock');}}));
vi.mock('./accountingPeriodGuard', () => ({assertAccountingPeriodOpen: vi.fn(), isCanonicalBusinessDate: (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(date).toISOString().slice(0, 10) === date}));
vi.mock('./operationReceipt', async () => {const {z} = await import('zod'); return {operationRequestId: z.string().min(1), operationFingerprint: () => 'a'.repeat(64), withOperation: async (_tx: any, _actor: any, _kind: any, _input: any, fn: any) => fn()};});
vi.mock('./purchaseCorrection', () => ({loadPurchaseCorrections: vi.fn().mockResolvedValue([])}));
vi.mock('./rem24inventoryPosting', () => ({postInventoryLedger: vi.fn()}));
import {v2freightRouter} from './v2freightRouter';
import {clearPermissionsCache} from './permissionMiddleware';
const old = process.env.XM_V2_DEVELOPMENT_GRANTS;
let index = 0;
const api = (role = 'store_admin', storeId = 'A') => v2freightRouter.createCaller({user: {userId: 'freight-unit-' + index++, storeId, role}, req: {}, res: {}} as any);
function fixtures() {
  const component = freightComponent.parse({id: 'shipping', kind: 'shipping', amount: '100', treatment: 'capitalize', payeeKind: 'third-party', partyId: 'carrier', partyName: 'ناقل', evidenceRef: 'invoice-carrier', basis: 'value'});
  const result = calculateFreight('supplier', 'A', 'IQD', [{purchaseId: 'p', inventoryId: 'i', quantity: 1, productUnits: 1000n}], [component], 'original-invoice');
  const d = {id: 'd', storeId: 'A', supplierId: 'supplier', sourceRef: result.sourceRef, effectiveDate: '2026-12-24', currency: 'IQD', kind: 'post', payload: JSON.stringify(result)};
  const r = {...d, id: 'r', kind: 'reverse', reversesId: 'd', effectiveDate: '2027-01-10', sourceRef: 'reversal:d', payload: JSON.stringify({originalId: 'd', ...result})};
  const entry = {id: 'e', storeId: 'A', documentId: 'd', partyId: 'carrier', partyName: 'ناقل', partyKind: 'third-party', currency: 'IQD', amountUnits: '100', effectiveDate: d.effectiveDate, evidenceRef: 'invoice-carrier'};
  state.rows.xm_v2_freight_documents = [d, r]; state.rows.xm_v2_freight_liabilities = [entry, {...entry, id: 're', documentId: 'r', amountUnits: '-100', effectiveDate: r.effectiveDate}];
}
beforeEach(() => {state.rows = {}; state.permissions = null; state.queries = []; state.events = []; state.transactions = 0; state.fail = ''; clearPermissionsCache(); process.env.XM_V2_DEVELOPMENT_GRANTS = JSON.stringify({A: ['freight']});});
afterEach(() => {clearPermissionsCache(); if (old === undefined) delete process.env.XM_V2_DEVELOPMENT_GRANTS; else process.env.XM_V2_DEVELOPMENT_GRANTS = old;});

describe('XM-07-07 freight router contract with in-memory executor only', () => {
  it('requires explicit opt-in and the store feature before starting any financial transaction', async () => {
    await expect(api().liabilities({optIn: false, currency: 'IQD'} as any)).rejects.toMatchObject({code: 'BAD_REQUEST'});
    process.env.XM_V2_DEVELOPMENT_GRANTS = '{}'; await expect(api().liabilities({optIn: true, currency: 'IQD'})).rejects.toMatchObject({code: 'FORBIDDEN'});
    expect(state.transactions).toBe(0); expect(state.queries).toEqual([]);
  });
  it('rejects a store not in the explicit allowlist', async () => {
    await expect(api('store_admin', 'B').liabilities({optIn: true, currency: 'IQD'})).rejects.toMatchObject({code: 'FORBIDDEN'}); expect(state.transactions).toBe(0);
  });
  it('uses the real permission middleware requiring both purchasesView and accountingView', async () => {
    for (const permissions of [{purchasesView: true, accountingView: false}, {purchasesView: false, accountingView: true}, null]) {
      state.permissions = permissions; await expect(api('user').liabilities({optIn: true, currency: 'IQD'})).rejects.toMatchObject({code: 'FORBIDDEN'});
    }
    expect(state.transactions).toBe(0);
  });
  it('requires both manage permissions before a post can open its transaction', async () => {
    for (const permissions of [{purchasesManage: true, accountingManage: false}, {purchasesManage: false, accountingManage: true}]) {
      state.permissions = permissions; await expect(api('user').post({optIn: true} as any)).rejects.toMatchObject({code: 'FORBIDDEN'});
    }
    expect(state.transactions).toBe(0);
  });
  it('reads obligations and documents in one store-first transaction with exact store and currency SQL predicates', async () => {
    fixtures(); const result = await api().liabilities({optIn: true, currency: 'IQD', asOf: '2026-12-24', partyId: 'carrier'});
    expect(state.transactions).toBe(1); expect(state.events).toEqual(['transaction', 'store-lock', 'read:xm_v2_freight_liabilities', 'read:xm_v2_freight_documents']);
    for (const query of state.queries) {expect(query.condition.params).toEqual(['A', 'IQD']); expect(query.condition.sql).toContain('store_id'); expect(query.condition.sql).toContain('currency');}
    expect(result.balances).toEqual([{partyId: 'carrier', amount: '100', amountUnits: '100'}]); expect(result.entries[0].sourceRef).toBe('original-invoice'); expect(result.entries[0].cashUnits).toBe('0');
  });
  it('allows explicitly authorized viewers without granting write capability', async () => {
    state.permissions = {purchasesView: true, accountingView: true}; fixtures(); const result = await api('user').liabilities({optIn: true, currency: 'IQD'});
    expect(result.balances[0].amountUnits).toBe('0'); expect(result.entries[1].reversesId).toBe('d');
  });
  it('fails closed on a database adapter read error without fabricating balances', async () => {
    fixtures(); state.fail = 'xm_v2_freight_documents'; await expect(api().liabilities({optIn: true, currency: 'IQD'})).rejects.toThrow('source unavailable');
  });
  it('rejects an alien store row even if a broken executor returns it despite scoped predicates', async () => {
    fixtures(); state.rows.xm_v2_freight_liabilities[0].storeId = 'B'; await expect(api().liabilities({optIn: true, currency: 'IQD'})).rejects.toMatchObject({code: 'CONFLICT'});
  });
});
