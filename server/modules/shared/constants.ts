import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Shared Constants
 * 
 * All magic numbers and repeated string literals are centralized here.
 * This prevents inconsistencies and makes system-wide changes trivial.
 */

// ==================== PAGINATION ====================
export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_LIMIT: 100,
  MAX_LIMIT: 200,
  INVENTORY_LIMIT: 500,
  AUDIT_LOG_LIMIT: 50,
  INSTALLMENTS_LIMIT: 50,
} as const;

// ==================== RATE LIMITING ====================
export const RATE_LIMITS = {
  LOGIN_MAX_ATTEMPTS: 5,
  LOGIN_WINDOW_MS: 15 * 60 * 1000, // 15 minutes
  EXPORT_MAX_REQUESTS: 5,
  EXPORT_WINDOW_MS: 60 * 1000, // 1 minute
  BULK_MAX_REQUESTS: 10,
  BULK_WINDOW_MS: 60 * 1000, // 1 minute
  PASSWORD_CHANGE_MAX: 3,
  PASSWORD_CHANGE_WINDOW_MS: 60 * 60 * 1000, // 1 hour
} as const;

// ==================== WARRANTY ====================
export const WARRANTY_PERIODS: Record<string, number> = {
  "20days": 20,
  "1month": 30,
  "3months": 90,
  "6months": 180,
  "1year": 365,
  "none": 0,
} as const;

// ==================== INVOICE ====================
export const INVOICE_PREFIX = "SN";
export const INVOICE_PAD_LENGTH = 4;

// ==================== PRODUCT TYPES ====================
export const PRODUCT_TYPES = ["phone", "accessory", "spare_part", "other"] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

// ==================== CURRENCIES ====================
export const CURRENCIES = ["USD", "IQD"] as const;
export type Currency = (typeof CURRENCIES)[number];

// ==================== INVENTORY STATUS ====================
export const INVENTORY_STATUS = ["in_stock", "sold", "maintenance", "returned", "damaged"] as const;
export type InventoryStatus = (typeof INVENTORY_STATUS)[number];

// ==================== MAINTENANCE STATUS ====================
export const MAINTENANCE_STATUS = ["pending", "in_progress", "completed", "cancelled"] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUS)[number];

// ==================== INSTALLMENT STATUS ====================
export const INSTALLMENT_STATUS = ["active", "completed", "overdue", "cancelled"] as const;
export type InstallmentStatus = (typeof INSTALLMENT_STATUS)[number];

// ==================== USER ROLES ====================
export const USER_ROLES = ["admin", "store_admin", "user", "root"] as const;
export type UserRole = (typeof USER_ROLES)[number];

// ==================== SUBSCRIPTION STATUS ====================
export const SUBSCRIPTION_STATUS = ["active", "suspended", "cancelled", "expired"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUS)[number];

// ==================== STRING LIMITS ====================
export const STRING_LIMITS = {
  GENERAL_MAX: 500,
  NAME_MIN: 1,
  NAME_MAX: 255,
  PHONE_MAX: 20,
  EMAIL_MAX: 255,
  NOTES_MAX: 2000,
  ADDRESS_MAX: 500,
  IMEI_MIN: 15,
  IMEI_MAX: 17,
  PASSWORD_MIN: 4,
  PASSWORD_MAX: 128,
  USERNAME_MIN: 3,
  USERNAME_MAX: 50,
  SEARCH_MAX: 200,
  BARCODE_MAX: 50,
  SKU_MAX: 50,
} as const;

// ==================== NUMERIC LIMITS ====================
export const NUMERIC_LIMITS = {
  MAX_PRICE: 999_999_999, // ~1 billion (prevents overflow)
  MAX_QUANTITY: 100_000,
  MAX_MONTHS: 60,
  MAX_WARRANTY_DAYS: 3650, // 10 years
  MAX_DISCOUNT_PERCENT: 100,
} as const;

// ==================== SECURITY ====================
export const SECURITY = {
  BCRYPT_ROUNDS: 12,
  JWT_EXPIRY: "12h",
  COOKIE_NAME: "milon_session",
  COOKIE_MAX_AGE_MS: 7 * 24 * 60 * 60 * 1000, // 7 days
  MAX_BULK_DELETE: 100,
  MAX_BULK_IMPORT: 500,
} as const;

// ==================== CACHE TTL ====================
export const CACHE_TTL = {
  SUBSCRIPTION_MS: 60_000, // 1 minute
  STATS_MS: 30_000, // 30 seconds
  LIST_MS: 10_000, // 10 seconds
  PERMISSIONS_MS: 5 * 60_000, // 5 minutes
} as const;
