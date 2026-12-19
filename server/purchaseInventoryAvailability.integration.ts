import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID, createHash } from 'node:crypto';
import { assertDatabaseIntegrationEnvironment } from '../vitest.integration.config';
const enabled=process.env.RUN_LOCAL_PURCHASE_AVAILABILITY_TEST==='1';
if(enabled){const u=new URL(assertDatabaseIntegrationEnvironment());if(u.hostname!=='127.0.0.1'||u.port!=='3307'||u.pathname!=='/milon_purchase_availability_20261101_test'||u.username!=='milon_purch_avail_runner')throw new Error('Purchase availability test accepts its designated local synthetic database only');}
vi.mock('./infrastructure/redis',()=>({getRedis:()=>{throw new Error('Local purchase read lab has no Redis');}}));
describe.skipIf(!enabled)('purchase availability — real local MySQL read model',()=>{
 let db:any,schema:any,pool:any,appRouter:any,clearPermissionsCache:any;
 const suffix=randomUUID().slice(0,8),a=`pav-a-${suffix}`,b=`pav-b-${suffix}`,owner=`pav-owner-${suffix}`,denied=`pav-denied-${suffix}`,supplier=`pav-sup-${suffix}`,foreignSupplier=`pav-fsup-${suffix}`;
 const pid=(n:string)=>`pav-${n}-${suffix}`;
 const context=(user:any={userId:owner,storeId:a,role:'store_admin',name:'Synthetic purchase owner'})=>({req:{socket:{remoteAddress:'127.0.0.1'}},res:{},user});
 const caller=(user?:any)=>appRouter.createCaller(context(user));
 const list=async()=>caller().supplierPurchases.list({page:1,limit:200});
 const row=async(n:string)=>(await list()).items.find((x:any)=>x.id===pid(n));
 const snapshot=async()=>{const rows=await Promise.all([
  db.select().from(schema.supplierPurchases).where(inArray(schema.supplierPurchases.storeId,[a,b])).orderBy(schema.supplierPurchases.id),
  db.select().from(schema.inventory).where(inArray(schema.inventory.storeId,[a,b])).orderBy(schema.inventory.id),
  db.select().from(schema.maintenance).where(inArray(schema.maintenance.storeId,[a,b])).orderBy(schema.maintenance.id),
  db.select().from(schema.suppliers).where(inArray(schema.suppliers.storeId,[a,b])).orderBy(schema.suppliers.id),
  db.select().from(schema.users).where(inArray(schema.users.openId,[owner,denied])).orderBy(schema.users.id),
  db.select().from(schema.userPermissions).where(eq(schema.userPermissions.userId,denied)).orderBy(schema.userPermissions.id),
 ]);return {counts:rows.map(x=>x.length),sha:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};};
 beforeAll(async()=>{
  ({db,schema,pool}=await import('./db'));({appRouter}=await import('./routers'));({clearPermissionsCache}=await import('./permissionMiddleware'));
  expect(appRouter._def.procedures['supplierPurchases.list']._def.type).toBe('query');
  await db.insert(schema.stores).values([{id:a,name:'Synthetic purchases A',slug:a,ownerOpenId:owner},{id:b,name:'Synthetic purchases B',slug:b,ownerOpenId:'foreign-purchase-owner'}]);
  await db.insert(schema.users).values([{openId:owner,storeId:a,name:'Synthetic owner',displayName:'Synthetic owner',role:'owner',isActive:true},{openId:denied,storeId:a,name:'Synthetic denied',displayName:'Synthetic denied',role:'user',isActive:true}]);
  await db.insert(schema.userPermissions).values({id:pid('perm'),userId:denied,purchasesView:false});
  await db.insert(schema.suppliers).values([{id:supplier,storeId:a,name:'Synthetic IQD USD supplier'},{id:foreignSupplier,storeId:b,name:'Foreign supplier'}]);
  const names=['orphan','zero','partial','multi','reserved','maintenance','bad'];
  await db.insert(schema.supplierPurchases).values([...names.map((n,index)=>({id:pid(n),storeId:a,userId:owner,supplierId:supplier,purchaseDate:'2026-11-01',productType:'spare_part',name:`Synthetic ${n}`,quantity:4,status:'in_stock',purchaseCurrency:index%2?'USD':'IQD',priceOriginal:index%2?'12.50':'55000.00',priceUSD:index%2?'12.50':'0.00',priceIQD:index%2?18500:55000,exchangeRateAtPurchase:index%2?'1480.00':'1.00'})),{id:pid('foreign'),storeId:b,supplierId:foreignSupplier,purchaseDate:'2026-11-01',productType:'spare_part',name:'Foreign must not leak',quantity:1,status:'in_stock',purchaseCurrency:'USD',priceOriginal:'99.00'}]);
  const inv=(n:string,id:string,q:number,reserved:number,store=a)=>({id:pid(id),storeId:store,purchaseId:pid(n),productType:'spare_part',name:`Synthetic ${n}`,quantity:q,reservedQuantity:reserved,status:'in_stock',itemStatus:'ready',salePriceDinar:70000});
  await db.insert(schema.inventory).values([inv('zero','izero',0,0),inv('partial','ipartial',2,1),inv('multi','imulti1',2,1),inv('multi','imulti2',1,0),inv('multi','imultiForeign',900,0,b),inv('reserved','ireserved',5,5),inv('maintenance','imaintenance',1,0),inv('bad','ibad',1,2)]);
  await db.insert(schema.maintenance).values({id:pid('internal'),storeId:a,purchaseId:pid('maintenance'),maintenanceDate:'2026-11-01',status:'pending'});
 },60000);
 afterAll(async()=>{if(!db)return;clearPermissionsCache?.(denied);await db.delete(schema.maintenance).where(inArray(schema.maintenance.storeId,[a,b]));await db.delete(schema.inventory).where(inArray(schema.inventory.storeId,[a,b]));await db.delete(schema.supplierPurchases).where(inArray(schema.supplierPurchases.storeId,[a,b]));await db.delete(schema.suppliers).where(inArray(schema.suppliers.storeId,[a,b]));await db.delete(schema.userPermissions).where(eq(schema.userPermissions.userId,denied));await db.delete(schema.users).where(inArray(schema.users.openId,[owner,denied]));await db.delete(schema.stores).where(inArray(schema.stores.id,[a,b]));await pool?.end();},60000);
 it('does not claim an orphan historic stock-status purchase is available or consumed',async()=>{expect((await row('orphan')).inventoryAvailability).toEqual({state:'unlinked',recordedQuantity:null,availableQuantity:null,linkedInventoryCount:0});});
 it('reports exhausted stock from zero quantity even when persisted status is in_stock',async()=>{expect((await row('zero')).inventoryAvailability).toMatchObject({state:'depleted',recordedQuantity:0,availableQuantity:0,linkedInventoryCount:1});});
 it('subtracts reservations from partial stock, retaining original receipt quantity',async()=>{const p=await row('partial');expect(p.quantity).toBe(4);expect(p.inventoryAvailability).toMatchObject({state:'available',recordedQuantity:2,availableQuantity:1});});
 it('aggregates all own links and rejects foreign stock even with the same purchase_id',async()=>{const p=await row('multi');expect(p.inventoryAvailability).toMatchObject({state:'available',recordedQuantity:3,availableQuantity:2,linkedInventoryCount:2});expect((await list()).items.some((x:any)=>x.id===pid('foreign'))).toBe(false);});
 it('does not offer fully reserved or active internal-maintenance stock',async()=>{expect((await row('reserved')).inventoryAvailability).toMatchObject({state:'unavailable',recordedQuantity:5,availableQuantity:0});expect((await row('maintenance')).inventoryAvailability).toMatchObject({state:'unavailable',recordedQuantity:1,availableQuantity:0});});
 it('marks inconsistent recorded reservations as review instead of fabricating a zero',async()=>{expect((await row('bad')).inventoryAvailability).toMatchObject({state:'review',recordedQuantity:null,availableQuantity:null});});
 it('returns the same availability in supplier history, preserving IQD USD cost and purchase-time rate fields',async()=>{const all=await caller().supplierPurchases.listBySupplier({supplierId:supplier});expect(all).toHaveLength(7);for(const p of all){const [raw]=await db.select().from(schema.supplierPurchases).where(and(eq(schema.supplierPurchases.id,p.id),eq(schema.supplierPurchases.storeId,a)));for(const k of Object.keys(raw))expect(p[k]).toEqual(raw[k]);expect(p.inventoryAvailability).toEqual((await row(p.id.slice(4,-suffix.length-1))).inventoryAvailability);}expect(await caller().supplierPurchases.listBySupplier({supplierId:foreignSupplier})).toEqual([]);});
 it('rejects missing permissions/authentication and serves reads without changing any fixture row',async()=>{const before=await snapshot();await list();await caller().supplierPurchases.listBySupplier({supplierId:supplier});clearPermissionsCache(denied);await expect(caller({userId:denied,storeId:a,role:'user',name:'Synthetic denied'}).supplierPurchases.list()).rejects.toMatchObject({code:'FORBIDDEN'});await expect(caller(null).supplierPurchases.list()).rejects.toMatchObject({code:'NOT_FOUND'});expect(await snapshot()).toEqual(before);});
});
