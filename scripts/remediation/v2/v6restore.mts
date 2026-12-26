import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile,readFile,mkdtemp,stat,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {runFullRestoreDrill,validateBackupForRestore} from '../../../server/scheduledBackup.ts';
import {assertRecoveryReadable} from '../../../server/v4backupReadability.ts';
const sha=(x:string|Buffer)=>createHash('sha256').update(x).digest('hex');
export async function sealedPath(){
  const p=process.env.XM_V6_HANDOVER!;
  assert.match(p,/^\/home\/ubuntu\/xm-repair24\/v6\/sealed-[a-z0-9_-]{8}$/);
  assert.equal(await realpath(p),p); const info=await stat(p);
  assert.equal(info.uid,process.getuid!());assert.equal(info.mode&0o077,0);
  return join(p,'sealed.json');
}
// Only the guarded v6compat runner may select the target. This second server has
// no source data; only the encrypted envelopes and one-way file hashes arrive.
export default async function restore(){
  const {payload,encrypted,files}=JSON.parse(await readFile(await sealedPath(),'utf8'));
  const {metadata,data}=validateBackupForRestore(payload);
  const dest=await mkdtemp(join(tmpdir(),'readback-'));
  const target={createExclusive:async(k:string,b:Buffer)=>writeFile(join(dest,sha(k)),b,{flag:'wx',mode:0o600}),read:async(k:string)=>readFile(join(dest,sha(k)))};
  const attachments={encrypted,target};
  const outcome=await runFullRestoreDrill(payload,{emptyOnly:true,attachments});
  assert.equal(outcome.status,'passed');assert.equal(outcome.totalRows,metadata.totalRows);assert.equal(outcome.tableCount,164);
  assert.equal(files.length,7);const opened=[];
  for(const file of files){
    assert.match(file.id,/^[0-9a-f]{64}$/);const b=await readFile(join(dest,file.id));assert.equal(sha(b),file.hash);assert.equal(b.length,file.size);
    assertRecoveryReadable(b,file.mime);
    if(file.mime==='application/pdf')assert.match(execFileSync('pdftotext',['-','-'],{input:b,maxBuffer:32768}).toString(),file.warranty?/Warranty recovery/:/Invoice recovery/);
    opened.push({size:b.length,sha256:sha(b),mime:file.mime});
  }
  await assert.rejects(runFullRestoreDrill(payload,{emptyOnly:true,attachments}),/empty isolated target/);
  return {outcome,opened,nonemptyRefused:true,receiptCount:data.xm_operation_receipts.count,legs:data.xm_v2_party_legs.count};
}
