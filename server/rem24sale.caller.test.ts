import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";

const fixture = vi.hoisted(() => ({
  schema: null as any, db: null as any, rows: new Map<any, any[]>(), writes: [] as any[], locks: [] as string[],
  tails: new Map<string, Promise<void>>(), till: vi.fn(), journal: vi.fn(), audit: vi.fn(), period: vi.fn(), transaction: vi.fn(), failAudit: false,
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  fixture.schema = schema;
  const db: any = { select: (...args: any[]) => fixture.db.select(...args), insert: (...args: any[]) => fixture.db.insert(...args), update: (...args: any[]) => fixture.db.update(...args), transaction: fixture.transaction };
  return { schema, db, queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60000 } };
});
vi.mock("./auth", () => ({ logAuditEvent: fixture.audit }));
vi.mock("./accountingPeriodGuard", async (original) => ({ ...await original<typeof import("./accountingPeriodGuard")>(), assertAccountingPeriodOpen: fixture.period }));
vi.mock("./financePostingService", () => ({ assertSalesTillOpen: fixture.till, addCashTransaction: vi.fn(), requireCashTransaction: vi.fn(async () => ({ id: "cash" })), addJournalEntry: fixture.journal }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn(async ({ userId }: any) => ({ userId, employeeId: null })) }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: vi.fn() }));

vi.mock("./trpc", async () => { const { initTRPC } = await import("@trpc/server"); const t = initTRPC.context<any>().create(); return { router: t.router, middleware:t.middleware, protectedProcedure:t.procedure }; });
vi.mock("./middleware/trpcRateLimit", () => ({ bulkOperationRateLimit: async ({next}:any) => next() }));
vi.mock("./customerLoyalty", () => ({ earnSaleLoyalty: async () => ({ loyaltyPointsEarned:0 }), reverseSaleLoyalty: async()=>{}, legacyLoyaltyOnly:()=>undefined }));
vi.mock("./accountingHistoryGuard", () => ({assertSaleHistoryWritable: async()=>{ await fixture.period(); }}));
const { salesRouter } = await import("./salesRouter");


const { storeCustomers } = await import("../drizzle/customerDirectorySchema");
const { lockCustomerSaleIdentity, assertProfileSnapshotUnchanged, assertSaleDebtProfileLink } = await import("./customerSaleIdentity");
const { resolveReceivableDebtAccount, createReceivableDebtAccountWithIncrease } = await import("./debtAccountLedger");
const schema = fixture.schema;

/** Evaluate compiled Drizzle predicates against fixtures; never execute SQL. */
function predicate(table: any, where: any, row: any) {
  if (!where) return true;
  const query = drizzle.mock().select().from(table).where(where).toSQL();
  const sql = (query.sql.split(" where ")[1] || "").replace(/REPLACE\(TRIM\(`[^`]+`\.`imei`\), ' ', ''\)/g, "`imei`");
  const columns = (table as any)[Symbol.for("drizzle:Columns")];
  let p = 0;
  let result = true;
  const regex = /`([^`]+)` (\= \?|<> \?|in \((?:\?,? ?)+\)|is null)/gi;
  for (const match of sql.matchAll(regex)) {
    const key = Object.keys(columns).find(key => columns[key].name === match[1]);
    if (!key) continue;
    if (match[2] === "= ?") result = (row[key] === query.params[p++]) && result;
    else if (match[2] === "<> ?") result = (row[key] !== query.params[p++]) && result;
    else if (match[2].toLowerCase() === "is null") result = (row[key] == null) && result;
    else { const size = (match[2].match(/\?/g) || []).length; result = query.params.slice(p, p + size).includes(key === "imei" ? String(row[key]||"").replace(/ /g, "").trim() : row[key]) && result; p += size; }
  }
  return result;
}
function adapter(releases: (() => void)[] = []) {
  return {
    // Model only the sequence upsert; all subsequent reads/writes go through the adapter.
    async execute(statement: any) {
      const sql = new MySqlDialect().sqlToQuery(statement).sql;
      if (!sql.startsWith("INSERT INTO `settings`")) throw new Error("Unexpected raw statement");
      if (!fixture.rows.has(schema.settings)) fixture.rows.set(schema.settings, [{
        id: "system:sales:SN:sequence", storeId: "system", key: "sales_sn_sequence_lock", value: "0",
      }]);
    },
    select: (_fields?: any) => {
      let table: any, where: any;
      const query: any = {
        from(t: any) { table = t; return query; }, where(w: any) { where = w; return query; }, limit() { return query; }, orderBy() { return query; },
        async for(mode: string) {
          if (table === storeCustomers) {
            const profile = (fixture.rows.get(table) || []).find(row => predicate(table, where, row));
            if (profile) {
              const key = `${profile.storeId}:${profile.id}`;
              const previous = fixture.tails.get(key) || Promise.resolve();
              let release!: () => void;
              const tail = new Promise<void>(resolve => { release = resolve; });
              fixture.tails.set(key, previous.then(() => tail));
              await previous;
              releases.push(release);
              fixture.locks.push(`${key}:${mode}`);
            }
          }
          return read();
        },
        then(resolve: any, reject: any) { return Promise.resolve(read()).then(resolve, reject); },
      };
      function read() { return (fixture.rows.get(table) || []).filter(row => predicate(table, where, row)).map(row => {
        if (!_fields) return {...row}; const cols=table[Symbol.for("drizzle:Columns")];
        return Object.fromEntries(Object.entries(_fields).map(([alias,col]:any)=>[alias,row[Object.keys(cols).find(k=>cols[k]===col)!]]));
      }); }
      return query;
    },
    insert(table: any) { return { values(values: any) {
      const commit=()=>{ if(table===schema.auditLog && fixture.failAudit) throw Error("audit failed"); const rows=fixture.rows.get(table)||[];
        if(table===operationReceipts && rows.some(r=>r.storeId===values.storeId && r.kind===values.kind && r.requestId===values.requestId)) return;
        fixture.writes.push({table,values}); rows.push({...values,...(table===operationReceipts?{result:null}:{})});fixture.rows.set(table,rows);
      }; return {then(resolve:any,reject:any){return Promise.resolve().then(commit).then(resolve,reject);},async onDuplicateKeyUpdate(){commit();}};
    } }; },
    update(table: any) { return { set(values: any) { return { async where(where: any) { fixture.writes.push({ table, values }); let affectedRows=0; for (const row of fixture.rows.get(table) || []) if (predicate(table, where, row)) {Object.assign(row, values);affectedRows++;} return [{affectedRows}]; } }; } }; },
  };
}
const owner = (storeId = "store-a") => ({ req: {} as any, res: {} as any, user: { userId: "owner", storeId, role: "store_admin" as const, name: "Owner" } });
const input = (changes: any = {}) => ({ sellerName: "Seller", customerName: "", saleDate: "2026-12-11", saleType: "credit" as const, customerProfileId: "p-a", items: [{ inventoryId: "stock", productType: "accessory" as const, name: "charger", quantity: 1, priceDinar: 100, priceUSD: 0 }], ...changes });
const profile = (id: string, storeId = "store-a", phone: string | null = null) => ({ id, storeId, name: "Shared name", phone });
const account = (id: string, customerProfileId: string | null, extra: any = {}) => ({ id, storeId: "store-a", customerName: "Shared name", customerPhone: "077111", customerProfileId, direction: "receivable", currency: "IQD", status: "active", totalAmount: "50.00", paidAmount: "0.00", remainingAmount: "50.00", legacyOpeningTotalAmount: null, ...extra });

const { customerGuestSales } = await import("../drizzle/customerGuests");
const { operationReceipts } = await import("../drizzle/operationReceipts");
beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1"); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  vi.clearAllMocks(); fixture.rows.clear(); fixture.writes.length = 0; fixture.tails.clear(); fixture.db = adapter();
  fixture.transaction.mockImplementation(async (callback: any) => { const snapshot=new Map([...fixture.rows].map(([t,rows])=>[t,structuredClone(rows)])); try{return await callback(adapter());}catch(e){ fixture.rows.clear(); for(const [t,rows] of snapshot) fixture.rows.set(t,rows); throw e; } });
  fixture.till.mockReset().mockResolvedValue({ id: "till" }); fixture.period.mockReset().mockResolvedValue(undefined); fixture.audit.mockResolvedValue(undefined);
  fixture.failAudit=false; fixture.journal.mockImplementation(async (params: any) => { const {executor,...value}=params; const rows = fixture.rows.get(schema.journalEntries) || []; rows.push(value); fixture.rows.set(schema.journalEntries, rows); return { id: "journal" }; });
  fixture.rows.set(storeCustomers, [profile("p-a")]);
  fixture.rows.set(schema.inventory, [{ id: "stock", storeId: "store-a", name: "charger", productType: "accessory", quantity: 100, reservedQuantity: 0, status: "in_stock", totalCostDinar: 50 }]);
});
afterEach(() => vi.unstubAllEnvs());

const requestId = "123e4567-e89b-42d3-a456-426614174000";
const guest = () => input({ saleType:"cash", customerProfileId:undefined, customerName:"", guest:true, requestId });
const caller = () => salesRouter.createCaller(owner());
function posted(type="cash", method="cash") {
 fixture.rows.set(schema.sales,[{id:"sale-a",storeId:"store-a",userId:"owner",status:"posted",invoiceNumber:"SN1",saleDate:"2026-12-11",saleType:type,paymentMethod:method,totalPriceDinar:100000,linkedDebtId:type==="partial"?"d1":null,customerName:"Customer"}]);
 fixture.rows.set(schema.saleItems,[{id:"line-a",storeId:"store-a",saleId:"sale-a",inventoryId:"stock",productType:"accessory",quantity:1,returnedQuantity:0,name:"charger"}]);
 fixture.rows.set(schema.inventory,[{id:"stock",storeId:"store-a",productType:"accessory",quantity:19,status:"in_stock"}]);
 fixture.rows.set(schema.cashRegisterTransactions,[{storeId:"store-a",referenceType:"sale",referenceId:"sale-a",direction:"in",amountIQD:type==="partial"?30000:100000}]);
}
describe("rem24sale actual router synthetic regression",()=>{
 it.each(["0","1"])("declares the legacy transition boundary workflow %s",async flag=>{
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED",flag);
  expect(await caller().creationCompatibility()).toEqual({requestIdentity:"client_uuid",legacyWithoutRequestId:flag==="1"?"upgrade_required":"accepted_unprotected",duplicatePreventionWithoutIdentity:false,automaticRetryWithoutIdentity:false});
  if(flag==="1") await expect(caller().create({...guest(),requestId:undefined})).rejects.toMatchObject({code:"BAD_REQUEST"});
  else { const data={...guest(),guest:undefined,requestId:undefined,customerName:"Legacy"};
   expect(await caller().create(data)).toMatchObject({duplicatePrevention:"not_guaranteed"});
   await caller().create(data);expect(fixture.rows.get(schema.sales)).toHaveLength(2);
  }
 });
 it.each(["0","1"])("keyed sale replay workflow %s survives closed till and missing stock",async flag=>{
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED",flag); const data=flag==="1"?guest():{...guest(),guest:undefined,customerName:"Legacy"};
  const first=await caller().create(data); fixture.till.mockRejectedValue(new Error("closed")); fixture.rows.set(schema.inventory,[]);
  const writes=fixture.writes.length; expect((await caller().create(data)).id).toBe(first.id); expect(fixture.writes.length).toBe(writes);
  expect(await caller().receiptStatus(data)).toMatchObject({state:"committed",result:{id:first.id}});
 });
 it("keeps independent operations, rejects changed intent and actor, and supports legacy clients",async()=>{
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED","0"); const data={...guest(),guest:undefined,customerName:"Legacy"};
  await caller().create(data); await caller().create({...data,requestId:"123e4567-e89b-42d3-a456-426614174001"});
  expect(fixture.rows.get(schema.sales)).toHaveLength(2);
  await expect(caller().create({...data,customerName:"changed"})).rejects.toMatchObject({code:"CONFLICT"});
  await expect(salesRouter.createCaller({...owner(),user:{...owner().user,userId:"another"}}).receiptStatus(data)).rejects.toMatchObject({code:"CONFLICT"});
  await caller().create({...data,requestId:undefined}); expect(fixture.rows.get(schema.sales)).toHaveLength(3);
 });
 it("retains same request after rollback and reports unknown until committed",async()=>{
  const data=guest(); fixture.journal.mockRejectedValueOnce(new Error("journal failed"));
  await expect(caller().create(data)).rejects.toThrow("journal failed"); expect(fixture.rows.get(schema.sales)||[]).toHaveLength(0);
  expect(await caller().receiptStatus(data)).toEqual({state:"unknown"});
  expect((await caller().create(data)).id).toBeTruthy();
 });
 it.each(["cash","electronic"])("void preserves %s upfront × later collection channels",async upfront=>{
  for(const later of ["cash","card","transfer","electronic"]){
   posted("partial",upfront); fixture.rows.set(schema.debts,[{id:"d1",storeId:"store-a",direction:"receivable",currency:"IQD",status:"active",totalAmount:"70000",paidAmount:"40000",remainingAmount:"30000"}]);
   fixture.rows.set(schema.debtTransactions,[{debtId:"d1",saleId:"sale-a",amount:"70000"}]);
   fixture.rows.set(schema.journalEntries,[{storeId:"store-a",referenceType:"sale",referenceId:"sale-a",entryType:"sale_down_payment",debitAmountIQD:30000}]);
   fixture.rows.set(schema.debtPayments,[{id:"p1",debtId:"d1",amount:"40000",paymentMethod:later,createdAt:new Date()}]);
   const result=await caller().delete({id:"sale-a",reason:"test void"});
   expect(result.cashRefund).toBe((upfront==="cash"?30000:0)+(later==="cash"?40000:0));
   expect(fixture.rows.get(schema.debtPayments)?.at(-1)).toMatchObject({amount:"-40000.00",paymentMethod:later});
   expect(fixture.rows.get(schema.debts)?.[0]).toMatchObject({totalAmount:"0",paidAmount:"0",remainingAmount:"0"});
  }
 });
 it("bulk void rolls back all earlier invoice effects after a later IMEI conflict",async()=>{
  posted(); const first=structuredClone(fixture.rows.get(schema.sales)![0]);
  fixture.rows.get(schema.sales)!.push({...first,id:"sale-b"});
  fixture.rows.get(schema.saleItems)!.push({id:"line-b",saleId:"sale-b",storeId:"store-a",inventoryId:"phone-a",productType:"phone",quantity:1,returnedQuantity:0});
  fixture.rows.get(schema.inventory)!.push({id:"phone-a",storeId:"store-a",productType:"phone",imei:"123 456",status:"sold"},{id:"phone-b",storeId:"store-a",productType:"phone",imei:"123456",status:"in_stock"});
  await expect(caller().bulkDelete({ids:["sale-a","sale-b"],reason:"test bulk"})).rejects.toMatchObject({code:"CONFLICT"});
  expect(fixture.rows.get(schema.sales)!.every(s=>s.status==="posted")).toBe(true); expect(fixture.rows.get(schema.inventory)![0].quantity).toBe(19);
 });
 it.each(["123456",null])("void restores phone safely when identity is free (%s)",async imei=>{
  posted(); Object.assign(fixture.rows.get(schema.inventory)![0],{productType:"phone",imei,status:"sold"});
  await caller().delete({id:"sale-a",reason:"test void"}); expect(fixture.rows.get(schema.inventory)![0].status).toBe("in_stock");
 });
 it("writes one atomic audit with before/after/actor/source/reason; failed audit rolls back edit",async()=>{
  posted(); fixture.rows.get(schema.sales)![0].sellerName="Old";
  await caller().update({id:"sale-a",sellerName:"New",reason:"Correction"});
  const audit=fixture.rows.get(schema.auditLog)!; expect(audit).toHaveLength(1); expect(audit[0]).toMatchObject({storeId:"store-a",userId:"owner",action:"sales.update",resourceId:"sale-a"});
  expect(JSON.parse(audit[0].details)).toMatchObject({before:{sellerName:"Old"},after:{sellerName:"New"},source:"sales.update",reason:"Correction"});
  fixture.failAudit=true;
  await expect(caller().update({id:"sale-a",sellerName:"Lost"})).rejects.toThrow("audit failed"); expect(fixture.rows.get(schema.sales)![0].sellerName).toBe("New");
 });
 it("rejected or no-op edit creates no successful history",async()=>{
  posted(); fixture.period.mockRejectedValueOnce(new Error("closed period")); await expect(caller().update({id:"sale-a",sellerName:"No"})).rejects.toThrow();
  expect(fixture.rows.get(schema.auditLog)||[]).toHaveLength(0);
  await caller().update({id:"sale-a",customerName:"Customer"}); expect(fixture.rows.get(schema.auditLog)||[]).toHaveLength(0);
 });
});

describe("rem24sale refund failure rollback and tenant identity",()=>{
 it("electronic refund posting failure rolls back inventory, debt and signed receipt",async()=>{
  posted("partial","cash"); fixture.rows.set(schema.debts,[{id:"d1",storeId:"store-a",direction:"receivable",currency:"IQD",status:"active",totalAmount:"70000",paidAmount:"40000",remainingAmount:"30000"}]);
  fixture.rows.set(schema.debtTransactions,[{debtId:"d1",saleId:"sale-a",amount:"70000"}]); fixture.rows.set(schema.journalEntries,[{storeId:"store-a",referenceType:"sale",referenceId:"sale-a",entryType:"sale_down_payment",debitAmountIQD:30000}]);
  fixture.rows.set(schema.debtPayments,[{id:"p1",debtId:"d1",amount:"40000",paymentMethod:"electronic",createdAt:new Date()}]);
  fixture.journal.mockRejectedValueOnce(Error("refund journal failed"));await expect(caller().delete({id:"sale-a",reason:"test void"})).rejects.toThrow("refund journal failed");
  expect(fixture.rows.get(schema.inventory)![0].quantity).toBe(19);expect(fixture.rows.get(schema.debtPayments)).toHaveLength(1);expect(fixture.rows.get(schema.debts)![0].paidAmount).toBe("40000");expect(fixture.rows.get(schema.sales)![0].status).toBe("posted");
 });
 it("foreign-store status is unknown and changed intent cannot discover receipt",async()=>{
  const data=guest();await caller().create(data);expect(await salesRouter.createCaller(owner("other-store")).receiptStatus(data)).toEqual({state:"unknown"});
  await expect(caller().receiptStatus({...data,customerName:"changed"})).rejects.toMatchObject({code:"CONFLICT"});
 });
});

describe("rem24sale keyed cancellation receipts and permission preservation",()=>{
 it("same keyed single cancellation returns original result even after period closes, changed intent conflicts",async()=>{
  posted();const data={id:"sale-a",reason:"test void",requestId};const first=await caller().delete(data);const writes=fixture.writes.length;
  fixture.period.mockRejectedValue(Error("period now closed"));expect(await caller().delete(data)).toEqual(first);expect(fixture.writes).toHaveLength(writes);
  await expect(caller().delete({...data,reason:"changed reason"})).rejects.toMatchObject({code:"CONFLICT"});
 });
 it("same keyed bulk cancellation is replayable without restoring quantity twice",async()=>{
  posted();const data={ids:["sale-a"],reason:"test bulk",requestId};await caller().bulkDelete(data);const quantity=fixture.rows.get(schema.inventory)![0].quantity;
  expect(await caller().bulkDelete(data)).toMatchObject({count:1,status:"voided"});expect(fixture.rows.get(schema.inventory)![0].quantity).toBe(quantity);
 });
 it("ungranted cashier cannot create, read receipt, edit or cancel",async()=>{
  fixture.rows.set(schema.userPermissions,[{userId:"denied-cashier",salesAdd:false,salesView:false,salesEdit:false,salesDelete:false}]);
  const employee=salesRouter.createCaller({...owner(),user:{...owner().user,userId:"denied-cashier",role:"user" as const}});
  for(const operation of [()=>employee.create(guest()),()=>employee.receiptStatus(guest()),()=>employee.update({id:"sale-a",sellerName:"No"}),()=>employee.delete({id:"sale-a",reason:"test void"})]) await expect(operation()).rejects.toMatchObject({code:"FORBIDDEN"});
  expect(fixture.writes).toHaveLength(0);
 });
});

describe("rem24sale metadata history guard preservation",()=>{
 it("warranty note changes are recorded but financial prices and quantity remain ignored by metadata schema",async()=>{
  posted();fixture.rows.get(schema.sales)![0].warrantyNotes="Original";
  await caller().update({id:"sale-a",warrantyNotes:"Reviewed",totalPriceDinar:1,quantity:10} as any);
  expect(fixture.rows.get(schema.sales)![0].totalPriceDinar).toBe(100000);
  const details=JSON.parse(fixture.rows.get(schema.auditLog)![0].details);expect(details).toMatchObject({before:{warrantyNotes:"Original"},after:{warrantyNotes:"Reviewed"}});expect(details.after).not.toHaveProperty("quantity");
 });
 it("saved profile identity and posted sale date remain immutable without successful history",async()=>{
  posted();Object.assign(fixture.rows.get(schema.sales)![0],{customerProfileId:"p-a",customerName:"Saved"});
  await expect(caller().update({id:"sale-a",customerName:"Different"})).rejects.toMatchObject({code:"CONFLICT"});
  await expect(caller().update({id:"sale-a",saleDate:"2026-12-12"})).rejects.toMatchObject({code:"BAD_REQUEST"});
  expect(fixture.rows.get(schema.auditLog)||[]).toHaveLength(0);
 });
});
