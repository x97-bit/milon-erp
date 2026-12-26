import { bankDocumentSelection } from "../shared/v4bankSelection";
import { z } from "zod";
import { isCanonicalBusinessDate } from "../shared/businessDate";

// ==================== XSS SANITIZATION ====================
// Strip HTML tags and dangerous patterns from all user inputs
function sanitizeInput(value: string): string {
  return value
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<\/?[^>]+(>|$)/g, "") // Strip all HTML tags
    .replace(/javascript:/gi, "")
    .replace(/on\w+\s*=/gi, "") // onclick=, onerror=, etc.
    .replace(/data:text\/html/gi, "")
    .replace(/vbscript:/gi, "")
    .replace(/expression\s*\(/gi, "")
    .trim();
}

// Sanitized string type - use for all user-facing text inputs
export const safeString = z.string().transform(sanitizeInput);
export const safeStringOptional = z.string().optional().transform(v => v ? sanitizeInput(v) : v);
export { sanitizeInput };

// ==================== PARTIAL UPDATES ====================
// Zod 4 keeps `.default()` values inside `.partial()`: parsing `{ imageUrl }`
// with `inventoryItemSchema.partial()` returns `quantity: 1, salePriceDinar: 0,
// productType: "phone", ...`. An update must only carry the fields the caller
// sent, so update inputs unwrap every default and make each field optional.
// Validation of the values that ARE sent is unchanged.
type UpdateShape<T extends z.ZodRawShape> = {
  [K in keyof T]: z.ZodOptional<T[K] extends z.ZodDefault<infer Inner> ? Inner : T[K]>;
};

export function updateShape<T extends z.ZodRawShape>(shape: T): UpdateShape<T> {
  const out: Record<string, z.ZodTypeAny> = {};
  for (const [key, field] of Object.entries(shape)) {
    const inner = field instanceof z.ZodDefault ? (field.unwrap() as z.ZodTypeAny) : (field as z.ZodTypeAny);
    out[key] = inner.optional();
  }
  return out as UpdateShape<T>;
}

// ==================== ZOD SCHEMAS ====================

// Product type enum used across the system
export const productTypeEnum = z.enum(["phone", "accessory", "spare_part", "other"]);

// Sale item schema - supports all product types
export const saleItemSchema = z.object({
  inventoryId: z.string().min(1),
  expectedCatalogPriceDinar: z.number().int().min(0).max(2_147_483_647).optional(),
  productType: productTypeEnum.default("phone"),
  name: safeString, // product name
  model: safeStringOptional, // backward compat for phones
  color: safeStringOptional,
  imei: safeStringOptional, // only for phones
  storage: safeStringOptional, // only for phones
  quantity: z.number().int().min(1).max(100_000).default(1), // server verifies type and live stock
  priceDinar: z.number().int().min(0).max(2_000_000_000).default(0), // unit price
  priceUSD: z.number().min(0).max(10_000_000).default(0),
}).strict();

/** Edit of a posted sale line: only the fields sent, no injected defaults. */
export const saleItemUpdateSchema = z.object(updateShape(saleItemSchema.shape)).strict();

export const createSaleSchema = z.object({
  bank: bankDocumentSelection.optional(),
  guest: z.boolean().optional(),
  requestId: z.string().uuid().transform(value => value.toLowerCase()).optional(),
  customerBalanceVersion: z.string().min(1).max(256).optional(),
  sellerName: safeString,
  customerName: safeString,
  customerPhone: safeStringOptional.refine(value => !value || value.length <= 20, "رقم الهاتف طويل جداً"),
  customerProfileId: z.string().trim().min(1).max(64).nullable().optional(),
  saleDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"),
  warrantyPeriod: z.string().default("none"),
  warrantyDays: z.number().int().min(0).max(9999).default(0),
  warrantyNotes: safeStringOptional,
  notes: safeStringOptional,
  items: z.array(saleItemSchema).min(1).max(200),
  userId: z.string().optional(),
  // Discount fields
  subtotalDinar: z.number().int().min(0).max(2_147_483_647).optional(),
  discountType: z.enum(["percentage", "fixed"]).optional(),
  discountValue: z.number().int().min(0).max(2_147_483_647).optional(),
  discountAmount: z.number().int().min(0).max(2_147_483_647).optional(),
  // Payment & Sale Type
  paymentMethod: z.enum(["cash", "electronic"]).default("cash"),
  saleType: z.enum(["cash", "credit", "installment", "delivery", "partial"]).default("cash"),
  // Partial sale: integer IQD received now; the remainder becomes receivable debt.
  paidNow: z.number().int().min(1).max(2_000_000_000).optional(),
  // RPC-only account selector for a credit sale. It is intentionally not a
  // sales-table column: the persisted source link remains `linkedDebtId`.
  existingDebtId: z.string().min(1).optional(),
  // Installment fields (required when saleType = "installment")
  installmentMonths: z.number().int().min(1).max(2_147_483_647).optional(),
  installmentDownPayment: z.number().min(0).optional(),
  // Delivery fields (required when saleType = "delivery")
  deliveryCompanyId: z.string().trim().max(64).optional(),
  deliveryFee: z.number().int().min(0).max(2_147_483_647).optional(),
  // Electronic payment reference
  paymentReference: z.string().trim().max(100).optional(),
}).strict().superRefine((value, issue) => {
  // Financial prerequisites apply independently of customer rollout flags.
  if (value.saleType === "delivery" && !value.deliveryCompanyId) {
    issue.addIssue({ code: z.ZodIssueCode.custom, path: ["deliveryCompanyId"], message: "اختر شركة التوصيل" });
  }
  if (value.saleType === "installment" && value.installmentMonths === undefined) {
    issue.addIssue({ code: z.ZodIssueCode.custom, path: ["installmentMonths"], message: "أدخل عدد أشهر التقسيط" });
  }
  if (value.existingDebtId && value.saleType !== "credit" && value.saleType !== "partial") {
    issue.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["existingDebtId"],
      message: "اختيار حساب دين موجود متاح للبيع الآجل والجزئي فقط",
    });
  }
  if (value.saleType === "partial") {
    if (!value.paidNow) {
      issue.addIssue({ code: z.ZodIssueCode.custom, path: ["paidNow"], message: "المبلغ المدفوع الآن مطلوب للبيع الجزئي" });
    }
    if (value.installmentMonths !== undefined || value.installmentDownPayment !== undefined) {
      issue.addIssue({ code: z.ZodIssueCode.custom, path: ["installmentMonths"], message: "حقول التقسيط لا تُستخدم مع البيع الجزئي" });
    }
    if (value.deliveryCompanyId !== undefined || value.deliveryFee !== undefined) {
      issue.addIssue({ code: z.ZodIssueCode.custom, path: ["deliveryFee"], message: "حقول التوصيل لا تُستخدم مع البيع الجزئي" });
    }
  } else if (value.paidNow !== undefined) {
    issue.addIssue({ code: z.ZodIssueCode.custom, path: ["paidNow"], message: "المبلغ المدفوع الآن للبيع الجزئي فقط" });
  }
});

export const updateSaleSchema = z.object({
  id: z.string(),
  sellerName: safeStringOptional,
  customerName: safeStringOptional,
  customerPhone: safeStringOptional,
  customerProfileId: z.string().trim().min(1).max(64).nullable().optional(),
  saleDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
  warrantyPeriod: z.string().optional(),
  warrantyDays: z.number().optional(),
  warrantyNotes: safeStringOptional,
  notes: safeStringOptional,
});

export const supplierSchema = z.object({
  name: safeString,
  phone: safeStringOptional,
  email: safeStringOptional,
  address: safeStringOptional,
  notes: safeStringOptional,
  preferredCurrency: z.enum(["USD", "IQD"]).default("USD"),
});

/** Supplier edit: an omitted currency keeps the stored one (was reset to USD). */
export const supplierUpdateSchema = z.object(updateShape(supplierSchema.shape));

// Inventory item schema - supports all product types
export const inventoryItemSchema = z.object({
  productType: productTypeEnum.default("phone"),
  name: safeString, // product name (model for phones)
  model: safeStringOptional, // backward compat for phones
  color: safeStringOptional,
  imei: safeStringOptional, // only for phones
  storage: safeStringOptional, // only for phones
  quantity: z.number().default(1), // phones=1, others can be >1
  minQuantity: z.number().default(0), // low stock threshold
  supplierId: z.string().optional(),
  purchaseCurrency: z.enum(["USD", "IQD"]).default("USD"),
  purchasePricePerUnit: z.number().default(0), // price per unit in original currency
  purchasePriceDinar: z.number().default(0),
  purchasePriceUSD: z.number().default(0),
  salePriceDinar: z.number().default(0), // preset sale price
  salePriceUSD: z.number().default(0),
  barcode: safeStringOptional,
  sku: safeStringOptional,
  category: safeStringOptional,
  imageUrl: z.string().optional(), // product image URL - no sanitize (URL)
  notes: safeStringOptional,
});

// Helper to convert warranty period string to days
export function warrantyPeriodToDays(period: string): number {
  if (period === "20days") return 20;
  if (period === "1month") return 30;
  if (period === "3months") return 90;
  if (period === "6months") return 180;
  if (period === "1year") return 365;
  return 20;
}
