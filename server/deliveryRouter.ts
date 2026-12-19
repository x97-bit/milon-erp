import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, and, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { addCashTransaction, addJournalEntry, requireCashTransaction } from "./cashRegisterRouter";
import { assertAccountingPeriodOpen, parseCanonicalBusinessDate } from "./accountingPeriodGuard";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";

export const deliveryRouter = router({
  // List delivery companies for this store
  // Keep the sales selector active-only; account registers explicitly include history.
  listCompanies: protectedProcedure.use(requirePermission("salesView")).input(z.object({
    includeInactive: z.boolean().default(false),
  }).optional()).query(async ({ input, ctx }) => {
    return db.select().from(schema.deliveryCompanies)
      .where(and(
        eq(schema.deliveryCompanies.storeId, ctx.user.storeId),
        ...(input?.includeInactive ? [] : [eq(schema.deliveryCompanies.isActive, true)])
      ))
      .orderBy(desc(schema.deliveryCompanies.createdAt));
  }),

  // Create delivery company
  // Preserve the sales workflow's quick-add company action for sales staff.
  createCompany: protectedProcedure.use(requirePermission("salesAdd")).input(z.object({
    name: z.string().min(1),
    phone: z.string().optional(),
    contactPerson: z.string().optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    await db.insert(schema.deliveryCompanies).values({
      id,
      storeId: ctx.user.storeId,
      name: input.name,
      phone: input.phone || null,
      contactPerson: input.contactPerson || null,
      notes: input.notes || null,
    });
    return { id };
  }),

  // Update delivery company
  updateCompany: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    id: z.string(),
    name: z.string().optional(),
    phone: z.string().optional(),
    contactPerson: z.string().optional(),
    notes: z.string().optional(),
    isActive: z.boolean().optional(),
  })).mutation(async ({ input, ctx }) => {
    const { id, ...data } = input;
    const updateData: any = { updatedAt: new Date() };
    if (data.name !== undefined) updateData.name = data.name;
    if (data.phone !== undefined) updateData.phone = data.phone;
    if (data.contactPerson !== undefined) updateData.contactPerson = data.contactPerson;
    if (data.notes !== undefined) updateData.notes = data.notes;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    
    await db.update(schema.deliveryCompanies).set(updateData)
      .where(and(eq(schema.deliveryCompanies.id, id), eq(schema.deliveryCompanies.storeId, ctx.user.storeId)));
    return { success: true };
  }),

  // List transactions for a company
  listTransactions: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    companyId: z.string(),
    limit: z.number().default(50),
  })).query(async ({ input, ctx }) => {
    return db.select().from(schema.deliveryTransactions)
      .where(and(
        eq(schema.deliveryTransactions.storeId, ctx.user.storeId),
        eq(schema.deliveryTransactions.deliveryCompanyId, input.companyId)
      ))
      .orderBy(desc(schema.deliveryTransactions.createdAt))
      .limit(input.limit);
  }),

  // A positive balance is collected; a negative balance is paid back to the company.
  // Existing clients default to collection and cannot accidentally initiate a payout.
  recordSettlement: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    companyId: z.string(),
    amountDinar: z.number().int().positive().max(2147483647),
    direction: z.enum(["in", "out"]).default("in"),
    settlementDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
    reference: z.string().optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.settlementDate, executor: tx });
    const id = nanoid();
    const [company] = await tx.select().from(schema.deliveryCompanies)
      .where(and(eq(schema.deliveryCompanies.id, input.companyId), eq(schema.deliveryCompanies.storeId, ctx.user.storeId)))
      .limit(1);
    if (!company) throw new TRPCError({ code: "NOT_FOUND", message: "شركة التوصيل غير موجودة في متجرك" });
    const pendingBalance = Number(company.pendingBalanceDinar) || 0;
    const isPayout = input.direction === "out";
    if (isPayout ? pendingBalance >= 0 : pendingBalance <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "اتجاه التسوية لا يطابق رصيد شركة التوصيل" });
    if (input.amountDinar > Math.abs(pendingBalance)) throw new TRPCError({ code: "BAD_REQUEST", message: `مبلغ التسوية أكبر من الرصيد المتاح (${Math.abs(pendingBalance).toLocaleString()} د.ع)` });
    // Signed ledger amounts preserve balance = sales - settlements for both directions.
    const signedAmount = isPayout ? -input.amountDinar : input.amountDinar;
    const description = `${isPayout ? "سداد لشركة توصيل" : "تحصيل شركة توصيل"}: ${company.name}`;

    const cashTransaction = await requireCashTransaction({
      closedMessage: "القاصة مغلقة: افتح جلسة القاصة لتسجيل تسوية شركة التوصيل نقداً",
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      transactionType: "delivery_settlement",
      direction: input.direction,
      amountIQD: input.amountDinar,
      description,
      referenceType: "delivery_settlement",
      referenceId: id,
      executor: tx,
    });
    const journalEntry = await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: "delivery_settlement",
      description,
      debitAmountIQD: isPayout ? 0 : input.amountDinar,
      creditAmountIQD: isPayout ? input.amountDinar : 0,
      referenceType: "delivery_settlement",
      referenceId: id,
      relatedParty: company.name,
      entryDate: input.settlementDate,
      executor: tx,
    });

    await tx.insert(schema.deliveryTransactions).values({
      id,
      storeId: ctx.user.storeId,
      deliveryCompanyId: input.companyId,
      transactionType: "settlement",
      amountDinar: signedAmount,
      transactionDate: input.settlementDate,
      reference: input.reference || null,
      cashTransactionId: cashTransaction?.id || null,
      journalEntryId: journalEntry.id,
      notes: input.notes || null,
    });

    const balanceUpdate: any = await tx.update(schema.deliveryCompanies).set({
      pendingBalanceDinar: sql`${schema.deliveryCompanies.pendingBalanceDinar} - ${signedAmount}`,
      updatedAt: new Date(),
    }).where(and(eq(schema.deliveryCompanies.id, input.companyId), eq(schema.deliveryCompanies.storeId, ctx.user.storeId), eq(schema.deliveryCompanies.pendingBalanceDinar, pendingBalance)));
    const affectedRows = Number(balanceUpdate?.[0]?.affectedRows ?? balanceUpdate?.affectedRows ?? 0);
    if (affectedRows === 0) throw new TRPCError({ code: "CONFLICT", message: "تغير رصيد شركة التوصيل أثناء التسوية؛ راجع الرصيد وأعد المحاولة" });

    return { id, cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id, remainingBalanceDinar: pendingBalance - signedAmount };
  })),

  voidSettlement: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    id: z.string(),
    reason: z.string().trim().min(3).max(500),
    reversalDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
  })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    // The reversal posts on `reversalDate`: refuse it before any effect when
    // that day lies inside a closed accounting period.
    const reversalDate = parseCanonicalBusinessDate(input.reversalDate || businessDate());
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: reversalDate, executor: tx });
    const [settlement] = await tx.select().from(schema.deliveryTransactions).where(and(
      eq(schema.deliveryTransactions.id, input.id),
      eq(schema.deliveryTransactions.storeId, ctx.user.storeId),
      eq(schema.deliveryTransactions.transactionType, "settlement"),
    )).limit(1);
    if (!settlement) throw new TRPCError({ code: "NOT_FOUND", message: "تسوية التوصيل غير موجودة في متجرك" });
    const [existingReversal] = await tx.select({ id: schema.financialReversals.id }).from(schema.financialReversals).where(and(
      eq(schema.financialReversals.storeId, ctx.user.storeId),
      eq(schema.financialReversals.sourceType, "delivery_settlement"),
      eq(schema.financialReversals.sourceId, settlement.id),
    )).limit(1);
    if (existingReversal) throw new TRPCError({ code: "CONFLICT", message: "تم عكس هذه التسوية مسبقاً" });

    const [company] = await tx.select().from(schema.deliveryCompanies).where(and(
      eq(schema.deliveryCompanies.id, settlement.deliveryCompanyId),
      eq(schema.deliveryCompanies.storeId, ctx.user.storeId),
    )).limit(1);
    if (!company) throw new TRPCError({ code: "NOT_FOUND", message: "شركة التوصيل المرتبطة بالتسوية غير موجودة في متجرك" });

    const amountIQD = settlement.amountDinar || 0;
    const amountUSD = settlement.amountUSD || 0;
    const isPayout = amountIQD < 0 || (amountIQD === 0 && amountUSD < 0);
    const reversalId = nanoid();
    const reversalCashTransaction = settlement.cashTransactionId ? await addCashTransaction({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      transactionType: "delivery_settlement_reversal",
      direction: isPayout ? "in" : "out",
      amountIQD: Math.abs(amountIQD),
      amountUSD: Math.abs(amountUSD),
      currency: amountUSD !== 0 && amountIQD === 0 ? "USD" : "IQD",
      referenceType: "financial_reversal",
      referenceId: reversalId,
      description: `عكس تحصيل شركة التوصيل ${company.name}: ${input.reason}`,
      executor: tx,
    }) : null;
    if (settlement.cashTransactionId && !reversalCashTransaction) {
      throw new TRPCError({ code: "CONFLICT", message: "افتح القاصة لتسجيل عكس تحصيل التوصيل نقدياً" });
    }
    const reversalJournal = await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: "delivery_settlement_reversal",
      description: `عكس تحصيل شركة التوصيل ${company.name}: ${input.reason}`,
      debitAmountIQD: isPayout ? Math.abs(amountIQD) : 0,
      debitAmountUSD: isPayout ? Math.abs(amountUSD) : 0,
      creditAmountIQD: isPayout ? 0 : amountIQD,
      creditAmountUSD: isPayout ? 0 : amountUSD,
      referenceType: "financial_reversal",
      referenceId: reversalId,
      relatedParty: company.name,
      entryDate: reversalDate,
      executor: tx,
    });
    await tx.update(schema.deliveryCompanies).set({
      pendingBalanceDinar: sql`${schema.deliveryCompanies.pendingBalanceDinar} + ${amountIQD}`,
      pendingBalanceUSD: sql`${schema.deliveryCompanies.pendingBalanceUSD} + ${amountUSD}`,
      updatedAt: new Date(),
    }).where(and(eq(schema.deliveryCompanies.id, company.id), eq(schema.deliveryCompanies.storeId, ctx.user.storeId)));
    await tx.insert(schema.financialReversals).values({
      id: reversalId,
      storeId: ctx.user.storeId,
      sourceType: "delivery_settlement",
      sourceId: settlement.id,
      reversalDate,
      reason: input.reason,
      amountIQD,
      amountUSD: String(amountUSD),
      sourceCashTransactionId: settlement.cashTransactionId,
      sourceJournalEntryId: settlement.journalEntryId,
      reversalCashTransactionId: reversalCashTransaction?.id || null,
      reversalJournalEntryId: reversalJournal.id,
      reversedBy: ctx.user.userId,
    });
    return { success: true, reversalId, reversalCashTransactionId: reversalCashTransaction?.id || null, reversalJournalEntryId: reversalJournal.id };
  })),

  // Get summary stats
  stats: protectedProcedure.use(requirePermission("accountingView")).query(async ({ ctx }) => {
    const companies = await db.select().from(schema.deliveryCompanies)
      .where(eq(schema.deliveryCompanies.storeId, ctx.user.storeId));
    
    // A negative balance is company credit, not a receivable: it never reduces the pending total.
    const totalPending = companies.reduce((sum, c) => sum + Math.max(0, c.pendingBalanceDinar || 0), 0);
    const totalPayable = companies.reduce((sum, c) => sum + Math.max(0, -(c.pendingBalanceDinar || 0)), 0);
    const totalDeliveries = companies.reduce((sum, c) => sum + (c.totalDeliveries || 0), 0);
    
    return { totalPending, totalPayable, totalDeliveries, companiesCount: companies.length };
  }),
});
