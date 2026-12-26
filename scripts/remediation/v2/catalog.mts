import assert from 'node:assert/strict';
export default async function run(){
 const {collectConsistentBackupSnapshot,sealVerifiedSnapshot,validateBackupForRestore}=await import('../../../server/scheduledBackup.ts');
 const backup=await collectConsistentBackupSnapshot();const payload=sealVerifiedSnapshot(backup);
 const {metadata}=validateBackupForRestore(payload);assert.ok(metadata.totalRows>0);
 return {rows:metadata.totalRows,tables:metadata.tables,links:backup.xm_v2_party_legs?.count};
}
