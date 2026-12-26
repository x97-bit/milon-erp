import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

type Predicate = {
  type: string;
  field?: string;
  value?: unknown;
  values?: unknown[];
  conditions?: Predicate[];
};
type Row = Record<string, any>;

const mocks = vi.hoisted(() => ({
  data: {} as Record<string, Row[]>,
  inserted: [] as { table: string; values: unknown }[],
  updated: [] as { table: string; values: Row }[],
  locks: [] as { table: string; mode: string }[],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
  failTable: "", closed: false, cashOpen: true, cash: vi.fn(), journal: vi.fn(),
  syncPayrollAttendance: vi.fn(async () => ({
    employees: 1,
    written: 1,
    removed: 0,
  })),
  getAttendanceSettings: vi.fn(async () => ({ trackingStartDate: null })),
  computeEmployeeRange: vi.fn(async () => ({ days: [], leaveDays: new Map() })),
}));

const table = (name: string, fields: string[]) =>
  Object.assign(
    Object.fromEntries(fields.map(field => [field, `${name}.${field}`])),
    { __tableName: name }
  );
const tableName = (target: { __tableName?: string } | string) =>
  typeof target === "string" ? target : target.__tableName || "";
const columnName = (field: string) => field.split(".").at(-1)!;

function matches(row: Row, predicate?: Predicate): boolean {
  if (!predicate) return true;
  if (predicate.type === "or") return (predicate.conditions || []).some(c => matches(row, c));
  if (predicate.type === "and")
    return (predicate.conditions || []).every(condition =>
      matches(row, condition)
    );
  const value = row[columnName(predicate.field || "")];
  if (predicate.type === "eq") return value === predicate.value;
  if (predicate.type === "in") return (predicate.values || []).includes(value);
  if (predicate.type === "gte") return String(value) >= String(predicate.value);
  if (predicate.type === "lte") return String(value) <= String(predicate.value);
  if (predicate.type === "lt") return String(value) < String(predicate.value);
  if (predicate.type === "isNull") return value === null || value === undefined;
  return true;
}

function selectChain(selection?: Record<string, unknown>): any {
  const result: any = {};
  let source = "";
  let predicate: Predicate | undefined;
  const resolve = () => {
    const rows = (mocks.data[source] || []).filter(row =>
      matches(row, predicate)
    );
    if (
      selection &&
      Object.values(selection).some((value: any) => value?.type === "count")
    )
      return [{ count: rows.length }];
    if (!selection) return rows.map(row => ({ ...row }));
    return rows.map(row =>
      Object.fromEntries(
        Object.entries(selection).map(([key, column]) => [
          key,
          row[columnName(String(column))],
        ])
      )
    );
  };
  result.from = vi.fn((target: { __tableName?: string } | string) => {
    source = tableName(target);
    return result;
  });
  result.where = vi.fn((next: Predicate) => {
    predicate = next;
    return result;
  });
  result.orderBy = vi.fn(() => result);
  result.groupBy = vi.fn(() => result);
  result.limit = vi.fn((limit: number) => {
    const limited: any = { ...result };
    limited.then = (
      ok: (value: unknown) => unknown,
      fail?: (reason: unknown) => unknown
    ) => Promise.resolve(resolve().slice(0, limit)).then(ok, fail);
    limited.for = result.for;
    return limited;
  });
  result.for = vi.fn((mode: string) => {
    mocks.locks.push({ table: source, mode });
    return result;
  });
  result.then = (
    ok: (value: unknown) => unknown,
    fail?: (reason: unknown) => unknown
  ) => Promise.resolve(resolve()).then(ok, fail);
  return result;
}

vi.mock("./db", () => {
  const schema = {
    settings: table("settings", ["id", "storeId", "key", "value"]),
    attendancePunches: table("punches", ["id","storeId","employeeId","workDate","kind","status","serverTime"]),
    attendanceCheckoutCorrections: table("corrections", ["id","storeId","employeeId","workDate","acceptedLastInPunchId","approvedCheckoutAt","reason","approvedByUserId","approvedAt"]),
    stores: table("stores", ["id", "name"]),
    hrEmployees: table("employees", [
      "id",
      "storeId",
      "status",
      "isArchived",
      "baseSalary",
      "salaryCurrency",
      "shiftId",
    ]),
    hrPayroll: table("payroll", [
      "id",
      "storeId",
      "employeeId",
      "month",
      "year",
      "baseSalary",
      "overtimePay",
      "bonuses",
      "deductions",
      "advancesDeducted",
      "netSalary",
      "currency",
      "status",
      "bonusNotes",
      "deductionNotes",
      "notes",
      "calculationSnapshot",
      "updatedAt",
    ]),
    hrShifts: table("shifts", [
      "id",
      "storeId",
      "officialHours",
      "absentDeductionDays",
      "lateDeductionPerMinute",
      "earlyLeaveDeductionPerMinute",
      "overtimePricePerHour",
    ]),
    hrShiftDays: table("shiftDays", [
      "id",
      "shiftId",
      "dayOfWeek",
      "customOfficialHours",
    ]),
    hrHolidays: table("holidays", [
      "id",
      "storeId",
      "date",
      "isRecurring",
      "recurringMonthDay",
    ]),
    hrAttendance: table("attendance", [
      "id",
      "storeId",
      "employeeId",
      "date",
      "status",
      "lateMinutes",
      "earlyLeaveMinutes",
      "overtimeHours",
      "source",
    ]),
    hrRewardsPenalties: table("rewardsPenalties", [
      "id",
      "storeId",
      "employeeId",
      "date",
      "type",
      "amount",
      "payrollId",
    ]),
    hrAdvances: table("advances", [
      "id",
      "storeId",
      "employeeId",
      "status",
      "numberOfInstallments",
      "amount",
      "currency",
      "totalPaid",
      "remainingAmount",
      "deductedFromPayrollId",
      "updatedAt",
    ]),
    hrAdvanceInstallments: table("advanceInstallments", [
      "id",
      "advanceId",
      "dueDate",
      "isPaid",
      "amount",
      "payrollId",
      "paidDate",
    ]),
    hrNotifications: table("notifications", ["id", "storeId"]),
    hrDepartments: table("departments", [
      "id",
      "storeId",
      "isArchived",
      "name",
    ]),
    hrLeaveTypes: table("leaveTypes", ["id", "storeId"]),
    hrLeaveApplications: table("leaveApplications", ["id", "storeId"]),
    hrLeaveBalances: table("leaveBalances", ["id", "storeId"]),
    users: table("users", ["id", "storeId"]),
    sales: table("sales", ["id", "storeId"]),
    externalMaintenance: table("externalMaintenance", ["id", "storeId"]),
    maintenance: table("maintenance", ["id", "storeId"]),
    cashRegisterTransactions: table("cashRegisterTransactions", [
      "id",
      "storeId",
    ]),
    journalEntries: table("journalEntries", ["id", "storeId"]),
    financialReversals: table("financialReversals", ["id", "storeId"]),
    auditLog: table("auditLog", [
      "id",
      "storeId",
      "userId",
      "action",
      "resource",
      "resourceId",
      "details",
    ]),
    subscriptions: table("subscriptions", ["storeId"]),
  };
  return {
    db: {
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
      transaction: mocks.transaction,
    },
    schema,
    queryCache: {
      get: vi.fn(async () => undefined),
      set: vi.fn(async () => undefined),
    },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
  };
});

vi.mock("drizzle-orm", () => ({
  isNull: vi.fn((field: string): Predicate => ({ type: "isNull", field })),
  eq: vi.fn((field: string, value: unknown): Predicate => ({
    type: "eq",
    field,
    value,
  })),
  and: vi.fn((...conditions: Predicate[]): Predicate => ({
    type: "and",
    conditions: conditions.filter(Boolean),
  })),
  inArray: vi.fn((field: string, values: unknown[]): Predicate => ({
    type: "in",
    field,
    values,
  })),
  gte: vi.fn((field: string, value: unknown): Predicate => ({
    type: "gte",
    field,
    value,
  })),
  lte: vi.fn((field: string, value: unknown): Predicate => ({
    type: "lte",
    field,
    value,
  })),
  lt: vi.fn((field: string, value: unknown): Predicate => ({
    type: "lt",
    field,
    value,
  })),
  or: vi.fn((...conditions: Predicate[]): Predicate => ({
    type: "or",
    conditions,
  })),
  desc: vi.fn(),
  count: vi.fn(() => ({ type: "count" })),
  sql: vi.fn(
    (strings: TemplateStringsArray, ...values: unknown[]): Predicate =>
      strings.join("?").includes("IS NULL")
        ? { type: "isNull", field: String(values[0]) }
        : { type: "sql" }
  ),
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission:
    (...permissions: string[]) =>
    async ({ ctx, next }: any) => {
      const manager = ["admin", "root", "store_admin"].includes(ctx.user.role);
      if (
        !manager &&
        !permissions.every(permission =>
          (ctx.user.permissions || []).includes(permission)
        )
      ) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      return next();
    },
}));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal }));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: vi.fn(async () => { if (mocks.closed) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "الفترة مقفلة" }); }),
  parseCanonicalBusinessDate: (v: string) => v,
}));
vi.mock("./attendance/service", () => ({
  syncPayrollAttendance: mocks.syncPayrollAttendance,
  syncStoreAttendance: vi.fn(),
  getAttendanceSettings: mocks.getAttendanceSettings,
  computeEmployeeRange: mocks.computeEmployeeRange,
  isValidAttendanceDate: vi.fn(),
  todayInBaghdad: vi.fn(() => "2026-10-26"),
}));

vi.mock("../drizzle/rem24hr", () => ({
  hrAdvanceFunding: table("funding", ["id","storeId","advanceId","amount","currency","kind","effectiveDate"]),
  hrPayrollRecoveries: table("recoveries", ["id","storeId","payrollId","advanceId","installmentId","amount","released"]),
  hrPayrollCostEvents: table("costEvents", ["id","storeId","payrollId","paymentEventId","kind","effectiveDate","currency","amount"]),
}));
vi.mock("../drizzle/operationReceipts", () => ({ operationReceipts: table("receipts", ["id","storeId","kind","requestId","actorId","fingerprint","result"]) }));
const { hrRouter } = await import("./hrRouter");
const manager = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "owner-a",
    storeId: "store-a",
    role: "store_admin" as const,
    name: "المدير",
  },
};
const viewer = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "viewer-a",
    storeId: "store-a",
    role: "user" as const,
    name: "مشاهد",
    permissions: [] as string[],
  },
};

function configureDatabase() {
  mocks.select.mockImplementation((selection?: Record<string, unknown>) =>
    selectChain(selection)
  );
  mocks.insert.mockImplementation((target: any) => ({ values: (values: any) => {
    const execute = async (upsert = false) => {
      const name = tableName(target);
      if (mocks.failTable === name) throw new Error("injected insert failure: " + name);
      const rows = (Array.isArray(values) ? values : [values]).map((value: any) => ({...value}));
      for (const row of rows) {
        mocks.data[name] ||= [];
        if (upsert && mocks.data[name].some(r => r.storeId === row.storeId && r.kind === row.kind && r.requestId === row.requestId)) continue;
        mocks.data[name].push(name === "receipts" ? {result:null,...row} : row);
      }
      mocks.inserted.push({table:name, values});
      return {affectedRows: rows.length};
    };
    return { then: (ok: any, fail: any) => execute().then(ok, fail), onDuplicateKeyUpdate: () => execute(true) };
  }}));
  mocks.update.mockImplementation((target: any) => ({set: (values: any) => ({where: async (predicate: Predicate) => {
    const name = tableName(target);
    const rows = (mocks.data[name] || []).filter(row => matches(row, predicate));
    rows.forEach(row => Object.assign(row, values));
    mocks.updated.push({ table: name, values });
    const output: any = [{affectedRows: rows.length}]; output.affectedRows = rows.length; return output;
  }})}));
  mocks.transaction.mockImplementation(async (callback: any) => {
    const before = structuredClone(mocks.data);
    try { return await callback({select:mocks.select, insert:mocks.insert, update:mocks.update}); }
    catch (error) { mocks.data = before; throw error; }
  });

}

function seedEmployee(id = "employee-a", storeId = "store-a") {
  return {
    id,
    storeId,
    status: "active",
    isArchived: false,
    baseSalary: 300_000,
    salaryCurrency: "IQD",
    shiftId: null,
  };
}
function period() {
  return { month: 10, year: 2026 };
}

beforeEach(() => {
  // This fixture and its asOf expectations describe October 26, not the host day.
  // Fake Date only: ordinary timers and the production payroll code stay unchanged.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-26T12:00:00.000Z"));
  vi.clearAllMocks();
  mocks.data = {
    stores: [{ id: "store-a", name: "متجر أ" }],
    employees: [seedEmployee()],
    payroll: [],
    shifts: [],
    shiftDays: [],
    holidays: [],
    attendance: [],
    rewardsPenalties: [],
    advances: [],
    advanceInstallments: [],
  };
  mocks.inserted = [];
  mocks.updated = [];
  mocks.locks = [];
  mocks.failTable = ""; mocks.closed = false; mocks.cashOpen = true;
  mocks.cash.mockImplementation(async (row: any) => {
    if (!mocks.cashOpen) return null;
    const entry = {id: "cash-" + (mocks.data.cashEvents || []).length, ...row};
    delete entry.executor; (mocks.data.cashEvents ||= []).push(entry); return {id:entry.id};
  });
  mocks.journal.mockImplementation(async (row: any) => {
    const entry = {id: "journal-" + (mocks.data.journalEvents || []).length, ...row};
    delete entry.executor; (mocks.data.journalEvents ||= []).push(entry); return {id:entry.id};
  });
  configureDatabase();
});

afterEach(() => {
  vi.useRealTimers();
});

const { assertAdvancePlan, assertPayrollRecoveryInvariant, planRecoveryRelease } = await import("./hrRecoveryLedger");
const caller = () => hrRouter.createCaller(manager);
const createInput = (extra: Row = {}) => ({employeeId:"employee-a", amount:300_000, currency:"IQD" as const, requestDate:"2026-01-31", numberOfInstallments:1, ...extra});
function seedAdvance(extra: Row = {}, funded = true) {
  const row = {id:"advance-a",storeId:"store-a",employeeId:"employee-a",status:"approved",amount:300_000,currency:"IQD",requestDate:"2026-01-31",numberOfInstallments:1,totalPaid:0,remainingAmount:300_000,deductedFromPayrollId:null,...extra};
  mocks.data.advances.push(row);
  if (funded) (mocks.data.funding ||= []).push({id:"fund-a",storeId:row.storeId,advanceId:row.id,amount:row.amount,currency:row.currency,kind:"cash",effectiveDate:"2026-01-31"});
  return row;
}
async function generate() { return caller().payroll.generate(period()); }
function rowPayroll() { return mocks.data.payroll[0]; }
async function confirmed() { await generate(); await caller().payroll.confirm(period()); }
const sumCosts = (month: string) => (mocks.data.costEvents || []).filter(row => row.effectiveDate.startsWith(month)).reduce((sum, row) => sum+row.amount,0);

describe("XM-03-09 atomic advance and complete plans", () => {
  it("rolls back parent if children fail", async () => {
    mocks.failTable="advanceInstallments";
    await expect(caller().advances.create(createInput({numberOfInstallments:3}))).rejects.toThrow("injected");
    expect(mocks.data.advances).toEqual([]); expect(mocks.data.advanceInstallments).toEqual([]);
  });
  it("creates exact count and sum with month-end clamping", async () => {
    const {id}=await caller().advances.create(createInput({amount:100_000,numberOfInstallments:3}));
    expect(mocks.data.advances).toHaveLength(1);
    expect(mocks.data.advances[0]).toMatchObject({remainingAmount:100_000,totalPaid:0,status:"pending"});
    expect(mocks.data.advanceInstallments.map(r=>r.amount)).toEqual([33334,33333,33333]);
    expect(mocks.data.advanceInstallments.map(r=>r.dueDate)).toEqual(["2026-02-28","2026-03-31","2026-04-30"]);
    await expect(caller().advances.approve({id})).resolves.toEqual({success:true});
  });
  it("replays the committed advance before later employee guards", async () => {
    const input=createInput({numberOfInstallments:3,requestId:"advance-replay-01"});
    const a=await caller().advances.create(input); mocks.data.employees=[];
    await expect(caller().advances.create(input)).resolves.toEqual(a);
    expect(mocks.data.advances).toHaveLength(1);expect(mocks.data.advanceInstallments).toHaveLength(3);
    await expect(caller().advances.create({...input,amount:100})).rejects.toMatchObject({code:"CONFLICT"});
  });
  it("rejects incomplete approval and incomplete funded recovery", async () => {
    seedAdvance({status:"pending",numberOfInstallments:3});
    await expect(caller().advances.approve({id:"advance-a"})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(mocks.data.advances[0].status).toBe("pending");
    mocks.data.advances[0].status="approved";
    await expect(generate()).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(mocks.data.payroll).toEqual([]);
    expect(()=>assertAdvancePlan({amount:100,totalPaid:0,remainingAmount:99,numberOfInstallments:1},[])).toThrow();
  });
  it("preserves tenant and manage permission isolation", async () => {
    mocks.data.employees[0].storeId="store-b";
    await expect(caller().advances.create(createInput())).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(hrRouter.createCaller(viewer).advances.create(createInput())).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(mocks.data.advances).toEqual([]);
  });
});

describe("XM-03-11 approval is not delivery", () => {
  it("never recovers approved but unfunded advances", async () => {
    seedAdvance({},false);await generate();
    expect(rowPayroll()).toMatchObject({advancesDeducted:0,netSalary:300_000});
    expect(mocks.data.advances[0]).toMatchObject({remainingAmount:300_000,totalPaid:0});
    expect(mocks.cash).not.toHaveBeenCalled();expect(mocks.journal).not.toHaveBeenCalled();
  });
  it.each(["cash","bank_transfer"] as const)("links %s delivery exactly once and replays before closed-period guard", async paymentMethod => {
    seedAdvance({},false);
    const input={id:"advance-a",paymentMethod,reference:"DELIVERY-123",requestId:"funding-replay-01"};
    const result=await caller().advances.disburse(input);
    expect(mocks.data.funding[0]).toMatchObject({advanceId:"advance-a",amount:300_000,currency:"IQD",kind:paymentMethod,effectiveDate:"2026-10-26",journalEntryId:result.journalEntryId});
    expect(mocks.cash).toHaveBeenCalledTimes(paymentMethod==="cash"?1:0);
    mocks.closed=true;await expect(caller().advances.disburse(input)).resolves.toEqual(result);
    expect(mocks.data.funding).toHaveLength(1);mocks.closed=false;
    await expect(caller().advances.disburse({...input,requestId:"funding-new-key-2"})).rejects.toMatchObject({code:"CONFLICT"});
    await generate();expect(rowPayroll()).toMatchObject({advancesDeducted:300_000,netSalary:0});
  });
  it("rolls back cash and journal when funding insert fails", async () => {
    seedAdvance({},false);mocks.failTable="funding";
    await expect(caller().advances.disburse({id:"advance-a",paymentMethod:"cash",reference:"voucher-1"})).rejects.toThrow("injected");
    expect(mocks.data.cashEvents||[]).toEqual([]);expect(mocks.data.journalEvents||[]).toEqual([]);expect(mocks.data.funding||[]).toEqual([]);
  });
  it("refuses closed till and closed accounting period", async () => {
    seedAdvance({},false);mocks.cashOpen=false;
    await expect(caller().advances.disburse({id:"advance-a",paymentMethod:"cash",reference:"receipt-1"})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    mocks.closed=true;
    await expect(caller().advances.disburse({id:"advance-a",paymentMethod:"bank_transfer",reference:"transfer-1"})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
  });
  it("documents opening evidence without fictitious cash or journal", async () => {
    seedAdvance({},false);
    await caller().advances.documentOpening({id:"advance-a",effectiveDate:"2026-01-31",reference:"original-withdrawal-voucher-123"});
    expect(mocks.data.funding[0]).toMatchObject({kind:"opening",effectiveDate:"2026-01-31",cashTransactionId:null,journalEntryId:null});
    expect(mocks.cash).not.toHaveBeenCalled();expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.data.auditLog[0].action).toBe("hr_advance_opening_documented");
    await generate();expect(rowPayroll().advancesDeducted).toBe(300_000);
  });
  it("requires HR plus accounting and prevents cross-store funding", async () => {
    seedAdvance({storeId:"store-b"},false);
    await expect(caller().advances.disburse({id:"advance-a",paymentMethod:"cash",reference:"receipt"})).rejects.toMatchObject({code:"NOT_FOUND"});
    const hrOnly={...viewer,user:{...viewer.user,permissions:["hrAdvancesManage"]}};
    await expect(hrRouter.createCaller(hrOnly).advances.disburse({id:"advance-a",paymentMethod:"cash",reference:"receipt"})).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(mocks.cash).not.toHaveBeenCalled();
  });
});

describe("XM-03-01 source-backed excess release", () => {
  it("restores 250000 outstanding when 300000 payroll shrinks to 50000", async () => {
    seedAdvance();await generate();const id=rowPayroll().id;
    expect(mocks.data.advances[0]).toMatchObject({totalPaid:300_000,remainingAmount:0,status:"deducted"});
    const input={id,deductions:250_000,requestId:"payroll-update-01"};await caller().payroll.update(input);
    expect(rowPayroll()).toMatchObject({advancesDeducted:50_000,netSalary:0,deductions:250_000});
    expect(mocks.data.advances[0]).toMatchObject({totalPaid:50_000,remainingAmount:250_000,status:"approved",deductedFromPayrollId:null});
    expect(mocks.data.recoveries[0]).toMatchObject({amount:300_000,released:250_000});
    const audit = mocks.data.auditLog.find(row => row.action === "hr_payroll_manual_adjustment");
    expect(JSON.parse(audit!.details)).toMatchObject({ before: { advancesDeducted: 300000, netSalary: 0 }, after: { advancesDeducted: 50000, netSalary: 0, deductions: 250000 }, currency: "IQD" });
    await caller().payroll.update(input);expect(mocks.data.advances[0].remainingAmount).toBe(250_000);
    expect(mocks.data.auditLog.filter(row => row.action === "hr_payroll_manual_adjustment")).toHaveLength(1);
  });
  it("handles lower bonuses and lower base during automatic refresh", async () => {
    mocks.data.employees[0].baseSalary=200_000;
    mocks.data.rewardsPenalties.push({id:"reward-a",employeeId:"employee-a",storeId:"store-a",type:"reward",amount:100_000,date:"2026-10-05",payrollId:null});
    seedAdvance();await generate();await caller().payroll.update({id:rowPayroll().id,bonuses:0});
    expect(rowPayroll().advancesDeducted).toBe(200_000);expect(mocks.data.advances[0].remainingAmount).toBe(100_000);
    mocks.data.payroll=[];mocks.data.advances=[];mocks.data.recoveries=[];mocks.data.rewardsPenalties=[];
    mocks.data.employees[0].baseSalary=300_000;seedAdvance();await generate();
    mocks.data.employees[0].baseSalary=50_000;await generate();
    expect(rowPayroll()).toMatchObject({baseSalary:50_000,advancesDeducted:50_000,netSalary:0});expect(mocks.data.advances[0].remainingAmount).toBe(250_000);
  });
  it("releases whole payroll installments but never an independently paid installment", async () => {
    seedAdvance({numberOfInstallments:3,totalPaid:100_000,remainingAmount:200_000});
    mocks.data.advanceInstallments=[1,2,3].map(n=>({id:"inst-"+n,advanceId:"advance-a",amount:100_000,installmentNumber:n,dueDate:`2026-0${n+1}-01`,isPaid:n===1,payrollId:null,paidDate:n===1?"2026-02-01":null}));
    await generate();expect(rowPayroll().advancesDeducted).toBe(200_000);
    await caller().payroll.update({id:rowPayroll().id,deductions:250_000});
    expect(rowPayroll()).toMatchObject({advancesDeducted:0,netSalary:50_000});
    expect(mocks.data.advanceInstallments[0]).toMatchObject({isPaid:true,payrollId:null,paidDate:"2026-02-01"});
    expect(mocks.data.advanceInstallments.slice(1).every(r=>!r.isPaid&&r.payrollId===null)).toBe(true);
    expect(mocks.data.advances[0]).toMatchObject({totalPaid:100_000,remainingAmount:200_000});
  });
  it("fails closed for legacy untraceable allocation", async () => {
    await generate();Object.assign(rowPayroll(),{advancesDeducted:300_000,netSalary:0});
    await expect(caller().payroll.update({id:rowPayroll().id,deductions:250_000})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(rowPayroll()).toMatchObject({deductions:0,advancesDeducted:300_000});
  });
  it("blocks confirmation and payment of over-recovered historical payroll", async () => {
    await generate();Object.assign(rowPayroll(),{deductions:250_000,advancesDeducted:300_000,netSalary:0});
    await expect(caller().payroll.confirm(period())).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    rowPayroll().status="confirmed";
    await expect(caller().payroll.markPaid({ids:[rowPayroll().id]})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(mocks.cash).not.toHaveBeenCalled();expect(mocks.journal).not.toHaveBeenCalled();
  });
  it("rolls releases back if final payroll save fails", async () => {
    seedAdvance();await generate();const id=rowPayroll().id;const update=mocks.update.getMockImplementation()!;
    mocks.update.mockImplementation((target:any)=>tableName(target)==="payroll"?{set:()=>({where:async()=>{throw new Error("save-failed");}})}:update(target));
    await expect(caller().payroll.update({id,deductions:250_000})).rejects.toThrow("save-failed");
    expect(mocks.data.advances[0]).toMatchObject({remainingAmount:0,totalPaid:300_000});expect(rowPayroll().advancesDeducted).toBe(300_000);
  });
  it("rolls salary and released principal back when manual-adjustment audit fails", async () => {
    seedAdvance(); await generate(); const before = structuredClone(mocks.data); mocks.failTable = "auditLog";
    await expect(caller().payroll.update({id:rowPayroll().id,deductions:250000,notes:"manual salary correction"})).rejects.toThrow("injected");
    expect(mocks.data).toEqual(before);
  });
  it("rejects capped-zero-net concealment and malformed ledger values", () => {
    expect(()=>assertPayrollRecoveryInvariant({baseSalary:300000,overtimePay:0,bonuses:0,deductions:250000,advancesDeducted:300000,netSalary:0})).toThrow();
    expect(()=>planRecoveryRelease([{id:"r",advanceId:"a",installmentId:null,amount:10,released:11}],10,5)).toThrow();
  });
});

describe("XM-03-02/03 compensation and immutable dated costs", () => {
  it.each([100_000,300_000])("records full compensation with only net cash after recovery %i", async amount => {
    seedAdvance({amount,remainingAmount:amount});await confirmed();
    const input={ids:[rowPayroll().id],requestId:"payroll-payment-01"};await caller().payroll.markPaid(input);
    expect(mocks.data.costEvents[0]).toMatchObject({kind:"payment",amount:300_000,advancesDeducted:amount,effectiveDate:"2026-10-26"});
    if(amount===300_000)expect(mocks.cash).not.toHaveBeenCalled();else expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({amountIQD:200_000,direction:"out"}));
    mocks.closed=true;await expect(caller().payroll.markPaid(input)).resolves.toMatchObject({success:true,count:1});expect(mocks.data.costEvents).toHaveLength(1);
  });
  it("keeps October after November reversal and December repayment", async () => {
    seedAdvance({amount:100_000,remainingAmount:100_000});await confirmed();
    await caller().payroll.markPaid({ids:[rowPayroll().id],paymentMethod:"bank_transfer",paymentReference:"TRX-OCT"});
    const original=mocks.data.costEvents[0].journalEntryId;
    vi.setSystemTime(new Date("2026-11-24T12:00:00Z"));
    const input={id:rowPayroll().id,reason:"payment correction",requestId:"reversal-first-01"};await caller().payroll.voidPayment(input);
    expect(sumCosts("2026-10")).toBe(300_000);expect(sumCosts("2026-11")).toBe(-300_000);expect(mocks.data.costEvents[0].journalEntryId).toBe(original);
    expect(rowPayroll()).toMatchObject({status:"confirmed",paidAt:null,journalEntryId:null});
    mocks.closed=true;await expect(caller().payroll.voidPayment(input)).resolves.toMatchObject({success:true});mocks.closed=false;
    vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
    await caller().payroll.markPaid({ids:[rowPayroll().id],paymentMethod:"bank_transfer",paymentReference:"TRX-DEC"});
    expect(sumCosts("2026-10")).toBe(300_000);expect(sumCosts("2026-11")).toBe(-300_000);expect(sumCosts("2026-12")).toBe(300_000);
    expect(mocks.data.costEvents).toHaveLength(3);expect(new Set(mocks.data.costEvents.filter(r=>r.kind==="payment").map(r=>r.paymentEventId)).size).toBe(2);
    expect(mocks.data.journalEvents).toHaveLength(3);
  });
  it("snapshots a linked legacy original on its Baghdad date", async () => {
    await confirmed();Object.assign(rowPayroll(),{status:"paid",paidAt:new Date("2026-09-23T21:01:00Z"),journalEntryId:"legacy-journal",cashTransactionId:null,paymentMethod:"bank_transfer"});
    await caller().payroll.voidPayment({id:rowPayroll().id,reason:"legacy correction"});
    expect(mocks.data.costEvents[0]).toMatchObject({kind:"payment",effectiveDate:"2026-09-24",amount:300_000,journalEntryId:"legacy-journal"});
    expect(sumCosts("2026-09")).toBe(300_000);expect(sumCosts("2026-10")).toBe(-300_000);
  });
  it("refuses missing original evidence and rolls financial effects back", async () => {
    await confirmed();Object.assign(rowPayroll(),{status:"paid",journalEntryId:null,cashTransactionId:null,paidAt:null});
    await expect(caller().payroll.voidPayment({id:rowPayroll().id,reason:"legacy correction"})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(rowPayroll().status).toBe("paid");expect(mocks.data.journalEvents||[]).toEqual([]);
  });
  it("rejects historical cash reversal and closed reversal period", async () => {
    await confirmed();await caller().payroll.markPaid({ids:[rowPayroll().id]});
    await expect(caller().payroll.voidPayment({id:rowPayroll().id,reason:"cash correction",reversalDate:"2026-10-25"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    mocks.closed=true;await expect(caller().payroll.voidPayment({id:rowPayroll().id,reason:"cash correction"})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(mocks.data.costEvents).toHaveLength(1);expect(rowPayroll().status).toBe("paid");
  });
  it("keeps USD isolated with bonuses and deductions before setoff", async () => {
    mocks.data.employees[0].baseSalary=300;mocks.data.employees[0].salaryCurrency="USD";
    seedAdvance({amount:100,remainingAmount:100,currency:"USD"});await generate();
    await caller().payroll.update({id:rowPayroll().id,bonuses:20,deductions:10});await caller().payroll.confirm(period());
    await caller().payroll.markPaid({ids:[rowPayroll().id]});
    expect(mocks.data.costEvents[0]).toMatchObject({currency:"USD",amount:310});expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({amountIQD:0,amountUSD:210,currency:"USD"}));
  });
});

describe("advance funding reversal", () => {
  it("loads immutable funding method and reference for daily report integration", async () => {
    const { loadHrAdvanceMoneySources } = await import("./hrMoneySources");
    seedAdvance({},false);
    await caller().advances.disburse({id:"advance-a",paymentMethod:"bank_transfer",reference:"TRX-REPORT-01"});
    const executor = {select:mocks.select};
    const refs = [{referenceType:"hr_advance",referenceId:"advance-a"}];
    expect(await loadHrAdvanceMoneySources(executor as any,"store-a",refs)).toMatchObject({"hr_advance|advance-a":{method:"bank_transfer",reference:"TRX-REPORT-01"}});
    expect(await loadHrAdvanceMoneySources(executor as any,"store-b",refs)).toEqual({});
    await caller().advances.voidDisbursement({id:"advance-a",reason:"report original evidence"});
    expect(await loadHrAdvanceMoneySources(executor as any,"store-a",refs)).toMatchObject({"hr_advance|advance-a":{method:"bank_transfer"}});
  });
  it.each(["cash","bank_transfer"] as const)("reverses %s once, retains original, and prevents recovery or re-disbursement", async paymentMethod => {
    seedAdvance({},false);
    await caller().advances.disburse({id:"advance-a",paymentMethod,reference:"FUND-123"});
    const fundingId=mocks.data.funding[0].id;
    const input={id:"advance-a",reason:"returned undelivered amount",requestId:"fund-reverse-key-01"};
    const result=await caller().advances.voidDisbursement(input);
    expect(mocks.data.funding[0]).toMatchObject({id:fundingId,reversalId:result.reversalId,reversedAt:expect.any(Date)});
    expect(mocks.data.financialReversals[0]).toMatchObject({sourceType:"hr_advance_disbursement",sourceId:fundingId});
    if(paymentMethod==="cash")expect(mocks.data.cashEvents).toHaveLength(2);else expect(mocks.cash).not.toHaveBeenCalled();
    mocks.closed=true;await expect(caller().advances.voidDisbursement(input)).resolves.toEqual(result);mocks.closed=false;
    expect(mocks.data.financialReversals).toHaveLength(1);
    await generate();expect(rowPayroll().advancesDeducted).toBe(0);
    await expect(caller().advances.disburse({id:"advance-a",paymentMethod,reference:"FUND-NEW"})).rejects.toMatchObject({code:"CONFLICT"});
  });
  it("refuses to reverse already recovered principal", async () => {
    seedAdvance();await generate();
    await expect(caller().advances.voidDisbursement({id:"advance-a",reason:"unsafe reversal"})).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(mocks.data.funding[0].reversedAt).toBeUndefined();expect(mocks.cash).not.toHaveBeenCalled();
  });
  it("reverses opening evidence without invented cash", async () => {
    seedAdvance({},false);await caller().advances.documentOpening({id:"advance-a",effectiveDate:"2026-01-31",reference:"old voucher evidence"});
    await caller().advances.voidDisbursement({id:"advance-a",reason:"incorrect evidence"});
    expect(mocks.data.funding[0].reversedAt).toBeInstanceOf(Date);
    expect(mocks.cash).not.toHaveBeenCalled();expect(mocks.journal).not.toHaveBeenCalled();expect(mocks.data.financialReversals||[]).toEqual([]);
  });
  it("rolls a failed reversal back and refuses future opening evidence", async () => {
    seedAdvance({},false);
    await expect(caller().advances.documentOpening({id:"advance-a",effectiveDate:"2026-10-27",reference:"future evidence invalid"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await caller().advances.disburse({id:"advance-a",paymentMethod:"cash",reference:"FUND-123"});
    mocks.failTable="financialReversals";
    await expect(caller().advances.voidDisbursement({id:"advance-a",reason:"cash return"})).rejects.toThrow("injected");
    expect(mocks.data.cashEvents).toHaveLength(1);expect(mocks.data.journalEvents).toHaveLength(1);expect(mocks.data.funding[0].reversedAt).toBeUndefined();
  });
  it("does not recover a delivery dated after the payroll period", async () => {
    const a=seedAdvance();mocks.data.funding[0].effectiveDate="2026-11-01";
    await generate();expect(rowPayroll().advancesDeducted).toBe(0);expect(a.remainingAmount).toBe(300_000);
  });
});
