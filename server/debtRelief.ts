import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db";
import { protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { sanitizeInput } from "./schemas";
import { lockStoreFinance } from "./storeFinanceLock";
import { assertDebtProfileSelection } from "./customerSaleIdentity";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { appendDebtAmountCorrection } from "./debtAmountCorrection";
import { decimalNumberToMinor, decimalStringToMinor, minorToNumber } from "./debtAccountLedger";

// Expectations are exact decimal strings, never floating-point snapshots. No
// currency rounding, dates, metadata edits or payment fields are accepted.
const expectedAmount = z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/, "الرصيد المتوقع يجب أن يكون مبلغاً عشرياً صالحاً");
const reliefInput = z.object({
  debtId: z.string().trim().min(1).max(64),
  customerProfileId: z.string().trim().min(1).max(64).nullable().optional(),
  action: z.enum(["cancel", "waive"]),
  amount: z.number().finite().positive().max(Number("999999999999.99"))
    .refine(value => Number(value.toFixed(2)) === value, "يجب ألا يزيد المبلغ عن منزلتين عشريتين"),
  reason: z.string().max(500).transform(sanitizeInput)
    .pipe(z.string().trim().min(3, "اكتب سبباً واضحاً للإلغاء أو الإعفاء")),
  requestId: z.string().uuid(),
  expectedTotalAmount: expectedAmount,
  expectedPaidAmount: expectedAmount,
}).strict();

/** Mount as debts.relieve. This is a reduction, never a collection or cash event. */
export const debtReliefProcedure = protectedProcedure
  .use(async ({ ctx, next }) => {
    // Existing storeAdminProcedure also permits platform roles. Relief must not.
    if (ctx.user.role !== "store_admin" || !ctx.user.storeId || ctx.user.storeId === "default") {
      throw new TRPCError({ code: "FORBIDDEN", message: "إلغاء أو إعفاء الدين مخصص لمدير المتجر فقط" });
    }
    return next({ ctx });
  })
  .use(requirePermission("debtsManage", "accountingManage"))
  .input(reliefInput)
  .mutation(async ({ ctx, input }) => db.transaction(async tx => {
    // Same lock order as correction and period closure: store, then debt. The
    // debt lock also serializes real payments, additions and source linking.
    await lockStoreFinance(ctx.user.storeId, tx);
    const [debt] = await tx.select().from(schema.debts)
      .where(and(eq(schema.debts.id, input.debtId), eq(schema.debts.storeId, ctx.user.storeId)))
      .limit(1).for("update");
    if (!debt || debt.id !== input.debtId || debt.storeId !== ctx.user.storeId) {
      throw new TRPCError({ code: "NOT_FOUND", message: "الدين غير موجود في متجرك" });
    }
    assertDebtProfileSelection(debt, input.customerProfileId);
    if (debt.customerProfileId) {
      if (!customerDirectoryEnabled()) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "لا يمكن تعديل حساب مرتبط بملف عميل قبل تفعيل القراءة الواعية بالهوية" });
      }
      const [profile] = await tx.select({ id: storeCustomers.id, storeId: storeCustomers.storeId })
        .from(storeCustomers)
        .where(and(eq(storeCustomers.id, debt.customerProfileId), eq(storeCustomers.storeId, ctx.user.storeId)))
        .limit(1);
      if (!profile || profile.id !== debt.customerProfileId || profile.storeId !== ctx.user.storeId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "ملف العميل غير موجود في متجرك؛ أعد اختياره" });
      }
    }
    const total = decimalStringToMinor(input.expectedTotalAmount, "الإجمالي المتوقع");
    const paid = decimalStringToMinor(input.expectedPaidAmount, "المدفوع المتوقع");
    const reduction = decimalNumberToMinor(input.amount, "مبلغ الإلغاء أو الإعفاء");
    if (total <= 0n || paid > total || reduction > total - paid
      || (input.action === "cancel" && (paid !== 0n || reduction !== total))
      || (input.action === "waive" && debt.direction !== "receivable")) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "الإلغاء يتطلب كامل دين يدوي غير مدفوع؛ الإعفاء يقتصر على الرصيد المتبقي لدين لنا" });
    }
    // The helper checks idempotency before checking current balances/periods,
    // then proves all movements, real payments and absence of every source link.
    // Reuse its signed manual_correction evidence so statements reconcile and
    // subsequent corrections can validate relief history without migrations.
    const result = await appendDebtAmountCorrection(tx, {
      storeId: ctx.user.storeId, userId: ctx.user.userId, debt,
      correction: {
        totalAmount: minorToNumber(total - reduction),
        expectedTotalAmount: input.expectedTotalAmount, expectedPaidAmount: input.expectedPaidAmount,
        reason: input.reason, requestId: input.requestId,
      },
      metadata: {},
      relief: { action: input.action, amount: input.amount, customerProfileId: input.customerProfileId },
    });
    return {
      success: true as const, action: input.action, reliefId: result.correctionId,
      alreadyRelieved: result.alreadyCorrected, newTotal: result.newTotal,
      newRemaining: result.newRemaining, newStatus: result.newStatus,
    };
  }));
