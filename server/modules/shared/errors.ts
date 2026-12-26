import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Custom Error Classes
 * 
 * Structured error handling with typed error codes for consistent
 * error reporting, logging, and client-side handling.
 */
import { TRPCError } from "@trpc/server";

// ==================== ERROR CODES ====================
export const ERROR_CODES = {
  // Authentication
  AUTH_INVALID_CREDENTIALS: "AUTH_INVALID_CREDENTIALS",
  AUTH_ACCOUNT_DISABLED: "AUTH_ACCOUNT_DISABLED",
  AUTH_SESSION_EXPIRED: "AUTH_SESSION_EXPIRED",
  AUTH_RATE_LIMITED: "AUTH_RATE_LIMITED",

  // Authorization
  AUTHZ_INSUFFICIENT_PERMISSIONS: "AUTHZ_INSUFFICIENT_PERMISSIONS",
  AUTHZ_STORE_MISMATCH: "AUTHZ_STORE_MISMATCH",
  AUTHZ_RLS_VIOLATION: "AUTHZ_RLS_VIOLATION",

  // Subscription
  SUB_SUSPENDED: "SUBSCRIPTION_SUSPENDED",
  SUB_EXPIRED: "SUBSCRIPTION_EXPIRED",
  SUB_CANCELLED: "SUBSCRIPTION_CANCELLED",

  // Business Logic
  BIZ_DUPLICATE_IMEI: "BIZ_DUPLICATE_IMEI",
  BIZ_INSUFFICIENT_STOCK: "BIZ_INSUFFICIENT_STOCK",
  BIZ_RECORD_NOT_FOUND: "BIZ_RECORD_NOT_FOUND",
  BIZ_INVALID_STATE_TRANSITION: "BIZ_INVALID_STATE_TRANSITION",
  BIZ_PAYMENT_EXCEEDS_DEBT: "BIZ_PAYMENT_EXCEEDS_DEBT",

  // Validation
  VAL_INVALID_INPUT: "VAL_INVALID_INPUT",
  VAL_FIELD_TOO_LONG: "VAL_FIELD_TOO_LONG",
  VAL_FIELD_REQUIRED: "VAL_FIELD_REQUIRED",

  // System
  SYS_DATABASE_ERROR: "SYS_DATABASE_ERROR",
  SYS_CACHE_ERROR: "SYS_CACHE_ERROR",
  SYS_EXTERNAL_SERVICE: "SYS_EXTERNAL_SERVICE",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

// ==================== BASE APP ERROR ====================
/**
 * Base application error with structured metadata.
 * Use this for internal error tracking and logging.
 */
export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly metadata?: Record<string, unknown>;

  constructor(
    message: string,
    code: ErrorCode,
    statusCode: number = 500,
    isOperational: boolean = true,
    metadata?: Record<string, unknown>
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    this.metadata = metadata;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

// ==================== TRPC ERROR FACTORIES ====================
/**
 * Factory functions that create properly typed TRPCErrors.
 * These ensure consistent error messages and codes across the system.
 */

export function unauthorizedError(message?: string): TRPCError {
  return new TRPCError({
    code: "UNAUTHORIZED",
    message: message || "يجب تسجيل الدخول أولاً",
  });
}

export function forbiddenError(message?: string): TRPCError {
  return new TRPCError({
    code: "FORBIDDEN",
    message: message || "ليس لديك صلاحية للوصول لهذا القسم",
  });
}

export function notFoundError(resource: string): TRPCError {
  return new TRPCError({
    code: "NOT_FOUND",
    message: `${resource} غير موجود`,
  });
}

export function conflictError(message: string): TRPCError {
  return new TRPCError({
    code: "CONFLICT",
    message,
  });
}

export function rateLimitError(): TRPCError {
  return new TRPCError({
    code: "TOO_MANY_REQUESTS",
    message: "محاولات كثيرة - انتظر قليلاً",
  });
}

export function validationError(message: string): TRPCError {
  return new TRPCError({
    code: "BAD_REQUEST",
    message,
  });
}

export function internalError(message?: string): TRPCError {
  return new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: message || "حدث خطأ داخلي - حاول مرة أخرى",
  });
}
