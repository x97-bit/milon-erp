import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
vi.mock("./db", async () => ({ db: {}, schema: await import("../drizzle/schema") }));
const { payrollCostSource } = await import("./hrPayrollCosts");
const { operatingCostsOutsideExpenses } = await import("./accountingFragments");
const { buildDailyMoneyReport, sourceKey, moneyCategoryFor, moneyTypeLabel } = await import("../shared/dailyMoney");
const dialect = new MySqlDialect();

describe("payroll report event source", () => {
  it("uses immutable dated events with tenant-scoped read-only legacy fallback exactly once", () => {
    const query = dialect.sqlToQuery(payrollCostSource("store-a","2026-11-01","2026-11-30"));
    expect(query.sql).toContain("UNION ALL");expect(query.sql).toContain("NOT EXISTS");
    expect(query.sql).toContain("`xm_hr_payroll_cost_events`.`payroll_id` = `hr_payroll`.`id`");
    expect(query.sql).toContain("`xm_hr_payroll_cost_events`.`store_id` = `hr_payroll`.`store_id`");
    expect(query.sql).toContain("COALESCE(`hr_payroll`.`net_salary`, 0) + COALESCE(`hr_payroll`.`advances_deducted`, 0)");
    expect(query.sql).toContain("`xm_hr_payroll_cost_events`.`amount` AS amount");
    expect(query.params.filter(x=>x==="store-a")).toHaveLength(2);
    expect(query.params).toContain("2026-11-01");expect(query.params).toContain("2026-11-30");
    expect(query.sql).not.toMatch(/\b(?:UPDATE|INSERT|DELETE)\b/);
  });
  it("aggregates gross-before-setoff cost separately from warranties, IQD and USD", async () => {
    let index=0;const sources:any[]=[];
    const executor = {select: () => {
      const n=index++;const chain:any={from:(source:any)=>{sources[n]=source;return chain;},where:()=>chain,
        groupBy:async()=>n===0?[{currency:"IQD",total:300000,count:1},{currency:"USD",total:310,count:1}]:[{resolution:"refunded",refunds:5000,count:1},{resolution:"replaced",cost:2000,count:1}]};return chain;
    }};
    const totals=await operatingCostsOutsideExpenses("store-a","2026-10-01","2026-10-31",executor as any);
    expect(totals).toEqual({payrollIQD:300000,payrollUSD:310,payrollCount:2,warrantyRefunds:5000,warrantyReplacementCost:2000,warrantyCount:2,totalIQD:307000});
    expect(dialect.sqlToQuery(sources[0]).sql).toContain("payroll_costs");
  });
  it("allows a dated negative reversal without erasing or zero-clamping expense", async () => {
    let index=0;
    const executor = {select:()=> {const n=index++;const chain:any={from:()=>chain,where:()=>chain,groupBy:async()=>n===0?[{currency:"IQD",total:-300000,count:-1}]:[]};return chain;}};
    expect(await operatingCostsOutsideExpenses("store-a","2026-11-01","2026-11-30",executor as any)).toMatchObject({payrollIQD:-300000,totalIQD:-300000,payrollCount:-1});
  });
});

const day="2026-10-26";
function input(extra:any) {return {date:day,today:day,generatedAt:day+"T09:00:00Z",storeName:"متجر اختبار",tillDay:[],journalDay:[],journalForTill:[],tillForJournal:[],sources:{},sessions:[],sessionTotals:[],names:{},deferred:[],truncated:{till:false,journal:false},...extra};}
function journal() {return {id:"journal-a",userId:"owner",employeeId:null,sequenceNumber:1,entryDate:day,entryType:"advance_disbursement",description:"صرف سلفة",debitAmountIQD:0,creditAmountIQD:100000,debitAmountUSD:0,creditAmountUSD:0,referenceType:"hr_advance",referenceId:"advance-a",relatedParty:null,createdAt:day+"T09:00:00Z"};}
describe("daily advance disbursement classification", () => {
  it("counts a linked cash disbursement once and never classifies it as salary expense", () => {
    const report=buildDailyMoneyReport(input({journalDay:[journal()],tillDay:[{id:"cash-a",sessionId:"session-a",userId:"owner",employeeId:null,transactionType:"advance_disbursement",direction:"out",amountIQD:100000,amountUSD:0,currency:"IQD",referenceType:"hr_advance",referenceId:"advance-a",description:"صرف سلفة",notes:null,createdAt:day+"T09:00:00Z"}],sources:{[sourceKey("hr_advance","advance-a")]:{method:"cash"}}}));
    expect(report.movements).toHaveLength(1);expect(report.totals.cash.outIQD).toBe(100000);expect(report.totals.all.outIQD).toBe(100000);
    expect(moneyCategoryFor("advance_disbursement")).not.toBe("payroll");expect(moneyCategoryFor("advance_disbursement")).not.toBe("expenses");
    expect(moneyTypeLabel("advance_disbursement")).toBe("صرف سلفة موظف");
  });
  it("includes bank-transfer disbursement as noncash, not till cash", () => {
    const report=buildDailyMoneyReport(input({journalDay:[journal()],sources:{[sourceKey("hr_advance","advance-a")]:{method:"bank_transfer",reference:"TRX-123"}}}));
    expect(report.movements).toHaveLength(1);expect(report.totals.nonCash.outIQD).toBe(100000);expect(report.totals.cash.outIQD).toBe(0);
  });
  it("preserves the administrative-approval warning without instructing a second withdrawal", () => {
    const report=buildDailyMoneyReport(input({deferred:[{id:"advance-a",kind:"employee_advance",amountIQD:100000,amountUSD:0}]}));
    const warning=report.checks.find((row:any)=>row.code==="employee_advance");
    expect(warning?.detail).toContain("لا يسجل خروج نقد");expect(warning?.detail).toContain("فلا تصرفها ثانية");expect(report.totals.all.outIQD).toBe(0);
  });
});
