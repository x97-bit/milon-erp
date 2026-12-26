import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { nanoid } from "nanoid";
import { schema } from "./db";
import { hrAdvanceFunding, hrPayrollRecoveries } from "../drizzle/rem24hr";
import { isCanonicalBusinessDate } from "../shared/businessDate";

type Financials = { baseSalary: number; overtimePay: number; bonuses: number; deductions: number; advancesDeducted: number; netSalary: number };
export function payrollEntitlement(row: Pick<Financials, "baseSalary" | "overtimePay" | "bonuses" | "deductions">): number {
  return Math.max(0, row.baseSalary + row.overtimePay + row.bonuses - row.deductions);
}
export function assertPayrollRecoveryInvariant(row: Financials): void {
  const earned = payrollEntitlement(row);
  if (!Number.isSafeInteger(earned) || earned > 2_147_483_647 || !Number.isSafeInteger(row.advancesDeducted) || row.advancesDeducted < 0 || row.advancesDeducted > earned || row.netSalary !== earned - row.advancesDeducted) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "استرداد السلفة لا يطابق استحقاق الراتب؛ راجع مصادر الاسترداد قبل الاعتماد أو الصرف." });
  }
}

/** Read-only validation. Never invent children for an incomplete historical plan. */
export function assertAdvancePlan(advance: { amount: number; totalPaid: number; remainingAmount: number; numberOfInstallments: number }, children: Array<{ amount: number; installmentNumber: number; dueDate: string; isPaid?: boolean }>): void {
  if (!Number.isSafeInteger(advance.amount) || advance.amount <= 0 || !Number.isSafeInteger(advance.totalPaid) || advance.totalPaid < 0 || advance.totalPaid > advance.amount || advance.remainingAmount !== advance.amount - advance.totalPaid || !Number.isInteger(advance.numberOfInstallments) || advance.numberOfInstallments < 1 || advance.numberOfInstallments > 24) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "رصيد السلفة غير متطابق؛ يلزم تدقيق موثق قبل الاعتماد أو الاسترداد." });
  }
  const count = advance.numberOfInstallments;
  const valid = count === 1 ? children.length === 0 : children.length === count && children.reduce((sum, row) => sum + row.amount, 0) === advance.amount && children.reduce((sum, row) => sum + (row.isPaid ? row.amount : 0), 0) === advance.totalPaid && new Set(children.map(row => row.installmentNumber)).size === count && children.every(row => Number.isSafeInteger(row.amount) && row.amount > 0 && Number.isInteger(row.installmentNumber) && row.installmentNumber >= 1 && row.installmentNumber <= count && isCanonicalBusinessDate(row.dueDate));
  if (!valid) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "خطة أقساط السلفة ناقصة أو غير متطابقة؛ لا يمكن اعتمادها أو استردادها دون مراجعة." });
}

export type RecoveryAllocation = { id: string; advanceId: string; installmentId: string | null; amount: number; released: number };
/** Whole installments are released whole. Singles may be released partially. */
export function planRecoveryRelease(rows: RecoveryAllocation[], oldTotal: number, capacity: number) {
  if (rows.some(row => !Number.isSafeInteger(row.amount) || !Number.isSafeInteger(row.released) || row.amount <= 0 || row.released < 0 || row.released > row.amount) || rows.reduce((sum, row) => sum + row.amount - row.released, 0) !== oldTotal) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "مصادر استرداد المسودة القديمة غير مكتملة؛ يلزم تسوية موثقة ولا يمكن تخمين السلفة أو تحرير دفع نقدي." });
  }
  let excess = Math.max(0, oldTotal - Math.max(0, capacity));
  const releases: Array<{ row: RecoveryAllocation; amount: number }> = [];
  for (const row of rows.slice().reverse()) {
    if (excess <= 0) break;
    const active = row.amount - row.released;
    if (active === 0) continue;
    const amount = row.installmentId ? active : Math.min(excess, active);
    releases.push({ row, amount });
    excess -= amount;
  }
  return { releases, recovered: oldTotal - releases.reduce((sum, entry) => sum + entry.amount, 0) };
}

/** Caller holds the store then payroll lock; all source updates share its transaction. */
export async function releasePayrollExcess(tx: any, storeId: string, payroll: { id: string; employeeId: string; currency: string; advancesDeducted: number }, capacity: number): Promise<number> {
  if (payroll.advancesDeducted <= capacity) return payroll.advancesDeducted;
  const rows = await tx.select().from(hrPayrollRecoveries).where(and(eq(hrPayrollRecoveries.storeId, storeId), eq(hrPayrollRecoveries.payrollId, payroll.id))).for("update");
  const plan = planRecoveryRelease(rows, payroll.advancesDeducted, capacity);
  for (const { row, amount } of plan.releases) {
    const [advance] = await tx.select().from(schema.hrAdvances).where(and(eq(schema.hrAdvances.id, row.advanceId), eq(schema.hrAdvances.storeId, storeId))).limit(1).for("update");
    if (!advance || advance.employeeId !== payroll.employeeId || advance.currency !== payroll.currency || !["approved", "deducted"].includes(advance.status) || advance.totalPaid < amount || advance.remainingAmount !== advance.amount - advance.totalPaid) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "رصيد مصدر الاسترداد غير متطابق؛ لم تتغير السلفة." });
    if (row.installmentId) {
      const [installment] = await tx.select().from(schema.hrAdvanceInstallments).where(and(eq(schema.hrAdvanceInstallments.id, row.installmentId), eq(schema.hrAdvanceInstallments.advanceId, advance.id))).limit(1).for("update");
      if (!installment || !installment.isPaid || installment.payrollId !== payroll.id || installment.amount !== amount) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "لا يمكن تحرير قسط ليس مخصصاً لهذه المسودة." });
      await tx.update(schema.hrAdvanceInstallments).set({ isPaid: false, payrollId: null, paidDate: null }).where(and(eq(schema.hrAdvanceInstallments.id, installment.id), eq(schema.hrAdvanceInstallments.advanceId, advance.id), eq(schema.hrAdvanceInstallments.payrollId, payroll.id)));
    }
    // The scalar legacy link marks a fully settled loan, not allocation history.
    // A later payroll may have closed this same single after a partial recovery;
    // reopening it clears that marker while retaining every ledger allocation.
    await tx.update(schema.hrAdvances).set({ totalPaid: advance.totalPaid - amount, remainingAmount: advance.remainingAmount + amount, status: "approved", deductedFromPayrollId: null, updatedAt: new Date() }).where(and(eq(schema.hrAdvances.id, advance.id), eq(schema.hrAdvances.storeId, storeId)));
    await tx.update(hrPayrollRecoveries).set({ released: row.released + amount }).where(and(eq(hrPayrollRecoveries.id, row.id), eq(hrPayrollRecoveries.storeId, storeId), eq(hrPayrollRecoveries.payrollId, payroll.id)));
  }
  return plan.recovered;
}

export async function recordPayrollRecovery(tx: any, storeId: string, payrollId: string, advanceId: string, amount: number, installmentId: string | null = null) {
  await tx.insert(hrPayrollRecoveries).values({ id: nanoid(), storeId, payrollId, advanceId, installmentId, amount, released: 0 });
}

/** A legacy scalar alone never proves delivery or identifies what can be recovered. */
export async function assertPayrollRecoverySources(tx: any, storeId: string, payroll: { id: string; employeeId: string; currency: string; advancesDeducted: number }) {
  if (payroll.advancesDeducted === 0) return;
  const rows = await tx.select().from(hrPayrollRecoveries).where(and(eq(hrPayrollRecoveries.storeId, storeId), eq(hrPayrollRecoveries.payrollId, payroll.id))).for("update");
  planRecoveryRelease(rows, payroll.advancesDeducted, payroll.advancesDeducted);
  for (const row of rows.filter((r: RecoveryAllocation) => r.amount > r.released)) {
    const [advance] = await tx.select().from(schema.hrAdvances).where(and(eq(schema.hrAdvances.id, row.advanceId), eq(schema.hrAdvances.storeId, storeId))).limit(1).for("update");
    const [funding] = await tx.select().from(hrAdvanceFunding).where(and(eq(hrAdvanceFunding.storeId, storeId), eq(hrAdvanceFunding.advanceId, row.advanceId))).limit(1);
    if (!advance || advance.employeeId !== payroll.employeeId || advance.currency !== payroll.currency || !funding || funding.reversedAt || funding.amount !== advance.amount || funding.currency !== payroll.currency) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "مصادر استرداد الراتب تحتاج دليل تسليم موثق؛ لا يمكن الاعتماد أو الصرف" });
  }
}
