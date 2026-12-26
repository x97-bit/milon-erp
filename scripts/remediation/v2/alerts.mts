import assert from 'node:assert/strict';

/** XM-02-03: actual scheduled handler + preferences caller; synthetic V2 lab only. */
export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any){
  const {notificationCheckHandler}=await import('../../../server/scheduledNotificationCheck.ts');
  const {notificationRouter}=await import('../../../server/notificationRouter.ts');
  const {addBusinessDays,businessDate,businessDayStartUtc,businessDayEndUtcExclusive}=await import('../../../shared/businessDate.ts');
  assert.equal(businessDate(),date,'Do not cross a business day during this probe');
  const apiA=notificationRouter.createCaller(ctx(storeA));
  const apiB=notificationRouter.createCaller(ctx(storeB));
  const id=(label:string)=>storeA+'-'+label;
  const checks:any[]=[];
  const dayStart=businessDayStartUtc(date),dayEnd=businessDayEndUtcExclusive(date);
  const notes=()=>rows('SELECT id,store_id,type,title,message,related_entity_id,priority,is_read,created_at FROM store_notifications WHERE store_id IN (?,?) ORDER BY store_id,type,related_entity_id,id',[storeA,storeB]);
  const todayNotes=(all:any[])=>all.filter(n=>n.created_at>=dayStart&&n.created_at<dayEnd);
  const entities=(all:any[],store:string,type:string)=>todayNotes(all).filter(n=>n.store_id===store&&n.type===type).map(n=>n.related_entity_id).sort();
  const snapshot=async()=>({
    inventory:await rows('SELECT * FROM inventory WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),
    debts:await rows('SELECT * FROM debts WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),
    installments:await rows('SELECT * FROM installments WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),
    cash:await rows('SELECT * FROM cash_register_transactions WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),
    journals:await rows('SELECT * FROM journal_entries WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),
    movements:await rows('SELECT * FROM inventory_movements WHERE store_id IN (?,?) ORDER BY id',[storeA,storeB]),
    debtPayments:await rows('SELECT p.* FROM debt_payments p JOIN debts d ON d.id=p.debt_id WHERE d.store_id IN (?,?) ORDER BY p.id',[storeA,storeB]),
    installmentPayments:await rows('SELECT p.* FROM installment_payments p JOIN installments i ON i.id=p.installment_id WHERE i.store_id IN (?,?) ORDER BY p.id',[storeA,storeB]),
  });
  async function check(){
    const res:any={statusCode:200,data:null,status(n:number){this.statusCode=n;return this},json(v:any){this.data=v;return this}};
    await notificationCheckHandler({} as any,res);
    assert.equal(res.statusCode,200,JSON.stringify(res.data));assert.equal(res.data.success,true);
    assert.equal(businessDate(),date,'Do not cross a business day during this probe');
    checks.push(res.data);return res.data;
  }
  const save=async(api:any,input:any)=>assert.deepEqual(await api.updatePreferences({requestId:key(),...input}),{success:true});
  const flags={installmentOverdue:true,debtOverdue:true,lowStock:false,warrantyExpiring:false,subscriptionExpiring:false,dailySummary:false,maintenanceReady:false,supportReply:false,hrNotifications:false};
  await save(apiA,{...flags,lowStockThreshold:5,installmentOverdueDays:7,debtOverdueDays:7});
  await save(apiB,{...flags,lowStockThreshold:0,installmentOverdueDays:1,debtOverdueDays:1});
  const preferences={A:await apiA.getPreferences(),B:await apiB.getPreferences()};
  assert.equal(preferences.A.debtOverdueDays,7);assert.equal(preferences.A.installmentOverdueDays,7);assert.equal(preferences.A.lowStockThreshold,5);
  assert.equal(preferences.B.debtOverdueDays,1);assert.equal(preferences.B.installmentOverdueDays,1);assert.equal(preferences.B.lowStockThreshold,0);
  for(const [store,label] of [[storeA,'A'],[storeB,'B']]){
    const base=[0,1,6,7,8].map(days=>({id:id(label+'-d'+days),storeId:store,customerName:'عميل اصطناعي '+label+' '+days,currency:'IQD',totalAmount:'1000.00',paidAmount:'0.00',remainingAmount:'1000.00',dueDate:addBusinessDays(date,-days),status:'active'}));
    await add(s.debts,[...base,
      {...base[4],id:id(label+'-paid'),paidAmount:'1000.00',remainingAmount:'0.00'},
      {...base[4],id:id(label+'-inactive'),status:'paid'},
      {...base[4],id:id(label+'-null'),dueDate:null},
      {...base[4],id:id(label+'-future'),dueDate:addBusinessDays(date,1)},
    ]);
    const installments=base.map(({id:debtId,totalAmount,dueDate,...rest}:any)=>({...rest,id:debtId+'-i',itemDescription:'عقد قسط اصطناعي',totalPrice:totalAmount,startDate:addBusinessDays(date,-30),nextPaymentDate:dueDate,monthlyPayment:'1000.00'}));
    await add(s.installments,[...installments,
      {...installments[4],id:id(label+'-paid-i'),paidAmount:'1000.00',remainingAmount:'0.00'},
      {...installments[4],id:id(label+'-inactive-i'),status:'cancelled'},
      {...installments[4],id:id(label+'-null-i'),nextPaymentDate:null},
      {...installments[4],id:id(label+'-future-i'),nextPaymentDate:addBusinessDays(date,1)},
    ]);
  }
  const stockA=[['general-below',4,0],['general-at',5,0],['general-above',6,0],['null-at',5,null],['product-below',2,3],['product-at',3,3],['product-above',4,3],['sold',0,0]];
  const stockB=[['zero-at',0,0],['zero-above',1,0],['null-zero',0,null],['product-at',1,1],['product-above',2,1],['sold',0,0]];
  for(const [store,label,items] of [[storeA,'A',stockA],[storeB,'B',stockB]] as any[]){
    await add(s.inventory,items.map(([name,quantity,minQuantity]:any)=>({id:id(label+'-stock-'+name),storeId:store,productType:'accessory',name:label+'-'+name,quantity,minQuantity,status:name==='sold'?'sold':'in_stock',purchaseCurrency:'IQD',purchasePriceDinar:100,totalCostDinar:100,purchaseDate:date})));
  }
  // A's same-day seed is in the 21:00-00:00 UTC portion of the Baghdad day.
  // B's previous-day seed is one second before midnight Baghdad and must not suppress today's alert.
  await add(s.storeNotifications,[
    {id:id('A-midnight-seed'),storeId:storeA,type:'debt_overdue',category:'finance',title:'بذرة اصطناعية داخل يوم بغداد',relatedEntityId:id('A-d7'),createdAt:new Date(dayStart.getTime()+1000)},
    {id:id('B-prior-seed'),storeId:storeB,type:'debt_overdue',category:'finance',title:'بذرة اصطناعية في اليوم السابق',relatedEntityId:id('B-d8'),createdAt:new Date(dayStart.getTime()-1000)},
  ]);
  const before=await snapshot();
  const initialSeeds=await notes();assert.equal(initialSeeds.length,2);

  // Start the two handler transactions on distinct connections before either can acquire the store lock.
  const getConnection=pool.getConnection,threads:number[]=[];
  let release!:()=>void;const gate=new Promise<void>(r=>release=r);
  const timer=setTimeout(release,8000);
  pool.getConnection=async()=>{
    const cn=await getConnection.call(pool);
    if(threads.length<2){threads.push(cn.threadId);if(threads.length===2)release();await gate;
      if(threads.length<2){cn.release();throw Error('Concurrent notification transactions did not overlap')}}
    return cn;
  };
  try{await Promise.all([check(),check()])}finally{pool.getConnection=getConnection;clearTimeout(timer)}
  assert.equal(new Set(threads).size,2);assert.ok(threads.every(x=>Number.isInteger(x)&&x>0));assert.ok(!threads.includes(conn.threadId));
  const first=await notes();
  assert.equal(first.length,13);assert.equal(todayNotes(first).length,12);
  for(const [store,label,expected] of [[storeA,'A',[7,8]],[storeB,'B',[1,6,7,8]]] as any[]){
    for(const [type,suffix] of [['debt_overdue',''],['installment_overdue','-i']]){
      assert.deepEqual(entities(first,store,type),expected.map((d:number)=>id(label+'-d'+d+suffix)).sort());
    }
  }
  assert.equal(first.filter((n:any)=>n.type==='low_stock').length,0,'Disabled low stock must not generate despite eligible stock');
  assert.equal(first.filter((n:any)=>n.related_entity_id===id('A-d7')).length,1,'Same Baghdad day deduplicates before UTC midnight');
  assert.equal(first.filter((n:any)=>n.related_entity_id===id('B-d8')).length,2,'Previous business day does not suppress new notification');
  assert.deepEqual(await snapshot(),before,'Alert checks must not post money or mutate inventory/contracts');
  await check();assert.deepEqual(await notes(),first,'Sequential replay must preserve notification identity/content/time');

  await save(apiA,{lowStock:true});await save(apiB,{lowStock:true});
  await check();const stock=await notes();assert.equal(stock.length,15);
  const lowA=stock.filter((n:any)=>n.store_id===storeA&&n.type==='low_stock');
  const lowB=stock.filter((n:any)=>n.store_id===storeB&&n.type==='low_stock');
  assert.equal(lowA.length,1);assert.equal(lowB.length,1);
  assert.equal(lowA[0].title,'تنبيه مخزون منخفض: 5 منتج');
  assert.deepEqual(lowA[0].message.split('، ').sort(),['A-general-below','A-general-at','A-null-at','A-product-below','A-product-at'].sort());
  assert.equal(lowA[0].priority,'normal');
  assert.equal(lowB[0].title,'تنبيه مخزون منخفض: 3 منتج');
  assert.deepEqual(lowB[0].message.split('، ').sort(),['B-zero-at','B-null-zero','B-product-at'].sort());assert.equal(lowB[0].priority,'high');
  await Promise.all([check(),check()]);assert.deepEqual(await notes(),stock,'Repeated enabled stock checks cannot create duplicates');
  assert.deepEqual(await snapshot(),before);

  // Save changed policies through the actual caller, then test fresh boundary records in the same day.
  await save(apiA,{installmentOverdueDays:0,debtOverdueDays:0});
  await save(apiB,{installmentOverdueDays:6,debtOverdueDays:6});
  for(const [store,label,days] of [[storeA,'A',[0,1]],[storeB,'B',[5,6,7]]] as any[]){
    const fresh=days.map((d:number)=>({id:id(label+'-fresh'+d),storeId:store,customerName:'عميل حدود جديد '+d,currency:'IQD',totalAmount:'2000.00',remainingAmount:'2000.00',dueDate:addBusinessDays(date,-d),status:'active'}));
    await add(s.debts,fresh);
    await add(s.installments,fresh.map(({id:debtId,totalAmount,dueDate,...rest}:any)=>({...rest,id:debtId+'-i',itemDescription:'حدود عقد جديد',totalPrice:totalAmount,startDate:addBusinessDays(date,-30),nextPaymentDate:dueDate})));
  }
  const changedBefore=await snapshot();
  await check();const changed=await notes();assert.equal(changed.length,25);
  assert.deepEqual(changed.filter((n:any)=>stock.some((old:any)=>old.id===n.id)),stock,'Changing a threshold must not rewrite existing alerts');
  for(const [type,suffix] of [['debt_overdue',''],['installment_overdue','-i']]){
    assert.deepEqual(entities(changed,storeA,type),[...['d1','d6','d7','d8','fresh1'].map(x=>id('A-'+x+suffix))].sort());
    assert.deepEqual(entities(changed,storeB,type),['d1','d6','d7','d8','fresh6','fresh7'].map(x=>id('B-'+x+suffix)).sort());
  }
  for(const n of changed.filter((n:any)=>!stock.some((old:any)=>old.id===n.id))){
    const d=Number(n.related_entity_id.match(/(?:d|fresh)(\d+)(?:-i)?$/)[1]);
    assert.ok(n.message.includes(`${d} يوم`),'Arabic overdue day count must reflect business dates');
  }
  assert.deepEqual(await snapshot(),changedBefore);await check();assert.deepEqual(await notes(),changed);

  await save(apiA,{installmentOverdue:false,debtOverdue:false,lowStock:false});
  await save(apiB,{installmentOverdue:false,debtOverdue:false,lowStock:false});
  for(const [store,label] of [[storeA,'A'],[storeB,'B']]){
    await add(s.debts,[{id:id(label+'-disabled'),storeId:store,customerName:'دين تعطيل اصطناعي',totalAmount:'1.00',remainingAmount:'1.00',dueDate:addBusinessDays(date,-8)}]);
    await add(s.installments,[{id:id(label+'-disabled-i'),storeId:store,customerName:'قسط تعطيل اصطناعي',itemDescription:'اختبار تعطيل',totalPrice:'1.00',remainingAmount:'1.00',startDate:addBusinessDays(date,-30),nextPaymentDate:addBusinessDays(date,-8)}]);
  }
  const disabledBefore=await snapshot();await check();assert.deepEqual(await notes(),changed);assert.deepEqual(await snapshot(),disabledBefore);
  const listedA=await apiA.list({limit:100}),listedB=await apiB.list({limit:100});
  assert.ok(listedA.every((n:any)=>n.storeId===storeA));assert.ok(listedB.every((n:any)=>n.storeId===storeB));
  assert.equal(listedA.length,11);assert.equal(listedB.length,14);
  const policyRows=await rows('SELECT store_id,COUNT(*) n FROM notification_preferences WHERE store_id IN (?,?) GROUP BY store_id ORDER BY store_id',[storeA,storeB]);
  assert.equal(policyRows.length,2);assert.ok(policyRows.every((r:any)=>Number(r.n)===1));
  console.log('PASS XM-02-03 actual MySQL: two stores; 0/1/6/7/8 days; stock precedence/null/zero; Baghdad bounds; concurrent and sequential dedup; unchanged money/stock');
  return {id:'XM-02-03',verified:true,method:'Actual tRPC preferences and scheduled handler; MySQL 8; independent SQL observer; no HTTP or mocks',date,preferences,thresholdChanges:{A:{days:0},B:{days:6}},threads,observer:conn.threadId,initialNewNotifications:11,initialTodayNotifications:12,lowStock:{A:lowA[0],B:lowB[0]},finalCounts:{A:listedA.length,B:listedB.length,total:changed.length},notifications:changed,checks:checks.length,assertions:['delay 0 never includes due-today; delay 1 starts at yesterday','delay 7 excludes 6/includes 7/8; delay 6 excludes 5/includes 6/7','positive product minimum overrides store; zero/null inherit; general zero means empty only','disabled types and paid/inactive/null/future contracts suppressed','Baghdad same-day seed before UTC midnight deduplicates; previous-day seed does not suppress','two distinct concurrent transaction connections plus sequential replay preserve IDs/content/timestamps','independent SQL observer verifies identical inventory, contracts, payments, cash, journals and stock movements','actual list caller isolates stores; exactly one preference row per store'],reconciliation:{cashBefore:before.cash.length,cashAfter:disabledBefore.cash.length,journalBefore:before.journals.length,journalAfter:disabledBefore.journals.length,stockMovementBefore:before.movements.length,stockMovementAfter:disabledBefore.movements.length,businessWritesByGenerator:0},limitations:['No external Heartbeat/cron scheduling or native/browser interaction was invoked. Existing targeted UI tests use jsdom, not a real browser.','The runner reuses only its marked isolated synthetic laboratory; fresh store identifiers are unique per invocation. The actual global handler also checks earlier synthetic active stores; all evidence/count assertions are scoped to this run.','Baghdad boundary proof uses real timestamp fixtures around this business-day boundary, not a live clock rollover.']};
}
