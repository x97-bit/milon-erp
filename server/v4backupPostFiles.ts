import { createHash } from 'node:crypto';
import { assertRecoveryReadable } from './v4backupReadability';
import { recoveryDocumentKey } from './recoveryAttachments';
export type RestoredFileEvidence = {
  kind: 'product' | 'maintenance' | 'invoice' | 'warranty'; id: string; storeId: string; recordId: string;
  key: string; filename: string; contentType: string; size: number; hash: string;
};
type Rows = (sql: string, parameters: string[]) => Promise<Record<string, any>[]>;
/** Read the independently restored physical records, never a snapshot echo. */
export async function verifyRestoredFileOwnership(file: RestoredFileEvidence, rows: Rows): Promise<void> {
  const bad = (): never => { throw new Error('Restored attachment ownership/reference mismatch'); };
  if (!file || !['product', 'maintenance', 'invoice', 'warranty'].includes(file.kind) ||
    [file.id, file.storeId, file.recordId, file.key, file.filename].some(value => typeof value !== 'string' || !value)) bad();
  if (file.kind === 'maintenance') {
    const values = await rows('SELECT p.id,p.store_id,p.external_maintenance_id,p.file_key,p.size_bytes,p.content_type,m.store_id AS owner_store FROM external_maintenance_photos p JOIN external_maintenance m ON p.external_maintenance_id=m.id AND p.store_id=m.store_id WHERE p.id=?', [file.id]);
    const row = values[0];
    if (values.length !== 1 || row.store_id !== file.storeId || row.owner_store !== file.storeId || row.external_maintenance_id !== file.recordId ||
      row.file_key !== file.key || Number(row.size_bytes) !== file.size || row.content_type !== file.contentType) bad();
  } else if (file.kind === 'product') {
    const values = await rows('SELECT id,store_id,image_url FROM inventory WHERE id=?', [file.id]);
    if (values.length !== 1 || file.id !== file.recordId || values[0].store_id !== file.storeId || values[0].image_url !== `/manus-storage/${file.key}`) bad();
  } else {
    if (file.key !== recoveryDocumentKey({ kind: file.kind, id: file.id, storeId: file.storeId, recordId: file.recordId }) || file.contentType !== 'application/pdf') bad();
    const values = file.kind === 'invoice'
      ? await rows('SELECT id,store_id FROM sales WHERE id=?', [file.recordId])
      : await rows('SELECT w.id,w.store_id,w.sale_id,s.store_id AS sale_store FROM warranties w JOIN sales s ON s.id=w.sale_id WHERE w.id=?', [file.recordId]);
    if (values.length !== 1 || values[0].store_id !== file.storeId || file.kind === 'warranty' && values[0].sale_store !== file.storeId) bad();
  }
}
export function verifyRestoredFileContent(file: RestoredFileEvidence, bytes: Buffer): void {
  if (!Buffer.isBuffer(bytes) || !Number.isSafeInteger(file.size) || bytes.length !== file.size ||
    !/^[a-f0-9]{64}$/.test(file.hash) || createHash('sha256').update(bytes).digest('hex') !== file.hash) {
    throw new Error('Restored attachment content mismatch');
  }
  assertRecoveryReadable(bytes, file.contentType);
}
