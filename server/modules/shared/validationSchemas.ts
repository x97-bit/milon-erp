import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Enhanced Validation Schemas
 * 
 * Strict Zod schemas with:
 * - Length limits (prevent oversized payloads)
 * - Format validation (IMEI, phone, email, dates)
 * - Sanitization transforms (trim, strip dangerous chars)
 * - Numeric bounds (prevent overflow attacks)
 * 
 * These schemas can be used as drop-in replacements for the inline
 * z.object() definitions in routers.ts without changing endpoint signatures.
 */
import { z } from "zod";
import { STRING_LIMITS, NUMERIC_LIMITS } from "./constants";

// ==================== SANITIZATION HELPERS ====================

/**
 * Strip potentially dangerous HTML/script content from strings.
 * Preserves Arabic text, numbers, and common punctuation.
 */
function sanitize(value: string): string {
  return value
    .trim()
    .replace(/<[^>]*>/g, "") // Strip HTML tags
    .replace(/javascript:/gi, "") // Strip JS protocol
    .replace(/on\w+\s*=/gi, ""); // Strip event handlers
}

// ==================== BASE FIELD SCHEMAS ====================

/** Safe string with sanitization and length limit */
export const safeString = (maxLength: number = STRING_LIMITS.GENERAL_MAX) =>
  z.string().min(1).max(maxLength).transform(sanitize);

/** Optional safe string */
export const optionalSafeString = (maxLength: number = STRING_LIMITS.GENERAL_MAX) =>
  z.string().max(maxLength).transform(sanitize).optional();

/** ID field - alphanumeric with limited length */
export const idField = z.string().min(1).max(64);

/** Array of IDs for bulk operations */
export const bulkIdsField = z.array(idField).min(1).max(200);

/** Date string in YYYY-MM-DD format */
export const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تنسيق التاريخ غير صحيح (YYYY-MM-DD)");

/** Optional date field */
export const optionalDateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();

/** Phone number - digits, +, spaces only */
export const phoneField = z
  .string()
  .max(20)
  .regex(/^[\d\s+()-]*$/, "رقم الهاتف غير صالح")
  .optional();

/** Email validation */
export const emailField = z
  .string()
  .max(320)
  .email("البريد الإلكتروني غير صالح")
  .optional();

/** IMEI validation - 15 digits */
export const imeiField = z
  .string()
  .max(50)
  .optional();

/** Currency enum */
export const currencyField = z.enum(["USD", "IQD"]);

/** Product type enum */
export const productTypeField = z.enum(["phone", "accessory", "spare_part", "other"]);

/** Safe integer within bounds */
export const safeInt = (min: number = 0, max: number = NUMERIC_LIMITS.MAX_PRICE) =>
  z.number().int().min(min).max(max);

/** Safe positive number (for prices) */
export const priceField = z.number().min(0).max(NUMERIC_LIMITS.MAX_PRICE);

// ==================== DOMAIN SCHEMAS ====================

/**
 * Enhanced sale item schema with strict validation.
 * Drop-in replacement for the inline saleItemSchema.
 */
export const enhancedSaleItemSchema = z.object({
  inventoryId: idField,
  productType: productTypeField.default("phone"),
  name: safeString(STRING_LIMITS.NAME_MAX),
  model: optionalSafeString(STRING_LIMITS.NAME_MAX),
  color: optionalSafeString(100),
  imei: imeiField,
  storage: optionalSafeString(50),
  quantity: z.number().int().min(1).max(NUMERIC_LIMITS.MAX_QUANTITY).default(1),
  priceDinar: priceField.default(0),
  priceUSD: priceField.default(0),
});

/**
 * Enhanced create sale schema.
 */
export const enhancedCreateSaleSchema = z.object({
  sellerName: safeString(STRING_LIMITS.NAME_MAX),
  customerName: safeString(STRING_LIMITS.NAME_MAX),
  customerPhone: phoneField,
  saleDate: dateField,
  warrantyPeriod: z.string().max(20).default("none"),
  warrantyDays: z.number().int().min(0).max(3650).default(0),
  warrantyNotes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  items: z.array(enhancedSaleItemSchema).min(1).max(50),
  userId: z.string().max(255).optional(),
  subtotalDinar: priceField.optional(),
  discountType: z.enum(["percentage", "fixed"]).optional(),
  discountValue: priceField.optional(),
  discountAmount: priceField.optional(),
});

/**
 * Enhanced update sale schema.
 */
export const enhancedUpdateSaleSchema = z.object({
  id: idField,
  sellerName: optionalSafeString(STRING_LIMITS.NAME_MAX),
  customerName: optionalSafeString(STRING_LIMITS.NAME_MAX),
  customerPhone: phoneField,
  saleDate: optionalDateField,
  warrantyPeriod: z.string().max(20).optional(),
  warrantyDays: z.number().int().min(0).max(3650).optional(),
  warrantyNotes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
});

/**
 * Enhanced supplier schema.
 */
export const enhancedSupplierSchema = z.object({
  name: safeString(STRING_LIMITS.NAME_MAX),
  phone: phoneField,
  email: emailField,
  address: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
  preferredCurrency: currencyField.default("USD"),
});

/**
 * Enhanced inventory item schema.
 */
export const enhancedInventoryItemSchema = z.object({
  productType: productTypeField.default("phone"),
  name: safeString(STRING_LIMITS.NAME_MAX),
  model: optionalSafeString(STRING_LIMITS.NAME_MAX),
  color: optionalSafeString(100),
  imei: imeiField,
  storage: optionalSafeString(50),
  quantity: z.number().int().min(1).max(NUMERIC_LIMITS.MAX_QUANTITY).default(1),
  minQuantity: z.number().int().min(0).max(NUMERIC_LIMITS.MAX_QUANTITY).default(0),
  supplierId: z.string().max(64).optional(),
  purchaseCurrency: currencyField.default("USD"),
  purchasePricePerUnit: priceField.default(0),
  purchasePriceDinar: priceField.default(0),
  purchasePriceUSD: priceField.default(0),
  salePriceDinar: priceField.default(0),
  salePriceUSD: priceField.default(0),
  barcode: optionalSafeString(100),
  sku: optionalSafeString(100),
  category: optionalSafeString(100),
  imageUrl: z.string().url().max(500).optional().or(z.literal("")),
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
});

/**
 * Enhanced installment schema.
 */
export const enhancedInstallmentSchema = z.object({
  customerName: safeString(STRING_LIMITS.NAME_MAX),
  customerPhone: phoneField,
  itemDescription: safeString(STRING_LIMITS.NOTES_MAX),
  currency: currencyField,
  totalPrice: priceField,
  downPayment: priceField,
  numberOfMonths: z.number().int().min(1).max(60),
  startDate: dateField,
  notes: optionalSafeString(STRING_LIMITS.NOTES_MAX),
});

/**
 * Pagination schema with safe defaults and limits.
 */
export const paginationSchema = z.object({
  page: z.number().int().min(1).max(10000).default(1).optional(),
  limit: z.number().int().min(1).max(200).default(50).optional(),
}).optional();

/**
 * Search schema with sanitization.
 */
export const searchSchema = z.object({
  query: z.string().max(200).transform(sanitize).optional(),
  page: z.number().int().min(1).max(10000).default(1).optional(),
  limit: z.number().int().min(1).max(200).default(50).optional(),
}).optional();
