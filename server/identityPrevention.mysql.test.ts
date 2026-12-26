import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { localTestDatabase } from './testSupport/localTestDatabase';
import { pair26DisposableMysql } from './testSupport/pair26DisposableMysql';
import { createNewStoreOwner } from './newStoreOwner';
import { guardedPlatformAccountChange } from './platformAccountGuard';
import bcrypt from 'bcryptjs';

const url=localTestDatabase(process.env.REPORTS_TEST_DATABASE_URL);
const target=url?.name==='milon_account_review_1216_test'&&new URL(url.url).hostname==='127.0.0.1'&&new URL(url.url).port==='3356'?url:null;
const box=vi.hoisted(()=>({db:null as any,pool:null as any}));
vi.mock('./db',async()=>({db:new Proxy({},{get:(_,k)=>box.db[k]}),schema:await import('../drizzle/schema'),queryCache:{get:async()=>undefined,set:async()=>undefined,invalidate:async()=>undefined},CACHE_TTL:{SUBSCRIPTION:60000}}));
vi.mock('./auth',()=>({isSessionActive:async()=>true,credentialVersion:()=> 'fixture',credentialsMatch:(a:string,b:string)=>a===b,logAuditEvent:async()=>undefined}));
vi.mock('./notificationRouter',()=>({createStoreNotification:()=>{throw Error('No notifications allowed')}}));
const A='p-store',B='p-other',person={name:'عَليّ   أحمد',phone:'07701234567'};
const context=(storeId=A,userId=storeId===A?'p-owner':'p-other-owner')=>({req:{headers:{}} as any,res:{} as any,user:{userId,storeId,role:'store_admin',credentialVersion:'fixture'} as any});
let customers:typeof import('./customerDirectoryRouter')['customerDirectoryRouter'];
let suppliers:typeof import('./supplierRouter')['suppliersListRouter'];
const dir=(storeId=A,userId?:string)=>customers.createCaller(context(storeId,userId));
const vendor=(storeId=A)=>suppliers.createCaller(context(storeId));
const q=async(s:string,params:unknown[]=[]) => (await box.pool.query(s,params))[0] as any[];
const tables=['audit_log','store_members','store_customers','suppliers','users','stores'];
let owned=false;
async function reset(){if(!owned)throw Error('Not a verified empty fixture');for(const t of tables)await q(`DELETE FROM ${t}`);}
const record=(extra:Record<string,string>={})=>({...person,requestId:randomUUID(),...extra});
const refused={code:'PRECONDITION_FAILED',message:'IDENTITY_REVIEW_REQUIRED'};
const newStore=()=>({name:'Synthetic store',slug:'synthetic-x',ownerUsername:'synthetic_owner',ownerPassword:randomUUID()+'Aa4!',currency:'IQD',secondaryCurrency:'USD',exchangeRate:'1480'});
const platform={userId:'p-platform'};
describe.skipIf(!target)('Prevention - real isolated writes',()=>{
 beforeAll(async()=>{
   vi.stubEnv('MILON_CUSTOMER_DIRECTORY_ENABLED','1');vi.stubEnv('MILON_CUSTOMER_WORKFLOW_ENABLED','1');
   const verifyScope=pair26DisposableMysql(target!);
   const mysql=await import('mysql2/promise');box.pool=mysql.createPool({uri:target!.url,connectionLimit:12});
   const [scope]=await q('SELECT DATABASE() db,@@port port,@@datadir path,@@server_uuid uuid,@@innodb_flush_log_at_trx_commit durable');verifyScope(scope);
   for(const t of [...tables,'debts','journal_entries','store_notifications'])expect(await q(`SELECT 1 FROM ${t} LIMIT 1`)).toEqual([]);
   owned=true;const {drizzle}=await import('drizzle-orm/mysql2');box.db=drizzle(box.pool,{schema:await import('../drizzle/schema'),mode:'default'});
   customers=(await import('./customerDirectoryRouter')).customerDirectoryRouter;
   suppliers=(await import('./supplierRouter')).suppliersListRouter;
 },30000);
 beforeEach(async()=>{
   await reset();await q("INSERT INTO stores(id,name,owner_open_id,slug) VALUES ('p-store','Fixture A','p-owner','p-store'),('p-other','Fixture B','p-other-owner','p-other')");
   await q("INSERT INTO users(openId,store_id,role) VALUES ('p-owner','p-store','store_admin'),('p-manager','p-store','store_admin'),('p-other-owner','p-other','store_admin')");
 });
 afterAll(async()=>{try{if(owned){await reset();for(const t of ['debts','journal_entries','store_notifications'])expect(await q(`SELECT 1 FROM ${t} LIMIT 1`)).toEqual([]);}}finally{await box.pool?.end();vi.unstubAllEnvs();}});
 it('serializes eight independent tills: one profile, seven explicit reviews',async()=>{
   const r=await Promise.allSettled(Array.from({length:8},()=>dir().create(record())));expect(r.filter(x=>x.status==='fulfilled')).toHaveLength(1);
   for(const x of r)if(x.status==='rejected')expect(x.reason).toMatchObject(refused);
   expect(await q('SELECT id FROM store_customers')).toHaveLength(1);
 });
 it('replays the same key without a second confirmation and rejects a changed payload',async()=>{
   const body=record();const r=await Promise.all(Array.from({length:5},()=>dir().create(body)));expect(new Set(r.map(x=>x.id)).size).toBe(1);await expect(dir().create({...body,note:'changed'})).rejects.toMatchObject({code:'CONFLICT'});
 });
 it.each(['sale','debt','installment'] as const)('protects the %s workflow after Iraq-format and name normalization',async(scope)=>{
   const original=await dir().create(record({note:'internal text'}));const data={name:'علي احمد',phone:'+964 770 1234567',scope};await expect(dir().create({...data,requestId:randomUUID()})).rejects.toMatchObject(refused);
   const check=await dir().identityReview(data);expect(check.items).toEqual([{id:original.id,name:original.name,publicCode:original.publicCode,last4:'4567'}]);expect(JSON.stringify(check)).not.toContain('internal text');
 });
 it('requires a decision for the same normalized name with no phone, not an inferred merge',async()=>{
   await dir().create({name:person.name,requestId:randomUUID()});await expect(dir().create({name:'علي احمد',requestId:randomUUID()})).rejects.toMatchObject(refused);
   expect(await q('SELECT id FROM store_customers')).toHaveLength(1);
 });
 it('permits an explicitly different person and records exactly one audit even on replay',async()=>{
   const first=await dir().create(record());const body=record({name:'شخص آخر'});await expect(dir().create(body)).rejects.toMatchObject(refused);
   const review=await dir().identityReview({name:body.name,phone:body.phone});const approved={...body,identityReviewVersion:review.version};
   const second=await dir().create(approved);expect(second.id).not.toBe(first.id);expect((await dir().create(approved)).id).toBe(second.id);
   const events=await q('SELECT user_id,resource_id,details FROM audit_log');expect(events).toHaveLength(1);expect(events[0]).toMatchObject({user_id:'p-owner',resource_id:second.id});expect(events[0].details).not.toContain(person.phone);
 });
 it('rejects stale, forged, cross-scope and cross-actor acknowledgements',async()=>{
   await dir().create(record());const review=await dir().identityReview({...person});const body={...record(),identityReviewVersion:review.version};
   await expect(dir().create({...body,scope:'debt'})).rejects.toMatchObject(refused);await expect(dir(A,'p-manager').create(body)).rejects.toMatchObject(refused);
   await expect(dir().create({...body,identityReviewVersion:'0'.repeat(64)})).rejects.toMatchObject(refused);
   await dir().create({...body,requestId:randomUUID()});await expect(dir().create(body)).rejects.toMatchObject(refused);
 });
 it('isolates identical names and numbers in different stores and refuses store injection',async()=>{
   const a=await dir().create(record());expect((await dir(B).identityReview(person)).items).toEqual([]);expect((await dir(B).create(record())).id).not.toBe(a.id);
   await expect(dir().identityReview({...person,storeId:B} as any)).rejects.toMatchObject({code:'BAD_REQUEST'});
 });
 it('refuses a conflicting owner edit, then admits a reviewed distinction and a note-only change',async()=>{
   const a=await dir().create(record());const b=await dir().create(record({name:'مختلف',phone:'07801234567'}));const current=await dir().detail({id:b.id});const change={id:b.id,name:a.name,phone:a.phone!,version:current.version};
   await expect(dir().update(change)).rejects.toMatchObject(refused);
   const review=await dir().identityReview({...person,id:b.id});expect(review.items.map(p=>p.id)).toEqual([a.id]);
   await expect(dir(A,'p-manager').identityReview({...person,id:b.id})).rejects.toMatchObject({code:'FORBIDDEN'});
   const saved=await dir().update({...change,identityReviewVersion:review.version});expect(saved.id).toBe(b.id);
   expect((await dir().update({...change,version:saved.version,note:'ok'})).note).toBe('ok');expect((await dir().detail({id:a.id})).note).toBeNull();
 });
 it('rolls back a second identity when distinction audit fails',async()=>{
    await dir().create(record());const check=await dir().identityReview(person);
    await q("CREATE TRIGGER pf_fail BEFORE INSERT ON audit_log FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture only'");
    try{await expect(dir().create({...record(),identityReviewVersion:check.version})).rejects.toThrow();}finally{await q('DROP TRIGGER pf_fail');}
    expect(await q('SELECT id FROM store_customers')).toHaveLength(1);
 });
 it('does not issue two supplier identities on parallel requests',async()=>{
    const outcomes=await Promise.allSettled([vendor().create(person),vendor().create({name:'علي احمد',phone:'+9647701234567'})]);
    expect(outcomes.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(outcomes.find(x=>x.status==='rejected')).toMatchObject({reason:{code:'CONFLICT'}});
    expect(await q('SELECT id FROM suppliers')).toHaveLength(1);await vendor(B).create(person);expect(await q('SELECT id FROM suppliers')).toHaveLength(2);
 });
 it('permits different suppliers with different phones and rejects an edit into a collision',async()=>{
    await vendor().create(person);const other=await vendor().create({...person,phone:'07801234567'});await expect(vendor().update({id:other.id,data:{phone:person.phone}})).rejects.toMatchObject({code:'CONFLICT'});
    expect(await q('SELECT phone FROM suppliers WHERE id=?',[other.id])).toEqual([{phone:'07801234567'}]);
 });
 it('checks locked unlinked accounts by store, direction, currency and name before reuse or creation',async()=>{
   const {resolveReceivableDebtAccount}=await import('./debtAccountLedger');
   const lookup=(customerName:string,customerPhone:string|null,existingDebtId?:string)=>box.db.transaction((tx:any)=>resolveReceivableDebtAccount(tx,{storeId:A,source:{customerName,customerPhone},existingDebtId}));
   const phone='07701234567',name='حسن';
   const insert=(id:string,store=A,direction='receivable',currency='IQD',contact:string|null=phone)=>q("INSERT INTO debts (id,store_id,customer_name,customer_phone,direction,currency,total_amount,paid_amount,remaining_amount,status) VALUES (?,?,?,?,?,?,100,0,100,'active')",[id,store,name,contact,direction,currency]);
   try {
     await insert('other',B);await insert('supplier',A,'payable');await insert('usd',A,'receivable','USD');
     expect(await lookup(name,phone)).toBeNull();
     await insert('mine');expect(await lookup(name,'+9647701234567')).toMatchObject({id:'mine'});
     await expect(lookup('حسين',phone)).rejects.toMatchObject({code:'CONFLICT'});
     await expect(lookup(name,null)).rejects.toMatchObject({code:'CONFLICT'});
     await insert('again',A,'receivable','IQD','+964 7701234567');
     await expect(lookup(name,phone)).rejects.toMatchObject({code:'CONFLICT'});
     expect(await lookup(name,phone,'mine')).toMatchObject({id:'mine'});
     await expect(lookup(name,phone,'other')).rejects.toMatchObject({code:'NOT_FOUND'});
     await insert('no-phone',A,'receivable','IQD',null);
     expect(await lookup(name,null,'no-phone')).toMatchObject({id:'no-phone'});
     expect(await q('SELECT id FROM debts WHERE remaining_amount=100')).toHaveLength(6);
   } finally {await q('DELETE FROM debts WHERE store_id IN (?,?)',[A,B]);}
 });
 it.each(['0','1'])('protects owner bindings without assigning owner rights by role (optional platform guard=%s)',async flag=>{
   vi.stubEnv('PLATFORM_ACCOUNT_GUARDS_ENABLED',flag);
   const write=vi.fn(async()=>true);
   try {
    for(const patch of [{storeId:B},{role:'user'},{role:'admin'}]) await expect(guardedPlatformAccountChange(box.db,platform,'p-owner',patch,'fixture',write)).rejects.toMatchObject({code:'CONFLICT'});
    expect(write).not.toHaveBeenCalled();
    await guardedPlatformAccountChange(box.db,platform,'p-owner',{role:'store_admin',storeId:A},'fixture',write);
    await guardedPlatformAccountChange(box.db,platform,'p-manager',{role:'user'},'fixture',write);
    expect(write).toHaveBeenCalledTimes(2);
    expect((await q('SELECT owner_open_id owner FROM stores WHERE id=?',[A]))[0].owner).toBe('p-owner');
   } finally {vi.stubEnv('PLATFORM_ACCOUNT_GUARDS_ENABLED','0');}
 });
 it('creates a consistent store, owner and membership with a real password hash',async()=>{
    const args=newStore();const result=await createNewStoreOwner(box.db,args,platform);
    const [r]=await q(`SELECT u.password pass,u.role,u.employee_id employee,m.role membership FROM stores s JOIN users u ON s.owner_open_id=u.openId AND u.store_id=s.id JOIN store_members m ON m.user_open_id=u.openId AND m.store_id=s.id WHERE s.id=? AND u.is_active=1 AND m.is_active=1`,[result.id]);
    expect(r).toMatchObject({role:'store_admin',employee:null,membership:'owner'});expect(await bcrypt.compare(args.ownerPassword,r.pass)).toBe(true);expect(JSON.stringify(await q('SELECT details FROM audit_log'))).not.toContain(args.ownerPassword);
 });
 it('rejects simultaneous claims on one new login without partial stores',async()=>{
    const args=newStore();const outcomes=await Promise.allSettled([createNewStoreOwner(box.db,args,platform),createNewStoreOwner(box.db,{...args,slug:'second-fixture'},platform)]);expect(outcomes.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(await q('SELECT id FROM stores')).toHaveLength(3);expect(await q('SELECT id FROM store_members')).toHaveLength(1);expect(await q('SELECT id FROM audit_log')).toHaveLength(1);
 });
 it('does not leave an orphan store after a late audit failure',async()=>{
   await q("CREATE TRIGGER pf_store BEFORE INSERT ON audit_log FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='late test failure'");
   try{await expect(createNewStoreOwner(box.db,newStore(),platform)).rejects.toThrow();}finally{await q('DROP TRIGGER pf_store');}
   expect(await q('SELECT id FROM stores')).toHaveLength(2);expect(await q('SELECT id FROM users')).toHaveLength(3);expect(await q('SELECT id FROM store_members')).toHaveLength(0);
 });
});
