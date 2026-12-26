import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { rc2Input as olderRc2Input } from './crossviewProof';
import { releaseBytes, sourceBytes } from './releaseProof';
import { beforeV3, isV3Source, warrantySources, assertV3Dependency } from './v3SourceProof';

type Call = { expression: string; argument: string };
type Edits = { added: Call[]; removed: Call[] };
type Reconstruction = { sha256: string; previous: string; start: number; exact: string; prior: string };
type Contract = Edits & { sources: Record<string, string>; rc2: string };
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const compressed = readFileSync(new URL('./workspaceV8Evidence.json.gz', import.meta.url));
if (sha(compressed) !== 'f41b06edb510ff97e990099558a265001f2a225dca0cdf1fe7f203970e43481b') {
  throw Error('Changed contract evidence: workspaceV8Evidence.json.gz');
}
const proof = JSON.parse(gunzipSync(compressed, { maxOutputLength: 2 * 1024 * 1024 }).toString('utf8')) as {
  revision: string; reconstruction: Record<string, Reconstruction>; contracts: Record<string, Contract>;
};
if (proof.revision !== 'd784afae6f912d5d9f4e67a499da5da8a30c0664') throw Error('Wrong workspaceV8 RC2 revision');

// This evidence was derived from locally available immutable d784afa Git blobs.
// All eight reconstructed predecessors were independently checked by releaseBytes
// against the unchanged 7f15435 tree proof. No current source supplies an expectation.
function rewind(file: string, input: Buffer, step: Reconstruction) {
  if (sha(input) !== step.sha256) throw Error(`Unreviewed workspaceV8 source: ${file}`);
  const exact = Buffer.from(step.exact, 'base64'), prior = Buffer.from(step.prior, 'base64');
  if (!Number.isInteger(step.start) || step.start < 0 || step.start + exact.length > input.length ||
      !input.subarray(step.start, step.start + exact.length).equals(exact)) throw Error(`Bad workspaceV8 edit: ${file}`);
  const restored = Buffer.concat([input.subarray(0, step.start), prior, input.subarray(step.start + exact.length)]);
  if (sha(restored) !== step.previous) throw Error(`Bad workspaceV8 predecessor: ${file}`);
  return restored;
}

const sourcePins = new Map(Object.values(proof.contracts).flatMap(contract => Object.entries(contract.sources)));
export function assertWorkspaceV8Source(source: string, input = sourceBytes(source)) {
  const expected = sourcePins.get(source);
  try {
    const predecessor = isV3Source(source) ? beforeV3(source,input) : input;
    if (!expected || sha(predecessor) !== expected) throw Error('Wrong workspace predecessor');
  } catch { throw Error(`Unreviewed workspaceV8 source: ${source}`); }
}
// Verify every full moved implementation, not just the old page or its re-export.
export function workspaceV8Sources(file: string): string[] {
  if (file === 'client/src/pages/Warranties.tsx') {
    beforeV3(file);
    for (const source of warrantySources.slice(1)) assertV3Dependency(source);
    return warrantySources;
  }
  const contract = proof.contracts[file];
  if (!contract) return [file];
  for (const source of Object.keys(contract.sources)) assertWorkspaceV8Source(source);
  return Object.keys(contract.sources);
}
export const workspaceV8Edits: Record<string, Edits> = Object.fromEntries(
  Object.entries(proof.contracts).map(([file, { added, removed }]) => [file, { added, removed }])
);
export function workspaceV8Rc2Input(file: string, input = sourceBytes(file)) {
  const contract = proof.contracts[file];
  if (contract) assertWorkspaceV8Source(file,input);
  const predecessor = beforeV3(file,input);
  const step = proof.reconstruction[file];
  const restored = step ? rewind(file, predecessor, step) : olderRc2Input(file, Buffer.from(predecessor),true);
  if (contract && sha(restored) !== contract.rc2) throw Error(`Wrong workspaceV8 RC2 bytes: ${file}`);
  return restored;
}
// Preserve the complete original independent release-tree check, including moves.
export const workspaceV8ReleaseUi = (file: string) => releaseBytes(file, workspaceV8Rc2Input(file)).toString('utf8');
