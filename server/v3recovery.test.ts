import {it,expect,describe,vi,afterEach} from 'vitest';
import {createHash,randomBytes} from 'node:crypto';
import {historicalKeys,legacyIndexPlan} from './legacyIndexPlan';
import {prepareRecoveryFiles,sealMaintenanceFiles} from './recoveryAttachments';
const original=historicalKeys.map(([tableName,columnName])=>({tableName,columnName,indexName:columnName,position:1,nonUnique:0,direction:'A',method:'BTREE',prefix:null,visible:'YES',expression:null}));
describe('legacy eight-index preflight',()=>{
 it('plans a rename only once, never creates a second unique index',()=>{
  const plan=legacyIndexPlan(original);expect(plan).toHaveLength(8);expect(plan.every(p=>p.sql?.includes('RENAME INDEX'))).toBe(true);
  expect(legacyIndexPlan(original.map((p,i)=>({...p,indexName:plan[i].expected}))).every(p=>!p.sql)).toBe(true);
 });
 it.each([{nonUnique:1},{visible:'NO'},{position:2},{direction:'D'},{method:'HASH'},{expression:'lower(name)'},{prefix:1},{columnName:'other'}])('rejects incompatible metadata %s',patch=>{
  expect(()=>legacyIndexPlan([{...original[0],...patch},...original.slice(1)])).toThrow('rejected');
 });
 it('rejects duplicate or missing aliases',()=>{expect(()=>legacyIndexPlan([...original,original[0]])).toThrow();expect(()=>legacyIndexPlan(original.slice(1))).toThrow()});
});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const key=(id:string)=>createHash('sha256').update(id).digest('hex').slice(0,24);
const photo={id:'photo',storeId:'lab',externalMaintenanceId:'repair',fileKey:`maintenance-private/${key('lab')}/${key('repair')}/${key('photo')}.png`,sizeBytes:png.length,contentType:'image/png'};
const input=(patch={})=>({external_maintenance:{rows:[{id:'repair',storeId:'lab'}],count:1},external_maintenance_photos:{rows:[{...photo,...patch}],count:1}});
afterEach(()=>vi.unstubAllEnvs());
it('checks immutable file bytes against a separate read and refuses a different snapshot or corrupt storage',async()=>{
 vi.stubEnv('BACKUP_ENCRYPTION_SECRET',randomBytes(32).toString('hex'));
 const encrypted=await sealMaintenanceFiles('snapshot',input(),async()=>png);
 let written:Buffer|undefined;const target={createExclusive:async(_k:string,b:Buffer)=>{if(written)throw Object.assign(new Error('exists'),{code:'EEXIST'});written=b},read:async()=>{if(!written)throw Object.assign(new Error('missing'),{code:'ENOENT'});return Buffer.from(written)}};
 expect(()=>prepareRecoveryFiles('changed',input(),{encrypted,target})).toThrow();
 expect(written).toBeUndefined();expect(await prepareRecoveryFiles('snapshot',input(),{encrypted,target})()).toEqual(1);
 written=undefined;
 await expect(prepareRecoveryFiles('snapshot',input(),{encrypted,target:{...target,read:async()=>{if(!written)throw Object.assign(new Error('missing'),{code:'ENOENT'});return Buffer.alloc(png.length)}}})()).rejects.toThrow();
});
it.each([{storeId:'another'},{externalMaintenanceId:'other'},{fileKey:'../other'},{sizeBytes:1},{attachments:'[1]'}])('does not trust a bad reference %s',async patch=>{await expect(sealMaintenanceFiles('snapshot',input(patch),async()=>png)).rejects.toThrow()});
