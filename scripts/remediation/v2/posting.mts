import assert from 'node:assert/strict';
export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any){
  const {db}=await import('../../../server/db.ts');
  const posting=await import('../../../server/financePostingService.ts');
  const {lockStoreFinance}=await import('../../../server/storeFinanceLock.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {accountingRouter}=await import('../../../server/accountingRouter.ts');
  const {withOperation}=await import('../../../server/operationReceipt.ts');
  const cash=cashRegisterRouter.createCaller(ctx(storeA));
  const cashB=cashRegisterRouter.createCaller(ctx(storeB));
  const actor=ctx(storeA).user;
  const evidence:any={id:'XM-14-04',engine:'MySQL 8 isolated synthetic',date,observer:conn.threadId,rollback:[],lockOrder:[],limits:[]};
  for(const name of ['addJournalEntry','addCashTransaction','requireCashTransaction','reserveJournalSequence','assertSalesTillOpen','getLiveTillBalance','describeSalesTill']) assert.equal((cashRegisterRouter as any)[name],undefined);
  const facade=await import('../../../server/cashRegisterRouter.ts');
  for(const name of ['addJournalEntry','addCashTransaction','requireCashTransaction','reserveJournalSequence','assertSalesTillOpen','getLiveTillBalance','describeSalesTill']) assert.equal((facade as any)[name],(posting as any)[name]);
  const opening=await cash.openSession({requestId:key(),openingBalanceIQD:10000,openingBalanceUSD:0.10});
  const snapshot=async()=>({
    cash:await rows('SELECT id,session_id,direction,amount_iqd,amount_usd,reference_id FROM cash_register_transactions WHERE store_id IN (?,?) ORDER BY store_id,id',[storeA,storeB]),
    journal:await rows('SELECT id,sequence_number,reference_id FROM journal_entries WHERE store_id IN (?,?) ORDER BY store_id,sequence_number',[storeA,storeB]),
    counters:await rows('SELECT store_id,last_sequence FROM journal_sequences WHERE store_id IN (?,?) ORDER BY store_id',[storeA,storeB]),
    expenses:await rows('SELECT id FROM expenses WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),
    receipts:await rows('SELECT id,request_id,result_json FROM xm_operation_receipts WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),
  });
  const getConn=pool.getConnection;
  const trace:string[]=[];const restores:Array<()=>void>=[];
  pool.getConnection=async()=>{const cn=await getConn.call(pool),q=cn.query;cn.query=async function(...args:any[]){trace.push(String(args[0]?.sql??args[0]));return q.apply(cn,args)};restores.push(()=>{cn.query=q});return cn};
  let direct:any;
  try{
    direct=await db.transaction(async tx=>{
      const movement=await posting.addCashTransaction({storeId:storeA,userId:actor.userId,transactionType:'deposit',direction:'in',amountIQD:1000,amountUSD:0.20,referenceType:'posting_lab',referenceId:storeA+'-direct',executor:tx});
      const journal=await posting.addJournalEntry({storeId:storeA,userId:actor.userId,entryType:'deposit',description:storeA+' typed executor',debitAmountIQD:1000,debitAmountUSD:0.20,referenceType:'posting_lab',referenceId:storeA+'-direct',executor:tx});
      return {movement,journal};
    });
  }finally{pool.getConnection=getConn;restores.forEach(fn=>fn())}
  const storeLock=trace.findIndex(q=>/from `stores`/i.test(q)&&/for update/i.test(q));
  const tillLock=trace.findIndex(q=>/from `cash_register_sessions`/i.test(q)&&/for update/i.test(q));
  const counterLock=trace.findIndex(q=>/^INSERT INTO journal_sequences/i.test(q));
  assert.ok(storeLock>=0&&storeLock<tillLock&&tillLock<counterLock);
  evidence.lockOrder={storeLock,tillLock,counterLock,transaction:direct};
  const balance=await posting.getLiveTillBalance(storeA);
  assert.equal(balance!.expectedIQD,11000);assert.equal(balance!.expectedUSD,0.30);assert.equal(balance!.session.id,opening.id);
  evidence.exactBalance={iqd:balance!.expectedIQD,usd:balance!.expectedUSD};
  const base=await snapshot();
  for(const [label,target] of [
    ['source',/^insert into `expenses`/i],
    ['cash',/^insert into `cash_register_transactions`/i],
    ['counter',/^INSERT INTO journal_sequences/i],
    ['journal',/^insert into `journal_entries`/i],
    ['receipt',/^update `xm_operation_receipts`/i],
  ] as const){
    let failure='';const restore:Array<()=>void>=[];
    pool.getConnection=async()=>{const cn=await getConn.call(pool),q=cn.query;cn.query=async function(...args:any[]){const text=String(args[0]?.sql??args[0]);if(!failure&&target.test(text)){try{await q.call(cn,'SELECT posting_lab_missing_column FROM stores LIMIT 0')}catch(e:any){failure=e.code;throw e}}return q.apply(cn,args)};restore.push(()=>{cn.query=q});return cn};
    const input={requestId:key(),category:'other',description:storeA+' rollback '+label,amountDinar:100,expenseDate:date,paymentMethod:'cash' as const};
    try{await assert.rejects(accountingRouter.createCaller(ctx(storeA)).expenses.create(input))}finally{pool.getConnection=getConn;restore.forEach(fn=>fn())}
    assert.equal(failure,'ER_BAD_FIELD_ERROR');assert.deepEqual(await snapshot(),base);
    evidence.rollback.push({label,failure,unchanged:true,observer:conn.threadId});
  }
  // No till is needed for a noncash journal. Each facade invocation opens one
  // transaction and numbering is independently scoped to storeB.
  const threads:number[]=[];let release!:()=>void;const gate=new Promise<void>(r=>release=r);const watchdog=setTimeout(release,7000);
  pool.getConnection=async()=>{const cn=await getConn.call(pool);if(threads.length<8){threads.push(cn.threadId);if(threads.length===8)release();await gate;if(threads.length<8){cn.release();throw Error('posting overlap missing')}}return cn};
  let burst:any[];
  try{burst=await Promise.all(Array.from({length:8},(_,i)=>posting.addJournalEntry({storeId:storeB,userId:ctx(storeB).user.userId,entryType:'deposit',description:storeA+' burst '+i,debitAmountIQD:1,referenceType:'posting_lab',referenceId:storeA+'-burst-'+i})))}finally{pool.getConnection=getConn;clearTimeout(watchdog)}
  assert.equal(new Set(threads).size,8);assert.ok(threads.every(x=>Number.isInteger(x)&&x>0));
  assert.deepEqual(burst!.map(x=>x.sequenceNumber).sort((a,b)=>a-b),[1,2,3,4,5,6,7,8]);
  assert.equal((await rows('SELECT last_sequence FROM journal_sequences WHERE store_id=?',[storeA]))[0].last_sequence,2);
  evidence.concurrency={threads,sequences:burst!.map(x=>x.sequenceNumber).sort((a,b)=>a-b),storeAUnchanged:true};
  // Simulate a historical non-counter posting without changing any old row.
  await add(s.journalEntries,[{id:storeA+'-legacy-journal',storeId:storeB,userId:ctx(storeB).user.userId,sequenceNumber:12,entryDate:date,entryType:'deposit',description:storeA+' historical synthetic',debitAmountIQD:1}]);
  const repaired=await posting.addJournalEntry({storeId:storeB,userId:ctx(storeB).user.userId,entryType:'deposit',description:storeA+' after legacy',debitAmountIQD:1});assert.equal(repaired.sequenceNumber,13);
  evidence.counterRecovery={legacyNumber:12,nextNumber:repaired.sequenceNumber};
  await cashB.openSession({requestId:key(),openingBalanceIQD:200});
  const raceInput={requestId:key(),description:storeA+' close race'};
  let reached!:()=>void,finish!:()=>void;const reachedGate=new Promise<void>(r=>reached=r),finishGate=new Promise<void>(r=>finish=r);
  const active=db.transaction(async tx=>withOperation(tx,ctx(storeB).user,'posting.lab',raceInput,async()=>{
    await lockStoreFinance(storeB,tx);
    const cash=await posting.requireCashTransaction({storeId:storeB,userId:ctx(storeB).user.userId,transactionType:'deposit',direction:'in',amountIQD:10,referenceType:'posting_lab',referenceId:storeA+'-race',executor:tx});
    const journal=await posting.addJournalEntry({storeId:storeB,userId:ctx(storeB).user.userId,entryType:'deposit',description:storeA+' race',debitAmountIQD:10,referenceType:'posting_lab',referenceId:storeA+'-race',executor:tx});
    reached();await finishGate;return {cash,journal};
  }));
  await reachedGate;
  let closed=false;const closing=cashB.closeSession({requestId:key(),closingBalanceIQD:210}).then(x=>{closed=true;return x});
  await new Promise(r=>setTimeout(r,120));assert.equal(closed,false);finish();const committed=await active;const close=await closing;
  assert.equal(close.expectedIQD,210);assert.equal(close.differenceIQD,0);
  const persisted=await rows('SELECT reference_id,amount_iqd FROM cash_register_transactions WHERE store_id=?',[storeB]);assert.equal(persisted.length,1);assert.equal(persisted[0].amount_iqd,10);
  const replay=await db.transaction(tx=>withOperation(tx,ctx(storeB).user,'posting.lab',raceInput,async()=>{throw Error('committed receipt must replay before posting')}));assert.deepEqual(replay,committed);
  await assert.rejects(posting.requireCashTransaction({storeId:storeB,userId:ctx(storeB).user.userId,transactionType:'deposit',direction:'in',amountIQD:1}),e=>(e as any).code==='PRECONDITION_FAILED');
  assert.deepEqual(await rows('SELECT reference_id,amount_iqd FROM cash_register_transactions WHERE store_id=?',[storeB]),persisted);
  evidence.closeRace={blockedBeforeCommit:true,close,receiptReplayed:true,cashCount:persisted.length};
  await add(s.accountingPeriods,[{id:storeA+'-closed-period',storeId:storeA,periodStart:date,periodEnd:date,status:'closed',closedBy:actor.userId}]);
  const closedBase=await snapshot();
  await assert.rejects(posting.requireCashTransaction({storeId:storeA,userId:actor.userId,transactionType:'deposit',direction:'in',amountIQD:1}),e=>(e as any).code==='CONFLICT');assert.deepEqual(await snapshot(),closedBase);
  evidence.closedPeriod={noEffects:true};
  const unlinked=await rows('SELECT employee_id FROM cash_register_transactions WHERE store_id IN (?,?)',[storeA,storeB]);assert.ok(unlinked.every((x:any)=>x.employee_id===null));
  evidence.attribution={unlinkedOwnerSafe:true};
  evidence.limits=['Default database infrastructure is loaded at first real posting; global db bootstrap was not redesigned.','This focused probe does not claim native desktop or browser acceptance; business consumer coverage is provided by separately selected caller tests.'];
  console.log('PASS posting: five rollback boundaries, eight independent connections, ordered locks, isolated stores, exact cents, close serialization and receipt replay');
  return evidence;
}
