import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { sourceBytes } from './releaseProof';
import { beforeV3, replayV3 } from './v3SourceProof';

// This compact evidence records only exact changesets, not replacement application files.
// The immutable checkpoint is independent of the current source and the older approval pins.
export const v2Checkpoint = 'a5caa1dad76176f315db42b8e61acc38d72f3fe2';
const earlierRevision = '378deefec4bdb2ab742f39faf9a4c55e37e213cf';
const evidenceHash = '1b9ff83fe66d8c457831023e9d35925cfe40b72e4f62f68946c730081ec2c3d6';
type Edit = [currentLine: number, previousLine: number, exact: string, previous: string];
type Step = { sha256: string; previous: string; edits: Edit[] };
type Proof = { baseline: string; earlierRevision: string; changes: Record<string, Step>; earlier: Record<string, Step> };
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const compressed = readFileSync(new URL('./remediationV2.json.gz', import.meta.url));
if (sha(compressed) !== evidenceHash) throw Error('Changed contract evidence: remediationV2.json.gz');
const proof = JSON.parse(gunzipSync(compressed, { maxOutputLength: 256 * 1024 }).toString('utf8')) as Proof;
if (proof.baseline !== v2Checkpoint || proof.earlierRevision !== earlierRevision) throw Error('Wrong V2 checkpoint');
const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

function transition(file: string, bytes: Buffer, step: Step, forward = false) {
  if (sha(bytes) !== (forward ? step.previous : step.sha256)) throw Error(`Unreviewed crossview source: ${file}`);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw Error(`Invalid UTF-8: ${file}`);
  const parts = lines(text);
  for (const [currentLine, previousLine, exact, previous] of [...step.edits].reverse()) {
    const at = forward ? previousLine : currentLine;
    const expected = forward ? previous : exact;
    const replacement = forward ? exact : previous;
    const count = lines(expected).length;
    if (!Number.isInteger(at) || at < 0 || at + count > parts.length || parts.slice(at, at + count).join('') !== expected) {
      throw Error(`Bad V2 edit: ${file}:${at}`);
    }
    parts.splice(at, count, ...lines(replacement));
  }
  const restored = Buffer.from(parts.join(''));
  if (sha(restored) !== (forward ? step.sha256 : step.previous)) throw Error(`Bad V2 predecessor: ${file}`);
  return restored;
}

// Always validate the complete V2 stream before reconstructing checkpoint bytes in memory.
export function beforeV2(file: string, input = sourceBytes(file), v3Predecessor = false) {
  const bytes = v3Predecessor ? input : beforeV3(file, input);
  return proof.changes[file] ? transition(file, bytes, proof.changes[file]) : bytes;
}
// The forward check independently validates the full checkpoint and the full V2 result.
export function replayV2(file: string, checkpointBytes: Buffer) {
  const predecessor = proof.changes[file] ? transition(file, checkpointBytes, proof.changes[file], true) : checkpointBytes;
  return replayV3(file, predecessor);
}
// These two exact checkpoint deltas fill pre-existing gaps; all old fixture pins remain intact.
export function beforeCheckpointRemediation(file: string, checkpointBytes: Buffer) {
  return proof.earlier[file] ? transition(file, checkpointBytes, proof.earlier[file]) : checkpointBytes;
}
