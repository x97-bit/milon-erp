import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import jpeg from 'jpeg-js';
import { recoveryDocumentKey, type RecoveryDocument } from './recoveryAttachments';
const hash = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 24);
const crc = (bytes: Buffer) => {
  let c = 0xffffffff;
  for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); }
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const bytes = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), tail = Buffer.alloc(4);
  n.writeUInt32BE(data.length); tail.writeUInt32BE(crc(bytes));
  return Buffer.concat([n, bytes, tail]);
};
export function syntheticPng(width = 180, height = 120, noisy = false) {
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  let seed = 72491;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * (width * 3 + 1) + 1 + x * 3;
    for (let c = 0; c < 3; c++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      pixels[i + c] = noisy ? seed & 255 : c === 0 ? x % 256 : c === 1 ? y % 256 : (x + y) % 256;
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
export function syntheticJpeg() {
  const width = 200, height = 140, data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4; data[i] = x; data[i + 1] = y; data[i + 2] = 80; data[i + 3] = 255;
  }
  return Buffer.from(jpeg.encode({ width, height, data }, 85).data);
}
export function syntheticPdf(title: string, pages = 2) {
  const streams = Array.from({ length: pages }, (_, i) => `BT /F1 9 Tf 50 750 Td (${title} - page ${i + 1}) Tj 0 -24 Td /F1 12 Tf (Synthetic ERP evidence. IQD 780000. No real customer data.) Tj ET\n`);
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${streams.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  streams.forEach((stream, i) => {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);
  });
  let text = '%PDF-1.4\n', offsets = [0];
  objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(text)); text += `${i + 1} 0 obj\n${obj}\nendobj\n`; });
  const start = Buffer.byteLength(text);
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(text);
}
export function representativeFiles(store = 'lab', other = 'other') {
  const png = syntheticPng(), jpg = syntheticJpeg(), large = syntheticPng(512, 512, true);
  const invoice = syntheticPdf('Invoice INV-2026-001'), warranty = syntheticPdf('Warranty WR-2026-001', 1);
  const photo = (id: string, owner: string, repair: string, bytes: Buffer, contentType: string, ext: string) => ({
    id, storeId: owner, externalMaintenanceId: repair, category: 'intake', fileKey: `maintenance-private/${hash(owner)}/${hash(repair)}/${hash(id)}.${ext}`, sizeBytes: bytes.length, contentType,
  });
  const photos = [photo('photo-a', store, 'repair-a', png, 'image/png', 'png'), photo('photo-b', store, 'repair-a', jpg, 'image/jpeg', 'jpg'),
    photo('photo-large', other, 'repair-b', large, 'image/png', 'png')];
  const doc = (kind: 'invoice' | 'warranty', id: string, recordId: string, bytes: Buffer): RecoveryDocument => {
    const d = { kind, id, storeId: store, recordId, filename: 'مستند-اختبار.pdf', key: '', contentType: 'application/pdf' as const, sizeBytes: bytes.length };
    d.key = recoveryDocumentKey(d); return d;
  };
  const documents = [doc('invoice', 'doc-invoice', 'sale-a', invoice), doc('warranty', 'doc-warranty', 'warranty-a', warranty), doc('invoice', 'doc-invoice-2', 'sale-a', invoice)];
  const productKey = `product-images/${store}/1798117200000-product.png`;
  const contents = new Map<string, Buffer>([[productKey, png], ...photos.map((p, i) => [p.fileKey, [png, jpg, large][i]] as [string, Buffer]), ...documents.map(d => [d.key, d.kind === 'invoice' ? invoice : warranty] as [string, Buffer])]);
  const data = {
    external_maintenance: { count: 2, rows: [{ id: 'repair-a', storeId: store }, { id: 'repair-b', storeId: other }] },
    external_maintenance_photos: { count: photos.length, rows: photos },
    inventory: { count: 1, rows: [{ id: 'product-a', storeId: store, imageUrl: `/manus-storage/${productKey}` }] },
    sales: { count: 1, rows: [{ id: 'sale-a', storeId: store }] },
    warranties: { count: 1, rows: [{ id: 'warranty-a', storeId: store, saleId: 'sale-a' }] },
  };
  return { data, photos, documents, contents, productKey, png, jpg, large, invoice, warranty };
}
export const missingFile = () => Object.assign(new Error('Synthetic missing object'), { code: 'ENOENT' });
export function memoryStorage(initial = new Map<string, Buffer>()) {
  const stored = new Map<string, Buffer>([...initial].map(([key, bytes]) => [key, Buffer.from(bytes)]));
  return {
    stored,
    read: async (key: string) => { const bytes = stored.get(key); if (!bytes) throw missingFile(); return Buffer.from(bytes); },
    createExclusive: async (key: string, bytes: Buffer) => { if (stored.has(key)) throw Object.assign(new Error('Synthetic existing object'), { code: 'EEXIST' }); stored.set(key, Buffer.from(bytes)); },
  };
}
