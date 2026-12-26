import { bankDocumentSelection } from "../shared/v4bankSelection";
import { prepareV5BankDocument, postV5BankDocument, reverseV5BankDocument, withV5BankOperation } from "./v5bankDocument";
import { buildEmployeeStatement } from "./hrEmployeeStatement";
import { z } from "zod";
import { db, schema } from "./db";
import { eq, and, desc, sql, inArray, gte, lte, lt, or, count } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure, clearPrincipalCache } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { sanitizeInput } from "./schemas";
import { addCashTransaction, addJournalEntry } from "./financePostingService";
import { assertAccountingPeriodOpen, parseCanonicalBusinessDate } from "./accountingPeriodGuard";
import { businessDate, businessMonthStart, businessDayStartUtc, businessDayEndUtcExclusive, isCanonicalBusinessDate } from "../shared/businessDate";
import { mapWithConcurrency } from "./utils/boundedConcurrency";
import { computeEmployeeRange, getAttendanceSettings, isValidAttendanceDate, syncPayrollAttendance, syncStoreAttendance } from "./attendance/service";
import { weekdayOf } from "../shared/attendance/engine/time";
import { inclusiveLeaveDays, leaveRangesOverlap } from "./hrLeaveDays";
import { hrWholeAmount } from "./hrMoneyInput";
import { payrollPaymentReversalSourceId } from "./hrPayrollPaymentIdentity";
import { addCalendarMonthsClamped, splitAdvanceInstallments } from "./hrAdvancePlan";
import { planAdvanceRecovery } from "./hrAdvanceRecovery";
import { operationRequestId, withOperation } from "./operationReceipt";
import { hrAdvanceFunding } from "../drizzle/rem24hr";
import { fundAdvance, reverseAdvanceFunding } from "./hrAdvanceFunding";
import { assertAdvancePlan, assertPayrollRecoveryInvariant, assertPayrollRecoverySources, payrollEntitlement, recordPayrollRecovery, releasePayrollExcess } from "./hrRecoveryLedger";
import { recordPayrollCost, reversePayrollCost } from "./hrPayrollCosts";
import { hasPayrollFinancialIntRange, isUnchangedAutomaticPayrollDraft, payrollRefreshAuditFinancials, readAutomaticPayrollBaseline } from "./payrollRefresh";
import { buildHrPayrollAttendanceReport } from "./hrPayrollAttendanceReport";
import { hrPayrollAttendanceReportInputSchema } from "../shared/hrPayrollAttendanceReport";
import { buildPayrollAttendanceEvidence, finalizePayrollAttendanceEvidence } from "./payrollAttendanceDeductions";
import { classifyPayrollAttendanceDay } from "./payrollAttendanceClassification";
import { getStoreAttendancePayrollPolicy } from "./attendance/storePayrollPolicy";
import { payrollOvertimePay, payrollOvertimePolicyDate } from "./attendance/overtimePayPolicy";
import {
  missingCheckoutGuardMessage,
  payrollMissingCheckoutSourceRange,
  unresolvedPayrollMissingCheckoutDates,
} from "./payrollMissingCheckoutGuard";

// ═══════════════════════════════════════════════════════════════
// HR Router - Employee Management Module
// ═══════════════════════════════════════════════════════════════

// Helper: serialize Date fields to ISO strings to prevent React #301 errors
// (Date objects cannot be rendered as React children)
function serializeDates<T extends Record<string, any>>(row: T): T {
  const result: any = {};
  for (const key of Object.keys(row)) {
    const val = row[key];
    result[key] = val instanceof Date ? val.toISOString() : val;
  }
  return result;
}
function serializeList<T extends Record<string, any>>(rows: T[]): T[] {
  return rows.map(serializeDates);
}

// TEN-01: a department or department head named by the client must belong to the caller's store.
// Ids are globally unique strings, so an unchecked id would link (and later disclose) another
// store's department. Archived departments are not valid targets for new assignments.
async function assertDepartmentInStore(executor: any, storeId: string, departmentId: string | null | undefined) {
  if (!departmentId) return;
  const [department] = await executor.select({ id: schema.hrDepartments.id }).from(schema.hrDepartments)
    .where(and(
      eq(schema.hrDepartments.id, departmentId),
      eq(schema.hrDepartments.storeId, storeId),
      eq(schema.hrDepartments.isArchived, false),
    )).limit(1);
  if (!department) throw new TRPCError({ code: "BAD_REQUEST", message: "القسم غير موجود في هذا المتجر" });
}
async function assertDepartmentHeadInStore(executor: any, storeId: string, employeeId: string | null | undefined) {
  if (!employeeId) return;
  const [employee] = await executor.select({ id: schema.hrEmployees.id }).from(schema.hrEmployees)
    .where(and(eq(schema.hrEmployees.id, employeeId), eq(schema.hrEmployees.storeId, storeId))).limit(1);
  if (!employee) throw new TRPCError({ code: "BAD_REQUEST", message: "رئيس القسم يجب أن يكون موظفاً في هذا المتجر" });
}
function monthBounds(year: number, month: number): { startDate: string; endDate: string } {
  const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
  const endDate = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { startDate, endDate };
}

/**
 * Finalization only checks the live, accepted checkout timeline. It never
 * changes money, requires v2 evidence, or uses an evidence marker as a
 * substitute for an actual accepted OUT / valid anchored correction.
 */
async function assertPayrollCheckoutTimelineClosed(
  tx: any,
  storeId: string,
  payrolls: Array<{
    employeeId: string;
    month: number;
    year: number;
    calculationSnapshot: unknown;
  }>,
  today = businessDate(),
): Promise<void> {
  for (const payroll of payrolls) {
    const range = payrollMissingCheckoutSourceRange({ payroll, today });
    if (!range) continue;
    const [punches, corrections] = await Promise.all([
      tx.select({
        id: schema.attendancePunches.id,
        workDate: schema.attendancePunches.workDate,
        kind: schema.attendancePunches.kind,
        serverTime: schema.attendancePunches.serverTime,
      }).from(schema.attendancePunches).where(and(
        eq(schema.attendancePunches.storeId, storeId),
        eq(schema.attendancePunches.employeeId, payroll.employeeId),
        eq(schema.attendancePunches.status, "accepted"),
        gte(schema.attendancePunches.workDate, range.from),
        lte(schema.attendancePunches.workDate, range.through),
      )).for("update"),
      tx.select({
        id: schema.attendanceCheckoutCorrections.id,
        workDate: schema.attendanceCheckoutCorrections.workDate,
        acceptedLastInPunchId: schema.attendanceCheckoutCorrections.acceptedLastInPunchId,
        approvedCheckoutAt: schema.attendanceCheckoutCorrections.approvedCheckoutAt,
        reason: schema.attendanceCheckoutCorrections.reason,
        approvedByUserId: schema.attendanceCheckoutCorrections.approvedByUserId,
        approvedAt: schema.attendanceCheckoutCorrections.approvedAt,
      }).from(schema.attendanceCheckoutCorrections).where(and(
        eq(schema.attendanceCheckoutCorrections.storeId, storeId),
        eq(schema.attendanceCheckoutCorrections.employeeId, payroll.employeeId),
        gte(schema.attendanceCheckoutCorrections.workDate, range.from),
        lte(schema.attendanceCheckoutCorrections.workDate, range.through),
      )).for("update"),
    ]);
    const unresolved = unresolvedPayrollMissingCheckoutDates({ punches, corrections });
    if (unresolved.length > 0) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: missingCheckoutGuardMessage(unresolved),
      });
    }
  }
}

async function lockPayrollFinalizationStore(tx: any, storeId: string): Promise<void> {
  const [store] = await tx.select({ id: schema.stores.id }).from(schema.stores)
    .where(eq(schema.stores.id, storeId))
    .limit(1)
    .for("update");
  if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "المتجر غير موجود" });
}

async function lockPayrollFinalizationEmployees(
  tx: any,
  storeId: string,
  employeeIds: string[],
): Promise<void> {
  const uniqueEmployeeIds = [...new Set(employeeIds.filter((employeeId): employeeId is string => typeof employeeId === "string" && employeeId.length > 0))];
  if (uniqueEmployeeIds.length === 0) return;
  // This lock intentionally does not demand an active/current employee row:
  // archived legacy payroll remains payable unless its actual source timeline
  // has a still-open accepted checkout.
  await tx.select({ id: schema.hrEmployees.id }).from(schema.hrEmployees).where(and(
    eq(schema.hrEmployees.storeId, storeId),
    inArray(schema.hrEmployees.id, uniqueEmployeeIds),
  )).for("update");
}

/**
 * Once biometric tracking starts, legacy manual rows are historical records only and must not
 * act as a fallback for a tracked-day projection. They remain readable before go-live.
 */
function trackedProjectionCondition(trackingStartDate: string | null) {
  return trackingStartDate
    ? or(
      eq(schema.hrAttendance.source, "punch"),
      lt(schema.hrAttendance.date, trackingStartDate),
    )
    : undefined;
}

// Helper: create an HR notification
async function createHRNotification(opts: {
  storeId: string;
  recipientId: string;
  type: string;
  title: string;
  message: string;
  relatedEntityId?: string;
}) {
  await db.insert(schema.hrNotifications).values({
    id: nanoid(),
    storeId: opts.storeId,
    recipientId: opts.recipientId,
    type: opts.type,
    title: opts.title,
    message: opts.message || "",
    relatedEntityId: opts.relatedEntityId || null,
    isRead: false,
  });
}

/**
 * Resolve an employee display name inside the caller's store only.
 * Used by the notification detail dialogs; never crosses tenants.
 */
async function employeeNameInStore(storeId: string, employeeId: string): Promise<string | null> {
  const [employee] = await db.select({ name: schema.hrEmployees.name }).from(schema.hrEmployees)
    .where(and(eq(schema.hrEmployees.id, employeeId), eq(schema.hrEmployees.storeId, storeId)))
    .limit(1);
  return employee?.name ?? null;
}

const entityIdInput = z.object({ id: z.string().min(1).max(64) });

// A regex such as /^\d{2}:\d{2}$/ accepts impossible clock values (for
// example, 99:99). Shift and biometric schedule times are always local 24-hour
// clock values and must remain canonical so lexical equality is meaningful.
const clockTimeInput = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "الوقت يجب أن يكون بصيغة HH:mm");

const shiftDayInput = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  isWorkDay: z.boolean(),
  customStartTime: clockTimeInput.optional(),
  customEndTime: clockTimeInput.optional(),
  customOfficialHours: z.number().min(1).max(24).optional(),
}).superRefine((day, refinement) => {
  const hasCustomStart = day.customStartTime !== undefined;
  const hasCustomEnd = day.customEndTime !== undefined;
  if (hasCustomStart !== hasCustomEnd) {
    refinement.addIssue({
      code: "custom",
      path: hasCustomStart ? ["customEndTime"] : ["customStartTime"],
      message: "وقت البداية والنهاية المخصصان يجب إدخالهما معاً",
    });
  }
  if (hasCustomStart && hasCustomEnd && day.customStartTime === day.customEndTime) {
    refinement.addIssue({
      code: "custom",
      path: ["customEndTime"],
      message: "لا يمكن أن يتساوى وقتا بداية ونهاية الدوام",
    });
  }
});

const shiftDaysInput = z.array(shiftDayInput).superRefine((days, refinement) => {
  const seen = new Set<number>();
  days.forEach((day, index) => {
    if (seen.has(day.dayOfWeek)) {
      refinement.addIssue({
        code: "custom",
        path: [index, "dayOfWeek"],
        message: "لا يمكن تكرار يوم في جدول الوردية",
      });
    }
    seen.add(day.dayOfWeek);
  });
});

function assertDifferentShiftTimes(startTime: string, endTime: string) {
  // start > end denotes an overnight shift and is intentionally valid.
  if (startTime === endTime) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن أن يتساوى وقتا بداية ونهاية الوردية" });
  }
}

/**
 * Advance review is a one-way decision: only a pending request can be approved or
 * rejected. The read is locked and the write repeats the status condition, so a
 * double click, a stale tab or two managers can never overwrite a settled advance.
 */
async function transitionPendingAdvance(
  storeId: string,
  id: string,
  values: Partial<typeof schema.hrAdvances.$inferInsert>,
  verb: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [advance] = await tx.select().from(schema.hrAdvances)
      .where(and(eq(schema.hrAdvances.id, id), eq(schema.hrAdvances.storeId, storeId)))
      .limit(1)
      .for("update");
    if (!advance) throw new TRPCError({ code: "NOT_FOUND", message: "السلفة غير موجودة في متجرك" });
    if (advance.status !== "pending") {
      throw new TRPCError({ code: "BAD_REQUEST", message: `لا يمكن ${verb} سلفة حالتها ليست قيد الانتظار` });
    }
    if (values.status === "approved") {
      const children = await tx.select().from(schema.hrAdvanceInstallments)
        .where(eq(schema.hrAdvanceInstallments.advanceId, advance.id)).for("update");
      assertAdvancePlan(advance, children);
    }
    const result = await tx.update(schema.hrAdvances).set(values).where(and(
      eq(schema.hrAdvances.id, id),
      eq(schema.hrAdvances.storeId, storeId),
      eq(schema.hrAdvances.status, "pending"),
    ));
    if (result && "affectedRows" in result && result.affectedRows !== 1) {
      throw new TRPCError({ code: "CONFLICT", message: "تغيرت حالة السلفة؛ أعد تحميل الصفحة." });
    }
  });
}

/**
 * A reward or penalty that payroll has already counted is part of that payroll's
 * history: editing or deleting it would silently disagree with the saved bonuses and
 * deductions. Only records not yet linked to any payroll can change; corrections for
 * linked ones are made through the payroll adjustment or a new opposite record.
 */
async function mutateUnlinkedRewardPenalty(
  storeId: string,
  id: string,
  verb: string,
  write: (tx: any) => Promise<void>,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [record] = await tx.select().from(schema.hrRewardsPenalties)
      .where(and(eq(schema.hrRewardsPenalties.id, id), eq(schema.hrRewardsPenalties.storeId, storeId)))
      .limit(1)
      .for("update");
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "السجل غير موجود في متجرك" });
    if (record.payrollId) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `لا يمكن ${verb} مكافأة أو عقوبة محتسبة في كشف راتب؛ سجل حركة معاكسة أو عدّل الكشف قبل اعتماده.`,
      });
    }
    await write(tx);
  });
}

/** DBP-09: at most this many employee attendance ranges are computed at once during payroll generation. */
export const PAYROLL_RANGE_CONCURRENCY = 4;

export const hrRouter = router({
  // ─── DEPARTMENTS ───────────────────────────────────────────
  departments: router({
    list: protectedProcedure.use(requirePermission("hrEmployeesView")).query(async ({ ctx }) => {
      const storeId = ctx.user.storeId;
      const departments = await db.select().from(schema.hrDepartments)
        .where(and(eq(schema.hrDepartments.storeId, storeId), eq(schema.hrDepartments.isArchived, false)))
        .orderBy(schema.hrDepartments.name);

      // Get employee count per department
      const empCounts = await db.select({
        departmentId: schema.hrEmployees.departmentId,
        count: count(),
      }).from(schema.hrEmployees)
        .where(and(eq(schema.hrEmployees.storeId, storeId), eq(schema.hrEmployees.isArchived, false)))
        .groupBy(schema.hrEmployees.departmentId);

      const countMap = new Map(empCounts.map(c => [c.departmentId, c.count]));
      return departments.map(d => serializeDates({ ...d, employeeCount: countMap.get(d.id) || 0 }));
    }),

    create: protectedProcedure.use(requirePermission("hrEmployeesManage")).input(z.object({
      name: z.string().min(1).max(100).transform(sanitizeInput),
      description: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
      headEmployeeId: z.string().max(64).optional(),
    }).strict()).mutation(async ({ input, ctx }) => {
      const id = nanoid();
      await assertDepartmentHeadInStore(db, ctx.user.storeId, input.headEmployeeId);
      await db.insert(schema.hrDepartments).values({
        id,
        storeId: ctx.user.storeId,
        name: input.name,
        description: input.description || null,
        headEmployeeId: input.headEmployeeId || null,
      });
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("hrEmployeesManage")).input(z.object({
      id: z.string(),
      name: z.string().min(1).max(100).transform(sanitizeInput).optional(),
      description: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
      headEmployeeId: z.string().max(64).nullable().optional(),
    }).strict()).mutation(async ({ input, ctx }) => {
      const { id, ...updates } = input;
      await assertDepartmentHeadInStore(db, ctx.user.storeId, updates.headEmployeeId);
      await db.update(schema.hrDepartments)
        .set({ ...updates, updatedAt: new Date() })
        .where(and(eq(schema.hrDepartments.id, id), eq(schema.hrDepartments.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("hrEmployeesManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      // Check if department has employees
      const [empCount] = await db.select({ count: count() }).from(schema.hrEmployees)
        .where(and(eq(schema.hrEmployees.departmentId, input.id), eq(schema.hrEmployees.storeId, ctx.user.storeId), eq(schema.hrEmployees.isArchived, false)));
      if (empCount.count > 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن حذف قسم يحتوي على موظفين" });
      }
      await db.update(schema.hrDepartments)
        .set({ isArchived: true, updatedAt: new Date() })
        .where(and(eq(schema.hrDepartments.id, input.id), eq(schema.hrDepartments.storeId, ctx.user.storeId)));
      return { success: true };
    }),
  }),

  // ─── EMPLOYEES ─────────────────────────────────────────────
  employees: router({
    list: protectedProcedure.use(requirePermission("hrEmployeesView")).input(z.object({
      status: z.enum(["active", "inactive", "terminated", "all"]).default("active").optional(),
      departmentId: z.string().optional(),
    }).optional()).query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      const status = input?.status || "active";

      let conditions = [eq(schema.hrEmployees.storeId, storeId), eq(schema.hrEmployees.isArchived, false)];
      if (status !== "all") {
        conditions.push(eq(schema.hrEmployees.status, status));
      }
      if (input?.departmentId) {
        conditions.push(eq(schema.hrEmployees.departmentId, input.departmentId));
      }

      const employees = await db.select().from(schema.hrEmployees)
        .where(and(...conditions))
        .orderBy(schema.hrEmployees.name);

      return serializeList(employees);
    }),

    getById: protectedProcedure.use(requirePermission("hrEmployeesView")).input(z.object({
      id: z.string(),
    })).query(async ({ input, ctx }) => {
      const [employee] = await db.select().from(schema.hrEmployees)
        .where(and(eq(schema.hrEmployees.id, input.id), eq(schema.hrEmployees.storeId, ctx.user.storeId)));
      if (!employee) throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود" });
      return serializeDates(employee);
    }),

    create: protectedProcedure.use(requirePermission("hrEmployeesManage")).input(z.object({
      name: z.string().min(1).max(100).transform(sanitizeInput),
      phone: z.string().max(50).optional().transform(v => v ? sanitizeInput(v) : v),
      email: z.string().email().max(255).optional(),
      departmentId: z.string().max(64).optional(),
      jobTitle: z.string().max(100).optional().transform(v => v ? sanitizeInput(v) : v),
      employmentType: z.enum(["full_time", "part_time", "contract"]).default("full_time"),
      hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      baseSalary: z.number().int().min(0).max(2_147_483_647).default(0),
      salaryCurrency: z.enum(["IQD", "USD"]).default("IQD"),
      dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      gender: z.enum(["male", "female"]).optional(),
      nationalId: z.string().max(50).optional(),
      address: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
      emergencyContactName: z.string().max(100).optional().transform(v => v ? sanitizeInput(v) : v),
      emergencyContactPhone: z.string().max(50).optional(),
      emergencyContactRelation: z.string().max(100).optional(),
      notes: z.string().max(1000).optional().transform(v => v ? sanitizeInput(v) : v),
    }).strict()).mutation(async ({ input, ctx }) => {
      const id = nanoid();
      await assertDepartmentInStore(db, ctx.user.storeId, input.departmentId);
      await db.insert(schema.hrEmployees).values({
        id,
        storeId: ctx.user.storeId,
        ...input,
        departmentId: input.departmentId || null,
      });
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("hrEmployeesManage")).input(z.object({
      id: z.string(),
      name: z.string().min(1).max(100).transform(sanitizeInput).optional(),
      phone: z.string().max(50).optional().transform(v => v ? sanitizeInput(v) : v),
      email: z.string().email().max(255).optional(),
      departmentId: z.string().max(64).nullable().optional(),
      jobTitle: z.string().max(100).optional().transform(v => v ? sanitizeInput(v) : v),
      employmentType: z.enum(["full_time", "part_time", "contract"]).optional(),
      hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      baseSalary: z.number().int().min(0).max(2_147_483_647).optional(),
      salaryCurrency: z.enum(["IQD", "USD"]).optional(),
      dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      gender: z.enum(["male", "female"]).nullable().optional(),
      nationalId: z.string().max(50).nullable().optional(),
      address: z.string().max(500).nullable().optional().transform(v => v ? sanitizeInput(v) : v),
      emergencyContactName: z.string().max(100).nullable().optional().transform(v => v ? sanitizeInput(v) : v),
      emergencyContactPhone: z.string().max(50).nullable().optional(),
      emergencyContactRelation: z.string().max(100).nullable().optional(),
      status: z.enum(["active", "inactive", "terminated"]).optional(),
      notes: z.string().max(1000).nullable().optional().transform(v => v ? sanitizeInput(v) : v),
    }).strict()).mutation(async ({ input, ctx }) => {
      const { id, ...updates } = input;
      await db.transaction(async (tx) => {
        const [employee] = await tx.select().from(schema.hrEmployees)
          .where(and(eq(schema.hrEmployees.id, id), eq(schema.hrEmployees.storeId, ctx.user.storeId)))
          .limit(1);
        if (!employee) throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود" });
        if (updates.departmentId !== undefined && updates.departmentId !== employee.departmentId) {
          await assertDepartmentInStore(tx, ctx.user.storeId, updates.departmentId);
        }
        await tx.update(schema.hrEmployees)
          .set({ ...updates, updatedAt: new Date() })
          .where(and(eq(schema.hrEmployees.id, id), eq(schema.hrEmployees.storeId, ctx.user.storeId)));

        // The HR profile is the source of truth for employment eligibility.
        // Preserve the link/history, but stop access as soon as employment is inactive.
        if (updates.status && updates.status !== "active") {
          await tx.update(schema.users).set({ isActive: false }).where(and(
            eq(schema.users.storeId, ctx.user.storeId),
            eq(schema.users.employeeId, id),
            eq(schema.users.role, "user"),
          ));
        }
      });
      if (updates.status && updates.status !== "active") {
        await clearPrincipalCache();
      }
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("hrEmployeesManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await db.transaction(async (tx) => {
        const [employee] = await tx.select().from(schema.hrEmployees)
          .where(and(eq(schema.hrEmployees.id, input.id), eq(schema.hrEmployees.storeId, ctx.user.storeId)))
          .limit(1);
        if (!employee) throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود" });

        await tx.update(schema.hrEmployees)
          .set({ isArchived: true, status: "terminated", updatedAt: new Date() })
          .where(and(eq(schema.hrEmployees.id, input.id), eq(schema.hrEmployees.storeId, ctx.user.storeId)));
        await tx.update(schema.users).set({ isActive: false }).where(and(
          eq(schema.users.storeId, ctx.user.storeId),
          eq(schema.users.employeeId, input.id),
          eq(schema.users.role, "user"),
        ));
      });
      await clearPrincipalCache();
      return { success: true };
    }),

    // Dashboard stats
    stats: protectedProcedure.use(requirePermission("hrEmployeesView")).query(async ({ ctx }) => {
      const storeId = ctx.user.storeId;
      const today = businessDate();
      // The attendance card is a projection of accepted biometric punches, never stale/manual data.
      await syncStoreAttendance(storeId, today, today);
      const attendanceSettings = await getAttendanceSettings(storeId);

      const [activeCount] = await db.select({ count: count() }).from(schema.hrEmployees)
        .where(and(eq(schema.hrEmployees.storeId, storeId), eq(schema.hrEmployees.status, "active"), eq(schema.hrEmployees.isArchived, false)));

      const [todayAttendance] = await db.select({ count: count() }).from(schema.hrAttendance)
        .where(and(
          eq(schema.hrAttendance.storeId, storeId),
          eq(schema.hrAttendance.date, today),
          eq(schema.hrAttendance.status, "present"),
          trackedProjectionCondition(attendanceSettings.trackingStartDate),
        ));

      const [pendingLeaves] = await db.select({ count: count() }).from(schema.hrLeaveApplications)
        .where(and(eq(schema.hrLeaveApplications.storeId, storeId), eq(schema.hrLeaveApplications.status, "pending")));

      const [pendingAdvances] = await db.select({ count: count() }).from(schema.hrAdvances)
        .where(and(eq(schema.hrAdvances.storeId, storeId), eq(schema.hrAdvances.status, "pending")));

      return {
        totalActive: activeCount.count,
        presentToday: todayAttendance.count,
        pendingLeaves: pendingLeaves.count,
        pendingAdvances: pendingAdvances.count,
      };
    }),

    performance: protectedProcedure.use(requirePermission("hrEmployeesView")).input(z.object({
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).optional()).query(async ({ input, ctx }) => {
      const today = businessDate();
      const dateFrom = input?.dateFrom || businessMonthStart(today);
      const dateTo = input?.dateTo || today;
      // Business-day bounds (Asia/Baghdad) for timestamp columns.
      const rangeStart = businessDayStartUtc(dateFrom);
      const rangeEnd = new Date(businessDayEndUtcExclusive(dateTo).getTime() - 1);
      const [employees, accounts, salesRows, attendanceRows, maintenanceRows, internalMaintenanceRows, cashRows, journalRows] = await Promise.all([
        db.select().from(schema.hrEmployees).where(and(eq(schema.hrEmployees.storeId, ctx.user.storeId), eq(schema.hrEmployees.isArchived, false))),
        db.select({ userId: schema.users.openId, employeeId: schema.users.employeeId }).from(schema.users).where(eq(schema.users.storeId, ctx.user.storeId)),
        db.select({ userId: schema.sales.userId, employeeId: schema.sales.performedByEmployeeId, total: schema.sales.totalPriceDinar }).from(schema.sales).where(and(eq(schema.sales.storeId, ctx.user.storeId), eq(schema.sales.status, "posted"), gte(schema.sales.saleDate, dateFrom), lte(schema.sales.saleDate, dateTo))),
        db.select({ employeeId: schema.hrAttendance.employeeId, status: schema.hrAttendance.status }).from(schema.hrAttendance).where(and(eq(schema.hrAttendance.storeId, ctx.user.storeId), gte(schema.hrAttendance.date, dateFrom), lte(schema.hrAttendance.date, dateTo))),
        db.select({ receivedByEmployeeId: schema.externalMaintenance.receivedByEmployeeId, startedByEmployeeId: schema.externalMaintenance.startedByEmployeeId, completedByEmployeeId: schema.externalMaintenance.completedByEmployeeId, deliveredByEmployeeId: schema.externalMaintenance.deliveredByEmployeeId, chargeAmount: schema.externalMaintenance.chargeAmount, receivedDate: schema.externalMaintenance.receivedDate, startedAt: schema.externalMaintenance.startedAt, completedDate: schema.externalMaintenance.completedDate, deliveredAt: schema.externalMaintenance.deliveredAt }).from(schema.externalMaintenance).where(eq(schema.externalMaintenance.storeId, ctx.user.storeId)),
        db.select({ createdByEmployeeId: schema.maintenance.createdByEmployeeId, completedByEmployeeId: schema.maintenance.completedByEmployeeId, maintenanceDate: schema.maintenance.maintenanceDate, completedAt: schema.maintenance.completedAt }).from(schema.maintenance).where(eq(schema.maintenance.storeId, ctx.user.storeId)),
        db.select({ employeeId: schema.cashRegisterTransactions.employeeId, direction: schema.cashRegisterTransactions.direction, amountIQD: schema.cashRegisterTransactions.amountIQD }).from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId, ctx.user.storeId), gte(schema.cashRegisterTransactions.createdAt, rangeStart), lte(schema.cashRegisterTransactions.createdAt, rangeEnd))),
        db.select({ employeeId: schema.journalEntries.employeeId }).from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId, ctx.user.storeId), gte(schema.journalEntries.createdAt, rangeStart), lte(schema.journalEntries.createdAt, rangeEnd))),
      ]);
      const employeeByUserId = new Map(accounts.filter((account) => account.employeeId).map((account) => [account.userId, account.employeeId!]));
      const salesByEmployee = new Map<string, { count: number; totalDinar: number }>();
      for (const sale of salesRows) {
        const employeeId = sale.employeeId || employeeByUserId.get(sale.userId);
        if (!employeeId) continue;
        const current = salesByEmployee.get(employeeId) || { count: 0, totalDinar: 0 };
        current.count += 1; current.totalDinar += Number(sale.total || 0); salesByEmployee.set(employeeId, current);
      }
      const maintenanceByEmployee = new Map<string, { received: number; inProgress: number; completed: number; delivered: number; chargeAmount: number }>();
      const recordMaintenance = (employeeId: string | null, type: "received" | "inProgress" | "completed" | "delivered", amount = 0) => {
        if (!employeeId) return;
        const current = maintenanceByEmployee.get(employeeId) || { received: 0, inProgress: 0, completed: 0, delivered: 0, chargeAmount: 0 };
        current[type] += 1;
        if (type === "delivered") current.chargeAmount += Number(amount || 0);
        maintenanceByEmployee.set(employeeId, current);
      };
      const dateKey = (value: Date | string | null) => value ? (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)) : null;
      for (const record of maintenanceRows) {
        if (dateKey(record.receivedDate) && dateKey(record.receivedDate)! >= dateFrom && dateKey(record.receivedDate)! <= dateTo) recordMaintenance(record.receivedByEmployeeId, "received");
        if (dateKey(record.startedAt) && dateKey(record.startedAt)! >= dateFrom && dateKey(record.startedAt)! <= dateTo) recordMaintenance(record.startedByEmployeeId, "inProgress");
        if (dateKey(record.completedDate) && dateKey(record.completedDate)! >= dateFrom && dateKey(record.completedDate)! <= dateTo) recordMaintenance(record.completedByEmployeeId, "completed");
        if (dateKey(record.deliveredAt) && dateKey(record.deliveredAt)! >= dateFrom && dateKey(record.deliveredAt)! <= dateTo) recordMaintenance(record.deliveredByEmployeeId, "delivered", record.chargeAmount || 0);
      }
      const internalMaintenanceByEmployee = new Map<string, { opened: number; completed: number }>();
      const recordInternalMaintenance = (employeeId: string | null, type: "opened" | "completed") => {
        if (!employeeId) return;
        const current = internalMaintenanceByEmployee.get(employeeId) || { opened: 0, completed: 0 };
        current[type] += 1;
        internalMaintenanceByEmployee.set(employeeId, current);
      };
      for (const record of internalMaintenanceRows) {
        if (dateKey(record.maintenanceDate) && dateKey(record.maintenanceDate)! >= dateFrom && dateKey(record.maintenanceDate)! <= dateTo) recordInternalMaintenance(record.createdByEmployeeId, "opened");
        if (dateKey(record.completedAt) && dateKey(record.completedAt)! >= dateFrom && dateKey(record.completedAt)! <= dateTo) recordInternalMaintenance(record.completedByEmployeeId, "completed");
      }
      const cashByEmployee = new Map<string, { transactions: number; cashInIQD: number; cashOutIQD: number }>();
      for (const row of cashRows) {
        if (!row.employeeId) continue;
        const current = cashByEmployee.get(row.employeeId) || { transactions: 0, cashInIQD: 0, cashOutIQD: 0 };
        current.transactions += 1;
        if (row.direction === "in") current.cashInIQD += Number(row.amountIQD || 0);
        else current.cashOutIQD += Number(row.amountIQD || 0);
        cashByEmployee.set(row.employeeId, current);
      }
      const journalByEmployee = new Map<string, number>();
      for (const row of journalRows) if (row.employeeId) journalByEmployee.set(row.employeeId, (journalByEmployee.get(row.employeeId) || 0) + 1);
      const attendanceByEmployee = new Map<string, { present: number; late: number; absent: number }>();
      for (const attendance of attendanceRows) {
        const current = attendanceByEmployee.get(attendance.employeeId) || { present: 0, late: 0, absent: 0 };
        if (attendance.status === "present") current.present += 1;
        else if (attendance.status === "late") current.late += 1;
        else if (attendance.status === "absent") current.absent += 1;
        attendanceByEmployee.set(attendance.employeeId, current);
      }
      return employees.map((employee) => ({
        employeeId: employee.id, employeeName: employee.name, jobTitle: employee.jobTitle || "غير محدد", departmentId: employee.departmentId,
        linkedAccount: accounts.some((account) => account.employeeId === employee.id),
        sales: salesByEmployee.get(employee.id) || { count: 0, totalDinar: 0 },
        maintenance: maintenanceByEmployee.get(employee.id) || { received: 0, inProgress: 0, completed: 0, delivered: 0, chargeAmount: 0 },
        internalMaintenance: internalMaintenanceByEmployee.get(employee.id) || { opened: 0, completed: 0 },
        cash: cashByEmployee.get(employee.id) || { transactions: 0, cashInIQD: 0, cashOutIQD: 0 },
        journal: { entries: journalByEmployee.get(employee.id) || 0 },
        attendance: attendanceByEmployee.get(employee.id) || { present: 0, late: 0, absent: 0 },
      })).sort((a, b) => (b.sales.totalDinar + b.maintenance.chargeAmount) - (a.sales.totalDinar + a.maintenance.chargeAmount));
    }),
  }),

  // ─── ATTENDANCE ────────────────────────────────────────────
  attendance: router({
    list: protectedProcedure.use(requirePermission("hrAttendanceView")).input(z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidAttendanceDate, "تاريخ الحضور غير صالح").optional(),
      employeeId: z.string().optional(),
      month: z.number().int().min(1).max(12).optional(),
      year: z.number().int().min(2020).max(2100).optional(),
    }).optional()).query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      const today = businessDate();
      // A month/year pair is a real calendar range; a partial pair completes from today.
      // Employee-only views intentionally default to one day instead of reading all history.
      const requestedYear = input?.year ?? Number(today.slice(0, 4));
      const requestedMonth = input?.month ?? Number(today.slice(5, 7));
      const hasMonthRange = input?.month !== undefined || input?.year !== undefined;
      const { startDate: monthStart, endDate: monthEnd } = monthBounds(requestedYear, requestedMonth);
      const from = hasMonthRange ? monthStart : (input?.date || today);
      const to = hasMonthRange ? monthEnd : (input?.date || today);
      // Every externally-triggered projection refresh is bounded by one day or one month.
      await syncStoreAttendance(storeId, from, to);
      const attendanceSettings = await getAttendanceSettings(storeId);

      const conditions: any[] = [
        eq(schema.hrAttendance.storeId, storeId),
        gte(schema.hrAttendance.date, from),
        lte(schema.hrAttendance.date, to),
      ];
      const tracked = trackedProjectionCondition(attendanceSettings.trackingStartDate);
      if (tracked) conditions.push(tracked);

      if (input?.employeeId) {
        conditions.push(eq(schema.hrAttendance.employeeId, input.employeeId));
      }

      const records = await db.select().from(schema.hrAttendance)
        .where(and(...conditions))
        .orderBy(desc(schema.hrAttendance.date));

      return serializeList(records);
    }),


    // Dashboard attendance overview (aggregate for all employees in current month)
    dashboardOverview: protectedProcedure.use(requirePermission("hrAttendanceView")).query(async ({ ctx }) => {
      const storeId = ctx.user.storeId;
      const today = businessDate();
      const { startDate, endDate } = monthBounds(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
      await syncStoreAttendance(storeId, startDate, today);
      const attendanceSettings = await getAttendanceSettings(storeId);

      const records = await db.select().from(schema.hrAttendance)
        .where(and(
          eq(schema.hrAttendance.storeId, storeId),
          gte(schema.hrAttendance.date, startDate),
          lte(schema.hrAttendance.date, endDate),
          trackedProjectionCondition(attendanceSettings.trackingStartDate),
        ));

      const summary = { present: 0, absent: 0, late: 0, halfDay: 0, holiday: 0, dayOff: 0 };
      for (const r of records) {
        if (r.status === "present") summary.present++;
        else if (r.status === "absent") summary.absent++;
        else if (r.status === "late") summary.late++;
        else if (r.status === "half_day") summary.halfDay++;
        else if (r.status === "holiday") summary.holiday++;
        else if (r.status === "day_off") summary.dayOff++;
      }
      return summary;
    }),

    // Monthly summary for an employee
    monthlySummary: protectedProcedure.use(requirePermission("hrAttendanceView")).input(z.object({
      employeeId: z.string(),
      month: z.number().int().min(1).max(12),
      year: z.number().int().min(2020).max(2100),
    })).query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      const { startDate, endDate } = monthBounds(input.year, input.month);
      await syncStoreAttendance(storeId, startDate, endDate);
      const attendanceSettings = await getAttendanceSettings(storeId);

      const records = await db.select().from(schema.hrAttendance)
        .where(and(
          eq(schema.hrAttendance.storeId, storeId),
          eq(schema.hrAttendance.employeeId, input.employeeId),
          gte(schema.hrAttendance.date, startDate),
          lte(schema.hrAttendance.date, endDate),
          trackedProjectionCondition(attendanceSettings.trackingStartDate),
        ))
        .orderBy(schema.hrAttendance.date);

      const summary = {
        present: 0, absent: 0, late: 0, halfDay: 0, holiday: 0, dayOff: 0,
        totalWorkingHours: 0, totalOvertimeHours: 0,
      };

      for (const r of records) {
        if (r.status === "present") summary.present++;
        else if (r.status === "absent") summary.absent++;
        else if (r.status === "late") summary.late++;
        else if (r.status === "half_day") summary.halfDay++;
        else if (r.status === "holiday") summary.holiday++;
        else if (r.status === "day_off") summary.dayOff++;
        if (r.workingHours) summary.totalWorkingHours += parseFloat(r.workingHours);
        if (r.overtimeHours) summary.totalOvertimeHours += parseFloat(r.overtimeHours);
      }

      return { records: serializeList(records), summary };
    }),
  }),

  // ─── LEAVE TYPES ───────────────────────────────────────────
  leaveTypes: router({
    list: protectedProcedure.use(requirePermission("hrLeavesView")).query(async ({ ctx }) => {
      const types = await db.select().from(schema.hrLeaveTypes)
        .where(and(eq(schema.hrLeaveTypes.storeId, ctx.user.storeId), eq(schema.hrLeaveTypes.isActive, true)))
        .orderBy(schema.hrLeaveTypes.sortOrder);
      return serializeList(types);
    }),

    create: protectedProcedure.use(requirePermission("hrLeavesManage")).input(z.object({
      name: z.string().min(1).max(100).transform(sanitizeInput),
      color: z.string().max(20).default("#3b82f6"),
      maxDaysPerYear: z.number().min(0).default(0),
      isPaid: z.boolean().default(true),
      requiresApproval: z.boolean().default(true),
    }).strict()).mutation(async ({ input, ctx }) => {
      const id = nanoid();
      await db.insert(schema.hrLeaveTypes).values({
        id,
        storeId: ctx.user.storeId,
        ...input,
      });
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("hrLeavesManage")).input(z.object({
      id: z.string(),
      name: z.string().min(1).max(100).transform(sanitizeInput).optional(),
      color: z.string().max(20).optional(),
      maxDaysPerYear: z.number().min(0).optional(),
      isPaid: z.boolean().optional(),
      requiresApproval: z.boolean().optional(),
      isActive: z.boolean().optional(),
    }).strict()).mutation(async ({ input, ctx }) => {
      const { id, ...updates } = input;
      await db.update(schema.hrLeaveTypes)
        .set(updates)
        .where(and(eq(schema.hrLeaveTypes.id, id), eq(schema.hrLeaveTypes.storeId, ctx.user.storeId)));
      return { success: true };
    }),
  }),

  // ─── LEAVE APPLICATIONS ────────────────────────────────────
  leaves: router({
    list: protectedProcedure.use(requirePermission("hrLeavesView")).input(z.object({
      status: z.enum(["pending", "approved", "rejected", "cancelled", "all"]).default("all").optional(),
      employeeId: z.string().optional(),
    }).optional()).query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      let conditions: any[] = [eq(schema.hrLeaveApplications.storeId, storeId)];

      if (input?.status && input.status !== "all") {
        conditions.push(eq(schema.hrLeaveApplications.status, input.status));
      }
      if (input?.employeeId) {
        conditions.push(eq(schema.hrLeaveApplications.employeeId, input.employeeId));
      }

      const leaves = await db.select().from(schema.hrLeaveApplications)
        .where(and(...conditions))
        .orderBy(desc(schema.hrLeaveApplications.createdAt));

      return serializeList(leaves);
    }),

    get: protectedProcedure.use(requirePermission("hrLeavesView")).input(entityIdInput).query(async ({ input, ctx }) => {
      const [leave] = await db.select().from(schema.hrLeaveApplications)
        .where(and(eq(schema.hrLeaveApplications.id, input.id), eq(schema.hrLeaveApplications.storeId, ctx.user.storeId)))
        .limit(1);
      if (!leave) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الإجازة غير موجود في متجرك" });
      const [leaveType] = await db.select({ name: schema.hrLeaveTypes.name }).from(schema.hrLeaveTypes)
        .where(and(eq(schema.hrLeaveTypes.id, leave.leaveTypeId), eq(schema.hrLeaveTypes.storeId, ctx.user.storeId)))
        .limit(1);
      return {
        id: leave.id,
        employeeId: leave.employeeId,
        employeeName: await employeeNameInStore(ctx.user.storeId, leave.employeeId),
        leaveTypeName: leaveType?.name ?? null,
        startDate: leave.startDate,
        endDate: leave.endDate,
        totalDays: leave.totalDays,
        status: leave.status,
        reason: leave.reason ?? null,
        approverComment: leave.approverComment ?? null,
      };
    }),

    create: protectedProcedure.use(requirePermission("hrLeavesManage")).input(z.object({
      employeeId: z.string(),
      leaveTypeId: z.string(),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      // Accepted for older clients but never trusted: the server counts the days.
      totalDays: z.number().optional(),
      reason: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
    }).strict()).mutation(async ({ input, ctx }) => {
      const totalDays = inclusiveLeaveDays(input.startDate, input.endDate);
      if (totalDays === null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "تواريخ الإجازة غير صالحة: يجب أن يكون تاريخ النهاية بعد البداية أو مساوياً له" });
      }
      if (totalDays > 365) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "مدة الإجازة لا يمكن أن تتجاوز 365 يوماً" });
      }
      const [employee] = await db.select({ id: schema.hrEmployees.id }).from(schema.hrEmployees)
        .where(and(
          eq(schema.hrEmployees.id, input.employeeId),
          eq(schema.hrEmployees.storeId, ctx.user.storeId),
          eq(schema.hrEmployees.status, "active"),
          eq(schema.hrEmployees.isArchived, false),
        ))
        .limit(1);
      if (!employee) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "الموظف غير نشط أو لا ينتمي إلى المتجر" });
      }

      const [leaveType] = await db.select({ id: schema.hrLeaveTypes.id }).from(schema.hrLeaveTypes)
        .where(and(
          eq(schema.hrLeaveTypes.id, input.leaveTypeId),
          eq(schema.hrLeaveTypes.storeId, ctx.user.storeId),
          eq(schema.hrLeaveTypes.isActive, true),
        ))
        .limit(1);
      if (!leaveType) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "نوع الإجازة غير نشط أو لا ينتمي إلى المتجر" });
      }

      const id = nanoid();
      return db.transaction(async (tx) => {
        // Lock the employee row so two simultaneous requests cannot both pass the overlap check.
        await tx.select({ id: schema.hrEmployees.id }).from(schema.hrEmployees)
          .where(and(eq(schema.hrEmployees.id, input.employeeId), eq(schema.hrEmployees.storeId, ctx.user.storeId)))
          .limit(1)
          .for("update");
        const existing = await tx.select({
          startDate: schema.hrLeaveApplications.startDate,
          endDate: schema.hrLeaveApplications.endDate,
        }).from(schema.hrLeaveApplications)
          .where(and(
            eq(schema.hrLeaveApplications.storeId, ctx.user.storeId),
            eq(schema.hrLeaveApplications.employeeId, input.employeeId),
            inArray(schema.hrLeaveApplications.status, ["pending", "approved"]),
          ));
        if (existing.some(other => leaveRangesOverlap(input, other))) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "يوجد طلب إجازة معلق أو معتمد لهذا الموظف يتداخل مع هذه التواريخ" });
        }
        await tx.insert(schema.hrLeaveApplications).values({
          id,
          storeId: ctx.user.storeId,
          employeeId: input.employeeId,
          leaveTypeId: input.leaveTypeId,
          startDate: input.startDate,
          endDate: input.endDate,
          totalDays,
          reason: input.reason || null,
          status: "pending",
        });
        return { id };
      });
    }),

    approve: protectedProcedure.use(requirePermission("hrLeavesManage")).input(z.object({
      id: z.string(),
      comment: z.string().max(500).optional(),
    })).mutation(async ({ input, ctx }) => {
      const leave = await db.transaction(async (tx) => {
        const [leave] = await tx.select().from(schema.hrLeaveApplications)
          .where(and(
            eq(schema.hrLeaveApplications.id, input.id),
            eq(schema.hrLeaveApplications.storeId, ctx.user.storeId),
          ))
          .limit(1)
          .for("update");
        if (!leave) throw new TRPCError({ code: "NOT_FOUND" });
        if (leave.status !== "pending") throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن الموافقة على طلب غير معلق" });

        const [employee] = await tx.select({ id: schema.hrEmployees.id }).from(schema.hrEmployees)
          .where(and(
            eq(schema.hrEmployees.id, leave.employeeId),
            eq(schema.hrEmployees.storeId, ctx.user.storeId),
            eq(schema.hrEmployees.status, "active"),
            eq(schema.hrEmployees.isArchived, false),
          ))
          .limit(1);
        const [leaveType] = await tx.select({ id: schema.hrLeaveTypes.id }).from(schema.hrLeaveTypes)
          .where(and(
            eq(schema.hrLeaveTypes.id, leave.leaveTypeId),
            eq(schema.hrLeaveTypes.storeId, ctx.user.storeId),
            eq(schema.hrLeaveTypes.isActive, true),
          ))
          .limit(1);
        if (!employee || !leaveType) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "الموظف أو نوع الإجازة غير متاح في المتجر" });
        }

        const approvedAt = new Date();
        await tx.update(schema.hrLeaveApplications).set({
          status: "approved",
          approvedBy: ctx.user.userId,
          approverComment: input.comment || null,
          approvedAt,
          updatedAt: approvedAt,
        }).where(and(
          eq(schema.hrLeaveApplications.id, input.id),
          eq(schema.hrLeaveApplications.storeId, ctx.user.storeId),
          eq(schema.hrLeaveApplications.status, "pending"),
        ));

        // Lock the tenant-scoped entitlement before calculating and applying its usage.
        const year = parseInt(leave.startDate.split("-")[0]);
        const [balance] = await tx.select().from(schema.hrLeaveBalances)
          .where(and(
            eq(schema.hrLeaveBalances.storeId, ctx.user.storeId),
            eq(schema.hrLeaveBalances.employeeId, leave.employeeId),
            eq(schema.hrLeaveBalances.leaveTypeId, leave.leaveTypeId),
            eq(schema.hrLeaveBalances.year, year),
          ))
          .limit(1)
          .for("update");
        if (balance) {
          await tx.update(schema.hrLeaveBalances).set({
            used: balance.used + leave.totalDays,
            updatedAt: approvedAt,
          }).where(and(
            eq(schema.hrLeaveBalances.id, balance.id),
            eq(schema.hrLeaveBalances.storeId, ctx.user.storeId),
            eq(schema.hrLeaveBalances.employeeId, leave.employeeId),
            eq(schema.hrLeaveBalances.leaveTypeId, leave.leaveTypeId),
            eq(schema.hrLeaveBalances.year, year),
          ));
        }
        return leave;
      });

      // Notify only after the leave state and entitlement have committed together.
      await createHRNotification({
        storeId: ctx.user.storeId,
        recipientId: leave.employeeId,
        type: "leave_approved",
        title: "تمت الموافقة على طلب الإجازة",
        message: `تمت الموافقة على طلب إجازتك من ${leave.startDate} إلى ${leave.endDate}${input.comment ? " - " + input.comment : ""}`,
        relatedEntityId: input.id,
      });

      return { success: true };
    }),

    reject: protectedProcedure.use(requirePermission("hrLeavesManage")).input(z.object({
      id: z.string(),
      comment: z.string().max(500).optional(),
    })).mutation(async ({ input, ctx }) => {
      await db.transaction(async (tx) => {
        const [leave] = await tx.select().from(schema.hrLeaveApplications)
          .where(and(eq(schema.hrLeaveApplications.id, input.id), eq(schema.hrLeaveApplications.storeId, ctx.user.storeId)))
          .limit(1)
          .for("update");
        if (!leave) throw new TRPCError({ code: "NOT_FOUND", message: "طلب الإجازة غير موجود في متجرك" });
        if (leave.status !== "pending" && leave.status !== "approved") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن رفض طلب إجازة حالته نهائية" });
        }
        const wasApproved = leave.status === "approved";
        if (wasApproved) {
          // An approved leave may already have shaped a locked payroll; do not rewrite that history.
          const payrolls = await tx.select({ id: schema.hrPayroll.id, month: schema.hrPayroll.month, year: schema.hrPayroll.year, status: schema.hrPayroll.status })
            .from(schema.hrPayroll)
            .where(and(
              eq(schema.hrPayroll.storeId, ctx.user.storeId),
              eq(schema.hrPayroll.employeeId, leave.employeeId),
              inArray(schema.hrPayroll.status, ["confirmed", "paid"]),
            ));
          const firstMonth = leave.startDate.slice(0, 7);
          const lastMonth = leave.endDate.slice(0, 7);
          const locked = payrolls.some(row => {
            const key = `${row.year}-${String(row.month).padStart(2, "0")}`;
            return key >= firstMonth && key <= lastMonth;
          });
          if (locked) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن رفض إجازة معتمدة تقع ضمن كشف راتب معتمد أو مصروف" });
          }
        }
        const rejectedAt = new Date();
        const result = await tx.update(schema.hrLeaveApplications).set({
          status: "rejected",
          approvedBy: ctx.user.userId,
          approverComment: input.comment || null,
          rejectedAt,
          updatedAt: rejectedAt,
        }).where(and(
          eq(schema.hrLeaveApplications.id, input.id),
          eq(schema.hrLeaveApplications.storeId, ctx.user.storeId),
          eq(schema.hrLeaveApplications.status, leave.status),
        ));
        if (result && "affectedRows" in result && result.affectedRows !== 1) {
          throw new TRPCError({ code: "CONFLICT", message: "تغيرت حالة الطلب؛ أعد تحميل الصفحة." });
        }
        if (wasApproved) {
          // Give back exactly what approval consumed, in the same transaction.
          const year = parseInt(leave.startDate.split("-")[0]);
          const [balance] = await tx.select().from(schema.hrLeaveBalances)
            .where(and(
              eq(schema.hrLeaveBalances.storeId, ctx.user.storeId),
              eq(schema.hrLeaveBalances.employeeId, leave.employeeId),
              eq(schema.hrLeaveBalances.leaveTypeId, leave.leaveTypeId),
              eq(schema.hrLeaveBalances.year, year),
            ))
            .limit(1)
            .for("update");
          if (balance) {
            await tx.update(schema.hrLeaveBalances).set({
              used: Math.max(0, balance.used - leave.totalDays),
              updatedAt: rejectedAt,
            }).where(and(
              eq(schema.hrLeaveBalances.id, balance.id),
              eq(schema.hrLeaveBalances.storeId, ctx.user.storeId),
            ));
          }
        }
      });
      // Send rejection notification
      const [rejLeave] = await db.select().from(schema.hrLeaveApplications)
        .where(and(
          eq(schema.hrLeaveApplications.id, input.id),
          eq(schema.hrLeaveApplications.storeId, ctx.user.storeId),
        ));
      if (rejLeave) {
        await createHRNotification({
          storeId: ctx.user.storeId,
          recipientId: rejLeave.employeeId,
          type: "leave_rejected",
          title: "تم رفض طلب الإجازة",
          message: `تم رفض طلب إجازتك${input.comment ? " - السبب: " + input.comment : ""}`,
          relatedEntityId: input.id,
        });
      }
      return { success: true };
    }),
  }),

  // ─── ADVANCES (سلف) ────────────────────────────────────────
  advances: router({
    list: protectedProcedure.use(requirePermission("hrAdvancesView")).input(z.object({
      status: z.enum(["pending", "approved", "rejected", "deducted", "all"]).default("all").optional(),
      employeeId: z.string().optional(),
    }).optional()).query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      let conditions: any[] = [eq(schema.hrAdvances.storeId, storeId)];

      if (input?.status && input.status !== "all") {
        conditions.push(eq(schema.hrAdvances.status, input.status));
      }
      if (input?.employeeId) {
        conditions.push(eq(schema.hrAdvances.employeeId, input.employeeId));
      }

      const advances = await db.select().from(schema.hrAdvances)
        .where(and(...conditions))
        .orderBy(desc(schema.hrAdvances.createdAt));
      const funding = advances.length ? await db.select().from(hrAdvanceFunding)
        .where(and(eq(hrAdvanceFunding.storeId, storeId), inArray(hrAdvanceFunding.advanceId, advances.map(a => a.id)))) : [];
      const byAdvance = new Map(funding.map(f => [f.advanceId, f]));
      return advances.map(advance => serializeDates({ ...advance, funding: byAdvance.has(advance.id) ? serializeDates(byAdvance.get(advance.id)!) : null }));
    }),

    // Read-only detail for the notification dialog. Store-scoped and gated by
    // the same view permission as the advances list.
    get: protectedProcedure.use(requirePermission("hrAdvancesView")).input(entityIdInput).query(async ({ input, ctx }) => {
      const [advance] = await db.select().from(schema.hrAdvances)
        .where(and(eq(schema.hrAdvances.id, input.id), eq(schema.hrAdvances.storeId, ctx.user.storeId)))
        .limit(1);
      if (!advance) throw new TRPCError({ code: "NOT_FOUND", message: "السلفة غير موجودة في متجرك" });
      const installments = await db.select().from(schema.hrAdvanceInstallments)
        .where(eq(schema.hrAdvanceInstallments.advanceId, advance.id))
        .orderBy(schema.hrAdvanceInstallments.installmentNumber);
      return {
        id: advance.id,
        employeeId: advance.employeeId,
        employeeName: await employeeNameInStore(ctx.user.storeId, advance.employeeId),
        amount: advance.amount,
        currency: advance.currency,
        status: advance.status,
        requestDate: advance.requestDate,
        reason: advance.reason ?? null,
        numberOfInstallments: advance.numberOfInstallments,
        monthlyInstallment: advance.monthlyInstallment,
        totalPaid: advance.totalPaid,
        remainingAmount: advance.remainingAmount,
        installments: installments.map((row) => ({
          id: row.id,
          installmentNumber: row.installmentNumber,
          amount: row.amount,
          dueDate: row.dueDate,
          isPaid: Boolean(row.isPaid),
          paidDate: row.paidDate ?? null,
        })),
      };
    }),

    create: protectedProcedure.use(requirePermission("hrAdvancesManage")).input(z.object({
      requestId: operationRequestId.optional(),
      employeeId: z.string(),
      amount: hrWholeAmount(1),
      currency: z.enum(["IQD", "USD"]).default("IQD"),
      requestDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
      reason: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
      numberOfInstallments: z.number().int().min(1).max(24).default(1),
    })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withOperation(tx, ctx.user, "hr.advances.create", input, async () => {
      await lockPayrollFinalizationStore(tx, ctx.user.storeId);
      const [employee] = await tx.select({ id: schema.hrEmployees.id }).from(schema.hrEmployees)
        .where(and(
          eq(schema.hrEmployees.id, input.employeeId),
          eq(schema.hrEmployees.storeId, ctx.user.storeId),
          eq(schema.hrEmployees.status, "active"),
          eq(schema.hrEmployees.isArchived, false),
        ))
        .limit(1);
      if (!employee) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "الموظف غير نشط أو لا ينتمي إلى المتجر" });
      }

      const installmentAmounts = splitAdvanceInstallments(input.amount, input.numberOfInstallments);
      if (!installmentAmounts) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "عدد الأقساط أكبر من مبلغ السلفة؛ قلّل عدد الأقساط" });
      }
      const id = nanoid();
      const monthlyInstallment = installmentAmounts[0];
      await tx.insert(schema.hrAdvances).values({
        id,
        storeId: ctx.user.storeId,
        employeeId: input.employeeId,
        amount: input.amount,
        currency: input.currency,
        requestDate: input.requestDate,
        reason: input.reason || null,
        status: "pending",
        numberOfInstallments: input.numberOfInstallments,
        monthlyInstallment,
        // The principal is outstanding from the start; payroll and repayments reduce it.
        totalPaid: 0,
        remainingAmount: input.amount,
      });
      // Generate installment records if more than 1
      if (input.numberOfInstallments > 1) {
        const installments = [];
        for (let i = 0; i < input.numberOfInstallments; i++) {
          const dueDate = addCalendarMonthsClamped(input.requestDate, i + 1);
          if (!dueDate) throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ الطلب غير صالح" });
          installments.push({
            id: nanoid(),
            advanceId: id,
            installmentNumber: i + 1,
            amount: installmentAmounts[i],
            dueDate,
            isPaid: false,
          });
        }
        await tx.insert(schema.hrAdvanceInstallments).values(installments);
      }
      return { id };
    }))),

    approve: protectedProcedure.use(requirePermission("hrAdvancesManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await transitionPendingAdvance(ctx.user.storeId, input.id, {
        status: "approved",
        approvedBy: ctx.user.userId,
        approvedAt: new Date(),
        updatedAt: new Date(),
      }, "اعتماد");
      // Send approval notification
      const [approvedAdv] = await db.select().from(schema.hrAdvances)
        .where(and(
          eq(schema.hrAdvances.id, input.id),
          eq(schema.hrAdvances.storeId, ctx.user.storeId),
        ));
      if (approvedAdv) {
        await createHRNotification({
          storeId: ctx.user.storeId,
          recipientId: approvedAdv.employeeId,
          type: "advance_approved",
          title: "تمت الموافقة على طلب السلفة",
          message: `تمت الموافقة على سلفتك بمبلغ ${approvedAdv.amount.toLocaleString()} ${approvedAdv.currency}`,
          relatedEntityId: input.id,
        });
      }
      return { success: true };
    }),

    disburse: protectedProcedure.use(requirePermission("hrAdvancesManage"))
      .use(requirePermission("accountingManage")).input(z.object({
        requestId: operationRequestId.optional(), id: z.string().min(1).max(64),
        paymentMethod: z.enum(["cash", "bank_transfer"]),
        reference: z.string().trim().min(3).max(500).transform(sanitizeInput),
      }).strict()).mutation(({ input, ctx }) => db.transaction(tx => withOperation(tx, ctx.user, "hr.advances.disburse", input, async () => {
        await lockPayrollFinalizationStore(tx, ctx.user.storeId);
        return fundAdvance(tx, ctx.user, input, false);
      }))),

    documentOpening: protectedProcedure.use(requirePermission("hrAdvancesManage"))
      .use(requirePermission("accountingManage")).input(z.object({
        requestId: operationRequestId.optional(), id: z.string().min(1).max(64),
        reference: z.string().trim().min(10).max(500).transform(sanitizeInput),
        effectiveDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
      }).strict()).mutation(({ input, ctx }) => db.transaction(tx => withOperation(tx, ctx.user, "hr.advances.documentOpening", input, async () => {
        await lockPayrollFinalizationStore(tx, ctx.user.storeId);
        return fundAdvance(tx, ctx.user, input, true);
      }))),

    voidDisbursement: protectedProcedure.use(requirePermission("hrAdvancesManage"))
      .use(requirePermission("accountingManage")).input(z.object({
        requestId: operationRequestId.optional(), id: z.string().min(1).max(64),
        reason: z.string().trim().min(3).max(500).transform(sanitizeInput),
      }).strict()).mutation(({ input, ctx }) => db.transaction(tx => withOperation(tx, ctx.user, "hr.advances.voidDisbursement", input, async () => {
        await lockPayrollFinalizationStore(tx, ctx.user.storeId);
        return reverseAdvanceFunding(tx, ctx.user, input);
      }))),

    reject: protectedProcedure.use(requirePermission("hrAdvancesManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await transitionPendingAdvance(ctx.user.storeId, input.id, {
        status: "rejected",
        updatedAt: new Date(),
      }, "رفض");
      // Send rejection notification
      const [rejAdv] = await db.select().from(schema.hrAdvances)
        .where(and(
          eq(schema.hrAdvances.id, input.id),
          eq(schema.hrAdvances.storeId, ctx.user.storeId),
        ));
      if (rejAdv) {
        await createHRNotification({
          storeId: ctx.user.storeId,
          recipientId: rejAdv.employeeId,
          type: "advance_rejected",
          title: "تم رفض طلب السلفة",
          message: `تم رفض طلب سلفتك بمبلغ ${rejAdv.amount.toLocaleString()} ${rejAdv.currency}`,
          relatedEntityId: input.id,
        });
      }
      return { success: true };
    }),
  }),

  // ─── PAYROLL ───────────────────────────────────────────────
  payroll: router({
    /** Both permissions are required; attendance-only viewers must never see salaries. */
    attendanceReport: protectedProcedure
      .use(requirePermission("hrPayrollView"))
      .use(requirePermission("hrAttendanceView"))
      .input(hrPayrollAttendanceReportInputSchema)
      .query(({ ctx, input }) => buildHrPayrollAttendanceReport(ctx.user.storeId, input)),
    list: protectedProcedure.use(requirePermission("hrPayrollView")).input(z.object({
      month: z.number().int().min(1).max(12),
      year: z.number().int().min(2020).max(2100),
      status: z.enum(["draft", "confirmed", "paid", "all"]).default("all").optional(),
    })).query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      let conditions: any[] = [
        eq(schema.hrPayroll.storeId, storeId),
        eq(schema.hrPayroll.month, input.month),
        eq(schema.hrPayroll.year, input.year),
      ];
      if (input.status && input.status !== "all") {
        conditions.push(eq(schema.hrPayroll.status, input.status));
      }

      const payrolls = await db.select().from(schema.hrPayroll)
        .where(and(...conditions))
        .orderBy(schema.hrPayroll.employeeId);

      return serializeList(payrolls);
    }),

        // Generate payroll for all active employees for a given month
    // AUTOMATIC ENGINE: integrates shifts, attendance, holidays, rewards/penalties, installments
    generate: protectedProcedure.use(requirePermission("hrPayrollManage")).input(z.object({
      month: z.number().int().min(1).max(12),
      year: z.number().int().min(2020).max(2100),
      requestId: operationRequestId.optional(),
      // Historical/manual drafts cannot be safely inferred. The UI must make
      // this manager-confirmed choice explicit before automatic amounts reset.
      refreshPolicy: z.enum(["preserve_manual", "recalculate_drafts"]).default("preserve_manual"),
    }).strict()).mutation(async ({ input, ctx }) => {
      return db.transaction(async (tx) => withOperation(tx, ctx.user, "hr.payroll.generate", input, async () => {
        const storeId = ctx.user.storeId;
        const { startDate, endDate } = monthBounds(input.year, input.month);
        const today = businessDate();
        const payrollThrough = endDate < today ? endDate : today;

        // Use the stable tenant row as a migration-free serialization point.
        // A second generator waits here, then re-reads locked period rows below.
        const [store] = await tx.select({ id: schema.stores.id }).from(schema.stores)
          .where(eq(schema.stores.id, storeId))
          .for("update");
        if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "المتجر غير موجود" });
        // The policy is scoped by this tenant and read under the same serialization
        // boundary as payroll. Absence preserves every existing rate=0 default.
        const storePayrollPolicy = await getStoreAttendancePayrollPolicy(storeId, tx);

        // The checkout-correction transaction takes this same lock before it inserts an
        // overlay. Refresh only after that ordering boundary; an older refresh may still
        // overwrite the disposable projection later, so the calculation below uses its
        // own source-derived range rather than trusting this projection.
        await syncPayrollAttendance(storeId, input.year, input.month);

        const activeEmployees = await tx.select().from(schema.hrEmployees)
          .where(and(
            eq(schema.hrEmployees.storeId, storeId),
            eq(schema.hrEmployees.status, "active"),
            eq(schema.hrEmployees.isArchived, false),
          ))
          .for("update");
        const existingPayrolls = (await tx.select().from(schema.hrPayroll)
          .where(and(
            eq(schema.hrPayroll.storeId, storeId),
            eq(schema.hrPayroll.month, input.month),
            eq(schema.hrPayroll.year, input.year),
          ))
          .for("update"))
          // `employeeId` is non-null in the schema. The guard is harmless in
          // production and keeps malformed legacy/mock rows from being treated
          // as a payroll record during the duplicate fail-closed check.
          .filter((payroll) => typeof payroll.employeeId === "string");
        const existingByEmployee = new Map<string, typeof existingPayrolls[number]>();
        const duplicateEmployeeIds = new Set<string>();
        for (const payroll of existingPayrolls) {
          if (existingByEmployee.has(payroll.employeeId)) duplicateEmployeeIds.add(payroll.employeeId);
          else existingByEmployee.set(payroll.employeeId, payroll);
        }
        if (duplicateEmployeeIds.size > 0) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "تعذر تحديث كشف الرواتب: توجد مسودات مكررة لموظف في هذا الشهر. راجع السجلات قبل المتابعة.",
          });
        }
        if (activeEmployees.length === 0 && existingPayrolls.length === 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "لا يوجد موظفين نشطين" });
        }

        const activeEmployeeById = new Map(activeEmployees.map((employee) => [employee.id, employee]));
        const lockedPayrolls = existingPayrolls.filter((payroll) => payroll.status !== "draft");
        const inactiveDrafts = existingPayrolls.filter((payroll) =>
          payroll.status === "draft" && !activeEmployeeById.has(payroll.employeeId),
        );
        // Missing/invalid snapshots are legacy drafts. A valid snapshot whose
        // editable financial values no longer match is a manager-adjusted
        // draft. Neither is silently overwritten by the default policy.
        const legacyReviewDrafts = existingPayrolls.filter((payroll) =>
          payroll.status === "draft"
          && activeEmployeeById.has(payroll.employeeId)
          && !readAutomaticPayrollBaseline(payroll.calculationSnapshot),
        );
        const manualReviewDrafts = existingPayrolls.filter((payroll) =>
          payroll.status === "draft"
          && activeEmployeeById.has(payroll.employeeId)
          && !!readAutomaticPayrollBaseline(payroll.calculationSnapshot)
          && !isUnchangedAutomaticPayrollDraft(payroll),
        );
        const reviewDraftIds = new Set([...legacyReviewDrafts, ...manualReviewDrafts].map((payroll) => payroll.id));
        const isExplicitRecalculation = input.refreshPolicy === "recalculate_drafts";
        const explicitRecalculationIds = isExplicitRecalculation ? reviewDraftIds : new Set<string>();

        const calculationEmployees = activeEmployees.filter((employee) => {
          const existing = existingByEmployee.get(employee.id);
          if (!existing) return true;
          if (existing.status !== "draft") return false;
          return !reviewDraftIds.has(existing.id) || explicitRecalculationIds.has(existing.id);
        });
        const calculationEmployeeIds = new Set(calculationEmployees.map((employee) => employee.id));
        for (const employee of calculationEmployees) {
          const payroll = existingByEmployee.get(employee.id);
          // Never re-label stored financial components into a changed employee
          // currency. This guard applies to ordinary automatic refreshes too.
          if (payroll && payroll.currency !== employee.salaryCurrency) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "لا يمكن تحديث المسودة لأن عملة الموظف الحالية لا تطابق عملة الكشف المحفوظ. راجع العملة أولاً دون تغيير السلفة.",
            });
          }
        }
        const employeeById = new Map(calculationEmployees.map((employee) => [employee.id, employee]));
        const employeeCurrency = new Map(calculationEmployees.map((employee) => [employee.id, employee.salaryCurrency]));
        const assertPayrollCurrency = (employeeId: string, sourceCurrency: string | null | undefined, sourceLabel: string) => {
          const payrollCurrency = employeeCurrency.get(employeeId);
          // Locked, inactive, and out-of-period records are intentionally not
          // recalculated or re-linked by this request.
          if (!payrollCurrency) return;
          const normalizedSource = sourceCurrency || "IQD";
          if (normalizedSource !== payrollCurrency) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `لا يمكن إدراج ${sourceLabel} بعملة ${normalizedSource} ضمن راتب بعملة ${payrollCurrency} دون تحويل موثق`,
            });
          }
        };

        const shifts = await tx.select().from(schema.hrShifts)
          .where(eq(schema.hrShifts.storeId, storeId));
        const shiftsMap = new Map(shifts.map((shift) => [shift.id, shift]));
        const shiftIds = shifts.map((shift) => shift.id);
        const shiftDays = shiftIds.length > 0 ? await tx.select().from(schema.hrShiftDays)
          .where(inArray(schema.hrShiftDays.shiftId, shiftIds)) : [];
        const shiftDaysMap = new Map<string, typeof shiftDays>();
        for (const shiftDay of shiftDays) {
          const entries = shiftDaysMap.get(shiftDay.shiftId) || [];
          entries.push(shiftDay);
          shiftDaysMap.set(shiftDay.shiftId, entries);
        }

        const monthStr = String(input.month).padStart(2, "0");
        const holidays = await tx.select().from(schema.hrHolidays)
          .where(eq(schema.hrHolidays.storeId, storeId));
        const holidayDates = new Set<string>();
        for (const holiday of holidays) {
          if (holiday.isRecurring && holiday.recurringMonthDay) {
            if (holiday.recurringMonthDay.startsWith(monthStr.slice(0, 2) + "-") || holiday.recurringMonthDay.startsWith(monthStr + "-")) {
              holidayDates.add(`${input.year}-${holiday.recurringMonthDay}`);
            }
          }
          if (holiday.date >= startDate && holiday.date <= endDate) holidayDates.add(holiday.date);
        }

        const attendanceSettings = await getAttendanceSettings(storeId);
        // Before smart attendance started, historical rows remain the payroll input.
        // Once it started, use computeEmployeeRange below instead of the mutable
        // hr_attendance projection (which a pre-correction sync can stale-write).
        const attendanceRecords = await tx.select().from(schema.hrAttendance)
          .where(and(
            eq(schema.hrAttendance.storeId, storeId),
            gte(schema.hrAttendance.date, startDate),
            lte(schema.hrAttendance.date, endDate),
            attendanceSettings.trackingStartDate
              ? lt(schema.hrAttendance.date, attendanceSettings.trackingStartDate)
              : undefined,
          ));
        const absencesByEmployee = new Map<string, number>();
        const lateCountByEmployee = new Map<string, number>();
        const lateMinutesByEmployee = new Map<string, number>();
        const earlyLeaveMinutesByEmployee = new Map<string, number>();
        const overtimePayByEmployee = new Map<string, number>();
        const bump = (values: Map<string, number>, employeeId: string, amount: number) =>
          values.set(employeeId, (values.get(employeeId) || 0) + amount);
        const applyAttendance = (record: {
          employeeId: string;
          date: string;
          status: string;
          lateMinutes?: number | null;
          earlyLeaveMinutes?: number | null;
          overtimeHours?: string | null;
          overtimePolicyDate?: string;
        }) => {
          if (!calculationEmployeeIds.has(record.employeeId)) return;
          // Official holidays waive attendance deductions, not completed-work
          // overtime supplied by the engine (or pre-tracking historical rows).
          if (!holidayDates.has(record.date)) {
            if (record.status === "absent") bump(absencesByEmployee, record.employeeId, 1);
            if (record.status === "half_day") bump(absencesByEmployee, record.employeeId, 0.5);
            if (record.status === "late") {
              bump(lateCountByEmployee, record.employeeId, 1);
              const minutes = record.lateMinutes ?? null;
              bump(lateMinutesByEmployee, record.employeeId, minutes !== null && minutes >= 0 ? minutes : 30);
            }
            if (record.status !== "absent" && (record.earlyLeaveMinutes ?? 0) > 0) {
              bump(earlyLeaveMinutesByEmployee, record.employeeId, record.earlyLeaveMinutes ?? 0);
            }
          }
          if (record.overtimeHours) {
            const overtimeHours = parseFloat(record.overtimeHours);
            if (Number.isFinite(overtimeHours) && overtimeHours > 0) {
              const employee = employeeById.get(record.employeeId);
              const shift = employee?.shiftId ? shiftsMap.get(employee.shiftId) : null;
              const weekdayHours = shift
                ? Number(shiftDaysMap.get(shift.id)?.find((day) => day.dayOfWeek === weekdayOf(record.date))?.customOfficialHours)
                : Number.NaN;
              const baseHours = shift ? Number(shift.officialHours) : 8;
              const officialHours = Number.isFinite(weekdayHours) && weekdayHours > 0
                ? weekdayHours
                : Number.isFinite(baseHours) && baseHours > 0 ? baseHours : 8;
              const overtimePay = payrollOvertimePay({
                date: record.overtimePolicyDate ?? record.date,
                overtimeHours,
                baseSalary: employee?.baseSalary ?? 0,
                pricePerHour: shift?.overtimePricePerHour ?? 0,
                officialHours,
                policy: storePayrollPolicy,
              });
              bump(overtimePayByEmployee, record.employeeId, overtimePay);
            }
          }
        };
        for (const record of attendanceRecords) {
          applyAttendance(record);
        }

        const unpaidLeaveDaysByEmployee = new Map<string, number>();
        const attendanceRangeByEmployee = new Map<string, Awaited<ReturnType<typeof computeEmployeeRange>>>();
        const legacyAttendanceEmployeeIds = new Set(attendanceRecords.map(record => record.employeeId));
        if (attendanceSettings.trackingStartDate && startDate <= payrollThrough) {
          // DBP-09: bounded fan-out (each range reads punches/corrections) while the store lock is held.
          const computedRanges = await mapWithConcurrency(calculationEmployees, PAYROLL_RANGE_CONCURRENCY, async (employee) => ({
            employeeId: employee.id,
            range: await computeEmployeeRange({
              storeId,
              employee,
              settings: attendanceSettings,
              from: startDate,
              to: payrollThrough,
              storePayrollPolicy,
            }),
          }));
          for (const { employeeId, range } of computedRanges) {
            attendanceRangeByEmployee.set(employeeId, range);
            // Match attendanceRowFromDay's payroll-relevant projection exactly,
            // but use the just-read source result while the store lock prevents a
            // checkout overlay from changing underneath this payroll decision.
            for (const day of range.days) {
              const overtimeHours = (Math.round((day.overtimeMinutes / 60) * 10) / 10).toFixed(1);
              const classification = classifyPayrollAttendanceDay(day);
              if (classification.accumulatorStatus) {
                applyAttendance({
                  employeeId,
                  date: day.date,
                  status: classification.accumulatorStatus,
                  lateMinutes: classification.payrollChargeableLateMinutes,
                  earlyLeaveMinutes: classification.payrollChargeableEarlyLeaveMinutes,
                  // A missing checkout has no known overtime. Completed weekend
                  // and holiday work retains the pre-existing overtime branch.
                  overtimeHours: classification.knownOvertimeMinutes === null
                    ? "0.0"
                    : overtimeHours,
                  overtimePolicyDate: payrollOvertimePolicyDate(day.date, day.lastOut),
                });
              }
            }
            const days = range.days.filter((day) =>
              day.status === "leave"
              && day.isWorkingDay
              && !day.administrativeInitialGrace
              && range.leaveDays.get(day.date)?.isPaid === false,
            ).length;
            if (days > 0) unpaidLeaveDaysByEmployee.set(employeeId, days);
          }
        }

        const generatedIdsByEmployee = new Map<string, string>();
        for (const employee of calculationEmployees) {
          generatedIdsByEmployee.set(employee.id, existingByEmployee.get(employee.id)?.id || nanoid());
        }

        const rewardsPenalties = await tx.select().from(schema.hrRewardsPenalties)
          .where(and(
            eq(schema.hrRewardsPenalties.storeId, storeId),
            gte(schema.hrRewardsPenalties.date, startDate),
            lte(schema.hrRewardsPenalties.date, endDate),
          ));
        const rewardsByEmployee = new Map<string, number>();
        const penaltiesByEmployee = new Map<string, number>();
        const rewardPenaltyLinks: { id: string; employeeId: string; payrollId: string }[] = [];
        for (const rewardPenalty of rewardsPenalties) {
          const payrollId = generatedIdsByEmployee.get(rewardPenalty.employeeId);
          // A source already linked to any other payroll, including another
          // period, is never re-used by this generator.
          if (!payrollId || (rewardPenalty.payrollId && rewardPenalty.payrollId !== payrollId)) continue;
          assertPayrollCurrency(rewardPenalty.employeeId, "IQD", "مكافأة أو عقوبة");
          if (rewardPenalty.type === "reward") bump(rewardsByEmployee, rewardPenalty.employeeId, rewardPenalty.amount);
          else bump(penaltiesByEmployee, rewardPenalty.employeeId, rewardPenalty.amount);
          if (!rewardPenalty.payrollId) rewardPenaltyLinks.push({ id: rewardPenalty.id, employeeId: rewardPenalty.employeeId, payrollId });
        }

        // Preserve any advance amount already deducted into an existing draft.
        // Only genuinely unlinked, still-approved sources may add a new amount.
        // Explicit legacy/manual reset preserves the existing advance total
        // exactly, so it never claims a newly-created advance in that request.
        const eligibleAdvanceEmployees = calculationEmployees
          .filter((employee) => !explicitRecalculationIds.has(existingByEmployee.get(employee.id)?.id || ""))
          .map((employee) => employee.id);
        const candidateAdvances = eligibleAdvanceEmployees.length > 0
          ? await tx.select().from(schema.hrAdvances)
            .where(and(
              eq(schema.hrAdvances.storeId, storeId),
              eq(schema.hrAdvances.status, "approved"),
              inArray(schema.hrAdvances.employeeId, eligibleAdvanceEmployees),
            ))
            .for("update")
          : [];
        const fundingRows = candidateAdvances.length > 0 ? await tx.select().from(hrAdvanceFunding)
          .where(and(eq(hrAdvanceFunding.storeId, storeId), inArray(hrAdvanceFunding.advanceId, candidateAdvances.map(a => a.id)))) : [];
        const fundedIds = new Set(fundingRows.filter(f => {
          const a = candidateAdvances.find(a => a.id === f.advanceId);
          return a && !f.reversedAt && a.amount === f.amount && a.currency === f.currency && f.effectiveDate <= payrollThrough;
        }).map(f => f.advanceId));
        const approvedAdvances = candidateAdvances.filter(a => fundedIds.has(a.id));
        for (const advance of approvedAdvances) {
          const children = await tx.select().from(schema.hrAdvanceInstallments)
            .where(eq(schema.hrAdvanceInstallments.advanceId, advance.id)).for("update");
          assertAdvancePlan(advance, children);
        }
        const advanceById = new Map(approvedAdvances.map((advance) => [advance.id, advance]));
        const dueInstallments = approvedAdvances.length > 0
          ? await tx.select().from(schema.hrAdvanceInstallments)
            .where(and(
              inArray(schema.hrAdvanceInstallments.advanceId, approvedAdvances.map((advance) => advance.id)),
              // Overdue installments that an earlier payroll could not cover stay owed
              // and are collected here (HRP-01 carried balance); never future ones.
              lte(schema.hrAdvanceInstallments.dueDate, endDate),
              eq(schema.hrAdvanceInstallments.isPaid, false),
              sql`${schema.hrAdvanceInstallments.payrollId} IS NULL`,
            ))
            .for("update")
          : [];
        // Candidates only: what is actually recovered is decided per employee below,
        // capped at that employee's earnings in this payroll (HRP-01).
        const dueInstallmentsByEmployee = new Map<string, typeof dueInstallments>();
        for (const installment of dueInstallments) {
          const advance = advanceById.get(installment.advanceId);
          if (!advance || advance.numberOfInstallments <= 1) continue;
          assertPayrollCurrency(advance.employeeId, advance.currency, "سلفة");
          const rows = dueInstallmentsByEmployee.get(advance.employeeId) || [];
          rows.push(installment);
          dueInstallmentsByEmployee.set(advance.employeeId, rows);
        }
        const singleAdvancesByEmployee = new Map<string, typeof approvedAdvances>();
        for (const advance of approvedAdvances) {
          if (advance.numberOfInstallments !== 1 || advance.deductedFromPayrollId) continue;
          assertPayrollCurrency(advance.employeeId, advance.currency, "سلفة");
          const rows = singleAdvancesByEmployee.get(advance.employeeId) || [];
          rows.push(advance);
          singleAdvancesByEmployee.set(advance.employeeId, rows);
        }
        const installmentById = new Map(dueInstallments.map((installment) => [installment.id, installment]));
        const claimableInstallments: typeof dueInstallments = [];
        const singleAdvanceRecoveries: Array<{ advance: (typeof approvedAdvances)[number]; recovered: number; settled: boolean }> = [];
        const deferredAdvanceEmployees = new Set<string>();

        const payrollRecords: Array<{
          id: string; storeId: string; employeeId: string; month: number; year: number;
          baseSalary: number; overtimePay: number; bonuses: number; deductions: number;
          advancesDeducted: number; netSalary: number; currency: string;
          bonusNotes: string | null; deductionNotes: string | null;
          calculationSnapshot: NonNullable<typeof schema.hrPayroll.$inferInsert.calculationSnapshot> & {attendanceDeductionEvidence?: ReturnType<typeof finalizePayrollAttendanceEvidence>}; status: "draft";
        }> = [];
        for (const employee of calculationEmployees) {
          const existing = existingByEmployee.get(employee.id);
          const isExplicitReviewReset = !!existing && explicitRecalculationIds.has(existing.id);
          const priorSnapshot = readAutomaticPayrollBaseline(existing?.calculationSnapshot);
          // Explicit confirmation is intentionally narrow: it replaces automatic
          // attendance/reward components while retaining the stored base and
          // currency that the manager reviewed.
          const baseSalary = isExplicitReviewReset ? existing!.baseSalary : employee.baseSalary;
          const shift = employee.shiftId ? shiftsMap.get(employee.shiftId) : null;
          const dailyRate = Math.round(baseSalary / 30);
          const absences = absencesByEmployee.get(employee.id) || 0;
          const unpaidLeaveDays = unpaidLeaveDaysByEmployee.get(employee.id) || 0;
          const chargeableAbsenceDays = absences + unpaidLeaveDays;
          const lateCount = lateCountByEmployee.get(employee.id) || 0;
          const lateMinutes = lateMinutesByEmployee.get(employee.id) || 0;
          const earlyLeaveMinutes = earlyLeaveMinutesByEmployee.get(employee.id) || 0;
          let absenceDeduction = 0;
          let lateDeduction = 0;
          let earlyLeaveDeduction = 0;
          let overtimePay = 0;
          if (shift) {
            absenceDeduction = Math.round(absences * dailyRate * parseFloat(String(shift.absentDeductionDays)) + unpaidLeaveDays * dailyRate);
            lateDeduction = Math.round(lateMinutes * shift.lateDeductionPerMinute);
            earlyLeaveDeduction = Math.round(earlyLeaveMinutes * (shift.earlyLeaveDeductionPerMinute || 0));
            overtimePay = Math.round(overtimePayByEmployee.get(employee.id) || 0);
          } else {
            absenceDeduction = Math.round(chargeableAbsenceDays * dailyRate);
            overtimePay = Math.round(overtimePayByEmployee.get(employee.id) || 0);
          }
          const rewards = rewardsByEmployee.get(employee.id) || 0;
          const penalties = penaltiesByEmployee.get(employee.id) || 0;
          const deductions = absenceDeduction + lateDeduction + earlyLeaveDeduction + penalties;
          const bonuses = rewards;
          const priorAdvanceDeduction = existing ? await releasePayrollExcess(tx, storeId, existing,
            payrollEntitlement({ baseSalary, overtimePay, bonuses, deductions })) : 0;
          let advancesDeducted = priorAdvanceDeduction;
          if (!isExplicitReviewReset && priorAdvanceDeduction === (existing?.advancesDeducted || 0)) {
            // A release used locked sources; do not apply stale pre-release candidates.
            // Recover only what this payroll can pay for; the rest stays owed (never forgiven).
            const plan = planAdvanceRecovery({
              capacity: baseSalary + overtimePay + bonuses - deductions - priorAdvanceDeduction,
              installments: (dueInstallmentsByEmployee.get(employee.id) || []).map((installment) => ({
                id: installment.id,
                advanceId: installment.advanceId,
                amount: installment.amount,
                dueDate: installment.dueDate,
                installmentNumber: installment.installmentNumber,
              })),
              singles: (singleAdvancesByEmployee.get(employee.id) || []).map((advance) => ({
                id: advance.id,
                outstanding: Math.max(0, advance.amount - (advance.totalPaid || 0)),
                requestDate: advance.requestDate,
              })),
            });
            advancesDeducted += plan.recovered;
            for (const installmentId of plan.installmentIds) claimableInstallments.push(installmentById.get(installmentId)!);
            for (const single of plan.singles) {
              singleAdvanceRecoveries.push({ advance: advanceById.get(single.id)!, recovered: single.recovered, settled: single.settled });
            }
            if (plan.deferred > 0) deferredAdvanceEmployees.add(employee.id);
          }
          const netSalary = Math.max(0, baseSalary + overtimePay + bonuses - deductions - advancesDeducted);
          const deductionParts: string[] = [];
          if (absences > 0) deductionParts.push(`غياب ${absences} يوم`);
          if (unpaidLeaveDays > 0) deductionParts.push(`إجازة غير مدفوعة ${unpaidLeaveDays} يوم`);
          if (lateCount > 0) deductionParts.push(`تأخير ${lateCount} مرة (${lateMinutes} دقيقة)`);
          if (earlyLeaveDeduction > 0) deductionParts.push(`خروج مبكر ${earlyLeaveMinutes} دقيقة`);
          if (penalties > 0) deductionParts.push("عقوبات");
          const bonusParts: string[] = [];
          if (rewards > 0) bonusParts.push("مكافآت");
          const generatedBonusNotes = bonusParts.length > 0 ? bonusParts.join(" | ") : null;
          const generatedDeductionNotes = deductionParts.length > 0 ? deductionParts.join(" | ") : null;
          const preserveHumanCalculationNotes = isExplicitReviewReset || !!priorSnapshot?.preserveHumanCalculationNotes;
          const bonusNotes = preserveHumanCalculationNotes ? (existing?.bonusNotes ?? null) : generatedBonusNotes;
          const deductionNotes = preserveHumanCalculationNotes ? (existing?.deductionNotes ?? null) : generatedDeductionNotes;
          const baseline = {
            version: 1 as const,
            baseSalary,
            overtimePay,
            bonuses,
            deductions,
            advancesDeducted,
            netSalary,
            currency: isExplicitReviewReset ? existing!.currency : employee.salaryCurrency,
            bonusNotes,
            deductionNotes,
            preserveHumanCalculationNotes,
            ...(storePayrollPolicy && payrollThrough >= storePayrollPolicy.overtimePay.effectiveFrom
              ? { storeOvertimePayPolicy: { ...storePayrollPolicy.overtimePay } }
              : {}),
          };
          // Metadata only: the financial fields above remain the authoritative
          // calculation. No locked or legacy record is backfilled by this path.
          const attendanceRange = attendanceRangeByEmployee.get(employee.id);
          const attendanceDeductionEvidence = attendanceRange
            ? finalizePayrollAttendanceEvidence(buildPayrollAttendanceEvidence({
              baseSalary,
              currency: baseline.currency,
              settings: attendanceSettings,
              shift: shift ?? null,
              days: attendanceRange.days,
              leaveDays: attendanceRange.leaveDays,
            }), {
              from: startDate,
              throughDate: payrollThrough,
              hasLegacyAttendance: legacyAttendanceEmployeeIds.has(employee.id),
              expectedMonthly: { absence: absenceDeduction, late: lateDeduction, earlyLeave: earlyLeaveDeduction },
            })
            : null;
          payrollRecords.push({
            id: generatedIdsByEmployee.get(employee.id)!,
            storeId,
            employeeId: employee.id,
            month: input.month,
            year: input.year,
            baseSalary,
            overtimePay,
            bonuses,
            deductions,
            advancesDeducted,
            netSalary,
            currency: baseline.currency,
            bonusNotes,
            deductionNotes,
            calculationSnapshot: attendanceDeductionEvidence ? { ...baseline, attendanceDeductionEvidence } : baseline,
            status: "draft" as const,
          });
        }

        for (const record of payrollRecords) {
          if (!hasPayrollFinancialIntRange(record)) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "تعذر حفظ كشف الراتب لأن أحد المبالغ خارج نطاق الراتب المسموح. راجع الراتب أو السلف أو قواعد الدوام.",
            });
          }
          assertPayrollRecoveryInvariant(record);
        }
        const createdRecords = payrollRecords.filter((record) => !existingByEmployee.has(record.employeeId));
        const refreshedRecords = payrollRecords.filter((record) => existingByEmployee.has(record.employeeId));
        if (createdRecords.length > 0) await tx.insert(schema.hrPayroll).values(createdRecords);
        const refreshedAt = new Date();
        for (const record of refreshedRecords) {
          const before = existingByEmployee.get(record.employeeId)!;
          if (explicitRecalculationIds.has(before.id)) {
            // This log is part of the same transaction as the reset: if either
            // write fails, neither the snapshot nor financial values move.
            await tx.insert(schema.auditLog).values({
              id: nanoid(),
              storeId,
              userId: ctx.user.userId,
              action: "hr_payroll_draft_recalculated_after_review",
              resource: "hr_payroll",
              resourceId: before.id,
              details: JSON.stringify({
                version: 1,
                policy: "recalculate_drafts",
                period: { month: input.month, year: input.year },
                employeeId: before.employeeId,
                reviewKind: legacyReviewDrafts.some((payroll) => payroll.id === before.id) ? "legacy" : "manual_adjustment",
                priorUpdatedAt: before.updatedAt instanceof Date ? before.updatedAt.toISOString() : before.updatedAt ? new Date(before.updatedAt).toISOString() : null,
                asOf: payrollThrough,
                advancesPreserved: before.advancesDeducted === record.advancesDeducted,
                humanNotesPreserved: true,
                before: payrollRefreshAuditFinancials(before),
                after: payrollRefreshAuditFinancials(record),
              }),
            });
          }
          await tx.update(schema.hrPayroll).set({
            baseSalary: record.baseSalary,
            overtimePay: record.overtimePay,
            bonuses: record.bonuses,
            deductions: record.deductions,
            advancesDeducted: record.advancesDeducted,
            netSalary: record.netSalary,
            currency: record.currency,
            bonusNotes: record.bonusNotes,
            deductionNotes: record.deductionNotes,
            calculationSnapshot: record.calculationSnapshot,
            updatedAt: refreshedAt,
          }).where(and(
            eq(schema.hrPayroll.id, record.id),
            eq(schema.hrPayroll.storeId, storeId),
            eq(schema.hrPayroll.status, "draft"),
          ));
        }

        const claimedInstallmentsByAdvance = new Map<string, number>();
        for (const installment of claimableInstallments) {
          const advance = advanceById.get(installment.advanceId)!;
          const payrollId = generatedIdsByEmployee.get(advance.employeeId)!;
          const claim = await tx.update(schema.hrAdvanceInstallments).set({
            isPaid: true,
            paidDate: today,
            payrollId,
          }).where(and(
            eq(schema.hrAdvanceInstallments.id, installment.id),
            eq(schema.hrAdvanceInstallments.advanceId, advance.id),
            eq(schema.hrAdvanceInstallments.isPaid, false),
            sql`${schema.hrAdvanceInstallments.payrollId} IS NULL`,
          ));
          if (claim && "affectedRows" in claim && claim.affectedRows !== 1) {
            throw new TRPCError({ code: "CONFLICT", message: "تعذر ربط قسط السلفة بالراتب؛ أعد المحاولة بعد مراجعة السلفة." });
          }
          await recordPayrollRecovery(tx, storeId, payrollId, advance.id, installment.amount, installment.id);
          bump(claimedInstallmentsByAdvance, advance.id, installment.amount);
        }
        for (const [advanceId, claimedAmount] of claimedInstallmentsByAdvance) {
          const advance = advanceById.get(advanceId)!;
          const newTotalPaid = (advance.totalPaid || 0) + claimedAmount;
          const newRemaining = Math.max(0, advance.amount - newTotalPaid);
          const claim = await tx.update(schema.hrAdvances).set({
            totalPaid: newTotalPaid,
            remainingAmount: newRemaining,
            status: newRemaining <= 0 ? "deducted" : "approved",
            updatedAt: refreshedAt,
          }).where(and(
            eq(schema.hrAdvances.id, advance.id),
            eq(schema.hrAdvances.storeId, storeId),
            eq(schema.hrAdvances.status, "approved"),
          ));
          if (claim && "affectedRows" in claim && claim.affectedRows !== 1) {
            throw new TRPCError({ code: "CONFLICT", message: "تعذر تحديث رصيد السلفة؛ أعد المحاولة بعد مراجعة السلفة." });
          }
        }
        for (const { advance, recovered, settled } of singleAdvanceRecoveries) {
          const payrollId = generatedIdsByEmployee.get(advance.employeeId)!;
          await recordPayrollRecovery(tx, storeId, payrollId, advance.id, recovered);
          const newTotalPaid = (advance.totalPaid || 0) + recovered;
          // A partly recovered advance stays approved and unlinked so the next payroll
          // collects the rest; only a fully recovered one is closed against this payroll.
          const claim = await tx.update(schema.hrAdvances).set({
            ...(settled ? { status: "deducted" as const, deductedFromPayrollId: payrollId } : {}),
            totalPaid: newTotalPaid,
            remainingAmount: Math.max(0, advance.amount - newTotalPaid),
            updatedAt: refreshedAt,
          }).where(and(
            eq(schema.hrAdvances.id, advance.id),
            eq(schema.hrAdvances.storeId, storeId),
            eq(schema.hrAdvances.status, "approved"),
            sql`${schema.hrAdvances.deductedFromPayrollId} IS NULL`,
          ));
          if (claim && "affectedRows" in claim && claim.affectedRows !== 1) {
            throw new TRPCError({ code: "CONFLICT", message: "تعذر ربط السلفة بالراتب؛ أعد المحاولة بعد مراجعة السلفة." });
          }
        }
        for (const link of rewardPenaltyLinks) {
          const claim = await tx.update(schema.hrRewardsPenalties).set({ payrollId: link.payrollId })
            .where(and(
              eq(schema.hrRewardsPenalties.id, link.id),
              eq(schema.hrRewardsPenalties.storeId, storeId),
              eq(schema.hrRewardsPenalties.employeeId, link.employeeId),
              sql`${schema.hrRewardsPenalties.payrollId} IS NULL`,
            ));
          if (claim && "affectedRows" in claim && claim.affectedRows !== 1) {
            throw new TRPCError({ code: "CONFLICT", message: "تعذر ربط المكافأة أو العقوبة بالراتب؛ أعد المحاولة." });
          }
        }

        const created = createdRecords.length;
        const updated = refreshedRecords.length;
        const locked = lockedPayrolls.length;
        const inactiveReviewCount = inactiveDrafts.length;
        const legacyReviewCount = isExplicitRecalculation ? 0 : legacyReviewDrafts.length;
        const manualReviewCount = isExplicitRecalculation ? 0 : manualReviewDrafts.length;
        const legacyReviewEmployees = isExplicitRecalculation ? [] : legacyReviewDrafts.map((payroll) => ({
          id: payroll.employeeId,
          name: activeEmployeeById.get(payroll.employeeId)?.name || "موظف",
        }));
        const manualReviewEmployees = isExplicitRecalculation ? [] : manualReviewDrafts.map((payroll) => ({
          id: payroll.employeeId,
          name: activeEmployeeById.get(payroll.employeeId)?.name || "موظف",
        }));
        const recalculatedWithReviewCount = isExplicitRecalculation ? reviewDraftIds.size : 0;
        const warnings = [
          candidateAdvances.length > approvedAdvances.length ? "لم تُسترد السلف المعتمدة غير الموثق صرفها؛ وثّق الصرف أو الرصيد السابق أولاً." : null,
          locked > 0 ? `لم تُحدَّث ${locked} سجلات مقفلة (معتمدة أو مصروفة).` : null,
          inactiveReviewCount > 0 ? `لم تُحدَّث ${inactiveReviewCount} مسودات لموظفين غير نشطين.` : null,
          legacyReviewCount > 0 ? `${legacyReviewCount} مسودة قديمة بحاجة مراجعة؛ اختر إعادة حساب المسودات بعد تأكيد المدير.` : null,
          manualReviewCount > 0 ? `${manualReviewCount} مسودة فيها تعديل يدوي بحاجة مراجعة؛ اختر إعادة حساب المسودات بعد تأكيد المدير.` : null,
          deferredAdvanceEmployees.size > 0 ? `السلف المستحقة لـ ${deferredAdvanceEmployees.size} موظف أكبر من صافي استحقاقهم؛ خُصم الممكن فقط ورُحّل الباقي ديناً على الموظف للرواتب القادمة.` : null,
        ].filter((warning): warning is string => !!warning);
        // Preserve the established first-run response for existing callers.
        if (updated === 0 && warnings.length === 0 && recalculatedWithReviewCount === 0) {
          return { success: true, count: created };
        }
        return {
          success: true,
          // count keeps the historical "records generated in this request"
          // meaning while now including refreshed drafts.
          count: created + updated,
          created,
          updated,
          locked,
          inactiveReviewCount,
          legacyReviewCount,
          manualReviewCount,
          legacyReviewEmployees,
          manualReviewEmployees,
          recalculatedWithReviewCount,
          asOf: payrollThrough,
          warning: warnings.length > 0 ? warnings.join(" ") : null,
        };
      }));
    }),

    // Update individual payroll record (add bonuses, adjust deductions)
    update: protectedProcedure.use(requirePermission("hrPayrollManage")).input(z.object({
      requestId: operationRequestId.optional(),
      id: z.string(),
      bonuses: hrWholeAmount(0).optional(),
      deductions: hrWholeAmount(0).optional(),
      bonusNotes: z.string().max(500).optional(),
      deductionNotes: z.string().max(500).optional(),
      notes: z.string().max(500).optional(),
    }).strict()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withOperation(tx, ctx.user, "hr.payroll.update", input, async () => {
      await lockPayrollFinalizationStore(tx, ctx.user.storeId);
      const { id, requestId: _requestId, ...updates } = input;
      const [record] = await tx.select().from(schema.hrPayroll)
        .where(and(eq(schema.hrPayroll.id, id), eq(schema.hrPayroll.storeId, ctx.user.storeId)))
        .limit(1)
        .for("update");
      if (!record) throw new TRPCError({ code: "NOT_FOUND" });
      if (record.status !== "draft") throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تعديل كشف راتب بعد اعتماده؛ أعد مسودة جديدة للتعديل ثم أكدها" });

      const bonuses = updates.bonuses ?? record.bonuses;
      const deductions = updates.deductions ?? record.deductions;
      const capacity = payrollEntitlement({ ...record, bonuses, deductions });
      const advancesDeducted = await releasePayrollExcess(tx, ctx.user.storeId, record, capacity);
      const netSalary = capacity - advancesDeducted;
      // The gross sum can leave the signed INT range even when each input is valid.
      if (!hasPayrollFinancialIntRange({ ...record, bonuses, deductions, advancesDeducted, netSalary })) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "المبالغ خارج النطاق المسموح لكشف الراتب" });
      }
      assertPayrollRecoveryInvariant({ ...record, bonuses, deductions, advancesDeducted, netSalary });
      await tx.update(schema.hrPayroll).set({
        ...updates,
        bonuses,
        deductions,
        advancesDeducted,
        netSalary,
        updatedAt: new Date(),
      }).where(and(
        eq(schema.hrPayroll.id, id),
        eq(schema.hrPayroll.storeId, ctx.user.storeId),
        eq(schema.hrPayroll.status, "draft"),
      ));
      await tx.insert(schema.auditLog).values({
        id: nanoid(), storeId: ctx.user.storeId, userId: ctx.user.userId,
        action: "hr_payroll_manual_adjustment", resource: "hr_payroll", resourceId: id,
        details: JSON.stringify({
          before: { bonuses: record.bonuses, deductions: record.deductions, advancesDeducted: record.advancesDeducted, netSalary: record.netSalary },
          after: { bonuses, deductions, advancesDeducted, netSalary }, currency: record.currency, notes: updates.notes ?? null,
        }),
      });
      return { success: true };
    }))),

    // Confirm payroll (lock it)
    confirm: protectedProcedure.use(requirePermission("hrPayrollManage")).input(z.object({
      month: z.number().int().min(1).max(12),
      year: z.number().int().min(2020).max(2100),
    })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
      const storeId = ctx.user.storeId;
      await lockPayrollFinalizationStore(tx, storeId);
      // Read identities under the store serialization point, then acquire the
      // shared employee-before-payroll lock order used by checkout correction.
      const draftCandidates = await tx.select({ employeeId: schema.hrPayroll.employeeId }).from(schema.hrPayroll)
        .where(and(
          eq(schema.hrPayroll.storeId, storeId),
          eq(schema.hrPayroll.month, input.month),
          eq(schema.hrPayroll.year, input.year),
          eq(schema.hrPayroll.status, "draft"),
        ));
      if (draftCandidates.length === 0) return { success: true, count: 0 };
      await lockPayrollFinalizationEmployees(tx, storeId, draftCandidates.map((payroll) => payroll.employeeId));
      const drafts = await tx.select({
        id: schema.hrPayroll.id,
        employeeId: schema.hrPayroll.employeeId,
        month: schema.hrPayroll.month,
        year: schema.hrPayroll.year,
        calculationSnapshot: schema.hrPayroll.calculationSnapshot,
        baseSalary: schema.hrPayroll.baseSalary, overtimePay: schema.hrPayroll.overtimePay,
        bonuses: schema.hrPayroll.bonuses, deductions: schema.hrPayroll.deductions,
        advancesDeducted: schema.hrPayroll.advancesDeducted, netSalary: schema.hrPayroll.netSalary,
        currency: schema.hrPayroll.currency,
      }).from(schema.hrPayroll)
        .where(and(
          eq(schema.hrPayroll.storeId, storeId),
          eq(schema.hrPayroll.month, input.month),
          eq(schema.hrPayroll.year, input.year),
          eq(schema.hrPayroll.status, "draft"),
        ))
        .for("update");
      if (drafts.length === 0) return { success: true, count: 0 };
      for (const draft of drafts) {
        assertPayrollRecoveryInvariant(draft);
        await assertPayrollRecoverySources(tx, storeId, draft);
      }
      await assertPayrollCheckoutTimelineClosed(tx, storeId, drafts);
      await tx.update(schema.hrPayroll).set({ status: "confirmed", updatedAt: new Date() })
        .where(and(
          eq(schema.hrPayroll.storeId, storeId),
          eq(schema.hrPayroll.month, input.month),
          eq(schema.hrPayroll.year, input.year),
          eq(schema.hrPayroll.status, "draft"),
        ));
      return { success: true, count: drafts.length };
    })),

    // Mark as paid
    markPaid: protectedProcedure.use(requirePermission("hrPayrollManage")).input(z.object({
      requestId: operationRequestId.optional(),
      ids: z.array(z.string()).min(1).max(100),
      bank: bankDocumentSelection.optional(),
      paymentMethod: z.enum(["cash", "bank_transfer"]).default("cash"),
      paymentReference: z.string().trim().min(3).max(120).optional(),
    })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx, ctx.user, "hr.payroll.markPaid", input, async () => {
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: businessDate(), executor: tx });
      if (input.paymentMethod === "bank_transfer" && !input.paymentReference) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "مرجع التحويل البنكي مطلوب لتوثيق صرف الراتب" });
      }
      await lockPayrollFinalizationStore(tx, ctx.user.storeId);
      const payrollCandidates = await tx.select({ employeeId: schema.hrPayroll.employeeId }).from(schema.hrPayroll).where(and(
        inArray(schema.hrPayroll.id, input.ids), eq(schema.hrPayroll.storeId, ctx.user.storeId),
      ));
      if (payrollCandidates.length !== input.ids.length) throw new TRPCError({ code: "NOT_FOUND", message: "يتضمن الصرف سجل راتب غير موجود في متجرك" });
      await lockPayrollFinalizationEmployees(tx, ctx.user.storeId, payrollCandidates.map((payroll) => payroll.employeeId));
      const payrolls = await tx.select().from(schema.hrPayroll).where(and(
        inArray(schema.hrPayroll.id, input.ids), eq(schema.hrPayroll.storeId, ctx.user.storeId),
      )).for("update");
      if (payrolls.length !== input.ids.length) throw new TRPCError({ code: "NOT_FOUND", message: "يتضمن الصرف سجل راتب غير موجود في متجرك" });
      if (payrolls.some((payroll) => payroll.status !== "confirmed")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن صرف راتب لم يتم اعتماده أو تم صرفه سابقاً" });
      }
      if (input.bank && payrolls.some(p=>p.currency!==input.bank!.currency)) throw new TRPCError({code:"BAD_REQUEST",message:"صرف مجموعة الرواتب يتطلب عملة حساب واحدة"});
      for (const payroll of payrolls) {
        await prepareV5BankDocument(tx,ctx.user,{...input,currency:payroll.currency === "USD" ? "USD" : "IQD"});
        assertPayrollRecoveryInvariant(payroll);
        await assertPayrollRecoverySources(tx, ctx.user.storeId, payroll);
      }
      await assertPayrollCheckoutTimelineClosed(tx, ctx.user.storeId, payrolls);
      const employees = await tx.select({ id: schema.hrEmployees.id, name: schema.hrEmployees.name }).from(schema.hrEmployees)
        .where(and(eq(schema.hrEmployees.storeId, ctx.user.storeId), inArray(schema.hrEmployees.id, payrolls.map((payroll) => payroll.employeeId))));
      const employeeNames = new Map(employees.map((employee) => [employee.id, employee.name]));
      const paidAt = new Date();
      const entryDate = businessDate(paidAt);

      for (const payroll of payrolls) {
        const amount = payroll.netSalary || 0;
        const isUsd = payroll.currency === "USD";
        const employeeName = employeeNames.get(payroll.employeeId) || "موظف";
        const cashTransaction = input.paymentMethod === "cash" && amount > 0 ? await addCashTransaction({
          storeId: ctx.user.storeId, userId: ctx.user.userId, transactionType: "payroll_payment", direction: "out",
          amountIQD: isUsd ? 0 : amount, amountUSD: isUsd ? amount : 0, currency: payroll.currency,
          referenceType: "payroll", referenceId: payroll.id, description: `صرف راتب ${employeeName} عن ${payroll.month}/${payroll.year}`, executor: tx,
        }) : null;
        if (input.paymentMethod === "cash" && amount > 0 && !cashTransaction) {
          throw new TRPCError({ code: "CONFLICT", message: "افتح القاصة أولاً لتسجيل صرف الراتب النقدي" });
        }
        const journalEntry = await addJournalEntry({
          storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "payroll_payment",
          description: `صرف راتب ${employeeName} عن ${payroll.month}/${payroll.year}${input.paymentMethod === "bank_transfer" ? ` — تحويل بنكي: ${input.paymentReference}` : " — نقدي"}`,
          creditAmountIQD: isUsd ? 0 : amount, creditAmountUSD: isUsd ? amount : 0,
          referenceType: "payroll", referenceId: payroll.id, relatedParty: employeeName, entryDate, executor: tx,
        });
        await recordPayrollCost(tx, ctx.user.storeId, payroll, journalEntry.id, entryDate);
        await tx.update(schema.hrPayroll).set({
          status: "paid", paidAt, paidBy: ctx.user.userId, paymentMethod: input.paymentMethod,
          paymentReference: input.paymentMethod === "bank_transfer" ? input.paymentReference : null,
          cashTransactionId: cashTransaction?.id || null, journalEntryId: journalEntry.id, updatedAt: paidAt,
        }).where(and(eq(schema.hrPayroll.id, payroll.id), eq(schema.hrPayroll.storeId, ctx.user.storeId), eq(schema.hrPayroll.status, "confirmed")));
        if(amount>0) await postV5BankDocument(tx,ctx.user,{...input,bank:input.bank?{...input.bank,reference:input.bank.reference.slice(0,35)+":"+journalEntry.id}:undefined,currency:isUsd?"USD":"IQD",journalEntryId:journalEntry.id,reason:"صرف راتب: "+employeeName});
      }
      return { success: true, count: payrolls.length };
    }))),

    voidPayment: protectedProcedure.use(requirePermission("hrPayrollManage")).input(z.object({
      requestId: operationRequestId.optional(),
      id: z.string(),
      reason: z.string().trim().min(3).max(500),
      reversalDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx, ctx.user, "hr.payroll.voidPayment", input, async () => {
      await lockPayrollFinalizationStore(tx, ctx.user.storeId);
      // The reversal posts on `reversalDate`: refuse it before any effect when
      // that day lies inside a closed accounting period.
      const reversalDate = parseCanonicalBusinessDate(input.reversalDate || businessDate());
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: reversalDate, executor: tx });
      const [payroll] = await tx.select().from(schema.hrPayroll).where(and(
        eq(schema.hrPayroll.id, input.id),
        eq(schema.hrPayroll.storeId, ctx.user.storeId),
      )).limit(1).for("update");
      if (!payroll) throw new TRPCError({ code: "NOT_FOUND", message: "كشف الراتب غير موجود في متجرك" });
      if (payroll.status !== "paid") throw new TRPCError({ code: "BAD_REQUEST", message: "يمكن عكس كشف راتب تم صرفه فقط" });
      if (payroll.cashTransactionId && reversalDate !== businessDate()) throw new TRPCError({ code: "BAD_REQUEST", message: "عكس الصرف النقدي يسجّل بتاريخ اليوم فقط" });
      if (payroll.paidAt && reversalDate < businessDate(new Date(payroll.paidAt))) throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تأريخ العكس قبل الصرف الأصلي" });
      // One reversal per payment event, not per payroll: a re-paid payroll must be reversible again.
      const reversalSourceId = payrollPaymentReversalSourceId(payroll);
      const [existingReversal] = await tx.select({ id: schema.financialReversals.id }).from(schema.financialReversals).where(and(
        eq(schema.financialReversals.storeId, ctx.user.storeId),
        eq(schema.financialReversals.sourceType, "payroll_payment"),
        eq(schema.financialReversals.sourceId, reversalSourceId),
      )).limit(1);
      if (existingReversal) throw new TRPCError({ code: "CONFLICT", message: "تم عكس صرف هذا الراتب مسبقاً" });

      const [employee] = await tx.select({ id: schema.hrEmployees.id, name: schema.hrEmployees.name }).from(schema.hrEmployees).where(and(
        eq(schema.hrEmployees.id, payroll.employeeId),
        eq(schema.hrEmployees.storeId, ctx.user.storeId),
      )).limit(1);
      if (!employee) throw new TRPCError({ code: "NOT_FOUND", message: "الموظف المرتبط بكشف الراتب غير موجود في متجرك" });

      const amount = payroll.netSalary || 0;
      const isUsd = payroll.currency === "USD";
      const amountIQD = isUsd ? 0 : amount;
      const amountUSD = isUsd ? amount : 0;
      const reversalId = nanoid();
      const reversalCashTransaction = payroll.cashTransactionId ? await addCashTransaction({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        transactionType: "payroll_payment_reversal",
        direction: "in",
        amountIQD,
        amountUSD,
        currency: payroll.currency,
        referenceType: "financial_reversal",
        referenceId: reversalId,
        description: `عكس صرف راتب ${employee.name}: ${input.reason}`,
        executor: tx,
      }) : null;
      if (payroll.cashTransactionId && !reversalCashTransaction) {
        throw new TRPCError({ code: "CONFLICT", message: "افتح القاصة لتسجيل عكس صرف الراتب النقدي" });
      }
      const reversalJournal = await addJournalEntry({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        entryType: "payroll_payment_reversal",
        description: `عكس صرف راتب ${employee.name}: ${input.reason}`,
        debitAmountIQD: amountIQD,
        debitAmountUSD: amountUSD,
        referenceType: "financial_reversal",
        referenceId: reversalId,
        relatedParty: employee.name,
        entryDate: reversalDate,
        executor: tx,
      });
      await reversePayrollCost(tx, ctx.user.storeId, payroll, reversalJournal.id, reversalDate);
      const reopened = await tx.update(schema.hrPayroll).set({
        status: "confirmed",
        paidAt: null,
        paidBy: null,
        paymentMethod: null,
        paymentReference: null,
        cashTransactionId: null,
        journalEntryId: null,
        updatedAt: new Date(),
      }).where(and(eq(schema.hrPayroll.id, payroll.id), eq(schema.hrPayroll.storeId, ctx.user.storeId), eq(schema.hrPayroll.status, "paid")));
      if (reopened && "affectedRows" in reopened && reopened.affectedRows !== 1) {
        throw new TRPCError({ code: "CONFLICT", message: "تغيرت حالة كشف الراتب؛ أعد تحميل الصفحة." });
      }
      await tx.insert(schema.financialReversals).values({
        id: reversalId,
        storeId: ctx.user.storeId,
        sourceType: "payroll_payment",
        sourceId: reversalSourceId,
        reversalDate,
        reason: input.reason,
        amountIQD,
        amountUSD: String(amountUSD),
        sourceCashTransactionId: payroll.cashTransactionId,
        sourceJournalEntryId: payroll.journalEntryId,
        reversalCashTransactionId: reversalCashTransaction?.id || null,
        reversalJournalEntryId: reversalJournal.id,
        reversedBy: ctx.user.userId,
      });
      const bankPosting = payroll.paymentMethod === "bank_transfer" && amount>0 ? await reverseV5BankDocument(tx,ctx.user,{originalJournalEntryId:payroll.journalEntryId!,reversalJournalEntryId:reversalJournal.id,reference:"reverse:"+reversalJournal.id,reason:input.reason}) : null;
      return { success: true, bankPosting, reversalId, reversalCashTransactionId: reversalCashTransaction?.id || null, reversalJournalEntryId: reversalJournal.id };
    }))),

    employeeStatement: protectedProcedure.use(requirePermission("hrPayrollView")).input(z.object({
      employeeId: z.string(),
      year: z.number().int().min(2020).max(2100).optional(),
    })).query(async ({ input, ctx }) => {
      const [employee] = await db.select({ id: schema.hrEmployees.id, name: schema.hrEmployees.name, jobTitle: schema.hrEmployees.jobTitle, salaryCurrency: schema.hrEmployees.salaryCurrency })
        .from(schema.hrEmployees)
        .where(and(eq(schema.hrEmployees.id, input.employeeId), eq(schema.hrEmployees.storeId, ctx.user.storeId)))
        .limit(1);
      if (!employee) throw new TRPCError({ code: "NOT_FOUND", message: "الموظف غير موجود في متجرك" });
      const conditions: any[] = [eq(schema.hrPayroll.storeId, ctx.user.storeId), eq(schema.hrPayroll.employeeId, input.employeeId)];
      if (input.year) conditions.push(eq(schema.hrPayroll.year, input.year));
      const payrolls = await db.select().from(schema.hrPayroll).where(and(...conditions))
        .orderBy(schema.hrPayroll.year, schema.hrPayroll.month);
      const built = buildEmployeeStatement(payrolls as any);
      const entries = built.entries.map(({ payroll, currency, accrued, paid, remaining }) => serializeDates({
        id: payroll.id, period: `${payroll.year}-${String(payroll.month).padStart(2, "0")}`,
        status: payroll.status, currency, accrued, paid, remaining,
        paymentMethod: payroll.paymentMethod, paymentReference: payroll.paymentReference, paidAt: payroll.paidAt,
        cashTransactionId: payroll.cashTransactionId, journalEntryId: payroll.journalEntryId,
      }));
      // HRP-08: totalsByCurrency is the source of truth; the legacy scalar is IQD only and never mixes currencies.
      return { employee: serializeDates(employee), entries, totalsByCurrency: built.totalsByCurrency, totalOutstanding: built.totalsByCurrency.IQD.outstanding };
    }),
  }),

  // ═══════════════════════════════════════════════════════════════
  // SHIFTS & SCHEDULES
  // ═══════════════════════════════════════════════════════════════
  shifts: router({
    list: protectedProcedure.use(requirePermission("hrShiftsView")).query(async ({ ctx }) => {
      const shifts = await db.select().from(schema.hrShifts)
        .where(eq(schema.hrShifts.storeId, ctx.user.storeId))
        .orderBy(desc(schema.hrShifts.createdAt));
      if (shifts.length === 0) return [];

      const shiftIds = shifts.map((shift) => shift.id);
      const [days, assignmentCounts] = await Promise.all([
        db.select().from(schema.hrShiftDays)
          .where(inArray(schema.hrShiftDays.shiftId, shiftIds))
          .orderBy(schema.hrShiftDays.dayOfWeek),
        db.select({ shiftId: schema.hrEmployees.shiftId, assignedCount: count() })
          .from(schema.hrEmployees)
          .where(and(
            eq(schema.hrEmployees.storeId, ctx.user.storeId),
            eq(schema.hrEmployees.status, "active"),
            eq(schema.hrEmployees.isArchived, false),
            inArray(schema.hrEmployees.shiftId, shiftIds),
          ))
          .groupBy(schema.hrEmployees.shiftId),
      ]);
      const daysByShift = new Map<string, typeof days>();
      for (const day of days) {
        const current = daysByShift.get(day.shiftId) || [];
        current.push(day);
        daysByShift.set(day.shiftId, current);
      }
      const assignedCountByShift = new Map(assignmentCounts.map(({ shiftId, assignedCount }) => [shiftId, Number(assignedCount)]));
      return shifts.map((shift) => serializeDates({
        ...shift,
        days: daysByShift.get(shift.id) || [],
        assignedCount: assignedCountByShift.get(shift.id) || 0,
      }));
    }),

    roster: protectedProcedure.use(requirePermission("hrShiftsView")).query(async ({ ctx }) => {
      // This intentionally exposes only display/scheduling fields; compensation,
      // contact data, and access privileges do not belong in the shift roster.
      const employees = await db.select({
        id: schema.hrEmployees.id,
        name: schema.hrEmployees.name,
        jobTitle: schema.hrEmployees.jobTitle,
        shiftId: schema.hrEmployees.shiftId,
      }).from(schema.hrEmployees)
        .where(and(
          eq(schema.hrEmployees.storeId, ctx.user.storeId),
          eq(schema.hrEmployees.status, "active"),
          eq(schema.hrEmployees.isArchived, false),
        ))
        .orderBy(schema.hrEmployees.name);
      return serializeList(employees);
    }),

    getById: protectedProcedure.use(requirePermission("hrShiftsView")).input(z.object({
      id: z.string(),
    })).query(async ({ input, ctx }) => {
      const [shift] = await db.select().from(schema.hrShifts)
        .where(and(eq(schema.hrShifts.id, input.id), eq(schema.hrShifts.storeId, ctx.user.storeId)));
      if (!shift) throw new TRPCError({ code: "NOT_FOUND", message: "الشفت غير موجود" });
      const days = await db.select().from(schema.hrShiftDays)
        .where(eq(schema.hrShiftDays.shiftId, input.id))
        .orderBy(schema.hrShiftDays.dayOfWeek);
      return { ...serializeDates(shift), days };
    }),

    create: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      name: z.string().min(1).max(100).transform(sanitizeInput),
      startTime: clockTimeInput,
      endTime: clockTimeInput,
      allowedDelayMinutes: z.number().min(0).max(120).default(0),
      overtimeStartAfterMinutes: z.number().min(0).max(240).default(0),
      overtimePricePerHour: z.number().min(0).default(0),
      lateDeductionPerMinute: z.number().min(0).default(0),
      earlyLeaveDeductionPerMinute: z.number().min(0).default(0),
      absentDeductionDays: z.number().min(0).max(5).default(1),
      officialHours: z.number().min(1).max(24).default(8),
      breakDurationMinutes: z.number().min(0).max(120).default(0),
      notes: z.string().max(500).optional(),
      days: shiftDaysInput.optional(),
    })).mutation(async ({ input, ctx }) => {
      assertDifferentShiftTimes(input.startTime, input.endTime);
      const id = nanoid();
      await db.transaction(async (tx) => {
        await tx.insert(schema.hrShifts).values({
          id,
          storeId: ctx.user.storeId,
          name: input.name,
          startTime: input.startTime,
          endTime: input.endTime,
          allowedDelayMinutes: input.allowedDelayMinutes,
          overtimeStartAfterMinutes: input.overtimeStartAfterMinutes,
          overtimePricePerHour: input.overtimePricePerHour,
          lateDeductionPerMinute: input.lateDeductionPerMinute,
          earlyLeaveDeductionPerMinute: input.earlyLeaveDeductionPerMinute,
          absentDeductionDays: String(input.absentDeductionDays),
          officialHours: String(input.officialHours),
          breakDurationMinutes: input.breakDurationMinutes,
          notes: input.notes || null,
        });
        if (input.days && input.days.length > 0) {
          await tx.insert(schema.hrShiftDays).values(
            input.days.map(d => ({
              id: nanoid(),
              shiftId: id,
              dayOfWeek: d.dayOfWeek,
              isWorkDay: d.isWorkDay,
              customStartTime: d.customStartTime || null,
              customEndTime: d.customEndTime || null,
              customOfficialHours: d.customOfficialHours !== undefined ? String(d.customOfficialHours) : null,
            }))
          );
        }
      });
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      id: z.string(),
      name: z.string().min(1).max(100).transform(sanitizeInput).optional(),
      startTime: clockTimeInput.optional(),
      endTime: clockTimeInput.optional(),
      allowedDelayMinutes: z.number().min(0).max(120).optional(),
      overtimeStartAfterMinutes: z.number().min(0).max(240).optional(),
      overtimePricePerHour: z.number().min(0).optional(),
      lateDeductionPerMinute: z.number().min(0).optional(),
      earlyLeaveDeductionPerMinute: z.number().min(0).optional(),
      absentDeductionDays: z.number().min(0).max(5).optional(),
      officialHours: z.number().min(1).max(24).optional(),
      breakDurationMinutes: z.number().min(0).max(120).optional(),
      isActive: z.boolean().optional(),
      notes: z.string().max(500).optional(),
      days: shiftDaysInput.optional(),
    })).mutation(async ({ input, ctx }) => {
      await db.transaction(async (tx) => {
        const [existing] = await tx.select({ id: schema.hrShifts.id, startTime: schema.hrShifts.startTime, endTime: schema.hrShifts.endTime })
          .from(schema.hrShifts)
          .where(and(eq(schema.hrShifts.id, input.id), eq(schema.hrShifts.storeId, ctx.user.storeId)))
          .limit(1)
          .for("update");
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "الشفت غير موجود" });
        assertDifferentShiftTimes(input.startTime ?? existing.startTime, input.endTime ?? existing.endTime);

        const updateData: any = { updatedAt: new Date() };
        if (input.name !== undefined) updateData.name = input.name;
        if (input.startTime !== undefined) updateData.startTime = input.startTime;
        if (input.endTime !== undefined) updateData.endTime = input.endTime;
        if (input.allowedDelayMinutes !== undefined) updateData.allowedDelayMinutes = input.allowedDelayMinutes;
        if (input.overtimeStartAfterMinutes !== undefined) updateData.overtimeStartAfterMinutes = input.overtimeStartAfterMinutes;
        if (input.overtimePricePerHour !== undefined) updateData.overtimePricePerHour = input.overtimePricePerHour;
        if (input.lateDeductionPerMinute !== undefined) updateData.lateDeductionPerMinute = input.lateDeductionPerMinute;
        if (input.earlyLeaveDeductionPerMinute !== undefined) updateData.earlyLeaveDeductionPerMinute = input.earlyLeaveDeductionPerMinute;
        if (input.absentDeductionDays !== undefined) updateData.absentDeductionDays = String(input.absentDeductionDays);
        if (input.officialHours !== undefined) updateData.officialHours = String(input.officialHours);
        if (input.breakDurationMinutes !== undefined) updateData.breakDurationMinutes = input.breakDurationMinutes;
        if (input.isActive !== undefined) updateData.isActive = input.isActive;
        if (input.notes !== undefined) updateData.notes = input.notes;
        await tx.update(schema.hrShifts).set(updateData)
          .where(and(eq(schema.hrShifts.id, input.id), eq(schema.hrShifts.storeId, ctx.user.storeId)));
        if (input.days !== undefined) {
          await tx.delete(schema.hrShiftDays).where(eq(schema.hrShiftDays.shiftId, input.id));
          if (input.days.length > 0) {
            await tx.insert(schema.hrShiftDays).values(
              input.days.map(d => ({
                id: nanoid(),
                shiftId: input.id,
                dayOfWeek: d.dayOfWeek,
                isWorkDay: d.isWorkDay,
                customStartTime: d.customStartTime || null,
                customEndTime: d.customEndTime || null,
                customOfficialHours: d.customOfficialHours !== undefined ? String(d.customOfficialHours) : null,
              }))
            );
          }
        }
      });
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await db.transaction(async (tx) => {
        const [shift] = await tx.select({ id: schema.hrShifts.id }).from(schema.hrShifts)
          .where(and(eq(schema.hrShifts.id, input.id), eq(schema.hrShifts.storeId, ctx.user.storeId)))
          .limit(1)
          .for("update");
        if (!shift) throw new TRPCError({ code: "NOT_FOUND", message: "الشفت غير موجود" });
        await tx.update(schema.hrEmployees).set({ shiftId: null, updatedAt: new Date() })
          .where(and(eq(schema.hrEmployees.shiftId, input.id), eq(schema.hrEmployees.storeId, ctx.user.storeId)));
        await tx.delete(schema.hrShiftDays).where(eq(schema.hrShiftDays.shiftId, input.id));
        await tx.delete(schema.hrShifts)
          .where(and(eq(schema.hrShifts.id, input.id), eq(schema.hrShifts.storeId, ctx.user.storeId)));
      });
      return { success: true };
    }),

    assignToEmployee: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      employeeId: z.string().min(1).max(64),
      shiftId: z.string().min(1).max(64).nullable(),
    })).mutation(async ({ input, ctx }) => {
      await db.transaction(async (tx) => {
        if (input.shiftId !== null) {
          const [shift] = await tx.select({ id: schema.hrShifts.id }).from(schema.hrShifts)
            .where(and(
              eq(schema.hrShifts.id, input.shiftId),
              eq(schema.hrShifts.storeId, ctx.user.storeId),
              eq(schema.hrShifts.isActive, true),
            ))
            .limit(1)
            .for("update");
          if (!shift) throw new TRPCError({ code: "BAD_REQUEST", message: "الوردية غير نشطة أو لا تنتمي إلى المتجر" });
        }
        const [employee] = await tx.select({ id: schema.hrEmployees.id }).from(schema.hrEmployees)
          .where(and(
            eq(schema.hrEmployees.id, input.employeeId),
            eq(schema.hrEmployees.storeId, ctx.user.storeId),
            eq(schema.hrEmployees.status, "active"),
            eq(schema.hrEmployees.isArchived, false),
          ))
          .limit(1)
          .for("update");
        if (!employee) throw new TRPCError({ code: "BAD_REQUEST", message: "الموظف غير نشط أو لا ينتمي إلى المتجر" });
        await tx.update(schema.hrEmployees).set({ shiftId: input.shiftId, updatedAt: new Date() })
          .where(and(eq(schema.hrEmployees.id, input.employeeId), eq(schema.hrEmployees.storeId, ctx.user.storeId)));
      });
      return { success: true };
    }),

    bulkAssign: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      employeeIds: z.array(z.string().min(1).max(64)).min(1).max(100)
        .refine((ids) => new Set(ids).size === ids.length, "لا يمكن تكرار الموظف في التعيين الجماعي"),
      shiftId: z.string().min(1).max(64).nullable(),
    })).mutation(async ({ input, ctx }) => {
      await db.transaction(async (tx) => {
        if (input.shiftId !== null) {
          const [shift] = await tx.select({ id: schema.hrShifts.id }).from(schema.hrShifts)
            .where(and(
              eq(schema.hrShifts.id, input.shiftId),
              eq(schema.hrShifts.storeId, ctx.user.storeId),
              eq(schema.hrShifts.isActive, true),
            ))
            .limit(1)
            .for("update");
          if (!shift) throw new TRPCError({ code: "BAD_REQUEST", message: "الوردية غير نشطة أو لا تنتمي إلى المتجر" });
        }
        const employees = await tx.select({ id: schema.hrEmployees.id }).from(schema.hrEmployees)
          .where(and(
            inArray(schema.hrEmployees.id, input.employeeIds),
            eq(schema.hrEmployees.storeId, ctx.user.storeId),
            eq(schema.hrEmployees.status, "active"),
            eq(schema.hrEmployees.isArchived, false),
          ))
          .for("update");
        if (employees.length !== input.employeeIds.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "يوجد موظف غير نشط أو لا ينتمي إلى المتجر" });
        }
        await tx.update(schema.hrEmployees).set({ shiftId: input.shiftId, updatedAt: new Date() })
          .where(and(
            inArray(schema.hrEmployees.id, input.employeeIds),
            eq(schema.hrEmployees.storeId, ctx.user.storeId),
            eq(schema.hrEmployees.status, "active"),
            eq(schema.hrEmployees.isArchived, false),
          ));
      });
      return { success: true };
    }),
  }),

  // ═══════════════════════════════════════════════════════════════
  // REWARDS & PENALTIES
  // ═══════════════════════════════════════════════════════════════
  rewardsPenalties: router({
    list: protectedProcedure.use(requirePermission("hrRewardsView")).input(z.object({
      employeeId: z.string().optional(),
      type: z.enum(["reward", "penalty", "all"]).default("all").optional(),
      fromDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
      toDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    }).refine(value => value.fromDate === undefined || value.toDate === undefined || value.fromDate <= value.toDate, { message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية", path: ["toDate"] }).optional()).query(async ({ input, ctx }) => {
      const conditions = [eq(schema.hrRewardsPenalties.storeId, ctx.user.storeId)];
      if (input?.employeeId) conditions.push(eq(schema.hrRewardsPenalties.employeeId, input.employeeId));
      if (input?.type && input.type !== "all") conditions.push(eq(schema.hrRewardsPenalties.type, input.type));
      if (input?.fromDate) conditions.push(gte(schema.hrRewardsPenalties.date, input.fromDate));
      if (input?.toDate) conditions.push(lte(schema.hrRewardsPenalties.date, input.toDate));
      const results = await db.select().from(schema.hrRewardsPenalties)
        .where(and(...conditions))
        .orderBy(desc(schema.hrRewardsPenalties.date));
      return serializeList(results);
    }),

    get: protectedProcedure.use(requirePermission("hrRewardsView")).input(entityIdInput).query(async ({ input, ctx }) => {
      const [record] = await db.select().from(schema.hrRewardsPenalties)
        .where(and(eq(schema.hrRewardsPenalties.id, input.id), eq(schema.hrRewardsPenalties.storeId, ctx.user.storeId)))
        .limit(1);
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "السجل غير موجود في متجرك" });
      return {
        id: record.id,
        employeeId: record.employeeId,
        employeeName: await employeeNameInStore(ctx.user.storeId, record.employeeId),
        type: record.type,
        amount: record.amount,
        reason: record.reason ?? null,
        date: record.date,
        includedInPayroll: Boolean(record.payrollId),
      };
    }),

    create: protectedProcedure.use(requirePermission("hrRewardsManage")).input(z.object({
      employeeId: z.string(),
      type: z.enum(["reward", "penalty"]),
      amount: hrWholeAmount(1),
      reason: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
    })).mutation(async ({ input, ctx }) => {
      // Tenant boundary: the employee must belong to the caller's store.
      const employeeName = await employeeNameInStore(ctx.user.storeId, input.employeeId);
      if (employeeName === null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "الموظف لا ينتمي إلى المتجر" });
      }
      const id = nanoid();
      await db.insert(schema.hrRewardsPenalties).values({
        id,
        storeId: ctx.user.storeId,
        employeeId: input.employeeId,
        type: input.type,
        amount: input.amount,
        reason: input.reason || null,
        date: input.date,
        performedBy: ctx.user.userId,
      });
      // The notification carries no amount; details open from the bell in a
      // permission-checked dialog. A notification failure must not make the
      // already-saved record look failed (which would invite duplicates).
      try {
        await createHRNotification({
          storeId: ctx.user.storeId,
          recipientId: input.employeeId,
          type: input.type === "reward" ? "reward_recorded" : "penalty_recorded",
          title: input.type === "reward" ? "تسجيل مكافأة" : "تسجيل عقوبة",
          message: `${employeeName} · ${input.date}`,
          relatedEntityId: id,
        });
      } catch (error) {
        console.warn("[HR] reward/penalty notification failed", error instanceof Error ? error.message : error);
      }
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("hrRewardsManage")).input(z.object({
      id: z.string(),
      type: z.enum(["reward", "penalty"]).optional(),
      amount: hrWholeAmount(1).optional(),
      reason: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    })).mutation(async ({ input, ctx }) => {
      const updateData: any = {};
      if (input.type !== undefined) updateData.type = input.type;
      if (input.amount !== undefined) updateData.amount = input.amount;
      if (input.reason !== undefined) updateData.reason = input.reason;
      if (input.date !== undefined) updateData.date = input.date;
      await mutateUnlinkedRewardPenalty(ctx.user.storeId, input.id, "تعديل", async (tx) => {
        await tx.update(schema.hrRewardsPenalties).set(updateData).where(and(
          eq(schema.hrRewardsPenalties.id, input.id),
          eq(schema.hrRewardsPenalties.storeId, ctx.user.storeId),
          sql`${schema.hrRewardsPenalties.payrollId} IS NULL`,
        ));
      });
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("hrRewardsManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await mutateUnlinkedRewardPenalty(ctx.user.storeId, input.id, "حذف", async (tx) => {
        await tx.delete(schema.hrRewardsPenalties).where(and(
          eq(schema.hrRewardsPenalties.id, input.id),
          eq(schema.hrRewardsPenalties.storeId, ctx.user.storeId),
          sql`${schema.hrRewardsPenalties.payrollId} IS NULL`,
        ));
      });
      return { success: true };
    }),

    dashboardOverview: protectedProcedure.use(requirePermission("hrRewardsView")).query(async ({ ctx }) => {
      const now = new Date();
      const year = now.getFullYear();
      const month = now.getMonth() + 1;
      const monthStr = String(month).padStart(2, "0");
      const results = await db.select().from(schema.hrRewardsPenalties)
        .where(and(
          eq(schema.hrRewardsPenalties.storeId, ctx.user.storeId),
          gte(schema.hrRewardsPenalties.date, `${year}-${monthStr}-01`),
          lte(schema.hrRewardsPenalties.date, `${year}-${monthStr}-31`),
        ));
      const totalRewards = results.filter(r => r.type === "reward").reduce((sum, r) => sum + r.amount, 0);
      const totalPenalties = results.filter(r => r.type === "penalty").reduce((sum, r) => sum + r.amount, 0);
      return { totalRewards, totalPenalties, rewardCount: results.filter(r => r.type === "reward").length, penaltyCount: results.filter(r => r.type === "penalty").length };
    }),

    summary: protectedProcedure.use(requirePermission("hrRewardsView")).input(z.object({
      employeeId: z.string(),
      month: z.number().int().min(1).max(12).optional(),
      year: z.number().optional(),
    })).query(async ({ input, ctx }) => {
      const conditions: any[] = [
        eq(schema.hrRewardsPenalties.storeId, ctx.user.storeId),
        eq(schema.hrRewardsPenalties.employeeId, input.employeeId),
      ];
      if (input.month && input.year) {
        const monthStr = String(input.month).padStart(2, "0");
        conditions.push(gte(schema.hrRewardsPenalties.date, `${input.year}-${monthStr}-01`));
        conditions.push(lte(schema.hrRewardsPenalties.date, `${input.year}-${monthStr}-31`));
      }
      const results = await db.select().from(schema.hrRewardsPenalties).where(and(...conditions));
      const totalRewards = results.filter(r => r.type === "reward").reduce((sum, r) => sum + r.amount, 0);
      const totalPenalties = results.filter(r => r.type === "penalty").reduce((sum, r) => sum + r.amount, 0);
      return { totalRewards, totalPenalties, net: totalRewards - totalPenalties, count: results.length };
    }),
  }),

  // ═══════════════════════════════════════════════════════════════
  // OFFICIAL HOLIDAYS
  // ═══════════════════════════════════════════════════════════════
  holidays: router({
    list: protectedProcedure.use(requirePermission("hrHolidaysView")).query(async ({ ctx }) => {
      const holidays = await db.select().from(schema.hrHolidays)
        .where(eq(schema.hrHolidays.storeId, ctx.user.storeId))
        .orderBy(desc(schema.hrHolidays.date));
      return serializeList(holidays);
    }),

    create: protectedProcedure.use(requirePermission("hrHolidaysManage")).input(z.object({
      name: z.string().min(1).max(100).transform(sanitizeInput),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      isRecurring: z.boolean().default(false),
      notes: z.string().max(500).optional(),
    })).mutation(async ({ input, ctx }) => {
      const id = nanoid();
      const recurringMonthDay = input.isRecurring ? input.date.slice(5) : null;
      await db.insert(schema.hrHolidays).values({
        id,
        storeId: ctx.user.storeId,
        name: input.name,
        date: input.date,
        isRecurring: input.isRecurring,
        recurringMonthDay,
        notes: input.notes || null,
      });
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("hrHolidaysManage")).input(z.object({
      id: z.string(),
      name: z.string().min(1).max(100).transform(sanitizeInput).optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      isRecurring: z.boolean().optional(),
      notes: z.string().max(500).optional(),
    })).mutation(async ({ input, ctx }) => {
      const updateData: any = {};
      if (input.name !== undefined) updateData.name = input.name;
      if (input.date !== undefined) {
        updateData.date = input.date;
        if (input.isRecurring) updateData.recurringMonthDay = input.date.slice(5);
      }
      if (input.isRecurring !== undefined) {
        updateData.isRecurring = input.isRecurring;
        if (!input.isRecurring) updateData.recurringMonthDay = null;
      }
      if (input.notes !== undefined) updateData.notes = input.notes;
      await db.update(schema.hrHolidays).set(updateData)
        .where(and(eq(schema.hrHolidays.id, input.id), eq(schema.hrHolidays.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("hrHolidaysManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await db.delete(schema.hrHolidays)
        .where(and(eq(schema.hrHolidays.id, input.id), eq(schema.hrHolidays.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    isHoliday: protectedProcedure.use(requirePermission("hrHolidaysView")).input(z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })).query(async ({ input, ctx }) => {
      const monthDay = input.date.slice(5);
      const holidays = await db.select().from(schema.hrHolidays)
        .where(eq(schema.hrHolidays.storeId, ctx.user.storeId));
      const match = holidays.find(h => h.date === input.date || (h.isRecurring && h.recurringMonthDay === monthDay));
      return { isHoliday: !!match, holiday: match ? serializeDates(match) : null };
    }),
  }),

  // ═══════════════════════════════════════════════════════════════
  // ADVANCE INSTALLMENTS
  // ═══════════════════════════════════════════════════════════════
  installments: router({
    listByAdvance: protectedProcedure.use(requirePermission("hrAdvancesView")).input(z.object({
      advanceId: z.string(),
    })).query(async ({ input, ctx }) => {
      // The parent owns the tenant boundary because installment rows have no storeId.
      const [advance] = await db.select({ id: schema.hrAdvances.id }).from(schema.hrAdvances)
        .where(and(
          eq(schema.hrAdvances.id, input.advanceId),
          eq(schema.hrAdvances.storeId, ctx.user.storeId),
        ))
        .limit(1);
      if (!advance) throw new TRPCError({ code: "NOT_FOUND", message: "السلفة غير موجودة في متجرك" });

      const installments = await db.select().from(schema.hrAdvanceInstallments)
        .where(eq(schema.hrAdvanceInstallments.advanceId, advance.id))
        .orderBy(schema.hrAdvanceInstallments.installmentNumber);
      return serializeList(installments);
    }),

    markPaid: protectedProcedure.use(requirePermission("hrAdvancesManage")).input(z.object({
      requestId: operationRequestId.optional(),
      installmentId: z.string(),
      paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withOperation(tx, ctx.user, "hr.installments.markPaid", input, async () => {
      await lockPayrollFinalizationStore(tx, ctx.user.storeId);
      // Resolve the global child ID to a tenant-scoped parent before mutating either row.
      // Lock the parent first, matching payroll generation's advance-then-installment order.
      const [installmentReference] = await tx.select({ advanceId: schema.hrAdvanceInstallments.advanceId })
        .from(schema.hrAdvanceInstallments)
        .where(eq(schema.hrAdvanceInstallments.id, input.installmentId))
        .limit(1);
      if (!installmentReference) throw new TRPCError({ code: "NOT_FOUND", message: "القسط غير موجود" });

      const [advance] = await tx.select().from(schema.hrAdvances)
        .where(and(
          eq(schema.hrAdvances.id, installmentReference.advanceId),
          eq(schema.hrAdvances.storeId, ctx.user.storeId),
        ))
        .limit(1)
        .for("update");
      if (!advance) throw new TRPCError({ code: "NOT_FOUND", message: "القسط غير موجود في متجرك" });

      const [installment] = await tx.select().from(schema.hrAdvanceInstallments)
        .where(and(
          eq(schema.hrAdvanceInstallments.id, input.installmentId),
          eq(schema.hrAdvanceInstallments.advanceId, advance.id),
        ))
        .limit(1)
        .for("update");
      if (!installment) throw new TRPCError({ code: "NOT_FOUND", message: "القسط غير موجود في متجرك" });
      if (installment.isPaid) throw new TRPCError({ code: "BAD_REQUEST", message: "القسط مدفوع مسبقاً" });

      // Only an approved, still-open advance can be repaid: a pending, rejected or
      // fully deducted advance must never be revived by a repayment.
      if (advance.status !== "approved") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تسديد قسط إلا لسلفة معتمدة غير مسددة" });
      }
      const [funding] = await tx.select().from(hrAdvanceFunding).where(and(eq(hrAdvanceFunding.storeId, ctx.user.storeId), eq(hrAdvanceFunding.advanceId, advance.id))).limit(1);
      if (!funding || funding.reversedAt || funding.amount !== advance.amount || funding.currency !== advance.currency) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "وثّق صرف السلفة أو رصيدها السابق قبل استردادها" });
      const today = businessDate();
      const paidDate = input.paidDate || today;
      // The till row is written now, so a cash repayment can only be dated today;
      // a back-dated or future date would split the till and the journal across days.
      if (paidDate !== today) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "يُسجَّل التسديد النقدي بتاريخ اليوم فقط" });
      }
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: paidDate, executor: tx });
      const isUsd = advance.currency === "USD";
      const repayment = Number(installment.amount);
      if (!Number.isSafeInteger(repayment) || repayment <= 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "مبلغ القسط غير صالح" });
      }
      const [repayingEmployee] = await tx.select({ name: schema.hrEmployees.name }).from(schema.hrEmployees)
        .where(and(eq(schema.hrEmployees.id, advance.employeeId), eq(schema.hrEmployees.storeId, ctx.user.storeId)))
        .limit(1);
      const employeeName = repayingEmployee?.name || "موظف";
      // Money received from the employee must reach the open till. Without a till
      // the repayment is refused rather than recorded as paid with no cash trail.
      const cashTransaction = await addCashTransaction({
        storeId: ctx.user.storeId, userId: ctx.user.userId, transactionType: "advance_repayment", direction: "in",
        amountIQD: isUsd ? 0 : repayment, amountUSD: isUsd ? repayment : 0, currency: advance.currency,
        referenceType: "hr_advance_installment", referenceId: installment.id,
        description: `سداد قسط سلفة ${employeeName} (${installment.installmentNumber ?? ""})`.trim(), executor: tx,
      });
      if (!cashTransaction) {
        throw new TRPCError({ code: "CONFLICT", message: "افتح القاصة أولاً لتسجيل سداد قسط السلفة النقدي" });
      }
      await addJournalEntry({
        storeId: ctx.user.storeId, userId: ctx.user.userId, entryType: "advance_repayment",
        description: `سداد قسط سلفة ${employeeName} — نقدي`,
        debitAmountIQD: isUsd ? 0 : repayment, debitAmountUSD: isUsd ? repayment : 0,
        creditAmountIQD: 0, creditAmountUSD: 0,
        referenceType: "hr_advance_installment", referenceId: installment.id, relatedParty: employeeName, entryDate: paidDate, executor: tx,
      });
      await tx.update(schema.hrAdvanceInstallments).set({
        isPaid: true,
        paidDate,
      }).where(and(
        eq(schema.hrAdvanceInstallments.id, installment.id),
        eq(schema.hrAdvanceInstallments.advanceId, advance.id),
        eq(schema.hrAdvanceInstallments.isPaid, false),
      ));

      const newTotalPaid = advance.totalPaid + installment.amount;
      if (newTotalPaid > advance.amount) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "التسديد يتجاوز رصيد السلفة" });
      const newRemaining = advance.amount - newTotalPaid;
      await tx.update(schema.hrAdvances).set({
        totalPaid: newTotalPaid,
        remainingAmount: newRemaining <= 0 ? 0 : newRemaining,
        status: newRemaining <= 0 ? "deducted" : "approved",
        updatedAt: new Date(),
      }).where(and(
        eq(schema.hrAdvances.id, advance.id),
        eq(schema.hrAdvances.storeId, ctx.user.storeId),
      ));
      return { success: true };
    }))),
  }),

  // ═══════════════════════════════════════════════════════════════
  // NOTIFICATIONS
  // ═══════════════════════════════════════════════════════════════
  notifications: router({
    // These messages can contain attendance, leave, and advance information.
    // Keep the established store-manager workflow, but require explicit HR
    // viewing authority instead of exposing the store-wide feed to any login.
    list: protectedProcedure.use(requirePermission("hrEmployeesView")).input(z.object({
      unreadOnly: z.boolean().default(false).optional(),
    }).optional()).query(async ({ input, ctx }) => {
      // HR notifications are store-level: visible to all HR managers in the store
      const conditions: any[] = [eq(schema.hrNotifications.storeId, ctx.user.storeId)];
      if (input?.unreadOnly) conditions.push(eq(schema.hrNotifications.isRead, false));
      const notifications = await db.select().from(schema.hrNotifications)
        .where(and(...conditions))
        .orderBy(desc(schema.hrNotifications.createdAt))
        .limit(50);
      return serializeList(notifications);
    }),

    markRead: protectedProcedure.use(requirePermission("hrEmployeesView")).input(z.object({
      ids: z.array(z.string()).min(1).max(50),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrNotifications).set({ isRead: true })
        .where(and(
          inArray(schema.hrNotifications.id, input.ids),
          eq(schema.hrNotifications.storeId, ctx.user.storeId)
        ));
      return { success: true };
    }),

    markAllRead: protectedProcedure.use(requirePermission("hrEmployeesView")).mutation(async ({ ctx }) => {
      await db.update(schema.hrNotifications).set({ isRead: true })
        .where(and(
          eq(schema.hrNotifications.storeId, ctx.user.storeId),
          eq(schema.hrNotifications.isRead, false)
        ));
      return { success: true };
    }),

    unreadCount: protectedProcedure.use(requirePermission("hrEmployeesView")).query(async ({ ctx }) => {
      const [result] = await db.select({ count: count() }).from(schema.hrNotifications)
        .where(and(
          eq(schema.hrNotifications.storeId, ctx.user.storeId),
          eq(schema.hrNotifications.isRead, false)
        ));
      return { count: result?.count || 0 };
    }),
  }),
});
