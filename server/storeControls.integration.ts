import { it, expect, describe, beforeAll, afterAll } from 'vitest';
import { randomUUID, createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { businessDate } from '../shared/businessDate';
import { assertDatabaseIntegrationEnvironment } from '../vitest.integration.config';
const run = process.env.RUN_STORE_CONTROLS === '1';
if (run) {
  const u = new URL(assertDatabaseIntegrationEnvironment());
  if (u.hostname !== '127.0.0.1' || u.port !== '3356' || u.pathname !== '/milon_controls_test') throw Error('isolated controls laboratory only');
}
(run ? describe : describe.skip)('Store controls • isolated MySQL', () => {
  let sql: typeof import('./db'); let router: typeof import('./debtRouter').debtRouter;
  const day = businessDate();
  const id = () => 'mm-lab-'+randomUUID().slice(0,12);
  const owner = (storeId:string,role='store_admin') => router.createCaller({req:{},res:{},user:{storeId,role,userId:'lab-user',name:'Lab'}} as any);
  beforeAll(async () => {sql=await import('./db');router=(await import('./debtRouter')).debtRouter;});
  afterAll(async () => {await sql?.pool.end();});
  async function setup(totalAmount=500000, currency:'USD'|'IQD'='IQD', direction:'receivable'|'payable'='receivable') {
    const storeId=id();const c=owner(storeId);
    await sql.db.insert(sql.schema.stores).values({id:storeId,slug:storeId,name:'Lab',ownerOpenId:'lab-user'});
    const sessionId=id(); await sql.db.insert(sql.schema.cashRegisterSessions).values({id:sessionId,storeId,sessionDate:day,openedBy:'lab-user',status:'open',openingBalanceIQD:0});
    const {id:debtId}=await c.create({customerName:'Synthetic',currency,totalAmount,direction});
    const args={debtId,requestId:randomUUID(),reason:'تصحيح إدخال تجريبي',expectedPaidAmount:'0.00',expectedTotalAmount:totalAmount.toFixed(2)};
    const read=()=>c.getById(debtId);
    const cash=()=>sql.db.select().from(sql.schema.cashRegisterTransactions).where(eq(sql.schema.cashRegisterTransactions.storeId,storeId));
    const journal=()=>sql.db.select().from(sql.schema.journalEntries).where(eq(sql.schema.journalEntries.storeId,storeId));
    const pay=async(amount:number,paymentMethod='cash')=> {const result=await c.recordPayment({debtId,amount,paymentDate:day,paymentMethod});return {...args,paymentId:result.id,expectedPaidAmount:amount.toFixed(2)};};
    return {storeId,c,args,read,cash,journal,pay,sessionId};
  }
  it('corrects 150000 to 50000, reconciles journal, till and statement and survives retries',async()=>{
    const x=await setup();const input={...await x.pay(150000),replacementAmount:50000};
    await x.c.correctPayment(input);await x.c.correctPayment(input);
    expect(await x.read()).toMatchObject({paidAmount:'50000.00',remainingAmount:'450000.00'});
    const cash=await x.cash();expect(cash).toHaveLength(3);expect(cash.reduce((n,r)=>n+(r.direction==='in'?1:-1)*Number(r.amountIQD),0)).toBe(50000);
    const j=await x.journal();expect(j).toHaveLength(3);expect(j.reduce((n,r)=>n+Number(r.debitAmountIQD)-Number(r.creditAmountIQD),0)).toBe(50000);
    const statement=await x.c.statement({id:input.debtId});expect(JSON.stringify(statement)).not.toContain('actorUserId');expect(JSON.stringify(statement)).toContain('450000');
    await expect(x.c.correctPayment({...input,requestId:randomUUID()})).rejects.toBeTruthy();
    await expect(x.c.correctPayment({...input,replacementAmount:40000})).rejects.toBeTruthy();
  });
  it('reverses a USD payable by transfer, two competing commands cannot duplicate it',async()=>{
    const x=await setup(11.11,'USD','payable');const cmd=await x.pay(6.71,'transfer');
    const runs=await Promise.allSettled([x.c.correctPayment(cmd),x.c.correctPayment({...cmd,requestId:randomUUID()})]);
    expect(runs.filter(r=>r.status==='fulfilled'),JSON.stringify(runs)).toHaveLength(1);
    expect(await x.read()).toMatchObject({remainingAmount:'11.11',paidAmount:'0.00'});expect(await x.cash()).toHaveLength(0);
    const j=await x.journal();expect(j).toHaveLength(2);expect(j.reduce((n,r)=>n+Number(r.debitAmountUSD)-Number(r.creditAmountUSD),0)).toBeCloseTo(0);
  });
  it('cancels a manual typo with zero payment and retains the original history once',async()=>{
    const x=await setup(7000);const cmd={...x.args,action:'cancel' as const,amount:7000};await x.c.relieve(cmd);await x.c.relieve(cmd);
    const d=await x.read();expect(d).toMatchObject({totalAmount:'0.00',paidAmount:'0.00',remainingAmount:'0.00',status:'paid'});expect(d?.transactions).toHaveLength(2);expect(d?.payments).toHaveLength(0);expect(await x.cash()).toHaveLength(0);
  });
  it('waives the remaining balance with no invented cash',async()=>{
    const x=await setup(1050000);const cmd=await x.pay(1000000);const input={...x.args,expectedPaidAmount:cmd.expectedPaidAmount,action:'waive' as const,amount:50000};
    await x.c.relieve(input);await x.c.relieve(input);expect(await x.read()).toMatchObject({paidAmount:'1000000.00',remainingAmount:'0.00',status:'paid'});expect(await x.cash()).toHaveLength(1);expect(await x.journal()).toHaveLength(1);
  });
  it('rejects cross-store, staff, mismatched profile and stale principal',async()=>{
    const x=await setup(200);const cmd=await x.pay(100);
    for(const caller of [owner(id()),owner(x.storeId,'user')]) {
      await expect(caller.correctPayment(cmd)).rejects.toBeTruthy();await expect(caller.relieve({...x.args,expectedPaidAmount:'100',action:'waive',amount:50})).rejects.toBeTruthy();
    }
    await expect(x.c.correctPayment({...cmd,customerProfileId:id()})).rejects.toBeTruthy();await expect(x.c.correctPayment({...cmd,expectedPaidAmount:'90'})).rejects.toBeTruthy();
    expect(await x.cash()).toHaveLength(1);expect(await x.read()).toMatchObject({remainingAmount:'100.00'});
  });
  it('refuses a cash reversal without an open till and preserves every row',async()=>{
    const x=await setup(200);const cmd=await x.pay(100);
    await sql.db.update(sql.schema.cashRegisterSessions).set({status:'closed'}).where(eq(sql.schema.cashRegisterSessions.id,x.sessionId));
    await expect(x.c.correctPayment(cmd)).rejects.toBeTruthy();expect(await x.cash()).toHaveLength(1);expect(await x.journal()).toHaveLength(1);expect((await x.read())?.payments).toHaveLength(1);
  });
  it('blocks both payment reversal and waiver in a closed period',async()=>{
    const x=await setup(500);const cmd=await x.pay(100);
    await sql.db.insert(sql.schema.accountingPeriods).values({id:id(),storeId:x.storeId,periodStart:day,periodEnd:day,status:'closed'});
    await expect(x.c.correctPayment(cmd)).rejects.toBeTruthy();await expect(x.c.relieve({...x.args,expectedPaidAmount:'100.00',action:'waive',amount:10})).rejects.toBeTruthy();
    expect(await x.cash()).toHaveLength(1);expect(await x.read()).toMatchObject({paidAmount:'100.00',remainingAmount:'400.00'});
  });
  it('rolls back cash, journal, receipt and balance when replacement receipt insert fails',async()=>{
    const x=await setup();const cmd=await x.pay(150000);const other=await setup();
    const {debtPaymentReversalId}=await import('./debtPaymentCorrection');
    const reverse=debtPaymentReversalId(x.storeId,cmd.debtId,cmd.paymentId);
    const collision='dpay-replacement-'+createHash('sha256').update(JSON.stringify(['debt-payment-correction-v1',reverse])).digest('hex').slice(0,40);
    await sql.db.insert(sql.schema.debtPayments).values({id:collision,debtId:other.args.debtId,amount:'1.00',paymentDate:day,paymentMethod:'transfer'});
    await expect(x.c.correctPayment({...cmd,replacementAmount:50000})).rejects.toThrow(/duplicate|insert into `debt_payments`/i);
    expect(await x.cash()).toHaveLength(1);expect(await x.journal()).toHaveLength(1);expect((await x.read())?.payments).toHaveLength(1);
    expect(await x.read()).toMatchObject({remainingAmount:'350000.00',paidAmount:'150000.00'});
  });
  it('same request double-click posts only one payable cash reversal',async()=>{
    const x=await setup(500,'IQD','payable');const cmd=await x.pay(200);
    const a=await Promise.all([x.c.correctPayment(cmd),x.c.correctPayment(cmd)]);
    expect(a.map(r=>r.alreadyCorrected).sort()).toEqual([false,true]);expect(await x.cash()).toHaveLength(2);
    expect((await x.cash()).map(r=>r.direction).sort()).toEqual(['in','out']);expect(await x.read()).toMatchObject({remainingAmount:'500.00'});
  });
  async function stock(fields: Partial<typeof sql.schema.inventory.$inferInsert>={}) {
    const x=await setup();const item=id();const storeId=x.storeId;
    await sql.db.insert(sql.schema.inventory).values({id:item,storeId,name:'Lab cable',quantity:6,productType:'accessory',...fields});
    const ctx=(s=storeId)=>({req:{},res:{},user:{storeId:s,role:'store_admin',userId:'lab-user',name:'Lab'}} as any);
    const {inventoryRouter}=await import('./inventoryRouter');const inv=inventoryRouter.createCaller(ctx());
    const current=async()=> (await sql.db.select().from(sql.schema.inventory).where(eq(sql.schema.inventory.id,item)))[0];
    const trash=()=>sql.db.select().from(sql.schema.trash).where(eq(sql.schema.trash.storeId,storeId));
    return {...x,item,ctx,inv,current,trash,other:inventoryRouter.createCaller(ctx(id()))};
  }
  it('purchase-linked inventory cannot be deleted or accessed by another store',async()=>{
    const x=await stock({purchaseId:id()});expect(await x.inv.deletionInfo(x.item)).toMatchObject({allowed:false,reason:'purchase'});
    await expect(x.inv.delete(x.item)).rejects.toMatchObject({code:'BAD_REQUEST'});await expect(x.other.deletionInfo(x.item)).rejects.toMatchObject({code:'NOT_FOUND'});
    expect(await x.trash()).toHaveLength(0);expect((await x.current()).quantity).toBe(6);
  });
  it('prevents reserved loss and stale retries; one stock movement, no journal or till',async()=>{
    const x=await stock({reservedQuantity:2});const cmd={id:x.item,expectedQuantity:6,physicalQuantity:3,countDate:day,operation:'damage' as const,notes:'Synthetic breakage'};
    await expect(x.inv.stockCount({...cmd,physicalQuantity:1})).rejects.toBeTruthy();await expect(x.inv.delete(x.item)).rejects.toBeTruthy();
    const results=await Promise.allSettled([x.inv.stockCount(cmd),x.inv.stockCount(cmd)]);expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    await expect(x.inv.stockCount({...cmd,operation:'loss',physicalQuantity:2})).rejects.toMatchObject({code:'CONFLICT'});
    expect(await x.current()).toMatchObject({quantity:3,reservedQuantity:2});expect(await x.cash()).toHaveLength(0);expect(await x.journal()).toHaveLength(0);
    const m=await sql.db.select().from(sql.schema.inventoryMovements).where(eq(sql.schema.inventoryMovements.inventoryItemId,x.item));expect(m).toHaveLength(1);expect(m[0].quantity).toBe(-3);expect(m[0].notes).toContain('Synthetic breakage');
  });
  it('unlinked stock is trashed and restored exactly once, only by the right store',async()=>{
    const x=await stock();expect(await x.inv.deletionInfo(x.item)).toMatchObject({allowed:true});await expect(x.inv.delete({id:x.item,expectedQuantity:5})).rejects.toMatchObject({code:'CONFLICT'});expect(await x.trash()).toHaveLength(0);
    await x.inv.delete({id:x.item,expectedQuantity:6});expect(await x.current()).toBeUndefined();
    const list=await x.trash();expect(list).toHaveLength(1);const cmd={trashId:list[0].id,userId:'lab-user'};
    const {trashRouter}=await import('./backupRouter');const c=trashRouter.createCaller(x.ctx());await expect(trashRouter.createCaller(x.ctx(id())).restore(cmd)).rejects.toBeTruthy();
    await c.restore(cmd);await expect(c.restore(cmd)).rejects.toBeTruthy();expect((await x.current()).quantity).toBe(6);expect(await x.trash()).toHaveLength(0);
  });
  it('supports replacement chains, then waiver with no additional cash',async()=>{
    const x=await setup();const cmd=await x.pay(150000);const first=await x.c.correctPayment({...cmd,replacementAmount:75000});
    await x.c.correctPayment({...cmd,requestId:randomUUID(),paymentId:first.replacementPaymentId!,expectedPaidAmount:'75000.00',replacementAmount:50000});
    await x.c.relieve({...x.args,action:'waive',amount:450000,expectedPaidAmount:'50000.00'});
    expect(await x.read()).toMatchObject({totalAmount:'50000.00',paidAmount:'50000.00',remainingAmount:'0.00'});expect(await x.cash()).toHaveLength(5);
  });
  it('link filters are store scoped and owner-only even if staff have read access',async()=>{
    const x=await setup();const y=await setup();const account=await x.c.filterDetails();
    expect(account).toEqual([{id:x.args.debtId,creator:'lab-user',name:null,sale:false,repair:false,purchase:false}]);
    expect(account.map(r=>r.id)).not.toContain(y.args.debtId);
    await expect(owner(x.storeId,'user').filterDetails()).rejects.toBeTruthy();
  });
});
