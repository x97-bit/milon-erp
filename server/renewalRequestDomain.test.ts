import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ db: {}, queryCache: { invalidate: vi.fn() }, schema: {} }));
vi.mock("./renewalRequestEffects", () => ({ executeRequestEffect: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async (id: string, tx: any) => { const { stores } = await import("../drizzle/schema"); const { eq } = await import("drizzle-orm"); await tx.select({ id: stores.id }).from(stores).where(eq(stores.id,id)).limit(1).for("update"); } }));
import * as schema from "../drizzle/schema";
import { createRenewalRequestsService } from "./renewalRequestsService";
import { actionsFor, currentAgentId, entitlement, originFingerprint } from "./renewalRequestDomain";
import { createDomainDouble, compilePredicate } from "./renewalRequestDomainTestDouble";
import { decisionInput, queueFilterInput } from "./renewalRequestDomainInputs";
import { rerouteRenewalOnFreeze } from "./renewalRequestDomainFreeze";
import { getTableConfig } from "drizzle-orm/mysql-core";
const now = new Date("2026-12-09T20:00:00.456Z");
const owner = { userId: "owner-1", storeId: "store-1", role: "store_admin" };
const admin = { role: "admin" as const, id: "admin-1" };
const agent = { role: "agent" as const, id: "agent-1" };
const k = (n: string) => `synthetic-key-${n.padEnd(16,"x")}`;
let adapter: ReturnType<typeof createDomainDouble>;
let effect: ReturnType<typeof vi.fn>;
let invalidate: ReturnType<typeof vi.fn>;
let log: ReturnType<typeof vi.fn>;
let service: ReturnType<typeof createRenewalRequestsService>;

beforeEach(() => {
  vi.stubEnv("MILON_RENEWAL_REQUESTS", "1");
  adapter = createDomainDouble();
  adapter.seed(schema.stores, [{ id: "store-1", name: "Synthetic store", ownerOpenId: "owner-1", isActive: true }]);
  adapter.seed(schema.users, [{ openId: "owner-1", storeId: "store-1", role: "store_admin", employeeId: null, isActive: true }, { openId: "admin-1", role: "admin", isActive: true }]);
  adapter.seed(schema.agents, [{ id: "agent-1", name: "Synthetic agent", isActive: true }]);
  adapter.seed(schema.subscriptions, [{ id: "old-sub", storeId: "store-1", plan: "basic", status: "expired", startDate: new Date("2026-10-01Z"), endDate: new Date("2026-11-01Z"), createdAt: new Date("2026-10-01Z"), updatedAt: new Date("2026-11-01Z") }]);
  effect = vi.fn(async (tx, input) => {
    expect(adapter.inTransaction).toBe(true);
    const startDate = new Date(Math.floor(input.now.getTime()/1000)*1000), endDate = new Date("2027-01-09T20:00:00Z");
    const result = { subscriptionId: "new-sub", commissionId: input.actor.role === "agent" ? "commission-1" : null, startDate, endDate };
    await tx.insert(schema.subscriptions).values({ id: result.subscriptionId, storeId: input.storeId, plan: "basic", status: "active", startDate, endDate, createdAt: startDate, updatedAt: startDate });
    if (result.commissionId) await tx.insert(schema.agentCommissions).values({ id: result.commissionId, storeId: input.storeId, agentId: input.actor.id, subscriptionId: result.subscriptionId, status: "pending", type: "renewal" });
    return { ...result, startDate: new Date(startDate.getTime()+456), endDate: new Date(endDate.getTime()+456) };
  });
  invalidate = vi.fn(async () => {}); log = vi.fn();
  service = createRenewalRequestsService({ db: adapter.db, enabled: () => process.env.MILON_RENEWAL_REQUESTS === "1", now: () => new Date(now), effect, invalidate, log });
});
async function received() { return service.submit(owner, { key: k("submit") }); }
async function reviewed(actor = admin) {
  const row = await received();
  return service.decideForOperator(actor, { id: row.id, version: row.version, key: k("review"), action: "review" });
}

describe("request command service with rollback-capable Drizzle double", () => {
  it("OFF performs no transaction, lookup, effect or cache IO", async () => {
    vi.stubEnv("MILON_RENEWAL_REQUESTS", "0");
    await expect(received()).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.mine(owner)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.listForOperator(admin, { from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z", status: "all" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await rerouteRenewalOnFreeze(adapter.db, "store-1", "admin-1", now);
    expect(adapter.queries).toEqual([]); expect(effect).not.toHaveBeenCalled();
  });
  it("requires authoritative owner identity, active user and no employee linkage", async () => {
    await expect(service.submit({ ...owner, userId: "other-owner" }, { key: k("other") })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.submit({ ...owner, role: "user" }, { key: k("employee") })).rejects.toMatchObject({ code: "NOT_FOUND" });
    adapter.rows(schema.users)[0].employeeId = "employee-id";
    await expect(received()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(adapter.rows(schema.renewalRequests)).toHaveLength(0);
  });
  it("serializes two tabs into one open request and persists BOTH submit keys after closure", async () => {
    const [a,b] = await Promise.all([received(), service.submit(owner, { key: k("tab-two") })]);
    expect(a.id).toBe(b.id); expect(adapter.rows(schema.renewalRequests)).toHaveLength(1);
    expect(adapter.rows(schema.renewalRequestEvents)).toHaveLength(2);
    const closed = await service.decideForOperator(admin, { id:a.id, version:a.version, key:k("close"), action:"close", reason:"تواصل مع الدعم" });
    expect(closed.status).toBe("closed");
    expect((await service.submit(owner, { key:k("tab-two") })).id).toBe(a.id);
    const newRow = await service.submit(owner, { key:k("later") });
    expect(newRow.id).not.toBe(a.id); expect(effect).not.toHaveBeenCalled();
  });
  it("rejects active/no-row/future or undated expired entitlement; unknown plan stays admin/access", async () => {
    const sub = adapter.rows(schema.subscriptions)[0];
    sub.endDate = null;
    await expect(received()).rejects.toMatchObject({ code:"PRECONDITION_FAILED" });
    adapter.rows(schema.subscriptions)[0].endDate = new Date("2030-01-01Z");
    await expect(received()).rejects.toMatchObject({ code:"PRECONDITION_FAILED" });
    adapter.rows(schema.subscriptions)[0].endDate = new Date("2026-11-01Z"); adapter.rows(schema.subscriptions)[0].plan = "enterprise-unknown"; adapter.setRelation("agent-1");
    const row = await received();
    expect(row.kind).toBe("access"); expect(adapter.rows(schema.renewalRequests)[0].assigneeAgentId).toBeNull();
    const review = await service.decideForOperator(admin,{id:row.id,version:row.version,key:k("review"),action:"review"});
    expect(review.allowedActions).not.toContain("execute");
  });
  it("enforces review and version/fingerprint graph, exposes no private note to owner", async () => {
    const row = await received();
    await expect(service.decideForOperator(admin,{id:row.id,version:row.version,key:k("jump"),action:"execute",months:1})).rejects.toMatchObject({code:"CONFLICT"});
    const review = await service.decideForOperator(admin,{id:row.id,version:row.version,key:k("review"),action:"review",reason:"INTERNAL ONLY"});
    expect(JSON.stringify(await service.mine(owner))).not.toContain("INTERNAL ONLY");
    expect(JSON.stringify(review)).not.toContain("INTERNAL ONLY");
    await expect(service.decideForOperator(admin,{id:row.id,version:row.version,key:k("review"),action:"review",reason:"different"})).rejects.toMatchObject({code:"CONFLICT"});
    await expect(service.decideForOperator(admin,{id:row.id,version:row.version,key:k("stale"),action:"close",reason:"reason"})).rejects.toMatchObject({code:"CONFLICT"});
    expect(effect).not.toHaveBeenCalled();
  });
  it("supports safe needs_owner reply and replay, rejects cross-owner reply and arbitrary operator resume", async () => {
    const row = await received();
    const info = await service.decideForOperator(admin,{id:row.id,version:1,key:k("info"),action:"need_info",reason:"أرسل المعلومة"});
    await expect(service.decideForOperator(admin,{id:row.id,version:info.version,key:k("bypass"),action:"review"})).rejects.toMatchObject({code:"CONFLICT"});
    const input = { id:row.id,version:info.version,key:k("reply"),message:"معلومة اصطناعية" };
    await expect(service.reply({...owner,userId:"intruder"},input)).rejects.toMatchObject({code:"NOT_FOUND"});
    const replied = await service.reply(owner,input); expect(replied.status).toBe("review");
    expect((await service.reply(owner,input)).version).toBe(replied.version);
    await expect(service.reply(owner,{...input,message:"changed"})).rejects.toMatchObject({code:"CONFLICT"});
  });
  it("commits verified effect and final receipt once, canonicalizes end date and authorizes active replay", async () => {
    adapter.setRelation("agent-1");
    const review = await reviewed(agent);
    const command = {id:review.id,version:review.version,key:k("execute"),action:"execute" as const,months:1};
    const first = await service.decideForOperator(agent,command);
    expect(first.status).toBe("activated"); expect(first.endDate).toBe("2027-01-09T20:00:00.000Z");
    const second = await service.decideForOperator(agent,command);
    expect(second.id).toBe(first.id); expect(second.version).toBe(first.version); expect(effect).toHaveBeenCalledTimes(1);
    expect(adapter.rows(schema.renewalRequestEvents).filter(e=>e.outcome==="succeeded")).toHaveLength(1);
    expect(adapter.rows(schema.agentCommissions)).toHaveLength(1);
    const locks = adapter.queries.filter(q=>q.locked).map(q=>q.table);
    expect(locks[0]).toBe("stores"); expect(invalidate).toHaveBeenCalledTimes(1);
    adapter.setRelation(null);
    await expect(service.decideForOperator(agent,command)).rejects.toMatchObject({code:"NOT_FOUND"});
  });
  it("admin cannot execute agent assignment until explicit reasoned reassignment", async () => {
    adapter.setRelation("agent-1"); const review = await reviewed(agent);
    expect((await service.detailForOperator(admin,review.id)).allowedActions).not.toContain("execute");
    await expect(service.decideForOperator(admin,{id:review.id,version:review.version,key:k("admin-steal"),action:"execute",months:1})).rejects.toMatchObject({code:"CONFLICT"});
    const assigned = await service.decideForOperator(admin,{id:review.id,version:review.version,key:k("assign"),action:"assign",agentId:null,reason:"Administrative processing"});
    await expect(service.detailForOperator(agent,review.id)).rejects.toMatchObject({code:"NOT_FOUND"});
    expect(assigned.allowedActions).toContain("execute");
    await service.decideForOperator(admin,{id:assigned.id,version:assigned.version,key:k("admin-execute"),action:"execute",months:1});
    expect(adapter.rows(schema.agentCommissions)).toHaveLength(0);
  });
  it("rolls back partial finance failure without closing and logs only safe failure metadata", async () => {
    const review = await reviewed();
    effect.mockImplementationOnce(async(tx:any,input:any)=>{ await tx.insert(schema.subscriptions).values({id:"orphan",storeId:input.storeId}); throw new Error("password PRIVATE SQL"); });
    await expect(service.decideForOperator(admin,{id:review.id,version:review.version,key:k("execute"),action:"execute",months:1})).rejects.toMatchObject({code:"INTERNAL_SERVER_ERROR"});
    expect(adapter.rows(schema.subscriptions)).toHaveLength(1); expect(adapter.rows(schema.renewalRequests)[0].status).toBe("review");
    expect(adapter.rows(schema.renewalRequestEvents).some(e=>e.executionSlot===1)).toBe(false);
    expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE"); expect(invalidate).not.toHaveBeenCalled();
  });
  it("rejects counterfeit effect readback and zero-write terminal receipt, rolling back everything", async () => {
    const review = await reviewed();
    adapter.dropUpdate(schema.renewalRequestEvents);
    await expect(service.decideForOperator(admin,{id:review.id,version:review.version,key:k("execute"),action:"execute",months:1})).rejects.toMatchObject({code:"INTERNAL_SERVER_ERROR"});
    expect(adapter.rows(schema.subscriptions)).toHaveLength(1); expect(adapter.rows(schema.renewalRequests)[0].status).toBe("review");
    adapter.dropUpdate(); effect.mockResolvedValueOnce({subscriptionId:"old-sub",commissionId:null,startDate:now,endDate:new Date("2027-01-01Z")});
    await expect(service.decideForOperator(admin,{id:review.id,version:review.version,key:k("counterfeit"),action:"execute",months:1})).rejects.toMatchObject({code:"INTERNAL_SERVER_ERROR"});
    expect(adapter.rows(schema.subscriptions)).toHaveLength(1);
  });
  it("cache failure after commit preserves success and safe retry", async () => {
    const review = await reviewed(); invalidate.mockRejectedValueOnce(new Error("redis secret"));
    const command = {id:review.id,version:review.version,key:k("execute"),action:"execute" as const,months:1};
    expect((await service.decideForOperator(admin,command)).status).toBe("activated");
    expect((await service.decideForOperator(admin,command)).status).toBe("activated"); expect(effect).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("renewal_cache_invalidation_failed",{operation:"execute"});
  });
  it("freeze transfers pending work to admin with history but no financial effect", async () => {
    adapter.setRelation("agent-1"); const review = await reviewed(agent);
    await adapter.db.transaction(async(tx:any)=>{ await rerouteRenewalOnFreeze(tx,"store-1","admin-1",now); });
    expect(adapter.rows(schema.renewalRequests)[0]).toMatchObject({assigneeAgentId:null,status:"review",openSlot:1,version:review.version+1});
    await expect(service.detailForOperator(agent,review.id)).rejects.toMatchObject({code:"NOT_FOUND"});
    expect(adapter.rows(schema.renewalRequestEvents).at(-1).internalReason).toContain("freeze"); expect(effect).not.toHaveBeenCalled();
  });
  it("changed origin commits review reroute rather than executing or closing", async () => {
    const review = await reviewed(); adapter.rows(schema.subscriptions)[0].updatedAt = now;
    await expect(service.decideForOperator(admin,{id:review.id,version:review.version,key:k("execute"),action:"execute",months:1})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(adapter.rows(schema.renewalRequests)[0]).toMatchObject({status:"review",openSlot:1,lastAction:"entitlement_changed"}); expect(effect).not.toHaveBeenCalled();
  });
});

describe("schema and routing safety without executing SQL",()=>{
  it("source metadata has open, command and execution uniqueness plus NULL-safe checks",()=>{
    const request = getTableConfig(schema.renewalRequests), ledger = getTableConfig(schema.renewalRequestEvents);
    expect(request.indexes.filter(i=>i.config.unique).map(i=>i.config.name)).toContain("renewal_one_open_uq");
    expect(ledger.indexes.filter(i=>i.config.unique).map(i=>i.config.name)).toEqual(expect.arrayContaining(["renewal_command_uq","renewal_one_execution_uq","renewal_effect_uq"]));
    const checks = [...request.checks,...ledger.checks].map(c=>compilePredicate(c.value).sql).join("\n");
    expect(checks).toContain("`open_slot` is not null"); expect(checks).toContain("`execution_slot` is not null"); expect(checks).toContain("`end_date` is not null");
  });
  it("routing query binds dates and includes current relation, inactive ambiguity and tie guard",()=>{
    const q = compilePredicate(currentAgentId(schema.stores.id,now));
    expect(q.sql).toContain("count(distinct rel.agent_id) = 1"); expect(q.sql).toContain("ra.is_active = 1");
    expect(q.sql).toContain("rel.subscription_id ="); expect(q.sql).toContain("ambiguous.id <> rs.id"); expect(q.params).not.toHaveLength(0);
  });
  it("strict inputs reject impersonation and inappropriate decision fields",()=>{
    expect(decisionInput.safeParse({id:"r",version:1,key:k("x"),action:"review",storeId:"other"}).success).toBe(false);
    expect(decisionInput.safeParse({id:"r",version:1,key:k("x"),action:"review",months:1}).success).toBe(false);
    expect(decisionInput.safeParse({id:"r",version:1,key:k("x"),action:"assign",agentId:null}).success).toBe(false);
    expect(queueFilterInput.safeParse({from:"2026-12-02T00:00:00Z",to:"2026-12-01T00:00:00Z",status:"all"}).success).toBe(false);
  });
});

describe("queue server query contract (fixture responses, no SQL execution)",()=>{
  const period={from:"2026-12-01T00:00:00Z",to:"2027-01-01T00:00:00Z",status:"actionable" as const,limit:1};
  function queueFixtures() {
    const base=adapter.rows(schema.renewalRequests)[0];
    const effective=adapter.rows(schema.subscriptions)[0];
    const a={request:{...base,id:"row-a",createdAt:new Date("2026-12-03Z")},storeName:"Admin-owned",agentName:null,valid:0,effective,storeActive:true};
    const b={request:{...base,id:"row-b",createdAt:new Date("2026-12-02Z")},storeName:"Second admin",agentName:null,valid:0,effective,storeActive:true};
    adapter.overrides.push(q=>{
      if(q.table!=="renewal_requests"||!q.projection)return;
      if(q.projection.total)return [{total:2}];
      if(q.projection.request)return q.params.includes("row-a")?[b]:[a,b];
    });
    return {a,b};
  }
  it("binds [from,to), same total/list scope, stable cursor and one joined page query without N+1",async()=>{
    await received(); const {a,b}=queueFixtures(); adapter.queries.length=0;
    const first=await service.listForOperator(admin,period);
    expect(first.total).toBe(2); expect(first.items.map(i=>i.id)).toEqual([a.request.id]); expect(first.nextCursor).toBeTruthy();
    const q=adapter.queries.filter(q=>q.table==="renewal_requests"); expect(q).toHaveLength(2);
    expect(q[0].sql).toBe(q[1].sql); expect(q[0].sql).toContain("`created_at` >= ?"); expect(q[0].sql).toContain("`created_at` < ?");
    expect(q[0].sql).not.toContain("`created_at` <= ?"); expect(q[0].sql).toContain("not coalesce(");
    expect(q[0].params).toEqual(expect.arrayContaining(["2026-12-01 00:00:00.000","2027-01-01 00:00:00.000"]));
    expect(q[0].params.some(p=>p instanceof Date)).toBe(false);
    expect(adapter.queries.filter(q=>q.op==="select")).toHaveLength(3); // live operator + count + one joined page
    expect(adapter.queries.find(q=>q.op==="begin")?.sql).toContain("repeatable read");
    const second=await service.listForOperator(admin,{...period,cursor:first.nextCursor!});
    expect(second.total).toBe(2); expect(second.items[0].id).toBe(b.request.id); expect(second.nextCursor).toBeNull();
    const cursorQuery=adapter.queries.filter(q=>q.table==="renewal_requests").at(-1)!;
    expect(cursorQuery.params).toContain("row-a"); expect(cursorQuery.sql).toContain("`id` < ?");
  });
  it("rejects cursor reuse across actor and filter boundaries before any database IO",async()=>{
    await received(); queueFixtures(); const page=await service.listForOperator(admin,period); adapter.queries.length=0;
    await expect(service.listForOperator(agent,{...period,cursor:page.nextCursor!})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(service.listForOperator(admin,{...period,status:"all",cursor:page.nextCursor!})).rejects.toMatchObject({code:"BAD_REQUEST"});
    expect(adapter.queries).toEqual([]);
  });
  it("agent scope binds stable actor assignment AND current authorization for count/list",async()=>{
    adapter.setRelation("agent-1"); await received(); queueFixtures(); adapter.queries.length=0;
    await service.listForOperator(agent,period);
    const q=adapter.queries.filter(q=>q.table==="renewal_requests"); expect(q).toHaveLength(2);
    expect(q[0].sql).toContain("`assignee_agent_id` = ?"); expect(q[0].params).toContain("agent-1");
    expect(q[0].sql).toContain("count(distinct rel.agent_id) = 1"); expect(q[0].sql).toContain("ra.is_active = 1");
  });
  it("explicit admin all may inspect agent request but cannot execute it and frozen projection routes to review",async()=>{
    adapter.setRelation("agent-1"); await reviewed(agent);
    const row=adapter.rows(schema.renewalRequests)[0],effective=adapter.rows(schema.subscriptions)[0];
    let valid=1;
    adapter.overrides.push(q=>{if(q.table!=="renewal_requests"||!q.projection)return;if(q.projection.total)return[{total:1}];if(q.projection.request)return[{request:row,storeName:"Synthetic",agentName:"Agent",valid,effective,storeActive:valid===1}];});
    const all=await service.listForOperator(admin,{...period,status:"all"});
    expect(all.items[0].assigneeAgentId).toBe("agent-1");expect(all.items[0].allowedActions).not.toContain("execute");
    valid=0;
    const frozen=await service.listForOperator(admin,period);
    expect(frozen.items[0]).toMatchObject({assigneeAgentId:null,assigneeName:null,status:"review",lastAction:"admin_review_required"});
    expect(frozen.items[0].allowedActions).not.toContain("execute");
  });
});
