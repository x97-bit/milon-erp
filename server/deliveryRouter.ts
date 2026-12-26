import { bankDocumentSelection } from "../shared/v4bankSelection";
import { prepareV5BankDocument, postV5BankDocument, reverseV5BankDocument, withV5BankOperation, assertV5MaintenanceRefundAccount } from "./v5bankDocument";
import { operationRequestId, readOperation, withOperation } from "./operationReceipt";
import { assertDeliveryDistinct, assertDeliveryUpdate } from "./unifiedDeliveryGuard";
import { isUnifiedOn } from "./unifiedGate";
import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, and, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { addCashTransaction, addJournalEntry, requireCashTransaction } from "./financePostingService";
import { assertAccountingPeriodOpen, parseCanonicalBusinessDate } from "./accountingPeriodGuard";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";

import { deliveryFees, deliveryShipments, deliveryShipmentEvents, deliveryAllocations } from "../drizzle/rem24delivery";
import { assertShipmentCustody, assertShipmentSource, shipmentTransferClaim } from "./deliveryLineage";
import { courier } from "./unifiedcourier";

const money = z.number().int().nonnegative().max(2147483647);
const shipmentState = z.enum(["pending_assignment", "assigned", "dispatched", "delivered", "collection_pending", "collected", "settlement_pending", "settled", "failed", "returned", "cancelled"]);
const shipmentTransitions: Record<string, readonly string[]> = {
  pending_assignment: ["assigned", "cancelled"], assigned: ["dispatched", "cancelled"],
  dispatched: ["delivered", "failed", "returned"], delivered: ["collection_pending", "collected", "returned"],
  collection_pending: ["collection_pending", "collected", "returned"], collected: ["settlement_pending", "returned"],
  settlement_pending: ["collection_pending", "collected", "returned"], failed: ["assigned", "returned", "cancelled"], settled: ["returned"], returned: [], cancelled: [],
};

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
    const company = {
      id,
      storeId: ctx.user.storeId,
      name: input.name,
      phone: input.phone || null,
      contactPerson: input.contactPerson || null,
      notes: input.notes || null,
    };
    if (isUnifiedOn(company.storeId, "delivery-check")) {
      await db.transaction(async tx => {
        await assertDeliveryDistinct(tx, company.storeId, input);
        await tx.insert(schema.deliveryCompanies).values(company);
      });
    } else await db.insert(schema.deliveryCompanies).values(company);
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
    const updateData: Partial<typeof schema.deliveryCompanies.$inferInsert> = { updatedAt: new Date() };
    if (data.name !== undefined) updateData.name = data.name;
    if (data.phone !== undefined) updateData.phone = data.phone;
    if (data.contactPerson !== undefined) updateData.contactPerson = data.contactPerson;
    if (data.notes !== undefined) updateData.notes = data.notes;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    
    const storeId = ctx.user.storeId;
    const table = schema.deliveryCompanies;
    const owned = and(eq(table.id, id), eq(table.storeId, storeId));
    if (isUnifiedOn(storeId, "delivery-check") && (data.name !== undefined || data.phone !== undefined)) {
      await db.transaction(async tx => {
        await assertDeliveryUpdate(tx, storeId, id, data);
        await tx.update(table).set(updateData).where(owned);
      });
    } else await db.update(table).set(updateData).where(owned);
    return { success: true };
  }),

  // List transactions for a company
  listTransactions: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    companyId: z.string(),
    limit: z.number().int().min(1).max(2001).default(50),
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
    requestId: operationRequestId.optional(),
    companyId: z.string(),
    paymentMethod: z.enum(["cash","bank_transfer"]).default("cash"),
    bank: bankDocumentSelection.optional(),
    amountDinar: money,
    direction: z.enum(["in", "out"]).default("in"),
    // Explicit NEW store-borne deduction only. Legacy deliveryFee is never read.
    feeDinar: money.default(0),
    feeReason: z.string().trim().max(500).optional(),
    allocations: z.array(z.object({ shipmentId: z.string().min(1).max(64), amountDinar: money.refine(n => n > 0) })).max(100).optional(),
    settlementDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
    reference: z.string().optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx,ctx.user,"delivery.recordSettlement",input,async () => {
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.settlementDate, executor: tx });
    await prepareV5BankDocument(tx,ctx.user,{...input,currency:"IQD"});
    if(input.bank && input.amountDinar===0) throw new TRPCError({code:"BAD_REQUEST",message:"المقاصة ليست تحويل حساب مالي"});
    const id = nanoid();
    const [company] = await tx.select().from(schema.deliveryCompanies)
      .where(and(eq(schema.deliveryCompanies.id, input.companyId), eq(schema.deliveryCompanies.storeId, ctx.user.storeId)))
      .limit(1).for("update");
    if (!company) throw new TRPCError({ code: "NOT_FOUND", message: "شركة التوصيل غير موجودة في متجرك" });
    const pendingBalance = Number(company.pendingBalanceDinar) || 0;
    const isPayout = input.direction === "out";
    if (isPayout ? pendingBalance >= 0 : pendingBalance <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "اتجاه التسوية لا يطابق رصيد شركة التوصيل" });
    const grossDinar = input.amountDinar + input.feeDinar;
    if (grossDinar <= 0 || grossDinar > 2147483647 || (isPayout && input.feeDinar > 0) || (input.feeDinar > 0 && (!input.feeReason || input.feeReason.length < 3))) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "أدخل نقداً أو استقطاعاً موجباً؛ الاستقطاع على المتجر للتحصيل فقط ويتطلب سبباً صريحاً" });
    }
    if (grossDinar > Math.abs(pendingBalance)) throw new TRPCError({ code: "BAD_REQUEST", message: `مبلغ التسوية أكبر من الرصيد المتاح (${Math.abs(pendingBalance).toLocaleString()} د.ع)` });
    // Signed ledger amounts preserve balance = sales - settlements for both directions.
    const signedAmount = isPayout ? -input.amountDinar : input.amountDinar;
    const description = `${isPayout ? "سداد لشركة توصيل" : "تحصيل شركة توصيل"}: ${company.name}`;

    const cashTransaction = input.paymentMethod === "cash" && input.amountDinar > 0 ? await requireCashTransaction({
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
    }) : null;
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

    let feeExpenseId: string | null = null;
    if (input.feeDinar > 0) {
      feeExpenseId = nanoid();
      const feeId = nanoid();
      // Existing accounting reports sum expenses, including signed reversal rows.
      // This is a noncash set-off, NOT a bank transfer or a till expense.
      await tx.insert(schema.expenses).values({ id: feeExpenseId, storeId: ctx.user.storeId, userId: ctx.user.userId,
        category: "transport", description: `استقطاع أجرة على المتجر: ${company.name} — ${input.feeReason}`,
        amountDinar: input.feeDinar, amountUSD: "0", expenseDate: input.settlementDate,
        paymentMethod: "delivery_offset", reference: id, notes: input.feeReason });
      const feeJournal = await addJournalEntry({ storeId: ctx.user.storeId, userId: ctx.user.userId,
        entryType: "expense", description: `استقطاع أجرة توصيل غير نقدي: ${input.feeReason}`,
        creditAmountIQD: input.feeDinar, referenceType: "expense", referenceId: feeExpenseId,
        entryDate: input.settlementDate, relatedParty: company.name, executor: tx });
      await tx.insert(deliveryFees).values({ id: feeId, storeId: ctx.user.storeId, companyId: company.id,
        settlementId: id, feeDinar: input.feeDinar, feeReason: input.feeReason!, expenseId: feeExpenseId, journalEntryId: feeJournal.id });
      await tx.insert(schema.deliveryTransactions).values({ id: feeId, storeId: ctx.user.storeId,
        deliveryCompanyId: company.id, transactionType: "adjustment", amountDinar: -input.feeDinar,
        amountUSD: 0, transactionDate: input.settlementDate, reference: feeExpenseId,
        journalEntryId: feeJournal.id, notes: `استقطاع أجرة معتمد على المتجر: ${input.feeReason}` });
    }
    if (input.allocations?.length) {
      if (isPayout || new Set(input.allocations.map(a => a.shipmentId)).size !== input.allocations.length || input.allocations.reduce((n, a) => n + a.amountDinar, 0) !== grossDinar)
        throw new TRPCError({ code: "BAD_REQUEST", message: "توزيع التسوية يجب أن يطابق النقد والاستقطاع دون تكرار شحنة" });
      for (const allocation of [...input.allocations].sort((a,b) => a.shipmentId.localeCompare(b.shipmentId))) {
        const [shipment] = await tx.select().from(deliveryShipments).where(and(eq(deliveryShipments.id, allocation.shipmentId), eq(deliveryShipments.storeId, ctx.user.storeId), eq(deliveryShipments.companyId, company.id))).limit(1).for("update");
        if (!shipment || !["collection_pending", "collected", "settlement_pending"].includes(shipment.state) || input.settlementDate < shipment.eventDate || allocation.amountDinar > shipment.collectedDinar - shipment.settledDinar)
          throw new TRPCError({ code: "BAD_REQUEST", message: "الشحنة لا تملك تحصيلاً متاحاً كافياً للتوزيع" });
        assertShipmentCustody(shipment);
        const settledDinar = shipment.settledDinar + allocation.amountDinar;
        const state = settledDinar === shipment.expectedDinar ? "settled" : "settlement_pending";
        await tx.update(deliveryShipments).set({ settledDinar, state, eventDate: input.settlementDate, version: shipment.version + 1 }).where(and(eq(deliveryShipments.id, shipment.id), eq(deliveryShipments.storeId, ctx.user.storeId)));
        await tx.insert(deliveryAllocations).values({ id: nanoid(), storeId: ctx.user.storeId, settlementId: id, shipmentId: shipment.id, amountDinar: allocation.amountDinar });
        await tx.insert(deliveryShipmentEvents).values({ id: nanoid(), storeId: ctx.user.storeId, shipmentId: shipment.id, fromState: shipment.state, toState: state, version: shipment.version + 1, eventDate: input.settlementDate, collectedDinar: shipment.collectedDinar, reason: `توزيع تسوية ${id}: ${allocation.amountDinar} IQD`, actorId: ctx.user.userId });
      }
    }
    const signedGross = isPayout ? -grossDinar : grossDinar;
    const balanceUpdate: any = await tx.update(schema.deliveryCompanies).set({
      pendingBalanceDinar: sql`${schema.deliveryCompanies.pendingBalanceDinar} - ${signedGross}`,
      updatedAt: new Date(),
    }).where(and(eq(schema.deliveryCompanies.id, input.companyId), eq(schema.deliveryCompanies.storeId, ctx.user.storeId), eq(schema.deliveryCompanies.pendingBalanceDinar, pendingBalance)));
    const affectedRows = Number(balanceUpdate?.[0]?.affectedRows ?? balanceUpdate?.affectedRows ?? 0);
    if (affectedRows === 0) throw new TRPCError({ code: "CONFLICT", message: "تغير رصيد شركة التوصيل أثناء التسوية؛ راجع الرصيد وأعد المحاولة" });

    const bankPosting = input.amountDinar > 0 ? await postV5BankDocument(tx,ctx.user,{...input,currency:"IQD",journalEntryId:journalEntry.id,reason:description}) : null;
    return { id, ...(bankPosting != null ? { bankPosting } : {}), cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id, feeExpenseId, feeDinar: input.feeDinar, grossDinar, remainingBalanceDinar: pendingBalance - signedGross };
  }))),

  settlementStatus: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({ requestId: operationRequestId })).query(({ctx,input}) => readOperation(db,ctx.user,"delivery.recordSettlement",input.requestId)),

  voidSettlement: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    requestId: operationRequestId.optional(),
    id: z.string(),
    reason: z.string().trim().min(3).max(500),
    reversalDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
  })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx, ctx.user, "delivery.voidSettlement", input, async () => {
    // The reversal posts on `reversalDate`: refuse it before any effect when
    // that day lies inside a closed accounting period.
    const reversalDate = parseCanonicalBusinessDate(input.reversalDate || businessDate());
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: reversalDate, executor: tx });
    const [settlement] = await tx.select().from(schema.deliveryTransactions).where(and(
      eq(schema.deliveryTransactions.id, input.id),
      eq(schema.deliveryTransactions.storeId, ctx.user.storeId),
      eq(schema.deliveryTransactions.transactionType, "settlement"),
    )).limit(1).for("update");
    if (!settlement) throw new TRPCError({ code: "NOT_FOUND", message: "تسوية التوصيل غير موجودة في متجرك" });
    if (settlement.notes && /"kind"\s*:\s*"party_allocation(?:_reversal)?"/.test(settlement.notes)) throw new TRPCError({code:'CONFLICT',message:'هذه تسوية تخصيص طرف غير نقدية؛ اعكس أصل التخصيص مع طرفيه'});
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

    if (reversalDate < settlement.transactionDate) throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ العكس لا يسبق التسوية" });
    const [fee] = await tx.select().from(deliveryFees).where(and(eq(deliveryFees.storeId, ctx.user.storeId), eq(deliveryFees.settlementId, settlement.id))).limit(1);
    const feeDinar = fee?.feeDinar || 0;
    const amountIQD = Number(settlement.amountDinar) || 0;
    const amountUSD = Number(settlement.amountUSD) || 0;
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
    if (fee) {
      const reversalExpenseId = nanoid();
      await tx.insert(schema.expenses).values({ id: reversalExpenseId, storeId: ctx.user.storeId, userId: ctx.user.userId,
        category: "transport", description: `عكس استقطاع أجرة: ${input.reason}`, amountDinar: -fee.feeDinar,
        amountUSD: "0", expenseDate: reversalDate, paymentMethod: "delivery_offset", reference: fee.expenseId, notes: `عكس تسوية ${settlement.id}` });
      const feeJournal = await addJournalEntry({ storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "expense_reversal",
        description: `عكس أجرة توصيل غير نقدي: ${input.reason}`, debitAmountIQD: fee.feeDinar,
        referenceType: "expense", referenceId: reversalExpenseId, entryDate: reversalDate, executor: tx });
      await tx.insert(schema.financialReversals).values({ id: nanoid(), storeId: ctx.user.storeId,
        sourceType: "delivery_fee", sourceId: fee.id, reversalDate, reason: input.reason,
        amountIQD: fee.feeDinar, amountUSD: "0", sourceJournalEntryId: fee.journalEntryId,
        reversalJournalEntryId: feeJournal.id, reversedBy: ctx.user.userId });
      await tx.insert(schema.deliveryTransactions).values({ id: nanoid(), storeId: ctx.user.storeId, deliveryCompanyId: company.id,
        transactionType: "adjustment", amountDinar: fee.feeDinar, amountUSD: 0, transactionDate: reversalDate,
        reference: reversalExpenseId, journalEntryId: feeJournal.id, notes: `عكس استقطاع التسوية ${settlement.id}: ${input.reason}` });
    }
    const allocations = await tx.select().from(deliveryAllocations).where(and(eq(deliveryAllocations.storeId, ctx.user.storeId), eq(deliveryAllocations.settlementId, settlement.id))).orderBy(deliveryAllocations.shipmentId);
    for (const allocation of allocations) {
      const [shipment] = await tx.select().from(deliveryShipments).where(and(eq(deliveryShipments.id, allocation.shipmentId), eq(deliveryShipments.storeId, ctx.user.storeId))).limit(1).for("update");
      if (!shipment || shipment.companyId !== company.id || reversalDate < shipment.eventDate || shipment.settledDinar < allocation.amountDinar) throw new TRPCError({ code: "CONFLICT", message: "تعذر مطابقة توزيع الشحنة عند العكس" });
      assertShipmentCustody(shipment);
      const state = ["returned", "cancelled"].includes(shipment.state) ? shipment.state : "settlement_pending";
      await tx.update(deliveryShipments).set({ settledDinar: shipment.settledDinar - allocation.amountDinar, state, eventDate: reversalDate, version: shipment.version + 1 }).where(and(eq(deliveryShipments.id, shipment.id), eq(deliveryShipments.storeId, ctx.user.storeId)));
      await tx.insert(deliveryShipmentEvents).values({ id: nanoid(), storeId: ctx.user.storeId, shipmentId: shipment.id, fromState: shipment.state, toState: state, version: shipment.version + 1, eventDate: reversalDate, collectedDinar: shipment.collectedDinar, reason: `عكس توزيع ${settlement.id}: ${input.reason}`, actorId: ctx.user.userId });
    }
    await tx.update(schema.deliveryCompanies).set({
      pendingBalanceDinar: sql`${schema.deliveryCompanies.pendingBalanceDinar} + ${amountIQD + feeDinar}`,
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
      amountIQD: Math.abs(amountIQD),
      amountUSD: String(Math.abs(amountUSD)),
      sourceCashTransactionId: settlement.cashTransactionId,
      sourceJournalEntryId: settlement.journalEntryId,
      reversalCashTransactionId: reversalCashTransaction?.id || null,
      reversalJournalEntryId: reversalJournal.id,
      reversedBy: ctx.user.userId,
    });
    const bankPosting = !settlement.cashTransactionId && Math.abs(amountIQD)>0 ? await reverseV5BankDocument(tx,ctx.user,{originalJournalEntryId:settlement.journalEntryId!,reversalJournalEntryId:reversalJournal.id,reference:"reverse:"+reversalJournal.id,reason:input.reason}) : null;
    return { success: true, ...(bankPosting != null ? { bankPosting } : {}), reversalId, reversalCashTransactionId: reversalCashTransaction?.id || null, reversalJournalEntryId: reversalJournal.id };
  }))),

  // Full read-only snapshot, independent of legacy listTransactions' row cap.
  statement: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    companyId: z.string().min(1).max(64),
    from: z.string().refine(isCanonicalBusinessDate).optional(),
    to: z.string().refine(isCanonicalBusinessDate).optional(),
    page: z.number().int().min(1).max(1000000).default(1),
    limit: z.number().int().min(1).max(200).default(50),
  }).refine(x => !x.from || !x.to || x.from <= x.to, "نهاية الفترة تسبق بدايتها")).query(async ({ input, ctx }) => db.transaction(async tx => {
    const [company] = await tx.select().from(schema.deliveryCompanies).where(and(eq(schema.deliveryCompanies.id, input.companyId), eq(schema.deliveryCompanies.storeId, ctx.user.storeId))).limit(1);
    if (!company) throw new TRPCError({ code: "NOT_FOUND", message: "شركة التوصيل غير موجودة في متجرك" });
    // Exactly the same mirror suppression, signed IQD/USD and reversal evidence
    // as the unified source. Reference deliveryFee rows never enter totals.
    const branches = courier({ storeId: ctx.user.storeId, partyId: "", delivery: company.id, can: { debt: false, sale: false, maintenance: false, installment: false, supplier: false, delivery: true, voucher: false } });
    // Legacy source tables have mixed collations; standardize before UNION,
    // exactly as the unified statement does, retaining exact event identity.
    const source = sql.join(branches.map(branch => {
      const field = (name: string) => sql`CONVERT(x.${sql.identifier(name)} USING utf8mb4) COLLATE utf8mb4_bin AS ${sql.identifier(name)}`;
      return sql`(SELECT ${sql.join(["eventKey", "sourceId", "ref", "eventDate", "label", "currency", "method", "reversalOf"].map(field), sql`, `)},
        CAST(x.amount AS DECIMAL(36,2)) amount, CAST(x.paid AS DECIMAL(36,2)) paid, x.incomplete
        FROM (${branch}) x)`;
    }), sql` UNION ALL `);
    const events = sql`SELECT x.* FROM (${source}) x WHERE x.eventKey NOT LIKE 'delivery:fee:%' AND x.eventKey NOT LIKE 'delivery:balance:%'`;
    const range = sql`${input.from ? sql`eventDate >= ${input.from}` : sql`1=1`} AND ${input.to ? sql`eventDate <= ${input.to}` : sql`1=1`}`;
    const [rawTotals] = await tx.execute(sql`SELECT currency,
      COALESCE(SUM(CASE WHEN ${input.from ? sql`eventDate < ${input.from}` : sql`1=0`} THEN amount ELSE 0 END),0) opening,
      COALESCE(SUM(CASE WHEN ${range} THEN amount ELSE 0 END),0) movement,
      COALESCE(SUM(CASE WHEN ${input.to ? sql`eventDate <= ${input.to}` : sql`1=1`} THEN amount ELSE 0 END),0) closing,
      SUM(CASE WHEN ${range} THEN 1 ELSE 0 END) total,
      COALESCE(SUM(incomplete),0) incomplete,
      COALESCE(SUM(amount),0) evidenceTotal
      FROM (${events}) allEvents GROUP BY currency`);
    const evidenceRows = rawTotals as unknown as Array<Record<string, unknown>>;
    for (const currency of ["IQD", "USD"]) if (!evidenceRows.some(r => r.currency === currency)) evidenceRows.push({ currency, opening: 0, movement: 0, closing: 0, total: 0, incomplete: 0, evidenceTotal: 0 });
    const totals = evidenceRows.map(row => {
      const rawCurrent = row.currency === "USD" ? company.pendingBalanceUSD : company.pendingBalanceDinar;
      const current = rawCurrent == null ? null : Number(rawCurrent);
      const complete = Number(row.incomplete) === 0 && current !== null && Number.isFinite(current) && current === Number(row.evidenceTotal);
      return { currency: String(row.currency), opening: complete ? Number(row.opening) : null, movement: Number(row.movement),
        closing: complete ? Number(row.closing) : null, current, total: Number(row.total), complete,
        reconciliationDifference: current == null ? null : current - Number(row.evidenceTotal) };
    });
    const [rawItems] = await tx.execute(sql`SELECT eventKey, sourceId, ref, eventDate, label, currency, amount, paid, method, reversalOf, incomplete,
      runningBalance FROM (SELECT e.*, SUM(amount) OVER (PARTITION BY currency ORDER BY eventDate, eventKey ROWS UNBOUNDED PRECEDING) runningBalance FROM (${events}) e) running
      WHERE ${range} ORDER BY eventDate, eventKey LIMIT ${input.limit} OFFSET ${(input.page - 1) * input.limit}`);
    const items = (rawItems as unknown as Array<Record<string, unknown>>).map(row => ({
      eventKey: String(row.eventKey), sourceId: String(row.sourceId), reference: String(row.ref), date: row.eventDate == null ? null : String(row.eventDate),
      type: String(row.label), currency: String(row.currency), amount: row.amount == null ? null : Number(row.amount),
      paid: row.paid == null ? null : Number(row.paid), method: row.method == null ? null : String(row.method),
      reversalOf: row.reversalOf == null ? null : String(row.reversalOf), incomplete: Boolean(Number(row.incomplete)),
      balance: totals.find(t => t.currency === row.currency)?.complete ? Number(row.runningBalance) : null,
    }));
    const total = totals.reduce((n,t) => n + t.total, 0);
    return { companyId: company.id, companyName: company.name, totals, items, total, page: input.page, limit: input.limit,
      hasMore: input.page * input.limit < total, complete: totals.length > 0 && totals.every(t => t.complete),
      referenceFeePolicy: "legacy_reference_only" as const };
  // Drizzle concatenates WITH CONSISTENT SNAPSHOT and READ ONLY without the
  // MySQL-required comma. REPEATABLE READ establishes the shared snapshot at
  // the first company SELECT, before totals/items, without that invalid clause.
  }, { isolationLevel: "repeatable read", accessMode: "read only" })),

  // Logistics only: the sales invoice, stock and aggregate company receivable
  // remain untouched. Actual customer collection becomes courier custody here.
  registerShipment: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    requestId: operationRequestId.optional(), saleId: z.string().min(1).max(64),
    eventDate: z.string().refine(isCanonicalBusinessDate), reason: z.string().trim().min(3).max(500),
  })).mutation(async ({ input, ctx }) => db.transaction(async tx => withOperation(tx, ctx.user, "delivery.registerShipment", input, async () => {
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.eventDate, executor: tx });
    const [sale] = await tx.select().from(schema.sales).where(and(eq(schema.sales.id, input.saleId), eq(schema.sales.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!sale || sale.saleType !== "delivery" || sale.status !== "posted" || !sale.deliveryCompanyId) throw new TRPCError({ code: "BAD_REQUEST", message: "اختر فاتورة توصيل معتمدة من متجرك" });
    if (!isCanonicalBusinessDate(sale.saleDate) || input.eventDate < sale.saleDate || sale.totalPriceUSD !== 0 || !Number.isInteger(sale.totalPriceDinar) || Number(sale.totalPriceDinar) <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ أو عملة أو قيمة الفاتورة لا تسمح بتسجيل الشحنة" });
    const [existing] = await tx.select().from(deliveryShipments).where(and(eq(deliveryShipments.storeId, ctx.user.storeId), eq(deliveryShipments.saleId, sale.id))).limit(1);
    if (existing) throw new TRPCError({ code: "CONFLICT", message: "الشحنة مسجلة لهذه الفاتورة؛ راجع سجلها" });
    const [company] = await tx.select().from(schema.deliveryCompanies).where(and(eq(schema.deliveryCompanies.id, sale.deliveryCompanyId), eq(schema.deliveryCompanies.storeId, ctx.user.storeId))).limit(1);
    if (!company) throw new TRPCError({ code: "NOT_FOUND", message: "شركة الفاتورة غير موجودة في متجرك" });
    const id = nanoid();
    await tx.insert(deliveryShipments).values({ id, storeId: ctx.user.storeId, saleId: sale.id, companyId: company.id,
      state: "pending_assignment", expectedDinar: sale.totalPriceDinar!, collectedDinar: 0, settledDinar: 0, version: 1, eventDate: input.eventDate });
    await tx.insert(deliveryShipmentEvents).values({ id: nanoid(), storeId: ctx.user.storeId, shipmentId: id,
      fromState: null, toState: "pending_assignment", version: 1, eventDate: input.eventDate, reason: input.reason, actorId: ctx.user.userId });
    return { id, state: "pending_assignment" as const, version: 1 };
  }))),

  // An explicit pre-custody transfer. Keep original delivery ledger rows intact;
  // dated paired adjustments transfer the claim, not revenue, cash or stock.
  // Aggregate legacy settlements are never guessed into shipment allocations.
  reassignShipment: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    requestId: operationRequestId.optional(), id: z.string().min(1).max(64), version: z.number().int().positive(),
    companyId: z.string().min(1).max(64), eventDate: z.string().refine(isCanonicalBusinessDate),
    reason: z.string().trim().min(3).max(500),
  })).mutation(async ({ input, ctx }) => db.transaction(async tx => withOperation(tx, ctx.user, "delivery.reassignShipment", input, async () => {
    const storeId = ctx.user.storeId;
    await assertAccountingPeriodOpen({ storeId, effectiveDate: input.eventDate, executor: tx });
    const ownedShipment = and(eq(deliveryShipments.id, input.id), eq(deliveryShipments.storeId, storeId));
    const [identity] = await tx.select().from(deliveryShipments).where(ownedShipment).limit(1);
    if (!identity) throw new TRPCError({ code: "NOT_FOUND", message: "الشحنة غير موجودة في متجرك" });
    // Sale first, like cancellation/returns; re-read the shipment under its lock.
    const [sale] = await tx.select().from(schema.sales).where(and(eq(schema.sales.id, identity.saleId), eq(schema.sales.storeId, storeId))).limit(1).for("update");
    const [shipment] = await tx.select().from(deliveryShipments).where(ownedShipment).limit(1).for("update");
    if (!shipment || shipment.version !== input.version) throw new TRPCError({ code: "CONFLICT", message: "تغيرت الشحنة؛ حدّث سجلها" });
    if (!sale || sale.status !== "posted" || sale.saleType !== "delivery" || sale.deliveryCompanyId !== shipment.companyId ||
      Number(sale.totalPriceUSD) !== 0 || sale.totalPriceDinar !== shipment.expectedDinar)
      throw new TRPCError({ code: "CONFLICT", message: "الفاتورة لا تطابق مطالبة الشحنة؛ راجع حسابها قبل تبديل الناقل" });
    assertShipmentSource(sale, shipment);
    assertShipmentCustody(shipment);
    if (input.companyId === shipment.companyId || input.eventDate < shipment.eventDate || input.eventDate < sale.saleDate ||
      !["pending_assignment", "assigned", "failed"].includes(shipment.state) || shipment.collectedDinar !== 0 || shipment.settledDinar !== 0)
      throw new TRPCError({ code: "BAD_REQUEST", message: "تبديل الناقل مسموح قبل التحصيل فقط، بعد إسناد أو فشل ودون تاريخ رجعي" });
    const companies = new Map<string, typeof schema.deliveryCompanies.$inferSelect>();
    for (const companyId of [shipment.companyId, input.companyId].sort()) {
      const [company] = await tx.select().from(schema.deliveryCompanies).where(and(eq(schema.deliveryCompanies.id, companyId), eq(schema.deliveryCompanies.storeId, storeId))).limit(1).for("update");
      if (!company) throw new TRPCError({ code: "NOT_FOUND", message: "شركة التوصيل غير موجودة في متجرك" });
      companies.set(companyId, company);
    }
    const oldCompany = companies.get(shipment.companyId)!, newCompany = companies.get(input.companyId)!;
    if (!newCompany.isActive) throw new TRPCError({ code: "BAD_REQUEST", message: "اختر شركة توصيل فعالة" });
    const ledger = await tx.select().from(schema.deliveryTransactions).where(and(eq(schema.deliveryTransactions.storeId, storeId), eq(schema.deliveryTransactions.saleId, sale.id)));
    const settlements = await tx.select().from(schema.deliveryTransactions).where(and(eq(schema.deliveryTransactions.storeId, storeId), eq(schema.deliveryTransactions.deliveryCompanyId, oldCompany.id), eq(schema.deliveryTransactions.transactionType, "settlement")));
    for (const settlement of settlements) {
      const [reversed] = await tx.select({ id: schema.financialReversals.id }).from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId, storeId), eq(schema.financialReversals.sourceType, "delivery_settlement"), eq(schema.financialReversals.sourceId, settlement.id))).limit(1);
      if (reversed) continue;
      const allocations = await tx.select().from(deliveryAllocations).where(and(eq(deliveryAllocations.storeId, storeId), eq(deliveryAllocations.settlementId, settlement.id)));
      const [fee] = await tx.select().from(deliveryFees).where(and(eq(deliveryFees.storeId, storeId), eq(deliveryFees.settlementId, settlement.id))).limit(1);
      if (Number(settlement.amountUSD) !== 0 || Number(settlement.amountDinar) < 0 ||
        allocations.reduce((sum, row) => sum + row.amountDinar, 0) !== Number(settlement.amountDinar) + (fee?.feeDinar || 0))
        throw new TRPCError({ code: "CONFLICT", message: "للناقل تسوية غير موزعة؛ طابق العهدة قبل نقل مطالبة الشحنة" });
    }
    const claim = shipmentTransferClaim(ledger, { companyId: shipment.companyId, expectedDinar: shipment.expectedDinar,
      saleDate: sale.saleDate, eventDate: input.eventDate, linkedDeliveryId: sale.linkedDeliveryId });
    if (claim !== shipment.expectedDinar || ledger.some(row => Number(row.amountUSD) !== 0) ||
      oldCompany.pendingBalanceDinar == null || newCompany.pendingBalanceDinar == null || oldCompany.totalDeliveries == null || newCompany.totalDeliveries == null ||
      Number(oldCompany.pendingBalanceDinar) < claim || Number(oldCompany.totalDeliveries) < 1 || Number(newCompany.totalDeliveries) >= 2147483647 ||
      !Number.isInteger(claim) || claim <= 0 || Number(newCompany.pendingBalanceDinar) + claim > 2147483647)
      throw new TRPCError({ code: "CONFLICT", message: "المطالبة غير متاحة كاملة؛ لا يمكن نقل مرتجع أو تحصيل قديم غير موزع تلقائياً" });
    for (const [company, amount, count] of [[oldCompany, -claim, -1], [newCompany, claim, 1]] as const) {
      await tx.update(schema.deliveryCompanies).set({ pendingBalanceDinar: sql`${schema.deliveryCompanies.pendingBalanceDinar} + ${amount}`,
        totalDeliveries: sql`${schema.deliveryCompanies.totalDeliveries} + ${count}`, updatedAt: new Date() })
        .where(and(eq(schema.deliveryCompanies.id, company.id), eq(schema.deliveryCompanies.storeId, storeId)));
      await tx.insert(schema.deliveryTransactions).values({ id: nanoid(), storeId, deliveryCompanyId: company.id,
        saleId: sale.id, transactionType: "adjustment", amountDinar: amount, amountUSD: 0,
        transactionDate: input.eventDate, reference: shipment.id,
        notes: `تبديل ناقل من ${oldCompany.id} إلى ${newCompany.id}: ${input.reason}` });
    }
    await tx.update(schema.sales).set({ deliveryCompanyId: newCompany.id, updatedAt: new Date() }).where(and(eq(schema.sales.id, sale.id), eq(schema.sales.storeId, storeId)));
    await tx.update(deliveryShipments).set({ companyId: newCompany.id, state: "assigned", eventDate: input.eventDate, version: shipment.version + 1 }).where(ownedShipment);
    await tx.insert(deliveryShipmentEvents).values({ id: nanoid(), storeId, shipmentId: shipment.id, fromState: shipment.state,
      toState: "assigned", version: shipment.version + 1, eventDate: input.eventDate, collectedDinar: 0,
      reason: `تبديل ناقل من ${oldCompany.id} إلى ${newCompany.id}: ${input.reason}`, actorId: ctx.user.userId });
    return { id: shipment.id, companyId: newCompany.id, previousCompanyId: oldCompany.id, state: "assigned" as const,
      version: shipment.version + 1, transferredDinar: claim };
  }))),

  transitionShipment: protectedProcedure.use(requirePermission("accountingManage")).input(z.object({
    requestId: operationRequestId.optional(), id: z.string().min(1).max(64), version: z.number().int().positive(),
    state: shipmentState, eventDate: z.string().refine(isCanonicalBusinessDate),
    collectedDinar: money.optional(), reason: z.string().trim().min(3).max(500),
  })).mutation(async ({ input, ctx }) => db.transaction(async tx => withOperation(tx, ctx.user, "delivery.transitionShipment", input, async () => {
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.eventDate, executor: tx });
    const owned = and(eq(deliveryShipments.id, input.id), eq(deliveryShipments.storeId, ctx.user.storeId));
    const [identity] = await tx.select().from(deliveryShipments).where(owned).limit(1);
    if (!identity) throw new TRPCError({ code: "NOT_FOUND", message: "الشحنة غير موجودة في متجرك" });
    // Same sale -> shipment lock order as carrier reassignment and sale returns.
    const [sale] = await tx.select().from(schema.sales).where(and(eq(schema.sales.id, identity.saleId), eq(schema.sales.storeId, ctx.user.storeId))).limit(1).for("update");
    const [shipment] = await tx.select().from(deliveryShipments).where(owned).limit(1).for("update");
    if (!shipment) throw new TRPCError({ code: "NOT_FOUND", message: "الشحنة غير موجودة في متجرك" });
    if (shipment.version !== input.version) throw new TRPCError({ code: "CONFLICT", message: "تغيرت الشحنة؛ حدّث سجلها" });
    assertShipmentCustody(shipment);
    if (input.eventDate < shipment.eventDate || !shipmentTransitions[shipment.state]?.includes(input.state)) throw new TRPCError({ code: "BAD_REQUEST", message: "انتقال أو تاريخ شحنة غير صالح" });
    const collectedDinar = input.collectedDinar ?? shipment.collectedDinar;
    if (collectedDinar < shipment.collectedDinar || collectedDinar > shipment.expectedDinar ||
      (collectedDinar !== shipment.collectedDinar && !["collection_pending", "collected"].includes(input.state)) ||
      (input.state === "collected" && collectedDinar !== shipment.expectedDinar)) throw new TRPCError({ code: "BAD_REQUEST", message: "التحصيل التراكمي يجب أن يطابق حالة الشحنة ولا يتجاوز المطلوب" });
    if (!sale || (sale.status !== "posted" && !["returned", "cancelled"].includes(input.state))) throw new TRPCError({ code: "CONFLICT", message: "الفاتورة غير معتمدة؛ سجّل الإرجاع اللوجستي فقط" });
    if (!["returned", "cancelled"].includes(input.state)) assertShipmentSource(sale, shipment);
    await tx.update(deliveryShipments).set({ state: input.state, collectedDinar, version: shipment.version + 1, eventDate: input.eventDate }).where(and(eq(deliveryShipments.id, shipment.id), eq(deliveryShipments.storeId, ctx.user.storeId)));
    await tx.insert(deliveryShipmentEvents).values({ id: nanoid(), storeId: ctx.user.storeId, shipmentId: shipment.id,
      fromState: shipment.state, toState: input.state, version: shipment.version + 1, eventDate: input.eventDate, collectedDinar, reason: input.reason, actorId: ctx.user.userId });
    return { id: shipment.id, state: input.state, collectedDinar, version: shipment.version + 1 };
  }))),

  listShipments: protectedProcedure.use(requirePermission("accountingView")).input(z.object({
    companyId: z.string().optional(), page: z.number().int().min(1).max(1000000).default(1), limit: z.number().int().min(1).max(100).default(20),
  })).query(async ({ input, ctx }) => {
    const items = await db.select().from(deliveryShipments).where(and(eq(deliveryShipments.storeId, ctx.user.storeId), ...(input.companyId ? [eq(deliveryShipments.companyId, input.companyId)] : []))).orderBy(desc(deliveryShipments.createdAt), desc(deliveryShipments.id)).limit(input.limit + 1).offset((input.page - 1) * input.limit);
    return { items: items.slice(0, input.limit), hasMore: items.length > input.limit, page: input.page };
  }),

  shipmentHistory: protectedProcedure.use(requirePermission("accountingView")).input(z.object({ id: z.string().min(1).max(64) })).query(async ({ input, ctx }) => {
    return db.select().from(deliveryShipmentEvents).where(and(eq(deliveryShipmentEvents.storeId, ctx.user.storeId), eq(deliveryShipmentEvents.shipmentId, input.id))).orderBy(deliveryShipmentEvents.eventDate, deliveryShipmentEvents.version, deliveryShipmentEvents.id);
  }),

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
