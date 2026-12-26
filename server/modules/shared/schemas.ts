import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Shared Zod Schemas with Strict Validation
 * 
 * All input schemas are centralized here with:
 * - Strict length limits (.min/.max)
 * - Trimming (.trim())
 * - XSS sanitization via .transform()
 * - Type-safe enums
 * 
 * These schemas are reused across all domain routers.
 */
import { z } from "zod";
import { STRING_LIMITS, PRODUCT_TYPES, CURRENCIES, PAGINATION } from "./constants";

// ==================== SANITIZATION ====================
/**
 * Sanitize a string to prevent XSS attacks.
 * Strips dangerous HTML characters while preserving Arabic text.
 */
function sanitize(value: string): string {
  return value
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
    .replace(/\\/g, "&#x5C;");
}

/**
 * Creates a sanitized string schema with min/max limits.
 */
function safeString(min: number, max: number) {
  return z.string().min(min).max(max).trim().transform(sanitize);
}

/**
 * Creates an optional sanitized string schema with max limit.
 */
function optionalSafeString(max: number) {
  return z.string().max(max).trim().transform(sanitize).optional();
}

/**
 * Safe string that allows empty (for optional fields that might be sent as "")
 */
function optionalSafeStringOrEmpty(max: number) {
  return z.string().max(max).trim().transform((v) => v === "" ? undefined : sanitize(v)).optional();
}

// ==================== COMMON SCHEMAS ====================

/** Product type enum */
export const productTypeSchema = z.enum(PRODUCT_TYPES);

/** Currency enum */
export const currencySchema = z.enum(CURRENCIES);

/** Pagination input */
export const paginationSchema = z.object({
  page: z.number().min(1).max(10000).default(PAGINATION.DEFAULT_PAGE).optional(),
  limit: z.number().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT).optional(),
}).optional();

/** Search input */
export const searchSchema = z.object({
  search: z.string().max(STRING_LIMITS.SEARCH_MAX).trim().optional(),
});

/** ID input (nanoid format) */
export const idSchema = z.string().min(1).max(30).trim();

/** Array of IDs for bulk operations */
export const bulkIdsSchema = z.array(idSchema).min(1).max(100);

// ==================== SALE SCHEMAS ====================

export const saleItemSchema = z.object({
  inventoryId: idSchema,
  productType: productTypeSchema.default("phone"),
  name: safeString(STRING_LIMITS.NAME_MIN, STRING_LIMITS.NAME_MAX),
  model: optionalSafeString(STRING_LIMITS.NAME_MAX),
  color: optionalSafeString(100),
  imei: optionalSafeString(STRING_LIMITS.IMEI_MAX),
  storage: optionalSafeString(50),
  quantity: z.number().int().min(1).max(10000).default(1),
  priceDinar: z.number().min(0).max(999_999_999).default(0),
  priceUSD: z.number().min(0).max(999_999_999).default(0),
});

export const createSaleSchema = z.object({
  sellerName: safeString(STRING_LIMITS.NAME_MIN, STRING_LIMITS.NAME_MAX),
  customerName: safeString(STRING_LIMITS.NAME_MIN, STRING_LIMITS.NAME_MAX),
  customerPhone: optionalSafeString(STRING_LIMITS.PHONE_MAX),
  saleDate: z.string().min(8).max(10).trim(),
  warrantyPeriod: z.string().max(20).default("none"),
  warrantyDays: z.number().int().min(0).max(3650).default(0),
  warrantyNotes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  items: z.array(saleItemSchema).min(1).max(50),
  userId: z.string().max(100).optional(),
  subtotalDinar: z.number().min(0).max(999_999_999).optional(),
  discountType: z.enum(["percentage", "fixed"]).optional(),
  discountValue: z.number().min(0).max(999_999_999).optional(),
  discountAmount: z.number().min(0).max(999_999_999).optional(),
});

export const updateSaleSchema = z.object({
  id: idSchema,
  sellerName: optionalSafeString(STRING_LIMITS.NAME_MAX),
  customerName: optionalSafeString(STRING_LIMITS.NAME_MAX),
  customerPhone: optionalSafeString(STRING_LIMITS.PHONE_MAX),
  saleDate: z.string().min(8).max(10).trim().optional(),
  warrantyPeriod: z.string().max(20).optional(),
  warrantyDays: z.number().int().min(0).max(3650).optional(),
  warrantyNotes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
});

// ==================== SUPPLIER SCHEMAS ====================

export const supplierSchema = z.object({
  name: safeString(STRING_LIMITS.NAME_MIN, STRING_LIMITS.NAME_MAX),
  phone: optionalSafeString(STRING_LIMITS.PHONE_MAX),
  email: z.string().email().max(STRING_LIMITS.EMAIL_MAX).trim().optional().or(z.literal("")),
  address: optionalSafeString(STRING_LIMITS.ADDRESS_MAX),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  preferredCurrency: currencySchema.default("USD"),
});

// ==================== INVENTORY SCHEMAS ====================

export const inventoryItemSchema = z.object({
  productType: productTypeSchema.default("phone"),
  name: safeString(STRING_LIMITS.NAME_MIN, STRING_LIMITS.NAME_MAX),
  model: optionalSafeString(STRING_LIMITS.NAME_MAX),
  color: optionalSafeString(100),
  imei: optionalSafeString(STRING_LIMITS.IMEI_MAX),
  storage: optionalSafeString(50),
  quantity: z.number().int().min(1).max(100000).default(1),
  minQuantity: z.number().int().min(0).max(100000).default(0),
  supplierId: z.string().max(30).optional(),
  purchaseCurrency: currencySchema.default("USD"),
  purchasePricePerUnit: z.number().min(0).max(999_999_999).default(0),
  purchasePriceDinar: z.number().min(0).max(999_999_999).default(0),
  purchasePriceUSD: z.number().min(0).max(999_999_999).default(0),
  salePriceDinar: z.number().min(0).max(999_999_999).default(0),
  salePriceUSD: z.number().min(0).max(999_999_999).default(0),
  barcode: optionalSafeString(STRING_LIMITS.BARCODE_MAX),
  sku: optionalSafeString(STRING_LIMITS.SKU_MAX),
  category: optionalSafeString(100),
  imageUrl: z.string().url().max(2000).optional().or(z.literal("")),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
});

// ==================== MAINTENANCE SCHEMAS ====================

export const createMaintenanceSchema = z.object({
  inventoryId: idSchema,
  purchaseId: z.string().max(30).optional(),
  type: z.enum(["screen", "battery", "software", "hardware", "other"]).default("other"),
  description: safeString(STRING_LIMITS.NAME_MIN, STRING_LIMITS.NOTES_MAX),
  estimatedCost: z.number().min(0).max(999_999_999).default(0),
  technicianName: optionalSafeString(STRING_LIMITS.NAME_MAX),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
});

// ==================== INSTALLMENT SCHEMAS ====================

export const createInstallmentSchema = z.object({
  customerName: safeString(STRING_LIMITS.NAME_MIN, STRING_LIMITS.NAME_MAX),
  customerPhone: optionalSafeString(STRING_LIMITS.PHONE_MAX),
  itemDescription: safeString(STRING_LIMITS.NAME_MIN, STRING_LIMITS.NAME_MAX),
  currency: z.enum(["IQD", "USD"]).default("IQD"),
  totalPrice: z.number().min(0).max(999_999_999),
  downPayment: z.number().min(0).max(999_999_999).default(0),
  numberOfMonths: z.number().int().min(1).max(120),
  startDate: z.string().min(8).max(10).trim(),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
});

// ==================== AUTH SCHEMAS ====================

export const loginSchema = z.object({
  username: z.string().min(STRING_LIMITS.USERNAME_MIN).max(STRING_LIMITS.USERNAME_MAX).trim(),
  password: z.string().min(STRING_LIMITS.PASSWORD_MIN).max(STRING_LIMITS.PASSWORD_MAX),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(STRING_LIMITS.PASSWORD_MIN).max(STRING_LIMITS.PASSWORD_MAX),
  newPassword: z.string().min(STRING_LIMITS.PASSWORD_MIN).max(STRING_LIMITS.PASSWORD_MAX),
});

// ==================== SETTINGS SCHEMAS ====================

export const updateSettingsSchema = z.object({
  storeNameArabic: optionalSafeString(STRING_LIMITS.NAME_MAX),
  storeNameEnglish: optionalSafeString(STRING_LIMITS.NAME_MAX),
  phone: optionalSafeString(STRING_LIMITS.PHONE_MAX),
  email: z.string().email().max(STRING_LIMITS.EMAIL_MAX).trim().optional().or(z.literal("")),
  address: optionalSafeString(STRING_LIMITS.ADDRESS_MAX),
  taxNumber: optionalSafeString(50),
  currency: currencySchema.optional(),
  exchangeRate: z.number().min(0).max(999_999_999).optional(),
  logoUrl: z.string().url().max(2000).optional().or(z.literal("")),
  invoiceNotes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  warrantyTerms: optionalSafeString(STRING_LIMITS.NOTES_MAX),
});

// ==================== EXPORT ====================
export { safeString, optionalSafeString, optionalSafeStringOrEmpty, sanitize };
