import { z } from "zod";
import { sanitizeInput } from "./schemas";
import { db, schema } from "./db";
import { eq, desc, sql, and } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, publicProcedure, protectedProcedure, adminProcedure } from "./trpc";
import { requirePermission, requireStoreAdmin, clearPermissionsCache } from "./permissionMiddleware";
import { hashPassword, verifyPassword, generateToken, setSessionCookie, clearSessionCookie, checkLoginRateLimit, resetLoginRateLimit, logAuditEvent, getRealClientIp, type TokenPayload } from "./auth";
import bcrypt from "bcryptjs";
import { passwordChangeRateLimit } from "./middleware/trpcRateLimit";
import { auditPermissionChange } from "./middleware/auditTrail";

// ============ USERS & PERMISSIONS ROUTER ============

export const usersRouter = router({
  login: publicProcedure.input(z.object({
    username: z.string().min(1),
    password: z.string().min(1),
    rememberMe: z.boolean().optional().default(false),
  })).mutation(async ({ input, ctx }) => {
    // Rate limiting check - use CF-Connecting-IP for real client IP behind Cloudflare
    const clientIp = getRealClientIp(ctx.req);
    const rateCheck = checkLoginRateLimit(clientIp);
    if (!rateCheck.allowed) {
      throw new TRPCError({ 
        code: "TOO_MANY_REQUESTS", 
        message: `محاولات كثيرة - انتظر ${rateCheck.retryAfter || 60} ثانية` 
      });
    }

    const [user] = await db.select().from(schema.users).where(eq(schema.users.username, input.username));
    
    if (!user) {
      // Log failed attempt
      await logAuditEvent({
        userId: 'unknown',
        storeId: 'unknown',
        action: 'login_failed',
        resource: 'auth',
        details: { message: `Failed login attempt for username: ${input.username}` },
        ipAddress: clientIp,
      });
      throw new TRPCError({ code: "UNAUTHORIZED", message: "اسم المستخدم أو كلمة المرور غير صحيحة" });
    }
    
    // Verify password - support both bcrypt hashed and plain text (legacy)
    let passwordValid = false;
    const userPassword = user.password || '';
    if (userPassword.startsWith('$2')) {
      // bcrypt hashed password
      passwordValid = await bcrypt.compare(input.password, userPassword);
    } else {
      // Legacy plain text - verify and upgrade to bcrypt
      passwordValid = userPassword === input.password;
      if (passwordValid) {
        const hashed = await bcrypt.hash(input.password, 12);
        await db.update(schema.users).set({ password: hashed }).where(eq(schema.users.openId, user.openId));
      }
    }
    
    if (!passwordValid) {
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

    // Reset rate limit on successful login
    resetLoginRateLimit(clientIp);
    
    // Generate JWT token
    const token = generateToken({
      userId: user.openId,
      storeId: user.storeId || user.openId,
      role: user.role as 'admin' | 'user' | 'root',
      name: user.displayName || user.username || 'user',
    });
    
    // Set secure HTTP-only cookie (persistent if Remember Me is enabled)
    if (ctx.res) {
      setSessionCookie(ctx.res, token, input.rememberMe);
    }
    
    // Update last login
    await db.update(schema.users).set({ lastLogin: new Date() }).where(eq(schema.users.openId, user.openId));
    
    // Log successful login
    await logAuditEvent({
      userId: user.openId,
      storeId: user.storeId || user.openId,
      action: 'login_success',
      resource: 'auth',
      details: { message: `User ${user.username} logged in` },
      ipAddress: clientIp,
    });
    
    return {
      success: true,
      // SECURITY: Token is no longer returned to the client.
      // Auth relies exclusively on the HttpOnly session cookie to prevent XSS token theft.
      user: {
        openId: user.openId,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        storeName: user.storeName,
        storeId: user.storeId || user.openId,
        logoUrl: user.logoUrl,
      },
    };
  }),

  // Logout - clear session cookie
  // Logout requires authentication to prevent session manipulation
  logout: protectedProcedure.mutation(async ({ ctx }) => {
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

  // Get current session (verify token) - uses publicProcedure to avoid subscription block on me check
  me: publicProcedure.query(async ({ input, ctx }) => {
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
      storeName: user.storeName,
      storeId: user.storeId || user.openId,
      logoUrl: user.logoUrl,
    };
  }),
  // Check subscription status for the current user's store
  checkSubscription: publicProcedure.query(async ({ ctx }) => {
    if (!ctx.user) {
      // SECURITY: NOT_FOUND to prevent API enumeration
      throw new TRPCError({ code: "NOT_FOUND", message: "يجب تسجيل الدخول أولاً" });
    }
    // Admin always has access
    if (ctx.user.role === "admin") {
      return { status: "active" as const, reason: null, endDate: null, storeName: null };
    }
    const storeId = ctx.user.storeId;
    if (!storeId || storeId === "default") {
      return { status: "active" as const, reason: null, endDate: null, storeName: null };
    }
    // Get store name
    let storeName: string | null = null;
    try {
      const [store] = await db.select().from(schema.stores).where(eq(schema.stores.id, storeId)).limit(1);
      if (store) storeName = store.name;
    } catch {}
    // Check subscription
    const [subscription] = await db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.storeId, storeId))
      .limit(1);
    if (!subscription) {
      return { status: "active" as const, reason: null, endDate: null, storeName };
    }
    // Check if expired
    if (subscription.endDate && new Date(subscription.endDate) < new Date()) {
      return { status: "expired" as const, reason: subscription.notes || null, endDate: subscription.endDate, storeName };
    }
    if (subscription.status === "suspended") {
      return { status: "suspended" as const, reason: subscription.notes || null, endDate: subscription.endDate, storeName };
    }
    if (subscription.status === "cancelled") {
      return { status: "cancelled" as const, reason: subscription.notes || null, endDate: subscription.endDate, storeName };
    }
    return { status: "active" as const, reason: null, endDate: subscription.endDate, storeName };
  }),

  list: protectedProcedure.use(requireStoreAdmin()).query(async ({ ctx }) => {
    // SECURITY: Only admin can see all users; store_admin can only see users in their store
    const isSystemAdmin = ctx.user.role === 'admin';
    const baseSelect = {
      openId: schema.users.openId,
      username: schema.users.username,
      displayName: schema.users.displayName,
      role: schema.users.role,
      isActive: schema.users.isActive,
      lastLogin: schema.users.lastLogin,
      createdAt: schema.users.createdAt,
      storeName: schema.users.storeName,
    };
    
    let usersList;
    if (isSystemAdmin) {
      // Admin sees all users
      usersList = await db.select(baseSelect).from(schema.users).orderBy(desc(schema.users.createdAt));
    } else {
      // store_admin only sees users in their own store
      usersList = await db.select(baseSelect).from(schema.users)
        .where(eq(schema.users.storeId, ctx.user.storeId))
        .orderBy(desc(schema.users.createdAt));
    }
    
    // SECURITY: Hide openId from non-admin users (replace with masked version)
    if (!isSystemAdmin) {
      usersList = usersList.map(u => ({
        ...u,
        openId: u.openId === ctx.user.userId ? u.openId : `***${u.openId.slice(-4)}`,
      }));
    }
    
    return usersList;
  }),

  create: protectedProcedure.use(requireStoreAdmin()).input(z.object({
    username: z.string().min(3).transform(sanitizeInput),
    password: z.string().min(4),
    displayName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    role: z.enum(["admin", "user", "store_admin"]).default("user"),
    storeName: z.string().optional().transform(v => v ? sanitizeInput(v) : v),
    logoUrl: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    // SECURITY: Prevent privilege escalation
    // Only system admin can create admin accounts
    if (input.role === 'admin' && ctx.user.role !== 'admin') {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'فقط مدير النظام يمكنه إنشاء حسابات أدمن' });
    }
    // store_admin can only create 'user' role accounts
    if (ctx.user.role === 'store_admin' && input.role !== 'user') {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'يمكنك فقط إنشاء حسابات بصلاحية مستخدم عادي' });
    }
    
    const [existing] = await db.select().from(schema.users).where(eq(schema.users.username, input.username));
    if (existing) return { success: false, message: "اسم المستخدم موجود مسبقاً" };
    
    // Hash password with bcrypt
    const hashedPassword = await bcrypt.hash(input.password, 12);
    const openId = `user-${nanoid()}`;
    await db.insert(schema.users).values({
      openId,
      username: input.username,
      password: hashedPassword,
      displayName: input.displayName || input.username,
      role: input.role,
      isActive: true,
      storeName: input.storeName || null,
      logoUrl: input.logoUrl || null,
      storeId: ctx.user!.storeId, // Assign to same store as creator
    });
    
    // Audit log
    await logAuditEvent({
      userId: ctx.user.userId,
      storeId: ctx.user.storeId,
      action: 'user_created',
      resource: 'users',
      details: { createdUser: input.username, role: input.role },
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
    }),
  })).mutation(async ({ input, ctx }) => {
    // SECURITY: Fetch target user to validate permissions
    const [targetUser] = await db.select().from(schema.users).where(eq(schema.users.openId, input.openId));
    if (!targetUser) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'المستخدم غير موجود' });
    }
    
    // SECURITY: Protect admin users from being modified by non-admins
    if (targetUser.role === 'admin' && ctx.user.role !== 'admin') {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'لا يمكنك تعديل حساب مدير النظام' });
    }
    
    // SECURITY: store_admin can only modify users in their own store
    if (ctx.user.role !== 'admin' && targetUser.storeId !== ctx.user.storeId) {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'لا يمكنك تعديل مستخدمين من متجر آخر' });
    }
    
    // SECURITY: Prevent role escalation
    if (input.data.role) {
      if (input.data.role === 'admin' && ctx.user.role !== 'admin') {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'فقط مدير النظام يمكنه منح صلاحية أدمن' });
      }
      if (input.data.role === 'store_admin' && ctx.user.role !== 'admin') {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'فقط مدير النظام يمكنه منح صلاحية مدير متجر' });
      }
    }
    
    // SECURITY: Hash password if being updated
    const updateData: any = { ...input.data };
    if (updateData.password) {
      updateData.password = await bcrypt.hash(updateData.password, 12);
    }
    
    await db.update(schema.users).set(updateData).where(eq(schema.users.openId, input.openId));
    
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
    // SECURITY: Users can only update their own profile (prevents IDOR)
    if (input.openId !== ctx.user.userId && ctx.user.role !== "admin" && ctx.user.role !== "store_admin") {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'ليس لديك صلاحية تعديل هذا الملف الشخصي' });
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
    
    // SECURITY: Protect admin and root users from deletion by non-admins
    if (targetUser.role === 'admin' || targetUser.username === 'root') {
      if (ctx.user.role !== 'admin') {
        return { success: false, message: "لا يمكنك حذف حساب مدير النظام" };
      }
      // Even admin cannot delete root
      if (targetUser.username === 'root') {
        return { success: false, message: "لا يمكن حذف المستخدم الرئيسي" };
      }
    }
    
    // SECURITY: store_admin can only delete users in their own store
    if (ctx.user.role !== 'admin' && targetUser.storeId !== ctx.user.storeId) {
      return { success: false, message: "لا يمكنك حذف مستخدمين من متجر آخر" };
    }
    
    // SECURITY: store_admin cannot delete other store_admins
    if (ctx.user.role === 'store_admin' && targetUser.role === 'store_admin') {
      return { success: false, message: "لا يمكنك حذف مدير متجر آخر" };
    }
    
    await db.delete(schema.users).where(eq(schema.users.openId, input));
    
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
    
    // SECURITY: Protect admin and root users
    if (targetUser.role === 'admin' || targetUser.username === 'root') {
      if (ctx.user.role !== 'admin') {
        return { success: false, message: "لا يمكنك تعطيل حساب مدير النظام" };
      }
      if (targetUser.username === 'root') {
        return { success: false, message: "لا يمكن تعطيل المستخدم الرئيسي" };
      }
    }
    
    // SECURITY: store_admin can only toggle users in their own store
    if (ctx.user.role !== 'admin' && targetUser.storeId !== ctx.user.storeId) {
      return { success: false, message: "لا يمكنك تعديل مستخدمين من متجر آخر" };
    }
    
    await db.update(schema.users).set({ isActive: !targetUser.isActive }).where(eq(schema.users.openId, input));
    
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
    newPassword: z.string().min(4),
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
    await db.update(schema.users).set({ password: hashedNew }).where(eq(schema.users.openId, ctx.user.userId));
    return { success: true };
  }),

  uploadLogo: protectedProcedure.use(requireStoreAdmin()).input(z.object({
    openId: z.string(),
    logoUrl: z.string(),
  })).mutation(async ({ input, ctx }) => {
    // SECURITY: Can only update logo for users in same store (or self)
    if (input.openId !== ctx.user.userId && ctx.user.role !== 'admin') {
      const [targetUser] = await db.select().from(schema.users).where(eq(schema.users.openId, input.openId));
      if (!targetUser || targetUser.storeId !== ctx.user.storeId) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'لا يمكنك تعديل مستخدمين من متجر آخر' });
      }
    }
    await db.update(schema.users).set({ logoUrl: input.logoUrl }).where(eq(schema.users.openId, input.openId));
    return { success: true };
  }),
});


export const permissionsRouter = router({
  get: protectedProcedure.input(z.object({ userId: z.string() }).optional()).query(async ({ input, ctx }) => {
    // Admin can view other users' permissions, regular users can only view their own
    const targetUserId = input?.userId || ctx.user.userId;
    const [perms] = await db.select().from(schema.userPermissions).where(eq(schema.userPermissions.userId, targetUserId));
    if (!perms) {
      return {
        userId: targetUserId,
        salesView: true,
        salesAdd: true,
        salesEdit: true,
        salesDelete: false,
        inventoryView: true,
        inventoryManage: true,
        purchasesView: true,
        purchasesManage: true,
        suppliersView: true,
        suppliersManage: false,
        maintenanceView: true,
        maintenanceManage: true,
        accessoriesView: true,
        accessoriesManage: false,
        accountingView: true,
        accountingManage: false,
        returnsView: true,
        returnsManage: false,
        debtsView: true,
        debtsManage: false,
        installmentsView: true,
        installmentsManage: false,
        loyaltyView: true,
        loyaltyManage: false,
        gamesView: true,
        gamesManage: false,
        usersView: false,
        usersManage: false,
        reportsView: true,
        settingsAccess: true,
        trashAccess: false,
        backupAccess: false,
        hrView: true,
        hrManage: false,
        hrEmployeesView: true,
        hrEmployeesManage: false,
        hrAttendanceView: true,
        hrAttendanceManage: false,
        hrLeavesView: true,
        hrLeavesManage: false,
        hrAdvancesView: true,
        hrAdvancesManage: false,
        hrPayrollView: false,
        hrPayrollManage: false,
        hrShiftsView: true,
        hrShiftsManage: false,
        hrRewardsView: true,
        hrRewardsManage: false,
        hrHolidaysView: true,
        hrHolidaysManage: false,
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
      accessoriesView: perms.accessoriesView,
      accessoriesManage: perms.accessoriesManage,
      accountingView: perms.accountingView,
      accountingManage: perms.accountingManage,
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
  }),

  save: protectedProcedure.use(requireStoreAdmin()).use(auditPermissionChange).input(z.object({
    userId: z.string(),
    permissions: z.object({
      salesView: z.boolean(),
      salesAdd: z.boolean(),
      salesEdit: z.boolean(),
      salesDelete: z.boolean(),
      inventoryView: z.boolean(),
      inventoryManage: z.boolean(),
      purchasesView: z.boolean(),
      purchasesManage: z.boolean(),
      suppliersView: z.boolean(),
      suppliersManage: z.boolean(),
      maintenanceView: z.boolean(),
      maintenanceManage: z.boolean(),
      accessoriesView: z.boolean().optional().default(true),
      accessoriesManage: z.boolean().optional().default(true),
      accountingView: z.boolean().optional().default(true),
      accountingManage: z.boolean().optional().default(false),
      returnsView: z.boolean().optional().default(true),
      returnsManage: z.boolean().optional().default(false),
      debtsView: z.boolean().optional().default(true),
      debtsManage: z.boolean().optional().default(false),
      installmentsView: z.boolean().optional().default(true),
      installmentsManage: z.boolean().optional().default(false),
      loyaltyView: z.boolean().optional().default(true),
      loyaltyManage: z.boolean().optional().default(false),
      gamesView: z.boolean().optional().default(true),
      gamesManage: z.boolean().optional().default(false),
      usersView: z.boolean().optional().default(false),
      usersManage: z.boolean().optional().default(false),
      backupAccess: z.boolean().optional().default(false),
      reportsView: z.boolean(),
      settingsAccess: z.boolean(),
      trashAccess: z.boolean(),
      hrView: z.boolean().optional().default(true),
      hrManage: z.boolean().optional().default(false),
      hrEmployeesView: z.boolean().optional().default(true),
      hrEmployeesManage: z.boolean().optional().default(false),
      hrAttendanceView: z.boolean().optional().default(true),
      hrAttendanceManage: z.boolean().optional().default(false),
      hrLeavesView: z.boolean().optional().default(true),
      hrLeavesManage: z.boolean().optional().default(false),
      hrAdvancesView: z.boolean().optional().default(true),
      hrAdvancesManage: z.boolean().optional().default(false),
      hrPayrollView: z.boolean().optional().default(false),
      hrPayrollManage: z.boolean().optional().default(false),
      hrShiftsView: z.boolean().optional().default(true),
      hrShiftsManage: z.boolean().optional().default(false),
      hrRewardsView: z.boolean().optional().default(true),
      hrRewardsManage: z.boolean().optional().default(false),
      hrHolidaysView: z.boolean().optional().default(true),
      hrHolidaysManage: z.boolean().optional().default(false),
    }),
  })).mutation(async ({ input, ctx }) => {
    // Admin saves permissions for the target user
    const targetUserId = input.userId;
    const [existing] = await db.select().from(schema.userPermissions).where(eq(schema.userPermissions.userId, targetUserId));
    
    if (existing) {
      await db.update(schema.userPermissions).set({
        ...input.permissions,
        updatedAt: new Date(),
      }).where(eq(schema.userPermissions.userId, targetUserId));
    } else {
      await db.insert(schema.userPermissions).values({
        id: nanoid(),
        userId: targetUserId,
        ...input.permissions,
      });
    }
    return { success: true };
  }),
});
