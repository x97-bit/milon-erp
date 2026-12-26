import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { verifyRestoredFileOwnership, verifyRestoredFileContent, type RestoredFileEvidence } from './v4backupPostFiles';
import { representativeFiles } from './v4backupFixtures';
const sample = () => {
  const f = representativeFiles();
  const base = { id: f.photos[0].id, storeId: 'lab', recordId: 'repair-a', key: f.photos[0].fileKey, filename: 'صورة.png', contentType: 'image/png', size: f.png.length, hash: createHash('sha256').update(f.png).digest('hex') };
  return { f, base };
};
describe('V4 independent restored ownership checks', () => {
  it('checks maintenance ownership, original record, private key, size and MIME against real returned columns', async () => {
    const { base } = sample(), file = { ...base, kind: 'maintenance' as const };
    const rows = vi.fn(async () => [{ id: file.id, store_id: file.storeId, owner_store: file.storeId, external_maintenance_id: file.recordId, file_key: file.key, size_bytes: file.size, content_type: file.contentType }]);
    await expect(verifyRestoredFileOwnership(file, rows)).resolves.toBeUndefined();
    expect(rows.mock.calls).toHaveLength(1);
  });
  it.each(['missing', 'duplicate', 'store', 'parent-owner', 'record', 'key', 'size', 'mime'])('rejects maintenance %s mismatch rather than certifying metadata', async kind => {
    const { base } = sample(), file = { ...base, kind: 'maintenance' as const };
    const row: any = { store_id: file.storeId, owner_store: file.storeId, external_maintenance_id: file.recordId, file_key: file.key, size_bytes: file.size, content_type: file.contentType };
    if (kind === 'store') row.store_id = 'other';
    if (kind === 'parent-owner') row.owner_store = 'other';
    if (kind === 'record') row.external_maintenance_id = 'other-repair';
    if (kind === 'key') row.file_key = 'different-private-key';
    if (kind === 'size') row.size_bytes++;
    if (kind === 'mime') row.content_type = 'application/pdf';
    await expect(verifyRestoredFileOwnership(file, async () => kind === 'missing' ? [] : kind === 'duplicate' ? [row, row] : [row])).rejects.toThrow('ownership/reference');
  });
  it('verifies product URL belongs to the same original inventory row and store', async () => {
    const { f, base } = sample(), file = { ...base, kind: 'product' as const, id: 'product-a', recordId: 'product-a', key: f.productKey };
    await expect(verifyRestoredFileOwnership(file, async () => [{ id: file.id, store_id: 'lab', image_url: `/manus-storage/${f.productKey}` }])).resolves.toBeUndefined();
    await expect(verifyRestoredFileOwnership(file, async () => [{ id: file.id, store_id: 'other', image_url: `/manus-storage/${f.productKey}` }])).rejects.toThrow();
  });
  it('verifies invoice and warranty references while permitting duplicate Arabic display names', async () => {
    const { f, base } = sample();
    for (const doc of f.documents) {
      const file: RestoredFileEvidence = { ...base, ...doc, kind: doc.kind, size: doc.sizeBytes };
      await expect(verifyRestoredFileOwnership(file, async () => [{ id: doc.recordId, store_id: 'lab', sale_store: 'lab' }])).resolves.toBeUndefined();
      await expect(verifyRestoredFileOwnership(file, async () => [{ id: doc.recordId, store_id: 'other', sale_store: 'lab' }])).rejects.toThrow();
      if (doc.kind === 'warranty') await expect(verifyRestoredFileOwnership(file, async () => [{ id: doc.recordId, store_id: 'lab', sale_store: 'other' }])).rejects.toThrow();
    }
  });
  it('checks restored readable bytes in addition to size and digest', () => {
    const { f, base } = sample(), file = { ...base, kind: 'maintenance' as const };
    expect(() => verifyRestoredFileContent(file, f.png)).not.toThrow();
    const corrupt = Buffer.alloc(f.png.length);
    expect(() => verifyRestoredFileContent(file, corrupt)).toThrow('content');
    const hashOfCorrupt = createHash('sha256').update(corrupt).digest('hex');
    expect(() => verifyRestoredFileContent({ ...file, hash: hashOfCorrupt }, corrupt)).toThrow('unreadable');
  });
});
