import { beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import {
  addBusinessDays, businessDayStartUtc, businessDayEndUtcExclusive, businessMonthStart,
} from "../shared/businessDate";
import { validFinancialDate } from "../shared/financialRange";
import { isCanonicalFinancialDate } from "../shared/financialStatementCalculations";

const effects = vi.hoisted(() => ({ select: vi.fn(), transaction: vi.fn(), insert: vi.fn(), update: vi.fn() }));
// Real tRPC input parsing, without authentication caches or infrastructure.
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.create();
  return { router: t.router, protectedProcedure: t.procedure, middleware: t.middleware, clearPrincipalCache: vi.fn() };
});
vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => ({ next }: { next: () => unknown }) => next(),
  requireAnyPermission: () => ({ next }: { next: () => unknown }) => next(),
  userHasPermission: vi.fn(async () => true),
}));
vi.mock("./db", async () => ({ db: effects, schema: await import("../drizzle/schema") }));
vi.mock("./financePostingService", async importOriginal => ({
  ...await importOriginal<typeof import("./financePostingService")>(),
  addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), getLiveTillBalance: vi.fn(),
  describeSalesTill: vi.fn(), requireCashTransaction: vi.fn(),
}));
vi.mock("./dailyMoneyReport", () => ({ loadDailyMoneyReport: vi.fn() }));
vi.mock("./accountingItemCategoryQuery", () => ({ loadAccountingItemBreakdown: vi.fn() }));
vi.mock("./middleware/auditTrail", () => {
  const passthrough = ({ next }: { next: () => unknown }) => next();
  return { auditPurchaseCreate: passthrough, auditTrail: () => passthrough };
});
vi.mock("./customerPurchaseStorage", () => ({ getPrivateCustomerIdPhotoUrl: vi.fn(), uploadPrivateCustomerIdPhoto: vi.fn() }));

const { accountingRouter } = await import("./accountingRouter");
const caller = accountingRouter.createCaller({} as never);
const inputSchema = (path: string) => {
  const procedure = accountingRouter._def.procedures[path as keyof typeof accountingRouter._def.procedures];
  if (!procedure) throw new Error(`Unknown accounting procedure: ${path}`);
  return procedure._def.inputs[0] as z.ZodType;
};

const { cashRegisterRouter } = await import("./cashRegisterRouter");
const { debtRouter } = await import("./debtRouter");
const { deliveryRouter } = await import("./deliveryRouter");
const { returnsRouter, exchangesRouter } = await import("./returnsRouter");
const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
const { supplierPurchasesRouter } = await import("./supplierRouter");
const { customerPurchaseCreateInput } = await import("./customerPurchaseRouter");
const { reportRangeInput, salesReportInput1218, stockReportInput } = await import("./reportsRouter");
const { createSaleSchema, updateSaleSchema } = await import("./schemas");
const { salesRegisterInputSchema1218 } = await import("./salesRegisterQuery1218");
const { accessoriesRouter } = await import("./accessoriesRouter");
const { hrRouter } = await import("./hrRouter");
const { warrantyRouter } = await import("./warrantyRouter");

function procedureInput(target: unknown, path: string): z.ZodObject<Record<string, z.ZodType>> {
  const router = target as { _def: { procedures: Record<string, { _def: { inputs: z.ZodObject<Record<string, z.ZodType>>[] } }> } };
  const input = router._def.procedures[path]?._def.inputs[0];
  if (!input) throw new Error(`Unknown procedure input: ${path}`);
  return input;
}

const impossibleDates = [
  "2026-02-29", "1900-02-29", "2100-02-29", "2028-02-30", "2026-04-31",
  "2026-00-10", "2026-13-01", "2026-01-00", "2026-01-32", "0000-01-01",
  "0999-12-31", "2026-2-03", "2026-02-03T00:00:00Z", "2026-02-03\n", "",
];

describe("R10: strict Gregorian business dates", () => {
  it.each(impossibleDates)("rejects %j consistently in date helpers and financial validators", date => {
    expect(() => businessDayStartUtc(date)).toThrow(RangeError);
    expect(() => businessDayEndUtcExclusive(date)).toThrow(RangeError);
    expect(() => addBusinessDays(date, 1)).toThrow(RangeError);
    expect(() => businessMonthStart(date)).toThrow(RangeError);
    expect(validFinancialDate(date)).toBe(false);
    expect(isCanonicalFinancialDate(date)).toBe(false);
  });

  it.each(["1000-01-01", "2000-02-29", "2028-02-29", "2400-02-29", "9999-12-31"])("accepts real date %s without normalizing it", date => {
    expect(validFinancialDate(date)).toBe(true);
    expect(isCanonicalFinancialDate(date)).toBe(true);
    expect(businessDayStartUtc(date).getTime()).toBe(Date.parse(`${date}T00:00:00.000Z`) - 10_800_000);
    expect(businessDayEndUtcExclusive(date).getTime() - businessDayStartUtc(date).getTime()).toBe(86_400_000);
  });

  it("keeps valid leap-day and Baghdad boundary arithmetic", () => {
    expect(addBusinessDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addBusinessDays("2028-02-29", 1)).toBe("2028-03-01");
    expect(addBusinessDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(businessDayStartUtc("2028-02-29").toISOString()).toBe("2028-02-28T21:00:00.000Z");
  });
});

describe("R10: accounting input schemas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of Object.values(effects)) fn.mockImplementation(() => { throw new Error("Unexpected financial side effect"); });
  });

  it.each([
    ["periods.close", { periodStart: "2026-02-01", periodEnd: "2026-02-30" }],
    ["periods.close", { periodStart: "2026-04-31", periodEnd: "2026-05-01" }],
    ["periods.close", { periodStart: "2026-12-31", periodEnd: "2026-01-01" }],
    ["expenses.create", { category: "rent", amountDinar: 1, expenseDate: "2026-02-29" }],
    ["reports.dailyMoney", { date: "2026-04-31" }],
  ])("rejects %s invalid dates before a transaction or DB access", async (path, input) => {
    const invoke = path === "periods.close" ? caller.periods.close
      : path === "expenses.create" ? caller.expenses.create : caller.reports.dailyMoney;
    await expect(invoke(input as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    for (const fn of Object.values(effects)) expect(fn).not.toHaveBeenCalled();
  });

  it.each(["expenses.list", "expenses.summary", "reports.period", "reports.topItems", "reports.consolidated"])("validates real dates and ordering in %s", path => {
    const schema = inputSchema(path);
    expect(schema.safeParse({ startDate: "2026-02-01", endDate: "2026-02-30" }).success).toBe(false);
    expect(schema.safeParse({ startDate: "2026-03-01", endDate: "2026-02-28" }).success).toBe(false);
    expect(schema.safeParse({ startDate: "2028-02-29", endDate: "2028-02-29" }).success).toBe(true);
  });

  it.each(["profitAndLoss", "cashFlow", "statements.supplier"])("validates dateFrom/dateTo in %s", path => {
    const schema = inputSchema(path);
    const identity = path === "statements.supplier" ? { supplierId: "synthetic-supplier" } : {};
    expect(schema.safeParse({ ...identity, dateFrom: "2026-02-30" }).success).toBe(false);
    expect(schema.safeParse({ ...identity, dateFrom: "2026-03-01", dateTo: "2026-02-28" }).success).toBe(false);
    expect(schema.safeParse({ ...identity, dateFrom: "2028-02-29", dateTo: "2028-03-01" }).success).toBe(true);
  });

  it("preserves customer-statement identity, date ordering, and consolidated strictness refinements", () => {
    const customer = inputSchema("statements.customer");
    expect(customer.safeParse({ dateFrom: "2028-02-29" }).success).toBe(false);
    expect(customer.safeParse({ customerName: "synthetic", dateFrom: "2026-03-01", dateTo: "2026-02-28" }).success).toBe(false);
    expect(customer.safeParse({ customerName: "synthetic", dateFrom: "2028-02-29" }).success).toBe(true);
    expect(inputSchema("reports.consolidated").safeParse({ startDate: "2028-02-29", endDate: "2028-03-01", injected: true }).success).toBe(false);
  });

  it("accepts leap years and same-day periods without dropping closing-note constraints", () => {
    const schema = inputSchema("periods.close");
    expect(schema.safeParse({ periodStart: "2000-02-29", periodEnd: "2000-02-29", closingNotes: "  synthetic  " })).toMatchObject({ success: true, data: { closingNotes: "synthetic" } });
    expect(schema.safeParse({ periodStart: "2028-02-29", periodEnd: "2028-03-01", closingNotes: "x".repeat(1001) }).success).toBe(false);
  });
});

describe("R10: shared validation at financial-module input boundaries", () => {
  const supplierPayment = procedureInput(supplierPurchasesRouter, "create").shape.payment as z.ZodOptional<z.ZodObject<{ dueDate: z.ZodType }>>;
  const fields = [
    ["sale", createSaleSchema.shape.saleDate],
    ["sale update", updateSaleSchema.shape.saleDate],
    ["debt due", procedureInput(debtRouter, "create").shape.dueDate],
    ["debt due update", procedureInput(debtRouter, "update").shape.dueDate],
    ["debt receipt", procedureInput(debtRouter, "recordPayment").shape.paymentDate],
    ["delivery settlement", procedureInput(deliveryRouter, "recordSettlement").shape.settlementDate],
    ["delivery reversal", procedureInput(deliveryRouter, "voidSettlement").shape.reversalDate],
    ["cash reversal", procedureInput(cashRegisterRouter, "voidManualTransaction").shape.reversalDate],
    ["pending return", procedureInput(returnsRouter, "create").shape.returnDate],
    ["exchange", procedureInput(exchangesRouter, "create").shape.exchangeDate],
    ["installment start", procedureInput(installmentsInlineRouter, "create").shape.startDate],
    ["installment receipt", procedureInput(installmentsInlineRouter, "addPayment").shape.paymentDate],
    ["supplier purchase", procedureInput(supplierPurchasesRouter, "create").shape.purchaseDate],
    ["supplier due", supplierPayment.unwrap().shape.dueDate],
    ["customer purchase", customerPurchaseCreateInput.shape.purchaseDate],
    ["customer payable due", customerPurchaseCreateInput.shape.dueDate],
    ["warranty start", procedureInput(warrantyRouter, "create").shape.startDate],
    ["payroll reversal", procedureInput(hrRouter, "payroll.voidPayment").shape.reversalDate],
    ["advance request", procedureInput(hrRouter, "advances.create").shape.requestDate],
    ["advance paid", procedureInput(hrRouter, "installments.markPaid").shape.paidDate],
    ["reward/penalty", procedureInput(hrRouter, "rewardsPenalties.create").shape.date],
  ] as const;

  it.each(fields)("validates %s without accepting JavaScript date rollover", (_label, field) => {
    for (const date of impossibleDates) expect(field.safeParse(date).success, date).toBe(false);
    for (const date of ["1000-01-01", "2000-02-29", "2028-02-29", "9999-12-31"]) {
      expect(field.safeParse(date), date).toMatchObject({ success: true, data: date });
    }
  });

  it.each([reportRangeInput, salesReportInput1218, stockReportInput])("retains report ordering and strict-object refinements", schema => {
    expect(schema.safeParse({ startDate: "2026-04-31" }).success).toBe(false);
    expect(schema.safeParse({ startDate: "2028-03-01", endDate: "2028-02-29" }).success).toBe(false);
    expect(schema.safeParse({ startDate: "2028-02-29", endDate: "2028-02-29" }).success).toBe(true);
    expect(schema.safeParse({ storeId: "other-store" }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(true);
  });

  it("preserves nullable due-date clearing and optional date fields", () => {
    expect(procedureInput(debtRouter, "update").safeParse({ id: "debt", dueDate: null }).success).toBe(true);
    expect(updateSaleSchema.safeParse({ id: "sale" }).success).toBe(true);
    expect(procedureInput(deliveryRouter, "voidSettlement").safeParse({ id: "settlement", reason: "وثيقة تصحيح" }).success).toBe(true);
    expect(procedureInput(cashRegisterRouter, "dailySummary").safeParse(undefined).success).toBe(true);
  });

  it("validates journal, sales register, and accessory date ranges", () => {
    const journal = procedureInput(cashRegisterRouter, "journal");
    for (const schema of [journal, salesRegisterInputSchema1218]) {
      expect(schema.safeParse({ dateFrom: "2026-04-31" }).success).toBe(false);
      expect(schema.safeParse({ dateFrom: "2028-03-01", dateTo: "2028-02-29" }).success).toBe(false);
      expect(schema.safeParse({ dateFrom: "2028-02-29", dateTo: "2028-02-29" }).success).toBe(true);
    }
    for (const path of ["sales.list", "sales.stats"]) {
      const schema = procedureInput(accessoriesRouter, path);
      expect(schema.safeParse({ startDate: "2026-04-31" }).success).toBe(false);
      expect(schema.safeParse({ startDate: "2028-03-01", endDate: "2028-02-29" }).success).toBe(false);
      expect(schema.safeParse(undefined).success).toBe(true);
    }
  });
});
