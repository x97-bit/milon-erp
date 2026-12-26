import { bankDocumentSelection } from "../shared/v4bankSelection";
import { prepareV5BankDocument, postV5BankDocument, reverseV5BankDocument, withV5BankOperation } from "./v5bankDocument";
import { withOperation, operationRequestId } from "./operationReceipt";
import { operationSettlementDates } from "./operationSettlement";
import { limits, withinMoney } from "../shared/operationMoney";
import { approvedPrimary } from "./customerMergeDecision";
import { attachPartyObligation } from "./partyObligation";
import { debtReliefProcedure } from "./debtRelief";
import { debtReceiptDisplay } from "../shared/debtReceiptDisplay";
import { router, protectedProcedure } from "./trpc";
import { requirePermission, userHasPermission } from "./permissionMiddleware";
import { z } from "zod";
import { sanitizeInput } from "./schemas";
import { db, schema } from "./db";
import { eq, desc, asc, and, like, or, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { addCashTransaction, addJournalEntry } from "./financePostingService";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";
import { assertCustomerSaleRollout, assertProfileSnapshotUnchanged, assertDebtProfileSelection, lockCustomerSaleIdentity } from "./customerSaleIdentity";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { isNull } from "drizzle-orm";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { sql } from "drizzle-orm";
import { escapeCustomerLike } from "../shared/customerDirectory";
import { aliasMatch } from "./accountAlias";
import { calculateFinancialStatement, isCanonicalFinancialDate } from "../shared/financialStatementCalculations";
import {
  DEBT_DIRECTIONS,
  DEBT_DIRECTION_LABELS,
  debtPaymentMoneyType,
  normalizeDebtDirection,
  summarizeDebts,
} from "../shared/debtDirection";
import {
  appendDebtIncrease,
  decimalNumberToMinor,
  assertDebtAmountForCurrency,
  decimalStringToMinor,
  manualDebtIncreaseTransactionId,
  minorToDecimal,
  minorToNumber,
} from "./debtAccountLedger";

import { appendDebtAmountCorrection, manualCorrectionStatementNote, type DebtCorrectionMetadata } from "./debtAmountCorrection";
import { correctPaymentProcedure } from "./debtPaymentCorrection";
import { debtPagedSearchInput, readDebtSearchCreators, readDebtSearchPage } from "./debtPagedSearch";

const debtAmountInput = z.number().finite().positive()
  .max(Number("999999999999.99"))
  .refine((value) => Number(value.toFixed(2)) === value, {
    message: "يجب ألا يزيد المبلغ عن منزلتين عشريتين",
  });

// ============ DEBT ROUTER (دفتر ديون) ============
export const debtRouter = router({
  relieve: debtReliefProcedure,
  correctPayment: correctPaymentProcedure,
  /** A complete, read-only ledger for one same-store debt; never paginated. */
  statement: protectedProcedure.use(requirePermission("debtsView")).input(z.object({
    id: z.string().min(1),
    dateFrom: z.string().optional().refine(value => value === undefined || isCanonicalFinancialDate(value), {
      message: "تاريخ البداية يجب أن يكون تاريخاً صحيحاً بصيغة YYYY-MM-DD",
    }),
    dateTo: z.string().optional().refine(value => value === undefined || isCanonicalFinancialDate(value), {
      message: "تاريخ النهاية يجب أن يكون تاريخاً صحيحاً بصيغة YYYY-MM-DD",
    }),
  }).superRefine((value, issue) => {
    if (value.dateFrom && value.dateTo && value.dateFrom > value.dateTo) {
      issue.addIssue({ code: z.ZodIssueCode.custom, path: ["dateTo"], message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية" });
    }
  })).query(async ({ input, ctx }) => {
    // A transaction gives all SELECTs one consistent snapshot. No writes, locks,
    // pagination, or cross-store joins are used by this reporting path.
    return db.transaction(async (tx) => {
      // Prove ownership before touching child tables, whose rows do not carry a
      // storeId. This makes an arbitrary foreign debt ID indistinguishable from
      // a missing record and prevents child-row probing.
      const [debt] = await tx.select().from(schema.debts)
        .where(and(eq(schema.debts.id, input.id), eq(schema.debts.storeId, ctx.user.storeId)))
        .limit(1);
      if (!debt) throw new TRPCError({ code: "NOT_FOUND", message: "الدين غير موجود في متجرك" });

      const [[store], transactions, payments] = await Promise.all([
        tx.select({ name: schema.stores.name, phone: schema.stores.phone, address: schema.stores.address })
          .from(schema.stores)
          .where(eq(schema.stores.id, ctx.user.storeId))
          .limit(1),
        tx.select().from(schema.debtTransactions)
          .where(eq(schema.debtTransactions.debtId, debt.id)),
        tx.select().from(schema.debtPayments)
          .where(eq(schema.debtPayments.debtId, debt.id)),
      ]);

      // An invoice number is merely a reference, but it remains sales data.
      // Fetch it only for callers who already have sales-view authority and
      // always apply the authoritative store predicate.
      const saleIds = [...new Set(transactions.map(row => row.saleId).filter((id): id is string => Boolean(id)))];
      const canViewSales = await userHasPermission(ctx.user, "salesView");
      const saleReferences = canViewSales && saleIds.length > 0
        ? await tx.select({ id: schema.sales.id, invoiceNumber: schema.sales.invoiceNumber })
          .from(schema.sales)
          .where(and(eq(schema.sales.storeId, ctx.user.storeId), inArray(schema.sales.id, saleIds)))
        : [];
      const invoiceBySaleId = new Map(saleReferences.map(row => [row.id, row.invoiceNumber]));

      const legacyOpening = debt.legacyOpeningTotalAmount;
      const unmarkedWithoutTransactions = transactions.length === 0 && (legacyOpening === null || legacyOpening === undefined);
      return calculateFinancialStatement({
        kind: "debt",
        id: debt.id,
        title: debt.direction === "payable" ? "كشف حساب دين علينا" : "كشف حساب دين لنا",
        storeName: store?.name || "المتجر",
        storePhone: store?.phone || null,
        storeAddress: store?.address || null,
        partyName: debt.customerName,
        partyPhone: debt.customerPhone || null,
        description: debt.description || null,
        direction: normalizeDebtDirection(debt.direction),
        currency: debt.currency === "USD" ? "USD" : "IQD",
        status: debt.status,
        issuedAt: new Date().toISOString(),
        period: { dateFrom: input.dateFrom, dateTo: input.dateTo },
        registeredTotal: debt.totalAmount,
        registeredPaid: debt.paidAmount,
        currentBalance: debt.remainingAmount,
        // A legacy record without transaction evidence starts from its known
        // registered total. It is intentionally an opening balance, not an
        // invented purchase/credit row with a fabricated date or payment.
        ...(legacyOpening !== null && legacyOpening !== undefined ? {
          openingBalance: legacyOpening,
          openingWarning: "الرصيد السابق غير مفصل في حركات الدين ومصدر تاريخه غير معروف؛ عُرض كبداية غير مؤرخة دون إنشاء حركة وهمية.",
        } : unmarkedWithoutTransactions ? {
          openingBalance: debt.totalAmount,
          openingWarning: "سجل قديم بلا حركات زيادة تفصيلية؛ عُرض الإجمالي المعروف كرصد سابق غير مؤرخ. يُحفظ هذا الأساس عند أول إضافة فعلية دون اختراع حركة.",
        } : {}),
        movements: [
          ...transactions.map(transaction => ({
            id: `debt-transaction-${transaction.id}`,
            date: transaction.transactionDate,
            description: transaction.description || (transaction.type === "adjustment" ? "تسوية دين" : "زيادة دين"),
            reference: transaction.saleId ? (invoiceBySaleId.get(transaction.saleId) || null) : null,
            amount: transaction.amount,
            notes: transaction.type === "manual_correction"
              ? manualCorrectionStatementNote(transaction.notes)
              : transaction.notes || null,
            kind: "totalChange" as const,
            sequence: transaction.createdAt,
          })),
          ...payments.map(payment => ({
            id: `debt-payment-${payment.id}`,
            date: payment.paymentDate,
            description: decimalStringToMinor(payment.amount) < 0n ? payment.id.startsWith("dpay-reversal-") ? "عكس دفعة دين موثق" : "رد دفعة زائدة" : normalizeDebtDirection(debt.direction) === "payable" ? "سداد دين" : "تحصيل دفعة دين",
            amount: minorToDecimal(-decimalStringToMinor(payment.amount)),
            paymentMethod: payment.paymentMethod || null,
            notes: debtReceiptDisplay(payment).note,
            kind: "payment" as const,
            sequence: payment.createdAt,
          })),
        ],
        // A known undated legacy total is clearly labelled, not emitted as a
        // fictitious purchase. A captured opening stays fixed after additions.
        // Missing payment evidence and genuine total/balance mismatches remain
        // visible; the display never writes a balancing transaction.
        reconcileRegisteredTotalWithTotalChanges: true,
        reconcileRegisteredPaidWithPayments: true,
        warnings: [
          ...(store ? [] : ["بيانات المتجر غير مكتملة؛ لم يُعرض اسم أو اتصال من متجر آخر."]),
        ],
        schedule: null,
      });
    });
  }),

  // List all debts for the store
  list: protectedProcedure.use(requirePermission("debtsView")).query(async ({ ctx }) => {
    const debts = await db.select().from(schema.debts)
      .where(eq(schema.debts.storeId, ctx.user.storeId))
      .orderBy(desc(schema.debts.createdAt),desc(schema.debts.id))
      .limit(500);
    return debts;
  }),

  /** Full-store filtered register; the legacy list above stays unchanged for other callers. */
  searchPage: protectedProcedure.use(requirePermission("debtsView")).input(debtPagedSearchInput).query(async ({ input, ctx }) => {
    if ((input.creator || input.document !== "all") && ctx.user.role !== "store_admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: "فلاتر منشئ الحساب وروابط الحركات متاحة لمالك المتجر فقط" });
    }
    // Match only the current name already authorized by the manual account
    // picker. View-only callers retain historical/ID search, not profile access.
    const currentCustomerName = Boolean(input.search) && customerDirectoryEnabled()
      && await userHasPermission(ctx.user, "debtsManage");
    // TiDB rejects START TRANSACTION READ ONLY. Use BEGIN with one repeatable
    // snapshot for both reads and expose only SELECT to the page reader.
    return db.transaction(
      tx => readDebtSearchPage({ select: tx.select.bind(tx) }, input, ctx.user.storeId, undefined, currentCustomerName),
      { isolationLevel: "repeatable read" },
    );
  }),

  searchCreators: protectedProcedure.use(requirePermission("debtsView")).query(async ({ ctx }) => {
    if (ctx.user.role !== "store_admin") throw new TRPCError({ code: "FORBIDDEN" });
    return readDebtSearchCreators(db, ctx.user.storeId);
  }),

  // Owner-only, fetched on demand. Classify documented movement links, not guesses
  // from phone numbers or names. Missing links do NOT confer edit eligibility.
  filterDetails: protectedProcedure.use(requirePermission("debtsView")).query(async ({ctx}) => {
    if (ctx.user.role !== "store_admin") throw new TRPCError({code:"FORBIDDEN"});
    const rows = await db.select({id:schema.debts.id,creator:schema.debts.userId,name:schema.users.name})
      .from(schema.debts).leftJoin(schema.users, and(eq(schema.users.openId,schema.debts.userId),eq(schema.users.storeId,ctx.user.storeId)))
      .where(eq(schema.debts.storeId,ctx.user.storeId)).orderBy(desc(schema.debts.createdAt),desc(schema.debts.id)).limit(500);
    if (!rows.length) return [];
    const ids = rows.map(r => r.id);
    const links=await db.selectDistinct({id:schema.debtTransactions.debtId,sale:schema.debtTransactions.saleId,repair:schema.debtTransactions.externalMaintenanceId})
      .from(schema.debtTransactions).where(inArray(schema.debtTransactions.debtId,ids));
    const purchases=await db.selectDistinct({id:schema.customerPurchases.debtId}).from(schema.customerPurchases)
      .where(and(eq(schema.customerPurchases.storeId,ctx.user.storeId),inArray(schema.customerPurchases.debtId,ids)));
    const sales = new Set(links.filter(r=>r.sale).map(r=>r.id));
    const repairs = new Set(links.filter(r=>r.repair).map(r=>r.id));
    const buys = new Set(purchases.map(r=>r.id));
    return rows.map(r=>({...r,sale:sales.has(r.id),repair:repairs.has(r.id),purchase:buys.has(r.id)}));
  }),

  /** Lightweight same-store picker data; it intentionally has no child ledgers. */
  accountOptions: protectedProcedure.use(requirePermission("debtsView")).input(z.object({
    search: z.string().trim().max(100).optional(),
    direction: z.enum(["receivable", "payable"]),
    currency: z.enum(["IQD", "USD"]),
    // Only the explicit debt-movement dialog opts in; POS/maintenance stay legacy.
    scope: z.literal("manual-adjustment").optional(),
    customerProfileId: z.string().trim().min(1).max(64).optional(),
    offset: z.number().int().min(0).max(100_000).optional(),
  }).strict().superRefine((input, issue) => {
    if (input.offset !== undefined && (input.scope !== "manual-adjustment" || !input.search || input.customerProfileId)) {
      issue.addIssue({ code: z.ZodIssueCode.custom, path: ["offset"], message: "التصفح متاح لبحث حسابات حركة الدين فقط دون تحديد ملف" });
    }
  })).query(async ({ input, ctx }) => {
    const search = input.search?.trim();
    if (input.customerProfileId && (input.scope !== "manual-adjustment" || input.direction !== "receivable" || !customerDirectoryEnabled())) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن اختيار ملف الزبون في هذا المسار" });
    }
    if (input.scope === "manual-adjustment") {
      if (!(await userHasPermission(ctx.user, "debtsManage"))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "اختيار حساب لحركة دين يحتاج صلاحية إدارة الديون" });
      }
      // OFF must not reference the profile column or table, even for an opt-in.
      if (customerDirectoryEnabled()) {
        const pattern = search ? `%${escapeCustomerLike(search)}%` : undefined;
        const searchCondition = search ? or(
          sql`${schema.debts.id} LIKE ${pattern} ESCAPE '!'`,
          sql`${schema.debts.customerName} LIKE ${pattern} ESCAPE '!'`,
          sql`${schema.debts.customerPhone} LIKE ${pattern} ESCAPE '!'`,
          sql`${storeCustomers.name} LIKE ${pattern} ESCAPE '!'`,
          sql`${storeCustomers.phone} LIKE ${pattern} ESCAPE '!'`,
          sql`${storeCustomers.publicCode} LIKE ${pattern} ESCAPE '!'`,
          // The helper owns authorization and verified A- party membership.
          // Keep its OR inside the same-store/direction/currency search bounds.
          await aliasMatch(ctx, search),
        ) : undefined;
        const options = await db.select({
          id: schema.debts.id,
          customerName: schema.debts.customerName,
          customerPhone: schema.debts.customerPhone,
          direction: schema.debts.direction,
          currency: schema.debts.currency,
          remainingAmount: schema.debts.remainingAmount,
          status: schema.debts.status,
          customerProfileId: schema.debts.customerProfileId,
          publicCode: storeCustomers.publicCode,
        }).from(schema.debts)
          .leftJoin(storeCustomers, and(
            eq(storeCustomers.id, schema.debts.customerProfileId),
            eq(storeCustomers.storeId, ctx.user.storeId),
          ))
          .where(and(
            eq(schema.debts.storeId, ctx.user.storeId),
            eq(schema.debts.direction, input.direction),
            eq(schema.debts.currency, input.currency),
            input.customerProfileId ? eq(schema.debts.customerProfileId, input.customerProfileId) : undefined,
            inArray(schema.debts.status, ["active", "paid", "overdue"]),
            // Never present a foreign/missing profile link as a legacy account.
            or(isNull(schema.debts.customerProfileId), eq(storeCustomers.storeId, ctx.user.storeId)),
            searchCondition,
          ))
          .orderBy(desc(schema.debts.updatedAt), asc(schema.debts.id))
          .limit(50).offset(input.offset ?? 0);
        // Only a complete, unfiltered membership can prove a primary. A manual
        // increase still requires an explicit account choice and its usual guards.
        if (input.customerProfileId && !search && customerWorkflowEnabled() && options.length > 1) {
          const primary = await approvedPrimary(db, ctx.user.storeId, input.customerProfileId, input.currency, options.map(row => row.id), false);
          if (primary) return options.filter(row => row.id === primary);
        }
        return options;
      }
    }
    const base = [
      eq(schema.debts.storeId, ctx.user.storeId),
      eq(schema.debts.direction, input.direction),
      eq(schema.debts.currency, input.currency),
      // This endpoint is consumed by legacy phone/name selectors, not profile selection.
      customerDirectoryEnabled() ? isNull(schema.debts.customerProfileId) : undefined,
      inArray(schema.debts.status, ["active", "paid", "overdue"]),
    ];
    const manualPattern = search ? `%${escapeCustomerLike(search)}%` : undefined;
    const searchCondition = search && input.scope === "manual-adjustment" ? or(
      sql`${schema.debts.id} LIKE ${manualPattern} ESCAPE '!'`,
      sql`${schema.debts.customerName} LIKE ${manualPattern} ESCAPE '!'`,
      sql`${schema.debts.customerPhone} LIKE ${manualPattern} ESCAPE '!'`,
    ) : search ? or(
      like(schema.debts.id, `%${search}%`),
      like(schema.debts.customerName, `%${search}%`),
      like(schema.debts.customerPhone, `%${search}%`),
    ) : undefined;
    return db.select({
      id: schema.debts.id,
      customerName: schema.debts.customerName,
      customerPhone: schema.debts.customerPhone,
      direction: schema.debts.direction,
      currency: schema.debts.currency,
      remainingAmount: schema.debts.remainingAmount,
      status: schema.debts.status,
    }).from(schema.debts)
      .where(searchCondition ? and(...base, searchCondition) : and(...base))
      .orderBy(desc(schema.debts.updatedAt), asc(schema.debts.id))
      .limit(50).offset(input.offset ?? 0);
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
    partyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
    relationship: z.enum(["creditor", "debtor", "service_provider"]).optional(),
    sourceReference: z.string().trim().min(1).max(128).optional(),
    customerProfileId: z.string().trim().min(1).max(64).optional(),
    // "receivable" = لنا (they owe the store), "payable" = علينا (the store owes them).
    direction: z.enum(DEBT_DIRECTIONS).default("receivable"),
    customerName: z.string().min(1).transform(sanitizeInput),
    customerPhone: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    description: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    currency: z.enum(["IQD", "USD"]).default("IQD"),
    totalAmount: z.number().finite().min(0.01).refine((value) => withinMoney(value, "USD", limits.debt), { message: "يجب ألا يزيد المبلغ عن منزلتين عشريتين" }),
    dueDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
  })).mutation(async ({ input, ctx }) => {
    assertDebtAmountForCurrency(input.currency, input.totalAmount, "مبلغ الدين");
    const id = `debt-${nanoid(10)}`;
    const transactionDate = businessDate();
    await db.transaction(async (tx) => {
      assertCustomerSaleRollout(input);
      if (customerWorkflowEnabled() && input.direction === "receivable" && !input.customerProfileId && !input.partyId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "اختر ملف عميل محفوظ لتسجيل دين لنا" });
      }
      // The period guard takes the store finance lock. Match checkout's lock order:
      // store -> profile -> account. Reversing the first two can deadlock a sale.
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: transactionDate, executor: tx });
      const identity = await lockCustomerSaleIdentity(tx, ctx.user.storeId, input);
      if (input.partyId) await attachPartyObligation(tx, ctx, {
        partyId: input.partyId, debtId: id, customerProfileId: identity.customerProfileId,
        relationship: input.relationship || (input.direction === "payable" ? "creditor" : "debtor"),
        sourceReference: input.sourceReference || id, reason: input.description || "إنشاء التزام موثق للطرف",
      });
      if (identity.customerProfileId && input.direction === "receivable") {
        // Like checkout, serialize on the actual profile, not an empty index range.
        // Use a current read even after a snapshot read. A paid account is reusable.
        const [existing] = await tx.select({ id: schema.debts.id }).from(schema.debts)
          .where(and(
            eq(schema.debts.storeId, ctx.user.storeId),
            eq(schema.debts.customerProfileId, identity.customerProfileId),
            eq(schema.debts.direction, "receivable"),
            eq(schema.debts.currency, input.currency),
          )).limit(1).for("update");
        if (existing) throw new TRPCError({
          code: "CONFLICT",
          message: "يوجد حساب سابق لهذا الزبون بنفس العملة. افتح الحساب واختر «زيادة على الحساب» لتسجيل حركة جديدة.",
        });
      }
      await tx.insert(schema.debts).values({
        id,
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        customerName: identity.customerName,
        customerPhone: identity.customerPhone || null,
        ...(identity.customerProfileId ? { customerProfileId: identity.customerProfileId } : {}),
        description: input.description || null,
        direction: input.direction,
        currency: input.currency,
        totalAmount: input.totalAmount.toString(),
        paidAmount: "0",
        remainingAmount: input.totalAmount.toString(),
        dueDate: input.dueDate || null,
        status: "active",
        notes: input.notes || null,
      });
      await tx.insert(schema.debtTransactions).values({
        id: `dtx-${nanoid(10)}`,
        debtId: id,
        type: "purchase",
        amount: input.totalAmount.toString(),
        description: input.description || DEBT_DIRECTION_LABELS[input.direction].defaultDescription,
        transactionDate,
        notes: input.notes || null,
      });
    });
    return { id, direction: input.direction };
  }),

  // Update a debt
  update: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    id: z.string(),
    customerProfileId: z.string().trim().min(1).max(64).nullable().optional(),
    customerName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    customerPhone: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    description: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    dueDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").nullable().optional(),
    notes: z.string().nullable().optional().transform(v => v ? sanitizeInput(v) : v),
    amountCorrection: z.object({
      totalAmount: debtAmountInput,
      expectedTotalAmount: debtAmountInput,
      expectedPaidAmount: z.number().finite().nonnegative().max(Number("999999999999.99"))
        .refine(value => Number(value.toFixed(2)) === value, { message: "يجب ألا يزيد المدفوع المتوقع عن منزلتين عشريتين" }),
      reason: z.string().max(500).transform(sanitizeInput).pipe(z.string().min(3, "اكتب سبباً واضحاً لتصحيح المبلغ")),
      requestId: z.string().uuid(),
    }).strict().optional(),
  }).strict()).mutation(async ({ input, ctx }) => {
    const { id, amountCorrection, customerProfileId, ...data } = input;
    const metadata: DebtCorrectionMetadata = {};
    if (data.customerName !== undefined) metadata.customerName = data.customerName;
    if (data.customerPhone !== undefined) metadata.customerPhone = data.customerPhone;
    if (data.description !== undefined) metadata.description = data.description;
    if (data.dueDate !== undefined) metadata.dueDate = data.dueDate;
    if (data.notes !== undefined) metadata.notes = data.notes;

    return db.transaction(async tx => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const [debt] = await tx.select().from(schema.debts)
        .where(and(eq(schema.debts.id, id), eq(schema.debts.storeId, ctx.user.storeId)))
        .limit(1).for("update");
      if (!debt || debt.storeId !== ctx.user.storeId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "الدين غير موجود في متجرك" });
      }
      assertDebtProfileSelection(debt, customerProfileId);
      assertProfileSnapshotUnchanged(debt, metadata);
      if (amountCorrection) {
        const correction = await appendDebtAmountCorrection(tx, {
          storeId: ctx.user.storeId, userId: ctx.user.userId, debt,
          correction: amountCorrection, metadata,
        });
        return { success: true, ...correction };
      }
      // Ordinary contact/description edits are not financial postings: no
      // period check or movement/payment evidence is needed for this branch.
      await tx.update(schema.debts).set({ ...metadata, updatedAt: new Date() })
        .where(and(eq(schema.debts.id, id), eq(schema.debts.storeId, ctx.user.storeId)));
      return { success: true };
    });
  }),

  // Direct deletion would erase linked financial history. A reversal workflow is required instead.
  delete: protectedProcedure.use(requirePermission("debtsManage")).input(z.string()).mutation(async () => {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "لا يمكن حذف الدين مباشرة. استخدم إجراء عكس مالي موثق للحفاظ على سجل التدقيق.",
    });
  }),

  // Record a payment against a debt
  recordPayment: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    requestId: operationRequestId.optional(),
    bank: bankDocumentSelection.optional(),
    debtId: z.string(),
    customerProfileId: z.string().trim().min(1).max(64).nullable().optional(),
    amount: z.number().finite().min(0.01).refine((value) => withinMoney(value, "USD", limits.debt), { message: "يجب ألا يزيد مبلغ الدفعة عن منزلتين عشريتين" }),
    paymentDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
    paymentMethod: z.string().optional(),
    notes: z.string().optional(),
  })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    const result = await withV5BankOperation(tx,ctx.user,"debts.recordPayment",input,async()=>{
    const paymentMethod = input.paymentMethod || "cash";
    if (!["cash", "transfer", "card"].includes(paymentMethod)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "طريقة دفع الدين غير مدعومة" });
    }
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.paymentDate, executor: tx });

    // Read the balance as a locking/current read. A preceding plain SELECT
    // (including in the period guard) can establish an older RR snapshot:
    // locking only the ID and then using a plain SELECT allows double payment.
    const [debt] = await tx.select().from(schema.debts)
      .where(and(eq(schema.debts.id, input.debtId), eq(schema.debts.storeId, ctx.user.storeId)))
      .limit(1).for("update");
    if (!debt) throw new TRPCError({ code: "NOT_FOUND", message: "الدين غير موجود في متجرك" });
    assertDebtProfileSelection(debt, input.customerProfileId);
    const direction = normalizeDebtDirection(debt.direction);
    // Paying a debt we owe takes money out of the store, like a till withdrawal,
    // so it also needs the accounting-management permission.
    if (direction === "payable" && !(await userHasPermission(ctx.user, "accountingManage"))) {
      throw new TRPCError({ code: "FORBIDDEN", message: "سداد دين علينا يخرج مالاً من المتجر ويحتاج صلاحية إدارة الحسابات" });
    }

    // Amount columns are decimal(14,2); calculate in minor units to avoid floating-point
    // residue incorrectly leaving a fully paid IQD or USD debt in an active state.
    assertDebtAmountForCurrency(debt.currency, input.amount, "مبلغ الدفعة");
    const totalMinor = Number(decimalStringToMinor(debt.totalAmount));
    const currentPaidMinor = Number(decimalStringToMinor(debt.paidAmount));
    if (!withinMoney(input.amount, debt.currency === 'USD' ? 'USD' : 'IQD', debt.currency === 'USD' ? limits.journalUSD : limits.int)) throw new TRPCError({code:'BAD_REQUEST',message:'مبلغ الدفعة يتجاوز سعة اليومية'});
    const paymentMinor = Number(decimalNumberToMinor(input.amount, 'مبلغ الدفعة'));
    const remainingMinor = Math.max(0, totalMinor - currentPaidMinor);
    if (remainingMinor <= 0 || paymentMinor > remainingMinor) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "مبلغ الدفعة أكبر من الرصيد المتبقي للدين" });
    }

    const paymentId = `dpay-${nanoid(10)}`;
    const newPaid = (currentPaidMinor + paymentMinor) / 100;
    const newRemainingMinor = Math.max(0, totalMinor - currentPaidMinor - paymentMinor);
    const newRemaining = newRemainingMinor / 100;
    const newStatus = newRemainingMinor === 0 ? "paid" : "active";
    const currency = debt.currency === "USD" ? "USD" : "IQD";
    await prepareV5BankDocument(tx,ctx.user,{...input,paymentMethod,currency});
    const amountIQD = currency === "IQD" ? paymentMinor / 100 : 0;
    const amountUSD = currency === "USD" ? paymentMinor / 100 : 0;

    await tx.insert(schema.debtPayments).values({
      id: paymentId,
      debtId: input.debtId,
      amount: (paymentMinor / 100).toFixed(2),
      paymentDate: input.paymentDate,
      paymentMethod,
      notes: input.notes || null,
    });
    await tx.update(schema.debts).set({
      paidAmount: newPaid.toString(),
      remainingAmount: newRemaining.toString(),
      status: newStatus,
      updatedAt: new Date(),
    }).where(and(eq(schema.debts.id, input.debtId), eq(schema.debts.storeId, ctx.user.storeId)));

    // لنا: a collection brings money IN (journal debit).
    // علينا: a repayment takes money OUT (journal credit).
    const moneyType = debtPaymentMoneyType(direction);
    const isRepayment = direction === "payable";
    const movementText = isRepayment ? `سداد دين علينا إلى ${debt.customerName}` : `تحصيل دين من ${debt.customerName}`;

    // Transfers and cards are journaled but must not create a cash-register movement.
    const cashTransaction = paymentMethod === "cash" ? await addCashTransaction({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      transactionType: moneyType,
      direction: isRepayment ? "out" : "in",
      amountIQD,
      amountUSD,
      currency,
      description: movementText,
      referenceType: "debt_payment",
      referenceId: paymentId,
      executor: tx,
    }) : null;
    if (paymentMethod === "cash" && !cashTransaction) {
      throw new TRPCError({
        code: "CONFLICT",
        message: isRepayment
          ? "تعذر ربط سداد الدين النقدي بجلسة القاصة المفتوحة: افتح القاصة أو اختر التحويل"
          : "تعذر ربط تحصيل الدين النقدي بجلسة القاصة المفتوحة",
      });
    }
    const journalEntry = await addJournalEntry({
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      entryType: moneyType,
      description: `${movementText} — ${(paymentMinor / 100).toLocaleString()} ${currency}`,
      ...(isRepayment
        ? { creditAmountIQD: amountIQD, creditAmountUSD: amountUSD }
        : { debitAmountIQD: amountIQD, debitAmountUSD: amountUSD }),
      referenceType: "debt_payment",
      referenceId: paymentId,
      relatedParty: debt.customerName,
      entryDate: input.paymentDate,
      executor: tx,
    });

    const bankPosting = await postV5BankDocument(tx,ctx.user,{...input,paymentMethod,currency,journalEntryId:journalEntry.id,reason:movementText});
    const dates = await operationSettlementDates(tx, ctx.user.storeId, input.paymentDate, cashTransaction);
    return { id: paymentId, bankPosting, newStatus, direction, cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id, ...dates };
    });
    if(result.direction==='payable'&&!await userHasPermission(ctx.user,'accountingManage'))throw new TRPCError({code:'FORBIDDEN'});
    return result;
  })),

  // Approved payments remain immutable; corrections must retain an auditable reversal trail.
  editPayment: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    paymentId: z.string(),
    debtId: z.string(),
    amount: z.number().min(0.01).optional(),
    paymentDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    notes: z.string().nullable().optional(),
  })).mutation(async () => {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "لا يمكن تعديل دفعة دين معتمدة. استخدم إجراء عكس مالي موثق ثم سجل الدفعة الصحيحة.",
    });
  }),

  deletePayment: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    paymentId: z.string(),
    debtId: z.string(),
  })).mutation(async () => {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "لا يمكن حذف دفعة دين معتمدة. استخدم إجراء عكس مالي موثق للحفاظ على سجل التدقيق.",
    });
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

  // Summary per direction (لنا / علينا) and currency. The flat fields keep
  // their original meaning (money owed TO the store) for existing reports.
  stats: protectedProcedure.use(requirePermission("debtsView")).query(async ({ ctx }) => {
    const allDebts = await db.select().from(schema.debts)
      .where(eq(schema.debts.storeId, ctx.user.storeId));
    const summary = summarizeDebts(allDebts);
    const receivableRows = allDebts.filter((d) => normalizeDebtDirection(d.direction) === "receivable");
    const r = summary.receivable;

    return {
      totalDebts: receivableRows.length,
      activeDebts: receivableRows.filter(d => d.status === "active").length,
      paidDebts: receivableRows.filter(d => d.status === "paid").length,
      overdueDebts: receivableRows.filter(d => d.status === "overdue").length,
      totalIQD: r.totalIQD,
      remainingIQD: r.remainingIQD,
      paidIQD: r.paidIQD,
      totalUSD: r.totalUSD,
      remainingUSD: r.remainingUSD,
      paidUSD: r.paidUSD,
      allRecords: allDebts.length,
      receivable: summary.receivable,
      payable: summary.payable,
      // لنا − علينا per currency; IQD and USD are never added together.
      netIQD: summary.netIQD,
      netUSD: summary.netUSD,
    };
  }),

  // Add a new purchase/transaction to an existing debt (cumulative debt)
  addTransaction: protectedProcedure.use(requirePermission("debtsManage")).input(z.object({
    debtId: z.string().min(1),
    customerProfileId: z.string().trim().min(1).max(64).nullable().optional(),
    amount: debtAmountInput,
    description: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    transactionDate: z.string().refine(isCanonicalFinancialDate, { message: "تاريخ الحركة يجب أن يكون تاريخاً صحيحاً بصيغة YYYY-MM-DD" }),
    notes: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    requestId: z.string().uuid().optional(),
  }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    assertCustomerSaleRollout(input);
    await lockStoreFinance(ctx.user.storeId, tx);
    const [debt] = await tx.select().from(schema.debts)
      .where(and(eq(schema.debts.id, input.debtId), eq(schema.debts.storeId, ctx.user.storeId)))
      .limit(1).for("update");
    if (!debt) throw new TRPCError({ code: "NOT_FOUND", message: "الدين غير موجود في متجرك" });
    assertDebtProfileSelection(debt, input.customerProfileId);

    assertDebtAmountForCurrency(debt.currency, input.amount, "مبلغ زيادة الدين");
    const amountMinor = decimalNumberToMinor(input.amount, "مبلغ زيادة الدين");
    const description = input.description || DEBT_DIRECTION_LABELS[normalizeDebtDirection(debt.direction)].addMoreDescription;
    const txId = input.requestId ? manualDebtIncreaseTransactionId(ctx.user.storeId, debt.id, input.requestId) : undefined;
    if (txId) {
      const [existing] = await tx.select().from(schema.debtTransactions)
        .where(eq(schema.debtTransactions.id, txId)).limit(1).for("update");
      if (existing) {
        const samePayload = existing.debtId === debt.id
          && decimalStringToMinor(existing.amount, "مبلغ الحركة المحفوظ") === amountMinor
          && existing.type === "purchase"
          && existing.transactionDate === input.transactionDate
          && (existing.description || null) === description
          && (existing.notes || null) === (input.notes || null)
          && !existing.saleId
          && !existing.externalMaintenanceId;
        if (!samePayload) {
          throw new TRPCError({ code: "CONFLICT", message: "معرّف طلب إضافة الدين استُخدم بمحتوى مختلف" });
        }
        return { id: txId, alreadyAdded: true as const };
      }
    }

    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.transactionDate, executor: tx });
    const increase = await appendDebtIncrease(tx, {
      storeId: ctx.user.storeId,
      debt,
      amountMinor,
      transactionId: txId,
      transactionDate: input.transactionDate,
      description,
      notes: input.notes || null,
    });
    return {
      id: increase.id,
      newTotal: minorToNumber(increase.newTotalMinor),
      newRemaining: minorToNumber(increase.newRemainingMinor),
      alreadyAdded: false as const,
    };
  })),
});
