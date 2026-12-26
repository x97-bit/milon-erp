import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Installments Service Layer
 * 
 * Business logic for installment payment plans.
 * Handles creation, payment recording, and status management.
 */
import { db, schema } from "../../db";
import { eq, and, desc, like, or, count } from "drizzle-orm";
import { generateId } from "../shared/queryHelpers";
import { notFoundError, validationError } from "../shared/errors";

// ==================== TYPES ====================
interface InstallmentContext {
  userId: string;
  storeId: string;
}

interface CreateInstallmentInput {
  customerName: string;
  customerPhone?: string;
  itemDescription: string;
  currency: "IQD" | "USD";
  totalPrice: number;
  downPayment: number;
  numberOfMonths: number;
  startDate: string;
  notes?: string;
}

// ==================== SERVICE FUNCTIONS ====================

/**
 * List installments with filtering and pagination.
 */
export async function listInstallments(
  storeId: string,
  options: {
    status?: string;
    search?: string;
    limit?: number;
    offset?: number;
  } = {}
) {
  const { status = "all", search, limit = 50, offset = 0 } = options;

  const conditions: any[] = [eq(schema.installments.storeId, storeId)];

  if (status !== "all") {
    conditions.push(eq(schema.installments.status, status));
  }

  if (search) {
    conditions.push(
      or(
        like(schema.installments.customerName, `%${search}%`),
        like(schema.installments.itemDescription, `%${search}%`),
        like(schema.installments.customerPhone, `%${search}%`)
      )!
    );
  }

  const [result, [countResult]] = await Promise.all([
    db
      .select()
      .from(schema.installments)
      .where(and(...conditions))
      .orderBy(desc(schema.installments.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: count() })
      .from(schema.installments)
      .where(and(...conditions)),
  ]);

  return { items: result, total: countResult?.count || 0 };
}

/**
 * Get installment by ID with payment history.
 */
export async function getInstallmentById(installmentId: string) {
  const [installment] = await db
    .select()
    .from(schema.installments)
    .where(eq(schema.installments.id, installmentId));

  if (!installment) {
    throw notFoundError("العقد");
  }

  const payments = await db
    .select()
    .from(schema.installmentPayments)
    .where(eq(schema.installmentPayments.installmentId, installmentId))
    .orderBy(desc(schema.installmentPayments.createdAt));

  return { installment, payments };
}

/**
 * Create a new installment plan.
 * Calculates monthly payment and next payment date automatically.
 */
export async function createInstallment(
  input: CreateInstallmentInput,
  ctx: InstallmentContext
): Promise<{ id: string }> {
  const id = generateId();
  const remainingAfterDown = input.totalPrice - input.downPayment;
  const monthlyPayment = Math.ceil(remainingAfterDown / input.numberOfMonths);

  // Calculate next payment date (1 month from start)
  const startParts = input.startDate.split("-");
  const startDateObj = new Date(
    parseInt(startParts[0]),
    parseInt(startParts[1]) - 1,
    parseInt(startParts[2])
  );
  startDateObj.setMonth(startDateObj.getMonth() + 1);
  const nextPaymentDate = startDateObj.toISOString().split("T")[0];

  await db.insert(schema.installments).values({
    id,
    storeId: ctx.storeId,
    userId: ctx.userId,
    customerName: input.customerName,
    customerPhone: input.customerPhone || null,
    itemDescription: input.itemDescription,
    currency: input.currency,
    totalPrice: input.totalPrice.toString(),
    downPayment: input.downPayment.toString(),
    monthlyPayment: monthlyPayment.toString(),
    numberOfMonths: input.numberOfMonths,
    paidMonths: 0,
    paidAmount: input.downPayment.toString(),
    remainingAmount: remainingAfterDown.toString(),
    startDate: input.startDate,
    nextPaymentDate,
    status: "active",
    notes: input.notes || null,
  });

  return { id };
}

/**
 * Record a payment for an installment.
 * Updates paid amount, remaining amount, and status.
 * 
 * @throws validationError if payment exceeds remaining amount
 */
export async function recordPayment(
  installmentId: string,
  amount: number,
  paymentDate: string,
  ctx: InstallmentContext
): Promise<{ success: boolean }> {
  const [installment] = await db
    .select()
    .from(schema.installments)
    .where(
      and(
        eq(schema.installments.id, installmentId),
        eq(schema.installments.storeId, ctx.storeId)
      )
    );

  if (!installment) {
    throw notFoundError("العقد");
  }

  const remaining = parseFloat(installment.remainingAmount || "0");
  if (amount > remaining) {
    throw validationError("مبلغ الدفعة أكبر من المبلغ المتبقي");
  }

  const paymentId = generateId();
  const newPaidAmount = parseFloat(installment.paidAmount || "0") + amount;
  const newRemaining = remaining - amount;
  const newPaidMonths = (installment.paidMonths || 0) + 1;

  // Record payment
  await db.insert(schema.installmentPayments).values({
    id: paymentId,
    installmentId,
    amount: amount.toString(),
    paymentDate,
    notes: null,
  });

  // Update installment
  const newStatus = newRemaining <= 0 ? "completed" : "active";
  await db
    .update(schema.installments)
    .set({
      paidAmount: newPaidAmount.toString(),
      remainingAmount: newRemaining.toString(),
      paidMonths: newPaidMonths,
      status: newStatus,
    })
    .where(eq(schema.installments.id, installmentId));

  return { success: true };
}
