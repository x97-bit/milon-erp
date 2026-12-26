import assert from 'node:assert/strict';
import day from './day.mts';
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import {execFileSync} from 'node:child_process';
import {syntheticPng,syntheticJpeg,syntheticPdf,memoryStorage} from '../../../server/v4backupFixtures.ts';
import {sealRecoveryFiles,recoveryDocumentKey,prepareRecoveryFiles,type RecoveryDocument} from '../../../server/recoveryAttachments.ts';
import {assertRecoveryReadable} from '../../../server/v4backupReadability.ts';
const sha=(b:Buffer|string)=>createHash('sha256').update(b).digest('hex');
const scope=(v:string)=>sha(v).slice(0,24);
export default async function run(input:any){
  const {storeA,storeB,ctx,key}=input;
  const url=process.env.BACKUP_RESTORE_DRILL_DATABASE_URL??'';
  assert.match(url,/^mysql:\/\/ac[a-f0-9]{12}:[a-f0-9]{48}@127\.0\.0\.1:3306\/milon_ac[a-f0-9]{12}_test$/);
  const target=new URL(url);assert.equal(target.pathname,'/milon_'+target.username+'_test');
  assert.notEqual(target.pathname,new URL(process.env.DATABASE_URL!).pathname);
  const result=await day(input);
  const {v2bankRouter}=await import('../../../server/v2bankRouter.ts');
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['bank']});
  const bank=v2bankRouter.createCaller(ctx(storeA));
  const accountSpec={requestId:key(),confirmed:true as const,name:'Synthetic USD '+storeA,kind:'bank' as const,currency:'USD' as const,openingAmount:'111.25',openingDate:input.date,openingReference:storeA+'-recovery',overdraftPolicy:'forbid' as const};
  const account=await bank.createAccount(accountSpec);
  const [original]=await bank.list();assert.equal(original.id,account.id);assert.equal(original.balance,'111.25');
  const {operationRouter}=await import('../../../server/operationRouter.ts');
  const fence={kind:'accounting.expenses.create',requestId:key()};
  assert.equal((await operationRouter.createCaller(ctx(storeA)).fence(fence)).state,'cancelled');
  const {collectConsistentBackupSnapshot,sealVerifiedSnapshot,runFullRestoreDrill,validateBackupForRestore}=await import('../../../server/scheduledBackup.ts');
  const {assertNoUnverifiedRestoreAttachments}=await import('../../../server/backupRestoreValidation.ts');
  assert.throws(()=>assertNoUnverifiedRestoreAttachments({external_maintenance_photos:{rows:[{fileKey:'synthetic-unverified'}],count:1}}),/external attachments/);
  const png=syntheticPng(),jpg=syntheticJpeg(),large=syntheticPng(512,512,true);
  assert.ok(large.length>500000&&large.length<3*1024*1024);
  const [repair]=await input.rows('SELECT id FROM external_maintenance WHERE store_id=? ORDER BY id LIMIT 1',[storeA]);assert.ok(repair);
  const {externalMaintenanceRouter}=await import('../../../server/maintenanceRouter.ts');
  const {customerDirectoryRouter}=await import('../../../server/customerDirectoryRouter.ts');
  const owner=await customerDirectoryRouter.createCaller(ctx(storeB)).create({name:'مالك المرفق الثاني',scope:'maintenance',requestId:key()});
  const repairs=externalMaintenanceRouter.createCaller(ctx(storeB));
  const intake=await repairs.simpleReceive({clientRequestId:key(),customerProfileId:owner.id,customerName:owner.name,deviceModel:'Recovery fixture',issueDescription:'تجربة استعادة صورة',privacyAcknowledged:true,pricing:{partSource:'none',quantity:1,partCharge:0,laborCharge:20000,actualLaborCost:0}});
  const repairB=intake.record.id;
  // The negative ownership test must not depend on unrelated scenarios having run first.
  await repairs.simpleStart({id:repairB});
  await repairs.simpleComplete({id:repairB,requestId:key()});
  const delivered=await repairs.deliver({id:repairB,requestId:key(),paymentMethod:'credit'});
  assert.ok(delivered.linkedDebtId);
  const [debt]=await input.rows('SELECT customer_profile_id,remaining_amount FROM debts WHERE store_id=? AND id=?',[storeB,delivered.linkedDebtId]);
  assert.equal(debt.customer_profile_id,owner.id);
  assert.equal(Number(debt.remaining_amount),20000);
  // Do not introduce attachment dependencies until every existing link is valid.
  const consistent=await collectConsistentBackupSnapshot();
  validateBackupForRestore(sealVerifiedSnapshot(consistent));
  const malformed=structuredClone(consistent);
  const linked=malformed.external_maintenance.rows.find((r:any)=>r.storeId===storeB && r.id===repairB && r.linkedDebtId===delivered.linkedDebtId && r.customerProfileId===owner.id) as any;
  assert.ok(linked);linked.customerProfileId=null;
  const {validateCustomerDirectorySnapshot,CUSTOMER_DIRECTORY_BACKUP_VERSION}=await import('../../../server/backupCustomerDirectory.ts');
  assert.throws(()=>validateCustomerDirectorySnapshot(malformed,CUSTOMER_DIRECTORY_BACKUP_VERSION),/mismatched external maintenance linked debt ownership/);
  const photos=[{id:key(),storeId:storeA,externalMaintenanceId:repair.id,contentType:'image/png',bytes:png,filename:'صورة-استلام.png'},
    {id:key(),storeId:storeA,externalMaintenanceId:repair.id,contentType:'image/jpeg',bytes:jpg,filename:'صورة-استلام.jpg'},
    {id:key(),storeId:storeB,externalMaintenanceId:repairB,contentType:'image/png',bytes:large,filename:'صورة-استلام.png'}].map(p=>({...p,fileKey:`maintenance-private/${scope(p.storeId)}/${scope(p.externalMaintenanceId)}/${scope(p.id)}.${p.contentType==='image/png'?'png':'jpg'}`}));
  await input.add(input.s.externalMaintenancePhotos,photos.map(({bytes,filename,...p})=>({...p,category:'intake',sizeBytes:bytes.length})));
  const [product]=await input.rows('SELECT id FROM inventory WHERE store_id=? ORDER BY id LIMIT 1',[storeA]);assert.ok(product);
  const productKey=`product-images/${storeA}/${Date.now()}-synthetic-product.png`;
  await input.rows('UPDATE inventory SET image_url=? WHERE id=? AND store_id=?',[`/manus-storage/${productKey}`,product.id,storeA]);
  const warrantyId=key();
  await input.add(input.s.warranties,[{id:warrantyId,storeId:storeA,saleId:result.receiptId,warrantyNumber:'WR-RECOVERY-'+scope(warrantyId).slice(0,8),customerName:'Synthetic recovery customer',deviceName:'LabPhone',startDate:input.date,endDate:input.date,durationDays:0}]);
  const invoice=syntheticPdf('Invoice recovery '+result.receiptId),warranty=syntheticPdf('Warranty recovery '+warrantyId,1);
  const document=(kind:'invoice'|'warranty',recordId:string,bytes:Buffer):RecoveryDocument=>{
    const d={kind,id:key(),storeId:storeA,recordId,filename:'مستند-اختبار.pdf',key:'',contentType:'application/pdf' as const,sizeBytes:bytes.length};d.key=recoveryDocumentKey(d);return d;
  };
  const documents=[document('invoice',result.receiptId,invoice),document('invoice',result.receiptId,invoice),document('warranty',warrantyId,warranty)];
  const contents=new Map<string,Buffer>([[productKey,png],...photos.map(p=>[p.fileKey,p.bytes] as [string,Buffer]),...documents.map(d=>[d.key,d.kind==='invoice'?invoice:warranty] as [string,Buffer])]);
  const destination=await mkdtemp(join(tmpdir(),'xmfile-dst-'));
  const readSource=async(k:string)=>{const b=contents.get(k);if(!b)throw Object.assign(new Error('Synthetic missing attachment'),{code:'ENOENT'});return Buffer.from(b)};
  const backup=await collectConsistentBackupSnapshot();
  const payload=sealVerifiedSnapshot(backup);const {metadata}=validateBackupForRestore(payload);
  await assert.rejects(runFullRestoreDrill(payload,{emptyOnly:true}),/external attachments/);
  await assert.rejects(sealRecoveryFiles(payload,backup,async()=>{throw Object.assign(new Error('missing'),{code:'ENOENT'})},documents),{code:'ENOENT'});
  await assert.rejects(sealRecoveryFiles(payload,backup,async()=>Buffer.alloc(png.length),documents),/Incomplete/);
  const encrypted=await sealRecoveryFiles(payload,backup,readSource,documents);
  const occupied=memoryStorage(new Map([[productKey,Buffer.from('Existing business picture')]]));
  await assert.rejects(prepareRecoveryFiles(payload,backup,{encrypted,target:occupied})(),/empty isolated/);
  let writes=0;const interrupted=memoryStorage();
  await assert.rejects(prepareRecoveryFiles(payload,backup,{encrypted,target:{...interrupted,createExclusive:async(k,b)=>{if(++writes===2)throw new Error('controlled interruption');await interrupted.createExclusive(k,b)}}})(),/controlled interruption/);
  assert.equal(interrupted.stored.size,1);
  await assert.rejects(prepareRecoveryFiles(payload,backup,{encrypted,target:interrupted})(),/empty isolated/);
  if(input.sealForSeparateServer){
    const {sealedPath}=await import('./v6restore.mts');
    const files=[...contents].map(([k,b])=>({id:sha(k),hash:sha(b),size:b.length,mime:photos.find(p=>p.fileKey===k)?.contentType??(k===productKey?'image/png':'application/pdf'),warranty:documents[2].key===k}));
    assert.equal(files.length,7);
    await writeFile(await sealedPath(),JSON.stringify({payload,encrypted,files}),{flag:'wx',mode:0o600});
    return {sealed:true,ownershipMismatchRefused:true,day:result,receiptCount:backup.xm_operation_receipts.count,missingAttachmentRefused:true,interruptedAttachmentRefused:true,unverifiedAttachmentRefused:true,tableCounts:Object.fromEntries(Object.entries(backup).map(([k,v])=>[k,v.count]))};
  }
  const attachments={encrypted,target:{createExclusive:(k:string,b:Buffer)=>writeFile(join(destination,sha(k)),b,{flag:'wx',mode:0o600}),read:(k:string)=>readFile(join(destination,sha(k)))}};
  const outcome=await runFullRestoreDrill(payload,{emptyOnly:true,attachments});
  assert.equal(outcome.status,'passed');assert.equal(outcome.totalRows,metadata.totalRows);
  for(const [k,b] of contents)assert.deepEqual(await attachments.target.read(k),b);
  assert.match(execFileSync('pdftotext',['-','-'],{input:await attachments.target.read(documents[0].key),maxBuffer:32768}).toString(),/Invoice recovery/);
  assert.match(execFileSync('pdftotext',['-','-'],{input:await attachments.target.read(documents[2].key),maxBuffer:32768}).toString(),/Warranty recovery/);
  await assert.rejects(runFullRestoreDrill(payload,{emptyOnly:true,attachments}),/empty isolated target/);
  const expectedFiles=[{kind:'product',id:product.id,storeId:storeA,recordId:product.id,key:productKey,filename:'منتج.png',contentType:'image/png',bytes:png},
    ...photos.map(p=>({kind:'maintenance',id:p.id,storeId:p.storeId,recordId:p.externalMaintenanceId,key:p.fileKey,filename:p.filename,contentType:p.contentType,bytes:p.bytes})),
    ...documents.map(d=>({kind:d.kind,id:d.id,storeId:d.storeId,recordId:d.recordId,key:d.key,filename:d.filename,contentType:d.contentType,bytes:d.kind==='invoice'?invoice:warranty}))];
  for(const f of expectedFiles)assertRecoveryReadable(await attachments.target.read(f.key),f.contentType);
  return {outcome,ownershipMismatchRefused:true,files:expectedFiles.map(({bytes,...f})=>({...f,size:bytes.length,hash:sha(bytes)})),fileFolder:basename(destination),legs:backup.xm_v2_party_legs.count,accountSpec,bankId:account.id,bankUSD:original.balance,receiptCount:backup.xm_operation_receipts.count,day:result,fence,nonemptyRefused:true,unverifiedAttachmentRefused:true,missingAttachmentRefused:true,interruptedAttachmentRefused:true,pdfReadabilityVerified:true};
}
