import assert from 'node:assert/strict';

export default async function run({s,ctx,storeA,storeB,conn,pool,add,rows,date,key}:any){
  const { hrRouter } = await import('../../../server/hrRouter.ts');
  const { accountingRouter } = await import('../../../server/accountingRouter.ts');
  const { cashRegisterRouter } = await import('../../../server/cashRegisterRouter.ts');
  const { operatingCostsOutsideExpenses } = await import('../../../server/accountingFragments.ts');
  const { loadDailyMoneyReport } = await import('../../../server/dailyMoneyReport.ts');
  const { buildHRPayrollAttendancePdfDocument, buildHRPayrollAttendancePdfHtml, downloadHRPayrollAttendanceExcel } = await import('../../../client/src/utils/hrPayrollAttendanceReportExports.ts');
  const { default: ExcelJS } = await import('exceljs');
  const { spawnSync } = await import('node:child_process');
  const RealDate=Date;
  const setDay=(day:string)=>{
    const instant=new RealDate(day+'T12:00:00Z').getTime();
    globalThis.Date=class extends RealDate{constructor(...args:any[]){if(args.length)super(...args as [any]);else super(instant)}static now(){return instant}} as DateConstructor;
  };
  const current = new RealDate(date+'T12:00:00Z');
  const periods=[2,1,0].map(offset=>{const d=new RealDate(Date.UTC(current.getUTCFullYear(),current.getUTCMonth()-offset,1));const year=d.getUTCFullYear(),month=d.getUTCMonth()+1;return {year,month,day:`${year}-${String(month).padStart(2,'0')}-24`,from:`${year}-${String(month).padStart(2,'0')}-01`,to:new RealDate(Date.UTC(year,month,0)).toISOString().slice(0,10)}});
  const hr=hrRouter.createCaller(ctx(storeA)),acc=accountingRouter.createCaller(ctx(storeA));
  const id=()=>`${storeA}-${key()}`;
  const evidence:any={periods,calls:[],financial:[],exports:[],funding:{},race:{},inventory:'لا توجد حركات مخزون في دورة الرواتب والسلف'};
  const call=async(name:string,fn:()=>Promise<any>)=>{const r=await fn();evidence.calls.push(name);console.log('PAYROLL',name);return r};
  const request=()=>key();
  const generation=async(p:any)=>call('generate '+p.from,()=>hr.payroll.generate({year:p.year,month:p.month,requestId:request()}));
  const list=async(p:any)=>hr.payroll.list({year:p.year,month:p.month});
  const totals=async(p:any,expected:number)=>{
    const costs=await operatingCostsOutsideExpenses(storeA,p.from,p.to);
    const pnl=await acc.profitAndLoss({dateFrom:p.from,dateTo:p.to});
    assert.equal(costs.payrollIQD,expected);assert.equal(pnl.operatingCosts.payroll,expected);assert.equal(pnl.netProfit,-expected);
    evidence.financial.push({period:p.from,costs,pnlNet:pnl.netProfit});return costs;
  };
  const exportsFor=async(p:any)=>{
    const report=await hr.payroll.attendanceReport({year:p.year,month:p.month});
    const stored=await list(p);
    for(const employee of report.employees){const raw=stored.find((r:any)=>r.employeeId===employee.id);assert.ok(raw);assert.equal(employee.payroll!.net,raw.netSalary);assert.equal(employee.payroll!.advances,raw.advancesDeducted)}
    const html=buildHRPayrollAttendancePdfHtml(report,null);assert.match(html,/الاستحقاق قبل السلف/);assert.match(html,/استرداد السلفة لا يخفض تكلفة الراتب/);
    const pdf=await buildHRPayrollAttendancePdfDocument(report,null);const pdfBytes=Buffer.from(pdf.output('arraybuffer'));assert.equal(pdfBytes.subarray(0,4).toString(),'%PDF');assert.ok(pdfBytes.length>20000);
    const pdfText=spawnSync('pdftotext',['-layout','-','-'],{input:pdfBytes,encoding:'utf8'});assert.equal(pdfText.status,0);
    for(const employee of report.employees)for(const value of [employee.payroll!.net,employee.payroll!.advances,employee.payroll!.net+employee.payroll!.advances])assert.ok(pdfText.stdout.includes(value.toLocaleString('en-US')),'PDF amount missing');
    let blob:Blob|undefined;const oldDocument=globalThis.document,oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;
    globalThis.document={createElement:(tag:string)=>{assert.equal(tag,'a');return {href:'',download:'',click(){}}}} as any;
    URL.createObjectURL=(b:Blob)=>{blob=b;return 'blob:synthetic-payroll'};URL.revokeObjectURL=()=>{};
    try{await downloadHRPayrollAttendanceExcel(report)}finally{globalThis.document=oldDocument;URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke}
    assert.ok(blob);const wb=new ExcelJS.Workbook();await wb.xlsx.load(Buffer.from(await blob.arrayBuffer()));
    const excel:any[]=[];for(let i=0;i<report.employees.length;i++){
      const employee=report.employees[i],sheet=wb.worksheets[i+1];const values:any={};sheet.eachRow((r:any)=>{if(typeof r.getCell(1).value==='string')values[r.getCell(1).value]=r.getCell(2).value});
      assert.equal(values['الاستحقاق قبل السلف'],employee.payroll!.net+employee.payroll!.advances);assert.equal(values['الصافي المخزن'],employee.payroll!.net);assert.equal(values['السلف'],employee.payroll!.advances);
      excel.push({employee:employee.id,compensation:values['الاستحقاق قبل السلف'],net:values['الصافي المخزن'],recovery:values['السلف']});
    }
    evidence.exports.push({period:p.from,pdfBytes:pdfBytes.length,pdfPages:pdf.getNumberOfPages(),htmlCompensation:true,excel});
  };
  try{
    setDay(periods[0].day);
    const employee=await call('employee with advances',()=>hr.employees.create({name:storeA+' عامل سلف',hireDate:periods[0].from,baseSalary:400000}));
    const manual=await call('manual salary employee',()=>hr.employees.create({name:storeA+' راتب يدوي',hireDate:periods[0].from,baseSalary:300000}));
    const ordinary=await hr.advances.create({employeeId:employee.id,amount:300000,requestDate:periods[0].from,requestId:request()});await hr.advances.approve({id:ordinary.id});
    const unfunded=await hr.advances.create({employeeId:employee.id,amount:100000,requestDate:periods[0].from,requestId:request()});await hr.advances.approve({id:unfunded.id});
    const bankInput={id:ordinary.id,paymentMethod:'bank_transfer' as const,reference:storeA+'-BANK-FUND',requestId:request()};
    const bank=await call('fund bank advance',()=>hr.advances.disburse(bankInput));assert.deepEqual(await hr.advances.disburse(bankInput),bank);assert.equal(bank.cashTransactionId,null);
    const legacy=id();await add(s.hrAdvances,[{id:legacy,storeId:storeA,employeeId:employee.id,amount:200000,currency:'IQD',requestDate:periods[0].from,status:'approved',numberOfInstallments:1,totalPaid:50000,remainingAmount:150000}]);
    await call('document legacy opening',()=>hr.advances.documentOpening({id:legacy,effectiveDate:periods[0].from,reference:storeA+'-legacy-voucher-documented',requestId:request()}));
    await generation(periods[0]);let first=await list(periods[0]);const p=first.find((r:any)=>r.employeeId===employee.id),m=first.find((r:any)=>r.employeeId===manual.id);assert.ok(p&&m);
    assert.equal(p.advancesDeducted,400000);assert.equal(p.netSalary,0);
    await call('modify salary and release partial recovery',()=>hr.payroll.update({id:p.id,deductions:150000,requestId:request()}));
    await call('manual salary bonuses and deduction',()=>hr.payroll.update({id:m.id,bonuses:20000,deductions:10000,notes:storeA+' تعديل يدوي موثق',requestId:request()}));
    first=await list(periods[0]);assert.equal(first.find((r:any)=>r.id===p.id).advancesDeducted,250000);assert.equal(first.find((r:any)=>r.id===m.id).netSalary,310000);
    const audits=await rows('SELECT resource_id,details FROM audit_log WHERE store_id=? AND action=?',[storeA,'hr_payroll_manual_adjustment']);assert.equal(audits.length,2);
    const adjustment=JSON.parse(audits.find((r:any)=>r.resource_id===p.id).details);assert.equal(adjustment.before.advancesDeducted,400000);assert.equal(adjustment.after.advancesDeducted,250000);evidence.manualAudits=audits;
    const balances=await rows('SELECT id,total_paid,remaining_amount FROM hr_advances WHERE store_id=? ORDER BY id',[storeA]);
    assert.equal(balances.find((r:any)=>r.id===unfunded.id).total_paid,0);assert.equal(balances.reduce((sum:number,r:any)=>sum+Number(r.remaining_amount),0),300000);
    await hr.payroll.confirm({year:periods[0].year,month:periods[0].month});const pay1={ids:[p.id,m.id],paymentMethod:'bank_transfer' as const,paymentReference:storeA+'-BANK-ORIGINAL',requestId:request()};
    await call('pay first period including zero net recovery',()=>hr.payroll.markPaid(pay1));assert.deepEqual(await hr.payroll.markPaid(pay1),{success:true,count:2});
    await totals(periods[0],560000);await exportsFor(periods[0]);
    const dailyBefore=await loadDailyMoneyReport({storeId:storeA,date:periods[0].day,storeName:storeA});assert.equal(dailyBefore.totals.cash.outIQD,0);assert.equal(dailyBefore.totals.nonCash.outIQD,610000);
    await add(s.accountingPeriods,[{id:id(),storeId:storeA,periodStart:periods[0].from,periodEnd:periods[0].to,status:'closed',closingNotes:storeA+' فترة أصلية مقفلة'}]);
    setDay(periods[1].day);await generation(periods[1]);const second=await list(periods[1]);assert.equal(second.find((r:any)=>r.employeeId===employee.id).advancesDeducted,200000);
    await hr.payroll.confirm({year:periods[1].year,month:periods[1].month});await hr.payroll.markPaid({ids:second.map((r:any)=>r.id),paymentMethod:'bank_transfer',paymentReference:storeA+'-BANK-P2',requestId:request()});
    const reverse1={id:p.id,reason:storeA+' تصحيح صرف لاحق',requestId:request()};const reversed=await call('reverse in second period while original closed',()=>hr.payroll.voidPayment(reverse1));assert.deepEqual(await hr.payroll.voidPayment(reverse1),reversed);
    await hr.payroll.voidPayment({id:m.id,reason:storeA+' تصحيح الحوالة اليدوية',requestId:request()});
    await totals(periods[0],560000);await totals(periods[1],140000);await exportsFor(periods[1]);
    const dailyAfterReverse=await loadDailyMoneyReport({storeId:storeA,date:periods[0].day,storeName:storeA});assert.deepEqual(dailyAfterReverse.totals,dailyBefore.totals);assert.ok(dailyAfterReverse.movements.filter((r:any)=>r.type==='payroll_payment').every((r:any)=>r.reference===pay1.paymentReference&&r.method==='bank_transfer'));
    setDay(periods[2].day);await generation(periods[2]);const third=await list(periods[2]);assert.equal(third.find((r:any)=>r.employeeId===employee.id).advancesDeducted,0);
    await hr.payroll.confirm({year:periods[2].year,month:periods[2].month});await hr.payroll.markPaid({ids:third.map((r:any)=>r.id),paymentMethod:'bank_transfer',paymentReference:storeA+'-BANK-P3',requestId:request()});
    const cash=cashRegisterRouter.createCaller(ctx(storeA));await cash.openSession({requestId:request(),openingBalanceIQD:1000000});
    await call('re-pay historical salary with different cash method',()=>hr.payroll.markPaid({ids:[p.id,m.id],paymentMethod:'cash',requestId:request()}));
    await totals(periods[0],560000);await totals(periods[1],140000);await totals(periods[2],1260000);await exportsFor(periods[0]);await exportsFor(periods[2]);
    const originalAfterRepay=await loadDailyMoneyReport({storeId:storeA,date:periods[0].day,storeName:storeA});assert.deepEqual(originalAfterRepay.totals,dailyBefore.totals);assert.ok(originalAfterRepay.movements.filter((r:any)=>r.type==='payroll_payment').every((r:any)=>r.method==='bank_transfer'&&r.reference===pay1.paymentReference));
    const dailyNow=await loadDailyMoneyReport({storeId:storeA,date:periods[2].day,storeName:storeA});assert.equal(dailyNow.totals.cash.outIQD,310000);assert.equal(dailyNow.totals.nonCash.outIQD,700000);
    const principal=await rows('SELECT id,amount,total_paid,remaining_amount,status FROM hr_advances WHERE store_id=?',[storeA]);assert.equal(principal.find((r:any)=>r.id===ordinary.id).remaining_amount,0);assert.equal(principal.find((r:any)=>r.id===legacy).remaining_amount,0);assert.equal(principal.find((r:any)=>r.id===unfunded.id).remaining_amount,100000);
    assert.equal((await rows('SELECT COUNT(*) n FROM cash_register_transactions WHERE store_id=? AND reference_type=?',[storeA,'payroll']))[0].n,1);
    const events=await rows('SELECT kind,effective_date,amount,advances_deducted,journal_entry_id FROM xm_hr_payroll_cost_events WHERE store_id=? ORDER BY effective_date,kind',[storeA]);assert.equal(events.length,10);
    evidence.funding={ordinary,legacy,unfunded,principal,events,dailyOriginal:dailyBefore.totals,dailyAfterRepay:originalAfterRepay.totals,dailyCurrent:dailyNow.totals};
    await assert.rejects(hrRouter.createCaller(ctx(storeB)).payroll.markPaid({ids:[m.id]}));await assert.rejects(hrRouter.createCaller(ctx(storeB)).advances.disburse({id:ordinary.id,paymentMethod:'bank_transfer',reference:storeA+' cross-store denied'}));
    // A genuine cash disbursement and reversal/generation overlap use separate connections.
    const b=hrRouter.createCaller(ctx(storeB)),bCash=cashRegisterRouter.createCaller(ctx(storeB));
    const raceEmp=await b.employees.create({name:storeA+' race employee',hireDate:periods[2].from,baseSalary:100000});
    await bCash.openSession({requestId:request(),openingBalanceIQD:300000});const advance=await b.advances.create({employeeId:raceEmp.id,amount:100000,requestDate:periods[2].day,requestId:request()});await b.advances.approve({id:advance.id});
    const cashFunding={id:advance.id,paymentMethod:'cash' as const,reference:storeA+' CASH-EVIDENCE',requestId:request()};const funded=await b.advances.disburse(cashFunding);assert.ok(funded.cashTransactionId);assert.deepEqual(await b.advances.disburse(cashFunding),funded);
    await assert.rejects(b.advances.disburse({...cashFunding,requestId:request()}));
    const originalGet=pool.getConnection,threads:number[]=[];let release!:()=>void;const gate=new Promise<void>(r=>release=r);const timer=setTimeout(release,5000);
    pool.getConnection=async()=>{const c=await originalGet.call(pool);if(threads.length<2){threads.push(c.threadId);if(threads.length===2)release();await gate;if(threads.length<2){c.release();throw Error('No genuine connection overlap')}}return c};
    let outcomes:any[];try{outcomes=await Promise.allSettled([b.advances.voidDisbursement({id:advance.id,reason:storeA+' returned cash before recovery',requestId:request()}),b.payroll.generate({year:periods[2].year,month:periods[2].month,requestId:request()})])}finally{pool.getConnection=originalGet;clearTimeout(timer)}
    assert.equal(new Set(threads).size,2);assert.equal(outcomes[1].status,'fulfilled');const racePayroll=(await b.payroll.list({year:periods[2].year,month:periods[2].month}))[0];
    const fundingRows=await rows('SELECT reversed_at,reversal_id FROM xm_hr_advance_funding WHERE store_id=? AND advance_id=?',[storeB,advance.id]);
    if(outcomes[0].status==='fulfilled'){assert.ok(fundingRows[0].reversed_at);assert.equal(racePayroll.advancesDeducted,0)}else{assert.equal(fundingRows[0].reversed_at,null);assert.equal(racePayroll.advancesDeducted,100000);assert.equal(outcomes[0].reason.code,'PRECONDITION_FAILED')}
    const raceReport=await loadDailyMoneyReport({storeId:storeB,date:periods[2].day,storeName:storeB});assert.equal(raceReport.totals.cash.outIQD,100000);assert.equal(raceReport.totals.cash.inIQD,outcomes[0].status==='fulfilled'?100000:0);
    evidence.race={threads,outcomes:outcomes.map(r=>r.status==='fulfilled'?{status:r.status}:{status:r.status,code:r.reason.code}),payrollRecovery:racePayroll.advancesDeducted,funding:fundingRows,daily:raceReport.totals};
    assert.equal((await rows('SELECT COUNT(*) n FROM inventory_movements WHERE store_id IN (?,?)',[storeA,storeB]))[0].n,0);
    evidence.verified=true;return evidence;
  }finally{globalThis.Date=RealDate}
}
