import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import net from 'node:net';
const h = vi.hoisted(() => ({ plan: [] as { table: string; rows: any[] }[], reads: [] as any[], writes: [] as any[], tx: false, grants: {} as any }));
const dialect = new MySqlDialect();
function select(projection?: Record<string, any>) {
  let table: any, predicate: any, locked = false, limit = Infinity;
  const q: any = {
    from: (value: any) => { table = value; return q; }, where: (value: any) => { predicate = value; return q; },
    limit: (value: number) => { limit = value; return q; }, for: () => { locked = true; return q; },
    orderBy: () => q, offset: () => q,
    then: (yes: any, no: any) => {
      try {
        const name = getTableName(table), compiled = predicate ? dialect.sqlToQuery(predicate) : { sql: '', params: [] };
        h.reads.push({ table: name, locked, tx: h.tx, limit, ...compiled });
        let rows: any[];
        if (name === 'user_permissions') rows = [h.grants];
        else { const next = h.plan.shift(); expect(next?.table, 'unexpected read: ' + name).toBe(name); rows = next!.rows; }
        if (projection) rows = rows.map(row => Object.fromEntries(Object.entries(projection).map(([alias, column]) => {
          const property = Object.entries(getTableColumns(table)).find(([, value]) => value === column)?.[0];
          return [alias, property ? row[property] : undefined];
        })));
        return Promise.resolve(rows.slice(0, limit)).then(yes, no);
      } catch (error) { return Promise.reject(error).then(yes, no); }
    },
  };
  return q;
}
vi.mock('./db', async () => ({ schema: await import('../drizzle/schema'), db: {
  select,
  transaction: async (run: any) => {
    h.tx = true; const before = h.writes.length;
    const tx = { select,
      update: (table: any) => ({ set: (row: any) => ({ where: async (predicate: any) => { h.writes.push({ table: getTableName(table), row, ...dialect.sqlToQuery(predicate) }); } }) }),
      insert: (table: any) => ({ values: async (row: any) => { h.writes.push({ table: getTableName(table), row }); } }),
    };
    try { return await run(tx); } catch (error) { h.writes.splice(before); throw error; } finally { h.tx = false; }
  },
}, queryCache: { get: async () => undefined, set: async () => undefined, invalidate: async () => undefined }, CACHE_TTL: { SUBSCRIPTION: 1 } }));
import { partyDirectoryRouter } from './partyDirectory';
import { customerDirectoryRouter } from './customerDirectoryRouter';
import { directoryProfileVersion } from './customerDirectoryService';
import { clearPermissionsCache } from './permissionMiddleware';
const store = { id: 'store-a', ownerOpenId: 'owner', isActive: true };
const account = { id: 'editing-party', storeId: store.id, name: 'اسم قديم', nameKey: 'اسم قديم', code: 'A-EDIT', phone: null, version: 7, kind: 'person', category: 'فحص', address: '', note: '', archived: false };
const profile = { id: 'editing-profile', storeId: store.id, name: 'ملف قديم', publicCode: 'C-EDIT-00001', phone: null, note: '' };
const customerCandidate = { id: 'candidate-profile', name: 'أحْمَـد ١٢', publicCode: 'C-MATCH-0001', phone: '07701234567', note: 'private candidate note' };
const partyCandidate = { ...account, id: 'candidate-party', name: 'أحْمَـد ١٢', code: 'A-MATCH', phone: '07701234567', version: 4 };
const ctx = (role: 'store_admin' | 'user' = 'store_admin', storeId = store.id, userId = 'owner') => ({ req: {} as any, res: {} as any, user: { userId, storeId, role, name: 'Synthetic owner' } });
const p = (context = ctx()) => partyDirectoryRouter.createCaller(context);
const c = (context = ctx()) => customerDirectoryRouter.createCaller(context);
const add = (table: string, rows: any[]) => h.plan.push({ table, rows });
const ps = (rows: any[]) => add('xm_parties', rows), cs = (rows: any[]) => add('store_customers', rows), ls = (rows: any[] = []) => add('xm_party_links', rows), ss = () => add('stores', [store]);
function partyReview(candidates = [customerCandidate], parties: any[] = [], cross = true) { ss(); ps(parties); if (cross) cs(candidates); }
function partyWrite(candidates = [customerCandidate], parties: any[] = [], review = true, cross = true) { ss(); ls(); ps([account]); ps([account]); ls(); if (review) { ps(parties); if (cross) cs(candidates); } }
function customerReview(parties = [partyCandidate], customers: any[] = [], phone = '') { ss(); ss(); cs(customers); if (phone) cs(customers); ps(parties); }
function customerWrite(parties = [partyCandidate], customers: any[] = [], phone = '', review = true, row = profile) { ss(); ss(); ss(); cs([row]); if (review) { cs(customers); if (phone) cs(customers); ps(parties); } }
const partyInput = (overrides: any = {}) => ({ id: account.id, version: 7, name: 'احمد 12', phone: '', kind: 'person' as const, category: 'فحص', ...overrides });
const customerInput = (overrides: any = {}) => ({ id: profile.id, version: directoryProfileVersion(profile), name: 'احمد 12', phone: '', ...overrides });
beforeEach(() => {
  vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(() => { throw Error('Network forbidden in focused tests'); });
  vi.stubGlobal('fetch', async () => { throw Error('HTTP forbidden'); });
  vi.stubEnv('MILON_CUSTOMER_DIRECTORY_ENABLED', '1'); vi.stubEnv('MILON_CUSTOMER_DIRECTORY_DEGRADED', '0'); vi.stubEnv('MILON_CUSTOMER_WORKFLOW_ENABLED', '1'); vi.stubEnv('MILON_UNIFIED_PARTIES', 'read');
  vi.stubEnv('PLATFORM_OWNER_ACCESS_ENABLED', '0'); vi.stubEnv('PLATFORM_ACCOUNT_GUARDS_ENABLED', '0');
  clearPermissionsCache(); h.plan = []; h.reads = []; h.writes = []; h.tx = false;
  h.grants = { userId: 'owner', accountingView: true, accountingManage: true, salesAdd: true, salesView: true, hrEmployeesView: true, hrPayrollView: true, hrAdvancesView: true, hrRewardsView: true };
});
afterEach(() => { expect(h.plan).toHaveLength(0); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it('party rename requires reciprocal Arabic-normalized customer review and explicit distinct confirmation under lock', async () => {
  partyReview(); const result = await p().check({ name: 'احمد 12', phone: '', except: account.id });
  expect(result.items).toMatchObject([{ id: 'customer:' + customerCandidate.id, code: customerCandidate.publicCode }]);
  expect(JSON.stringify(result)).not.toContain(customerCandidate.note);
  partyWrite(); await expect(p().edit(partyInput())).rejects.toMatchObject({ code: 'CONFLICT', message: 'IDENTITY_REVIEW_REQUIRED' }); expect(h.writes).toHaveLength(0);
  partyWrite(); await expect(p().edit(partyInput({ review: result.version }))).resolves.toEqual({ id: account.id });
  expect(h.writes[0]).toMatchObject({ table: 'xm_parties', row: { version: 8, name: 'احمد 12' } });
  expect(h.writes[1].row.details).toContain('customer:' + customerCandidate.id);
  const reads = h.reads.filter(r => r.tx); expect(reads[0]).toMatchObject({ table: 'stores', locked: true });
  expect(reads.filter(r => ['xm_parties', 'store_customers'].includes(r.table)).every(r => r.locked)).toBe(true);
  const query = h.reads.find(r => r.table === 'store_customers');
  expect(query.sql).toContain("cl.role='customer'"); expect(query.sql).toContain('cl.party_id=?'); expect(query.sql).toContain('BINARY cl.source_key=BINARY'); expect(query.params).toContain(account.id); expect(query.limit).toBe(21);
});
it('customer rename applies reciprocal account review and writes only its own versioned profile', async () => {
  customerReview(); const result = await c().identityReview({ id: profile.id, name: 'احمد 12' });
  expect(result.items).toEqual([{ id: 'party:' + partyCandidate.id, publicCode: partyCandidate.code, name: partyCandidate.name, last4: '4567' }]);
  customerWrite(); await expect(c().update(customerInput())).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: 'IDENTITY_REVIEW_REQUIRED' }); expect(h.writes).toHaveLength(0);
  customerWrite(); const saved = await c().update(customerInput({ identityReviewVersion: result.version }));
  expect(saved).toMatchObject({ id: profile.id, publicCode: profile.publicCode, name: 'احمد 12', canEdit: true }); expect(saved.version).not.toBe(directoryProfileVersion(profile));
  expect(h.writes.map(w => w.table)).toEqual(['store_customers', 'audit_log']); expect(h.writes[1].row.details).toContain('party:' + partyCandidate.id);
  const query = h.reads.find(r => r.table === 'xm_parties'); expect(query.sql).toContain("own.role='customer'"); expect(query.params).toContain('customer:' + profile.id);
  expect(query.sql).not.toContain("l.role IN ('customer','employee','delivery')"); expect(query.limit).toBe(51);
  expect(h.reads.filter(r => r.tx).every(r => r.locked)).toBe(true);
});
it.each(['party', 'customer'])('phone-only change also requires reciprocal review (%s)', async direction => {
  if (direction === 'party') { partyWrite(); await expect(p().edit(partyInput({ name: account.name, phone: '+9647701234567' }))).rejects.toMatchObject({ message: 'IDENTITY_REVIEW_REQUIRED' }); }
  else { customerWrite([partyCandidate], [], '07701234567'); await expect(c().update(customerInput({ name: profile.name, phone: '07701234567' }))).rejects.toMatchObject({ message: 'IDENTITY_REVIEW_REQUIRED' }); }
  expect(h.writes).toHaveLength(0);
});
it('invalidates party confirmation when a matching customer changes versioned note between review and save', async () => {
  partyReview(); const result = await p().check({ name: 'احمد 12', phone: '', except: account.id });
  partyWrite([{ ...customerCandidate, note: 'concurrent note change' }]); await expect(p().edit(partyInput({ review: result.version }))).rejects.toMatchObject({ message: 'IDENTITY_REVIEW_REQUIRED' }); expect(h.writes).toHaveLength(0);
});
it.each(['version', 'new candidate'])('invalidates customer confirmation on concurrent %s', async mode => {
  customerReview(); const result = await c().identityReview({ id: profile.id, name: 'احمد 12' });
  customerWrite(mode === 'version' ? [{ ...partyCandidate, version: 5 }] : [partyCandidate, { ...partyCandidate, id: 'new-match' }]);
  await expect(c().update(customerInput({ identityReviewVersion: result.version }))).rejects.toMatchObject({ message: 'IDENTITY_REVIEW_REQUIRED' }); expect(h.writes).toHaveLength(0);
});
it('invalidates customer confirmation when another customer changes its opaque version', async () => {
  customerReview([], [customerCandidate]); const result = await c().identityReview({ id: profile.id, name: 'احمد 12' });
  customerWrite([], [{ ...customerCandidate, note: 'new version' }]); await expect(c().update(customerInput({ identityReviewVersion: result.version }))).rejects.toMatchObject({ message: 'IDENTITY_REVIEW_REQUIRED' }); expect(h.writes).toHaveLength(0);
});
it('notes-only edits in both directions keep shared identities and skip identity queries', async () => {
  partyWrite([], [], false); await p().edit(partyInput({ name: account.name, note: 'ملاحظة حساب' }));
  customerWrite([], [], '', false); await c().update(customerInput({ name: profile.name, note: 'ملاحظة ملف' }));
  expect(h.writes.filter(w => w.table === 'store_customers')[0].row.note).toBe('ملاحظة ملف'); expect(h.reads.filter(r => r.table === 'store_customers')).toHaveLength(1);
});
it('unchanged historical phone remains exact and old profile versions still fail', async () => {
  const old = { ...profile, phone: '+12025550123' }; customerWrite([], [], '', false, old);
  const saved = await c().update(customerInput({ name: old.name, phone: old.phone, version: directoryProfileVersion(old), note: 'ملاحظة' })); expect(saved.phone).toBe(old.phone);
  customerWrite([], [], '', false); await expect(c().update(customerInput({ version: 'stale' }))).rejects.toMatchObject({ code: 'CONFLICT' });
  ss(); ls(); ps([account]); ps([account]); await expect(p().edit(partyInput({ version: 6 }))).rejects.toMatchObject({ code: 'CONFLICT' });
});
it('sensitive physical account roles deny review and rechecked writes to a limited employee', async () => {
  h.grants.hrEmployeesView = false;
  partyReview([], [partyCandidate]); ls([{ id: 'hidden-link' }]); await expect(p(ctx('user')).check({ name: 'احمد 12', phone: '', except: account.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  partyWrite([], [partyCandidate]); ls([{ id: 'hidden-link' }]); await expect(p(ctx('user')).edit(partyInput({ review: 'a'.repeat(64) }))).rejects.toMatchObject({ code: 'FORBIDDEN' }); expect(h.writes).toHaveLength(0);
});
it('limited reciprocal queries physically exclude hidden roles, but not every linked entity', async () => {
  h.grants.hrEmployeesView = false; h.grants.salesView = false;
  customerReview([]); await c(ctx('user')).identityReview({ id: profile.id, name: 'احمد 12' });
  const query = h.reads.find(r => r.table === 'xm_parties'); expect(query.sql).toContain("hidden.role='employee'"); expect(query.sql).toContain("hidden.role='delivery'"); expect(query.params).toContain(0);
  expect(query.sql).not.toContain("role IN ('customer','employee','delivery')");
});
it('accounting or phone rights do not expand while unified read gate is OFF', async () => {
  vi.stubEnv('MILON_UNIFIED_PARTIES', '0'); partyReview([], [], false); const result = await p().check({ name: 'احمد 12', phone: '', except: account.id }); expect(result.items).toEqual([]);
  partyWrite([], [], true, false); await p().edit(partyInput()); expect(h.reads.some(r => r.table === 'store_customers')).toBe(false);
});
it('workflow OFF and directory OFF deny identity operations without source queries', async () => {
  vi.stubEnv('MILON_CUSTOMER_WORKFLOW_ENABLED', '0');
  await expect(c().identityReview({ id: profile.id, name: 'احمد 12' })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' }); await expect(c().update(customerInput())).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' }); await expect(p().edit(partyInput())).rejects.toMatchObject({ code: 'FORBIDDEN' }); expect(h.reads).toHaveLength(0);
  vi.stubEnv('MILON_CUSTOMER_DIRECTORY_ENABLED', '0'); await expect(c().identityReview({ id: profile.id, name: 'احمد 12' })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' }); expect(h.reads).toHaveLength(0);
});
it('retains owner and concrete active-store enforcement before identity candidates', async () => {
  ss(); ss(); await expect(c(ctx('store_admin', store.id, 'not-owner')).update(customerInput())).rejects.toMatchObject({ code: 'FORBIDDEN' });
  add('stores', []); await expect(c(ctx('store_admin', 'foreign-store')).identityReview({ id: profile.id, name: 'احمد 12' })).rejects.toMatchObject({ code: 'FORBIDDEN' }); expect(h.writes).toHaveLength(0);
});
it.each(['salesAdd', 'accountingView'] as const)('does not acquire reciprocal identity access without %s', async grant => {
  h.grants[grant] = false;
  ss(); ss(); cs([]); const result = await c(ctx('user')).identityReview({ id: profile.id, name: 'احمد 12' }); expect(result.items).toEqual([]);
  ss(); ss(); ss(); cs([profile]); cs([]); await c(ctx('user')).update(customerInput());
  expect(h.reads.some(r => r.table === 'xm_parties')).toBe(false);
});
it('does not accept an old decision after its reciprocal candidate disappears', async () => {
  customerReview(); const result = await c().identityReview({ id: profile.id, name: 'احمد 12' });
  customerWrite([]); await expect(c().update(customerInput({ identityReviewVersion: result.version }))).rejects.toMatchObject({ message: 'IDENTITY_REVIEW_REQUIRED' }); expect(h.writes).toHaveLength(0);
});
it('bounded reciprocal queries fail closed instead of truncating the review decision', async () => {
  customerReview(Array.from({ length: 51 }, (_, i) => ({ ...partyCandidate, id: 'candidate-' + i })));
  await expect(c().identityReview({ id: profile.id, name: 'احمد 12' })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  partyReview(Array.from({ length: 21 }, (_, i) => ({ ...customerCandidate, id: 'candidate-' + i })));
  await expect(p().check({ except: account.id, name: 'احمد 12', phone: '' })).rejects.toMatchObject({ code: 'CONFLICT', message: 'TOO_MANY_SIMILAR_ACCOUNTS' }); expect(h.writes).toHaveLength(0);
});
