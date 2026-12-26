import assert from 'node:assert/strict';
export default async function run({ctx,storeA,conn,pool,rows,date,key}:any){
  const {accountingRouter}=await import('../../../server/accountingRouter.ts');
  const {cashRegisterRouter}=await import('../../../server/cashRegisterRouter.ts');
  const expenses=accountingRouter.createCaller(ctx(storeA)).expenses;
  await cashRegisterRouter.createCaller(ctx(storeA)).openSession({requestId:key(),openingBalanceIQD:75000});
  const stats=async()=>Object.fromEntries(await Promise.all(['expenses','cash_register_transactions','journal_entries','xm_operation_receipts'].map(async table=>[table,Number((await rows(`SELECT count(*) n FROM ${table} WHERE store_id=?`,[storeA]))[0].n)])));
  const events=[];
  for(const when of ['before','after']){
    const before=await stats();
    const input={requestId:key(),category:'other' as const,description:'Synthetic interruption check',amountDinar:3150,expenseDate:date,paymentMethod:'cash' as const};
    const acquire=pool.getConnection;let victim=0,inserted=false,closed=false,seenCommit=false;
    pool.getConnection=async()=>{
      const c=await acquire.call(pool);const query=c.query;
      c.query=async function(...args:any[]){
        const text=String(args[0]?.sql??args[0]).trim();
        if(/^insert into `expenses`/i.test(text)){victim=c.threadId;inserted=true;}
        if(victim===c.threadId && /^commit\b/i.test(text)){
          seenCommit=true;
          if(when==='after')await query.apply(c,args);
          c.connection.stream.destroy();c.destroy();closed=c.connection.stream.destroyed;
          throw Error('synthetic transport closed '+when+' COMMIT');
        }
        return query.apply(c,args);
      };
      return c;
    };
    try{await assert.rejects(expenses.create(input))}finally{pool.getConnection=acquire;}
    assert.ok(inserted&&closed&&seenCommit,'expected interruption at actual transaction commit');assert.notEqual(victim,conn.threadId);
    for(let i=0;i<40;i++){
      const found=await rows('SELECT ID FROM information_schema.processlist WHERE ID=?',[victim]);
      if(!found.length)break;await new Promise(r=>setTimeout(r,25));
    }
    assert.equal((await rows('SELECT ID FROM information_schema.processlist WHERE ID=?',[victim])).length,0);
    const after=await stats();
    for(const table of Object.keys(before))assert.equal(after[table]-before[table],when==='before'?0:1,table);
    const proof=await rows('SELECT request_id FROM xm_operation_receipts WHERE store_id=? AND request_id=?',[storeA,input.requestId]);
    assert.equal(proof.length,when==='after'?1:0);
    if(when==='after'){
      const original=await rows('SELECT id, amount_dinar amount FROM expenses WHERE store_id=?',[storeA]);
      assert.equal(original.length,1);assert.equal(Number(original[0].amount),3150);
      const recovered=await expenses.create(input);assert.equal(recovered.id,original[0].id);assert.deepEqual(await stats(),after);
    }
    events.push({when,victim,observer:conn.threadId,closed,before,after,verified:true});
  }
  return events;
}
