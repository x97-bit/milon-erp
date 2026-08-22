import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { z } from "zod";
import { sanitizeInput } from "./schemas";
import { db, schema } from "./db";
import { eq, desc, and, like, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";

// ============ DEBT ROUTER (دفتر ديون) ============
export const debtRouter = router({
  // List all debts for the store
  list: protectedProcedure.use(requirePermission("debtsView")).query(async ({ ctx }) => {
    const debts = await db.select().from(schema.debts)
      .where(eq(schema.debts.storeId, ctx.user.storeId))
      .orderBy(desc(schema.debts.createdAt))
      .limit(500);
    return debts;
  }),

  // Get a single debt with its payments
  getById: protectedProcedure.use(requirePermission("debtsView")).input(z.string()).query(async ({ input, ctx }) => {
    const [debt] = await db.select().from(schema.debts)
      .where(and(eq(schema.debts.id, input), eq(schema.debts.storeId, ctx.user.storeId)));
    if (!debt) return null;

    const payments = await db.select().from(schema.debtPayments)
      .where(eq(schema.debtPayments.debtId, input))
      .orderBy(desc(schema.debtPayments.createdAt));

    const transactions = await db.select().from(schema.debtTransactions)
      .where(eq(schema.debtTransactions.debtId, input))
      .orderBy(desc(schema.debtTransactions.createdAt));

    return { ...debt, payments, transactions };
  }),

  // Create a new debt
  create: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    customerName: z.string().min(1).transform(sanitizeInput),
    customerPhone: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    description: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    currency: z.enum(["IQD", "USD"]).default("IQD"),
    totalAmount: z.number().min(0),
    dueDate: z.string().optional(),
    notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
  })).mutation(async ({ input, ctx }) => {
    const id = `debt-${nanoid(10)}`;
    await db.insert(schema.debts).values({
      id,
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      customerName: input.customerName,
      customerPhone: input.customerPhone || null,
      description: input.description || null,
      currency: input.currency,
      totalAmount: input.totalAmount.toString(),
      paidAmount: "0",
      remainingAmount: input.totalAmount.toString(),
      dueDate: input.dueDate || null,
      status: "active",
      notes: input.notes || null,
    });
    // Log the initial transaction
    await db.insert(schema.debtTransactions).values({
      id: `dtx-${nanoid(10)}`,
      debtId: id,
      type: "purchase",
      amount: input.totalAmount.toString(),
      description: input.description || "دين جديد",
      transactionDate: new Date().toISOString().split("T")[0],
      notes: input.notes || null,
    });
    return { id };
  }),

  // Update a debt
  update: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    id: z.string(),
    customerName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    customerPhone: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    description: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    currency: z.enum(["IQD", "USD"]).optional(),
    totalAmount: z.number().optional(),
    dueDate: z.string().nullable().optional(),
    status: z.enum(["active", "paid", "overdue"]).optional(),
    notes: z.string().nullable().optional().transform(v => v ? sanitizeInput(v) : v),
  })).mutation(async ({ input, ctx }) => {
    const { id, ...data } = input;
    const updateData: any = { updatedAt: new Date() };

    if (data.customerName !== undefined) updateData.customerName = data.customerName;
    if (data.customerPhone !== undefined) updateData.customerPhone = data.customerPhone;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.currency !== undefined) updateData.currency = data.currency;
    if (data.dueDate !== undefined) updateData.dueDate = data.dueDate;
    if (data.status !== undefined) updateData.status = data.status;
    if (data.notes !== undefined) updateData.notes = data.notes;

    // If totalAmount changed, recalculate remaining
    if (data.totalAmount !== undefined) {
      const [existing] = await db.select().from(schema.debts)
        .where(and(eq(schema.debts.id, id), eq(schema.debts.storeId, ctx.user.storeId)));
      if (existing) {
        updateData.totalAmount = data.totalAmount.toString();
        const paid = parseFloat(existing.paidAmount as string) || 0;
        updateData.remainingAmount = Math.max(0, data.totalAmount - paid).toString();
        if (data.totalAmount - paid <= 0) {
          updateData.status = "paid";
        }
      }
    }

    await db.update(schema.debts).set(updateData)
      .where(and(eq(schema.debts.id, id), eq(schema.debts.storeId, ctx.user.storeId)));
    return { success: true };
  }),

  // Delete a debt
  delete: protectedProcedure.use(requirePermission("debtsManage")).input(z.string()).mutation(async ({ input, ctx }) => {
    // Delete all payments first
    await db.delete(schema.debtPayments).where(eq(schema.debtPayments.debtId, input));
    // Delete the debt
    await db.delete(schema.debts)
      .where(and(eq(schema.debts.id, input), eq(schema.debts.storeId, ctx.user.storeId)));
    return { success: true };
  }),

  // Record a payment against a debt
  recordPayment: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    debtId: z.string(),
    amount: z.number().min(0.01),
    paymentDate: z.string(),
    paymentMethod: z.string().optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    // Verify debt belongs to this store
    const [debt] = await db.select().from(schema.debts)
      .where(and(eq(schema.debts.id, input.debtId), eq(schema.debts.storeId, ctx.user.storeId)));
    if (!debt) {
      throw new Error("الدين غير موجود");
    }

    const paymentId = `dpay-${nanoid(10)}`;
    const currentPaid = parseFloat(debt.paidAmount as string) || 0;
    const newPaid = currentPaid + input.amount;
    const total = parseFloat(debt.totalAmount as string) || 0;
    const newRemaining = Math.max(0, total - newPaid);
    const newStatus = newRemaining <= 0 ? "paid" : "active";

    // ATOMIC: Insert payment + update debt totals together
    await db.transaction(async (tx) => {
      await tx.insert(schema.debtPayments).values({
        id: paymentId,
        debtId: input.debtId,
        amount: input.amount.toString(),
        paymentDate: input.paymentDate,
        paymentMethod: input.paymentMethod || "cash",
        notes: input.notes || null,
      });
      await tx.update(schema.debts).set({
        paidAmount: newPaid.toString(),
        remainingAmount: newRemaining.toString(),
        status: newStatus,
        updatedAt: new Date(),
      }).where(eq(schema.debts.id, input.debtId));
    });

    // Non-critical side effects (outside transaction)
    try {
      await addCashTransaction({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        transactionType: "debt_collection",
        direction: "in",
        amountIQD: debt.currency === "IQD" ? input.amount : 0,
        amountUSD: debt.currency === "USD" ? input.amount : 0,
        currency: debt.currency || "IQD",
        description: `تحصيل دين من ${debt.customerName}`,
        referenceType: "debt_payment",
        referenceId: paymentId,
      });
      await addJournalEntry({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        entryType: "debt_collection",
        description: `تحصيل دين من ${debt.customerName} — ${input.amount.toLocaleString()} ${debt.currency}`,
        debitAmountIQD: debt.currency === "IQD" ? input.amount : 0,
        debitAmountUSD: debt.currency === "USD" ? input.amount : 0,
        referenceType: "debt_payment",
        referenceId: paymentId,
        relatedParty: debt.customerName,
      });
    } catch (e) { console.error('[Cash/Journal debt collection error]', e); }

    return { id: paymentId, newStatus };
  }),

  // Edit a payment (update amount, date, notes)
  editPayment: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    paymentId: z.string(),
    debtId: z.string(),
    amount: z.number().min(0.01).optional(),
    paymentDate: z.string().optional(),
    notes: z.string().nullable().optional(),
  })).mutation(async ({ input, ctx }) => {
    // Verify debt belongs to this store
    const [debt] = await db.select().from(schema.debts)
      .where(and(eq(schema.debts.id, input.debtId), eq(schema.debts.storeId, ctx.user.storeId)));
    if (!debt) {
      throw new Error("السجل غير موجود");
    }

    // Get old payment
    const [oldPayment] = await db.select().from(schema.debtPayments)
      .where(eq(schema.debtPayments.id, input.paymentId));
    if (!oldPayment) {
      throw new Error("الدفعة غير موجودة");
    }

    // Update payment fields
    const updateData: any = {};
    if (input.amount !== undefined) updateData.amount = input.amount.toString();
    if (input.paymentDate !== undefined) updateData.paymentDate = input.paymentDate;
    if (input.notes !== undefined) updateData.notes = input.notes;

    await db.update(schema.debtPayments).set(updateData)
      .where(eq(schema.debtPayments.id, input.paymentId));

    // Recalculate debt totals if amount changed
    if (input.amount !== undefined) {
      const oldAmount = parseFloat(oldPayment.amount as string) || 0;
      const currentPaid = parseFloat(debt.paidAmount as string) || 0;
      const newPaid = currentPaid - oldAmount + input.amount;
      const total = parseFloat(debt.totalAmount as string) || 0;
      const newRemaining = Math.max(0, total - newPaid);
      const newStatus = newRemaining <= 0 ? "paid" : "active";

      await db.update(schema.debts).set({
        paidAmount: newPaid.toString(),
        remainingAmount: newRemaining.toString(),
        status: newStatus,
        updatedAt: new Date(),
      }).where(eq(schema.debts.id, input.debtId));
    }

    return { success: true };
  }),

  // Delete a payment (and recalculate debt totals)
  deletePayment: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    paymentId: z.string(),
    debtId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    // Verify debt belongs to this store
    const [debt] = await db.select().from(schema.debts)
      .where(and(eq(schema.debts.id, input.debtId), eq(schema.debts.storeId, ctx.user.storeId)));
    if (!debt) {
      throw new Error("الدين غير موجود");
    }

    // Get the payment amount before deleting
    const [payment] = await db.select().from(schema.debtPayments)
      .where(eq(schema.debtPayments.id, input.paymentId));
    if (!payment) {
      throw new Error("الدفعة غير موجودة");
    }

    // Delete the payment
    await db.delete(schema.debtPayments).where(eq(schema.debtPayments.id, input.paymentId));

    // Recalculate debt totals
    const paymentAmount = parseFloat(payment.amount as string) || 0;
    const currentPaid = parseFloat(debt.paidAmount as string) || 0;
    const newPaid = Math.max(0, currentPaid - paymentAmount);
    const total = parseFloat(debt.totalAmount as string) || 0;
    const newRemaining = Math.max(0, total - newPaid);
    const newStatus = newRemaining <= 0 ? "paid" : "active";

    await db.update(schema.debts).set({
      paidAmount: newPaid.toString(),
      remainingAmount: newRemaining.toString(),
      status: newStatus,
      updatedAt: new Date(),
    }).where(eq(schema.debts.id, input.debtId));

    return { success: true };
  }),

  // Get payments for a specific debt
  getPayments: protectedProcedure.use(requirePermission("debtsView")).input(z.string()).query(async ({ input, ctx }) => {
    // Verify debt belongs to this store
    const [debt] = await db.select().from(schema.debts)
      .where(and(eq(schema.debts.id, input), eq(schema.debts.storeId, ctx.user.storeId)));
    if (!debt) return [];

    const payments = await db.select().from(schema.debtPayments)
      .where(eq(schema.debtPayments.debtId, input))
      .orderBy(desc(schema.debtPayments.createdAt));
    return payments;
  }),

  // Get summary stats
  stats: protectedProcedure.use(requirePermission("debtsView")).query(async ({ ctx }) => {
    const allDebts = await db.select().from(schema.debts)
      .where(eq(schema.debts.storeId, ctx.user.storeId));

    const totalDebts = allDebts.length;
    const activeDebts = allDebts.filter(d => d.status === "active").length;
    const paidDebts = allDebts.filter(d => d.status === "paid").length;
    const overdueDebts = allDebts.filter(d => d.status === "overdue").length;

    // Calculate totals per currency
    let totalIQD = 0, remainingIQD = 0, paidIQD = 0;
    let totalUSD = 0, remainingUSD = 0, paidUSD = 0;

    allDebts.forEach(d => {
      const total = parseFloat(d.totalAmount as string) || 0;
      const remaining = parseFloat(d.remainingAmount as string) || 0;
      const paid = parseFloat(d.paidAmount as string) || 0;
      if (d.currency === "USD") {
        totalUSD += total;
        remainingUSD += remaining;
        paidUSD += paid;
      } else {
        totalIQD += total;
        remainingIQD += remaining;
        paidIQD += paid;
      }
    });

    return {
      totalDebts,
      activeDebts,
      paidDebts,
      overdueDebts,
      totalIQD,
      remainingIQD,
      paidIQD,
      totalUSD,
      remainingUSD,
      paidUSD,
    };
  }),

  // Add a new purchase/transaction to an existing debt (cumulative debt)
  addTransaction: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    debtId: z.string(),
    amount: z.number().min(0.01),
    description: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    transactionDate: z.string(),
    notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
  })).mutation(async ({ input, ctx }) => {
    // Verify debt belongs to this store
    const [debt] = await db.select().from(schema.debts)
      .where(and(eq(schema.debts.id, input.debtId), eq(schema.debts.storeId, ctx.user.storeId)));
    if (!debt) throw new Error("الدين غير موجود");

    // Add transaction record
    const txId = `dtx-${nanoid(10)}`;
    await db.insert(schema.debtTransactions).values({
      id: txId,
      debtId: input.debtId,
      type: "purchase",
      amount: input.amount.toString(),
      description: input.description || "شراء إضافي بالدين",
      transactionDate: input.transactionDate,
      notes: input.notes || null,
    });

    // Update debt totals (increase total and remaining)
    const currentTotal = parseFloat(debt.totalAmount as string) || 0;
    const currentPaid = parseFloat(debt.paidAmount as string) || 0;
    const newTotal = currentTotal + input.amount;
    const newRemaining = newTotal - currentPaid;

    await db.update(schema.debts).set({
      totalAmount: newTotal.toString(),
      remainingAmount: newRemaining.toString(),
      status: newRemaining > 0 ? "active" : "paid",
      updatedAt: new Date(),
    }).where(eq(schema.debts.id, input.debtId));

    return { id: txId, newTotal, newRemaining };
  }),
});
import { addCashTransaction, addJournalEntry } from "./cashRegisterRouter";
