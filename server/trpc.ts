/**
 * Centralized tRPC Setup with Security Middleware
 * 
 * Role Hierarchy:
 * 1. admin - مدير النظام (Super Admin) - manages ALL stores
 * 2. store_admin - مدير المحل (Store Owner) - full access to their own store
 * 3. user - موظف (Employee) - limited access based on permissions
 * 
 * Procedures:
 * 1. publicProcedure - No auth required (login, register, health)
 * 2. protectedProcedure - Requires valid JWT + active subscription, injects ctx.user with storeId
 * 3. storeAdminProcedure - Requires store_admin or admin role (store management)
 * 4. superAdminProcedure - Requires admin role only (Super Admin dashboard)
 * 
 * ALL data queries in protectedProcedure automatically have access to:
 * - ctx.user.userId
 * - ctx.user.storeId (for data isolation)
 * - ctx.user.role
 * - ctx.user.name
 * 
 * Subscription Enforcement:
 * - protectedProcedure checks subscription status for store users
 * - admin role is EXEMPT from subscription checks (always has access)
 * - Frozen (suspended) stores get SUBSCRIPTION_SUSPENDED error
 * - Expired stores get SUBSCRIPTION_EXPIRED error
 * - Cancelled stores get SUBSCRIPTION_CANCELLED error
 */
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { Request, Response } from "express";
import { credentialVersion, credentialsMatch, isSessionActive, type TokenPayload } from "./auth";
import { db, schema, queryCache, CACHE_TTL, metricsCollector } from "./db";
import { pickEffectiveSubscription } from "./subscriptionEffective";
import { subscriptionAccessStatus } from "./subscriptionAccess";
import { eq } from "drizzle-orm";
import { isPinnedPlatformOwner, platformAccountGuardsEnabled } from "./platformIdentity";
import { notifyCommittedBusinessMutation } from "./businessFreshness";

// ==================== CONTEXT TYPE ====================
export interface TRPCContext {
  req: Request;
  res: Response;
  user: TokenPayload | null;
}

// ==================== TRPC INIT ====================
const t = initTRPC.context<TRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error, ctx }) {
    // Hide verbose Zod validation details in production
    const isProduction = process.env.NODE_ENV === "production";
    
    // SECURITY: Mask UNAUTHORIZED as NOT_FOUND for unauthenticated users
    // This prevents attackers from enumerating valid API routes by checking
    // if they get 401 (exists, needs auth) vs 404 (doesn't exist)
    // EXCEPTION: public auth endpoints (login) must return real error messages
    const errorPath = (shape.data as any)?.path || "";
    const isPublicAuthEndpoint = /(^|\.)(login|logout)$/.test(errorPath);
    const isUnauthEnumeration =
      (error.code === "UNAUTHORIZED" || error.code === "NOT_FOUND") &&
      !(ctx as any)?.user &&
      !isPublicAuthEndpoint;
    if (isUnauthEnumeration) {
      // Make it look EXACTLY like a nonexistent route error
      const path = (shape.data as any)?.path || "unknown";
      return {
        ...shape,
        code: -32004, // tRPC NOT_FOUND code
        message: `No procedure found on path "${path}"`,
        data: {
          ...shape.data,
          code: "NOT_FOUND",
          httpStatus: 404,
          stack: undefined,
        },
      };
    }
    
    // SECURITY: Mask internal server errors to prevent SQL/DB schema leakage
    let safeMessage = shape.message;
    if (isProduction && error.code === "BAD_REQUEST" && error.cause?.constructor?.name === "ZodError") {
      safeMessage = "بيانات غير صالحة";
    } else if (error.code === "INTERNAL_SERVER_ERROR" ||
               shape.message?.includes('Failed query') ||
               shape.message?.includes('insert into') ||
               shape.message?.includes('select ') ||
               shape.message?.includes('update ') ||
               shape.message?.includes('delete from') ||
               shape.message?.includes('ECONNREFUSED') ||
               shape.message?.includes('ER_')) {
      safeMessage = "حدث خطأ داخلي في الخادم";
    }
    
    return {
      ...shape,
      message: safeMessage,
      data: {
        ...shape.data,
        // SECURITY: Never expose stack traces in HTTP responses (even in dev)
        // Stack traces are still logged to console via onError handler
        stack: null,
        zodError: isProduction ? undefined : (shape.data as any).zodError,
      },
    };
  },
});

export const router = t.router;
export const middleware = t.middleware;

// ==================== PUBLIC PROCEDURE ====================
// No authentication required - use for login, register, public endpoints
export const publicProcedure = t.procedure;

// ==================== AUTH MIDDLEWARE ====================
const isAuthenticated = middleware(async ({ ctx, next }) => {
  if (!ctx.user) {
    // SECURITY: Throw NOT_FOUND instead of UNAUTHORIZED to prevent API enumeration
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "يجب تسجيل الدخول أولاً",
    });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user, // Now guaranteed non-null
    },
  });
});

const PRINCIPAL_CACHE_TTL_MS = 5_000;

export async function clearPrincipalCache(userId?: string) {
  await queryCache.invalidate(userId ? `principal:${userId}` : "principal:");
}

export async function resolveLivePrincipal(token: TokenPayload): Promise<TokenPayload> {
  if (!await isSessionActive(token)) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "SESSION_REVOKED" });
  }
  // Every user session is bound to the current password hash. A token without
  // that binding cannot be checked, so it is never accepted (a leaked signing
  // secret alone must not be enough to open an account).
  if (!token.credentialVersion) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "SESSION_CHANGED" });
  }
  const cacheKey = `principal:${token.userId}`;
  const cached = isPinnedPlatformOwner(token.userId) || platformAccountGuardsEnabled() ? null : await queryCache.get<TokenPayload>(cacheKey);
  if (cached) {
    if (cached.storeId !== token.storeId || cached.role !== token.role ||
        !credentialsMatch(token.credentialVersion, cached.credentialVersion)) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: "SESSION_CHANGED" });
    }
    // Cache account state, never another request's session identity.
    return { ...cached, sessionId: token.sessionId, sessionIssuedAt: token.sessionIssuedAt };
  }

  const [record] = await db.select({
    userId: schema.users.openId,
    storeId: schema.users.storeId,
    role: schema.users.role,
    name: schema.users.displayName,
    username: schema.users.username,
    userActive: schema.users.isActive,
    password: schema.users.password,
    storeActive: schema.stores.isActive,
  }).from(schema.users)
    .leftJoin(schema.stores, eq(schema.stores.id, schema.users.storeId))
    .where(eq(schema.users.openId, token.userId))
    .limit(1);

  if (!record || record.userActive !== true) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "SESSION_REVOKED" });
  }
  const liveCredentialVersion = credentialVersion(record.password);
  if (record.storeId !== token.storeId || record.role !== token.role ||
      !credentialsMatch(token.credentialVersion, liveCredentialVersion)) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "SESSION_CHANGED" });
  }
  if (record.role !== "admin" && record.role !== "root" && !isPinnedPlatformOwner(record.userId) && record.storeActive !== true) {
    throw new TRPCError({ code: "FORBIDDEN", message: "STORE_DISABLED" });
  }

  const principal: TokenPayload = {
    userId: record.userId,
    storeId: record.storeId,
    role: record.role,
    name: record.name || record.username || token.name,
    credentialVersion: liveCredentialVersion,
  };
  if (!isPinnedPlatformOwner(record.userId) && !platformAccountGuardsEnabled()) await queryCache.set(cacheKey, principal, PRINCIPAL_CACHE_TTL_MS);
  return { ...principal, sessionId: token.sessionId, sessionIssuedAt: token.sessionIssuedAt };
}

const hasLivePrincipal = middleware(async ({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND", message: "يجب تسجيل الدخول أولاً" });
  // Router createCaller() is an internal/test mechanism and has no Express headers.
  // Real HTTP requests always carry a headers object and must pass the live lookup.
  if (!(ctx.req as Partial<Request>).headers && !isPinnedPlatformOwner(ctx.user.userId) && !platformAccountGuardsEnabled()) {
    return next({ ctx: { ...ctx, user: ctx.user } });
  }
  try {
    const liveUser = await resolveLivePrincipal(ctx.user);
    return next({ ctx: { ...ctx, user: liveUser } });
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error("[Principal Check] Database error:", error);
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر التحقق من الجلسة" });
  }
});

// ==================== SUBSCRIPTION CHECK MIDDLEWARE ====================
// Checks if the store's subscription is active
// Admin (Super Admin) is ALWAYS exempt from subscription checks
const hasActiveSubscription = middleware(async ({ ctx, next }) => {
  if (!ctx.user) {
    // SECURITY: Throw NOT_FOUND instead of UNAUTHORIZED to prevent API enumeration
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "يجب تسجيل الدخول أولاً",
    });
  }

  // Admin (Super Admin) is ALWAYS exempt from subscription checks
  if (ctx.user.role === "admin" || ctx.user.role === "root" || isPinnedPlatformOwner(ctx.user.userId)) {
    return next({ ctx: { ...ctx, user: ctx.user } });
  }

  // Check subscription for the store
  const storeId = ctx.user.storeId;
  if (!storeId || storeId === "default") {
    // No store assigned - allow access (edge case)
    return next({ ctx: { ...ctx, user: ctx.user } });
  }

  try {
    // OPTIMIZED: Cache subscription lookups (1 min TTL)
    const cacheKey = `sub:${storeId}`;
    let subscription = await queryCache.get<any>(cacheKey);
    
    if (subscription === null) {
      // TEN-12: a store may hold several rows (trial, renewals); one rule picks the row that decides access.
      const dbSubs = await db
        .select()
        .from(schema.subscriptions)
        .where(eq(schema.subscriptions.storeId, storeId));
      subscription = pickEffectiveSubscription(dbSubs as any[]) || undefined;
      // Cache the result (even undefined means "no subscription")
      await queryCache.set(cacheKey, subscription, CACHE_TTL.SUBSCRIPTION);
    }

    // If no subscription exists, allow access (free tier / not yet set up)
    if (!subscription) {
      return next({ ctx: { ...ctx, user: ctx.user } });
    }

    // Check subscription status
    const status = subscriptionAccessStatus(subscription);
    if (status === "suspended") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "SUBSCRIPTION_SUSPENDED",
      });
    }

    if (status === "cancelled") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "SUBSCRIPTION_CANCELLED",
      });
    }

    // A stored expired state closes access even if its legacy date is absent/future.
    if (status === "expired") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "SUBSCRIPTION_EXPIRED",
      });
    }

  } catch (error) {
    // Re-throw TRPCErrors
    if (error instanceof TRPCError) {
      throw error;
    }
    // SECURITY: Fail-closed - deny access on database errors to prevent subscription bypass
    console.error("[Subscription Check] Database error:", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "خطأ في التحقق من الاشتراك. حاول مرة أخرى.",
    });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

// ==================== PROTECTED PROCEDURE ====================
// Requires valid JWT token + active subscription
// ctx.user is guaranteed to have: userId, storeId, role, name
const businessCommitHints = middleware(({ ctx, path, type, next }) =>
  notifyCommittedBusinessMutation(
    ctx.user && !["admin", "root"].includes(ctx.user.role) ? ctx.user.storeId : undefined, path, type, next,
  ));
export const protectedProcedure = t.procedure.use(isAuthenticated).use(hasLivePrincipal).use(hasActiveSubscription).use(businessCommitHints);

// Live session without the subscription gate: for session/profile endpoints
// that must still answer when the store's subscription has ended.
export const liveSessionProcedure = t.procedure.use(isAuthenticated).use(hasLivePrincipal);

// ==================== STORE ADMIN MIDDLEWARE ====================
// Allows store_admin (store owner) and admin (super admin) - for store management operations
const isStoreAdmin = middleware(async ({ ctx, next }) => {
  if (!ctx.user) {
    // SECURITY: Throw NOT_FOUND instead of UNAUTHORIZED to prevent API enumeration
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "يجب تسجيل الدخول أولاً",
    });
  }

  if (ctx.user.role !== "store_admin" && ctx.user.role !== "admin" && ctx.user.role !== "root") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "ليس لديك صلاحية للوصول لهذا القسم",
    });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

// ==================== STORE ADMIN PROCEDURE ====================
// Requires store_admin or admin role - for store-level management (user management, settings)
export const storeAdminProcedure = t.procedure.use(isAuthenticated).use(hasLivePrincipal).use(isStoreAdmin).use(hasActiveSubscription).use(businessCommitHints);

// Keep legacy name for backward compatibility
export const adminProcedure = storeAdminProcedure;
export const rootProcedure = storeAdminProcedure;

// ==================== SUPER ADMIN MIDDLEWARE ====================
// SECURITY NOTE: "superAdmin" in code = role "admin" in DB.
// DB roles: "admin" (platform-level super admin), "store_admin" (store owner), "user" (employee)
// This middleware gates platform-level super admin access (manages ALL stores).
const isSuperAdmin = middleware(async ({ ctx, next }) => {
  if (!ctx.user) {
    // SECURITY: Throw NOT_FOUND instead of UNAUTHORIZED to prevent API enumeration
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "يجب تسجيل الدخول أولاً",
    });
  }

  // "admin" role = platform super admin (NOT store_admin)
  if (ctx.user.role !== "admin" && !isPinnedPlatformOwner(ctx.user.userId)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "هذا القسم مخصص للمدير العام فقط",
    });
  }

  return next({
    ctx: {
      ...ctx,
      user: isPinnedPlatformOwner(ctx.user.userId) ? { ...ctx.user, role: "admin" } : ctx.user,
    },
  });
});

// ==================== SUPER ADMIN PROCEDURE ====================
// Requires admin role - can access ALL stores data (Super Admin dashboard)
// Note: NO subscription check for super admin - they always have access
export const superAdminProcedure = t.procedure.use(isAuthenticated).use(hasLivePrincipal).use(isSuperAdmin);
