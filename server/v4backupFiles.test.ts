import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { sealRecoveryFiles, sealMaintenanceFiles, prepareRecoveryFiles } from './recoveryAttachments';
import { assertRecoveryReadable } from './v4backupReadability';
import { decryptBackupPayload, encryptBackupPayload } from './backupEncryption';
import { memoryStorage, missingFile, representativeFiles, syntheticPng, syntheticPdf } from './v4backupFixtures';
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
beforeEach(() => vi.stubEnv('BACKUP_ENCRYPTION_SECRET', 'synthetic-v4-attachment-key-not-for-production'));
afterEach(() => vi.unstubAllEnvs());
const setup = async () => {
  const f = representativeFiles(), source = memoryStorage(f.contents), target = memoryStorage();
  const encrypted = await sealRecoveryFiles('snapshot', f.data, source.read, f.documents);
  return { ...f, source, target, encrypted };
};
describe('V4 backup attachment acceptance without SQL or network', () => {
  it('restores real product, maintenance, larger images and multi-page PDFs with exact original references and Arabic duplicate filenames', async () => {
    const f = await setup();
    expect(f.large.length).toBeGreaterThan(500000);
    expect(f.documents.every(doc => doc.filename === 'مستند-اختبار.pdf')).toBe(true);
    expect(new Set(f.documents.map(doc => doc.key)).size).toBe(3);
    const referenceBefore = structuredClone(f.data);
    expect(await prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: f.target })()).toBe(f.contents.size);
    expect(f.data).toEqual(referenceBefore);
    for (const [key, original] of f.contents) expect(await f.target.read(key)).toEqual(original);
    assertRecoveryReadable(await f.target.read(f.photos[0].fileKey), 'image/png');
    assertRecoveryReadable(await f.target.read(f.photos[1].fileKey), 'image/jpeg');
    // Read the actual restored bytes with a different PDF implementation. No
    // mock, digest substitution, network or temporary files are involved.
    const reopened = execFileSync('pdftotext', ['-', '-'], { input: await f.target.read(f.documents[0].key), maxBuffer: 32768 }).toString();
    expect(reopened).toContain('Invoice INV-2026-001 - page 1');
    expect(reopened).toContain('Invoice INV-2026-001 - page 2');
    expect(execFileSync('pdftotext', ['-', '-'], { input: await f.target.read(f.documents[1].key), maxBuffer: 32768 }).toString()).toContain('Warranty WR-2026-001');
  });
  it('restores the same immutable sidecar independently into two empty stores', async () => {
    const f = await setup(), independent = memoryStorage();
    await prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: f.target })();
    await prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: independent })();
    expect(independent.stored).toEqual(f.target.stored);
    independent.stored.clear(); expect(f.target.stored.size).toBe(f.contents.size);
  });
  it('rejects a missing source object without producing a successful sidecar', async () => {
    const f = representativeFiles(), read = vi.fn(async () => { throw missingFile(); });
    await expect(sealRecoveryFiles('snapshot', f.data, read, f.documents)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(read).toHaveBeenCalledOnce();
  });
  it.each(['store', 'repair', 'photo-key', 'product-store', 'invoice-owner', 'warranty-source'])('rejects cross-store/missing %s ownership before reading any source', async kind => {
    const f = representativeFiles(), read = vi.fn(memoryStorage(f.contents).read);
    if (kind === 'store') f.data.external_maintenance_photos.rows[0].storeId = 'other';
    if (kind === 'repair') f.data.external_maintenance_photos.rows[0].externalMaintenanceId = 'missing';
    if (kind === 'photo-key') f.data.external_maintenance_photos.rows[0].fileKey = f.photos[2].fileKey;
    if (kind === 'product-store') f.data.inventory.rows[0].storeId = 'other';
    if (kind === 'invoice-owner') f.documents[0].storeId = 'other';
    if (kind === 'warranty-source') f.data.warranties.rows[0].saleId = 'missing';
    await expect(sealRecoveryFiles('snapshot', f.data, read, f.documents)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });
  it.each(['id', 'private-key', 'count', 'remote-url', 'unsupported-private-channel'])('fails closed on duplicate/malformed %s before source reads', async kind => {
    const f = representativeFiles(), read = vi.fn(memoryStorage(f.contents).read);
    if (kind === 'id') f.photos[1].id = f.photos[0].id;
    if (kind === 'private-key') f.photos[1].fileKey = f.photos[0].fileKey;
    if (kind === 'count') f.data.external_maintenance_photos.count++;
    if (kind === 'remote-url') f.data.inventory.rows[0].imageUrl = 'https://unverified.invalid/product.png';
    if (kind === 'unsupported-private-channel') (f.data as any).customer_purchases = { count: 1, rows: [{ idPhotoKey: 'customer-purchase-private/unverified' }] };
    await expect(sealRecoveryFiles('snapshot', f.data, read, f.documents)).rejects.toThrow(); expect(read).not.toHaveBeenCalled();
  });
  it('deduplicates legitimately shared product objects while preserving every original record reference', async () => {
    const f = representativeFiles();
    f.data.inventory.rows.push({ ...f.data.inventory.rows[0], id: 'product-b' }); f.data.inventory.count++;
    const encrypted = await sealRecoveryFiles('snapshot', f.data, memoryStorage(f.contents).read, f.documents), target = memoryStorage();
    const write = vi.fn(target.createExclusive);
    expect(await prepareRecoveryFiles('snapshot', f.data, { encrypted, target: { ...target, createExclusive: write } })()).toBe(f.contents.size);
    expect(write.mock.calls.filter(([key]) => key === f.productKey)).toHaveLength(1);
    expect(f.data.inventory.rows.map(row => row.id)).toEqual(['product-a', 'product-b']);
  });
  it('preflights all target keys and never overwrites an existing populated object even if it is the final entry', async () => {
    const f = await setup(), parsed = JSON.parse(decryptBackupPayload(f.encrypted)), last = parsed.entries.at(-1).key;
    f.target.stored.set(last, Buffer.from('Existing business attachment'));
    const before = new Map(f.target.stored), write = vi.fn(f.target.createExclusive);
    await expect(prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: { ...f.target, createExclusive: write } })()).rejects.toThrow('empty isolated');
    expect(write).not.toHaveBeenCalled(); expect(f.target.stored).toEqual(before);
  });
  it('does not treat an outage or access denied as evidence of an empty destination', async () => {
    const f = await setup(), write = vi.fn(f.target.createExclusive);
    await expect(prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: { createExclusive: write, read: async () => { throw Object.assign(new Error('unavailable'), { code: 'EACCES' }); } } })()).rejects.toMatchObject({ code: 'EACCES' });
    expect(write).not.toHaveBeenCalled();
  });
  it('quarantines interrupted restoration, refuses retries into partial files and succeeds independently into a new destination', async () => {
    const f = await setup(), before = structuredClone(f.data); let writes = 0;
    const attempt = prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: { ...f.target, createExclusive: async (key, bytes) => { if (++writes === 2) throw new Error('synthetic interruption'); await f.target.createExclusive(key, bytes); } } });
    await expect(attempt()).rejects.toThrow('interruption'); expect(f.target.stored.size).toBe(1);
    await expect(attempt()).rejects.toThrow('new isolated');
    await expect(prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: f.target })()).rejects.toThrow('empty isolated');
    const independent = memoryStorage(); expect(await prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: independent })()).toBe(f.contents.size);
    expect(f.data).toEqual(before);
  });
  it('refuses missing or corrupt independent readback after an exclusive write', async () => {
    const f = await setup();
    await expect(prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: { ...f.target, read: async key => f.target.stored.has(key) ? Buffer.alloc(f.target.stored.get(key)!.length) : Promise.reject(missingFile()) } })()).rejects.toThrow('Incomplete');
    expect(f.target.stored.size).toBe(1);
    const absent = memoryStorage();
    await expect(prepareRecoveryFiles('snapshot', f.data, { encrypted: f.encrypted, target: { ...absent, read: async () => { throw missingFile(); } } })()).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it.each(['snapshot', 'missing', 'duplicate', 'owner', 'content', 'noncanonical-base64'])('rejects tampered %s sidecars before target access', async kind => {
    const f = await setup(), parsed = JSON.parse(decryptBackupPayload(f.encrypted)), target = { read: vi.fn(f.target.read), createExclusive: vi.fn(f.target.createExclusive) };
    if (kind === 'snapshot') parsed.snapshot = digest('different snapshot');
    if (kind === 'missing') parsed.entries.pop();
    if (kind === 'duplicate') parsed.entries[1] = parsed.entries[0];
    if (kind === 'owner') parsed.entries[0].storeId = 'other';
    if (kind === 'content') { parsed.entries[0].bytes = Buffer.alloc(parsed.entries[0].sizeBytes).toString('base64'); parsed.entries[0].hash = digest(Buffer.alloc(parsed.entries[0].sizeBytes)); }
    if (kind === 'noncanonical-base64') parsed.entries[0].bytes += '\n';
    expect(() => prepareRecoveryFiles('snapshot', f.data, { encrypted: encryptBackupPayload(JSON.stringify(parsed)), target })).toThrow();
    expect(target.read).not.toHaveBeenCalled(); expect(target.createExclusive).not.toHaveBeenCalled();
  });
  it('supports the exact legacy maintenance-1 envelope with complete readable bytes and immutable keys', async () => {
    const png = syntheticPng(), f = representativeFiles(), photo = { ...f.photos[0], sizeBytes: png.length }, data = { external_maintenance: { count: 1, rows: [f.data.external_maintenance.rows[0]] }, external_maintenance_photos: { count: 1, rows: [photo] } };
    const encrypted = encryptBackupPayload(JSON.stringify({ format: 'maintenance-1', snapshot: digest('snapshot'), entries: [{ id: photo.id, key: photo.fileKey, hash: digest(png), bytes: png.toString('base64') }] }));
    const target = memoryStorage(); expect(await prepareRecoveryFiles('snapshot', data, { encrypted, target })()).toBe(1); expect(await target.read(photo.fileKey)).toEqual(png);
    expect(await sealMaintenanceFiles('snapshot', data, async () => png)).toBeTypeOf('string');
  });
  it('rejects truncated or structurally unreadable documents even when a hash could match', () => {
    const png = syntheticPng(), pdf = syntheticPdf('Readable');
    expect(() => assertRecoveryReadable(png.subarray(0, 8), 'image/png')).toThrow();
    const corrupt = Buffer.from(png); corrupt[corrupt.length - 1] ^= 1; expect(() => assertRecoveryReadable(corrupt, 'image/png')).toThrow();
    expect(() => assertRecoveryReadable(pdf.subarray(0, pdf.length - 10), 'application/pdf')).toThrow();
    expect(() => assertRecoveryReadable(Buffer.from('%PDF-1.4\nnot a document\n%%EOF\n'), 'application/pdf')).toThrow();
    expect(() => assertRecoveryReadable(Buffer.from([255, 216, 255, 217]), 'image/jpeg')).toThrow();
  });
  it('preserves the supported per-file size limit', async () => {
    const f = representativeFiles(); f.photos[0].sizeBytes = 3 * 1024 * 1024 + 1;
    const read = vi.fn(); await expect(sealRecoveryFiles('snapshot', f.data, read, f.documents)).rejects.toThrow(); expect(read).not.toHaveBeenCalled();
  });
});
