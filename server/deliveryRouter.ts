import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, and, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";

export const deliveryRouter = router({
  // List delivery companies for this store
  listCompanies: protectedProcedure.query(async ({ ctx }) => {
    return db.select().from(schema.deliveryCompanies)
      .where(and(
        eq(schema.deliveryCompanies.storeId, ctx.user.storeId),
        eq(schema.deliveryCompanies.isActive, true)
      ))
      .orderBy(desc(schema.deliveryCompanies.createdAt));
  }),

  // Create delivery company
  createCompany: protectedProcedure.input(z.object({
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
  updateCompany: protectedProcedure.input(z.object({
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
  listTransactions: protectedProcedure.input(z.object({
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

  // Record settlement (company pays us)
  recordSettlement: protectedProcedure.input(z.object({
    companyId: z.string(),
    amountDinar: z.number().min(0),
    settlementDate: z.string(),
    reference: z.string().optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const id = nanoid();
    
    // Record the settlement transaction
    await db.insert(schema.deliveryTransactions).values({
      id,
      storeId: ctx.user.storeId,
      deliveryCompanyId: input.companyId,
      transactionType: "settlement",
      amountDinar: input.amountDinar,
      transactionDate: input.settlementDate,
      reference: input.reference || null,
      notes: input.notes || null,
    });
    
    // Reduce pending balance
    await db.update(schema.deliveryCompanies).set({
      pendingBalanceDinar: sql`GREATEST(0, pending_balance_dinar - ${input.amountDinar})`,
      updatedAt: new Date(),
    }).where(and(eq(schema.deliveryCompanies.id, input.companyId), eq(schema.deliveryCompanies.storeId, ctx.user.storeId)));
    
    return { id };
  }),

  // Get summary stats
  stats: protectedProcedure.query(async ({ ctx }) => {
    const companies = await db.select().from(schema.deliveryCompanies)
      .where(and(eq(schema.deliveryCompanies.storeId, ctx.user.storeId), eq(schema.deliveryCompanies.isActive, true)));
    
    const totalPending = companies.reduce((sum, c) => sum + (c.pendingBalanceDinar || 0), 0);
    const totalDeliveries = companies.reduce((sum, c) => sum + (c.totalDeliveries || 0), 0);
    
    return { totalPending, totalDeliveries, companiesCount: companies.length };
  }),
});
