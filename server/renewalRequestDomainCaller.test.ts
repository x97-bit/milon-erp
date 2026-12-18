import { beforeEach, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ adapter: null as any }));
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: new Proxy({}, { get: (_, key) => (...args: any[]) => runtime.adapter.db[key](...args) }),
  queryCache: { get: vi.fn(async()=>null), set: vi.fn(), invalidate: vi.fn() }, CACHE_TTL: {}, metricsCollector: {},
}));
vi.mock("./auth",()=>({ isSessionActive: vi.fn(async()=>true), credentialVersion: vi.fn(()=>"synthetic"), credentialsMatch: vi.fn(()=>true) }));
vi.mock("./renewalRequestEffects",()=>({executeRequestEffect:vi.fn()}));
import * as schema from "../drizzle/schema";
import { createDomainDouble } from "./renewalRequestDomainTestDouble";
import { renewalRequestsRouter } from "./renewalRequestsRouter";
const key = "synthetic-caller-key-0001";
const now = new Date("2026-11-01T00:00:00Z");
function caller(role="store_admin", id="owner-1", storeId="store-1") {
  return renewalRequestsRouter.createCaller({req:{} as any,res:{} as any,user:{userId:id,storeId,role,name:"Synthetic"}});
}
beforeEach(()=>{
  vi.stubEnv("MILON_RENEWAL_REQUESTS","1"); runtime.adapter=createDomainDouble();
  runtime.adapter.seed(schema.stores,[{id:"store-1",name:"Synthetic",ownerOpenId:"owner-1",isActive:true}]);
  runtime.adapter.seed(schema.users,[{openId:"owner-1",storeId:"store-1",role:"store_admin",employeeId:null,isActive:true},{openId:"fake-owner",storeId:"store-1",role:"store_admin",employeeId:null,isActive:true},{openId:"admin-1",role:"admin",isActive:true}]);
  runtime.adapter.seed(schema.subscriptions,[{id:"sub-1",storeId:"store-1",status:"expired",plan:"trial",startDate:now,endDate:now,createdAt:now,updatedAt:now}]);
});
it("public capability returns boolean without identity/database, OFF endpoints cannot touch request tables",async()=>{
  vi.stubEnv("MILON_RENEWAL_REQUESTS","0");
  expect(await caller().enabled()).toBe(false);
  await expect(caller().submit({key})).rejects.toMatchObject({code:"NOT_FOUND"});
  await expect(caller("admin","admin-1").queue({from:"2026-01-01T00:00:00Z",to:"2027-01-01T00:00:00Z",status:"all"})).rejects.toMatchObject({code:"NOT_FOUND"});
  expect(runtime.adapter.queries).toEqual([]);
});
it("owner can submit and track expired entitlement through narrow live-session router",async()=>{
  const result=await caller().submit({key}); expect(result.status).toBe("received"); expect(result.kind).toBe("activation");
  expect((await caller().mine()).request?.id).toBe(result.id);
  expect(Object.keys(result).sort()).toEqual(["id","reference","kind","status","version","createdAt","updatedAt","publicReason","endDate"].sort());
  await expect(caller().submit({key,storeId:"other"} as any)).rejects.toMatchObject({code:"BAD_REQUEST"});
  await expect(caller().mine({storeId:"other"} as any)).rejects.toMatchObject({code:"BAD_REQUEST"});
});
it("same store_admin role is insufficient without authoritative owner; employees and anonymous rejected",async()=>{
  await expect(caller("store_admin","fake-owner").submit({key})).rejects.toMatchObject({code:"NOT_FOUND"});
  await expect(caller("user","owner-1").submit({key})).rejects.toMatchObject({code:"NOT_FOUND"});
  const anon=renewalRequestsRouter.createCaller({req:{} as any,res:{} as any,user:null});
  await expect(anon.mine()).rejects.toMatchObject({code:"NOT_FOUND"});
  expect(runtime.adapter.rows(schema.renewalRequests)).toHaveLength(0);
});
it("admin authorization derives stable openId and actual role, never a root username",async()=>{
  const row=await caller().submit({key});
  await expect(caller("store_admin","fake-owner").detail({id:row.id})).rejects.toMatchObject({code:"FORBIDDEN"});
  await expect(caller("admin","root").detail({id:row.id})).rejects.toMatchObject({code:"NOT_FOUND"});
  const detail=await caller("admin","admin-1").detail({id:row.id}); expect(detail.id).toBe(row.id);
  const review=await caller("admin","admin-1").decide({id:row.id,version:1,key:"synthetic-review-key-0001",action:"review"}); expect(review.status).toBe("review");
});
