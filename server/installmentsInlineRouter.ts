import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, sql, and, or, like, count } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { type TokenPayload } from "./auth";

// ============ INSTALLMENTS ROUTER (inline version) ============

export const installmentsInlineRouter = router({
  list: protectedProcedure.input(z.object({
    status: z.enum(["active", "completed", "overdue", "cancelled", "all"]).default("all"),
    search: z.string().optional(),
    limit: z.number().default(50),
    offset: z.number().default(0),
  })).query(async ({ input, ctx }) => {
    const user = ctx.user as TokenPayload;
    const conditions = [eq(schema.installments.storeId, user.storeId || "default")];
    if (input.status !== "all") {
      conditions.push(eq(schema.installments.status, input.status));
    }
    if (input.search) {
      conditions.push(
        or(
          like(schema.installments.customerName, `%${input.search}%`),
          like(schema.installments.itemDescription, `%${input.search}%`),
          like(schema.installments.customerPhone, `%${input.search}%`)
        )!
      );
    }
    const result = await db.select().from(schema.installments)
      .where(and(...conditions))
      .orderBy(desc(schema.installments.createdAt))
      .limit(input.limit)
      .offset(input.offset);
    
    const [countResult] = await db.select({ count: count() }).from(schema.installments)
      .where(and(...conditions));
    
    return { items: result, total: countResult?.count || 0 };
  }),

  getById: protectedProcedure.input(z.object({ id: z.string() })).query(async ({ input, ctx }) => {
    const user = ctx.user as TokenPayload;
    const [installment] = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.id, input.id), eq(schema.installments.storeId, user.storeId || "default")));
    if (!installment) throw new TRPCError({ code: 'NOT_FOUND', message: 'العقد غير موجود' });
    
    const payments = await db.select().from(schema.installmentPayments)
      .where(eq(schema.installmentPayments.installmentId, input.id))
      .orderBy(desc(schema.installmentPayments.createdAt));
    
    return { installment, payments };
  }),

  create: protectedProcedure.input(z.object({
    customerName: z.string().min(1),
    customerPhone: z.string().optional(),
    itemDescription: z.string().min(1),
    currency: z.enum(["IQD", "USD"]).default("IQD"),
    totalPrice: z.number().min(0),
    downPayment: z.number().min(0).default(0),
    numberOfMonths: z.number().min(1),
    startDate: z.string(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const user = ctx.user as TokenPayload;
    const id = nanoid();
    const remainingAfterDown = input.totalPrice - input.downPayment;
    const monthlyPayment = Math.ceil(remainingAfterDown / input.numberOfMonths);
    
    // Calculate next payment date (1 month from start)
    const startParts = input.startDate.split("-");
    const startDateObj = new Date(parseInt(startParts[0]), parseInt(startParts[1]) - 1, parseInt(startParts[2]));
    startDateObj.setMonth(startDateObj.getMonth() + 1);
    const nextPaymentDate = startDateObj.toISOString().split("T")[0];
    
    await db.insert(schema.installments).values({
      id,
      storeId: user.storeId || "default",
      userId: user.userId,
      customerName: input.customerName,
      customerPhone: input.customerPhone || null,
      itemDescription: input.itemDescription,
      currency: input.currency,
      totalPrice: input.totalPrice.toString(),
      downPayment: input.downPayment.toString(),
      monthlyPayment: monthlyPayment.toString(),
      numberOfMonths: input.numberOfMonths,
      paidMonths: input.downPayment > 0 ? 0 : 0,
      paidAmount: input.downPayment.toString(),
      remainingAmount: remainingAfterDown.toString(),
      startDate: input.startDate,
      nextPaymentDate,
      status: "active",
      notes: input.notes || null,
    });
    
    // If there's a down payment, record it as first payment
    if (input.downPayment > 0) {
      await db.insert(schema.installmentPayments).values({
        id: nanoid(),
        installmentId: id,
        amount: input.downPayment.toString(),
        paymentDate: input.startDate,
        monthNumber: 0,
        paymentMethod: "cash",
        notes: "دفعة أولى",
      });
    }
    
    return { id };
  }),

  addPayment: protectedProcedure.input(z.object({
    installmentId: z.string(),
    amount: z.number().min(0),
    paymentDate: z.string(),
    paymentMethod: z.string().default("cash"),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    // SECURITY: Verify installment belongs to this store
    const user = ctx.user as TokenPayload;
    const [installment] = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.id, input.installmentId), eq(schema.installments.storeId, user.storeId || "default")));
    if (!installment) throw new TRPCError({ code: 'NOT_FOUND', message: 'العقد غير موجود' });
    
    const currentPaid = parseFloat(installment.paidAmount || "0");
    const newPaidAmount = currentPaid + input.amount;
    const totalPrice = parseFloat(installment.totalPrice || "0");
    const downPayment = parseFloat(installment.downPayment || "0");
    const totalRequired = totalPrice - downPayment;
    const newRemaining = totalRequired - (newPaidAmount - downPayment);
    const newPaidMonths = (installment.paidMonths || 0) + 1;
    
    // Determine new status
    let newStatus = installment.status;
    if (newRemaining <= 0) {
      newStatus = "completed";
    }
    
    // Calculate next payment date
    const paymentParts = input.paymentDate.split("-");
    const payDateObj = new Date(parseInt(paymentParts[0]), parseInt(paymentParts[1]) - 1, parseInt(paymentParts[2]));
    payDateObj.setMonth(payDateObj.getMonth() + 1);
    const nextPaymentDate = payDateObj.toISOString().split("T")[0];
    
    // Record payment
    // ATOMIC: Insert payment + update installment totals together
    await db.transaction(async (tx) => {
      await tx.insert(schema.installmentPayments).values({
        id: nanoid(),
        installmentId: input.installmentId,
        amount: input.amount.toString(),
        paymentDate: input.paymentDate,
        monthNumber: newPaidMonths,
        paymentMethod: input.paymentMethod,
        notes: input.notes || null,
      });
      await tx.update(schema.installments)
        .set({
          paidAmount: newPaidAmount.toString(),
          remainingAmount: Math.max(0, newRemaining).toString(),
          paidMonths: newPaidMonths,
          nextPaymentDate: newStatus === "completed" ? null : nextPaymentDate,
          status: newStatus,
          updatedAt: new Date(),
        })
        .where(eq(schema.installments.id, input.installmentId));
    });
    
    return { success: true, newStatus };
  }),

  updateStatus: protectedProcedure.input(z.object({
    id: z.string(),
    status: z.enum(["active", "completed", "overdue", "cancelled"]),
  })).mutation(async ({ input, ctx }) => {
    const user = ctx.user as TokenPayload;
    await db.update(schema.installments)
      .set({ status: input.status, updatedAt: new Date() })
      .where(and(eq(schema.installments.id, input.id), eq(schema.installments.storeId, user.storeId || "default")));
    return { success: true };
  }),

  delete: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ input, ctx }) => {
    const user = ctx.user as TokenPayload;
    // SECURITY: Verify installment belongs to this store before deleting
    const [record] = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.id, input.id), eq(schema.installments.storeId, user.storeId || "default")));
    if (!record) throw new TRPCError({ code: 'NOT_FOUND', message: 'العقد غير موجود' });
    await db.delete(schema.installmentPayments)
      .where(eq(schema.installmentPayments.installmentId, input.id));
    await db.delete(schema.installments)
      .where(eq(schema.installments.id, input.id));
    return { success: true };
  }),

  stats: protectedProcedure.query(async ({ ctx }) => {
    const user = ctx.user as TokenPayload;
    const storeCondition = eq(schema.installments.storeId, user.storeId || "default");
    
    const all = await db.select().from(schema.installments).where(storeCondition);
    
    const active = all.filter(i => i.status === "active");
    const completed = all.filter(i => i.status === "completed");
    const overdue = all.filter(i => i.status === "overdue");
    
    const totalRemaining = active.reduce((sum, i) => sum + parseFloat(i.remainingAmount || "0"), 0)
      + overdue.reduce((sum, i) => sum + parseFloat(i.remainingAmount || "0"), 0);
    const totalCollected = all.reduce((sum, i) => sum + parseFloat(i.paidAmount || "0"), 0);
    
    return {
      totalContracts: all.length,
      activeContracts: active.length,
      completedContracts: completed.length,
      overdueContracts: overdue.length,
      totalRemaining,
      totalCollected,
    };
  }),
});
