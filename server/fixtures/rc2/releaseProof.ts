import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Read-only, self-contained proof. Neither the working files nor the v7 fixture
// supply expected hashes. The root belongs to 7f154359c07306d1fe6d5a0279b504bc3d820214.
const root = '989cf482508079ec009292c048d711d0a69eda14';
type Edit = [line: number, exact: string, previous: string];
type Lineage = {
  trees: Record<string, string>;
  release: Record<string, Edit[]>;
  earlier: Record<string, {revision: string; blob: string; edits: Edit[]}>;
};
export function checkedJson<T>(name: string, hash: string): T {
  const raw = readFileSync(resolve(import.meta.dirname, name));
  if (createHash('sha256').update(raw).digest('hex') !== hash) throw Error(`Changed contract evidence: ${name}`);
  return JSON.parse(raw.toString('utf8')) as T;
}
const proof = checkedJson<Lineage>('lineage.json.txt', '4863c6119f71cd07ac23e9daf0442dbd9f795604ee017ce63f9a1e9db52e20ed');
const oid = (kind: 'blob'|'tree', b: Buffer) => createHash('sha1').update(`${kind} ${b.length}\0`).update(b).digest('hex');
function expectedBlob(file: string): string {
  let id = root, dir = '';
  const parts = file.split('/');
  for (const [index, name] of parts.entries()) {
    const bytes = Buffer.from(proof.trees[dir], 'base64');
    if (oid('tree', bytes) !== id) throw Error(`Untrusted tree at ${dir}`);
    let match = '';
    for (let i = 0; i < bytes.length;) {
      const stop = bytes.indexOf(0, i);
      if (stop < 0 || stop + 21 > bytes.length) throw Error('Truncated Git tree');
      const wanted = `${index === parts.length - 1 ? '100644' : '40000'} ${name}`;
      if (bytes.toString('utf8', i, stop) === wanted) match = bytes.toString('hex', stop + 1, stop + 21);
      i = stop + 21;
    }
    if (!match) throw Error(`Missing path proof: ${file}`);
    id = match;
    dir = dir ? `${dir}/${name}` : name;
  }
  return id;
}
const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) || [];
function rewind(file: string, bytes: Buffer, edits: Edit[], expected: string) {
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw Error(`Invalid UTF-8: ${file}`);
  const parts: string[] = lines(text);
  for (const [at, exact, previous] of [...edits].reverse()) {
    const count = lines(exact).length;
    if (at < 0 || at + count > parts.length || parts.slice(at, at + count).join('') !== exact) {
      throw Error(`Unexpected source change: ${file}:${at + 1}`);
    }
    parts.splice(at, count, ...lines(previous));
  }
  const restored = Buffer.from(parts.join(''));
  if (oid('blob', restored) !== expected) throw Error(`Wrong source bytes: ${file}`);
  return restored;
}
export const sourceBytes = (file: string) => readFileSync(resolve(process.cwd(), file));
export function releaseBytes(file: string, input = sourceBytes(file)) {
  return rewind(file, input, proof.release[file] ?? [], expectedBlob(file));
}
export function historicBytes(file: string, input = sourceBytes(file), revision?: string) {
  const original = proof.earlier[file];
  if (!original || (revision && revision !== original.revision)) throw Error(`Missing historical reference: ${file}`);
  return rewind(file, releaseBytes(file, input), original.edits, original.blob);
}
export const originalUi = (file: string) => historicBytes(file).toString('utf8');
export const releaseUi = (file: string) => releaseBytes(file).toString('utf8');
