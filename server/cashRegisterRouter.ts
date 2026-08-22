import { z } from "zod";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { db, schema } from "./db";
import { eq, and, desc, sum, count, sql, gte, lte } from "drizzle-orm";
import { nanoid } from "nanoid";

// Helper: get or create today's active session
async function getActiveSession(storeId: string) {
  const [session] = await db.select().from(schema.cashRegisterSessions)
    .where(and(
      eq(schema.cashRegisterSessions.storeId, storeId),
      eq(schema.cashRegisterSessions.status, "open")
    ))
    .orderBy(desc(schema.cashRegisterSessions.openedAt))
    .limit(1);
  return session || null;
}

// Helper: calculate expected balance from transactions
async function calculateExpectedBalance(sessionId: string, openingIQD: number, openingUSD: number) {
  const txns = await db.select({
    totalInIQD: sql<number>`COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_iqd ELSE 0 END), 0)`,
    totalOutIQD: sql<number>`COALESCE(SUM(CASE WHEN direction = 'out' THEN amount_iqd ELSE 0 END), 0)`,
    totalInUSD: sql<number>`COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_usd ELSE 0 END), 0)`,
    totalOutUSD: sql<number>`COALESCE(SUM(CASE WHEN direction = 'out' THEN amount_usd ELSE 0 END), 0)`,
  }).from(schema.cashRegisterTransactions)
    .where(eq(schema.cashRegisterTransactions.sessionId, sessionId));

  const r = txns[0];
  return {
    expectedIQD: openingIQD + (Number(r?.totalInIQD) || 0) - (Number(r?.totalOutIQD) || 0),
    expectedUSD: openingUSD + (Number(r?.totalInUSD) || 0) - (Number(r?.totalOutUSD) || 0),
    totalInIQD: Number(r?.totalInIQD) || 0,
    totalOutIQD: Number(r?.totalOutIQD) || 0,
    totalInUSD: Number(r?.totalInUSD) || 0,
    totalOutUSD: Number(r?.totalOutUSD) || 0,
  };
}

// Helper: add journal entry
export async function addJournalEntry(params: {
  storeId: string;
  userId: string;
  entryType: string;
  description: string;
  debitAmountIQD?: number;
  creditAmountIQD?: number;
  debitAmountUSD?: number;
  creditAmountUSD?: number;
  referenceType?: string;
  referenceId?: string;
  relatedParty?: string;
}) {
  // Get next sequence number
  const [lastEntry] = await db.select({ seq: sql<number>`MAX(sequence_number)` })
    .from(schema.journalEntries)
    .where(eq(schema.journalEntries.storeId, params.storeId));
  const nextSeq = (Number(lastEntry?.seq) || 0) + 1;

  const today = new Date().toISOString().split("T")[0];
  await db.insert(schema.journalEntries).values({
    id: nanoid(),
    storeId: params.storeId,
    userId: params.userId,
    sequenceNumber: nextSeq,
    entryDate: today,
    entryType: params.entryType,
    description: params.description,
    debitAmountIQD: params.debitAmountIQD || 0,
    creditAmountIQD: params.creditAmountIQD || 0,
    debitAmountUSD: String(params.debitAmountUSD || 0),
    creditAmountUSD: String(params.creditAmountUSD || 0),
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    relatedParty: params.relatedParty,
  });
  return nextSeq;
}

// Helper: add cash register transaction (called from other routers too)
export async function addCashTransaction(params: {
  storeId: string;
  userId: string;
  transactionType: string;
  direction: "in" | "out";
  amountIQD: number;
  amountUSD?: number;
  currency?: string;
  referenceType?: string;
  referenceId?: string;
  description?: string;
}) {
  const session = await getActiveSession(params.storeId);
  if (!session) return null; // No open session, skip

  await db.insert(schema.cashRegisterTransactions).values({
    id: nanoid(),
    storeId: params.storeId,
    sessionId: session.id,
    userId: params.userId,
    transactionType: params.transactionType,
    direction: params.direction,
    amountIQD: params.amountIQD || 0,
    amountUSD: String(params.amountUSD || 0),
    currency: params.currency || "IQD",
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    description: params.description,
  });
  return session.id;
}

export const cashRegisterRouter = router({
  // Get current active session
  activeSession: protectedProcedure.use(requirePermission("accountingView")).query(async ({ ctx }) => {
    const session = await getActiveSession(ctx.user.storeId);
    if (!session) return null;

    const balances = await calculateExpectedBalance(
      session.id,
      session.openingBalanceIQD,
      Number(session.openingBalanceUSD) || 0
    );

    return { ...session, ...balances };
  }),

  // Open a new session
  openSession: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    openingBalanceIQD: z.number().min(0),
    openingBalanceUSD: z.number().min(0).optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    // Check if there's already an open session
    const existing = await getActiveSession(ctx.user.storeId);
    if (existing) {
      throw new Error("يوجد قاصة مفتوحة بالفعل. أغلقها أولاً.");
    }

    const id = nanoid();
    const today = new Date().toISOString().split("T")[0];

    await db.insert(schema.cashRegisterSessions).values({
      id,
      storeId: ctx.user.storeId,
      openedBy: ctx.user.name || ctx.user.userId,
      sessionDate: today,
      status: "open",
      openingBalanceIQD: input.openingBalanceIQD,
      openingBalanceUSD: String(input.openingBalanceUSD || 0),
      notes: input.notes,
    });

    // Journal entry
    await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: "cash_register_open",
      description: `فتح القاصة — رصيد افتتاحي: ${input.openingBalanceIQD.toLocaleString()} IQD`,
      debitAmountIQD: input.openingBalanceIQD,
      debitAmountUSD: input.openingBalanceUSD || 0,
      referenceType: "cash_session",
      referenceId: id,
    });

    return { id };
  }),

  // Close session
  closeSession: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    closingBalanceIQD: z.number().min(0),
    closingBalanceUSD: z.number().min(0).optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const session = await getActiveSession(ctx.user.storeId);
    if (!session) throw new Error("لا توجد قاصة مفتوحة");

    const balances = await calculateExpectedBalance(
      session.id,
      session.openingBalanceIQD,
      Number(session.openingBalanceUSD) || 0
    );

    const diffIQD = input.closingBalanceIQD - balances.expectedIQD;
    const diffUSD = (input.closingBalanceUSD || 0) - balances.expectedUSD;

    await db.update(schema.cashRegisterSessions).set({
      status: "closed",
      closedBy: ctx.user.name || ctx.user.userId,
      closingBalanceIQD: input.closingBalanceIQD,
      closingBalanceUSD: String(input.closingBalanceUSD || 0),
      expectedBalanceIQD: balances.expectedIQD,
      expectedBalanceUSD: String(balances.expectedUSD),
      differenceIQD: diffIQD,
      differenceUSD: String(diffUSD),
      notes: input.notes,
      closedAt: new Date(),
    }).where(eq(schema.cashRegisterSessions.id, session.id));

    // Journal entry
    const status = diffIQD === 0 && diffUSD === 0 ? "متطابق" : diffIQD > 0 ? "فائض" : "عجز";
    await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: "cash_register_close",
      description: `إغلاق القاصة — الفعلي: ${input.closingBalanceIQD.toLocaleString()} IQD | المتوقع: ${balances.expectedIQD.toLocaleString()} IQD | ${status}: ${Math.abs(diffIQD).toLocaleString()} IQD`,
      creditAmountIQD: input.closingBalanceIQD,
      creditAmountUSD: input.closingBalanceUSD || 0,
      referenceType: "cash_session",
      referenceId: session.id,
    });

    return {
      expectedIQD: balances.expectedIQD,
      expectedUSD: balances.expectedUSD,
      actualIQD: input.closingBalanceIQD,
      actualUSD: input.closingBalanceUSD || 0,
      differenceIQD: diffIQD,
      differenceUSD: diffUSD,
    };
  }),

  // Manual deposit
  deposit: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    amountIQD: z.number().min(0).optional(),
    amountUSD: z.number().min(0).optional(),
    description: z.string(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const session = await getActiveSession(ctx.user.storeId);
    if (!session) throw new Error("لا توجد قاصة مفتوحة");

    await addCashTransaction({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      transactionType: "deposit",
      direction: "in",
      amountIQD: input.amountIQD || 0,
      amountUSD: input.amountUSD || 0,
      referenceType: "manual",
      description: input.description,
    });

    await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: "deposit",
      description: `إيداع في القاصة: ${input.description}`,
      debitAmountIQD: input.amountIQD || 0,
      debitAmountUSD: input.amountUSD || 0,
      referenceType: "cash_deposit",
    });

    return { success: true };
  }),

  // Manual withdrawal
  withdraw: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    amountIQD: z.number().min(0).optional(),
    amountUSD: z.number().min(0).optional(),
    description: z.string(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    const session = await getActiveSession(ctx.user.storeId);
    if (!session) throw new Error("لا توجد قاصة مفتوحة");

    await addCashTransaction({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      transactionType: "withdrawal",
      direction: "out",
      amountIQD: input.amountIQD || 0,
      amountUSD: input.amountUSD || 0,
      referenceType: "manual",
      description: input.description,
    });

    await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: "withdrawal",
      description: `سحب من القاصة: ${input.description}`,
      creditAmountIQD: input.amountIQD || 0,
      creditAmountUSD: input.amountUSD || 0,
      referenceType: "cash_withdrawal",
    });

    return { success: true };
  }),

  // List transactions for current session
  transactions: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    sessionId: z.string().optional(),
    limit: z.number().default(50),
  }).optional()).query(async ({ input, ctx }) => {
    let sessionId = input?.sessionId;
    if (!sessionId) {
      const session = await getActiveSession(ctx.user.storeId);
      if (!session) return [];
      sessionId = session.id;
    }

    return db.select().from(schema.cashRegisterTransactions)
      .where(and(
        eq(schema.cashRegisterTransactions.sessionId, sessionId),
        eq(schema.cashRegisterTransactions.storeId, ctx.user.storeId)
      ))
      .orderBy(desc(schema.cashRegisterTransactions.createdAt))
      .limit(input?.limit || 50);
  }),

  // Session history
  history: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    limit: z.number().default(30),
    offset: z.number().default(0),
  }).optional()).query(async ({ input, ctx }) => {
    return db.select().from(schema.cashRegisterSessions)
      .where(eq(schema.cashRegisterSessions.storeId, ctx.user.storeId))
      .orderBy(desc(schema.cashRegisterSessions.openedAt))
      .limit(input?.limit || 30)
      .offset(input?.offset || 0);
  }),

  // Daily summary
  dailySummary: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    date: z.string().optional(),
  }).optional()).query(async ({ input, ctx }) => {
    const date = input?.date || new Date().toISOString().split("T")[0];

    // Get session for this date
    const [session] = await db.select().from(schema.cashRegisterSessions)
      .where(and(
        eq(schema.cashRegisterSessions.storeId, ctx.user.storeId),
        eq(schema.cashRegisterSessions.sessionDate, date)
      ))
      .limit(1);

    if (!session) return null;

    // Get transaction breakdown
    const breakdown = await db.select({
      transactionType: schema.cashRegisterTransactions.transactionType,
      direction: schema.cashRegisterTransactions.direction,
      totalIQD: sum(schema.cashRegisterTransactions.amountIQD),
      totalUSD: sum(schema.cashRegisterTransactions.amountUSD),
      txnCount: count(),
    }).from(schema.cashRegisterTransactions)
      .where(eq(schema.cashRegisterTransactions.sessionId, session.id))
      .groupBy(schema.cashRegisterTransactions.transactionType, schema.cashRegisterTransactions.direction);

    const balances = await calculateExpectedBalance(
      session.id,
      session.openingBalanceIQD,
      Number(session.openingBalanceUSD) || 0
    );

    return {
      session,
      balances,
      breakdown: breakdown.map(b => ({
        type: b.transactionType,
        direction: b.direction,
        totalIQD: Number(b.totalIQD) || 0,
        totalUSD: Number(b.totalUSD) || 0,
        count: Number(b.txnCount) || 0,
      })),
    };
  }),

  // Journal entries list
  journal: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    search: z.string().optional(),
    entryType: z.string().optional(),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
    limit: z.number().default(100),
  })).query(async ({ input, ctx }) => {
    const conditions = [eq(schema.journalEntries.storeId, ctx.user.storeId)];
    if (input.entryType) conditions.push(eq(schema.journalEntries.entryType, input.entryType));
    if (input.dateFrom) conditions.push(gte(schema.journalEntries.entryDate, input.dateFrom));
    if (input.dateTo) conditions.push(lte(schema.journalEntries.entryDate, input.dateTo));

    let query = db.select().from(schema.journalEntries)
      .where(and(...conditions))
      .orderBy(desc(schema.journalEntries.sequenceNumber))
      .limit(input.limit);

    const results = await query;

    if (input.search) {
      const s = input.search.toLowerCase();
      return results.filter(r => (r.description || "").toLowerCase().includes(s) || (r.relatedParty || "").toLowerCase().includes(s));
    }
    return results;
  }),

});

