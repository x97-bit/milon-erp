import { inflateSync } from 'node:zlib';
import jpeg from 'jpeg-js';

const invalid = (): never => { throw new Error('Incomplete external attachment recovery: unreadable document'); };
const maxPixels = 16 * 1024 * 1024;
function crc(bytes: Buffer) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}
function png(bytes: Buffer) {
  if (bytes.length < 45 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') invalid();
  let offset = 8, width = 0, height = 0, depth = 0, color = 0, interlace = 0, ended = false, palette = false;
  const compressed: Buffer[] = [];
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset), end = offset + length + 12;
    if (end > bytes.length) invalid();
    const type = bytes.toString('ascii', offset + 4, offset + 8), data = bytes.subarray(offset + 8, end - 4);
    if (crc(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) invalid();
    if (offset === 8 && type !== 'IHDR') invalid();
    if (type === 'IHDR') {
      if (width || length !== 13) invalid();
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; color = data[9]; interlace = data[12];
      const allowed: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
      if (!width || !height || width * height > maxPixels || !allowed[color]?.includes(depth) || data[10] || data[11] || interlace > 1) invalid();
    } else if (type === 'PLTE') {
      if (!length || length % 3 || length > 768 || compressed.length) invalid(); palette = true;
    } else if (type === 'IDAT') compressed.push(data);
    else if (type === 'IEND') { if (length || end !== bytes.length) invalid(); ended = true; break; }
    else if (/^[A-Z]/.test(type) && !['IHDR', 'PLTE'].includes(type)) invalid();
    offset = end;
  }
  if (!ended || !compressed.length || color === 3 && !palette) invalid();
  const channels: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const passes = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  let decoded: Buffer;
  try { decoded = inflateSync(Buffer.concat(compressed), { maxOutputLength: maxPixels * 8 + 100000 }); } catch { return invalid(); }
  let cursor = 0;
  for (const [x, y, dx, dy] of passes) {
    const w = width <= x ? 0 : Math.ceil((width - x) / dx), h = height <= y ? 0 : Math.ceil((height - y) / dy);
    if (!w || !h) continue;
    const stride = Math.ceil(w * channels[color] * depth / 8);
    for (let row = 0; row < h; row++) {
      if (cursor >= decoded.length || decoded[cursor] > 4 || cursor + stride + 1 > decoded.length) invalid();
      cursor += stride + 1;
    }
  }
  if (cursor !== decoded.length) invalid();
}
export function assertRecoveryReadable(bytes: Buffer, contentType: string): void {
  if (!Buffer.isBuffer(bytes) || !bytes.length) invalid();
  if (contentType === 'image/png') return png(bytes);
  if (contentType === 'image/jpeg') {
    if (bytes.subarray(0, 3).toString('hex') !== 'ffd8ff' || bytes.subarray(-2).toString('hex') !== 'ffd9') invalid();
    try { const image = jpeg.decode(bytes, { useTArray: true, tolerantDecoding: false, maxResolutionInMP: 16, maxMemoryUsageInMB: 128 }); if (!image.width || !image.height || image.data.length !== image.width * image.height * 4) invalid(); }
    catch { invalid(); }
    return;
  }
  if (contentType === 'image/webp') {
    // Preserve the supported WebP channel without claiming a native pixel decoder.
    if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) + 8 !== bytes.length) invalid();
    let offset = 12, picture = false;
    while (offset + 8 <= bytes.length) {
      const type = bytes.toString('ascii', offset, offset + 4), n = bytes.readUInt32LE(offset + 4);
      if (offset + 8 + n > bytes.length) invalid();
      if (type === 'VP8 ' || type === 'VP8L') { if (n < 5) invalid(); picture = true; }
      offset += 8 + n + n % 2;
    }
    if (!picture || offset !== bytes.length) invalid();
    return;
  }
  if (contentType === 'image/gif') {
    if (!['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) || bytes.length < 14 || !bytes.readUInt16LE(6) || !bytes.readUInt16LE(8) || bytes.at(-1) !== 0x3b || !bytes.includes(0x2c, 13)) invalid();
    return;
  }
  if (contentType === 'application/pdf') {
    // A structural preflight, not a renderer certificate. Acceptance tests also
    // reopen representative files with an independent PDF reader.
    const text = bytes.toString('latin1');
    if (!/^%PDF-1\.[0-7]/.test(text) || !/%%EOF\s*$/.test(text) || /\/Encrypt\b/.test(text) ||
      !/\/Type\s*\/Catalog\b/.test(text) || !/\/Type\s*\/Pages\b/.test(text) || !/\/Type\s*\/Page\b/.test(text)) invalid();
    const end = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text);
    if (!end) return invalid();
    const offset = Number(end[1]);
    if (!Number.isSafeInteger(offset) || offset <= 0 || offset >= bytes.length ||
      !(text.slice(offset).startsWith('xref') || /^\d+\s+\d+\s+obj\b[\s\S]*?\/Type\s*\/XRef\b/.test(text.slice(offset)))) invalid();
    return;
  }
  invalid();
}
