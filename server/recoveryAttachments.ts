import { createHash } from 'node:crypto';
import { encryptBackupPayload, decryptBackupPayload } from './backupEncryption';
import { assertNoUnverifiedRestoreAttachments } from './backupRestoreValidation';
import { assertRecoveryReadable } from './v4backupReadability';
import type { BackupSnapshotData } from './scheduledBackup';

// Exclusive writes and independent reads are mandatory. An interrupted destination
// is quarantined: retry into a NEW empty destination, never merge or overwrite it.
export type RecoveryStorage = {
  createExclusive: (key: string, bytes: Buffer) => Promise<void>;
  read: (key: string) => Promise<Buffer>;
};
export type RecoveryDocument = {
  kind: 'invoice' | 'warranty'; id: string; storeId: string; recordId: string;
  filename: string; key: string; contentType: 'application/pdf'; sizeBytes: number;
};
export type RecoveryBundle = { encrypted: string; target: RecoveryStorage };
type File = { id: string; key: string; storeId: string; recordId: string; channel: string; contentType: string; sizeBytes?: number };
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const scope = (id: string) => digest(id).slice(0, 24);
const refuse = (): never => { throw new Error('Incomplete external attachment recovery or invalid ownership'); };
const identifier = (v: unknown): v is string => typeof v === 'string' && !!v && v.length <= 255 && v.trim() === v && !/[\x00-\x1f\x7f]/.test(v);
const maxFile = 3 * 1024 * 1024, maxTotal = 24 * 1024 * 1024;
function rows(data: BackupSnapshotData, name: string): Record<string, any>[] {
  const table = data[name];
  if (!table) return [];
  if (!Array.isArray(table.rows) || table.count !== table.rows.length) refuse();
  if (table.rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) refuse();
  return table.rows as Record<string, any>[];
}
function owners(data: BackupSnapshotData, name: string) {
  const map = new Map<string, string>();
  for (const row of rows(data, name)) {
    if (!identifier(row.id) || !identifier(row.storeId) || map.has(row.id)) refuse();
    map.set(row.id, row.storeId);
  }
  return map;
}
export function recoveryDocumentKey(document: Pick<RecoveryDocument, 'kind' | 'id' | 'storeId' | 'recordId'>) {
  return `recovery-documents/${scope(document.storeId)}/${document.kind}/${scope(document.recordId)}/${scope(document.id)}.pdf`;
}
function documents(data: BackupSnapshotData, values: RecoveryDocument[]): File[] {
  if (!Array.isArray(values)) refuse();
  const sales = owners(data, 'sales'), warranties = owners(data, 'warranties');
  const ids = new Set<string>();
  return values.map(doc => {
    if (!doc || !['invoice', 'warranty'].includes(doc.kind) || !identifier(doc.id) || !identifier(doc.storeId) || !identifier(doc.recordId) ||
      !identifier(doc.filename) || /[\\/]/.test(doc.filename) || !doc.filename.toLowerCase().endsWith('.pdf') ||
      doc.contentType !== 'application/pdf' || doc.key !== recoveryDocumentKey(doc) || ids.has(doc.id) ||
      (doc.kind === 'invoice' ? sales : warranties).get(doc.recordId) !== doc.storeId ||
      !Number.isSafeInteger(doc.sizeBytes) || doc.sizeBytes <= 0 || doc.sizeBytes > maxFile) refuse();
    if (doc.kind === 'warranty') {
      const warranty = rows(data, 'warranties').find(row => row.id === doc.recordId)!;
      if (sales.get(warranty.saleId) !== doc.storeId) refuse();
    }
    ids.add(doc.id);
    return { id: `document:${doc.id}`, key: doc.key, storeId: doc.storeId, recordId: doc.recordId, channel: doc.kind, contentType: doc.contentType, sizeBytes: doc.sizeBytes };
  });
}
function files(data: BackupSnapshotData): File[] {
  const repairs = owners(data, 'external_maintenance');
  const result: File[] = [], ids = new Set<string>();
  const safeData = { ...data };
  const photos = rows(data, 'external_maintenance_photos');
  safeData.external_maintenance_photos = { count: photos.length, rows: photos.map(row => ({ ...row, fileKey: null })) };
  for (const row of photos) {
    const prefix = `maintenance-private/${scope(String(row.storeId))}/${scope(String(row.externalMaintenanceId))}/`;
    const ext = row.contentType === 'image/png' ? 'png' : row.contentType === 'image/jpeg' ? 'jpg' : row.contentType === 'image/webp' ? 'webp' : null;
    if (!identifier(row.id) || !identifier(row.storeId) || !identifier(row.externalMaintenanceId) || repairs.get(row.externalMaintenanceId) !== row.storeId || ids.has(row.id) ||
      typeof row.fileKey !== 'string' || !row.fileKey.startsWith(prefix) || !/^[a-f0-9]{24}\.(png|jpg|webp)$/.test(row.fileKey.slice(prefix.length)) ||
      !ext || !row.fileKey.endsWith('.' + ext) || !Number.isSafeInteger(row.sizeBytes) || row.sizeBytes <= 0 || row.sizeBytes > maxFile) refuse();
    ids.add(row.id);
    result.push({ id: row.id, key: row.fileKey, storeId: row.storeId, recordId: row.externalMaintenanceId, channel: 'maintenance', contentType: row.contentType, sizeBytes: row.sizeBytes });
  }
  // Only the application's own stable, store-scoped product-image proxy is
  // supported. Remote URLs, signed URLs and unverified private channels fail closed.
  for (const name of ['inventory', 'supplier_purchases']) {
    const values = rows(data, name), parent = owners(data, name);
    safeData[name] = { count: values.length, rows: values.map(row => ({ ...row, imageUrl: null })) };
    for (const row of values) {
      if (row.imageUrl === null || row.imageUrl === undefined || row.imageUrl === '') continue;
      if (typeof row.imageUrl !== 'string' || !identifier(row.storeId) || parent.get(row.id) !== row.storeId) refuse();
      const prefix = `/manus-storage/product-images/${row.storeId}/`;
      const suffix = row.imageUrl.slice(prefix.length);
      if (!row.imageUrl.startsWith(prefix) || !/^\d{13}-[a-zA-Z0-9._-]+\.(png|jpe?g|webp|gif)$/i.test(suffix) || suffix.includes('..')) refuse();
      const ext = suffix.split('.').pop()!.toLowerCase();
      result.push({ id: `${name}:${row.id}`, key: row.imageUrl.slice('/manus-storage/'.length), storeId: row.storeId, recordId: row.id, channel: name,
        contentType: ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}` });
    }
  }
  assertNoUnverifiedRestoreAttachments(safeData);
  return result;
}
function ordered(values: File[]) {
  const ids = new Set<string>(), keys = new Map<string, File>();
  for (const file of values) {
    if (ids.has(file.id)) refuse();
    ids.add(file.id);
    const previous = keys.get(file.key);
    // Legitimately shared product pictures may have multiple record references;
    // private evidence identities may not alias another attachment.
    if (previous && (previous.storeId !== file.storeId || previous.contentType !== file.contentType ||
      !['inventory', 'supplier_purchases'].includes(file.channel) || !['inventory', 'supplier_purchases'].includes(previous.channel))) refuse();
    keys.set(file.key, file);
  }
  return [...values].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
function check(file: File, bytes: Buffer) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > maxFile || file.sizeBytes !== undefined && bytes.length !== file.sizeBytes) refuse();
  assertRecoveryReadable(bytes, file.contentType);
}
export async function sealRecoveryFiles(snapshot: string, data: BackupSnapshotData, read: RecoveryStorage['read'], docs: RecoveryDocument[] = []) {
  const expected = ordered([...files(data), ...documents(data, docs)]), entries = [];
  let total = 0;
  for (const file of expected) {
    const bytes = await read(file.key); check(file, bytes);
    total += bytes.length; if (total > maxTotal) refuse();
    entries.push({ ...file, sizeBytes: bytes.length, hash: digest(bytes), bytes: bytes.toString('base64') });
  }
  return encryptBackupPayload(JSON.stringify({ format: 'recovery-2', snapshot: digest(snapshot), documents: docs, entries }));
}
// Retain the public entry point used by V3 callers.
export const sealMaintenanceFiles = sealRecoveryFiles;
export function prepareRecoveryFiles(snapshot: string, data: BackupSnapshotData, bundle: RecoveryBundle) {
  const parsed = JSON.parse(decryptBackupPayload(bundle.encrypted));
  if (!parsed || !['maintenance-1', 'recovery-2'].includes(parsed.format) || parsed.snapshot !== digest(snapshot) || !Array.isArray(parsed.entries)) refuse();
  const legacy = parsed.format === 'maintenance-1';
  const expected = ordered([...files(data), ...documents(data, legacy ? [] : parsed.documents)]);
  if (parsed.entries.length !== expected.length || legacy && expected.some(file => file.channel !== 'maintenance')) refuse();
  let total = 0;
  const verified = expected.map((file, i) => {
    const part = parsed.entries[i];
    if (part?.id !== file.id || part.key !== file.key || typeof part.bytes !== 'string' || part.bytes.length > 4 * 1024 * 1024 ||
      !legacy && (part.storeId !== file.storeId || part.recordId !== file.recordId || part.channel !== file.channel || part.contentType !== file.contentType)) refuse();
    const bytes = Buffer.from(part.bytes, 'base64'); check(file, bytes);
    if (part.hash !== digest(bytes) || bytes.toString('base64') !== part.bytes || !legacy && part.sizeBytes !== bytes.length) refuse();
    total += bytes.length; if (total > maxTotal) refuse();
    return { key: file.key, bytes, hash: part.hash };
  });
  const unique = new Map<string, typeof verified[number]>();
  for (const file of verified) {
    const previous = unique.get(file.key);
    if (previous && !previous.bytes.equals(file.bytes)) refuse();
    unique.set(file.key, file);
  }
  let started = false;
  return async () => {
    if (started) throw new Error('Interrupted or completed recovery requires a new isolated destination');
    started = true;
    // Preflight every key before the first write. Only an explicit ENOENT means
    // absent: outages and access-denied are not permission to overwrite.
    for (const file of unique.values()) {
      try { await bundle.target.read(file.key); }
      catch (error) { if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue; throw error; }
      throw new Error('Recovery requires an empty isolated attachment target');
    }
    for (const file of unique.values()) {
      await bundle.target.createExclusive(file.key, Buffer.from(file.bytes));
      const restored = await bundle.target.read(file.key);
      if (!Buffer.isBuffer(restored) || !restored.equals(file.bytes) || digest(restored) !== file.hash) refuse();
      // Decode/check the independently read content too, not a hash-only proof.
      assertRecoveryReadable(restored, expected.find(row => row.key === file.key)!.contentType);
    }
    return unique.size;
  };
}
