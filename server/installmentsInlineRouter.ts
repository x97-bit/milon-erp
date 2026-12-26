import { bankDocumentSelection } from "../shared/v4bankSelection";
import { v2Enabled } from "./v2Gate";
import { prepareV5BankDocument, postV5BankDocument, withV5BankOperation } from "./v5bankDocument";
import { z } from "zod";
import { db, schema } from "./db";
import { decimalStringToMinor, minorToDecimal } from "./debtAccountLedger";
import { eq, desc, and, or, like, count } from "drizzle-orm";
import { nanoid } from "nanoid";
import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { type TokenPayload } from "./auth";
import { addCashTransaction, addJournalEntry } from "./financePostingService";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { calculateFinancialStatement, isCanonicalFinancialDate } from "../shared/financialStatementCalculations";
import { installmentDueDate } from "../shared/installmentDueDate";

import { customerWorkflowEnabled } from "./customerWorkflow";
import { customerContractLinks } from "../drizzle/customerContractLinks";
import { lockCustomerSaleIdentity, assertCustomerSaleRollout, assertDebtProfileSelection } from "./customerSaleIdentity";
import { readInstallmentCustomerProfile } from "./customerStatementDirectory";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Accept only real calendar dates in canonical YYYY-MM-DD form. */
const isoDate = z
  .string()
  .regex(ISO_DATE_PATTERN, "التاريخ يجب أن يكون بصيغة YYYY-MM-DD")
  .refine(isCanonicalFinancialDate, "التاريخ غير صالح");

const finitePositiveNumber = z.number().finite().positive();
const finiteNonNegativeNumber = z.number().finite().nonnegative();

function getNextPaymentDate(dateValue: string): string {
  return installmentDueDate(dateValue, 1);
}

function amountFields(currency: "IQD" | "USD", amount: number) {
  return currency === "IQD"
    ? {
        amountIQD: amount,
        amountUSD: 0,
        debitAmountIQD: amount,
        debitAmountUSD: 0,
      }
    : {
        amountIQD: 0,
        amountUSD: amount,
        debitAmountIQD: 0,
        debitAmountUSD: amount,
      };
}

function assertCurrencyPrecision(
  currency: "IQD" | "USD",
  ...amounts: number[]
) {
  if (currency === "IQD" && amounts.some(amount => !Number.isInteger(amount))) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "يجب أن تكون مبالغ الدينار العراقي أعداداً صحيحة",
    });
  }
  if (currency === "USD") {
    amounts.forEach(amount => toMinorUnits(currency, amount));
  }
}

function toMinorUnits(currency: "IQD" | "USD", amount: number): number {
  const invalid = () =>
    new TRPCError({
      code: "BAD_REQUEST",
      message:
        currency === "USD"
          ? "يجب ألا تتجاوز مبالغ الدولار منزلتين عشريتين"
          : "مبلغ غير صالح",
    });
  if (!Number.isFinite(amount) || amount < 0) throw invalid();
  if (currency === "IQD") {
    if (!Number.isSafeInteger(amount)) throw invalid();
    return amount;
  }
  // Exact decimal conversion (DEB-05): a binary-float tolerance rejects valid
  // two-decimal values such as 1234567.89. toFixed(2) is correctly rounded, so
  // a value with more than two real decimals never round-trips unchanged.
  const fixed = amount.toFixed(2);
  if (Number(fixed) !== amount) throw invalid();
  const [whole, fraction] = fixed.split(".");
  const minor = Number(whole) * 100 + Number(fraction);
  if (!Number.isSafeInteger(minor)) throw invalid();
  return minor;
}
function fromMinorUnits(currency: "IQD" | "USD", minor: number): number {
  return currency === "USD" ? minor / 100 : minor;
}

function amountToStorage(currency: "IQD" | "USD", minor: number): string {
  return currency === "USD" ? (minor / 100).toFixed(2) : String(minor);
}

/**
 * Posts one installment receipt (down payment or monthly payment): cash in
 * when paid in cash, and always the matching journal entry. Shared by the
 * standalone contract screen and installment sales so both paths agree.
 */
export async function postInstallmentReceipt(params: {
  tx: any;
  storeId: string;
  userId: string;
  installmentId: string;
  paymentId: string;
  customerName: string;
  currency: "IQD" | "USD";
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  descriptionPrefix: string;
}) {
  const monetaryAmounts = amountFields(params.currency, params.amount);
  const isCash = params.paymentMethod === "cash";

  if (isCash) {
    const cashMovement = await addCashTransaction({
      storeId: params.storeId,
      userId: params.userId,
      transactionType: "installment_collection",
      direction: "in",
      amountIQD: monetaryAmounts.amountIQD,
      amountUSD: monetaryAmounts.amountUSD,
      currency: params.currency,
      referenceType: "installment_payment",
      referenceId: params.paymentId,
      description: `${params.descriptionPrefix} — ${params.customerName}`,
      executor: params.tx,
    });
    if (!cashMovement) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "لا يمكن تسجيل دفعة نقدية بدون حركة قاصة مفتوحة",
      });
    }
  }

  return addJournalEntry({
    storeId: params.storeId,
    userId: params.userId,
    entryType: "installment_collection",
    description: `${params.descriptionPrefix} — ${params.customerName} — ${params.amount.toLocaleString()} ${params.currency}`,
    debitAmountIQD: monetaryAmounts.debitAmountIQD,
    debitAmountUSD: monetaryAmounts.debitAmountUSD,
    referenceType: "installment_payment",
    referenceId: params.paymentId,
    relatedParty: params.customerName,
    entryDate: params.paymentDate,
    executor: params.tx,
  });
}

const createInstallmentInput = z
  .object({
    customerProfileId: z.string().trim().min(1).max(64).optional(),
    customerName: z.string().trim().min(1),
    customerPhone: z.string().trim().optional(),
    itemDescription: z.string().trim().min(1),
    currency: z.enum(["IQD", "USD"]).default("IQD"),
    totalPrice: finitePositiveNumber,
    downPayment: finiteNonNegativeNumber.default(0),
    numberOfMonths: z.number().int().positive(),
    startDate: isoDate,
    notes: z.string().optional(),
  })
  .superRefine((input, ctx) => {
    if (
      input.currency === "IQD" &&
      (!Number.isInteger(input.totalPrice) ||
        !Number.isInteger(input.downPayment))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["totalPrice"],
        message: "يجب أن تكون مبالغ الدينار العراقي أعداداً صحيحة",
      });
    }
  });

const addPaymentInput = z.object({
  bank: bankDocumentSelection.optional(),
  installmentId: z.string().min(1),
  // Optional for older clients; current payment forms retain this ID on retry.
  requestId: z.string().uuid().optional(),
  customerProfileId: z.string().trim().min(1).max(64).optional(),
  amount: finitePositiveNumber,
  paymentDate: isoDate,
  paymentMethod: z.enum(["cash", "card", "transfer"]).default("cash"),
  notes: z.string().optional(),
});

// ============ INSTALLMENTS ROUTER (inline version) ============

export const installmentsInlineRouter = router({
  /** A complete, read-only statement for one contract; deliberately unpaginated. */
  statement: protectedProcedure
    .use(requirePermission("installmentsView"))
    .input(z.object({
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
    }))
    .query(async ({ input, ctx }) => {
      const user = ctx.user as TokenPayload;
      const storeId = user.storeId || "default";
      return db.transaction(async tx => {
        // Ownership is checked before child tables because the child rows do
        // not have storeId. This is both tenant isolation and enumeration
        // protection for arbitrary contract IDs.
        const [installment] = await tx.select().from(schema.installments)
          .where(and(eq(schema.installments.id, input.id), eq(schema.installments.storeId, storeId)))
          .limit(1);
        if (!installment) throw new TRPCError({ code: "NOT_FOUND", message: "العقد غير موجود" });

        const [[store], payments, adjustments] = await Promise.all([
          tx.select({ name: schema.stores.name, phone: schema.stores.phone, address: schema.stores.address })
            .from(schema.stores)
            .where(eq(schema.stores.id, storeId))
            .limit(1),
          tx.select().from(schema.installmentPayments)
            .where(eq(schema.installmentPayments.installmentId, installment.id)),
          tx.select().from(schema.installmentTransactions)
            .where(eq(schema.installmentTransactions.installmentId, installment.id)),
        ]);

        return calculateFinancialStatement({
          kind: "installment",
          id: installment.id,
          title: "كشف حساب أقساط",
          storeName: store?.name || "المتجر",
          storePhone: store?.phone || null,
          storeAddress: store?.address || null,
          partyName: installment.customerName,
          partyPhone: installment.customerPhone || null,
          description: installment.itemDescription || null,
          direction: "receivable",
          currency: installment.currency === "USD" ? "USD" : "IQD",
          status: installment.status,
          issuedAt: new Date().toISOString(),
          period: { dateFrom: input.dateFrom, dateTo: input.dateTo },
          registeredTotal: installment.totalPrice,
          registeredPaid: installment.paidAmount,
          currentBalance: installment.remainingAmount,
          movements: [
            ...adjustments.map(adjustment => ({
              id: `installment-adjustment-${adjustment.id}`,
              date: adjustment.transactionDate,
              description: adjustment.type === "return"
                ? "تسوية مرتجع"
                : adjustment.type === "exchange"
                  ? "فرق استبدال"
                  : adjustment.type === "void"
                    ? "إلغاء فاتورة"
                    : "تسوية عقد",
              // The adjustment itself is the authorized source. References
              // are its own auditable identifiers; no sale data is joined.
              reference: adjustment.returnId || adjustment.exchangeId || null,
              amount: adjustment.amount,
              notes: adjustment.notes || null,
              kind: "adjustment" as const,
              sequence: adjustment.createdAt,
            })),
            ...payments.map(payment => ({
              id: `installment-payment-${payment.id}`,
              date: payment.paymentDate,
              // monthNumber 0 is an actual persisted receipt. It is emitted
              // here once just like every payment; downPayment is schedule
              // metadata and must never become an extra receipt.
              description: payment.monthNumber === 0 ? "دفعة أولى" : "تحصيل قسط",
              amount: minorToDecimal(-decimalStringToMinor(payment.amount)),
              paymentMethod: payment.paymentMethod || null,
              notes: payment.notes || null,
              kind: "payment" as const,
              sequence: payment.createdAt,
            })),
          ],
          // The contract row is actual evidence of the original obligation.
          // Its amount is derived after signed returns/exchanges/voids so the
          // ledger reproduces the registered total without a fake payment.
          derivedInitialRegistration: {
            id: `installment-registration-${installment.id}`,
            date: installment.startDate,
            description: "تسجيل عقد التقسيط",
            reference: null,
            notes: null,
            sequence: installment.createdAt,
          },
          reconcileRegisteredTotalWithTotalChanges: true,
          reconcileRegisteredPaidWithPayments: true,
          warnings: store ? [] : ["بيانات المتجر غير مكتملة؛ لم يُعرض اسم أو اتصال من متجر آخر."],
          schedule: {
            startDate: installment.startDate,
            numberOfMonths: installment.numberOfMonths,
            monthlyPayment: installment.monthlyPayment,
            downPayment: installment.downPayment,
            nextPaymentDate: installment.nextPaymentDate || null,
          },
        });
      });
    }),

  list: protectedProcedure
    .use(requirePermission("installmentsView"))
    .input(
      z.object({
        status: z
          .enum(["active", "completed", "overdue", "cancelled", "all"])
          .default("all"),
        search: z.string().optional(),
        limit: z.number().int().min(1).max(200).default(50),
        offset: z.number().int().min(0).default(0),
      })
    )
    .query(async ({ input, ctx }) => {
      const user = ctx.user as TokenPayload;
      const conditions = [
        eq(schema.installments.storeId, user.storeId || "default"),
      ];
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
      const result = await db
        .select()
        .from(schema.installments)
        .where(and(...conditions))
        .orderBy(desc(schema.installments.createdAt), desc(schema.installments.id))
        .limit(input.limit)
        .offset(input.offset);

      const [countResult] = await db
        .select({ count: count() })
        .from(schema.installments)
        .where(and(...conditions));

      return { items: result, total: countResult?.count || 0 };
    }),

  getById: protectedProcedure
    .use(requirePermission("installmentsView"))
    .input(z.object({ id: z.string() }))
    .query(async ({ input, ctx }) => {
      const user = ctx.user as TokenPayload;
      const [installment] = await db
        .select()
        .from(schema.installments)
        .where(
          and(
            eq(schema.installments.id, input.id),
            eq(schema.installments.storeId, user.storeId || "default")
          )
        );
      if (!installment)
        throw new TRPCError({ code: "NOT_FOUND", message: "العقد غير موجود" });

      const payments = await db
        .select()
        .from(schema.installmentPayments)
        .where(eq(schema.installmentPayments.installmentId, input.id))
        .orderBy(desc(schema.installmentPayments.createdAt));

      return { installment, payments, ...(customerWorkflowEnabled() ? { customerProfileId: await readInstallmentCustomerProfile(db, user.storeId || "default", input.id) } : {}) };
    }),

  create: protectedProcedure
    .use(requirePermission("installmentsManage"))
    .input(createInstallmentInput)
    .mutation(async ({ input, ctx }) => {
      const user = ctx.user as TokenPayload;
      const storeId = user.storeId || "default";
      assertCurrencyPrecision(
        input.currency,
        input.totalPrice,
        input.downPayment
      );
      const totalMinor = toMinorUnits(input.currency, input.totalPrice);
      const downPaymentMinor = toMinorUnits(input.currency, input.downPayment);
      const remainingAfterDownMinor = totalMinor - downPaymentMinor;
      if (remainingAfterDownMinor <= 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "الدفعة الأولى يجب أن تكون أقل من المبلغ الإجمالي؛ استخدم البيع النقدي للدفع الكامل",
        });
      }
      if (input.currency === "USD" && input.numberOfMonths > remainingAfterDownMinor) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "عدد الأشهر أكبر من عدد السنتات المتبقية؛ استخدم مدة أقصر أو قيمة أعلى",
        });
      }

      return db.transaction(async tx => {
        if (!customerWorkflowEnabled() && input.customerProfileId) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ربط عقود العملاء غير مفعّل" });
        }
        assertCustomerSaleRollout(input);
        if (customerWorkflowEnabled() && !input.customerProfileId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "اختر ملف عميل محفوظ لعقد التقسيط" });
        }
        const identity = await lockCustomerSaleIdentity(tx, storeId, input);
        await assertAccountingPeriodOpen({ storeId, effectiveDate: input.startDate, executor: tx });
        const id = nanoid();
        // Store the regular installment in the existing decimal column. The final
        // receipt remains the exact minor-unit remainder rather than overcharging.
        const monthlyPaymentMinor = Math.ceil(remainingAfterDownMinor / input.numberOfMonths);
        const nextPaymentDate = getNextPaymentDate(input.startDate);

        await tx.insert(schema.installments).values({
          id,
          storeId,
          userId: user.userId,
          customerName: identity.customerName,
          customerPhone: identity.customerPhone || null,
          itemDescription: input.itemDescription,
          currency: input.currency,
          totalPrice: amountToStorage(input.currency, totalMinor),
          downPayment: amountToStorage(input.currency, downPaymentMinor),
          monthlyPayment: amountToStorage(input.currency, monthlyPaymentMinor),
          numberOfMonths: input.numberOfMonths,
          paidMonths: 0,
          paidAmount: amountToStorage(input.currency, downPaymentMinor),
          remainingAmount: amountToStorage(input.currency, remainingAfterDownMinor),
          startDate: input.startDate,
          nextPaymentDate,
          status: "active",
          notes: input.notes || null,
        });

        if (identity.customerProfileId) {
          await tx.insert(customerContractLinks).values({ storeId, installmentId: id, customerProfileId: identity.customerProfileId });
        }
        if (input.downPayment > 0) {
          const paymentId = nanoid();
          await tx.insert(schema.installmentPayments).values({
            id: paymentId,
            installmentId: id,
            amount: amountToStorage(input.currency, downPaymentMinor),
            paymentDate: input.startDate,
            monthNumber: 0,
            paymentMethod: "cash",
            notes: "دفعة أولى",
          });
          await postInstallmentReceipt({
            tx,
            storeId,
            userId: user.userId,
            installmentId: id,
            paymentId,
            customerName: identity.customerName,
            currency: input.currency,
            amount: fromMinorUnits(input.currency, downPaymentMinor),
            paymentDate: input.startDate,
            paymentMethod: "cash",
            descriptionPrefix: "دفعة أولى لعقد تقسيط",
          });
        }

        return { id };
      });
    }),

  addPayment: protectedProcedure
    .use(requirePermission("installmentsManage"))
    .input(addPaymentInput)
    .mutation(async ({ input, ctx }) => {
      const user = ctx.user as TokenPayload;
      const storeId = user.storeId || "default";

      return db.transaction(async tx => {
        const execute = async () => {
        // Keep the finance lock ahead of business rows and period checks. A
        // receipt replay is a read-only acknowledgement, even after closure.
        await lockStoreFinance(storeId, tx);
        // This row lock serializes concurrent collections for the same store and contract.
        const [installment] = await tx
          .select()
          .from(schema.installments)
          .where(
            and(
              eq(schema.installments.id, input.installmentId),
              eq(schema.installments.storeId, storeId)
            )
          )
          .limit(1)
          .for("update");
        if (!installment)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "العقد غير موجود",
          });
        if (customerWorkflowEnabled()) {
          const customerProfileId = await readInstallmentCustomerProfile(tx, storeId, installment.id);
          assertDebtProfileSelection({ customerProfileId }, input.customerProfileId);
        } else if (input.customerProfileId) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ربط عقود العملاء غير مفعّل" });
        }
        const currency = installment.currency === "USD" ? "USD" : "IQD";
        await prepareV5BankDocument(tx,user,{...input,currency});
        assertCurrencyPrecision(currency, input.amount);
        const paymentMinor = toMinorUnits(currency, input.amount);
        // Reuse the existing payment primary key: no schema or financial
        // history changes. Namespace by store/contract to avoid cross-tenant
        // collisions and compare persisted terms rather than guessing duplicates.
        const paymentId = input.requestId
          ? `ipay-${createHash("sha256").update(JSON.stringify([storeId, installment.id, input.requestId])).digest("hex").slice(0, 56)}`
          : nanoid();
        if (input.requestId) {
          const [existingPayment] = await tx.select().from(schema.installmentPayments)
            .where(and(
              eq(schema.installmentPayments.id, paymentId),
              eq(schema.installmentPayments.installmentId, installment.id)
            )).limit(1).for("update");
          if (existingPayment) {
            if (
              toMinorUnits(currency, Number(existingPayment.amount)) !== paymentMinor ||
              existingPayment.paymentDate !== input.paymentDate ||
              existingPayment.paymentMethod !== input.paymentMethod ||
              (existingPayment.notes || null) !== (input.notes || null)
            ) {
              throw new TRPCError({ code: "CONFLICT", message: "معرّف الدفعة مستخدم لبيانات مختلفة" });
            }
            return { success: true, newStatus: installment.status };
          }
        }
        await assertAccountingPeriodOpen({ storeId, effectiveDate: input.paymentDate, executor: tx });
        if (
          installment.status === "completed" ||
          installment.status === "cancelled"
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "لا يمكن تسجيل دفعة لعقد مكتمل أو ملغي",
          });
        }

        const remainingValue = Number(installment.remainingAmount || 0);
        const paidValue = Number(installment.paidAmount || 0);
        if (!Number.isFinite(remainingValue) || !Number.isFinite(paidValue) || remainingValue <= 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "لا يوجد مبلغ متبقٍ قابل للتسديد",
          });
        }
        const remainingMinor = toMinorUnits(currency, remainingValue);
        const paidMinor = toMinorUnits(currency, paidValue);
        if (paymentMinor > remainingMinor) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "مبلغ الدفعة أكبر من المبلغ المتبقي",
          });
        }

        const newPaidMinor = paidMinor + paymentMinor;
        const newRemainingMinor = remainingMinor - paymentMinor;
        const newStatus = newRemainingMinor === 0 ? "completed" : installment.status;
        // Receipts are not completed months. Both POS and manual contracts
        // include the down payment in paidAmount; returns/discounts are not
        // collections and must not replace the original regular installment.
        let scheduleUpdate: { paidMonths?: number; nextPaymentDate?: string | null } =
          newStatus === "completed" ? { nextPaymentDate: null } : {};
        let paymentMonth: number | null = null;
        try {
          const storedMinor = (value: unknown): number => {
            if (typeof value !== "string" && typeof value !== "number") throw new Error("Missing schedule amount");
            if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw new Error("Invalid schedule amount");
            return toMinorUnits(currency, Number(value));
          };
          const totalMinor = storedMinor(installment.totalPrice);
          const downMinor = storedMinor(installment.downPayment);
          const monthlyMinor = storedMinor(installment.monthlyPayment);
          storedMinor(installment.paidAmount);
          storedMinor(installment.remainingAmount);
          const months = installment.numberOfMonths;
          if (
            (installment.currency !== "IQD" && installment.currency !== "USD") ||
            !Number.isSafeInteger(months) || months <= 0 || monthlyMinor <= 0 ||
            !isCanonicalFinancialDate(installment.startDate) ||
            !Number.isSafeInteger(newPaidMinor) || !Number.isSafeInteger(paidMinor + remainingMinor) ||
            totalMinor !== paidMinor + remainingMinor || downMinor > paidMinor
          ) throw new Error("Unreliable installment schedule");

          const completedBefore = Math.min(months, Math.floor((paidMinor - downMinor) / monthlyMinor));
          const completedAfter = newRemainingMinor === 0
            ? months // The final reduced/rounded remainder closes the plan.
            : Math.min(months, Math.floor((newPaidMinor - downMinor) / monthlyMinor));
          // 0 is reserved for the down payment, never a partial receipt.
          paymentMonth = Math.min(months, completedBefore + 1);
          scheduleUpdate = {
            paidMonths: completedAfter,
            nextPaymentDate: newRemainingMinor === 0
              ? null
              : installmentDueDate(installment.startDate, Math.min(months, completedAfter + 1)),
          };
        } catch {
          // Preserve unreliable legacy schedule metadata; a valid collection
          // still goes through the monetary guards, row lock and ledger posting.
          paymentMonth = null;
        }

        await tx.insert(schema.installmentPayments).values({
          id: paymentId,
          installmentId: input.installmentId,
          amount: amountToStorage(currency, paymentMinor),
          paymentDate: input.paymentDate,
          monthNumber: paymentMonth,
          paymentMethod: input.paymentMethod,
          notes: input.notes || null,
        });
        await tx
          .update(schema.installments)
          .set({
            paidAmount: amountToStorage(currency, newPaidMinor),
            remainingAmount: amountToStorage(currency, newRemainingMinor),
            ...scheduleUpdate,
            status: newStatus,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(schema.installments.id, input.installmentId),
              eq(schema.installments.storeId, storeId)
            )
          );

        const receiptJournal = await postInstallmentReceipt({
          tx,
          storeId,
          userId: user.userId,
          installmentId: input.installmentId,
          paymentId,
          customerName: installment.customerName,
          currency,
          amount: fromMinorUnits(currency, paymentMinor),
          paymentDate: input.paymentDate,
          paymentMethod: input.paymentMethod,
          descriptionPrefix: "تحصيل قسط",
        });

        await postV5BankDocument(tx,user,{...input,currency,journalEntryId:receiptJournal?.id,reason:"تحصيل قسط: "+installment.customerName});
        return { success: true, newStatus };
        };
        return v2Enabled(storeId,"bank") ? withV5BankOperation(tx,user,"installments.addPayment",input,execute) : execute();
      });
    }),

  updateStatus: protectedProcedure
    .use(requirePermission("installmentsManage"))
    .input(
      z.object({
        id: z.string(),
        status: z.enum(["active", "completed", "overdue", "cancelled"]),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (input.status === "completed" || input.status === "cancelled") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "لا يمكن إنهاء أو إلغاء العقد يدوياً؛ يجب أن يتم ذلك عبر تسوية مالية قابلة للتدقيق",
        });
      }

      const user = ctx.user as TokenPayload;
      const storeId = user.storeId || "default";
      return db.transaction(async tx => {
        const [installment] = await tx
          .select()
          .from(schema.installments)
          .where(
            and(
              eq(schema.installments.id, input.id),
              eq(schema.installments.storeId, storeId)
            )
          )
          .limit(1)
          .for("update");
        if (!installment)
          throw new TRPCError({ code: "NOT_FOUND", message: "العقد غير موجود" });
        if (
          installment.status === "completed" ||
          installment.status === "cancelled" ||
          !Number.isFinite(Number(installment.remainingAmount)) ||
          Number(installment.remainingAmount) <= 0
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "لا يمكن إعادة فتح عقد مكتمل أو ملغي أو بدون رصيد متبقٍ",
          });
        }

        await tx
          .update(schema.installments)
          .set({ status: input.status, updatedAt: new Date() })
          .where(
            and(
              eq(schema.installments.id, input.id),
              eq(schema.installments.storeId, storeId)
            )
          );
        return { success: true };
      });
    }),

  delete: protectedProcedure
    .use(requirePermission("installmentsManage"))
    .input(z.object({ id: z.string() }))
    .mutation(async () => {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "لا يمكن حذف عقد التقسيط أو دفعاته؛ السجلات المالية تتطلب عكساً قابلاً للتدقيق بدلاً من الحذف",
      });
    }),

  stats: protectedProcedure
    .use(requirePermission("installmentsView"))
    .query(async ({ ctx }) => {
      const user = ctx.user as TokenPayload;
      const storeCondition = eq(
        schema.installments.storeId,
        user.storeId || "default"
      );

      const all = await db
        .select()
        .from(schema.installments)
        .where(storeCondition);

      const active = all.filter(i => i.status === "active");
      const completed = all.filter(i => i.status === "completed");
      const overdue = all.filter(i => i.status === "overdue");

      const totalRemaining =
        active.reduce((sum, i) => sum + Number(i.remainingAmount || 0), 0) +
        overdue.reduce((sum, i) => sum + Number(i.remainingAmount || 0), 0);
      const totalCollected = all.reduce(
        (sum, i) => sum + Number(i.paidAmount || 0),
        0
      );
      // Contracts are recorded in IQD or USD. The legacy combined figures add
      // both currencies together, so expose per-currency totals for display
      // while keeping the old fields for compatibility.
      const byCurrency = (rows: typeof all, field: "remainingAmount" | "paidAmount") => {
        const totals = { IQD: 0, USD: 0 };
        for (const row of rows) {
          const key = row.currency === "USD" ? "USD" : "IQD";
          totals[key] += Number(row[field] || 0);
        }
        totals.USD = Math.round(totals.USD * 100) / 100;
        return totals;
      };

      return {
        totalContracts: all.length,
        activeContracts: active.length,
        completedContracts: completed.length,
        overdueContracts: overdue.length,
        totalRemaining,
        totalCollected,
        remainingByCurrency: byCurrency([...active, ...overdue], "remainingAmount"),
        collectedByCurrency: byCurrency(all, "paidAmount"),
      };
    }),
});
