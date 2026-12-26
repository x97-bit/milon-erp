import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableColumns } from 'drizzle-orm';
const h = vi.hoisted(() => {
  const connection = { query: vi.fn(), beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() };
  return { connection, pool: { getConnection: vi.fn(async () => connection), end: vi.fn() }, data: {} as any,
    persisted: new Map<string, any[]>(), initial: new Map<string, any[]>(), commitFailure: false };
});
vi.mock('mysql2/promise', () => ({ default: { createPool: vi.fn(() => h.pool) } }));
vi.mock('./db', () => ({ db: {}, pool: {} }));
import { fullCatalogFixture, fixturePhysicalColumns } from './backupFullCatalogFixture';
import { runFullRestoreDrill, sealVerifiedSnapshot, TABLES_TO_BACKUP } from './scheduledBackup';
import { representativeFiles, memoryStorage, missingFile } from './v4backupFixtures';
import { sealRecoveryFiles } from './recoveryAttachments';
const content = () => {
  const f = representativeFiles();
  h.data = fullCatalogFixture({
    stores: { rows: [{ id: 'lab' }, { id: 'other' }] },
    external_maintenance: f.data.external_maintenance,
    external_maintenance_photos: f.data.external_maintenance_photos,
    inventory: f.data.inventory,
    sales: { rows: [{ id: 'sale-a', storeId: 'lab', saleType: 'cash' }] },
    warranties: f.data.warranties,
  });
  return f;
};
beforeEach(() => {
  vi.stubEnv('BACKUP_ENCRYPTION_SECRET', 'synthetic-v4-backup-key-not-for-production');
  vi.stubEnv('DATABASE_URL', 'mysql://synthetic@127.0.0.1/milon_source_test');
  vi.stubEnv('BACKUP_RESTORE_DRILL_DATABASE_URL', 'mysql://synthetic@127.0.0.1/milon_target_test');
  h.data = {}; h.persisted.clear(); h.initial.clear(); h.commitFailure = false;
  vi.clearAllMocks();
  h.connection.beginTransaction.mockImplementation(async () => { h.initial = structuredClone(h.persisted); });
  h.connection.rollback.mockImplementation(async () => { h.persisted = structuredClone(h.initial); });
  h.connection.commit.mockImplementation(async () => { if (h.commitFailure) throw new Error('synthetic commit interruption'); });
  h.connection.query.mockImplementation(async (sql: string, params: any[] = []) => {
    if (sql === 'SELECT DATABASE() AS database_name') return [[{ database_name: 'milon_target_test' }]];
    if (sql.includes('information_schema.columns')) return [fixturePhysicalColumns(h.data)];
    if (sql === 'SHOW TABLES LIKE ?') return [[{ name: params[0] }]];
    const empty = /^SELECT 1 FROM `([^`]+)` LIMIT 1 FOR UPDATE$/.exec(sql);
    if (empty) return [(h.persisted.get(empty[1]) || []).length ? [{ occupied: 1 }] : []];
    const deleted = /^DELETE FROM `([^`]+)`$/.exec(sql);
    if (deleted) { h.persisted.set(deleted[1], []); return [[]]; }
    const inserted = /^INSERT INTO `([^`]+)` \((.+)\) VALUES/.exec(sql);
    if (inserted) {
      const name = inserted[1], definitions: any = getTableColumns(TABLES_TO_BACKUP[name]);
      const columns = [...inserted[2].matchAll(/`([^`]+)`/g)].map(m => m[1]);
      const properties = columns.map(column => Object.keys(definitions).find(key => definitions[key].name === column)!);
      const stored = h.persisted.get(name) || [];
      for (let i = 0; i < params.length; i += columns.length) stored.push(Object.fromEntries(properties.map((key, n) => [key, params[i + n]])));
      h.persisted.set(name, stored); return [[]];
    }
    const selected = /^SELECT .+ FROM `([^`]+)`$/.exec(sql);
    if (selected) return [structuredClone(h.persisted.get(selected[1]) || [])];
    return [[]];
  });
});
afterEach(() => vi.unstubAllEnvs());
const noWrites = () => expect(h.connection.query.mock.calls.some(([sql]) => /^(INSERT|DELETE) /.test(sql))).toBe(false);
describe('V4 actual restore engine with offline transactional SQL adapter', () => {
  it.each([{}, { emptyOnly: false }, { emptyOnly: true }])('never replaces a populated business target %j', async options => {
    h.data = fullCatalogFixture({ stores: { rows: [{ id: 'lab' }] } });
    h.persisted.set('inventory', [{ id: 'existing-business-row', quantity: 77 }]);
    const before = structuredClone(h.persisted);
    await expect(runFullRestoreDrill(sealVerifiedSnapshot(h.data), options)).rejects.toThrow('empty isolated target');
    noWrites(); expect(h.persisted).toEqual(before); expect(h.connection.rollback).toHaveBeenCalledOnce(); expect(h.connection.commit).not.toHaveBeenCalled();
  });
  it('restores and reads back all rows plus real attachments before a single commit', async () => {
    const f = content(), payload = sealVerifiedSnapshot(h.data), source = memoryStorage(f.contents), target = memoryStorage();
    const encrypted = await sealRecoveryFiles(payload, h.data, source.read, f.documents);
    const outcome = await runFullRestoreDrill(payload, { emptyOnly: true, attachments: { encrypted, target } });
    expect(outcome.status).toBe('passed'); expect(target.stored.size).toBe(f.contents.size);
    expect(h.connection.commit).toHaveBeenCalledOnce(); expect(h.connection.rollback).not.toHaveBeenCalled();
    expect(h.persisted.get('external_maintenance_photos')!.map(row => [row.id, row.storeId, row.externalMaintenanceId, row.fileKey])).toEqual(f.photos.map(row => [row.id, row.storeId, row.externalMaintenanceId, row.fileKey]));
    for (const [key, bytes] of f.contents) expect(await target.read(key)).toEqual(bytes);
    const preflights = h.connection.query.mock.calls.filter(([sql]) => /^SELECT 1 FROM `/.test(sql));
    const readbacks = h.connection.query.mock.calls.filter(([sql]) => /^SELECT .+ FROM `[^`]+`$/.test(sql));
    expect(preflights).toHaveLength(Object.keys(h.data).length); expect(readbacks).toHaveLength(Object.keys(h.data).length);
    expect(h.connection.query.mock.calls.some(([sql]) => /^DELETE /.test(sql))).toBe(false);
  });
  it('rolls back every actual SQL insert on interrupted file recovery and leaves partial files quarantined', async () => {
    const f = content(), payload = sealVerifiedSnapshot(h.data), source = memoryStorage(f.contents), target = memoryStorage(); let writes = 0;
    const encrypted = await sealRecoveryFiles(payload, h.data, source.read, f.documents);
    const attachments = { encrypted, target: { ...target, createExclusive: async (key: string, bytes: Buffer) => { if (++writes === 2) throw Error('synthetic object interruption'); await target.createExclusive(key, bytes); } } };
    await expect(runFullRestoreDrill(payload, { emptyOnly: true, attachments })).rejects.toThrow('object interruption');
    expect(h.persisted.size).toBe(0); expect(target.stored.size).toBe(1); expect(h.connection.rollback).toHaveBeenCalledOnce(); expect(h.connection.commit).not.toHaveBeenCalled();
    await expect(runFullRestoreDrill(payload, { emptyOnly: true, attachments: { encrypted, target } })).rejects.toThrow('empty isolated attachment target');
    expect(h.persisted.size).toBe(0);
    const fresh = memoryStorage(); await expect(runFullRestoreDrill(payload, { emptyOnly: true, attachments: { encrypted, target: fresh } })).resolves.toMatchObject({ status: 'passed' });
    expect(fresh.stored.size).toBe(f.contents.size);
  });
  it('never commits on missing post-write object readback', async () => {
    const f = content(), payload = sealVerifiedSnapshot(h.data), encrypted = await sealRecoveryFiles(payload, h.data, memoryStorage(f.contents).read, f.documents), target = memoryStorage();
    await expect(runFullRestoreDrill(payload, { emptyOnly: true, attachments: { encrypted, target: { ...target, read: async () => { throw missingFile(); } } } })).rejects.toMatchObject({ code: 'ENOENT' });
    expect(h.persisted.size).toBe(0); expect(h.connection.rollback).toHaveBeenCalledOnce(); expect(h.connection.commit).not.toHaveBeenCalled();
  });
  it('quarantines files when database commit itself is interrupted and cannot certify success', async () => {
    const f = content(), payload = sealVerifiedSnapshot(h.data), encrypted = await sealRecoveryFiles(payload, h.data, memoryStorage(f.contents).read, f.documents), target = memoryStorage();
    h.commitFailure = true;
    await expect(runFullRestoreDrill(payload, { emptyOnly: true, attachments: { encrypted, target } })).rejects.toThrow('commit interruption');
    expect(h.persisted.size).toBe(0); expect(target.stored.size).toBe(f.contents.size); expect(h.connection.rollback).toHaveBeenCalledOnce();
    h.commitFailure = false;
    await expect(runFullRestoreDrill(payload, { emptyOnly: true, attachments: { encrypted, target } })).rejects.toThrow('empty isolated attachment target');
    expect(h.persisted.size).toBe(0);
  });
  it('refuses nonempty SQL before writing any attachment', async () => {
    const f = content(), payload = sealVerifiedSnapshot(h.data), encrypted = await sealRecoveryFiles(payload, h.data, memoryStorage(f.contents).read, f.documents), target = memoryStorage();
    h.persisted.set('stores', [{ id: 'occupied' }]); const write = vi.fn(target.createExclusive);
    await expect(runFullRestoreDrill(payload, { emptyOnly: true, attachments: { encrypted, target: { ...target, createExclusive: write } } })).rejects.toThrow('empty isolated target');
    noWrites(); expect(write).not.toHaveBeenCalled(); expect(target.stored.size).toBe(0);
  });
});
