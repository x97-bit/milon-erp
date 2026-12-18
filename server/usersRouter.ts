import { z } from "zod";
import { sanitizeInput } from "./schemas";
import { db, schema } from "./db";
import { eq, desc, sql, and, inArray, ne } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, publicProcedure, protectedProcedure, adminProcedure, clearPrincipalCache, liveSessionProcedure } from "./trpc";
import { requirePermission, requireStoreAdmin, clearPermissionsCache } from "./permissionMiddleware";
import { hashPassword, verifyPassword, generateToken, setSessionCookie, clearSessionCookie, checkLoginRateLimit, resetLoginRateLimit, logAuditEvent, getRealClientIp, credentialVersion, revokePrincipalSessions, revokeSession, type TokenPayload } from "./auth";
import { loginAddressBucket, accountLoginGuard } from "./loginThrottle";
import bcrypt from "bcryptjs";
import { passwordChangeRateLimit } from "./middleware/trpcRateLimit";
import { canManageEmployeePermissions, canViewStoreEmployee } from "./permissionAccess";
import {
  buildNewEmployeePermissions, createRestrictedEmployeePermissions,
  DELEGABLE_EMPLOYEE_PERMISSION_KEYS, enabledEmployeePermissionKeys,
  OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS, pickDelegableEmployeePermissions,
  type DelegableEmployeePermission, type OwnerOnlyEmployeePermission,
} from "../shared/employeePermissions";
import { resolveStoreTrialStatus } from "../shared/trial";
import { describeAttemptedIdentifier } from "./loginAudit";
import { newPasswordSchema } from "../shared/passwordPolicy";
import { pickEffectiveSubscription } from "./subscriptionEffective";
import { subscriptionAccessStatus, subscriptionExpiryOrigin, usableSubscriptionDate } from "./subscriptionAccess";
import { timingSafeEqual } from "crypto";
import { businessDate } from "../shared/businessDate";
import { isPinnedPlatformOwner } from "./platformIdentity";
import { guardedPlatformAccountChange } from "./platformAccountGuard";

// ============ USERS & PERMISSIONS ROUTER ============

/**
 * Optional permission choices sent with a new employee account. Only keys the
 * store owner may delegate are accepted. Strict input rejects unknown keys and
 * owner-only true values; legacy owner-only false values are harmlessly ignored.
 */
const delegableEmployeePermissionShape = Object.fromEntries(
  DELEGABLE_EMPLOYEE_PERMISSION_KEYS.map(key => [key, z.boolean().optional()]),
) as Record<DelegableEmployeePermission, z.ZodOptional<z.ZodBoolean>>;

// Older editors send every historical column, including owner-only flags set
// to false. Accept that harmless representation, then discard it before any
// write. A true owner-only value and every unknown key still fail strict input
// validation; existing legacy owner-only grants are never mass-cleared.
const legacyOwnerOnlyFalsePermissionShape = Object.fromEntries(
  OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS.map(key => [key, z.literal(false).optional()]),
) as Record<OwnerOnlyEmployeePermission, z.ZodOptional<z.ZodLiteral<false>>>;

const employeePermissionGrantsSchema = z.object({
  ...delegableEmployeePermissionShape,
  ...legacyOwnerOnlyFalsePermissionShape,
}).strict();

/**
 * Validates the business identity before a login account is attached to it.
 * Database uniqueness protects races; this adds tenant-aware validation and
 * actionable Arabic errors before the write happens.
 */
async function assertEmployeeProfileCanBeLinked(
  executor: any,
  params: { employeeId: string; storeId: string; excludingUserId?: string }
) {
  const [employee] = await executor.select().from(schema.hrEmployees)
    .where(and(
      eq(schema.hrEmployees.id, params.employeeId),
      eq(schema.hrEmployees.storeId, params.storeId),
    ))
    .limit(1);

  if (!employee) {
    throw new TRPCError({ code: "FORBIDDEN", message: "ملف الموظف لا ينتمي إلى متجرك أو غير موجود" });
  }
  if (employee.isArchived || employee.status !== "active") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن ربط حساب بملف موظف موقوف أو منتهٍ أو مؤرشف" });
  }

  const linkConditions = [eq(schema.users.employeeId, params.employeeId)];
  if (params.excludingUserId) {
    linkConditions.push(ne(schema.users.openId, params.excludingUserId));
  }
  const [linkedAccount] = await executor.select({ openId: schema.users.openId })
    .from(schema.users)
    .where(and(...linkConditions))
    .limit(1);

  if (linkedAccount) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "هذا الملف مرتبط مسبقاً بحساب دخول آخر" });
  }

  return employee;
}

async function getPermissionSnapshot(targetUserId: string) {
  const [perms] = await db.select().from(schema.userPermissions).where(eq(schema.userPermissions.userId, targetUserId));
  if (!perms) {
    return {
      userId: targetUserId,
      ...createRestrictedEmployeePermissions(),
    };
  }

  return {
    userId: perms.userId,
    salesView: perms.salesView,
    salesAdd: perms.salesAdd,
    salesEdit: perms.salesEdit,
    salesDelete: perms.salesDelete,
    inventoryView: perms.inventoryView,
    inventoryManage: perms.inventoryManage,
    purchasesView: perms.purchasesView,
    purchasesManage: perms.purchasesManage,
    suppliersView: perms.suppliersView,
    suppliersManage: perms.suppliersManage,
    maintenanceView: perms.maintenanceView,
    maintenanceManage: perms.maintenanceManage,
    maintenanceReceive: perms.maintenanceReceive ?? perms.maintenanceManage ?? false,
    maintenanceDiagnose: perms.maintenanceDiagnose ?? perms.maintenanceManage ?? false,
    maintenanceParts: perms.maintenanceParts ?? perms.maintenanceManage ?? false,
    maintenancePrice: perms.maintenancePrice ?? perms.maintenanceManage ?? false,
    maintenanceComplete: perms.maintenanceComplete ?? perms.maintenanceManage ?? false,
    maintenanceQa: perms.maintenanceQa ?? perms.maintenanceManage ?? false,
    maintenanceFinancialDelivery: perms.maintenanceFinancialDelivery ?? perms.maintenanceManage ?? false,
    maintenanceCancel: perms.maintenanceCancel ?? perms.maintenanceManage ?? false,
    accessoriesView: perms.accessoriesView,
    accessoriesManage: perms.accessoriesManage,
    accountingView: perms.accountingView,
    accountingManage: perms.accountingManage,
    journalView: perms.journalView === true,
    cashRegisterOperate: perms.cashRegisterOperate === true,
    returnsView: perms.returnsView,
    returnsManage: perms.returnsManage,
    debtsView: perms.debtsView,
    debtsManage: perms.debtsManage,
    installmentsView: perms.installmentsView,
    installmentsManage: perms.installmentsManage,
    loyaltyView: perms.loyaltyView,
    loyaltyManage: perms.loyaltyManage,
    gamesView: perms.gamesView,
    gamesManage: perms.gamesManage,
    usersView: perms.usersView,
    usersManage: perms.usersManage,
    reportsView: perms.reportsView,
    settingsAccess: perms.settingsAccess,
    trashAccess: perms.trashAccess,
    backupAccess: perms.backupAccess,
    hrView: perms.hrView,
    hrManage: perms.hrManage,
    hrEmployeesView: perms.hrEmployeesView,
    hrEmployeesManage: perms.hrEmployeesManage,
    hrAttendanceView: perms.hrAttendanceView,
    hrAttendanceManage: perms.hrAttendanceManage,
    hrLeavesView: perms.hrLeavesView,
    hrLeavesManage: perms.hrLeavesManage,
    hrAdvancesView: perms.hrAdvancesView,
    hrAdvancesManage: perms.hrAdvancesManage,
    hrPayrollView: perms.hrPayrollView,
    hrPayrollManage: perms.hrPayrollManage,
    hrShiftsView: perms.hrShiftsView,
    hrShiftsManage: perms.hrShiftsManage,
    hrRewardsView: perms.hrRewardsView,
    hrRewardsManage: perms.hrRewardsManage,
    hrHolidaysView: perms.hrHolidaysView,
    hrHolidaysManage: perms.hrHolidaysManage,
  };
}

export const usersRouter = router({
  login: publicProcedure.input(z.object({
    username: z.string().trim().min(1).max(320),
    password: z.string().min(1),
    rememberMe: z.boolean().optional().default(false),
  }).strict()).mutation(async ({ input, ctx }) => {
    // Rate limiting check - the address is the verified client address (SEC-01), never a raw header.
    const addressBucket = loginAddressBucket(ctx.req);
    const clientIp = addressBucket.ip;
    const rateCheck = checkLoginRateLimit(clientIp, { limit: addressBucket.limit });
    if (!rateCheck.allowed) {
      throw new TRPCError({ 
        code: "TOO_MANY_REQUESTS", 
        message: `محاولات كثيرة - انتظر ${rateCheck.retryAfter || 60} ثانية` 
      });
    }
    // Per-account backoff so a guess spread over many addresses is still slowed down.
    const accountKey = accountLoginGuard.key("user", input.username);
    const accountCheck = accountLoginGuard.check(accountKey);
    if (!accountCheck.allowed) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: `محاولات كثيرة - انتظر ${accountCheck.retryAfter || 60} ثانية`
      });
    }
    const rawIdentifier = input.username.trim();
    const identifier = rawIdentifier.includes("@") ? rawIdentifier.toLowerCase() : rawIdentifier;
    let [user] = await db.select().from(schema.users).where(eq(schema.users.username, identifier)).limit(1);
    if (!user && identifier.includes("@")) {
      const emailMatches = await db.select().from(schema.users).where(eq(schema.users.email, identifier)).limit(2);
      if (emailMatches.length === 1) user = emailMatches[0];
    }
    
    if (!user) {
      accountLoginGuard.fail(accountKey);
      // Log failed attempt
      await logAuditEvent({
        userId: 'unknown',
        storeId: 'unknown',
        action: 'login_failed',
        resource: 'auth',
        details: { message: "Failed login attempt: unknown identifier", ...describeAttemptedIdentifier(input.username) },
        ipAddress: clientIp,
      });
      throw new TRPCError({ code: "UNAUTHORIZED", message: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    
    // Verify password - support both bcrypt hashed and plain text (legacy)
    let passwordValid = false;
    const userPassword = user.password || '';
    let verifiedCredential = userPassword;
    let revokedAt = 0;
    if (userPassword.startsWith('$2')) {
      // bcrypt hashed password
      passwordValid = await bcrypt.compare(input.password, userPassword);
    } else {
      // Existing legacy records are upgraded on their one successful login.
      // A reset campaign is still required before this compatibility path can
      // be removed without unexpectedly locking accounts.
      const supplied = Buffer.from(input.password, "utf8");
      const stored = Buffer.from(userPassword, "utf8");
      passwordValid = supplied.length === stored.length && timingSafeEqual(supplied, stored);
      if (passwordValid) {
        const hashed = await bcrypt.hash(input.password, 12);
        await db.update(schema.users).set({ password: hashed }).where(eq(schema.users.openId, user.openId));
        verifiedCredential = hashed;
        revokedAt = await revokePrincipalSessions(user.openId);
      }
    }
    
    if (!passwordValid) {
      accountLoginGuard.fail(accountKey);
      await logAuditEvent({
        userId: user.openId,
        storeId: user.storeId || 'unknown',
        action: 'login_failed',
        resource: 'auth',
        details: { message: 'Invalid password' },
        ipAddress: clientIp,
      });
      throw new TRPCError({ code: "UNAUTHORIZED", message: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    
    if (!user.isActive) {
      throw new TRPCError({ code: "FORBIDDEN", message: "الحساب معطل - تواصل مع المدير" });
    }

    if (user.role !== "admin" && user.role !== "root" && !isPinnedPlatformOwner(user.openId)) {
      const [store] = await db.select({ isActive: schema.stores.isActive })
        .from(schema.stores)
        .where(eq(schema.stores.id, user.storeId))
        .limit(1);
      if (!store || store.isActive !== true) {
        throw new TRPCError({ code: "FORBIDDEN", message: "STORE_DISABLED" });
      }
    }

    // Reset rate limit on successful login
    resetLoginRateLimit(clientIp);
    accountLoginGuard.clear(accountKey);
    
    // Generate JWT token
    const token = generateToken({
      userId: user.openId,
      storeId: user.storeId || user.openId,
      role: user.role as 'admin' | 'user' | 'root',
      name: user.displayName || user.username || 'user',
      credentialVersion: credentialVersion(verifiedCredential),
      sessionIssuedAt: Math.max(Date.now(), revokedAt + 1),
    });
    
    // Set secure HTTP-only cookie (persistent if Remember Me is enabled)
    if (ctx.res) {
      setSessionCookie(ctx.res, token, input.rememberMe);
    }
    
    const initialPermissionsPromise = user.role === "user"
      ? getPermissionSnapshot(user.openId)
      : Promise.resolve(null);

    // These writes and the employee permission snapshot are independent after
    // credentials have been verified, so run them together before responding.
    const [, , initialPermissions] = await Promise.all([
      db.update(schema.users).set({ lastLogin: new Date(), lastSignedIn: new Date() }).where(eq(schema.users.openId, user.openId)),
      logAuditEvent({
        userId: user.openId,
        storeId: user.storeId || user.openId,
        action: 'login_success',
        resource: 'auth',
        details: { message: `User ${user.username} logged in` },
        ipAddress: clientIp,
      }),
      initialPermissionsPromise,
    ]);
    
    return {
      success: true,
      // SECURITY: Token is no longer returned to the client.
      // Auth relies exclusively on the HttpOnly session cookie to prevent XSS token theft.
      user: {
        openId: user.openId,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        platformOwner: isPinnedPlatformOwner(user.openId),
        storeName: user.storeName,
        storeId: user.storeId || user.openId,
        logoUrl: user.logoUrl,
      },
      permissions: initialPermissions,
    };
  }),

  // Logout - clear session cookie
  // Logout requires a live authenticated session to prevent session manipulation, but NOT an active
  // subscription: a user of an expired, frozen or cancelled store must still be able to sign out.
  logout: liveSessionProcedure.mutation(async ({ ctx }) => {
    // Revoke before returning success; clearing the browser cookie alone leaves
    // an Authorization-header token usable until its JWT expiry.
    await revokeSession(ctx.user);
    await clearPrincipalCache(ctx.user.userId);
    if (ctx.res) {
      clearSessionCookie(ctx.res);
    }
    if (ctx.user) {
      await logAuditEvent({
        userId: ctx.user.userId,
        storeId: ctx.user.storeId,
        action: 'logout',
        resource: 'auth',
        details: { message: `User ${ctx.user.name} logged out` },
        ipAddress: (ctx.req as any)?.ip || 'unknown',
      });
    }
    return { success: true };
  }),

  // Current session: live check (password binding, active account), no subscription gate
  me: liveSessionProcedure.query(async ({ ctx }) => {
    if (!ctx.user) {
      // SECURITY: NOT_FOUND to prevent API enumeration
      throw new TRPCError({ code: "NOT_FOUND", message: "يجب تسجيل الدخول أولاً" });
    }
    const [user] = await db.select().from(schema.users).where(eq(schema.users.openId, ctx.user.userId));
    if (!user || !user.isActive) {
      throw new TRPCError({ code: "NOT_FOUND", message: "جلسة غير صالحة" });
    }
    return {
      openId: user.openId,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      platformOwner: isPinnedPlatformOwner(user.openId),
      storeName: user.storeName,
      storeId: user.storeId || user.openId,
      logoUrl: user.logoUrl,
    };
  }),
  // Check subscription status for the current user's store
  checkSubscription: liveSessionProcedure.query(async ({ ctx }) => {
    if (!ctx.user) {
      // SECURITY: NOT_FOUND to prevent API enumeration
      throw new TRPCError({ code: "NOT_FOUND", message: "يجب تسجيل الدخول أولاً" });
    }
    const identity = {
      actorId: ctx.user.userId,
      storeId: ctx.user.storeId,
      audience: ctx.user.role === "admin" || ctx.user.role === "root" || isPinnedPlatformOwner(ctx.user.userId) ? "platform" as const
        : ctx.user.role === "store_admin" ? "owner" as const : "employee" as const,
    };
    // Match the protected guard's existing platform exemption.
    if (identity.audience === "platform") {
      return { ...identity, status: "active" as const, reason: null as string | null, endDate: null, storeName: null, expiryOrigin: "unknown" as const };
    }
    const storeId = ctx.user.storeId;
    if (!storeId || storeId === "default") {
      return { ...identity, status: "active" as const, reason: null as string | null, endDate: null, storeName: null, expiryOrigin: "unknown" as const };
    }
    // Optional display metadata is independent of the authoritative entitlement
    // read. Its failure still only omits the name; subscription errors propagate.
    const [storeName, subscriptionRows] = await Promise.all([
      (async (): Promise<string | null> => {
        try {
          const [store] = await db.select().from(schema.stores).where(eq(schema.stores.id, storeId)).limit(1);
          return store?.name ?? null;
        } catch { return null; }
      })(),
      db.select().from(schema.subscriptions).where(eq(schema.subscriptions.storeId, storeId)),
    ]);
    const subscription = pickEffectiveSubscription(subscriptionRows as any[]);
    // Verification reads authoritative rows, never the entitlement cache. Existing
    // administrator mutations invalidate that cache when the actual write completes.
    const status = subscriptionAccessStatus(subscription);
    const expiryOrigin = subscriptionExpiryOrigin(subscription);
    // There is no public-reason field or publication approval in the current schema.
    // Internal freeform notes must never become suspension/expiry copy.
    return { ...identity, status, reason: null as string | null, endDate: usableSubscriptionDate(subscription?.endDate), storeName, expiryOrigin };
  }),

  // Free-trial countdown for the dashboard banner: store owners only, own store only, server clock.
  // Returns null when the store is not on a running trial (paid plan, no subscription, super admin).
  trialStatus: protectedProcedure.use(requireStoreAdmin()).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    if (ctx.user.role === "admin" || !storeId || storeId === "default") return null;
    const rows = await db
      .select({
        plan: schema.subscriptions.plan,
        status: schema.subscriptions.status,
        startDate: schema.subscriptions.startDate,
        endDate: schema.subscriptions.endDate,
      })
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.storeId, storeId));
    return resolveStoreTrialStatus(rows);
  }),

  list: protectedProcedure.use(requireStoreAdmin()).query(async ({ ctx }) => {
    // SECURITY (store isolation): this is the store's staff list. Every caller,
    // including a platform administrator account that is attached to a store,
    // sees only regular employee accounts of its own store. Cross-store user
    // administration is served exclusively by superAdmin.listAllUsers.
    const baseSelect = {
      openId: schema.users.openId,
      username: schema.users.username,
      displayName: schema.users.displayName,
      role: schema.users.role,
      isActive: schema.users.isActive,
      lastLogin: schema.users.lastLogin,
      createdAt: schema.users.createdAt,
      storeName: schema.users.storeName,
      storeId: schema.users.storeId,
      employeeId: schema.users.employeeId,
    };
    if (!ctx.user.storeId) return [];
    // Owners and system accounts are excluded even if legacy data happens to
    // share the storeId with the caller.
    const storeUsers = await db.select(baseSelect).from(schema.users)
      .where(and(
        eq(schema.users.storeId, ctx.user.storeId),
        eq(schema.users.role, "user")
      ))
      .orderBy(desc(schema.users.createdAt));
    // Defense in depth: keep a role/store check after data access in case
    // legacy data or a future query changes the SQL scope.
    const usersList = storeUsers.filter((user) => canViewStoreEmployee(ctx.user, user));
    
    const employeeIds = usersList
      .map((user) => user.employeeId)
      .filter((employeeId): employeeId is string => Boolean(employeeId));

    if (employeeIds.length === 0) {
      return usersList.map((user) => ({ ...user, employeeProfile: null, attendance: null }));
    }

    const employees = await db.select({
      id: schema.hrEmployees.id,
      storeId: schema.hrEmployees.storeId,
      name: schema.hrEmployees.name,
      jobTitle: schema.hrEmployees.jobTitle,
      departmentId: schema.hrEmployees.departmentId,
      status: schema.hrEmployees.status,
      isArchived: schema.hrEmployees.isArchived,
    }).from(schema.hrEmployees)
      .where(inArray(schema.hrEmployees.id, employeeIds));
    const departmentIds = employees
      .map((employee) => employee.departmentId)
      .filter((departmentId): departmentId is string => Boolean(departmentId));
    const departments = departmentIds.length > 0
      ? await db.select({ id: schema.hrDepartments.id, name: schema.hrDepartments.name })
        .from(schema.hrDepartments)
        .where(and(inArray(schema.hrDepartments.id, departmentIds), eq(schema.hrDepartments.storeId, ctx.user.storeId)))
      : [];
    const attendanceRecords = await db.select({
      employeeId: schema.hrAttendance.employeeId,
      date: schema.hrAttendance.date,
      status: schema.hrAttendance.status,
      checkInTime: schema.hrAttendance.checkInTime,
      checkOutTime: schema.hrAttendance.checkOutTime,
    }).from(schema.hrAttendance)
      .where(inArray(schema.hrAttendance.employeeId, employeeIds))
      .orderBy(desc(schema.hrAttendance.date));

    const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
    const departmentNameById = new Map(departments.map((department) => [department.id, department.name]));
    const today = businessDate();
    const latestAttendanceByEmployee = new Map<string, typeof attendanceRecords[number]>();
    const todayAttendanceByEmployee = new Map<string, typeof attendanceRecords[number]>();
    for (const record of attendanceRecords) {
      if (!latestAttendanceByEmployee.has(record.employeeId)) {
        latestAttendanceByEmployee.set(record.employeeId, record);
      }
      if (record.date === today) {
        todayAttendanceByEmployee.set(record.employeeId, record);
      }
    }

    return usersList.map((user) => {
      const employee = user.employeeId ? employeeById.get(user.employeeId) : null;
      // Defensive check: never expose an HR profile that belongs to another store.
      const safeEmployee = employee && employee.storeId === user.storeId ? employee : null;
      return {
        ...user,
        employeeProfile: safeEmployee ? {
          id: safeEmployee.id,
          name: safeEmployee.name,
          jobTitle: safeEmployee.jobTitle,
          departmentId: safeEmployee.departmentId,
          departmentName: safeEmployee.departmentId ? departmentNameById.get(safeEmployee.departmentId) || null : null,
          status: safeEmployee.status,
          isArchived: safeEmployee.isArchived,
        } : null,
        attendance: safeEmployee ? {
          today: todayAttendanceByEmployee.get(safeEmployee.id) || null,
          latest: latestAttendanceByEmployee.get(safeEmployee.id) || null,
        } : null,
      };
    });
  }),

  availableEmployeeProfiles: protectedProcedure.use(requireStoreAdmin()).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    const profiles = await db.select({
      id: schema.hrEmployees.id,
      name: schema.hrEmployees.name,
      jobTitle: schema.hrEmployees.jobTitle,
      departmentId: schema.hrEmployees.departmentId,
      status: schema.hrEmployees.status,
    }).from(schema.hrEmployees)
      .where(and(
        eq(schema.hrEmployees.storeId, storeId),
        eq(schema.hrEmployees.status, "active"),
        eq(schema.hrEmployees.isArchived, false),
      ))
      .orderBy(schema.hrEmployees.name);
    const linkedAccounts = await db.select({
      openId: schema.users.openId,
      employeeId: schema.users.employeeId,
    }).from(schema.users)
      .where(and(eq(schema.users.storeId, storeId), eq(schema.users.role, "user")));
    const linkedAccountByEmployeeId = new Map(
      linkedAccounts
        .filter((account): account is typeof account & { employeeId: string } => Boolean(account.employeeId))
        .map((account) => [account.employeeId, account.openId])
    );
    const departmentIds = profiles
      .map((profile) => profile.departmentId)
      .filter((departmentId): departmentId is string => Boolean(departmentId));
    const departments = departmentIds.length > 0
      ? await db.select({ id: schema.hrDepartments.id, name: schema.hrDepartments.name })
        .from(schema.hrDepartments)
        .where(and(inArray(schema.hrDepartments.id, departmentIds), eq(schema.hrDepartments.storeId, ctx.user.storeId)))
      : [];
    const departmentNameById = new Map(departments.map((department) => [department.id, department.name]));

    return profiles.map((profile) => ({
      ...profile,
      departmentName: profile.departmentId ? departmentNameById.get(profile.departmentId) || null : null,
      linkedAccountId: linkedAccountByEmployeeId.get(profile.id) || null,
    }));
  }),

  create: protectedProcedure.use(requireStoreAdmin()).input(z.object({
    username: z.string().trim().toLowerCase().min(3, "اسم المستخدم يجب أن يكون 3 أحرف على الأقل")
      .max(30, "اسم المستخدم طويل جداً")
      .regex(/^[a-zA-Z0-9_-]+$/, "اسم المستخدم يجب أن يحتوي على أحرف إنجليزية وأرقام وشرطة أو شرطة سفلية فقط"),
    password: newPasswordSchema,
    displayName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    role: z.enum(["admin", "user", "store_admin"]).default("user"),
    storeName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    logoUrl: z.string().optional(),
    employeeId: z.string().max(64).optional(),
    permissions: employeePermissionGrantsSchema.optional(),
  }).strict()).mutation(async ({ input, ctx }) => {
    // SECURITY (privilege escalation + store isolation): the store's staff
    // page creates regular employee accounts of the caller's store only, for
    // every caller role. Owner and platform accounts are created exclusively
    // from the super-admin panel (superAdmin.createUser).
    if (input.role !== "user") {
      throw new TRPCError({ code: "FORBIDDEN", message: "من هذه الصفحة تُنشأ حسابات موظفي المتجر فقط" });
    }
    if (!ctx.user.storeId) {
      throw new TRPCError({ code: "FORBIDDEN", message: "لا يوجد متجر مرتبط بحسابك" });
    }
    if (input.role === "user" && !input.employeeId) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "اختر ملف موظف نشطاً من الموارد البشرية قبل إنشاء حساب الدخول" });
    }
    if (input.role !== "user" && input.employeeId) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "تُربط ملفات الموارد البشرية بحسابات الموظفين العاديين فقط" });
    }
    if (input.role !== "user" && input.permissions) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "تُحدَّد الصلاحيات التفصيلية لحسابات الموظفين العاديين فقط" });
    }
    
    const [existing] = await db.select().from(schema.users).where(eq(schema.users.username, input.username));
    if (existing) return { success: false, message: "اسم المستخدم موجود مسبقاً" };
    
    // Hash password with bcrypt
    const hashedPassword = await bcrypt.hash(input.password, 12);
    const openId = `user-${nanoid()}`;
    // New employees start from the least-privilege sales profile. When the store
    // owner ticks permissions in the create dialog they are applied in the same
    // transaction (delegable keys only; owner-only flags always stay off).
    const employeePermissions = input.role === "user"
      ? buildNewEmployeePermissions(input.permissions)
      : createRestrictedEmployeePermissions();

    try {
      await db.transaction(async (tx) => {
        const employee = input.employeeId
          ? await assertEmployeeProfileCanBeLinked(tx, { employeeId: input.employeeId, storeId: ctx.user!.storeId })
          : null;
        await tx.insert(schema.users).values({
          openId,
          username: input.username,
          password: hashedPassword,
          displayName: input.displayName || employee?.name || input.username,
          role: input.role,
          isActive: true,
          storeName: input.storeName || null,
          logoUrl: input.logoUrl || null,
          storeId: ctx.user!.storeId,
          employeeId: input.employeeId || null,
        });
        await tx.insert(schema.userPermissions).values({
          id: nanoid(),
          userId: openId,
          ...employeePermissions,
        });
      });
    } catch (error) {
      const candidate = error as { code?: string; message?: string };
      if (candidate?.code === "ER_DUP_ENTRY" || candidate?.message?.includes("Duplicate entry")) {
        throw new TRPCError({ code: "CONFLICT", message: "اسم المستخدم موجود مسبقاً. اختر اسماً آخر" });
      }
      throw error;
    }
    
    // Audit log
    await logAuditEvent({
      userId: ctx.user.userId,
      storeId: ctx.user.storeId,
      action: 'user_created',
      resource: 'users',
      details: {
        createdUser: input.username,
        role: input.role,
        ...(input.role === "user" ? {
          permissionsSource: input.permissions ? "chosen_at_creation" : "default_baseline",
          grantedPermissions: enabledEmployeePermissionKeys(employeePermissions),
        } : {}),
      },
      ipAddress: (ctx.req as any)?.ip || 'unknown',
    });
    
    return { success: true, openId };
  }),

  update: protectedProcedure.use(requireStoreAdmin()).input(z.object({
    openId: z.string(),
    data: z.object({
      username: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      password: z.string().optional(),
      displayName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      role: z.enum(["admin", "user", "store_admin"]).optional(),
      isActive: z.boolean().optional(),
      storeName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
      logoUrl: z.string().optional(),
      employeeId: z.string().max(64).nullable().optional(),
    }),
  })).mutation(async ({ input, ctx }) => {
    // SECURITY: Fetch target user to validate permissions
    const [targetUser] = await db.select().from(schema.users).where(eq(schema.users.openId, input.openId));
    if (!targetUser) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'المستخدم غير موجود' });
    }

    // SECURITY (store isolation): only regular employee accounts of the
    // caller's own store, for every caller role. Owner/system accounts and
    // other stores are managed only from the super-admin panel.
    if (!canManageEmployeePermissions(ctx.user, targetUser)) {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'يمكنك تعديل حسابات موظفي متجرك فقط' });
    }

    // SECURITY: no role escalation from the store page; employees stay employees.
    if (input.data.role && input.data.role !== "user") {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'لا يمكن تغيير دور حساب الموظف من صفحة المتجر' });
    }
    
    const nextRole = input.data.role || targetUser.role;
    const nextEmployeeId = input.data.employeeId === undefined ? targetUser.employeeId : input.data.employeeId;
    if (input.data.employeeId === null && targetUser.role === "user") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن فصل حساب الموظف عن ملفه؛ اختر ملفاً نشطاً بديلاً عند الحاجة" });
    }
    if (nextRole === "user" && !nextEmployeeId && input.data.role === "user") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تحويل الحساب إلى موظف من دون ربطه بملف موارد بشرية نشط" });
    }
    if (nextRole !== "user" && input.data.employeeId) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "تُربط ملفات الموارد البشرية بحسابات الموظفين العاديين فقط" });
    }

    // SECURITY: Hash password if being updated
    const updateData: any = { ...input.data };
    if (updateData.password) {
      updateData.password = await bcrypt.hash(updateData.password, 12);
    }
    if (nextRole !== "user" && targetUser.employeeId) {
      updateData.employeeId = null;
    }

    await db.transaction(async (tx) => {
      if (input.data.employeeId) {
        await assertEmployeeProfileCanBeLinked(tx, {
          employeeId: input.data.employeeId,
          storeId: ctx.user!.storeId,
          excludingUserId: targetUser.openId,
        });
      }
      if (updateData.isActive === true && targetUser.employeeId) {
        await assertEmployeeProfileCanBeLinked(tx, {
          employeeId: targetUser.employeeId,
          storeId: ctx.user!.storeId,
          excludingUserId: targetUser.openId,
        });
      }
      await guardedPlatformAccountChange(tx, ctx.user, input.openId, updateData, "store_employee_identity_update", async guardedTx => {
        await guardedTx.update(schema.users).set(updateData).where(eq(schema.users.openId, input.openId));
      });
    });
    const securityStateChanged = input.data.password !== undefined ||
      input.data.role !== undefined || input.data.isActive !== undefined;
    if (securityStateChanged) {
      await revokePrincipalSessions(input.openId);
    }
    await clearPrincipalCache(input.openId);
    
    // Audit log
    await logAuditEvent({
      userId: ctx.user.userId,
      storeId: ctx.user.storeId,
      action: 'user_updated',
      resource: 'users',
      details: { targetUser: targetUser.username, changes: Object.keys(input.data) },
      ipAddress: (ctx.req as any)?.ip || 'unknown',
    });
    
    return { success: true };
  }),

  updateProfile: protectedProcedure.input(z.object({
    openId: z.string(),
    storeName: z.string().max(255).optional(),
    logoUrl: z.string().url().max(500).optional().or(z.literal("")),
  })).mutation(async ({ input, ctx }) => {
    // Users may update their own profile. A store owner may only update a
    // regular employee in their own store; system accounts always remain isolated.
    if (input.openId !== ctx.user.userId) {
      const [targetUser] = await db.select().from(schema.users)
        .where(eq(schema.users.openId, input.openId));
      if (!targetUser || !canManageEmployeePermissions(ctx.user, targetUser)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'ليس لديك صلاحية تعديل هذا الملف الشخصي' });
      }
    }
    const updateData: any = {};
    if (input.storeName !== undefined) updateData.storeName = input.storeName;
    if (input.logoUrl !== undefined) updateData.logoUrl = input.logoUrl;
    
    await db.update(schema.users).set(updateData).where(eq(schema.users.openId, input.openId));
    return { success: true };
  }),

  delete: protectedProcedure.use(requireStoreAdmin()).input(z.string()).mutation(async ({ input, ctx }) => {
    const [targetUser] = await db.select().from(schema.users).where(eq(schema.users.openId, input));
    if (!targetUser) return { success: false, message: "المستخدم غير موجود" };
    
    // SECURITY: Cannot delete yourself
    if (targetUser.openId === ctx.user.userId) {
      return { success: false, message: "لا يمكنك حذف حسابك الخاص" };
    }

    // SECURITY (store isolation): only regular employee accounts of the
    // caller's own store, for every caller role. Owner/system/root accounts
    // and other stores are never reachable from the store page.
    if (!canManageEmployeePermissions(ctx.user, targetUser)) {
      return { success: false, message: "يمكنك حذف حسابات موظفي متجرك فقط" };
    }
    
    await guardedPlatformAccountChange(db, ctx.user, input, { delete: true }, "store_employee_delete", async tx => {
      await tx.delete(schema.users).where(eq(schema.users.openId, input));
    });
    await revokePrincipalSessions(input);
    await clearPrincipalCache(input);
    
    // Audit log
    await logAuditEvent({
      userId: ctx.user.userId,
      storeId: ctx.user.storeId,
      action: 'user_deleted',
      resource: 'users',
      details: { deletedUser: targetUser.username, deletedRole: targetUser.role },
      ipAddress: (ctx.req as any)?.ip || 'unknown',
    });
    
    return { success: true };
  }),

  toggleActive: protectedProcedure.use(requireStoreAdmin()).input(z.string()).mutation(async ({ input, ctx }) => {
    const [targetUser] = await db.select().from(schema.users).where(eq(schema.users.openId, input));
    if (!targetUser) return { success: false, message: "المستخدم غير موجود" };
    
    // SECURITY: Cannot deactivate yourself
    if (targetUser.openId === ctx.user.userId) {
      return { success: false, message: "لا يمكنك تعطيل حسابك الخاص" };
    }

    // SECURITY (store isolation): same rule as delete.
    if (!canManageEmployeePermissions(ctx.user, targetUser)) {
      return { success: false, message: "يمكنك تفعيل أو تعطيل حسابات موظفي متجرك فقط" };
    }

    if (!targetUser.isActive && targetUser.employeeId) {
      await assertEmployeeProfileCanBeLinked(db, {
        employeeId: targetUser.employeeId,
        storeId: ctx.user.storeId,
        excludingUserId: targetUser.openId,
      });
    }
    
    await guardedPlatformAccountChange(db, ctx.user, input, { isActive: !targetUser.isActive }, "store_employee_status_toggle", async tx => {
      await tx.update(schema.users).set({ isActive: !targetUser.isActive }).where(eq(schema.users.openId, input));
    });
    await revokePrincipalSessions(input);
    await clearPrincipalCache(input);
    
    // Audit log
    await logAuditEvent({
      userId: ctx.user.userId,
      storeId: ctx.user.storeId,
      action: targetUser.isActive ? 'user_deactivated' : 'user_activated',
      resource: 'users',
      details: { targetUser: targetUser.username },
      ipAddress: (ctx.req as any)?.ip || 'unknown',
    });
    
    return { success: true, isActive: !targetUser.isActive };
  }),

  changePassword: protectedProcedure.use(passwordChangeRateLimit).input(z.object({
    currentPassword: z.string(),
    newPassword: newPasswordSchema,
  })).mutation(async ({ input, ctx }) => {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.openId, ctx.user.userId));
    if (!user) return { success: false, message: "المستخدم غير موجود" };
    
    // Verify current password
    let currentValid = false;
    const pwd = user.password || '';
    if (pwd.startsWith('$2')) {
      currentValid = await bcrypt.compare(input.currentPassword, pwd);
    } else {
      currentValid = pwd === input.currentPassword;
    }
    if (!currentValid) return { success: false, message: "كلمة المرور الحالية غير صحيحة" };
    
    // Hash new password
    const hashedNew = await bcrypt.hash(input.newPassword, 12);
    await guardedPlatformAccountChange(db, ctx.user, ctx.user.userId, { password: hashedNew }, "verified_self_password_change", async tx => {
      await tx.update(schema.users).set({ password: hashedNew }).where(eq(schema.users.openId, ctx.user.userId));
    });
    const revokedAt = await revokePrincipalSessions(ctx.user.userId);
    await clearPrincipalCache(ctx.user.userId);
    if (ctx.res) {
      setSessionCookie(ctx.res, generateToken({
        ...ctx.user,
        sessionId: undefined,
        sessionIssuedAt: Math.max(Date.now(), revokedAt + 1),
        credentialVersion: credentialVersion(hashedNew),
      }));
    }
    return { success: true };
  }),

  uploadLogo: protectedProcedure.use(requireStoreAdmin()).input(z.object({
    openId: z.string(),
    logoUrl: z.string(),
  })).mutation(async ({ input, ctx }) => {
    // Store owners may update a logo only for a manageable regular employee
    // in their own store. This prevents accidental access to system accounts.
    if (input.openId !== ctx.user.userId) {
      const [targetUser] = await db.select().from(schema.users).where(eq(schema.users.openId, input.openId));
      if (!targetUser || !canManageEmployeePermissions(ctx.user, targetUser)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'لا يمكنك تعديل مستخدمين من متجر آخر' });
      }
    }
    await db.update(schema.users).set({ logoUrl: input.logoUrl }).where(eq(schema.users.openId, input.openId));
    return { success: true };
  }),
});


export const permissionsRouter = router({
  get: protectedProcedure.input(z.object({ userId: z.string() }).optional()).query(async ({ input, ctx }) => {
    const targetUserId = input?.userId || ctx.user.userId;
    if (targetUserId !== ctx.user.userId) {
      if (ctx.user.role !== "admin" && ctx.user.role !== "store_admin" && ctx.user.role !== "root") {
        throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكنك عرض صلاحيات مستخدم آخر" });
      }

      const [targetUser] = await db.select().from(schema.users)
        .where(eq(schema.users.openId, targetUserId));
      if (!targetUser) {
        throw new TRPCError({ code: "NOT_FOUND", message: "المستخدم غير موجود" });
      }
      if (!canManageEmployeePermissions(ctx.user, targetUser)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكنك عرض صلاحيات مستخدم من متجر آخر" });
      }
    }

    return getPermissionSnapshot(targetUserId);
  }),

  save: protectedProcedure.use(requireStoreAdmin()).input(z.object({
    userId: z.string(),
    permissions: employeePermissionGrantsSchema,
  }).strict()).mutation(async ({ input, ctx }) => {
    const targetUserId = input.userId;
    // `false` owner-only values from historical editors are accepted only for
    // compatibility, then deliberately dropped. They neither grant nor erase
    // a legacy owner-only value on an existing row.
    const patch = pickDelegableEmployeePermissions(input.permissions);

    const savePermissions = async (tx: any) => {
      // Serialise first-save and update decisions for this employee. The
      // no-unique-index legacy table still needs a future data audit/migration,
      // but this prevents two normal save requests from racing on one user.
      const targetQuery: any = tx.select().from(schema.users)
        .where(eq(schema.users.openId, targetUserId));
      const lockedTargetQuery = typeof targetQuery.for === "function"
        ? targetQuery.for("update")
        : targetQuery; // Keeps lightweight test doubles compatible.
      const targetRows = typeof lockedTargetQuery.limit === "function"
        ? await lockedTargetQuery.limit(1)
        : await lockedTargetQuery;
      const [targetUser] = targetRows;
      if (!targetUser) {
        throw new TRPCError({ code: "NOT_FOUND", message: "المستخدم غير موجود" });
      }
      // Recheck inside the transaction while the target is locked: a target
      // cannot be switched to another store or an owner account mid-save.
      if (!canManageEmployeePermissions(ctx.user, targetUser)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكنك تعديل صلاحيات مستخدم من متجر آخر" });
      }

      const existingQuery: any = tx.select().from(schema.userPermissions)
        .where(eq(schema.userPermissions.userId, targetUserId));
      const lockedExistingQuery = typeof existingQuery.for === "function"
        ? existingQuery.for("update")
        : existingQuery;
      const existingRows = typeof lockedExistingQuery.limit === "function"
        ? await lockedExistingQuery.limit(1)
        : await lockedExistingQuery;
      const [existing] = existingRows;
      const baseline = createRestrictedEmployeePermissions();
      const changedKeys = DELEGABLE_EMPLOYEE_PERMISSION_KEYS.filter((key) => {
        const requested = patch[key];
        if (requested === undefined) return false;
        const current = existing ? existing[key] === true : baseline[key];
        return current !== requested;
      });
      const changedPatch = Object.fromEntries(changedKeys.map((key) => [key, patch[key]])) as
        Partial<Record<DelegableEmployeePermission, boolean>>;
      const grants = changedKeys.filter((key) => patch[key] === true);
      const revokes = changedKeys.filter((key) => patch[key] === false);

      if (existing && changedKeys.length > 0) {
        await tx.update(schema.userPermissions).set({
          ...changedPatch,
          updatedAt: new Date(),
        }).where(eq(schema.userPermissions.userId, targetUserId));
      } else if (!existing) {
        // Never rely on permissive database defaults. A first save begins at
        // the current restricted baseline and changes only supplied keys.
        await tx.insert(schema.userPermissions).values({
          id: nanoid(),
          userId: targetUserId,
          ...buildNewEmployeePermissions(patch),
        });
      }

      return { wrote: !existing || changedKeys.length > 0, grants, revokes, created: !existing };
    };
    // Drizzle always provides transaction in production. The direct fallback
    // is deliberately limited to old lightweight unit-test doubles, which do
    // not expose it; it does not weaken the deployed transaction/lock path.
    const transaction = (db as any).transaction;
    const result = await (typeof transaction === "function"
      ? transaction.call(db, savePermissions)
      : savePermissions(db));

    // Cache/session callbacks must happen after the primary transaction
    // commits, so rejected and rolled-back saves have no side effects.
    if (result.wrote) {
      clearPermissionsCache(targetUserId);
      await revokePrincipalSessions(targetUserId);
      await clearPrincipalCache(targetUserId);
      await logAuditEvent({
        userId: ctx.user.userId,
        storeId: ctx.user.storeId,
        action: "permission_changed",
        resource: "userPermissions",
        resourceId: targetUserId,
        details: { grants: result.grants, revokes: result.revokes, createdBaseline: result.created },
        ipAddress: (ctx.req as any)?.ip || "unknown",
      });
    }
    return { success: true };
  }),
});
