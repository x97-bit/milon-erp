import { createHash } from 'node:crypto';
import { checkedJson, releaseBytes, sourceBytes } from './releaseProof';
import { beforeV2, beforeCheckpointRemediation } from './remediationV2Proof';
import { beforeV3 } from './v3SourceProof';

// Candidate -> bd7b064 -> d784afa. Each transition pins BOTH full byte streams.
// The original release verifier still checks its independent 7f15435 Git tree.
type Step = {sha256: string; previous: string; edits: [number, number, string][]};
const proof = checkedJson<{baseline:string;rc2:string;changes:Record<string,[Step,Step]>}>(
  'crossview.json', '5f3b564be3767f73b80410979eddf73f2bad775729db08b472940c08338a2742'
);
// The two account UI changes rewind to the exact 0636a0b inputs first.
const accounts = checkedJson<Record<string,Step>>('accounts21.json', '98407444ac5facaebb5386b1821c15da40aaa294bd56d6a792d89894001e6585');
// Account clarity -> exact b20473f release bytes, before all earlier checks.
const accounts23 = checkedJson<Record<string,Step>>('accounts23.json', 'a9f1ded99d6610f4210480fccc5b30c6559ddf0bc6c262920d888e46245e2b89');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
// Single-account UI -> exact 10c9d35 source, then run the full older proof chain.
const single = checkedJson<Record<string,Step>>('single23.json', '08ffd261f498ece4fe1c012de445803e0cc62849fde32857430238379e4701e0');
// Reviewed consistency fixes -> byte-exact daed262 before any earlier transition.
const consistency = checkedJson<Record<string,Step>>('consistency23.json', '4ec561c5555d358a95a8ccdcac0cbae0f55e7b74761f2915971d3a7e4d17b2a2');
// Local remediation only: rewind to exact 378deef before all existing pinned transitions.
const remediation24 = checkedJson<Record<string,Step>>('remediation24.json', '905018f94a7c9e3a0f3140b9a527d039627e3fcd72ddfacdaf2a90ad6c2e906c');
// Conflict/revalidation UI only: reverse the exact reviewed edits to the
// da77a35 blobs. Protected calls are still independently extracted from live TSX.
const rewardRefresh = checkedJson<Record<string,Step>>('rewardsV2.json', '5935b3285cf632f3972dc06a657a8e43701fc0cc227a2d899188c4c3a4ee6d1a');
export function beforeRemediation(file:string,input=sourceBytes(file),v3Predecessor=false) {
  const predecessor = v3Predecessor ? input : beforeV3(file,input);
  const checkpoint = beforeV2(file,rewindSteps(file,Buffer.from(predecessor),rewardRefresh[file] ? [rewardRefresh[file]] : []),true);
  return rewindSteps(file,Buffer.from(beforeCheckpointRemediation(file,checkpoint)),remediation24[file] ? [remediation24[file]] : []);
}
export function beforeConsistency(file: string, input = sourceBytes(file),v3Predecessor=false) {
  return rewindSteps(file, beforeRemediation(file,input,v3Predecessor), consistency[file] ? [consistency[file]] : []);
}
export function beforeSingle(file: string, input = sourceBytes(file),v3Predecessor=false) {
  return rewindSteps(file, beforeConsistency(file,input,v3Predecessor), single[file] ? [single[file]] : []);
}
export function rc2Input(file: string, input = sourceBytes(file),v3Predecessor=false) {
  const steps = proof.changes[file] ?? [];
  const older = accounts[file] ? [accounts[file], ...steps] : steps;
  return rewindSteps(file, beforeSingle(file,input,v3Predecessor), accounts23[file] ? [accounts23[file], ...older] : older);
}
function rewindSteps(file: string, input: ReturnType<typeof sourceBytes>, sequence: Step[]) {
  let bytes = input;
  for (const step of sequence) {
    if (sha(bytes) !== step.sha256) throw Error(`Unreviewed crossview source: ${file}`);
    const lines: string[] = bytes.toString('utf8').match(/[^\n]*\n|[^\n]+$/g) ?? [];
    for (const [start, count, prior] of [...step.edits].reverse()) {
      if (start < 0 || count < 0 || start + count > lines.length) throw Error(`Bad edit in ${file}`);
      lines.splice(start,count,prior);
    }
    bytes = Buffer.from(lines.join(''));
    if (sha(bytes) !== step.previous) throw Error(`Bad crossview predecessor: ${file}`);
  }
  return bytes;
}
export const crossviewReleaseUi = (file:string) => releaseBytes(file,rc2Input(file)).toString('utf8');
