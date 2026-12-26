import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { customerCreatePrefill } from '../shared/customerDirectory';
import { aliasMatch, directoryRights, unassignedParties } from './accountAlias';
import { reviewDirectoryIdentity, requireDirectoryDecision } from './customerIdentityGuard';

const state = vi.hoisted(() => ({ active: true, permissions: new Set<string>() }));
vi.mock('./permissionMiddleware', () => ({ userHasPermission: async (_user: unknown, key: string) => state.permissions.has(key) }));
vi.mock('./unifiedGate', () => ({ isUnifiedOn: (store: string, mode: string) => state.active && store === 'one' && mode === 'read' }));
const ctx = { user: { storeId: 'one', userId: 'actor' } } as any;
const dialect = new MySqlDialect();
const candidate = { id: 'pid', publicCode: 'A-0001', name: 'Ali', phone: '07701234567', version: 1 };
function fixture(...results: unknown[][]) {
  const locks: string[] = [];
  const reader = {select: vi.fn(() => {
    const rows = results.shift();
    if (!rows) throw Error('Unexpected read');
    const q: any = { from: () => q, where: () => q, orderBy: () => q, limit: () => q,
      for: (kind: string) => { locks.push(kind); return rows; },
      then: (done: any) => Promise.resolve(rows).then(done) };
    return q;
  })};
  return { reader: reader as any, locks };
}
beforeEach(() => { state.active = true; state.permissions = new Set(['salesAdd','accountingView','accountingManage']); });
describe('one operational customer and explicit V1 account resolution', () => {
  it.each(['A-1234', 'a-ABCD', 'C-1234', 'CUST-1234'])('never turns %s into a name', code => {
    expect(customerCreatePrefill(code)).toEqual({ name: '', phone: '' });
  });
  it('no accounting alias without rollout, view or matching store', async () => {
    expect(await aliasMatch({ user: { storeId: 'two' } } as any, 'Ali')).toBeUndefined();
    state.active = false; expect(await aliasMatch(ctx, 'Ali')).toBeUndefined();
    state.active = true; state.permissions.delete('accountingView');
    expect(await aliasMatch(ctx, 'Ali')).toBeUndefined();
  });
  it('scopes the link by tenant and exact customer source, escaping search wildcards', async () => {
    const compiled = dialect.sqlToQuery((await aliasMatch(ctx, 'a%_'))!);
    expect(compiled.sql).toContain("al.role='customer'");
    expect(compiled.sql).toContain("BINARY CONCAT('customer:',`store_customers`.`id`)");
    expect(compiled.sql).toContain('ap.store_id=al.store_id');
    expect(compiled.sql).toContain('ap.archived=0');
    expect(compiled.sql).toContain("h.role='employee'");
    expect(compiled.sql).toContain("h.role='delivery'");
    expect(compiled.params).toContain('one');
    expect(compiled.params).toContain('a!%!_%');
  });
  it.each(['accountingManage','salesAdd'])('does not offer unlinked accounts without %s', async permission => {
    state.permissions.delete(permission);
    const { reader } = fixture();
    expect(await unassignedParties(reader, (await directoryRights(ctx))!, 'Ali', 0)).toEqual({ unlinked: [], unlinkedHasMore: false });
    expect(reader.select).not.toHaveBeenCalled();
  });
  it('presents a masked party candidate and invalidates a distinct decision after a party version change', async () => {
    const input = { name: 'Ali', scope: 'sale' as const };
    const found = await reviewDirectoryIdentity(fixture([], [candidate]).reader,'one','actor',input,false,true);
    expect(found.items).toEqual([{id:'party:pid', publicCode:'A-0001', name:'Ali', last4:'4567'}]);
    const changed = fixture([], [{...candidate,version:2}]);
    await expect(requireDirectoryDecision(changed.reader,'one','actor',{...input,identityReviewVersion:found.version},true)).rejects.toMatchObject({message:'IDENTITY_REVIEW_REQUIRED'});
    expect(changed.locks).toEqual(['update','update']);
    await expect(requireDirectoryDecision(fixture([], [candidate]).reader,'one','actor',{...input,identityReviewVersion:found.version},true)).resolves.toEqual({identityReviewVersion:found.version,candidateIds:['party:pid']});
  });
});
