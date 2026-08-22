import { z } from "zod";
import { db, schema } from "./db";
import { eq, and, desc, sql, inArray, gte, lte, count, like } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { sanitizeInput } from "./schemas";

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
      baseSalary: z.number().min(0).default(0),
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
      baseSalary: z.number().min(0).optional(),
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
      await db.update(schema.hrEmployees)
        .set({ ...updates, updatedAt: new Date() })
        .where(and(eq(schema.hrEmployees.id, id), eq(schema.hrEmployees.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("hrEmployeesManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrEmployees)
        .set({ isArchived: true, status: "terminated", updatedAt: new Date() })
        .where(and(eq(schema.hrEmployees.id, input.id), eq(schema.hrEmployees.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    // Dashboard stats
    stats: protectedProcedure.use(requirePermission("hrEmployeesView")).query(async ({ ctx }) => {
      const storeId = ctx.user.storeId;
      const today = new Date().toISOString().split("T")[0];

      const [activeCount] = await db.select({ count: count() }).from(schema.hrEmployees)
        .where(and(eq(schema.hrEmployees.storeId, storeId), eq(schema.hrEmployees.status, "active"), eq(schema.hrEmployees.isArchived, false)));

      const [todayAttendance] = await db.select({ count: count() }).from(schema.hrAttendance)
        .where(and(eq(schema.hrAttendance.storeId, storeId), eq(schema.hrAttendance.date, today), eq(schema.hrAttendance.status, "present")));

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
  }),

  // ─── ATTENDANCE ────────────────────────────────────────────
  attendance: router({
    list: protectedProcedure.use(requirePermission("hrAttendanceView")).input(z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      employeeId: z.string().optional(),
      month: z.number().min(1).max(12).optional(),
      year: z.number().min(2020).max(2100).optional(),
    }).optional()).query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      const today = new Date().toISOString().split("T")[0];
      const date = input?.date || today;

      let conditions: any[] = [eq(schema.hrAttendance.storeId, storeId)];

      if (input?.employeeId) {
        conditions.push(eq(schema.hrAttendance.employeeId, input.employeeId));
        // If viewing specific employee, get range
        if (input?.month && input?.year) {
          const startDate = `${input.year}-${String(input.month).padStart(2, "0")}-01`;
          const endDate = `${input.year}-${String(input.month).padStart(2, "0")}-31`;
          conditions.push(gte(schema.hrAttendance.date, startDate));
          conditions.push(lte(schema.hrAttendance.date, endDate));
        }
      } else {
        // Default: show today's attendance for all employees
        conditions.push(eq(schema.hrAttendance.date, date));
      }

      const records = await db.select().from(schema.hrAttendance)
        .where(and(...conditions))
        .orderBy(desc(schema.hrAttendance.date));

      return serializeList(records);
    }),

    markBulk: protectedProcedure.use(requirePermission("hrAttendanceManage")).input(z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      records: z.array(z.object({
        employeeId: z.string(),
        status: z.enum(["present", "absent", "late", "half_day", "holiday", "day_off"]),
        checkInTime: z.string().max(5).optional(),
        checkOutTime: z.string().max(5).optional(),
        overtimeHours: z.number().min(0).max(24).optional(),
        notes: z.string().max(500).optional(),
      })),
    }).strict()).mutation(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;

      for (const record of input.records) {
        const id = nanoid();
        // Calculate working hours
        let workingHours: string | null = null;
        if (record.checkInTime && record.checkOutTime) {
          const [inH, inM] = record.checkInTime.split(":").map(Number);
          const [outH, outM] = record.checkOutTime.split(":").map(Number);
          const hours = (outH * 60 + outM - inH * 60 - inM) / 60;
          workingHours = Math.max(0, hours).toFixed(1);
        }

        // Upsert: delete existing then insert
        await db.delete(schema.hrAttendance)
          .where(and(
            eq(schema.hrAttendance.storeId, storeId),
            eq(schema.hrAttendance.employeeId, record.employeeId),
            eq(schema.hrAttendance.date, input.date),
          ));

        await db.insert(schema.hrAttendance).values({
          id,
          storeId,
          employeeId: record.employeeId,
          date: input.date,
          status: record.status,
          checkInTime: record.checkInTime || null,
          checkOutTime: record.checkOutTime || null,
          workingHours: workingHours,
          overtimeHours: record.overtimeHours?.toString() || "0",
          notes: record.notes || null,
          markedBy: ctx.user.userId,
        });
      }

      // Send notifications for absent/late employees (deduplicate by employee+date)
      const alertRecords = input.records.filter(r => r.status === "absent" || r.status === "late");
      for (const record of alertRecords) {
        // Check if notification already exists for this employee+date
        const existingAlert = await db.select({ id: schema.hrNotifications.id })
          .from(schema.hrNotifications)
          .where(and(
            eq(schema.hrNotifications.storeId, storeId),
            eq(schema.hrNotifications.recipientId, record.employeeId),
            eq(schema.hrNotifications.type, "attendance_alert"),
            like(schema.hrNotifications.message, `%${input.date}%`),
          ))
          .limit(1);
        if (existingAlert.length === 0) {
          const alertType = record.status === "absent" ? "غياب" : "تأخير";
          await createHRNotification({
            storeId,
            recipientId: record.employeeId,
            type: "attendance_alert",
            title: `تنبيه حضور: ${alertType}`,
            message: `تم تسجيلك ${alertType} بتاريخ ${input.date}${record.notes ? " - " + record.notes : ""}`,
            relatedEntityId: record.employeeId,
          });
        }
      }

      return { success: true, count: input.records.length };
    }),

    // Dashboard attendance overview (aggregate for all employees in current month)
    dashboardOverview: protectedProcedure.use(requirePermission("hrAttendanceView")).query(async ({ ctx }) => {
      const storeId = ctx.user.storeId;
      const now = new Date();
      const year = now.getFullYear();
      const month = now.getMonth() + 1;
      const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
      const endDate = `${year}-${String(month).padStart(2, "0")}-31`;

      const records = await db.select().from(schema.hrAttendance)
        .where(and(
          eq(schema.hrAttendance.storeId, storeId),
          gte(schema.hrAttendance.date, startDate),
          lte(schema.hrAttendance.date, endDate),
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
      month: z.number().min(1).max(12),
      year: z.number().min(2020).max(2100),
    })).query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      const startDate = `${input.year}-${String(input.month).padStart(2, "0")}-01`;
      const endDate = `${input.year}-${String(input.month).padStart(2, "0")}-31`;

      const records = await db.select().from(schema.hrAttendance)
        .where(and(
          eq(schema.hrAttendance.storeId, storeId),
          eq(schema.hrAttendance.employeeId, input.employeeId),
          gte(schema.hrAttendance.date, startDate),
          lte(schema.hrAttendance.date, endDate),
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

    create: protectedProcedure.use(requirePermission("hrLeavesManage")).input(z.object({
      employeeId: z.string(),
      leaveTypeId: z.string(),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      totalDays: z.number().min(1).max(365),
      reason: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
    }).strict()).mutation(async ({ input, ctx }) => {
      const id = nanoid();
      await db.insert(schema.hrLeaveApplications).values({
        id,
        storeId: ctx.user.storeId,
        ...input,
        reason: input.reason || null,
        status: "pending",
      });
      return { id };
    }),

    approve: protectedProcedure.use(requirePermission("hrLeavesManage")).input(z.object({
      id: z.string(),
      comment: z.string().max(500).optional(),
    })).mutation(async ({ input, ctx }) => {
      const [leave] = await db.select().from(schema.hrLeaveApplications)
        .where(and(eq(schema.hrLeaveApplications.id, input.id), eq(schema.hrLeaveApplications.storeId, ctx.user.storeId)));
      if (!leave) throw new TRPCError({ code: "NOT_FOUND" });
      if (leave.status !== "pending") throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن الموافقة على طلب غير معلق" });

      await db.update(schema.hrLeaveApplications).set({
        status: "approved",
        approvedBy: ctx.user.userId,
        approverComment: input.comment || null,
        approvedAt: new Date(),
        updatedAt: new Date(),
      }).where(eq(schema.hrLeaveApplications.id, input.id));

      // Send notification to employee
      await createHRNotification({
        storeId: ctx.user.storeId,
        recipientId: leave.employeeId,
        type: "leave_approved",
        title: "تمت الموافقة على طلب الإجازة",
        message: `تمت الموافقة على طلب إجازتك من ${leave.startDate} إلى ${leave.endDate}${input.comment ? " - " + input.comment : ""}`,
        relatedEntityId: input.id,
      });
      // Update leave balance
      const year = parseInt(leave.startDate.split("-")[0]);
      const [balance] = await db.select().from(schema.hrLeaveBalances)
        .where(and(
          eq(schema.hrLeaveBalances.employeeId, leave.employeeId),
          eq(schema.hrLeaveBalances.leaveTypeId, leave.leaveTypeId),
          eq(schema.hrLeaveBalances.year, year),
        ));

      if (balance) {
        await db.update(schema.hrLeaveBalances).set({
          used: balance.used + leave.totalDays,
          updatedAt: new Date(),
        }).where(eq(schema.hrLeaveBalances.id, balance.id));
      }

      return { success: true };
    }),

    reject: protectedProcedure.use(requirePermission("hrLeavesManage")).input(z.object({
      id: z.string(),
      comment: z.string().max(500).optional(),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrLeaveApplications).set({
        status: "rejected",
        approvedBy: ctx.user.userId,
        approverComment: input.comment || null,
        rejectedAt: new Date(),
        updatedAt: new Date(),
      }).where(and(eq(schema.hrLeaveApplications.id, input.id), eq(schema.hrLeaveApplications.storeId, ctx.user.storeId)));
      // Send rejection notification
      const [rejLeave] = await db.select().from(schema.hrLeaveApplications)
        .where(eq(schema.hrLeaveApplications.id, input.id));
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
      return serializeList(advances);
    }),

    create: protectedProcedure.use(requirePermission("hrAdvancesManage")).input(z.object({
      employeeId: z.string(),
      amount: z.number().min(1),
      currency: z.enum(["IQD", "USD"]).default("IQD"),
      requestDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      reason: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
      numberOfInstallments: z.number().min(1).max(24).default(1),
    })).mutation(async ({ input, ctx }) => {
      const id = nanoid();
      const monthlyInstallment = Math.ceil(input.amount / input.numberOfInstallments);
      await db.insert(schema.hrAdvances).values({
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
      });
      // Generate installment records if more than 1
      if (input.numberOfInstallments > 1) {
        const installments = [];
        const startDate = new Date(input.requestDate);
        for (let i = 0; i < input.numberOfInstallments; i++) {
          const dueDate = new Date(startDate);
          dueDate.setMonth(dueDate.getMonth() + i + 1);
          installments.push({
            id: nanoid(),
            advanceId: id,
            installmentNumber: i + 1,
            amount: i < input.numberOfInstallments - 1 ? monthlyInstallment : input.amount - (monthlyInstallment * (input.numberOfInstallments - 1)),
            dueDate: dueDate.toISOString().split("T")[0],
            isPaid: false,
          });
        }
        await db.insert(schema.hrAdvanceInstallments).values(installments);
      }
      return { id };
    }),

    approve: protectedProcedure.use(requirePermission("hrAdvancesManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrAdvances).set({
        status: "approved",
        approvedBy: ctx.user.userId,
        approvedAt: new Date(),
        updatedAt: new Date(),
      }).where(and(eq(schema.hrAdvances.id, input.id), eq(schema.hrAdvances.storeId, ctx.user.storeId)));
      // Send approval notification
      const [approvedAdv] = await db.select().from(schema.hrAdvances)
        .where(eq(schema.hrAdvances.id, input.id));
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

    reject: protectedProcedure.use(requirePermission("hrAdvancesManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrAdvances).set({
        status: "rejected",
        updatedAt: new Date(),
      }).where(and(eq(schema.hrAdvances.id, input.id), eq(schema.hrAdvances.storeId, ctx.user.storeId)));
      // Send rejection notification
      const [rejAdv] = await db.select().from(schema.hrAdvances)
        .where(eq(schema.hrAdvances.id, input.id));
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
    list: protectedProcedure.use(requirePermission("hrPayrollView")).input(z.object({
      month: z.number().min(1).max(12),
      year: z.number().min(2020).max(2100),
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
      month: z.number().min(1).max(12),
      year: z.number().min(2020).max(2100),
    })).mutation(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      // Check if payroll already exists for this period
      const [existing] = await db.select({ count: count() }).from(schema.hrPayroll)
        .where(and(
          eq(schema.hrPayroll.storeId, storeId),
          eq(schema.hrPayroll.month, input.month),
          eq(schema.hrPayroll.year, input.year),
        ));
      if (existing.count > 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "كشف الرواتب لهذا الشهر موجود بالفعل" });
      }
      // Get all active employees
      const employees = await db.select().from(schema.hrEmployees)
        .where(and(eq(schema.hrEmployees.storeId, storeId), eq(schema.hrEmployees.status, "active"), eq(schema.hrEmployees.isArchived, false)));
      if (employees.length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يوجد موظفين نشطين" });
      }

      const monthStr = String(input.month).padStart(2, "0");
      const startDate = `${input.year}-${monthStr}-01`;
      const endDate = `${input.year}-${monthStr}-31`;

      // ─── 1. Load shifts for employees ───
      const shifts = await db.select().from(schema.hrShifts)
        .where(eq(schema.hrShifts.storeId, storeId));
      const shiftsMap = new Map(shifts.map(s => [s.id, s]));
      const shiftIds = shifts.map(s => s.id);
      const shiftDays = shiftIds.length > 0 ? await db.select().from(schema.hrShiftDays)
        .where(inArray(schema.hrShiftDays.shiftId, shiftIds)) : [];
      const shiftDaysMap = new Map<string, typeof shiftDays>();
      for (const sd of shiftDays) {
        const arr = shiftDaysMap.get(sd.shiftId) || [];
        arr.push(sd);
        shiftDaysMap.set(sd.shiftId, arr);
      }

      // ─── 2. Load holidays for this month ───
      const holidays = await db.select().from(schema.hrHolidays)
        .where(eq(schema.hrHolidays.storeId, storeId));
      const holidayDates = new Set<string>();
      for (const h of holidays) {
        if (h.isRecurring && h.recurringMonthDay) {
          // Check if this month-day falls in the target month
          if (h.recurringMonthDay.startsWith(monthStr.slice(0, 2) + "-") || h.recurringMonthDay.startsWith(monthStr + "-")) {
            holidayDates.add(`${input.year}-${h.recurringMonthDay}`);
          }
        }
        if (h.date >= startDate && h.date <= endDate) {
          holidayDates.add(h.date);
        }
      }

      // ─── 3. Load attendance records ───
      const attendanceRecords = await db.select().from(schema.hrAttendance)
        .where(and(
          eq(schema.hrAttendance.storeId, storeId),
          gte(schema.hrAttendance.date, startDate),
          lte(schema.hrAttendance.date, endDate),
        ));
      // Count absences (excluding holidays) and overtime per employee
      const absencesByEmployee = new Map<string, number>();
      const overtimeByEmployee = new Map<string, number>();
      const lateCountByEmployee = new Map<string, number>();
      for (const rec of attendanceRecords) {
        // Skip holidays - they should not count as absences
        if (holidayDates.has(rec.date)) continue;
        if (rec.status === "absent") {
          absencesByEmployee.set(rec.employeeId, (absencesByEmployee.get(rec.employeeId) || 0) + 1);
        }
        if (rec.status === "late") {
          lateCountByEmployee.set(rec.employeeId, (lateCountByEmployee.get(rec.employeeId) || 0) + 1);
        }
        if (rec.overtimeHours) {
          overtimeByEmployee.set(rec.employeeId, (overtimeByEmployee.get(rec.employeeId) || 0) + parseFloat(rec.overtimeHours));
        }
      }

      // ─── 4. Load rewards & penalties for this month ───
      const rewardsPenalties = await db.select().from(schema.hrRewardsPenalties)
        .where(and(
          eq(schema.hrRewardsPenalties.storeId, storeId),
          gte(schema.hrRewardsPenalties.date, startDate),
          lte(schema.hrRewardsPenalties.date, endDate),
        ));
      const rewardsByEmployee = new Map<string, number>();
      const penaltiesByEmployee = new Map<string, number>();
      const rpIds: string[] = [];
      for (const rp of rewardsPenalties) {
        if (rp.type === "reward") {
          rewardsByEmployee.set(rp.employeeId, (rewardsByEmployee.get(rp.employeeId) || 0) + rp.amount);
        } else {
          penaltiesByEmployee.set(rp.employeeId, (penaltiesByEmployee.get(rp.employeeId) || 0) + rp.amount);
        }
        rpIds.push(rp.id);
      }

      // ─── 5. Load installments due this month ───
      const dueInstallments = await db.select().from(schema.hrAdvanceInstallments)
        .where(and(
          gte(schema.hrAdvanceInstallments.dueDate, startDate),
          lte(schema.hrAdvanceInstallments.dueDate, endDate),
          eq(schema.hrAdvanceInstallments.isPaid, false),
        ));
      // Get advance info to map installments to employees
      const installmentAdvanceIds = Array.from(new Set(dueInstallments.map(i => i.advanceId)));
      let installmentAdvances: any[] = [];
      if (installmentAdvanceIds.length > 0) {
        installmentAdvances = await db.select().from(schema.hrAdvances)
          .where(inArray(schema.hrAdvances.id, installmentAdvanceIds));
      }
      const advanceOwnerMap = new Map(installmentAdvances.map((a: any) => [a.id, a.employeeId]));
      const installmentsByEmployee = new Map<string, number>();
      const installmentIds: string[] = [];
      for (const inst of dueInstallments) {
        const empId = advanceOwnerMap.get(inst.advanceId);
        if (empId) {
          installmentsByEmployee.set(empId, (installmentsByEmployee.get(empId) || 0) + inst.amount);
          installmentIds.push(inst.id);
        }
      }

      // ─── 6. Also load single-payment advances (no installments) ───
      const singleAdvances = await db.select().from(schema.hrAdvances)
        .where(and(
          eq(schema.hrAdvances.storeId, storeId),
          eq(schema.hrAdvances.status, "approved"),
          eq(schema.hrAdvances.numberOfInstallments, 1),
        ));
      const singleAdvancesByEmployee = new Map<string, number>();
      const singleAdvanceIds: string[] = [];
      for (const adv of singleAdvances) {
        singleAdvancesByEmployee.set(adv.employeeId, (singleAdvancesByEmployee.get(adv.employeeId) || 0) + adv.amount);
        singleAdvanceIds.push(adv.id);
      }

      // ─── 7. Generate payroll records ───
      const payrollRecords = employees.map(emp => {
        const baseSalary = emp.baseSalary;
        const shift = emp.shiftId ? shiftsMap.get(emp.shiftId) : null;
        const officialHours = shift ? parseFloat(String(shift.officialHours)) : 8;
        const dailyRate = Math.round(baseSalary / 30);
        const hourlyRate = Math.round(baseSalary / (30 * officialHours));

        // Attendance-based calculations
        const absences = absencesByEmployee.get(emp.id) || 0;
        const overtime = overtimeByEmployee.get(emp.id) || 0;
        const lateCount = lateCountByEmployee.get(emp.id) || 0;

        // Shift-based deductions
        let absenceDeduction = 0;
        let lateDeduction = 0;
        let overtimePay = 0;

        if (shift) {
          // Use shift rules for calculations
          absenceDeduction = absences * dailyRate * parseFloat(String(shift.absentDeductionDays));
          // Late deduction: estimate average late as 30 min per late occurrence
          lateDeduction = lateCount * 30 * shift.lateDeductionPerMinute;
          overtimePay = shift.overtimePricePerHour > 0
            ? Math.round(overtime * shift.overtimePricePerHour)
            : Math.round(overtime * hourlyRate * 1.5);
        } else {
          // Default calculations without shift
          absenceDeduction = absences * dailyRate;
          overtimePay = Math.round(overtime * hourlyRate * 1.5);
        }

        // Rewards & Penalties
        const rewards = rewardsByEmployee.get(emp.id) || 0;
        const penalties = penaltiesByEmployee.get(emp.id) || 0;

        // Advances (installments + single-payment)
        const installmentAmount = installmentsByEmployee.get(emp.id) || 0;
        const singleAdvanceAmount = singleAdvancesByEmployee.get(emp.id) || 0;
        const totalAdvances = installmentAmount + singleAdvanceAmount;

        // Total deductions
        const totalDeductions = absenceDeduction + lateDeduction + penalties;
        // Total bonuses
        const totalBonuses = rewards;

        const netSalary = baseSalary + overtimePay + totalBonuses - totalDeductions - totalAdvances;

        // Build notes
        const deductionParts: string[] = [];
        if (absences > 0) deductionParts.push(`غياب ${absences} يوم`);
        if (lateCount > 0) deductionParts.push(`تأخير ${lateCount} مرة`);
        if (penalties > 0) deductionParts.push(`عقوبات`);
        const bonusParts: string[] = [];
        if (rewards > 0) bonusParts.push(`مكافآت`);

        return {
          id: nanoid(),
          storeId,
          employeeId: emp.id,
          month: input.month,
          year: input.year,
          baseSalary,
          overtimePay,
          bonuses: totalBonuses,
          deductions: totalDeductions,
          advancesDeducted: totalAdvances,
          netSalary: Math.max(0, netSalary),
          currency: emp.salaryCurrency,
          status: "draft" as const,
          deductionNotes: deductionParts.length > 0 ? deductionParts.join(" | ") : null,
          bonusNotes: bonusParts.length > 0 ? bonusParts.join(" | ") : null,
        };
      });

      // Batch insert payroll
      await db.insert(schema.hrPayroll).values(payrollRecords);

      // ─── 8. Mark installments as paid ───
      if (installmentIds.length > 0) {
        const today = new Date().toISOString().split("T")[0];
        await db.update(schema.hrAdvanceInstallments).set({
          isPaid: true,
          paidDate: today,
        }).where(inArray(schema.hrAdvanceInstallments.id, installmentIds));
        // Update advance totalPaid
        for (const adv of installmentAdvances) {
          const paidAmount = dueInstallments
            .filter(i => i.advanceId === adv.id)
            .reduce((sum, i) => sum + i.amount, 0);
          const newTotalPaid = (adv.totalPaid || 0) + paidAmount;
          const newRemaining = Math.max(0, adv.amount - newTotalPaid);
          await db.update(schema.hrAdvances).set({
            totalPaid: newTotalPaid,
            remainingAmount: newRemaining,
            status: newRemaining <= 0 ? "deducted" : "approved",
            updatedAt: new Date(),
          }).where(eq(schema.hrAdvances.id, adv.id));
        }
      }

      // ─── 9. Mark single-payment advances as deducted ───
      if (singleAdvanceIds.length > 0) {
        await db.update(schema.hrAdvances).set({ status: "deducted", updatedAt: new Date() })
          .where(inArray(schema.hrAdvances.id, singleAdvanceIds));
      }

      // ─── 10. Link rewards/penalties to payroll ───
      if (rpIds.length > 0) {
        // Mark them as linked (we don't have individual payroll IDs per employee here,
        // but we mark them as processed for this period)
        await db.update(schema.hrRewardsPenalties).set({
          payrollId: payrollRecords[0]?.id || "batch-" + input.year + "-" + input.month,
        }).where(inArray(schema.hrRewardsPenalties.id, rpIds));
      }

      return { success: true, count: payrollRecords.length };
    }),

    // Update individual payroll record (add bonuses, adjust deductions)
    update: protectedProcedure.use(requirePermission("hrPayrollManage")).input(z.object({
      id: z.string(),
      bonuses: z.number().min(0).optional(),
      deductions: z.number().min(0).optional(),
      bonusNotes: z.string().max(500).optional(),
      deductionNotes: z.string().max(500).optional(),
      notes: z.string().max(500).optional(),
    }).strict()).mutation(async ({ input, ctx }) => {
      const { id, ...updates } = input;
      const [record] = await db.select().from(schema.hrPayroll)
        .where(and(eq(schema.hrPayroll.id, id), eq(schema.hrPayroll.storeId, ctx.user.storeId)));
      if (!record) throw new TRPCError({ code: "NOT_FOUND" });
      if (record.status === "paid") throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تعديل راتب تم صرفه" });

      const bonuses = updates.bonuses ?? record.bonuses;
      const deductions = updates.deductions ?? record.deductions;
      const netSalary = record.baseSalary + record.overtimePay + bonuses - deductions - record.advancesDeducted;

      await db.update(schema.hrPayroll).set({
        ...updates,
        bonuses,
        deductions,
        netSalary: Math.max(0, netSalary),
        updatedAt: new Date(),
      }).where(eq(schema.hrPayroll.id, id));
      return { success: true };
    }),

    // Confirm payroll (lock it)
    confirm: protectedProcedure.use(requirePermission("hrPayrollManage")).input(z.object({
      month: z.number().min(1).max(12),
      year: z.number().min(2020).max(2100),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrPayroll).set({ status: "confirmed", updatedAt: new Date() })
        .where(and(
          eq(schema.hrPayroll.storeId, ctx.user.storeId),
          eq(schema.hrPayroll.month, input.month),
          eq(schema.hrPayroll.year, input.year),
          eq(schema.hrPayroll.status, "draft"),
        ));
      return { success: true };
    }),

    // Mark as paid
    markPaid: protectedProcedure.use(requirePermission("hrPayrollManage")).input(z.object({
      ids: z.array(z.string()).min(1).max(100),
      paymentMethod: z.enum(["cash", "bank_transfer"]).default("cash"),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrPayroll).set({
        status: "paid",
        paidAt: new Date(),
        paidBy: ctx.user.userId,
        paymentMethod: input.paymentMethod,
        updatedAt: new Date(),
      }).where(and(
        inArray(schema.hrPayroll.id, input.ids),
        eq(schema.hrPayroll.storeId, ctx.user.storeId),
      ));
      return { success: true };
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
      return serializeList(shifts);
    }),

    getById: protectedProcedure.use(requirePermission("hrShiftsView")).input(z.object({
      id: z.string(),
    })).query(async ({ input, ctx }) => {
      const [shift] = await db.select().from(schema.hrShifts)
        .where(and(eq(schema.hrShifts.id, input.id), eq(schema.hrShifts.storeId, ctx.user.storeId)));
      if (!shift) throw new TRPCError({ code: "NOT_FOUND", message: "الشفت غير موجود" });
      const days = await db.select().from(schema.hrShiftDays)
        .where(eq(schema.hrShiftDays.shiftId, input.id));
      return { ...serializeDates(shift), days };
    }),

    create: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      name: z.string().min(1).max(100).transform(sanitizeInput),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      endTime: z.string().regex(/^\d{2}:\d{2}$/),
      allowedDelayMinutes: z.number().min(0).max(120).default(0),
      overtimeStartAfterMinutes: z.number().min(0).max(240).default(0),
      overtimePricePerHour: z.number().min(0).default(0),
      lateDeductionPerMinute: z.number().min(0).default(0),
      earlyLeaveDeductionPerMinute: z.number().min(0).default(0),
      absentDeductionDays: z.number().min(0).max(5).default(1),
      officialHours: z.number().min(1).max(24).default(8),
      breakDurationMinutes: z.number().min(0).max(120).default(0),
      notes: z.string().max(500).optional(),
      days: z.array(z.object({
        dayOfWeek: z.number().min(0).max(6),
        isWorkDay: z.boolean(),
        customStartTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        customEndTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        customOfficialHours: z.number().min(1).max(24).optional(),
      })).optional(),
    })).mutation(async ({ input, ctx }) => {
      const id = nanoid();
      await db.insert(schema.hrShifts).values({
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
        await db.insert(schema.hrShiftDays).values(
          input.days.map(d => ({
            id: nanoid(),
            shiftId: id,
            dayOfWeek: d.dayOfWeek,
            isWorkDay: d.isWorkDay,
            customStartTime: d.customStartTime || null,
            customEndTime: d.customEndTime || null,
            customOfficialHours: d.customOfficialHours ? String(d.customOfficialHours) : null,
          }))
        );
      }
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      id: z.string(),
      name: z.string().min(1).max(100).transform(sanitizeInput).optional(),
      startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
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
      days: z.array(z.object({
        dayOfWeek: z.number().min(0).max(6),
        isWorkDay: z.boolean(),
        customStartTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        customEndTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        customOfficialHours: z.number().min(1).max(24).optional(),
      })).optional(),
    })).mutation(async ({ input, ctx }) => {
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
      await db.update(schema.hrShifts).set(updateData)
        .where(and(eq(schema.hrShifts.id, input.id), eq(schema.hrShifts.storeId, ctx.user.storeId)));
      if (input.days) {
        await db.delete(schema.hrShiftDays).where(eq(schema.hrShiftDays.shiftId, input.id));
        if (input.days.length > 0) {
          await db.insert(schema.hrShiftDays).values(
            input.days.map(d => ({
              id: nanoid(),
              shiftId: input.id,
              dayOfWeek: d.dayOfWeek,
              isWorkDay: d.isWorkDay,
              customStartTime: d.customStartTime || null,
              customEndTime: d.customEndTime || null,
              customOfficialHours: d.customOfficialHours ? String(d.customOfficialHours) : null,
            }))
          );
        }
      }
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrEmployees).set({ shiftId: null })
        .where(and(eq(schema.hrEmployees.shiftId, input.id), eq(schema.hrEmployees.storeId, ctx.user.storeId)));
      await db.delete(schema.hrShiftDays).where(eq(schema.hrShiftDays.shiftId, input.id));
      await db.delete(schema.hrShifts)
        .where(and(eq(schema.hrShifts.id, input.id), eq(schema.hrShifts.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    assignToEmployee: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      employeeId: z.string(),
      shiftId: z.string().nullable(),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrEmployees).set({ shiftId: input.shiftId, updatedAt: new Date() })
        .where(and(eq(schema.hrEmployees.id, input.employeeId), eq(schema.hrEmployees.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    bulkAssign: protectedProcedure.use(requirePermission("hrShiftsManage")).input(z.object({
      employeeIds: z.array(z.string()).min(1).max(100),
      shiftId: z.string().nullable(),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrEmployees).set({ shiftId: input.shiftId, updatedAt: new Date() })
        .where(and(
          inArray(schema.hrEmployees.id, input.employeeIds),
          eq(schema.hrEmployees.storeId, ctx.user.storeId)
        ));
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
      fromDate: z.string().optional(),
      toDate: z.string().optional(),
    }).optional()).query(async ({ input, ctx }) => {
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

    create: protectedProcedure.use(requirePermission("hrRewardsManage")).input(z.object({
      employeeId: z.string(),
      type: z.enum(["reward", "penalty"]),
      amount: z.number().min(1),
      reason: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })).mutation(async ({ input, ctx }) => {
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
      return { id };
    }),

    update: protectedProcedure.use(requirePermission("hrRewardsManage")).input(z.object({
      id: z.string(),
      type: z.enum(["reward", "penalty"]).optional(),
      amount: z.number().min(1).optional(),
      reason: z.string().max(500).optional().transform(v => v ? sanitizeInput(v) : v),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })).mutation(async ({ input, ctx }) => {
      const updateData: any = {};
      if (input.type !== undefined) updateData.type = input.type;
      if (input.amount !== undefined) updateData.amount = input.amount;
      if (input.reason !== undefined) updateData.reason = input.reason;
      if (input.date !== undefined) updateData.date = input.date;
      await db.update(schema.hrRewardsPenalties).set(updateData)
        .where(and(eq(schema.hrRewardsPenalties.id, input.id), eq(schema.hrRewardsPenalties.storeId, ctx.user.storeId)));
      return { success: true };
    }),

    delete: protectedProcedure.use(requirePermission("hrRewardsManage")).input(z.object({
      id: z.string(),
    })).mutation(async ({ input, ctx }) => {
      await db.delete(schema.hrRewardsPenalties)
        .where(and(eq(schema.hrRewardsPenalties.id, input.id), eq(schema.hrRewardsPenalties.storeId, ctx.user.storeId)));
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
      month: z.number().min(1).max(12).optional(),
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
    })).query(async ({ input }) => {
      const installments = await db.select().from(schema.hrAdvanceInstallments)
        .where(eq(schema.hrAdvanceInstallments.advanceId, input.advanceId))
        .orderBy(schema.hrAdvanceInstallments.installmentNumber);
      return serializeList(installments);
    }),

    markPaid: protectedProcedure.use(requirePermission("hrAdvancesManage")).input(z.object({
      installmentId: z.string(),
      paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })).mutation(async ({ input }) => {
      const [installment] = await db.select().from(schema.hrAdvanceInstallments)
        .where(eq(schema.hrAdvanceInstallments.id, input.installmentId));
      if (!installment) throw new TRPCError({ code: "NOT_FOUND", message: "القسط غير موجود" });
      if (installment.isPaid) throw new TRPCError({ code: "BAD_REQUEST", message: "القسط مدفوع مسبقاً" });
      await db.update(schema.hrAdvanceInstallments).set({
        isPaid: true,
        paidDate: input.paidDate || new Date().toISOString().split("T")[0],
      }).where(eq(schema.hrAdvanceInstallments.id, input.installmentId));
      // Update advance totals
      const [advance] = await db.select().from(schema.hrAdvances)
        .where(eq(schema.hrAdvances.id, installment.advanceId));
      if (advance) {
        const newTotalPaid = advance.totalPaid + installment.amount;
        const newRemaining = advance.amount - newTotalPaid;
        await db.update(schema.hrAdvances).set({
          totalPaid: newTotalPaid,
          remainingAmount: newRemaining <= 0 ? 0 : newRemaining,
          status: newRemaining <= 0 ? "deducted" : "approved",
          updatedAt: new Date(),
        }).where(eq(schema.hrAdvances.id, installment.advanceId));
      }
      return { success: true };
    }),
  }),

  // ═══════════════════════════════════════════════════════════════
  // NOTIFICATIONS
  // ═══════════════════════════════════════════════════════════════
  notifications: router({
    list: protectedProcedure.input(z.object({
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

    markRead: protectedProcedure.input(z.object({
      ids: z.array(z.string()).min(1).max(50),
    })).mutation(async ({ input, ctx }) => {
      await db.update(schema.hrNotifications).set({ isRead: true })
        .where(and(
          inArray(schema.hrNotifications.id, input.ids),
          eq(schema.hrNotifications.storeId, ctx.user.storeId)
        ));
      return { success: true };
    }),

    markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
      await db.update(schema.hrNotifications).set({ isRead: true })
        .where(and(
          eq(schema.hrNotifications.storeId, ctx.user.storeId),
          eq(schema.hrNotifications.isRead, false)
        ));
      return { success: true };
    }),

    unreadCount: protectedProcedure.query(async ({ ctx }) => {
      const [result] = await db.select({ count: count() }).from(schema.hrNotifications)
        .where(and(
          eq(schema.hrNotifications.storeId, ctx.user.storeId),
          eq(schema.hrNotifications.isRead, false)
        ));
      return { count: result?.count || 0 };
    }),
  }),
});
