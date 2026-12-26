import assert from 'node:assert/strict';

export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any){
  const {debtRouter}=await import('../../../server/debtRouter.ts');
  const {accountingRouter}=await import('../../../server/accountingRouter.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const {operationRouter}=await import('../../../server/operationRouter.ts');
  const {customerDirectoryRouter}=await import('../../../server/customerDirectoryRouter.ts');
  const {clearPermissionsCache}=await import('../../../server/permissionMiddleware.ts');
  const {businessDate}=await import('../../../shared/businessDate.ts');
  const {decimalStringToMinor}=await import('../../../server/debtAccountLedger.ts');
  const owner=ctx(storeA),cash=cashRegisterRouter.createCaller(owner),debts=debtRouter.createCaller(owner),acc=accountingRouter.createCaller(owner),recover=operationRouter.createCaller(owner);
  const prefix=(value:string)=>`${storeA}-${value}`;
  const evidence:any={method:'actual tRPC createCaller, independent MySQL connections plus observer; no HTTP',races:[],lostResponses:[],rollback:[],roles:[],usd:[],dates:[],legacy:'Requests without requestId remain accepted but have no duplicate prevention guarantee.'};
  const opened=await cash.openSession({requestId:key(),openingBalanceIQD:0,openingBalanceUSD:100});
  evidence.opening={iqd:0,usd:100,method:'actual openSession counted balance, not direct cash seed'};
  const directory=customerDirectoryRouter.createCaller(owner);
  const profile=await directory.create({requestId:key(),scope:'debt',name:prefix('customer')});
  const account=await debts.create({customerProfileId:profile.id,customerName:prefix('customer'),currency:'IQD',totalAmount:300000});
  const paymentBase={debtId:account.id,customerProfileId:profile.id,amount:10000,paymentDate:date,paymentMethod:'cash'};
  const snapshot=async()=>({
    debts:await rows('SELECT id,total_amount,paid_amount,remaining_amount,status,currency,direction FROM debts WHERE store_id=? ORDER BY id',[storeA]),
    payments:await rows('SELECT p.id,p.debt_id,p.amount,p.payment_date,p.payment_method FROM debt_payments p JOIN debts d ON d.id=p.debt_id WHERE d.store_id=? ORDER BY p.id',[storeA]),
    expenses:await rows('SELECT id,amount_dinar,amount_usd,expense_date,payment_method FROM expenses WHERE store_id=? ORDER BY id',[storeA]),
    cash:await rows('SELECT id,session_id,reference_type,reference_id,direction,amount_iqd,amount_usd FROM cash_register_transactions WHERE store_id=? ORDER BY id',[storeA]),
    journals:await rows('SELECT id,entry_type,entry_date,reference_type,reference_id,debit_amount_iqd,credit_amount_iqd,debit_amount_usd,credit_amount_usd FROM journal_entries WHERE store_id=? ORDER BY id',[storeA]),
  });
  const specs:any[]=[
    {kind:'debts.recordPayment',input:{...paymentBase,requestId:key()},run:(x:any)=>debts.recordPayment(x),business:'payments'},
    {kind:'accounting.expenses.create',input:{requestId:key(),category:'other',description:prefix('expense'),amountDinar:1000,amountUSD:1.15,expenseDate:date,paymentMethod:'cash'},run:(x:any)=>acc.expenses.create(x),business:'expenses'},
    {kind:'cashRegister.deposit',input:{requestId:key(),amountIQD:5000,amountUSD:1.15,description:prefix('deposit')},run:(x:any)=>cash.deposit(x)},
    {kind:'cashRegister.withdraw',input:{requestId:key(),amountIQD:2000,amountUSD:1.15,description:prefix('withdraw')},run:(x:any)=>cash.withdraw(x)},
  ];
  // Four checked-out connections are held at the same gate before BEGIN. Their
  // commands contend on the actual unique receipt key, not an in-memory mock.
  async function race(spec:any){
    const before=await snapshot();const original=pool.getConnection;const threads:number[]=[];
    let release!:()=>void;const gate=new Promise<void>(r=>release=r);const timer=setTimeout(release,7000);let overlap=false;
    pool.getConnection=async()=>{const cn=await original.call(pool);if(threads.length<4){threads.push(cn.threadId);if(threads.length===4){overlap=true;release()}await gate;if(!overlap){cn.release();throw Error('Four-way overlap unavailable')}}return cn};
    let result:any[];
    try{result=await Promise.allSettled(Array.from({length:4},()=>spec.run({...spec.input})))}finally{pool.getConnection=original;clearTimeout(timer)}
    assert.equal(new Set(threads).size,4);assert.ok(overlap);assert.ok(threads.every(id=>Number.isInteger(id)&&id>0&&id!==conn.threadId));
    assert.equal(result.filter(r=>r.status==='fulfilled').length,4,JSON.stringify(result));
    const first=result[0].value;for(const r of result)assert.deepEqual(r.value,first);
    const after=await snapshot();assert.equal(after.cash.length-before.cash.length,1);assert.equal(after.journals.length-before.journals.length,1);
    if(spec.business)assert.equal(after[spec.business].length-before[spec.business].length,1);
    const receipts=await rows('SELECT id,actor_id,result_json FROM xm_operation_receipts WHERE store_id=? AND operation_type=? AND request_id=?',[storeA,spec.kind,spec.input.requestId]);assert.equal(receipts.length,1);assert.ok(receipts[0].result_json);
    const movement=after.cash.find((r:any)=>r.id===first.cashTransactionId),journal=after.journals.find((r:any)=>r.id===first.journalEntryId);
    assert.ok(movement&&journal);assert.equal(decimalStringToMinor(movement.amount_usd),decimalStringToMinor(String(spec.input.amountUSD??0)));
    assert.equal(decimalStringToMinor(journal.debit_amount_usd)+decimalStringToMinor(journal.credit_amount_usd),decimalStringToMinor(String(spec.input.amountUSD??0)));
    const incoming=['debts.recordPayment','cashRegister.deposit'].includes(spec.kind);
    const iqd=spec.input.amount??spec.input.amountDinar??spec.input.amountIQD;
    assert.equal(movement.direction,incoming?'in':'out');assert.equal(movement.amount_iqd,iqd);
    assert.equal(journal[incoming?'debit_amount_iqd':'credit_amount_iqd'],iqd);assert.equal(journal[incoming?'credit_amount_iqd':'debit_amount_iqd'],0);
    if(spec.kind==='debts.recordPayment'){
      const prior=before.debts.find((r:any)=>r.id===spec.input.debtId),current=after.debts.find((r:any)=>r.id===spec.input.debtId);
      assert.equal(decimalStringToMinor(current.paid_amount)-decimalStringToMinor(prior.paid_amount),decimalStringToMinor(String(spec.input.amount)));
      assert.equal(decimalStringToMinor(prior.remaining_amount)-decimalStringToMinor(current.remaining_amount),decimalStringToMinor(String(spec.input.amount)));
    }
    assert.equal(first.settlementDate,date);
    await assert.rejects(spec.run({...spec.input,...(spec.kind==='debts.recordPayment'?{amount:10001}:spec.kind==='accounting.expenses.create'?{amountDinar:1001}:{amountIQD:999})}),{code:'CONFLICT'});
    assert.deepEqual(await snapshot(),after);
    const second=await spec.run({...spec.input,requestId:key()});assert.notDeepEqual(second,first);const distinct=await snapshot();assert.equal(distinct.cash.length,after.cash.length+1);assert.equal(distinct.journals.length,after.journals.length+1);
    evidence.races.push({kind:spec.kind,threads,overlap,first,movement,journal,businessDelta:spec.business?1:null,cashDelta:1,journalDelta:1,receiptCount:1,changedIntentRejected:true,distinctRequestAccepted:true});
  }
  for(const spec of specs)await race(spec);

  // The command commits to SQL, then the connection's COMMIT response is lost.
  // Recovery is checked through a separate observer and status before any retry.
  async function loseCommit(spec:any){
    const input={...spec.input,requestId:key()},before=await snapshot(),original=pool.getConnection;const restores:Array<()=>void>=[];let committed=false,thread=0;
    pool.getConnection=async()=>{const cn=await original.call(pool),query=cn.query;cn.query=async function(...args:any[]){const text=String(args[0]?.sql??args[0]);const value=await query.apply(cn,args);if(!committed&&/^commit\s*$/i.test(text)){committed=true;thread=cn.threadId;throw Error(prefix('lost-after-COMMIT'))}return value};restores.push(()=>{cn.query=query});return cn};
    try{await assert.rejects(spec.run(input))}finally{pool.getConnection=original;restores.forEach(fn=>fn())}
    assert.ok(committed);const after=await snapshot();assert.equal(after.cash.length-before.cash.length,1);assert.equal(after.journals.length-before.journals.length,1);
    const status=await recover.status({kind:spec.kind,requestId:input.requestId});assert.equal(status.state,'committed');assert.deepEqual(await snapshot(),after);
    const dto=await spec.run(input);assert.deepEqual(await spec.run(input),dto);assert.deepEqual(await snapshot(),after);
    evidence.lostResponses.push({kind:spec.kind,thread,committed,status,dto,recoveryAddedCash:0,recoveryAddedJournals:0});
  }
  for(const spec of specs)await loseCommit(spec);

  // A journal failure occurs after the business/cash inserts; the SQL transaction
  // must roll back all of them and the reserved request identity.
  for(const spec of specs){
    const input={...spec.input,requestId:key()},before=await snapshot(),original=pool.getConnection,restores:Array<()=>void>=[];let injected=false;
    pool.getConnection=async()=>{const cn=await original.call(pool),query=cn.query;cn.query=async function(...args:any[]){if(!injected&&/^insert into `journal_entries`/i.test(String(args[0]?.sql??args[0]))){injected=true;throw Error(prefix('journal-fault'))}return query.apply(cn,args)};restores.push(()=>{cn.query=query});return cn};
    try{await assert.rejects(spec.run(input))}finally{pool.getConnection=original;restores.forEach(fn=>fn())}
    assert.ok(injected);assert.deepEqual(await snapshot(),before);
    assert.equal((await rows('SELECT id FROM xm_operation_receipts WHERE store_id=? AND operation_type=? AND request_id=?',[storeA,spec.kind,input.requestId])).length,0);
    await spec.run(input);const after=await snapshot();assert.equal(after.cash.length,before.cash.length+1);assert.equal(after.journals.length,before.journals.length+1);
    evidence.rollback.push({kind:spec.kind,failedAfterCash:true,allEffectsRolledBack:true,reservationRolledBack:true,retryCommittedOnce:true});
  }

  // Recovery is actor/store scoped, and must reauthorize the CURRENT role.
  const roleContext={...owner,user:{...owner.user,role:'user'}};
  const roleRecover=operationRouter.createCaller(roleContext);
  const roleCash=cashRegisterRouter.createCaller(roleContext),roleDebt=debtRouter.createCaller(roleContext),roleAcc=accountingRouter.createCaller(roleContext);
  const stable=await snapshot();
  for(const spec of specs){
    await assert.rejects(roleRecover.status({kind:spec.kind,requestId:spec.input.requestId}),{code:'FORBIDDEN'});
    await assert.rejects(roleRecover.fence({kind:spec.kind,requestId:spec.input.requestId}),{code:'FORBIDDEN'});
    const run=spec.kind==='debts.recordPayment'?(x:any)=>roleDebt.recordPayment(x):spec.kind==='accounting.expenses.create'?(x:any)=>roleAcc.expenses.create(x):spec.kind==='cashRegister.deposit'?(x:any)=>roleCash.deposit(x):(x:any)=>roleCash.withdraw(x);
    await assert.rejects(run(spec.input),{code:'FORBIDDEN'});
    evidence.roles.push({kind:spec.kind,demotedDeniedStatus:true,demotedDeniedFence:true,demotedDeniedReplay:true});
  }
  assert.deepEqual(await snapshot(),stable);
  await add(s.userPermissions,[{id:prefix('owner-perms'),userId:owner.user.userId,accountingManage:true,debtsManage:true}]);clearPermissionsCache(owner.user.userId);
  for(const spec of specs){
    assert.equal((await roleRecover.status({kind:spec.kind,requestId:spec.input.requestId})).state,'committed');
    const run=spec.kind==='debts.recordPayment'?(x:any)=>roleDebt.recordPayment(x):spec.kind==='accounting.expenses.create'?(x:any)=>roleAcc.expenses.create(x):spec.kind==='cashRegister.deposit'?(x:any)=>roleCash.deposit(x):(x:any)=>roleCash.withdraw(x);
    assert.deepEqual(await run(spec.input),await spec.run(spec.input));
  }
  assert.deepEqual(await snapshot(),stable);
  const otherActor={...owner,user:{...owner.user,userId:prefix('other-actor')}};
  const foreign=ctx(storeB);foreign.user.userId=owner.user.userId;
  for(const spec of specs){
    assert.deepEqual(await operationRouter.createCaller(otherActor).status({kind:spec.kind,requestId:spec.input.requestId}),{state:'unknown'});
    assert.deepEqual(await operationRouter.createCaller(foreign).status({kind:spec.kind,requestId:spec.input.requestId}),{state:'unknown'});
  }
  evidence.roleIsolation={sameActorRegranted:true,otherActorUnknown:true,foreignStoreUnknown:true,noFinancialWrites:true};
  // debtsManage alone cannot disclose or replay a payable receipt.
  const payable=await debts.create({customerName:prefix('creditor'),direction:'payable',currency:'USD',totalAmount:1.15});
  const payableInput={requestId:key(),debtId:payable.id,amount:1.15,paymentDate:date,paymentMethod:'transfer'};
  await debts.recordPayment(payableInput);
  const limited={...owner,user:{...owner.user,userId:prefix('limited'),role:'user'}};
  await add(s.userPermissions,[{id:prefix('limited-perms'),userId:limited.user.userId,debtsManage:true,accountingManage:false}]);clearPermissionsCache(limited.user.userId);
  // Bind another payable operation to the actor before their role is demoted.
  const limitedOwner={...limited,user:{...limited.user,role:'store_admin'}};
  const p2=await debts.create({customerName:prefix('creditor-2'),direction:'payable',currency:'USD',totalAmount:1.15});
  const p2input={...payableInput,debtId:p2.id,requestId:key()};
  await debtRouter.createCaller(limitedOwner).recordPayment(p2input);
  const payableSnapshot=await snapshot();
  await assert.rejects(operationRouter.createCaller(limited).status({kind:'debts.recordPayment',requestId:p2input.requestId}),{code:'FORBIDDEN'});
  await assert.rejects(debtRouter.createCaller(limited).recordPayment(p2input),{code:'FORBIDDEN'});assert.deepEqual(await snapshot(),payableSnapshot);
  evidence.roles.push({kind:'debts.recordPayment payable',debtsManageOnlyDeniedStatus:true,debtsManageOnlyDeniedReplay:true,noFinancialWrites:true});

  // USD legal cents, exact full collection and compensating reversal all execute
  // against the real DECIMAL debt/cash/journal columns, including their maxima.
  for(const amount of [1.15,1234567.89,9999999999.99]){
    const p=await directory.create({requestId:key(),scope:'debt',name:prefix('usd-'+amount)});
    const d=await debts.create({customerProfileId:p.id,customerName:prefix('usd-'+amount),currency:'USD',totalAmount:amount});
    const input={requestId:key(),debtId:d.id,customerProfileId:p.id,amount,paymentDate:date,paymentMethod:'cash'};
    const paid=await debts.recordPayment(input);assert.equal(paid.newStatus,'paid');
    const saved=await rows('SELECT total_amount,paid_amount,remaining_amount,status FROM debts WHERE store_id=? AND id=?',[storeA,d.id]);
    assert.equal(decimalStringToMinor(saved[0].paid_amount),decimalStringToMinor(String(amount)));assert.equal(saved[0].remaining_amount,'0.00');
    const receipt=await rows('SELECT amount FROM debt_payments WHERE debt_id=? AND id=?',[d.id,paid.id]);assert.equal(decimalStringToMinor(receipt[0].amount),decimalStringToMinor(String(amount)));
    const reversalInput={requestId:key(),debtId:d.id,paymentId:paid.id,customerProfileId:p.id,expectedPaidAmount:String(amount),expectedTotalAmount:String(amount),reason:prefix('usd documented reversal')};
    const reversal=await debts.correctPayment(reversalInput);assert.equal(reversal.newPaidAmount,'0.00');assert.equal(decimalStringToMinor(reversal.newRemainingAmount),decimalStringToMinor(String(amount)));
    const corrected=await snapshot();await debts.correctPayment(reversalInput);assert.deepEqual(await snapshot(),corrected);
    const amounts=await rows('SELECT amount FROM debt_payments WHERE debt_id=?',[d.id]);assert.equal(amounts.reduce((n:bigint,r:any)=>n+decimalStringToMinor(r.amount),0n),0n);
    const movements=await rows('SELECT direction,amount_iqd,amount_usd FROM cash_register_transactions WHERE store_id=? AND reference_type=? AND reference_id IN (?,?)',[storeA,'debt_payment',paid.id,reversal.reversalPaymentId]);
    assert.equal(movements.length,2);assert.ok(movements.every((r:any)=>r.amount_iqd===0));assert.equal(movements.reduce((n:bigint,r:any)=>n+(r.direction==='in'?1n:-1n)*decimalStringToMinor(r.amount_usd),0n),0n);
    assert.ok(movements.every((r:any)=>decimalStringToMinor(r.amount_usd)===decimalStringToMinor(String(amount))));
    const journals=await rows('SELECT entry_type,debit_amount_iqd,credit_amount_iqd,debit_amount_usd,credit_amount_usd FROM journal_entries WHERE store_id=? AND reference_type=? AND reference_id IN (?,?)',[storeA,'debt_payment',paid.id,reversal.reversalPaymentId]);
    assert.equal(journals.length,2);assert.ok(journals.every((r:any)=>r.debit_amount_iqd===0&&r.credit_amount_iqd===0));
    const original=journals.find((r:any)=>r.entry_type==='debt_collection'),compensating=journals.find((r:any)=>r.entry_type==='debt_collection_reversal');
    assert.ok(original&&compensating);assert.equal(decimalStringToMinor(original.debit_amount_usd),decimalStringToMinor(String(amount)));assert.equal(decimalStringToMinor(original.credit_amount_usd),0n);
    assert.equal(decimalStringToMinor(compensating.credit_amount_usd),decimalStringToMinor(String(amount)));assert.equal(decimalStringToMinor(compensating.debit_amount_usd),0n);
    const final=await rows('SELECT total_amount,paid_amount,remaining_amount,status FROM debts WHERE store_id=? AND id=?',[storeA,d.id]);
    assert.equal(final[0].paid_amount,'0.00');assert.equal(decimalStringToMinor(final[0].remaining_amount),decimalStringToMinor(String(amount)));assert.equal(final[0].status,'active');
    evidence.usd.push({amount,created:d.id,paid,reversal,final,journals,exactFullCollection:true,cashNet:'0.00',paymentNet:'0.00',journalNet:'0.00',reversalReplayAddsNothing:true});
  }
  const maximum=await debts.create({customerName:prefix('maximum debt'),direction:'payable',currency:'USD',totalAmount:999999999999.99});
  const exactMaximum=await rows('SELECT total_amount FROM debts WHERE store_id=? AND id=?',[storeA,maximum.id]);assert.equal(exactMaximum[0].total_amount,'999999999999.99');
  const precisionBefore=await snapshot();
  for(const amount of [1.005,NaN,Infinity,1000000000000]) await assert.rejects(debts.create({customerName:prefix('invalid'),direction:'payable',currency:'USD',totalAmount:amount}));
  for(const amount of [1.005,NaN,Infinity,10000000000]) await assert.rejects(debts.recordPayment({...payableInput,debtId:maximum.id,requestId:key(),amount}));
  await assert.rejects(debts.create({customerName:prefix('fractional IQD'),direction:'payable',currency:'IQD',totalAmount:1.15}),{code:'BAD_REQUEST'});
  assert.deepEqual(await snapshot(),precisionBefore);
  evidence.usdLimits={debtMaximumExact:'999999999999.99',journalMaximumCollectedAndReversed:'9999999999.99',subCentAndNonFiniteAndOverCapacityDenied:true,fractionalIQDDenied:true};

  const historical='2026-11-15';
  const hPayment=await debts.recordPayment({...paymentBase,requestId:key(),amount:1,paymentDate:historical});
  const hExpense=await acc.expenses.create({requestId:key(),category:'other',description:prefix('historical'),amountDinar:1,expenseDate:historical,paymentMethod:'cash'});
  for(const dto of [hPayment,hExpense]){
    assert.equal(dto.effectiveDate,historical);assert.equal(dto.settlementDate,date);assert.equal(dto.sessionId,opened.id);
    const j=await rows('SELECT entry_date FROM journal_entries WHERE store_id=? AND id=?',[storeA,dto.journalEntryId]);assert.equal(j[0].entry_date,historical);
  }
  const nonCash=await debts.recordPayment({...paymentBase,requestId:key(),amount:1,paymentDate:historical,paymentMethod:'transfer'});assert.equal(nonCash.settlementDate,null);assert.equal(nonCash.cashTransactionId,null);
  evidence.dates.push({historical,actualTillDay:date,hPayment,hExpense,nonCash,documentAndJournalUnchanged:true});

  // Replay must work after till/period close without re-posting; new identities
  // remain subject to the guards. The period is a lab fixture, not a live close.
  const active=await cash.activeSession();assert.ok(active);const close=await cash.closeSession({requestId:key(),closingBalanceIQD:active.expectedIQD,closingBalanceUSD:active.expectedUSD});
  assert.equal(close.differenceIQD,0);assert.equal(close.differenceUSD,0);evidence.closing=close;
  await add(s.accountingPeriods,[{id:prefix('closed-period'),storeId:storeA,periodStart:date,periodEnd:date,status:'closed'}]);
  const closed=await snapshot();
  for(const spec of specs){await spec.run(spec.input);assert.equal((await recover.status({kind:spec.kind,requestId:spec.input.requestId})).state,'committed');await assert.rejects(spec.run({...spec.input,requestId:key()}));}
  assert.deepEqual(await snapshot(),closed);evidence.replayAfterClose={tillAndPeriodClosed:true,allFourReplayed:true,newRequestsDenied:true,cashAndJournalUnchanged:true};
  const tombstone={kind:'cashRegister.deposit',requestId:key()};assert.equal((await recover.fence(tombstone)).state,'cancelled');await assert.rejects(cash.deposit({requestId:tombstone.requestId,amountIQD:1,description:prefix('late request')}),{code:'CONFLICT'});assert.deepEqual(await snapshot(),closed);
  evidence.fence={cancelled:true,delayedCommandDenied:true,noFinancialEffects:true};

  // Deterministic Baghdad-midnight transition with a real SQL till/transaction.
  // Only the clock is simulated; no business table is manually fabricated.
  const RealDate=Date;let instant=RealDate.parse(date+'T20:59:59.000Z');
  class ClockDate extends RealDate {constructor(...args:any[]){if(args.length)super(...args as [any]);else super(instant)}static now(){return instant}}
  (globalThis as any).Date=ClockDate;
  try{
    const bc=cashRegisterRouter.createCaller(ctx(storeB));await bc.openSession({requestId:key(),openingBalanceIQD:0});assert.equal(businessDate(),date);
    instant+=2000;const nextDate=businessDate();assert.notEqual(nextDate,date);
    await assert.rejects(bc.deposit({requestId:key(),amountIQD:1,description:prefix('stale midnight')}),{code:'PRECONDITION_FAILED'});
    assert.equal((await rows('SELECT id FROM cash_register_transactions WHERE store_id=?',[storeB])).length,0);
    await bc.closeSession({requestId:key(),closingBalanceIQD:0});await bc.openSession({requestId:key(),openingBalanceIQD:0});
    // Move the clock only during the awaited attribution query; source and till
    // had passed their initial checks. Cash guard must reject and roll back.
    const before=await rows('SELECT id FROM cash_register_transactions WHERE store_id=?',[storeB]),original=pool.getConnection,restores:Array<()=>void>=[];let crossed=false;
    pool.getConnection=async()=>{const cn=await original.call(pool),query=cn.query;cn.query=async function(...args:any[]){const text=String(args[0]?.sql??args[0]);const value=await query.apply(cn,args);if(!crossed&&/^select .* from `users`/i.test(text)){crossed=true;instant=RealDate.parse(nextDate+'T21:00:00.000Z')}return value};restores.push(()=>{cn.query=query});return cn};
    try{await assert.rejects(bc.withdraw({requestId:key(),amountIQD:1,description:prefix('cross midnight in flight')}),{code:'PRECONDITION_FAILED'})}finally{pool.getConnection=original;restores.forEach(fn=>fn())}
    assert.ok(crossed);assert.deepEqual(await rows('SELECT id FROM cash_register_transactions WHERE store_id=?',[storeB]),before);
    evidence.dates.push({midnight:{beforeDay:date,afterDay:nextDate,oldTillDenied:true,oldTillClosable:true,currentTillOpened:true,inFlightCrossed:true,inFlightRollback:true}});
  }finally{(globalThis as any).Date=RealDate}
  evidence.finalCounts={cash:closed.cash.length,journals:closed.journals.length,payments:closed.payments.length,expenses:closed.expenses.length};
  evidence.verified=true;return evidence;
}
