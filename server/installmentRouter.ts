import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, and } from "drizzle-orm";
import { nanoid } from "nanoid";

// ============ INSTALLMENT ROUTER (دفتر أقساط) ============
export const installmentRouter = router({
  // List all installments for the store
  list: protectedProcedure.use(requirePermission("installmentsView")).query(async ({ ctx }) => {
    const installments = await db.select().from(schema.installments)
      .where(eq(schema.installments.storeId, ctx.user.storeId))
      .orderBy(desc(schema.installments.createdAt));
    return installments;
  }),

  // Get a single installment with its payments
  getById: protectedProcedure.use(requirePermission("installmentsView")).input(z.string()).query(async ({ input, ctx }) => {
    const [installment] = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.id, input), eq(schema.installments.storeId, ctx.user.storeId)));
    if (!installment) return null;

    const payments = await db.select().from(schema.installmentPayments)
      .where(eq(schema.installmentPayments.installmentId, input))
      .orderBy(desc(schema.installmentPayments.createdAt));

    return { ...installment, payments };
  }),

  // Create a new installment plan
  create: protectedProcedure.use(requirePermission("installmentsManage")).input(z.object({
    customerName: z.string().min(1),
    customerPhone: z.string().optional(),
    itemDescription: z.string().min(1),
    currency: z.enum(["IQD", "USD"]).default("IQD"),
    totalPrice: z.number().min(0),
    downPayment: z.number().min(0).default(0),
    monthlyPayment: z.number().min(0),
    numberOfMonths: z.number().min(1),
    startDate: z.string(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const id = `inst-${nanoid(10)}`;
    const remaining = input.totalPrice - input.downPayment;

    // Calculate next payment date (1 month after start)
    const startParts = input.startDate.split("-");
    let nextMonth = parseInt(startParts[1]) + 1;
    let nextYear = parseInt(startParts[0]);
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear++;
    }
    const nextPaymentDate = `${nextYear}-${String(nextMonth).padStart(2, "0")}-${startParts[2]}`;

    await db.insert(schema.installments).values({
      id,
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      customerName: input.customerName,
      customerPhone: input.customerPhone || null,
      itemDescription: input.itemDescription,
      currency: input.currency,
      totalPrice: input.totalPrice.toString(),
      downPayment: input.downPayment.toString(),
      monthlyPayment: input.monthlyPayment.toString(),
      numberOfMonths: input.numberOfMonths,
      paidMonths: 0,
      paidAmount: input.downPayment.toString(), // down payment counts as paid
      remainingAmount: remaining.toString(),
      startDate: input.startDate,
      nextPaymentDate,
      status: "active",
      notes: input.notes || null,
    });

    // If there's a down payment, record it as the first payment
    if (input.downPayment > 0) {
      await db.insert(schema.installmentPayments).values({
        id: `ipay-${nanoid(10)}`,
        installmentId: id,
        amount: input.downPayment.toString(),
        paymentDate: input.startDate,
        monthNumber: 0, // 0 = down payment
        paymentMethod: "cash",
        notes: "دفعة مقدمة",
      });
    }

    return { id };
  }),

  // Update an installment plan
  update: protectedProcedure.use(requirePermission("installmentsManage")).input(z.object({
    id: z.string(),
    customerName: z.string().optional(),
    customerPhone: z.string().optional(),
    itemDescription: z.string().optional(),
    currency: z.enum(["IQD", "USD"]).optional(),
    totalPrice: z.number().optional(),
    monthlyPayment: z.number().optional(),
    numberOfMonths: z.number().optional(),
    nextPaymentDate: z.string().nullable().optional(),
    status: z.enum(["active", "completed", "overdue", "cancelled"]).optional(),
    notes: z.string().nullable().optional(),
  })).mutation(async ({ input, ctx }) => {
    const { id, ...data } = input;
    const updateData: any = { updatedAt: new Date() };

    if (data.customerName !== undefined) updateData.customerName = data.customerName;
    if (data.customerPhone !== undefined) updateData.customerPhone = data.customerPhone;
    if (data.itemDescription !== undefined) updateData.itemDescription = data.itemDescription;
    if (data.currency !== undefined) updateData.currency = data.currency;
    if (data.monthlyPayment !== undefined) updateData.monthlyPayment = data.monthlyPayment.toString();
    if (data.numberOfMonths !== undefined) updateData.numberOfMonths = data.numberOfMonths;
    if (data.nextPaymentDate !== undefined) updateData.nextPaymentDate = data.nextPaymentDate;
    if (data.status !== undefined) updateData.status = data.status;
    if (data.notes !== undefined) updateData.notes = data.notes;

    // If totalPrice changed, recalculate remaining
    if (data.totalPrice !== undefined) {
      const [existing] = await db.select().from(schema.installments)
        .where(and(eq(schema.installments.id, id), eq(schema.installments.storeId, ctx.user.storeId)));
      if (existing) {
        updateData.totalPrice = data.totalPrice.toString();
        const paid = parseFloat(existing.paidAmount as string) || 0;
        updateData.remainingAmount = Math.max(0, data.totalPrice - paid).toString();
        if (data.totalPrice - paid <= 0) {
          updateData.status = "completed";
        }
      }
    }

    await db.update(schema.installments).set(updateData)
      .where(and(eq(schema.installments.id, id), eq(schema.installments.storeId, ctx.user.storeId)));
    return { success: true };
  }),

  // Delete an installment plan
  delete: protectedProcedure.use(requirePermission("installmentsManage")).input(z.string()).mutation(async ({ input, ctx }) => {
    // Delete all payments first
    await db.delete(schema.installmentPayments).where(eq(schema.installmentPayments.installmentId, input));
    // Delete the installment
    await db.delete(schema.installments)
      .where(and(eq(schema.installments.id, input), eq(schema.installments.storeId, ctx.user.storeId)));
    return { success: true };
  }),

  // Record a monthly payment
  recordPayment: protectedProcedure.use(requirePermission("installmentsManage")).input(z.object({
    installmentId: z.string(),
    amount: z.number().min(0.01),
    paymentDate: z.string(),
    monthNumber: z.number().optional(),
    paymentMethod: z.string().optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    // Verify installment belongs to this store
    const [installment] = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.id, input.installmentId), eq(schema.installments.storeId, ctx.user.storeId)));
    if (!installment) {
      throw new Error("القسط غير موجود");
    }

    const paymentId = `ipay-${nanoid(10)}`;
    const monthNum = input.monthNumber || (installment.paidMonths + 1);

    await db.insert(schema.installmentPayments).values({
      id: paymentId,
      installmentId: input.installmentId,
      amount: input.amount.toString(),
      paymentDate: input.paymentDate,
      monthNumber: monthNum,
      paymentMethod: input.paymentMethod || "cash",
      notes: input.notes || null,
    });

    // Update installment totals
    const currentPaid = parseFloat(installment.paidAmount as string) || 0;
    const newPaid = currentPaid + input.amount;
    const total = parseFloat(installment.totalPrice as string) || 0;
    const newRemaining = Math.max(0, total - newPaid);
    const newPaidMonths = installment.paidMonths + 1;
    const newStatus = newRemaining <= 0 ? "completed" : "active";

    // Calculate next payment date
    let nextPaymentDate: string | null = null;
    if (newStatus === "active" && input.paymentDate) {
      const parts = input.paymentDate.split("-");
      let nextMonth = parseInt(parts[1]) + 1;
      let nextYear = parseInt(parts[0]);
      if (nextMonth > 12) {
        nextMonth = 1;
        nextYear++;
      }
      nextPaymentDate = `${nextYear}-${String(nextMonth).padStart(2, "0")}-${parts[2]}`;
    }

    await db.update(schema.installments).set({
      paidAmount: newPaid.toString(),
      remainingAmount: newRemaining.toString(),
      paidMonths: newPaidMonths,
      status: newStatus,
      nextPaymentDate,
      updatedAt: new Date(),
    }).where(eq(schema.installments.id, input.installmentId));

    // Auto-register in cash register and journal
    try {
      await addCashTransaction({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        transactionType: "installment_collection",
        direction: "in",
        amountIQD: input.amount,
        description: `تحصيل قسط من ${installment.customerName} — شهر ${monthNum}`,
        referenceType: "installment_payment",
        referenceId: paymentId,
      });
      await addJournalEntry({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        entryType: "installment_collection",
        description: `تحصيل قسط من ${installment.customerName} — شهر ${monthNum} — ${input.amount.toLocaleString()} IQD`,
        debitAmountIQD: input.amount,
        referenceType: "installment_payment",
        referenceId: paymentId,
        relatedParty: installment.customerName,
      });
    } catch (e) { console.error('[Cash/Journal installment collection error]', e); }

    return { id: paymentId, newStatus };
  }),

  // Delete a payment (and recalculate installment totals)
  deletePayment: protectedProcedure.use(requirePermission("installmentsManage")).input(z.object({
    paymentId: z.string(),
    installmentId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    // Verify installment belongs to this store
    const [installment] = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.id, input.installmentId), eq(schema.installments.storeId, ctx.user.storeId)));
    if (!installment) {
      throw new Error("القسط غير موجود");
    }

    // Get the payment before deleting
    const [payment] = await db.select().from(schema.installmentPayments)
      .where(eq(schema.installmentPayments.id, input.paymentId));
    if (!payment) {
      throw new Error("الدفعة غير موجودة");
    }

    // Delete the payment
    await db.delete(schema.installmentPayments).where(eq(schema.installmentPayments.id, input.paymentId));

    // Recalculate totals
    const paymentAmount = parseFloat(payment.amount as string) || 0;
    const currentPaid = parseFloat(installment.paidAmount as string) || 0;
    const newPaid = Math.max(0, currentPaid - paymentAmount);
    const total = parseFloat(installment.totalPrice as string) || 0;
    const newRemaining = Math.max(0, total - newPaid);
    const newPaidMonths = Math.max(0, installment.paidMonths - 1);
    const newStatus = newRemaining <= 0 ? "completed" : "active";

    await db.update(schema.installments).set({
      paidAmount: newPaid.toString(),
      remainingAmount: newRemaining.toString(),
      paidMonths: newPaidMonths,
      status: newStatus,
      updatedAt: new Date(),
    }).where(eq(schema.installments.id, input.installmentId));

    return { success: true };
  }),

  // Get payments for a specific installment
  getPayments: protectedProcedure.use(requirePermission("installmentsView")).input(z.string()).query(async ({ input, ctx }) => {
    // Verify installment belongs to this store
    const [installment] = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.id, input), eq(schema.installments.storeId, ctx.user.storeId)));
    if (!installment) return [];

    const payments = await db.select().from(schema.installmentPayments)
      .where(eq(schema.installmentPayments.installmentId, input))
      .orderBy(desc(schema.installmentPayments.createdAt));
    return payments;
  }),

  // Get summary stats
  stats: protectedProcedure.use(requirePermission("installmentsView")).query(async ({ ctx }) => {
    const allInstallments = await db.select().from(schema.installments)
      .where(eq(schema.installments.storeId, ctx.user.storeId));

    const totalInstallments = allInstallments.length;
    const activeInstallments = allInstallments.filter(i => i.status === "active").length;
    const completedInstallments = allInstallments.filter(i => i.status === "completed").length;
    const overdueInstallments = allInstallments.filter(i => i.status === "overdue").length;

    // Calculate totals per currency
    let totalIQD = 0, remainingIQD = 0, paidIQD = 0;
    let totalUSD = 0, remainingUSD = 0, paidUSD = 0;

    allInstallments.forEach(i => {
      const total = parseFloat(i.totalPrice as string) || 0;
      const remaining = parseFloat(i.remainingAmount as string) || 0;
      const paid = parseFloat(i.paidAmount as string) || 0;
      if (i.currency === "USD") {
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
      totalInstallments,
      activeInstallments,
      completedInstallments,
      overdueInstallments,
      totalIQD,
      remainingIQD,
      paidIQD,
      totalUSD,
      remainingUSD,
      paidUSD,
    };
  }),
});
import { addCashTransaction, addJournalEntry } from "./cashRegisterRouter";
