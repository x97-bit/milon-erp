import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';

const lab=vi.hoisted(()=>({queue:[] as any[][],queries:[] as any[],enabled:false,load:vi.fn()}));
vi.mock('./db',async()=>{
  const schema=await import('../drizzle/schema');
  const select=()=>{
    const query:any={};
    const c:any={from(table:any){query.table=table;return c},where(predicate:any){query.predicate=predicate;return c},orderBy(){return c},limit(n:number){query.limit=n;return c},for(){return c},then(resolve:any,reject:any){lab.queries.push(query);return Promise.resolve(lab.queue.shift()||[]).then(resolve,reject)}};
    return c;
  };
  return {schema,db:{select},queryCache:{get:async()=>undefined,set:async()=>undefined},CACHE_TTL:{SUBSCRIPTION:60000}};
});
vi.mock('./trpc',async()=>{const {initTRPC}=await import('@trpc/server');const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure,publicProcedure:t.procedure,adminProcedure:t.procedure}});
vi.mock('./permissionMiddleware',()=>({requirePermission:()=>async({next}:any)=>next(),userHasPermission:async()=>true}));
vi.mock('./warrantyCoverage',async original=>({...await original<any>(),loadWarrantyRecord:lab.load,warrantyCoverageEnabled:()=>lab.enabled}));
const {warrantyRouter}=await import('./warrantyRouter');
const {externalMaintenanceRouter}=await import('./maintenanceRouter');
const context:any={req:{},res:{},user:{storeId:'service-store-a',userId:'service-owner-a',role:'store_admin'}};
const war=warrantyRouter.createCaller(context),maint=externalMaintenanceRouter.createCaller(context);
const queue=(...results:any[][])=>lab.queue.push(...results);
beforeEach(()=>{lab.queue.length=0;lab.queries.length=0;lab.enabled=false;lab.load.mockReset()});

describe('service missing warranty paths',()=>{
  it('legacy search never reads the optional coverage table when disabled',async()=>{
    queue([{id:'legacy',deviceName:'phone'}]);
    expect(await war.search({query:'phone'})).toEqual([{id:'legacy',deviceName:'phone'}]);
    expect(lab.queries.map(q=>getTableName(q.table))).toEqual(['warranties']);
    expect(lab.load).not.toHaveBeenCalled();
  });
  it('search includes service origins using tenant-bound identity JSON fields only',async()=>{
    lab.enabled=true;const warranty={id:'service-warranty',origin:'maintenance',saleId:null};
    queue([{id:'legacy'}],[{id:warranty.id}]);lab.load.mockResolvedValue(warranty);
    expect(await war.search({query:'phone'})).toEqual([{id:'legacy'},warranty]);
    expect(lab.load).toHaveBeenCalledWith(expect.anything(),'service-store-a','service-warranty');
    const query=lab.queries.find(q=>getTableName(q.table)==='xm_warranty_coverages');
    const sql=new MySqlDialect().sqlToQuery(query.predicate);
    expect(sql.sql).toContain('`xm_warranty_coverages`.`store_id` = ?');
    expect(sql.params.slice(0,2)).toEqual(['service-store-a','maintenance']);
    expect(sql.params.filter(v=>v==='%phone%')).toHaveLength(5);
    expect(sql.params.filter(v=>typeof v==='string'&&v.startsWith('$.'))).toEqual(['$.deviceImei','$.customerPhone','$.customerName','$.warrantyNumber','$.deviceName']);
    expect(sql.sql).not.toContain('reason');expect(query.limit).toBe(50);
  });
  it('an empty search does not enumerate unrelated coverage snapshots',async()=>{
    lab.enabled=true;queue([],[]);
    expect(await war.search({query:'absent'})).toEqual([]);expect(lab.load).not.toHaveBeenCalled();
  });
  it('the maintenance dossier loads the service warranty origin instead of fabricating a sale',async()=>{
    const record={id:'repair-a'},claim={id:'claim-a',warrantyId:'service-warranty'};
    const warranty={id:'service-warranty',origin:'maintenance',originMaintenanceId:'original-a',saleId:null};
    queue([record],[],[],[],[],[],[claim]);lab.load.mockResolvedValue(warranty);
    const dossier=await maint.documentBundle({id:'repair-a'});
    expect(dossier).toMatchObject({record,claim,warranty});
    expect(lab.load).toHaveBeenCalledWith(expect.anything(),'service-store-a','service-warranty');
    expect(lab.queries.some(q=>getTableName(q.table)==='warranties')).toBe(false);
  });
  it('an ordinary repair dossier performs no unnecessary warranty lookup',async()=>{
    queue([{id:'repair-a'}],[],[],[],[],[],[]);
    expect(await maint.documentBundle({id:'repair-a'})).toMatchObject({claim:null,warranty:null});
    expect(lab.load).not.toHaveBeenCalled();
  });
  it('an absent or foreign repair cannot expose warranty dossier information',async()=>{
    queue([]);await expect(maint.documentBundle({id:'foreign-repair'})).rejects.toMatchObject({code:'NOT_FOUND'});
    expect(lab.queries).toHaveLength(1);expect(lab.load).not.toHaveBeenCalled();
    const sql=new MySqlDialect().sqlToQuery(lab.queries[0].predicate);
    expect(sql.params).toEqual(['foreign-repair','service-store-a']);
  });
});
