import { z } from "zod";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { db, schema } from "./db";
import {
  expenses,
  sales,
  saleItems,
  inventory,
  accessoriesSales,
  accessoriesInventory,
  externalMaintenance,
  dailyFinancialSummary,
  settings,
  returns,
} from "../drizzle/schema";
import {
  supplierPayments,
  debtPayments,
  installmentPayments,
  deliveryTransactions,
  debts,
  installments,
} from "../drizzle/schema";
import { eq, and, gte, lte, desc, sql, between, sum, count } from "drizzle-orm";
import { nanoid } from "nanoid";
import { addCashTransaction, addJournalEntry } from "./cashRegisterRouter";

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

export const accountingRouter = router({
  // ===== EXPENSES CRUD =====
  expenses: router({
    list: protectedProcedure.use(requirePermission("accountingView"))
      .input(
        z.object({
          startDate: z.string().optional(),
          endDate: z.string().optional(),
          category: z.string().optional(),
          limit: z.number().default(50),
          offset: z.number().default(0),
        })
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
          items,
          total: totalResult[0]?.count || 0,
        };
      }),

    create: protectedProcedure.use(requirePermission("accountingManage"))
      .input(
        z.object({
          category: z.string(),
          description: z.string().optional(),
          amountDinar: z.number().min(0),
          amountUSD: z.number().optional(),
          expenseDate: z.string(),
          paymentMethod: z.string().optional(),
          reference: z.string().optional(),
          isRecurring: z.boolean().optional(),
          recurringPeriod: z.string().optional(),
          notes: z.string().optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const id = nanoid();
        await db.insert(expenses).values({
          id,
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          category: input.category,
          description: input.description,
          amountDinar: input.amountDinar,
          amountUSD: input.amountUSD?.toString() || "0",
          expenseDate: input.expenseDate,
          paymentMethod: input.paymentMethod || "cash",
          reference: input.reference,
          isRecurring: input.isRecurring || false,
          recurringPeriod: input.recurringPeriod,
          notes: input.notes,
        });
        // Auto-register in cash register and journal
        try {
          await addCashTransaction({
            storeId: ctx.user.storeId,
            userId: ctx.user.userId,
            transactionType: "expense",
            direction: "out",
            amountIQD: input.amountDinar,
            amountUSD: input.amountUSD || 0,
            description: `مصروف: ${input.description || input.category}`,
            referenceType: "expense",
            referenceId: id,
          });
          const catLabels: Record<string, string> = { rent: "إيجار", electricity: "كهرباء", internet: "إنترنت", salaries: "رواتب", supplies: "مستلزمات", marketing: "تسويق", maintenance_shop: "صيانة المحل", transport: "نقل", taxes: "ضرائب", other: "أخرى" };
          await addJournalEntry({
            storeId: ctx.user.storeId,
            userId: ctx.user.userId,
            entryType: "expense",
            description: `مصروف ${catLabels[input.category] || input.category}: ${input.description || ""} — ${input.amountDinar.toLocaleString()} IQD`,
            creditAmountIQD: input.amountDinar,
            creditAmountUSD: input.amountUSD || 0,
            referenceType: "expense",
            referenceId: id,
          });
        } catch (e) { console.error('[Cash/Journal expense error]', e); }

        return { id };
      }),

    update: protectedProcedure.use(requirePermission("accountingManage"))
      .input(
        z.object({
          id: z.string(),
          category: z.string().optional(),
          description: z.string().optional(),
          amountDinar: z.number().min(0).optional(),
          amountUSD: z.number().optional(),
          expenseDate: z.string().optional(),
          paymentMethod: z.string().optional(),
          reference: z.string().optional(),
          isRecurring: z.boolean().optional(),
          recurringPeriod: z.string().optional(),
          notes: z.string().optional(),
        })
      )
      .mutation(async ({ input, ctx }) => {
        const { id, ...updateData } = input;
        const updateValues: any = {};
        if (updateData.category !== undefined) updateValues.category = updateData.category;
        if (updateData.description !== undefined) updateValues.description = updateData.description;
        if (updateData.amountDinar !== undefined) updateValues.amountDinar = updateData.amountDinar;
        if (updateData.amountUSD !== undefined) updateValues.amountUSD = updateData.amountUSD.toString();
        if (updateData.expenseDate !== undefined) updateValues.expenseDate = updateData.expenseDate;
        if (updateData.paymentMethod !== undefined) updateValues.paymentMethod = updateData.paymentMethod;
        if (updateData.reference !== undefined) updateValues.reference = updateData.reference;
        if (updateData.isRecurring !== undefined) updateValues.isRecurring = updateData.isRecurring;
        if (updateData.recurringPeriod !== undefined) updateValues.recurringPeriod = updateData.recurringPeriod;
        if (updateData.notes !== undefined) updateValues.notes = updateData.notes;

        await db.update(expenses).set(updateValues)
          .where(and(eq(expenses.id, id), eq(expenses.storeId, ctx.user.storeId)));
        return { success: true };
      }),

    delete: protectedProcedure.use(requirePermission("accountingManage"))
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input, ctx }) => {
        await db.delete(expenses)
          .where(and(eq(expenses.id, input.id), eq(expenses.storeId, ctx.user.storeId)));
        return { success: true };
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
          startDate: z.string(),
          endDate: z.string(),
        })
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
    // Daily report - real-time calculation
    daily: protectedProcedure.use(requirePermission("reportsView"))
      .input(z.object({ date: z.string() }))
      .query(async ({ input, ctx }) => {
        const { date } = input;

        // Phone sales revenue for the day
        const phoneSalesResult = await db
          .select({
            totalDinar: sum(sales.totalPriceDinar),
            totalUSD: sum(sales.totalPriceUSD),
            count: count(),
          })
          .from(sales)
          .where(and(eq(sales.storeId, ctx.user.storeId), eq(sales.saleDate, date)));

        // Phone sales cost (purchase cost of sold items)
        const phoneCostResult = await db
          .select({
            totalCost: sum(saleItems.purchaseCostDinar),
          })
          .from(saleItems)
          .innerJoin(sales, eq(saleItems.saleId, sales.id))
          .where(and(eq(sales.storeId, ctx.user.storeId), eq(sales.saleDate, date)));

        // Accessories sales revenue
        const accessoriesSalesResult = await db
          .select({
            totalRevenue: sum(accessoriesSales.totalPrice),
            count: count(),
          })
          .from(accessoriesSales)
          .where(and(eq(accessoriesSales.storeId, ctx.user.storeId), eq(accessoriesSales.saleDate, date)));

        // Accessories cost
        const accessoriesCostResult = await db
          .select({
            totalCost: sql<number>`SUM(${accessoriesSales.quantity} * (
              SELECT ${accessoriesInventory.purchasePriceDinar} 
              FROM ${accessoriesInventory} 
              WHERE ${accessoriesInventory.id} = ${accessoriesSales.inventoryItemId}
            ))`,
          })
          .from(accessoriesSales)
          .where(and(eq(accessoriesSales.storeId, ctx.user.storeId), eq(accessoriesSales.saleDate, date)));

        // External maintenance revenue
        const extMaintenanceResult = await db
          .select({
            totalRevenue: sum(externalMaintenance.chargeAmount),
            totalCost: sql<number>`SUM(${externalMaintenance.partsCost} + ${externalMaintenance.laborCost})`,
            count: count(),
          })
          .from(externalMaintenance)
          .where(and(eq(externalMaintenance.storeId, ctx.user.storeId), eq(externalMaintenance.completedDate, date)));

        // Returns for the day
        const returnsResult = await db
          .select({
            totalRefund: sum(returns.refundAmountDinar),
            count: count(),
          })
          .from(returns)
          .where(and(eq(returns.storeId, ctx.user.storeId), eq(returns.returnDate, date)));

        // Expenses for the day
        const expensesResult = await db
          .select({
            totalDinar: sum(expenses.amountDinar),
          })
          .from(expenses)
          .where(and(eq(expenses.storeId, ctx.user.storeId), eq(expenses.expenseDate, date)));

        const phoneSalesRevenue = Number(phoneSalesResult[0]?.totalDinar) || 0;
        const phoneSalesRevenueUSD = Number(phoneSalesResult[0]?.totalUSD) || 0;
        const phoneSalesCount = Number(phoneSalesResult[0]?.count) || 0;
        const phoneCost = Number(phoneCostResult[0]?.totalCost) || 0;
        const accessoriesRevenue = Number(accessoriesSalesResult[0]?.totalRevenue) || 0;
        const accessoriesCount = Number(accessoriesSalesResult[0]?.count) || 0;
        const accessoriesCost = Number(accessoriesCostResult[0]?.totalCost) || 0;
        const extMaintenanceRevenue = Number(extMaintenanceResult[0]?.totalRevenue) || 0;
        const extMaintenanceCost = Number(extMaintenanceResult[0]?.totalCost) || 0;
        const extMaintenanceCount = Number(extMaintenanceResult[0]?.count) || 0;
        const totalExpenses = Number(expensesResult[0]?.totalDinar) || 0;
        const totalRefunds = Number(returnsResult[0]?.totalRefund) || 0;
        const returnsCount = Number(returnsResult[0]?.count) || 0;

        const totalRevenue = phoneSalesRevenue + accessoriesRevenue + extMaintenanceRevenue - totalRefunds;
        const totalCost = phoneCost + accessoriesCost + extMaintenanceCost;
        const grossProfit = totalRevenue - totalCost;
        const netProfit = grossProfit - totalExpenses;

        return {
          date,
          revenue: {
            phoneSales: phoneSalesRevenue,
            phoneSalesUSD: phoneSalesRevenueUSD,
            accessories: accessoriesRevenue,
            externalMaintenance: extMaintenanceRevenue,
            returns: totalRefunds,
            total: totalRevenue,
          },
          costs: {
            phonePurchase: phoneCost,
            accessories: accessoriesCost,
            externalMaintenance: extMaintenanceCost,
            expenses: totalExpenses,
            total: totalCost + totalExpenses,
          },
          profit: {
            gross: grossProfit,
            net: netProfit,
            margin: totalRevenue > 0 ? ((netProfit / totalRevenue) * 100).toFixed(1) : "0",
          },
          counts: {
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
          startDate: z.string(),
          endDate: z.string(),
        })
      )
      .query(async ({ input, ctx }) => {
        const { startDate, endDate } = input;

        // Phone sales
        const phoneSalesResult = await db
          .select({
            totalDinar: sum(sales.totalPriceDinar),
            totalUSD: sum(sales.totalPriceUSD),
            count: count(),
          })
          .from(sales)
          .where(
            and(eq(sales.storeId, ctx.user.storeId), gte(sales.saleDate, startDate), lte(sales.saleDate, endDate))
          );

        // Phone cost
        const phoneCostResult = await db
          .select({
            totalCost: sum(saleItems.purchaseCostDinar),
          })
          .from(saleItems)
          .innerJoin(sales, eq(saleItems.saleId, sales.id))
          .where(
            and(eq(sales.storeId, ctx.user.storeId), gte(sales.saleDate, startDate), lte(sales.saleDate, endDate))
          );

        // Accessories
        const accessoriesResult = await db
          .select({
            totalRevenue: sum(accessoriesSales.totalPrice),
            count: count(),
          })
          .from(accessoriesSales)
          .where(
            and(
              eq(accessoriesSales.storeId, ctx.user.storeId),
              gte(accessoriesSales.saleDate, startDate),
              lte(accessoriesSales.saleDate, endDate)
            )
          );

        // Accessories cost
        const accessoriesCostResult = await db
          .select({
            totalCost: sql<number>`SUM(${accessoriesSales.quantity} * (
              SELECT ${accessoriesInventory.purchasePriceDinar} 
              FROM ${accessoriesInventory} 
              WHERE ${accessoriesInventory.id} = ${accessoriesSales.inventoryItemId}
            ))`,
          })
          .from(accessoriesSales)
          .where(
            and(
              eq(accessoriesSales.storeId, ctx.user.storeId),
              gte(accessoriesSales.saleDate, startDate),
              lte(accessoriesSales.saleDate, endDate)
            )
          );

        // External maintenance
        const extMaintenanceResult = await db
          .select({
            totalRevenue: sum(externalMaintenance.chargeAmount),
            totalCost: sql<number>`SUM(${externalMaintenance.partsCost} + ${externalMaintenance.laborCost})`,
            count: count(),
          })
          .from(externalMaintenance)
          .where(
            and(
              eq(externalMaintenance.storeId, ctx.user.storeId),
              gte(externalMaintenance.completedDate, startDate),
              lte(externalMaintenance.completedDate, endDate)
            )
          );

        // Returns
        const returnsResult = await db
          .select({
            totalRefund: sum(returns.refundAmountDinar),
            count: count(),
          })
          .from(returns)
          .where(
            and(
              eq(returns.storeId, ctx.user.storeId),
              gte(returns.returnDate, startDate),
              lte(returns.returnDate, endDate)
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
            and(eq(sales.storeId, ctx.user.storeId), gte(sales.saleDate, startDate), lte(sales.saleDate, endDate))
          )
          .groupBy(sales.saleDate)
          .orderBy(sales.saleDate);

        const phoneSalesRevenue = Number(phoneSalesResult[0]?.totalDinar) || 0;
        const phoneSalesRevenueUSD = Number(phoneSalesResult[0]?.totalUSD) || 0;
        const phoneSalesCount = Number(phoneSalesResult[0]?.count) || 0;
        const phoneCost = Number(phoneCostResult[0]?.totalCost) || 0;
        const accessoriesRevenue = Number(accessoriesResult[0]?.totalRevenue) || 0;
        const accessoriesCost = Number(accessoriesCostResult[0]?.totalCost) || 0;
        const accessoriesCount = Number(accessoriesResult[0]?.count) || 0;
        const extMaintenanceRevenue = Number(extMaintenanceResult[0]?.totalRevenue) || 0;
        const extMaintenanceCost = Number(extMaintenanceResult[0]?.totalCost) || 0;
        const extMaintenanceCount = Number(extMaintenanceResult[0]?.count) || 0;
        const totalExpenses = Number(expensesResult[0]?.totalDinar) || 0;
        const totalRefunds = Number(returnsResult[0]?.totalRefund) || 0;
        const returnsCount = Number(returnsResult[0]?.count) || 0;

        const totalRevenue = phoneSalesRevenue + accessoriesRevenue + extMaintenanceRevenue - totalRefunds;
        const totalCost = phoneCost + accessoriesCost + extMaintenanceCost;
        const grossProfit = totalRevenue - totalCost;
        const netProfit = grossProfit - totalExpenses;

        return {
          period: { startDate, endDate },
          revenue: {
            phoneSales: phoneSalesRevenue,
            phoneSalesUSD: phoneSalesRevenueUSD,
            accessories: accessoriesRevenue,
            externalMaintenance: extMaintenanceRevenue,
            returns: totalRefunds,
            total: totalRevenue,
          },
          costs: {
            phonePurchase: phoneCost,
            accessories: accessoriesCost,
            externalMaintenance: extMaintenanceCost,
            expenses: totalExpenses,
            total: totalCost + totalExpenses,
          },
          profit: {
            gross: grossProfit,
            net: netProfit,
            margin: totalRevenue > 0 ? ((netProfit / totalRevenue) * 100).toFixed(1) : "0",
          },
          counts: {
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

    // Top selling items
    topItems: protectedProcedure.use(requirePermission("reportsView"))
      .input(
        z.object({
          startDate: z.string(),
          endDate: z.string(),
          limit: z.number().default(10),
        })
      )
      .query(async ({ input, ctx }) => {
        const topPhones = await db
          .select({
            model: saleItems.model,
            count: count(),
            totalRevenue: sum(saleItems.priceDinar),
            totalProfit: sql<number>`SUM(${saleItems.priceDinar} - ${saleItems.purchaseCostDinar})`,
          })
          .from(saleItems)
          .innerJoin(sales, eq(saleItems.saleId, sales.id))
          .where(
            and(
              eq(sales.storeId, ctx.user.storeId),
              gte(sales.saleDate, input.startDate),
              lte(sales.saleDate, input.endDate)
            )
          )
          .groupBy(saleItems.model)
          .orderBy(desc(count()))
          .limit(input.limit);

        return {
          phones: topPhones.map((p) => ({
            model: p.model,
            count: Number(p.count),
            revenue: Number(p.totalRevenue) || 0,
            profit: Number(p.totalProfit) || 0,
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
          })
          .from(saleItems)
          .where(eq(saleItems.saleId, input.saleId));

        return items.map((item) => ({
          ...item,
          profit: (item.sellingPrice || 0) - (item.purchaseCost || 0),
        }));
      }),
  }),

  // ===== DASHBOARD OVERVIEW =====
  overview: protectedProcedure.use(requirePermission("reportsView"))
    .input(
      z.object({
        period: z.enum(["today", "week", "month", "year"]).default("month"),
      })
    )
    .query(async ({ input, ctx }) => {
      const now = new Date();
      let startDate: string;
      const endDate = now.toISOString().split("T")[0];

      switch (input.period) {
        case "today":
          startDate = endDate;
          break;
        case "week":
          const weekAgo = new Date(now);
          weekAgo.setDate(weekAgo.getDate() - 7);
          startDate = weekAgo.toISOString().split("T")[0];
          break;
        case "month":
          const monthAgo = new Date(now);
          monthAgo.setMonth(monthAgo.getMonth() - 1);
          startDate = monthAgo.toISOString().split("T")[0];
          break;
        case "year":
          const yearAgo = new Date(now);
          yearAgo.setFullYear(yearAgo.getFullYear() - 1);
          startDate = yearAgo.toISOString().split("T")[0];
          break;
      }

      // Total revenue
      const salesResult = await db
        .select({
          totalDinar: sum(sales.totalPriceDinar),
          totalUSD: sum(sales.totalPriceUSD),
          count: count(),
        })
        .from(sales)
        .where(
          and(eq(sales.storeId, ctx.user.storeId), gte(sales.saleDate, startDate), lte(sales.saleDate, endDate))
        );

      // Total cost
      const costResult = await db
        .select({
          totalCost: sum(saleItems.purchaseCostDinar),
        })
        .from(saleItems)
        .innerJoin(sales, eq(saleItems.saleId, sales.id))
        .where(
          and(eq(sales.storeId, ctx.user.storeId), gte(sales.saleDate, startDate), lte(sales.saleDate, endDate))
        );

      // Accessories revenue
      const accResult = await db
        .select({
          totalRevenue: sum(accessoriesSales.totalPrice),
          count: count(),
        })
        .from(accessoriesSales)
        .where(
          and(
            eq(accessoriesSales.storeId, ctx.user.storeId),
            gte(accessoriesSales.saleDate, startDate),
            lte(accessoriesSales.saleDate, endDate)
          )
        );

      // External maintenance
      const extResult = await db
        .select({
          totalRevenue: sum(externalMaintenance.chargeAmount),
          totalCost: sql<number>`SUM(${externalMaintenance.partsCost} + ${externalMaintenance.laborCost})`,
          count: count(),
        })
        .from(externalMaintenance)
        .where(
          and(
            eq(externalMaintenance.storeId, ctx.user.storeId),
            gte(externalMaintenance.completedDate, startDate),
            lte(externalMaintenance.completedDate, endDate)
          )
        );

      // Accessories cost
      const accCostResult = await db
        .select({
          totalCost: sql<number>`SUM(${accessoriesSales.quantity} * (
            SELECT ${accessoriesInventory.purchasePriceDinar} 
            FROM ${accessoriesInventory} 
            WHERE ${accessoriesInventory.id} = ${accessoriesSales.inventoryItemId}
          ))`,
        })
        .from(accessoriesSales)
        .where(
          and(
            eq(accessoriesSales.storeId, ctx.user.storeId),
            gte(accessoriesSales.saleDate, startDate),
            lte(accessoriesSales.saleDate, endDate)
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

      // Returns (refunds) - deduct from revenue
      const returnsResult = await db
        .select({
          totalRefundDinar: sum(returns.refundAmountDinar),
          totalRefundUSD: sum(returns.refundAmountUSD),
          count: count(),
        })
        .from(returns)
        .where(
          and(
            eq(returns.storeId, ctx.user.storeId),
            gte(returns.returnDate, startDate),
            lte(returns.returnDate, endDate)
          )
        );

      const totalRefundsDinar = Number(returnsResult[0]?.totalRefundDinar) || 0;
      const totalRefundsUSD = Number(returnsResult[0]?.totalRefundUSD) || 0;
      const returnsCount = Number(returnsResult[0]?.count) || 0;

      const phoneRevenue = Number(salesResult[0]?.totalDinar) || 0;
      const phoneRevenueUSD = Number(salesResult[0]?.totalUSD) || 0;
      const phoneCost = Number(costResult[0]?.totalCost) || 0;
      const phoneSalesCount = Number(salesResult[0]?.count) || 0;
      const accRevenue = Number(accResult[0]?.totalRevenue) || 0;
      const accCost = Number(accCostResult[0]?.totalCost) || 0;
      const accCount = Number(accResult[0]?.count) || 0;
      const extRevenue = Number(extResult[0]?.totalRevenue) || 0;
      const extCost = Number(extResult[0]?.totalCost) || 0;
      const extCount = Number(extResult[0]?.count) || 0;
      const totalExpenses = Number(expResult[0]?.totalDinar) || 0;

      const totalRevenue = phoneRevenue + accRevenue + extRevenue - totalRefundsDinar;
      const totalCosts = phoneCost + accCost + extCost;
      const grossProfit = totalRevenue - totalCosts;
      const netProfit = grossProfit - totalExpenses;

      return {
        period: { startDate, endDate, type: input.period },
        revenue: {
          total: totalRevenue,
          phones: phoneRevenue,
          phonesUSD: phoneRevenueUSD,
          accessories: accRevenue,
          externalMaintenance: extRevenue,
        },
        costs: {
          total: totalCosts + totalExpenses,
          purchases: phoneCost,
          accessories: accCost,
          externalMaintenance: extCost,
          expenses: totalExpenses,
        },
        profit: {
          gross: grossProfit,
          net: netProfit,
          margin: totalRevenue > 0 ? ((netProfit / totalRevenue) * 100).toFixed(1) : "0",
        },
        returns: {
          totalDinar: totalRefundsDinar,
          totalUSD: totalRefundsUSD,
          count: returnsCount,
        },
        counts: {
          phoneSales: phoneSalesCount,
          accessories: accCount,
          externalMaintenance: extCount,
          returns: returnsCount,
        },
      };
    }),

  // P&L Report
  profitAndLoss: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const dateFrom = input?.dateFrom || "2020-01-01";
    const dateTo = input?.dateTo || new Date().toISOString().split("T")[0];

    // Revenue: phone sales
    const [salesRev] = await db.select({
      total: sum(sales.totalPriceDinar),
      count: count(),
    }).from(sales).where(and(eq(sales.storeId, storeId), gte(sales.saleDate, dateFrom), lte(sales.saleDate, dateTo)));

    // Revenue: accessories sales
    const [accRev] = await db.select({
      total: sum(accessoriesSales.totalPrice),
      count: count(),
    }).from(accessoriesSales).where(and(eq(accessoriesSales.storeId, storeId), gte(accessoriesSales.saleDate, dateFrom), lte(accessoriesSales.saleDate, dateTo)));

    // Revenue: external maintenance (use completedDate for consistency)
    const [maintRev] = await db.select({
      total: sum(externalMaintenance.chargeAmount),
      count: count(),
    }).from(externalMaintenance).where(and(eq(externalMaintenance.storeId, storeId), gte(externalMaintenance.completedDate, dateFrom), lte(externalMaintenance.completedDate, dateTo)));

    // Cost: COGS from sold items (consistent with overview)
    const [phoneCOGS] = await db.select({
      total: sum(saleItems.purchaseCostDinar),
    }).from(saleItems).innerJoin(sales, eq(saleItems.saleId, sales.id))
      .where(and(eq(sales.storeId, storeId), gte(sales.saleDate, dateFrom), lte(sales.saleDate, dateTo)));

    // Cost: accessories COGS
    const [accCOGS] = await db.select({
      totalCost: sql<number>`SUM(${accessoriesSales.quantity} * (
        SELECT ${accessoriesInventory.purchasePriceDinar} 
        FROM ${accessoriesInventory} 
        WHERE ${accessoriesInventory.id} = ${accessoriesSales.inventoryItemId}
      ))`,
    }).from(accessoriesSales).where(and(eq(accessoriesSales.storeId, storeId), gte(accessoriesSales.saleDate, dateFrom), lte(accessoriesSales.saleDate, dateTo)));

    // Cost: external maintenance
    const [maintCost] = await db.select({
      total: sql<number>`SUM(${externalMaintenance.partsCost} + ${externalMaintenance.laborCost})`,
    }).from(externalMaintenance).where(and(eq(externalMaintenance.storeId, storeId), gte(externalMaintenance.completedDate, dateFrom), lte(externalMaintenance.completedDate, dateTo)));

    // Returns (deduct from revenue)
    const [returnsResult] = await db.select({
      totalRefund: sum(returns.refundAmountDinar),
      count: count(),
    }).from(returns).where(and(eq(returns.storeId, storeId), gte(returns.returnDate, dateFrom), lte(returns.returnDate, dateTo)));

    // Expenses by category
    const expensesByCategory = await db.select({
      category: expenses.category,
      total: sql<number>`COALESCE(SUM(amount_dinar), 0)`,
    }).from(expenses).where(and(eq(expenses.storeId, storeId), gte(expenses.expenseDate, dateFrom), lte(expenses.expenseDate, dateTo)))
      .groupBy(expenses.category);

    const salesRevenue = Number(salesRev?.total) || 0;
    const accRevenue = Number(accRev?.total) || 0;
    const maintRevenue = Number(maintRev?.total) || 0;
    const totalRefunds = Number(returnsResult?.totalRefund) || 0;
    const returnsCount = Number(returnsResult?.count) || 0;
    const phoneCost = Number(phoneCOGS?.total) || 0;
    const accCost = Number(accCOGS?.totalCost) || 0;
    const maintCostVal = Number(maintCost?.total) || 0;
    const totalExpenses = expensesByCategory.reduce((s, e) => s + (Number(e.total) || 0), 0);

    const totalRevenue = salesRevenue + accRevenue + maintRevenue - totalRefunds;
    const totalCost = phoneCost + accCost + maintCostVal;
    const grossProfit = totalRevenue - totalCost;
    const netProfit = grossProfit - totalExpenses;

    return {
      revenue: {
        sales: salesRevenue,
        salesCount: Number(salesRev?.count) || 0,
        accessories: accRevenue,
        accessoriesCount: Number(accRev?.count) || 0,
        maintenance: maintRevenue,
        maintenanceCount: Number(maintRev?.count) || 0,
        returns: totalRefunds,
        returnsCount,
        total: totalRevenue,
      },
      cost: {
        phones: phoneCost,
        accessories: accCost,
        maintenance: maintCostVal,
        total: totalCost,
      },
      grossProfit,
      expenses: { byCategory: expensesByCategory.map(e => ({ category: e.category, total: Number(e.total) || 0 })), total: totalExpenses },
      netProfit,
      period: { from: dateFrom, to: dateTo },
    };
  }),

  // Cash Flow Report
  cashFlow: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const dateFrom = input?.dateFrom || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    const dateTo = input?.dateTo || new Date().toISOString().split("T")[0];

    // Try journal entries first (populated when cash register is used)
    const journalInflows = await db.select({
      entryType: schema.journalEntries.entryType,
      total: sql<number>`COALESCE(SUM(debit_amount_iqd), 0)`,
      count: sql<number>`COUNT(*)`,
    }).from(schema.journalEntries)
      .where(and(eq(schema.journalEntries.storeId, storeId), gte(schema.journalEntries.entryDate, dateFrom), lte(schema.journalEntries.entryDate, dateTo), sql`debit_amount_iqd > 0`))
      .groupBy(schema.journalEntries.entryType);

    const journalOutflows = await db.select({
      entryType: schema.journalEntries.entryType,
      total: sql<number>`COALESCE(SUM(credit_amount_iqd), 0)`,
      count: sql<number>`COUNT(*)`,
    }).from(schema.journalEntries)
      .where(and(eq(schema.journalEntries.storeId, storeId), gte(schema.journalEntries.entryDate, dateFrom), lte(schema.journalEntries.entryDate, dateTo), sql`credit_amount_iqd > 0`))
      .groupBy(schema.journalEntries.entryType);

    const hasJournalData = journalInflows.length > 0 || journalOutflows.length > 0;

    if (hasJournalData) {
      // Use journal data when available
      const totalIn = journalInflows.reduce((s, i) => s + (Number(i.total) || 0), 0);
      const totalOut = journalOutflows.reduce((s, o) => s + (Number(o.total) || 0), 0);
      return {
        inflows: journalInflows.map(i => ({ type: i.entryType, total: Number(i.total) || 0, count: Number(i.count) || 0 })),
        outflows: journalOutflows.map(o => ({ type: o.entryType, total: Number(o.total) || 0, count: Number(o.count) || 0 })),
        totalIn,
        totalOut,
        netFlow: totalIn - totalOut,
        period: { from: dateFrom, to: dateTo },
        source: "journal" as const,
      };
    }

    // Fallback: calculate from direct transaction tables when no journal data
    const [salesInflow] = await db.select({
      total: sum(sales.totalPriceDinar),
      count: count(),
    }).from(sales).where(and(eq(sales.storeId, storeId), gte(sales.saleDate, dateFrom), lte(sales.saleDate, dateTo)));

    const [accInflow] = await db.select({
      total: sum(accessoriesSales.totalPrice),
      count: count(),
    }).from(accessoriesSales).where(and(eq(accessoriesSales.storeId, storeId), gte(accessoriesSales.saleDate, dateFrom), lte(accessoriesSales.saleDate, dateTo)));

    const [maintInflow] = await db.select({
      total: sum(externalMaintenance.chargeAmount),
      count: count(),
    }).from(externalMaintenance).where(and(eq(externalMaintenance.storeId, storeId), gte(externalMaintenance.completedDate, dateFrom), lte(externalMaintenance.completedDate, dateTo)));

    const [expOutflow] = await db.select({
      total: sum(expenses.amountDinar),
      count: count(),
    }).from(expenses).where(and(eq(expenses.storeId, storeId), gte(expenses.expenseDate, dateFrom), lte(expenses.expenseDate, dateTo)));

    const inflows: { type: string; total: number; count: number }[] = [];
    const outflows: { type: string; total: number; count: number }[] = [];

    const saleTotal = Number(salesInflow?.total) || 0;
    const saleCount = Number(salesInflow?.count) || 0;
    if (saleTotal > 0) inflows.push({ type: "sale", total: saleTotal, count: saleCount });

    const accTotal = Number(accInflow?.total) || 0;
    const accCount = Number(accInflow?.count) || 0;
    if (accTotal > 0) inflows.push({ type: "accessories_sale", total: accTotal, count: accCount });

    const maintTotal = Number(maintInflow?.total) || 0;
    const maintCount = Number(maintInflow?.count) || 0;
    if (maintTotal > 0) inflows.push({ type: "maintenance", total: maintTotal, count: maintCount });

    const expTotal = Number(expOutflow?.total) || 0;
    const expCount = Number(expOutflow?.count) || 0;
    if (expTotal > 0) outflows.push({ type: "expense", total: expTotal, count: expCount });

    // Supplier payments (outflow)
    const [suppPayments] = await db.select({
      total: sql<number>`COALESCE(SUM(CASE WHEN payment_currency = 'IQD' THEN amount_original ELSE amount_original * exchange_rate_at_payment END), 0)`,
      count: count(),
    }).from(supplierPayments).where(and(eq(supplierPayments.storeId, storeId), gte(supplierPayments.paymentDate, dateFrom), lte(supplierPayments.paymentDate, dateTo)));
    const suppTotal = Number(suppPayments?.total) || 0;
    const suppCount = Number(suppPayments?.count) || 0;
    if (suppTotal > 0) outflows.push({ type: "supplier_payment", total: suppTotal, count: suppCount });

    // Debt collections (inflow) - payments received from debtors
    const debtCollections = await db.select({
      total: sql<number>`COALESCE(SUM(dp.amount), 0)`,
      count: sql<number>`COUNT(*)`,
    }).from(debtPayments)
      .innerJoin(debts, eq(debtPayments.debtId, debts.id))
      .where(and(eq(debts.storeId, storeId), gte(debtPayments.paymentDate, dateFrom), lte(debtPayments.paymentDate, dateTo)));
    const debtTotal = Number(debtCollections[0]?.total) || 0;
    const debtCount = Number(debtCollections[0]?.count) || 0;
    if (debtTotal > 0) inflows.push({ type: "debt_collection", total: debtTotal, count: debtCount });

    // Installment collections (inflow) - payments received from installment customers
    const instCollections = await db.select({
      total: sql<number>`COALESCE(SUM(ip.amount), 0)`,
      count: sql<number>`COUNT(*)`,
    }).from(installmentPayments)
      .innerJoin(installments, eq(installmentPayments.installmentId, installments.id))
      .where(and(eq(installments.storeId, storeId), gte(installmentPayments.paymentDate, dateFrom), lte(installmentPayments.paymentDate, dateTo)));
    const instTotal = Number(instCollections[0]?.total) || 0;
    const instCount = Number(instCollections[0]?.count) || 0;
    if (instTotal > 0) inflows.push({ type: "installment_collection", total: instTotal, count: instCount });

    // Delivery settlements (inflow) - money received from delivery companies
    const [deliverySettlements] = await db.select({
      total: sum(deliveryTransactions.amountDinar),
      count: count(),
    }).from(deliveryTransactions).where(and(
      eq(deliveryTransactions.storeId, storeId),
      eq(deliveryTransactions.transactionType, "settlement"),
      gte(deliveryTransactions.transactionDate, dateFrom),
      lte(deliveryTransactions.transactionDate, dateTo)
    ));
    const delivTotal = Number(deliverySettlements?.total) || 0;
    const delivCount = Number(deliverySettlements?.count) || 0;
    if (delivTotal > 0) inflows.push({ type: "delivery_settlement", total: delivTotal, count: delivCount });

    // Returns refunds (outflow) - money returned to customers
    const [returnsRefunds] = await db.select({
      total: sum(returns.refundAmountDinar),
      count: count(),
    }).from(returns).where(and(eq(returns.storeId, storeId), gte(returns.returnDate, dateFrom), lte(returns.returnDate, dateTo)));
    const retTotal = Number(returnsRefunds?.total) || 0;
    const retCount = Number(returnsRefunds?.count) || 0;
    if (retTotal > 0) outflows.push({ type: "return_refund", total: retTotal, count: retCount });

    const totalIn = inflows.reduce((s, i) => s + i.total, 0);
    const totalOut = outflows.reduce((s, o) => s + o.total, 0);

    return {
      inflows,
      outflows,
      totalIn,
      totalOut,
      netFlow: totalIn - totalOut,
      period: { from: dateFrom, to: dateTo },
      source: "direct" as const,
    };
  }),

  // Receivables Report (all money owed to you)
  receivables: protectedProcedure.use(requirePermission("accountingView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;

    // Active debts
    const activeDebts = await db.select().from(schema.debts)
      .where(and(eq(schema.debts.storeId, storeId), eq(schema.debts.status, "active")))
      .orderBy(desc(schema.debts.createdAt));

    // Active installments
    const activeInstallments = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.storeId, storeId), eq(schema.installments.status, "active")))
      .orderBy(desc(schema.installments.createdAt));

    // Delivery company pending balances
    const deliveryPending = await db.select().from(schema.deliveryCompanies)
      .where(and(eq(schema.deliveryCompanies.storeId, storeId), sql`pending_balance_dinar > 0`));

    const totalDebts = activeDebts.reduce((s, d) => s + (parseFloat(d.remainingAmount as string) || 0), 0);
    const totalInstallments = activeInstallments.reduce((s, i) => s + (parseFloat(i.remainingAmount as string) || 0), 0);
    const totalDelivery = deliveryPending.reduce((s, d) => s + (d.pendingBalanceDinar || 0), 0);

    return {
      debts: { items: activeDebts.map(d => ({ id: d.id, customer: d.customerName, total: parseFloat(d.totalAmount as string) || 0, remaining: parseFloat(d.remainingAmount as string) || 0, dueDate: d.dueDate, currency: d.currency })), total: totalDebts },
      installments: { items: activeInstallments.map(i => ({ id: i.id, customer: i.customerName, total: parseFloat(i.totalPrice as string) || 0, remaining: parseFloat(i.remainingAmount as string) || 0, nextPayment: i.nextPaymentDate, paidMonths: i.paidMonths, totalMonths: i.numberOfMonths })), total: totalInstallments },
      delivery: { items: deliveryPending.map(d => ({ id: d.id, name: d.name, pending: d.pendingBalanceDinar || 0 })), total: totalDelivery },
      grandTotal: totalDebts + totalInstallments + totalDelivery,
    };
  }),

});
