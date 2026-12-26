import { bankDocumentSelection } from "../shared/v4bankSelection";
import { prepareV5BankDocument, postV5BankDocument, reverseV5BankDocument, withV5BankOperation } from "./v5bankDocument";
import { assessProfit } from './profitEvidence';
import { supplierStatementPageInput, readSupplierStatementPage, readSupplierStatementPeriod } from "./supplierStatementPerformance";
import { customerStatementPage, readCustomerStatementPage, readCustomerStatementPeriod } from "./customerStatementPerformance";
import { withOperation, operationRequestId } from "./operationReceipt";
import { operationSettlementDates } from "./operationSettlement";
import { limits, withinMoney } from "../shared/operationMoney";
import { reverseExpense } from "./expenseReversal";
import { z } from "zod";
import { router, protectedProcedure, type TRPCContext } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { db, schema } from "./db";
import {
  expenses,
  sales,
  saleItems,
  inventory,
  accessoriesSales,
  externalMaintenance,
  dailyFinancialSummary,
  settings,
  returns,
} from "../drizzle/schema";
import {
  supplierPayments,
  supplierPurchases,
  deliveryTransactions,
  debts,
  installments,
} from "../drizzle/schema";
import { eq, and, gte, lte, lt, desc, sql, between, sum, count, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { nanoid } from "nanoid";
import { addCashTransaction, addJournalEntry, getLiveTillBalance, describeSalesTill, requireCashTransaction } from "./financePostingService";
import { assertAccountingPeriodOpen, parseCanonicalBusinessDate } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { statementUsesTiDB } from "./statementEngine";
import { isCanonicalFinancialDate } from "../shared/financialStatementCalculations";
import { customerDirectoryEnabled } from "./customerProfileGate";
import type { StatementIdentity } from "./customerStatementDirectory";
import { buildSupplierPeriodReadModel } from "./supplierReadModel";
import { supplierOpening } from "./supplierOpening";
import { loadDailyMoneyReport } from "./dailyMoneyReport";
import { assertAccountingPeriodOwner } from "./accountingPeriodAuthorization";
import { loadHistoricalProducts } from "./historicalProductReport";
import { assembleConsolidatedAccountingExport, type ConsolidatedAccountingExport } from "./accountingExport";
import { financialRange, FINANCIAL_PRESETS, validFinancialDate } from "../shared/financialRange";
import { businessDate, businessDayStartUtc, businessDayEndUtcExclusive, isCanonicalBusinessDate, isBusinessDateRangeOrdered } from "../shared/businessDate";
import { buildReceivablesReport, OPEN_RECEIVABLE_STATUSES } from "./receivablePolicy";
import { loadAccountingItemBreakdown } from "./accountingItemCategoryQuery";
import { returnOnPostedSale, saleItemNotExchangedOut, saleDiscountFactor, discountFactorFor, operatingCostsOutsideExpenses } from "./accountingFragments";

const accountingDate = z.string().refine(isCanonicalBusinessDate, "التاريخ يجب أن يكون تاريخاً تقويمياً صالحاً بصيغة YYYY-MM-DD");
const orderedStartEnd = (value: { startDate?: string; endDate?: string }) => isBusinessDateRangeOrdered(value.startDate, value.endDate);
const orderedFromTo = (value: { dateFrom?: string; dateTo?: string }) => isBusinessDateRangeOrdered(value.dateFrom, value.dateTo);
const rangeOrderMessage = { message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية" };

// Expense categories for the mobile shop
const EXPENSE_CATEGORIES = [
  "rent", // إيجار
  "electricity", // كهرباء
  "internet", // إنترنت
  "salaries", // رواتب
  "supplies", // مستلزمات
  "marketing", // تسويق
  "maintenance_shop", // صيانة المحل
  "transport", // نقل
  "taxes", // ضرائب
  "other", // أخرى
] as const;

type AuthenticatedAccountingContext = TRPCContext & { user: NonNullable<TRPCContext["user"]> };

async function buildConsolidatedAccountingExport(
  ctx: AuthenticatedAccountingContext,
  startDate: string,
  endDate: string,
): Promise<ConsolidatedAccountingExport> {
  const caller = accountingRouter.createCaller(ctx);
  const [report, cashFlow, receivables, accountingPeriods, storeRows] = await Promise.all([
    caller.reports.period({ startDate, endDate }),
    caller.cashFlow({ dateFrom: startDate, dateTo: endDate }),
    caller.receivables(),
    caller.periods.list(),
    db.select({ id: schema.stores.id, name: schema.stores.name }).from(schema.stores)
      .where(eq(schema.stores.id, ctx.user.storeId)).limit(1),
  ]);
  return assembleConsolidatedAccountingExport({
    generatedAt: new Date().toISOString(),
    store: { id: ctx.user.storeId, name: storeRows[0]?.name || ctx.user.name || "المتجر" },
    startDate,
    endDate,
    report,
    cashFlowReport: { ...cashFlow, inflows: cashFlow.inflows, outflows: cashFlow.outflows },
    receivablesReport: receivables as ConsolidatedAccountingExport["receivables"],
    accountingPeriods,
  });
}

export const accountingRouter = router({
  // ===== EXPENSES CRUD =====
  expenses: router({
    list: protectedProcedure.use(requirePermission("accountingView"))
      .input(
        z.object({
          startDate: accountingDate.optional(),
          endDate: accountingDate.optional(),
          category: z.string().optional(),
          limit: z.number().default(50),
          offset: z.number().default(0),
        }).refine(orderedStartEnd, rangeOrderMessage)
      )
      .query(async ({ input, ctx }) => {
        const conditions: any[] = [eq(expenses.storeId, ctx.user.storeId)];

        if (input.startDate) {
          conditions.push(gte(expenses.expenseDate, input.startDate));
        }
        if (input.endDate) {
          conditions.push(lte(expenses.expenseDate, input.endDate));
        }
        if (input.category) {
          conditions.push(eq(expenses.category, input.category));
        }

        const whereClause = and(...conditions);

        const [items, totalResult] = await Promise.all([
          db
            .select()
            .from(expenses)
            .where(whereClause)
            .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt))
            .limit(input.limit)
            .offset(input.offset),
          db
            .select({ count: count() })
            .from(expenses)
            .where(whereClause),
        ]);

        return {
          items: items.map(item=>({...item,postingState:"posted" as const})),
          total: totalResult[0]?.count || 0,
        };
      }),

    create: protectedProcedure.use(requirePermission("accountingManage"))
      .input(
        z.object({
          requestId: operationRequestId.optional(),
          bank: bankDocumentSelection.optional(),
          category: z.string(),
          description: z.string().optional(),
          amountDinar: z.number().int().min(0).max(Number(limits.int)),
          amountUSD: z.number().refine(v=>withinMoney(v,"USD",limits.expenseUSD),"مبلغ الدولار غير صالح أو يتجاوز السعة").optional(),
          expenseDate: accountingDate,
          paymentMethod: z.enum(["cash", "transfer", "card"]).optional(),
          reference: z.string().optional(),
          isRecurring: z.boolean().optional(),
          recurringPeriod: z.string().optional(),
          notes: z.string().optional(),
        }).refine(v=>v.amountDinar>0||(v.amountUSD??0)>0,"أدخل مبلغ مصروف موجباً")
      )
      .mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx,ctx.user,"accounting.expenses.create",input,async()=>{
        await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.expenseDate, executor: tx });
        const id = nanoid();
        const paymentMethod = input.paymentMethod || "cash";
        const currency = input.amountDinar > 0 ? "IQD" : "USD";
        await prepareV5BankDocument(tx,ctx.user,{...input,paymentMethod,currency});
        await tx.insert(expenses).values({
          id,
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          category: input.category,
          description: input.description,
          amountDinar: input.amountDinar,
          amountUSD: input.amountUSD?.toString() || "0",
          expenseDate: input.expenseDate,
          paymentMethod,
          reference: input.reference,
          isRecurring: input.isRecurring || false,
          recurringPeriod: input.recurringPeriod,
          notes: input.notes,
        });
        // Only cash leaves the till. Transfers and card payments are paid from
        // the bank and must not reduce the register balance.
        const cashTransaction = paymentMethod === "cash" ? await requireCashTransaction({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          transactionType: "expense",
          direction: "out",
          amountIQD: input.amountDinar,
          amountUSD: input.amountUSD || 0,
          description: `مصروف: ${input.description || input.category}`,
          referenceType: "expense",
          referenceId: id,
          executor: tx,
          closedMessage: "القاصة مغلقة: افتح جلسة القاصة لتسجيل مصروف نقدي، أو اختر الدفع بتحويل أو بطاقة",
        }) : null;
        const catLabels: Record<string, string> = { rent: "إيجار", electricity: "كهرباء", internet: "إنترنت", salaries: "رواتب", supplies: "مستلزمات", marketing: "تسويق", maintenance_shop: "صيانة المحل", transport: "نقل", taxes: "ضرائب", other: "أخرى" };
        const paymentLabels: Record<string, string> = { cash: "نقداً", transfer: "تحويل", card: "بطاقة" };
        const journalEntry = await addJournalEntry({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          entryType: "expense",
          description: `مصروف ${catLabels[input.category] || input.category}: ${input.description || ""} — ${input.amountDinar.toLocaleString("en-US")} IQD (${paymentLabels[paymentMethod]})`,
          creditAmountIQD: input.amountDinar,
          creditAmountUSD: input.amountUSD || 0,
          referenceType: "expense",
          referenceId: id,
          entryDate: input.expenseDate,
          executor: tx,
        });
        const bankPosting = await postV5BankDocument(tx,ctx.user,{...input,paymentMethod,currency,journalEntryId:journalEntry.id,reason:"مصروف تشغيلي: "+(input.description || input.category)});
        const dates = await operationSettlementDates(tx, ctx.user.storeId, input.expenseDate, cashTransaction);
        return { id, bankPosting, cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id, ...dates };
      }))),

    reverse: reverseExpense,

    update: protectedProcedure.use(requirePermission("accountingManage"))
      .input(
        z.object({
          id: z.string(),
          category: z.string().optional(),
          description: z.string().optional(),
          amountDinar: z.number().min(0).optional(),
          amountUSD: z.number().optional(),
          expenseDate: accountingDate.optional(),
          paymentMethod: z.string().optional(),
          reference: z.string().optional(),
          isRecurring: z.boolean().optional(),
          recurringPeriod: z.string().optional(),
          notes: z.string().optional(),
        })
      )
      .mutation(() => {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن تعديل المصروفات المرحلة حالياً؛ استخدم عملية تصحيح أو عكس معتمدة",
        });
      }),

    delete: protectedProcedure.use(requirePermission("accountingManage"))
      .input(z.object({ id: z.string() }))
      .mutation(() => {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن حذف المصروفات المرحلة حالياً؛ استخدم عملية تصحيح أو عكس معتمدة",
        });
      }),

    categories: protectedProcedure.use(requirePermission("accountingView")).query(() => {
      return EXPENSE_CATEGORIES.map((cat) => ({
        value: cat,
        label: {
          rent: "إيجار",
          electricity: "كهرباء",
          internet: "إنترنت",
          salaries: "رواتب",
          supplies: "مستلزمات",
          marketing: "تسويق",
          maintenance_shop: "صيانة المحل",
          transport: "نقل",
          taxes: "ضرائب",
          other: "أخرى",
        }[cat],
      }));
    }),

    summary: protectedProcedure.use(requirePermission("accountingView"))
      .input(
        z.object({
          startDate: accountingDate,
          endDate: accountingDate,
        }).refine(orderedStartEnd, rangeOrderMessage)
      )
      .query(async ({ input, ctx }) => {
        const result = await db
          .select({
            category: expenses.category,
            totalDinar: sum(expenses.amountDinar),
            count: count(),
          })
          .from(expenses)
          .where(
            and(
              eq(expenses.storeId, ctx.user.storeId),
              gte(expenses.expenseDate, input.startDate),
              lte(expenses.expenseDate, input.endDate)
            )
          )
          .groupBy(expenses.category);

        return result;
      }),
  }),

  // ===== FINANCIAL REPORTS =====
  reports: router({
    // Comprehensive daily money report: every amount in, out or withdrawn on
    // one Baghdad business day (till cash, non-cash money, obligations, checks).
    dailyMoney: protectedProcedure.use(requirePermission("accountingView"))
      .input(z.object({ date: z.string().max(10).refine(isCanonicalBusinessDate) }))
      .query(async ({ input, ctx }) => {
        const date = parseCanonicalBusinessDate(input.date);
        return loadDailyMoneyReport({ storeId: ctx.user.storeId, date, storeName: ctx.user.name || "المتجر" });
      }),
    // Daily report - real-time calculation
    daily: protectedProcedure.use(requirePermission("reportsView"))
      .input(z.object({ date: z.string().refine(validFinancialDate) }))
      .query(async ({ input, ctx }) => {
        const { date } = input;

        const itemBreakdown = await loadAccountingItemBreakdown({
          invoices: and(eq(sales.storeId, ctx.user.storeId), eq(sales.status, "posted"), eq(sales.saleDate, date)),
          returns: and(eq(returns.storeId, ctx.user.storeId), eq(returns.returnDate, date), eq(returns.status, "completed"), returnOnPostedSale()),
          legacy: and(eq(accessoriesSales.storeId, ctx.user.storeId), eq(accessoriesSales.saleDate, date)),
        });

        // External maintenance revenue
        const extMaintenanceResult = await db
          .select({
            totalRevenue: sum(externalMaintenance.chargeAmount),
            totalCost: sql<number>`SUM(COALESCE(${externalMaintenance.partsCost}, 0) + COALESCE(${externalMaintenance.laborCost}, 0))`,
            missingCosts: sql<number>`SUM(CASE WHEN ${externalMaintenance.partsCost} IS NULL OR ${externalMaintenance.laborCost} IS NULL THEN 1 ELSE 0 END)`,
            count: count(),
          })
          .from(externalMaintenance)
          .where(and(
            eq(externalMaintenance.storeId, ctx.user.storeId),
            inArray(externalMaintenance.status, ["completed", "delivered"]),
            eq(externalMaintenance.completedDate, date),
          ));

        // Expenses for the day
        const expensesResult = await db
          .select({
            totalDinar: sum(expenses.amountDinar),
          })
          .from(expenses)
          .where(and(eq(expenses.storeId, ctx.user.storeId), eq(expenses.expenseDate, date)));

        const phoneSalesRevenue = itemBreakdown.categories.phones.revenue;
        const phoneSalesRevenueUSD = itemBreakdown.totals.invoiceRevenueUSD;
        const phoneSalesCount = itemBreakdown.categories.phones.invoiceCount;
        const phoneCost = itemBreakdown.categories.phones.netCost;
        const accessoriesRevenue = itemBreakdown.categories.accessories.revenue;
        const accessoriesCount = itemBreakdown.categories.accessories.invoiceCount + itemBreakdown.categories.accessories.legacyCount;
        const accessoriesCost = itemBreakdown.categories.accessories.netCost;
        const extMaintenanceRevenue = Number(extMaintenanceResult[0]?.totalRevenue) || 0;
        const extMaintenanceCost = Number(extMaintenanceResult[0]?.totalCost) || 0;
        const extMaintenanceCount = Number(extMaintenanceResult[0]?.count) || 0;
        const totalExpenses = Number(expensesResult[0]?.totalDinar) || 0;
        const totalRefunds = itemBreakdown.totals.refunds;
        const returnsCount = itemBreakdown.totals.returnsCount;

        const totalRevenue = itemBreakdown.totals.netRevenue + extMaintenanceRevenue;
        const totalCost = itemBreakdown.totals.netCost + extMaintenanceCost;
        const grossProfit = totalRevenue - totalCost;
        const operatingCosts = await operatingCostsOutsideExpenses(ctx.user.storeId, date, date);
        const netProfit = grossProfit - totalExpenses - operatingCosts.totalIQD;

        const assessment = assessProfit(itemBreakdown.diagnostics, extMaintenanceResult[0]?.missingCosts, grossProfit, netProfit, totalRevenue);
        return {
          date,
          itemBreakdown,
          diagnostics: assessment.diagnostics,
          revenue: {
            invoiceSales: itemBreakdown.totals.invoiceRevenue,
            spareParts: itemBreakdown.categories.spareParts.revenue,
            other: itemBreakdown.categories.other.revenue,
            unknown: itemBreakdown.categories.unknown.revenue,
            invoiceAdjustments: itemBreakdown.categories.invoiceAdjustments.revenue,
            phoneSales: phoneSalesRevenue,
            phoneSalesUSD: phoneSalesRevenueUSD,
            accessories: accessoriesRevenue,
            externalMaintenance: extMaintenanceRevenue,
            returns: totalRefunds,
            total: totalRevenue,
          },
          costs: {
            // Legacy aggregate alias; category-aware consumers use itemBreakdown.
            phonePurchase: itemBreakdown.totals.netCost,
            phones: phoneCost,
            spareParts: itemBreakdown.categories.spareParts.netCost,
            other: itemBreakdown.categories.other.netCost,
            unknown: itemBreakdown.categories.unknown.netCost,
            returns: itemBreakdown.totals.returnedCost,
            accessories: accessoriesCost,
            externalMaintenance: extMaintenanceCost,
            expenses: totalExpenses,
            payroll: operatingCosts.payrollIQD,
            payrollUSD: operatingCosts.payrollUSD,
            warrantyRefunds: operatingCosts.warrantyRefunds,
            warrantyReplacements: operatingCosts.warrantyReplacementCost,
            total: totalCost + totalExpenses + operatingCosts.totalIQD,
          },
          profit: assessment.profit,
          counts: {
            invoices: itemBreakdown.totals.invoiceCount,
            spareParts: itemBreakdown.categories.spareParts.invoiceCount,
            other: itemBreakdown.categories.other.invoiceCount,
            unknown: itemBreakdown.categories.unknown.invoiceCount,
            phoneSales: phoneSalesCount,
            accessories: accessoriesCount,
            externalMaintenance: extMaintenanceCount,
            returns: returnsCount,
          },
        };
      }),

    // Period report (weekly/monthly/custom)
    period: protectedProcedure.use(requirePermission("reportsView"))
      .input(
        z.object({
          startDate: z.string().refine(validFinancialDate),
          endDate: z.string().refine(validFinancialDate),
        }).refine(range => range.startDate <= range.endDate, { message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية" })
      )
      .query(async ({ input, ctx }) => {
        const { startDate, endDate } = input;

        const itemBreakdown = await loadAccountingItemBreakdown({
          invoices: and(eq(sales.storeId, ctx.user.storeId), eq(sales.status, "posted"), gte(sales.saleDate, startDate), lte(sales.saleDate, endDate)),
          returns: and(eq(returns.storeId, ctx.user.storeId), gte(returns.returnDate, startDate), lte(returns.returnDate, endDate), eq(returns.status, "completed"), returnOnPostedSale()),
          legacy: and(eq(accessoriesSales.storeId, ctx.user.storeId), gte(accessoriesSales.saleDate, startDate), lte(accessoriesSales.saleDate, endDate)),
        });

        // External maintenance
        const extMaintenanceResult = await db
          .select({
            totalRevenue: sum(externalMaintenance.chargeAmount),
            totalCost: sql<number>`SUM(COALESCE(${externalMaintenance.partsCost}, 0) + COALESCE(${externalMaintenance.laborCost}, 0))`,
            missingCosts: sql<number>`SUM(CASE WHEN ${externalMaintenance.partsCost} IS NULL OR ${externalMaintenance.laborCost} IS NULL THEN 1 ELSE 0 END)`,
            count: count(),
          })
          .from(externalMaintenance)
          .where(
            and(
              eq(externalMaintenance.storeId, ctx.user.storeId),
              inArray(externalMaintenance.status, ["completed", "delivered"]),
              gte(externalMaintenance.completedDate, startDate),
              lte(externalMaintenance.completedDate, endDate)
            )
          );

        // Expenses
        const expensesResult = await db
          .select({
            totalDinar: sum(expenses.amountDinar),
            count: count(),
          })
          .from(expenses)
          .where(
            and(
              eq(expenses.storeId, ctx.user.storeId),
              gte(expenses.expenseDate, startDate),
              lte(expenses.expenseDate, endDate)
            )
          );

        // Expenses by category
        const expensesByCategory = await db
          .select({
            category: expenses.category,
            totalDinar: sum(expenses.amountDinar),
            count: count(),
          })
          .from(expenses)
          .where(
            and(
              eq(expenses.storeId, ctx.user.storeId),
              gte(expenses.expenseDate, startDate),
              lte(expenses.expenseDate, endDate)
            )
          )
          .groupBy(expenses.category);

        // Daily breakdown for charts
        const dailySales = await db
          .select({
            date: sales.saleDate,
            totalDinar: sum(sales.totalPriceDinar),
            count: count(),
          })
          .from(sales)
          .where(
            and(eq(sales.storeId, ctx.user.storeId), eq(sales.status, "posted"), gte(sales.saleDate, startDate), lte(sales.saleDate, endDate))
          )
          .groupBy(sales.saleDate)
          .orderBy(sales.saleDate);

        const phoneSalesRevenue = itemBreakdown.categories.phones.revenue;
        const phoneSalesRevenueUSD = itemBreakdown.totals.invoiceRevenueUSD;
        const phoneSalesCount = itemBreakdown.categories.phones.invoiceCount;
        const phoneCost = itemBreakdown.categories.phones.netCost;
        const accessoriesRevenue = itemBreakdown.categories.accessories.revenue;
        const accessoriesCost = itemBreakdown.categories.accessories.netCost;
        const accessoriesCount = itemBreakdown.categories.accessories.invoiceCount + itemBreakdown.categories.accessories.legacyCount;
        const extMaintenanceRevenue = Number(extMaintenanceResult[0]?.totalRevenue) || 0;
        const extMaintenanceCost = Number(extMaintenanceResult[0]?.totalCost) || 0;
        const extMaintenanceCount = Number(extMaintenanceResult[0]?.count) || 0;
        const totalExpenses = Number(expensesResult[0]?.totalDinar) || 0;
        const totalRefunds = itemBreakdown.totals.refunds;
        const returnsCount = itemBreakdown.totals.returnsCount;

        const totalRevenue = itemBreakdown.totals.netRevenue + extMaintenanceRevenue;
        const totalCost = itemBreakdown.totals.netCost + extMaintenanceCost;
        const grossProfit = totalRevenue - totalCost;
        const operatingCosts = await operatingCostsOutsideExpenses(ctx.user.storeId, startDate, endDate);
        const netProfit = grossProfit - totalExpenses - operatingCosts.totalIQD;

        const assessment = assessProfit(itemBreakdown.diagnostics, extMaintenanceResult[0]?.missingCosts, grossProfit, netProfit, totalRevenue);
        return {
          period: { startDate, endDate },
          itemBreakdown,
          diagnostics: assessment.diagnostics,
          revenue: {
            invoiceSales: itemBreakdown.totals.invoiceRevenue,
            spareParts: itemBreakdown.categories.spareParts.revenue,
            other: itemBreakdown.categories.other.revenue,
            unknown: itemBreakdown.categories.unknown.revenue,
            invoiceAdjustments: itemBreakdown.categories.invoiceAdjustments.revenue,
            phoneSales: phoneSalesRevenue,
            phoneSalesUSD: phoneSalesRevenueUSD,
            accessories: accessoriesRevenue,
            externalMaintenance: extMaintenanceRevenue,
            returns: totalRefunds,
            total: totalRevenue,
          },
          costs: {
            // Legacy aggregate alias; category-aware consumers use itemBreakdown.
            phonePurchase: itemBreakdown.totals.netCost,
            phones: phoneCost,
            spareParts: itemBreakdown.categories.spareParts.netCost,
            other: itemBreakdown.categories.other.netCost,
            unknown: itemBreakdown.categories.unknown.netCost,
            returns: itemBreakdown.totals.returnedCost,
            accessories: accessoriesCost,
            externalMaintenance: extMaintenanceCost,
            expenses: totalExpenses,
            payroll: operatingCosts.payrollIQD,
            payrollUSD: operatingCosts.payrollUSD,
            warrantyRefunds: operatingCosts.warrantyRefunds,
            warrantyReplacements: operatingCosts.warrantyReplacementCost,
            total: totalCost + totalExpenses + operatingCosts.totalIQD,
          },
          profit: assessment.profit,
          counts: {
            invoices: itemBreakdown.totals.invoiceCount,
            spareParts: itemBreakdown.categories.spareParts.invoiceCount,
            other: itemBreakdown.categories.other.invoiceCount,
            unknown: itemBreakdown.categories.unknown.invoiceCount,
            phoneSales: phoneSalesCount,
            accessories: accessoriesCount,
            externalMaintenance: extMaintenanceCount,
            returns: returnsCount,
          },
          expensesByCategory,
          dailySales: dailySales.map((d) => ({
            date: d.date,
            revenue: Number(d.totalDinar) || 0,
            count: Number(d.count) || 0,
          })),
        };
      }),

    consolidated: protectedProcedure.use(requirePermission("reportsView"))
      .input(z.object({
        startDate: z.string().refine(validFinancialDate),
        endDate: z.string().refine(validFinancialDate),
      }).strict().refine(orderedStartEnd, rangeOrderMessage))
      .query(async ({ input, ctx }) => {
        if (input.startDate > input.endDate) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "بداية فترة التقرير يجب أن تسبق نهايتها" });
        }
        return buildConsolidatedAccountingExport(ctx, input.startDate, input.endDate);
      }),

    // Top selling items
    topItems: protectedProcedure.use(requirePermission("reportsView"))
      .input(
        z.object({
          startDate: accountingDate,
          endDate: accountingDate,
          limit: z.number().int().min(1).max(100).default(10),
        }).refine(orderedStartEnd, rangeOrderMessage)
      )
      .query(async ({ input, ctx }) => {
        const topPhones = await loadHistoricalProducts({
          storeId: ctx.user.storeId, dateFrom: input.startDate, dateTo: input.endDate,
          limit: input.limit, groupByModel: true,
        }, "quantity");

        return {
          phones: topPhones.map((p) => ({
            model: p.productName,
            count: p.totalQuantitySold,
            revenue: p.totalRevenueDinar,
            profit: p.totalProfitDinar,
          })),
        };
      }),

    // Profit per sale item (for individual sale profit tracking)
    saleProfit: protectedProcedure.use(requirePermission("reportsView"))
      .input(z.object({ saleId: z.string() }))
      .query(async ({ input, ctx }) => {
        const items = await db
          .select({
            id: saleItems.id,
            model: saleItems.model,
            color: saleItems.color,
            imei: saleItems.imei,
            sellingPrice: saleItems.priceDinar,
            purchaseCost: saleItems.purchaseCostDinar,
            quantity: saleItems.quantity,
            returnedQuantity: saleItems.returnedQuantity,
            subtotalDinar: sales.subtotalDinar,
            totalPriceDinar: sales.totalPriceDinar,
            discountAmount: sales.discountAmount,
          })
          .from(saleItems)
          .innerJoin(sales, eq(saleItems.saleId, sales.id))
          .where(and(
            eq(saleItems.saleId, input.saleId),
            eq(sales.storeId, ctx.user.storeId),
            eq(saleItems.storeId, ctx.user.storeId),
            saleItemNotExchangedOut(),
          ));

        if (items.length === 0) return [];
        const { cumulativeInvoiceShare, compareInvoiceItemIds } = await import("./invoiceRevenueMath");
        const refundRows = await db.select({ itemId: returns.saleItemId, refund: returns.refundAmountDinar })
          .from(returns).where(and(eq(returns.storeId, ctx.user.storeId), eq(returns.saleId, input.saleId), eq(returns.status, "completed"), returnOnPostedSale()));
        const refunds = new Map<string, number>();
        for (const row of refundRows) refunds.set(row.itemId, (refunds.get(row.itemId) || 0) + (Number(row.refund) || 0));
        const ordered = [...items].sort((a, b) => compareInvoiceItemIds(a.id, b.id));
        const gross = (item: typeof items[number]) => Math.max(0, item.sellingPrice || 0) * Math.max(0, item.quantity || 0);
        const base = ordered.reduce((sum, item) => sum + gross(item), 0);
        let position = 0;
        const allocations = new Map<string, number>();
        for (const item of ordered) {
          const total = Number(item.totalPriceDinar) || 0;
          allocations.set(item.id, cumulativeInvoiceShare(position + gross(item), total, base) - cumulativeInvoiceShare(position, total, base));
          position += gross(item);
        }
        return items.map(({ subtotalDinar, totalPriceDinar, discountAmount, ...item }) => {
          const remainingQuantity = Math.max(0, (item.quantity || 0) - (item.returnedQuantity || 0));
          const allocatedRevenueDinar = allocations.get(item.id) || 0;
          const refundDinar = refunds.get(item.id) || 0;
          return {
            ...item,
            // Rounded per-unit price is display-only; financial totals use exact line shares.
            netSellingPrice: item.quantity ? Math.round(allocatedRevenueDinar / item.quantity) : 0,
            allocatedRevenueDinar,
            refundDinar,
            remainingQuantity,
            profit: allocatedRevenueDinar - refundDinar - (item.purchaseCost || 0) * remainingQuantity,
          };
        });
      }),
  }),

  // ===== DASHBOARD OVERVIEW =====
  overview: protectedProcedure.use(requirePermission("reportsView"))
    .input(
      z.object({
        period: z.enum(FINANCIAL_PRESETS).default("month"),
        // Cache partition only. A caller cannot override the server's business day.
        asOf: z.string().refine(validFinancialDate).optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      const { startDate, endDate } = financialRange(input.period, businessDate());

      const itemBreakdown = await loadAccountingItemBreakdown({
        invoices: and(eq(sales.storeId, ctx.user.storeId), eq(sales.status, "posted"), gte(sales.saleDate, startDate), lte(sales.saleDate, endDate)),
        returns: and(eq(returns.storeId, ctx.user.storeId), gte(returns.returnDate, startDate), lte(returns.returnDate, endDate), eq(returns.status, "completed"), returnOnPostedSale()),
        legacy: and(eq(accessoriesSales.storeId, ctx.user.storeId), gte(accessoriesSales.saleDate, startDate), lte(accessoriesSales.saleDate, endDate)),
      });

      // External maintenance
      const extResult = await db
        .select({
          totalRevenue: sum(externalMaintenance.chargeAmount),
          totalCost: sql<number>`SUM(COALESCE(${externalMaintenance.partsCost}, 0) + COALESCE(${externalMaintenance.laborCost}, 0))`,
          missingCosts: sql<number>`SUM(CASE WHEN ${externalMaintenance.partsCost} IS NULL OR ${externalMaintenance.laborCost} IS NULL THEN 1 ELSE 0 END)`,
          count: count(),
        })
        .from(externalMaintenance)
        .where(
          and(
            eq(externalMaintenance.storeId, ctx.user.storeId),
            inArray(externalMaintenance.status, ["completed", "delivered"]),
            gte(externalMaintenance.completedDate, startDate),
            lte(externalMaintenance.completedDate, endDate)
          )
        );

      // Total expenses
      const expResult = await db
        .select({
          totalDinar: sum(expenses.amountDinar),
        })
        .from(expenses)
        .where(
          and(
            eq(expenses.storeId, ctx.user.storeId),
            gte(expenses.expenseDate, startDate),
            lte(expenses.expenseDate, endDate)
          )
        );

      const totalRefundsDinar = itemBreakdown.totals.refunds;
      const totalRefundsUSD = itemBreakdown.totals.refundsUSD;
      const returnsCount = itemBreakdown.totals.returnsCount;
      const phoneRevenue = itemBreakdown.categories.phones.revenue;
      const phoneRevenueUSD = itemBreakdown.totals.invoiceRevenueUSD;
      const phoneCost = itemBreakdown.categories.phones.netCost;
      const phoneSalesCount = itemBreakdown.categories.phones.invoiceCount;
      const accRevenue = itemBreakdown.categories.accessories.revenue;
      const accCost = itemBreakdown.categories.accessories.netCost;
      const accCount = itemBreakdown.categories.accessories.invoiceCount + itemBreakdown.categories.accessories.legacyCount;
      const extRevenue = Number(extResult[0]?.totalRevenue) || 0;
      const extCost = Number(extResult[0]?.totalCost) || 0;
      const extCount = Number(extResult[0]?.count) || 0;
      const totalExpenses = Number(expResult[0]?.totalDinar) || 0;

      const totalRevenue = itemBreakdown.totals.netRevenue + extRevenue;
      const totalCosts = itemBreakdown.totals.netCost + extCost;
      const grossProfit = totalRevenue - totalCosts;
      const operatingCosts = await operatingCostsOutsideExpenses(ctx.user.storeId, startDate, endDate);
      const netProfit = grossProfit - totalExpenses - operatingCosts.totalIQD;

      const assessment = assessProfit(itemBreakdown.diagnostics, extResult[0]?.missingCosts, grossProfit, netProfit, totalRevenue);
      return {
        period: { startDate, endDate, type: input.period },
        itemBreakdown,
        diagnostics: assessment.diagnostics,
        revenue: {
          total: totalRevenue,
          invoiceSales: itemBreakdown.totals.invoiceRevenue,
          spareParts: itemBreakdown.categories.spareParts.revenue,
          other: itemBreakdown.categories.other.revenue,
          unknown: itemBreakdown.categories.unknown.revenue,
          invoiceAdjustments: itemBreakdown.categories.invoiceAdjustments.revenue,
          phones: phoneRevenue,
          phonesUSD: phoneRevenueUSD,
          accessories: accRevenue,
          externalMaintenance: extRevenue,
        },
        costs: {
          total: totalCosts + totalExpenses + operatingCosts.totalIQD,
          purchases: phoneCost,
          spareParts: itemBreakdown.categories.spareParts.netCost,
          other: itemBreakdown.categories.other.netCost,
          unknown: itemBreakdown.categories.unknown.netCost,
          returns: itemBreakdown.totals.returnedCost,
          accessories: accCost,
          externalMaintenance: extCost,
          expenses: totalExpenses,
          payroll: operatingCosts.payrollIQD,
          payrollUSD: operatingCosts.payrollUSD,
          warrantyRefunds: operatingCosts.warrantyRefunds,
          warrantyReplacements: operatingCosts.warrantyReplacementCost,
        },
        profit: assessment.profit,
        returns: {
          totalDinar: totalRefundsDinar,
          totalUSD: totalRefundsUSD,
          count: returnsCount,
        },
        counts: {
          invoices: itemBreakdown.totals.invoiceCount,
          spareParts: itemBreakdown.categories.spareParts.invoiceCount,
          other: itemBreakdown.categories.other.invoiceCount,
          unknown: itemBreakdown.categories.unknown.invoiceCount,
          phoneSales: phoneSalesCount,
          accessories: accCount,
          externalMaintenance: extCount,
          returns: returnsCount,
        },
      };
    }),

  // P&L Report
  profitAndLoss: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    dateFrom: accountingDate.optional(),
    dateTo: accountingDate.optional(),
  }).refine(orderedFromTo, rangeOrderMessage).optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const dateFrom = input?.dateFrom || "2020-01-01";
    const dateTo = input?.dateTo || businessDate();
    // Validate effective bounds too: a supplied start can exceed today's
    // default end even though the optional-input refinement passed.
    if (dateFrom > dateTo) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية" });
    }

    const itemBreakdown = await loadAccountingItemBreakdown({
      invoices: and(eq(sales.storeId, storeId), eq(sales.status, "posted"), gte(sales.saleDate, dateFrom), lte(sales.saleDate, dateTo)),
      returns: and(eq(returns.storeId, storeId), gte(returns.returnDate, dateFrom), lte(returns.returnDate, dateTo), eq(returns.status, "completed"), returnOnPostedSale()),
      legacy: and(eq(accessoriesSales.storeId, storeId), gte(accessoriesSales.saleDate, dateFrom), lte(accessoriesSales.saleDate, dateTo)),
    });

    // Read revenue and known costs from the same maintenance aggregate.
    // A NULL component must not erase the other documented component.
    const [maintRev] = await db.select({
      total: sum(externalMaintenance.chargeAmount),
      totalCost: sql<number>`SUM(COALESCE(${externalMaintenance.partsCost}, 0) + COALESCE(${externalMaintenance.laborCost}, 0))`,
      missingCosts: sql<number>`SUM(CASE WHEN ${externalMaintenance.partsCost} IS NULL OR ${externalMaintenance.laborCost} IS NULL THEN 1 ELSE 0 END)`,
      count: count(),
    }).from(externalMaintenance).where(and(
      eq(externalMaintenance.storeId, storeId),
      inArray(externalMaintenance.status, ["completed", "delivered"]),
      gte(externalMaintenance.completedDate, dateFrom),
      lte(externalMaintenance.completedDate, dateTo),
    ));

    // Expenses by category
    const expensesByCategory = await db.select({
      category: expenses.category,
      total: sql<number>`COALESCE(SUM(${expenses.amountDinar}), 0)`,
    }).from(expenses).where(and(eq(expenses.storeId, storeId), gte(expenses.expenseDate, dateFrom), lte(expenses.expenseDate, dateTo)))
      .groupBy(expenses.category);

    const salesRevenue = itemBreakdown.categories.phones.revenue;
    const accRevenue = itemBreakdown.categories.accessories.revenue;
    const maintRevenue = Number(maintRev?.total) || 0;
    const totalRefunds = itemBreakdown.totals.refunds;
    const returnsCount = itemBreakdown.totals.returnsCount;
    const phoneCost = itemBreakdown.categories.phones.netCost;
    const accCost = itemBreakdown.categories.accessories.netCost;
    const maintCostVal = Number(maintRev?.totalCost) || 0;
    const totalExpenses = expensesByCategory.reduce((s, e) => s + (Number(e.total) || 0), 0);

    const totalRevenue = itemBreakdown.totals.netRevenue + maintRevenue;
    const totalCost = itemBreakdown.totals.netCost + maintCostVal;
    const grossProfit = totalRevenue - totalCost;
    const operatingCosts = await operatingCostsOutsideExpenses(storeId, dateFrom, dateTo);
    const netProfit = grossProfit - totalExpenses - operatingCosts.totalIQD;

    const assessment = assessProfit(itemBreakdown.diagnostics, maintRev?.missingCosts, grossProfit, netProfit, totalRevenue);
    return {
      itemBreakdown,
      diagnostics: assessment.diagnostics,
      revenue: {
        invoiceSales: itemBreakdown.totals.invoiceRevenue,
        spareParts: itemBreakdown.categories.spareParts.revenue,
        other: itemBreakdown.categories.other.revenue,
        unknown: itemBreakdown.categories.unknown.revenue,
        invoiceAdjustments: itemBreakdown.categories.invoiceAdjustments.revenue,
        sales: salesRevenue,
        salesCount: itemBreakdown.categories.phones.invoiceCount,
        invoiceSalesCount: itemBreakdown.totals.invoiceCount,
        accessories: accRevenue,
        accessoriesCount: itemBreakdown.categories.accessories.invoiceCount + itemBreakdown.categories.accessories.legacyCount,
        maintenance: maintRevenue,
        maintenanceCount: Number(maintRev?.count) || 0,
        returns: totalRefunds,
        returnsCount,
        total: totalRevenue,
      },
      cost: {
        // Category costs are already net of completed returned units.
        spareParts: itemBreakdown.categories.spareParts.netCost,
        other: itemBreakdown.categories.other.netCost,
        unknown: itemBreakdown.categories.unknown.netCost,
        returns: itemBreakdown.totals.returnedCost,
        phones: phoneCost,
        accessories: accCost,
        maintenance: maintCostVal,
        total: totalCost,
      },
      grossProfit: assessment.profit.gross,
      knownGrossProfit: grossProfit,
      expenses: { byCategory: expensesByCategory.map(e => ({ category: e.category, total: Number(e.total) || 0 })), total: totalExpenses },
      // Operating costs recorded outside the expenses table (HR payroll paid,
      // warranty refunds and replacement devices). USD payroll is reported
      // separately and is not deducted from the IQD net profit.
      operatingCosts: {
        payroll: operatingCosts.payrollIQD,
        payrollUSD: operatingCosts.payrollUSD,
        payrollCount: operatingCosts.payrollCount,
        warrantyRefunds: operatingCosts.warrantyRefunds,
        warrantyReplacements: operatingCosts.warrantyReplacementCost,
        warrantyCount: operatingCosts.warrantyCount,
        total: operatingCosts.totalIQD,
      },
      netProfit: assessment.profit.net,
      knownNetProfit: netProfit,
      period: { from: dateFrom, to: dateTo },
    };
  }),

  // Cash Flow Report
  cashFlow: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    dateFrom: accountingDate.optional(),
    dateTo: accountingDate.optional(),
  }).refine(orderedFromTo, rangeOrderMessage).optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const dateFrom = input?.dateFrom || financialRange("last30").startDate;
    const dateTo = input?.dateTo || businessDate();

    // Cash flow is cash-register movement, not journal debits and credits. Use
    // a UTC half-open timestamp interval so every source transaction is counted once.
    // Business-day bounds (00:00 Baghdad), so a cash movement at 01:00 local
    // time lands on its own local day instead of the previous UTC day.
    const periodStart = businessDayStartUtc(dateFrom);
    const periodEndExclusive = businessDayEndUtcExclusive(dateTo);
    const [cashInflows, cashOutflows] = await Promise.all([
      db.select({
        transactionType: schema.cashRegisterTransactions.transactionType,
        total: sql<number>`COALESCE(SUM(${schema.cashRegisterTransactions.amountIQD}), 0)`,
        totalUSD: sql<number>`COALESCE(SUM(${schema.cashRegisterTransactions.amountUSD}), 0)`,
        count: count(),
      }).from(schema.cashRegisterTransactions).where(and(
        eq(schema.cashRegisterTransactions.storeId, storeId),
        eq(schema.cashRegisterTransactions.direction, "in"),
        gte(schema.cashRegisterTransactions.createdAt, periodStart),
        lt(schema.cashRegisterTransactions.createdAt, periodEndExclusive),
        sql`(${schema.cashRegisterTransactions.amountIQD} > 0 OR ${schema.cashRegisterTransactions.amountUSD} > 0)`,
      )).groupBy(schema.cashRegisterTransactions.transactionType),
      db.select({
        transactionType: schema.cashRegisterTransactions.transactionType,
        total: sql<number>`COALESCE(SUM(${schema.cashRegisterTransactions.amountIQD}), 0)`,
        totalUSD: sql<number>`COALESCE(SUM(${schema.cashRegisterTransactions.amountUSD}), 0)`,
        count: count(),
      }).from(schema.cashRegisterTransactions).where(and(
        eq(schema.cashRegisterTransactions.storeId, storeId),
        eq(schema.cashRegisterTransactions.direction, "out"),
        gte(schema.cashRegisterTransactions.createdAt, periodStart),
        lt(schema.cashRegisterTransactions.createdAt, periodEndExclusive),
        sql`(${schema.cashRegisterTransactions.amountIQD} > 0 OR ${schema.cashRegisterTransactions.amountUSD} > 0)`,
      )).groupBy(schema.cashRegisterTransactions.transactionType),
    ]);

    // USD uses its recorded cents, independently of IQD; never use currency
    // labels or exchange rates to infer either side of a mixed-currency row.
    const roundUSD = (amount: number) => Math.round(amount * 100) / 100;
    const inflows = cashInflows.map((entry) => ({
      type: entry.transactionType,
      total: Number(entry.total) || 0,
      totalUSD: roundUSD(Number(entry.totalUSD) || 0),
      count: Number(entry.count) || 0,
    }));
    const outflows = cashOutflows.map((entry) => ({
      type: entry.transactionType,
      total: Number(entry.total) || 0,
      totalUSD: roundUSD(Number(entry.totalUSD) || 0),
      count: Number(entry.count) || 0,
    }));
    const totalIn = inflows.reduce((total, entry) => total + entry.total, 0);
    const totalOut = outflows.reduce((total, entry) => total + entry.total, 0);
    const totalInUSD = roundUSD(inflows.reduce((total, entry) => total + entry.totalUSD, 0));
    const totalOutUSD = roundUSD(outflows.reduce((total, entry) => total + entry.totalUSD, 0));

    return {
      inflows,
      outflows,
      totalIn,
      totalOut,
      netFlow: totalIn - totalOut,
      totalInUSD,
      totalOutUSD,
      netFlowUSD: roundUSD(totalInUSD - totalOutUSD),
      period: { from: dateFrom, to: dateTo },
      // "direct" is the established export contract; values are now sourced
      // exclusively from cash_register_transactions rather than journal rows.
      source: "direct" as const,
    };
  }),

  // Receivables Report (all money owed to you)
  receivables: protectedProcedure.use(requirePermission("accountingView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;

    // Positive open debts owed to this store (لنا), never payables (علينا).
    const openDebts = await db.select({
      id: schema.debts.id,
      customerName: schema.debts.customerName,
      currency: schema.debts.currency,
      totalAmount: schema.debts.totalAmount,
      remainingAmount: schema.debts.remainingAmount,
      dueDate: schema.debts.dueDate,
    }).from(schema.debts)
      .where(and(
        eq(schema.debts.storeId, storeId),
        eq(schema.debts.direction, "receivable"),
        inArray(schema.debts.status, OPEN_RECEIVABLE_STATUSES),
        sql`${schema.debts.remainingAmount} > 0`,
      ))
      .orderBy(desc(schema.debts.createdAt));

    // Actual installment statuses: active/overdue are open; completed/cancelled are not.
    const openInstallments = await db.select({
      id: schema.installments.id,
      customerName: schema.installments.customerName,
      currency: schema.installments.currency,
      totalPrice: schema.installments.totalPrice,
      remainingAmount: schema.installments.remainingAmount,
      nextPaymentDate: schema.installments.nextPaymentDate,
      paidMonths: schema.installments.paidMonths,
      numberOfMonths: schema.installments.numberOfMonths,
    }).from(schema.installments)
      .where(and(
        eq(schema.installments.storeId, storeId),
        inArray(schema.installments.status, OPEN_RECEIVABLE_STATUSES),
        sql`${schema.installments.remainingAmount} > 0`,
      ))
      .orderBy(desc(schema.installments.createdAt));

    const deliveryPending = await db.select({
      id: schema.deliveryCompanies.id,
      name: schema.deliveryCompanies.name,
      pendingBalanceDinar: schema.deliveryCompanies.pendingBalanceDinar,
    }).from(schema.deliveryCompanies)
      .where(and(eq(schema.deliveryCompanies.storeId, storeId), sql`pending_balance_dinar > 0`));

    return buildReceivablesReport(openDebts, openInstallments, deliveryPending);
  }),

  statements: router({
    supplierPage: protectedProcedure.use(requirePermission("accountingView")).input(supplierStatementPageInput).query(async ({ctx,input})=>{
      const tidb = await statementUsesTiDB(db);
      return db.transaction(async tx=>{
        const storeId=ctx.user.storeId;
        const [supplier]=await tx.select({id:schema.suppliers.id,name:schema.suppliers.name}).from(schema.suppliers).where(and(eq(schema.suppliers.storeId,storeId),eq(schema.suppliers.id,input.supplierId))).limit(1);
        if(!supplier)throw new TRPCError({code:'NOT_FOUND',message:'المورد غير موجود في متجرك'});
        return {supplier,...await readSupplierStatementPage(tx,storeId,input,await supplierOpening(tx,storeId,supplier.id))};
      },tidb ? {isolationLevel:'repeatable read'} : {isolationLevel:'repeatable read',accessMode:'read only'});
    }),
    /**
     * Customer directory for the statements page. Aggregated in SQL so it is
     * complete for any store size (the page previously fetched a capped list
     * of invoices, which the server rejected). Posted invoices only; open debt
     * and installment balances are kept per currency and never summed across
     * IQD and USD.
     */
    customers: protectedProcedure.use(requirePermission("accountingView"))
      .input(z.object({customerProfileId:z.string().trim().min(1).max(64)}).strict().optional())
      .query(async ({ ctx, input }) => {
      const storeId = ctx.user.storeId;
      if (customerDirectoryEnabled()) {
        const { loadProfileStatementDirectory } = await import("./customerStatementDirectory");
        return loadProfileStatementDirectory(storeId, input?.customerProfileId);
      }
      if (input?.customerProfileId) throw new TRPCError({code:"PRECONDITION_FAILED",message:"دليل العملاء غير مفعّل"});
      const [salesRows, itemRows, debtRows, installmentRows] = await Promise.all([
        db.select({
          name: sales.customerName,
          invoices: sql<number>`COUNT(*)`,
          totalIQD: sql<number>`COALESCE(SUM(${sales.totalPriceDinar}), 0)`,
          totalUSD: sql<number>`COALESCE(SUM(${sales.totalPriceUSD}), 0)`,
          lastSaleDate: sql<string | null>`MAX(${sales.saleDate})`,
        }).from(sales)
          .where(and(eq(sales.storeId, storeId), eq(sales.status, "posted")))
          .groupBy(sales.customerName),
        db.select({
          name: sales.customerName,
          units: sql<number>`COALESCE(SUM(${saleItems.quantity} - ${saleItems.returnedQuantity}), 0)`,
        }).from(saleItems)
          .innerJoin(sales, and(eq(saleItems.saleId, sales.id), eq(sales.storeId, storeId)))
          .where(and(eq(saleItems.storeId, storeId), eq(sales.status, "posted")))
          .groupBy(sales.customerName),
        db.select({
          name: debts.customerName,
          currency: debts.currency,
          remaining: sql<number>`COALESCE(SUM(${debts.remainingAmount}), 0)`,
          records: sql<number>`COALESCE(SUM(CASE WHEN ${debts.remainingAmount} > 0 THEN 1 ELSE 0 END), 0)`,
        }).from(debts)
          // Same basis as debts.stats (remaining across the store's debts owed
          // to us) so the statements directory and the Debts page always agree.
          .where(and(eq(debts.storeId, storeId), eq(debts.direction, "receivable")))
          .groupBy(debts.customerName, debts.currency),
        db.select({
          name: installments.customerName,
          currency: installments.currency,
          remaining: sql<number>`COALESCE(SUM(${installments.remainingAmount}), 0)`,
          records: sql<number>`COUNT(*)`,
        }).from(installments)
          // Same basis as installments.stats: active and overdue contracts.
          .where(and(eq(installments.storeId, storeId), inArray(installments.status, ["active", "overdue"])))
          .groupBy(installments.customerName, installments.currency),
      ]);
      type Balance = { IQD: number; USD: number };
      type CustomerSummary = {
        name: string; invoices: number; units: number; lastSaleDate: string | null;
        salesTotal: Balance; openDebt: Balance; openInstallments: Balance; openRecords: number;
        statementKey?: string; identityKind?: "profile" | "legacy_name";
        customerProfileId?: string | null; customerName?: string; publicCode?: string | null; identityLabel?: string;
      };
      const zero = (): Balance => ({ IQD: 0, USD: 0 });
      const byName = new Map<string, CustomerSummary>();
      const entry = (rawName: string | null) => {
        const name = (rawName || "").trim() || "عميل غير معروف";
        let row = byName.get(name);
        if (!row) {
          row = { name, invoices: 0, units: 0, lastSaleDate: null, salesTotal: zero(), openDebt: zero(), openInstallments: zero(), openRecords: 0 };
          byName.set(name, row);
        }
        return row;
      };
      const currencyKey = (currency: string | null) => (currency === "USD" ? "USD" : "IQD");
      for (const row of salesRows) {
        const customer = entry(row.name);
        customer.invoices += Number(row.invoices) || 0;
        customer.salesTotal.IQD += Number(row.totalIQD) || 0;
        customer.salesTotal.USD += Number(row.totalUSD) || 0;
        if (row.lastSaleDate && (!customer.lastSaleDate || row.lastSaleDate > customer.lastSaleDate)) customer.lastSaleDate = row.lastSaleDate;
      }
      for (const row of itemRows) entry(row.name).units += Math.max(0, Number(row.units) || 0);
      for (const row of debtRows) {
        const customer = entry(row.name);
        customer.openDebt[currencyKey(row.currency)] += Number(row.remaining) || 0;
        customer.openRecords += Number(row.records) || 0;
      }
      for (const row of installmentRows) {
        const customer = entry(row.name);
        customer.openInstallments[currencyKey(row.currency)] += Number(row.remaining) || 0;
        customer.openRecords += Number(row.records) || 0;
      }
      const round = (balance: Balance): Balance => ({ IQD: Math.round(balance.IQD), USD: Math.round(balance.USD * 100) / 100 });
      return Array.from(byName.values())
        .map((customer) => ({ ...customer, salesTotal: round(customer.salesTotal), openDebt: round(customer.openDebt), openInstallments: round(customer.openInstallments) }))
        .sort((a, b) => (b.lastSaleDate || "").localeCompare(a.lastSaleDate || "") || a.name.localeCompare(b.name, "ar"));
    }),
    customer: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
      customerName: z.string().max(255).optional(),
      customerProfileId: z.string().trim().min(1).max(64).optional(),
      page: customerStatementPage.optional(),
      dateFrom: z.string().optional().refine(value => value === undefined || isCanonicalFinancialDate(value), { message: "تاريخ البداية يجب أن يكون تاريخاً صحيحاً بصيغة YYYY-MM-DD" }),
      dateTo: z.string().optional().refine(value => value === undefined || isCanonicalFinancialDate(value), { message: "تاريخ النهاية يجب أن يكون تاريخاً صحيحاً بصيغة YYYY-MM-DD" }),
    }).refine(input => input.customerProfileId !== undefined || input.customerName !== undefined, {
      message: "اختر ملف عميل أو مجموعة اسم تاريخي",
    }).superRefine((value, issue) => {
      if (value.dateFrom && value.dateTo && value.dateFrom > value.dateTo) {
        issue.addIssue({ code: z.ZodIssueCode.custom, path: ["dateTo"], message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية" });
      }
    })).query(async ({ input, ctx }) => {
      const readStatement = async (reader: Pick<typeof db, "select" | "execute">) => {
        const storeId = ctx.user.storeId;
        const directoryEnabled = customerDirectoryEnabled();
        let identity: StatementIdentity | undefined;
        let customerName = input.customerName ?? "";
        if (input.customerProfileId) {
          if (!directoryEnabled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل العملاء غير مفعّل" });
          const { storeCustomers } = await import("../drizzle/customerDirectorySchema");
          const [profile] = await reader.select({ id: storeCustomers.id, name: storeCustomers.name, publicCode: storeCustomers.publicCode })
            .from(storeCustomers).where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.id, input.customerProfileId))).limit(1);
          if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "ملف العميل غير موجود في متجرك" });
          customerName = profile.name;
          identity = {
            statementKey: `profile:${profile.id}`, identityKind: "profile", customerProfileId: profile.id,
            customerName, publicCode: profile.publicCode, identityLabel: "ملف عميل محدد",
          };
        } else if (directoryEnabled) {
          const { legacyStatementIdentity } = await import("./customerStatementDirectory");
          identity = legacyStatementIdentity(customerName);
        } else if (!customerName) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "اسم العميل مطلوب" });
        }
        // ON: only explicit links belong to a profile. Name requests select
        // unlinked historical buckets, never a phone/name identity fallback.
        const debtScope = and(
          eq(debts.storeId, storeId), eq(debts.direction, "receivable"),
          input.customerProfileId ? eq(debts.customerProfileId, input.customerProfileId) : eq(debts.customerName, customerName),
          directoryEnabled && !input.customerProfileId ? sql`${debts.customerProfileId} IS NULL` : undefined,
        );
        const installmentScope = and(eq(installments.storeId, storeId), eq(installments.customerName, customerName));
        // Ownership links and monetary evidence use the same snapshot. The
        // directory helper otherwise reads from the global connection pool.
        const identityInstallments = directoryEnabled
          ? (await import("./customerStatementDirectory")).loadIdentityStatementInstallments(storeId, input.customerProfileId, customerName, reader)
          : reader.select().from(installments).where(installmentScope);
        const [customerDebts, customerInstallments] = await Promise.all([
          // Select only the statement's historical fields: OFF must not require
          // the newly introduced provenance column on an unmigrated database.
          reader.select({
            id: debts.id, currency: debts.currency, totalAmount: debts.totalAmount,
            paidAmount: debts.paidAmount, remainingAmount: debts.remainingAmount,
            legacyOpeningTotalAmount: debts.legacyOpeningTotalAmount,
          }).from(debts).where(debtScope),
          identityInstallments,
        ]);
        const executor = { execute: reader.execute.bind(reader) };
        const sources = { debts: customerDebts, installments: customerInstallments };
        const statement = input.page === undefined
          ? await readCustomerStatementPeriod(executor, storeId, sources, input)
          : await readCustomerStatementPage(executor, storeId, sources, input);
        return { customerName, ...identity, ...statement };
      };
      // TiDB rejects START TRANSACTION READ ONLY. Retain the MySQL guard
      // elsewhere and expose only SELECT on the same snapshot on both engines.
      const tidb = await statementUsesTiDB(db);
      return db.transaction(tx => readStatement(Object.freeze({ select: tx.select.bind(tx), execute: tx.execute.bind(tx) })),
        tidb ? { isolationLevel: "repeatable read" }
          : { isolationLevel: "repeatable read", accessMode: "read only" });
    }),
    supplier: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
      supplierId: z.string(),
      dateFrom: accountingDate.optional(),
      dateTo: accountingDate.optional(),
      page: customerStatementPage.optional(),
    }).refine(orderedFromTo, rangeOrderMessage)).query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      const tidb = await statementUsesTiDB(db);
      return db.transaction(async tx => {
          const [supplier] = await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name, balanceIQD: schema.suppliers.balanceIQD, balanceUSD: schema.suppliers.balanceUSD }).from(schema.suppliers)
            .where(and(eq(schema.suppliers.id, input.supplierId), eq(schema.suppliers.storeId, storeId))).limit(1);
          if (!supplier) throw new TRPCError({ code: "NOT_FOUND", message: "المورد غير موجود في متجرك" });
          const opening = await supplierOpening(tx, storeId, supplier.id);
          const statement = input.page === undefined
            ? await readSupplierStatementPeriod(tx, storeId, input, opening)
            : await readSupplierStatementPage(tx, storeId, { ...input, page: input.page }, opening);
          if (input.page === undefined) {
            const paymentIds = statement.entries.filter(row => row.type === "payment").map(row => row.referenceId);
            const [payments, reversals] = paymentIds.length ? await Promise.all([
              tx.select().from(supplierPayments).where(and(eq(supplierPayments.storeId, storeId), eq(supplierPayments.supplierId, supplier.id), inArray(supplierPayments.id, paymentIds))),
              tx.select().from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId, storeId), eq(schema.financialReversals.sourceType, "supplier_payment"), inArray(schema.financialReversals.sourceId, paymentIds))),
            ]) : [[], []];
            return buildSupplierPeriodReadModel(supplier, statement, payments, reversals);
          }
          return { supplier, ...statement };
        }, tidb ? { isolationLevel: "repeatable read" } : { isolationLevel: "repeatable read", accessMode: "read only" });
    }),
  }),
  periods: router({
    list: protectedProcedure.use(requirePermission("accountingView")).query(async ({ ctx }) => {
      return db.select().from(schema.accountingPeriods)
        .where(eq(schema.accountingPeriods.storeId, ctx.user.storeId))
        .orderBy(desc(schema.accountingPeriods.periodEnd));
    }),
    close: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
      periodStart: accountingDate,
      periodEnd: accountingDate,
      closingNotes: z.string().trim().max(1000).optional(),
    }).refine(value => isBusinessDateRangeOrdered(value.periodStart, value.periodEnd), rangeOrderMessage)).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
      assertAccountingPeriodOwner(ctx.user.role);
      // CSH-08: wait for every financial posting of this store that already passed the period check.
      await lockStoreFinance(ctx.user.storeId, tx);
      if (input.periodStart > input.periodEnd) throw new TRPCError({ code: "BAD_REQUEST", message: "بداية الفترة يجب أن تسبق نهايتها" });
      const [existing] = await tx.select().from(schema.accountingPeriods).where(and(
        eq(schema.accountingPeriods.storeId, ctx.user.storeId),
        eq(schema.accountingPeriods.periodStart, input.periodStart),
        eq(schema.accountingPeriods.periodEnd, input.periodEnd),
      )).limit(1);
      if (existing?.status === "closed") throw new TRPCError({ code: "CONFLICT", message: "هذه الفترة مقفلة بالفعل" });
      const [postedSales, cashSessions, reversals] = await Promise.all([
        tx.select({ total: sum(sales.totalPriceDinar), count: count() }).from(sales).where(and(
          eq(sales.storeId, ctx.user.storeId), eq(sales.status, "posted"), between(sales.saleDate, input.periodStart, input.periodEnd),
        )),
        tx.select({ difference: sum(schema.cashRegisterSessions.differenceIQD), count: count() }).from(schema.cashRegisterSessions).where(and(
          eq(schema.cashRegisterSessions.storeId, ctx.user.storeId), eq(schema.cashRegisterSessions.status, "closed"), between(schema.cashRegisterSessions.sessionDate, input.periodStart, input.periodEnd),
        )),
        tx.select({ count: count() }).from(schema.financialReversals).where(and(
          eq(schema.financialReversals.storeId, ctx.user.storeId), between(schema.financialReversals.reversalDate, input.periodStart, input.periodEnd),
        )),
      ]);
      const reconciliation = `تسوية الإقفال: ${Number(postedSales[0]?.count) || 0} فاتورة منشورة، مبيعات ${Number(postedSales[0]?.total) || 0} د.ع، ${Number(cashSessions[0]?.count) || 0} قاصة مغلقة، فرق قاصة ${Number(cashSessions[0]?.difference) || 0} د.ع، ${Number(reversals[0]?.count) || 0} عملية عكس.`;
      const closedAt = new Date();
      if (existing) {
        await tx.update(schema.accountingPeriods).set({ status: "closed", closingNotes: [existing.closingNotes, input.closingNotes, reconciliation].filter(Boolean).join("\n"), closedAt, closedBy: ctx.user.userId, updatedAt: closedAt })
          .where(and(eq(schema.accountingPeriods.id, existing.id), eq(schema.accountingPeriods.storeId, ctx.user.storeId)));
        return { id: existing.id, reconciliation };
      }
      const id = nanoid();
      await tx.insert(schema.accountingPeriods).values({ id, storeId: ctx.user.storeId, periodStart: input.periodStart, periodEnd: input.periodEnd, status: "closed", closingNotes: [input.closingNotes, reconciliation].filter(Boolean).join("\n"), closedAt, closedBy: ctx.user.userId, updatedAt: closedAt });
      return { id, reconciliation };
    })),
    reopen: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
      id: z.string(),
      reason: z.string().trim().min(3).max(1000),
    })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
      assertAccountingPeriodOwner(ctx.user.role);
      await lockStoreFinance(ctx.user.storeId, tx);
      const [period] = await tx.select().from(schema.accountingPeriods).where(and(
        eq(schema.accountingPeriods.id, input.id),
        eq(schema.accountingPeriods.storeId, ctx.user.storeId),
      )).limit(1);
      if (!period) throw new TRPCError({ code: "NOT_FOUND", message: "الفترة المحاسبية غير موجودة في متجرك" });
      if (period.status !== "closed") throw new TRPCError({ code: "BAD_REQUEST", message: "الفترة مفتوحة بالفعل" });
      const reopenedAt = new Date();
      const reopeningNote = `إعادة فتح ${reopenedAt.toISOString()} — ${ctx.user.userId}: ${input.reason}`;
      await tx.update(schema.accountingPeriods).set({ status: "open", reopenedAt, reopenedBy: ctx.user.userId, reopenReason: input.reason, closingNotes: [period.closingNotes, reopeningNote].filter(Boolean).join("\n"), updatedAt: reopenedAt })
        .where(and(eq(schema.accountingPeriods.id, period.id), eq(schema.accountingPeriods.storeId, ctx.user.storeId), eq(schema.accountingPeriods.status, "closed")));
      return { success: true };
    })),
  }),

  decisionToday: protectedProcedure.use(requirePermission("accountingView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const today = businessDate();
    const [salesToday, cashSalesToday, lowStock, readyMaintenance, openCashSession, overdueDebts, overdueInstallments, deliveryReceivable] = await Promise.all([
      db.select({ total: sum(sales.totalPriceDinar), count: count() }).from(sales).where(and(eq(sales.storeId, storeId), eq(sales.status, "posted"), eq(sales.saleDate, today))),
      db.select({ total: sum(sales.totalPriceDinar), count: count() }).from(sales).where(and(eq(sales.storeId, storeId), eq(sales.status, "posted"), eq(sales.saleDate, today), eq(sales.saleType, "cash"))),
      db.select({ count: count() }).from(inventory).where(and(eq(inventory.storeId, storeId), eq(inventory.status, "in_stock"), sql`${inventory.minQuantity} > 0`, sql`${inventory.quantity} <= ${inventory.minQuantity}`)),
      db.select({ count: count() }).from(externalMaintenance).where(and(eq(externalMaintenance.storeId, storeId), eq(externalMaintenance.status, "completed"))),
      getLiveTillBalance(storeId),
      // Grouped by currency: IQD and USD overdue balances are never summed.
      db.select({ currency: debts.currency, total: sum(debts.remainingAmount), count: count() }).from(debts).where(and(eq(debts.storeId, storeId), eq(debts.direction, "receivable"), inArray(debts.status, OPEN_RECEIVABLE_STATUSES), sql`${debts.remainingAmount} > 0`, sql`${debts.dueDate} < ${today}`)).groupBy(debts.currency),
      db.select({ currency: installments.currency, total: sum(installments.remainingAmount), count: count() }).from(installments).where(and(eq(installments.storeId, storeId), inArray(installments.status, OPEN_RECEIVABLE_STATUSES), sql`${installments.remainingAmount} > 0`, sql`${installments.nextPaymentDate} < ${today}`)).groupBy(installments.currency),
      db.select({ total: sum(schema.deliveryCompanies.pendingBalanceDinar), count: count() }).from(schema.deliveryCompanies).where(and(eq(schema.deliveryCompanies.storeId, storeId), sql`${schema.deliveryCompanies.pendingBalanceDinar} > 0`)),
    ]);
    const till = describeSalesTill(openCashSession?.session ?? null, today);
    const overdueRows = [...overdueDebts, ...overdueInstallments];
    const isUsdRow = (row: { currency: string | null }) => (row.currency || "IQD").toUpperCase() === "USD";
    const overdueTotal = overdueRows.filter((row) => !isUsdRow(row)).reduce((total, row) => total + (Number(row.total) || 0), 0);
    const overdueTotalUSD = Math.round(overdueRows.filter(isUsdRow).reduce((total, row) => total + (Number(row.total) || 0), 0) * 100) / 100;
    const overdueCount = overdueRows.reduce((total, row) => total + (Number(row.count) || 0), 0);
    return {
      date: today,
      sales: { total: Number(salesToday[0]?.total) || 0, count: Number(salesToday[0]?.count) || 0, cash: Number(cashSalesToday[0]?.total) || 0 },
      cashRegister: {
        isOpen: !!openCashSession, state: till.state, sessionDate: till.sessionDate,
        readyForTransactions: till.state === "open",
        sessionId: openCashSession?.session.id ?? null, expectedBalance: openCashSession?.expectedIQD ?? 0,
      },
      receivables: { overdueTotal, overdueTotalUSD, overdueCount, deliveryPending: Number(deliveryReceivable[0]?.total) || 0 },
      operations: { lowStockCount: Number(lowStock[0]?.count) || 0, readyMaintenanceCount: Number(readyMaintenance[0]?.count) || 0 },
    };
  }),

});
