import { z } from "zod";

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

// ==================== ZOD SCHEMAS ====================

// Product type enum used across the system
export const productTypeEnum = z.enum(["phone", "accessory", "spare_part", "other"]);

// Sale item schema - supports all product types
export const saleItemSchema = z.object({
  inventoryId: z.string(),
  productType: productTypeEnum.default("phone"),
  name: safeString, // product name
  model: safeStringOptional, // backward compat for phones
  color: safeStringOptional,
  imei: safeStringOptional, // only for phones
  storage: safeStringOptional, // only for phones
  quantity: z.number().default(1), // phones=1, accessories/spare_parts can be >1
  priceDinar: z.number().default(0), // total price (per unit * quantity)
  priceUSD: z.number().default(0),
});

export const createSaleSchema = z.object({
  sellerName: safeString,
  customerName: safeString,
  customerPhone: safeStringOptional,
  saleDate: z.string(),
  warrantyPeriod: z.string().default("none"),
  warrantyDays: z.number().default(0),
  warrantyNotes: safeStringOptional,
  notes: safeStringOptional,
  items: z.array(saleItemSchema),
  userId: z.string().optional(),
  // Discount fields
  subtotalDinar: z.number().optional(),
  discountType: z.enum(["percentage", "fixed"]).optional(),
  discountValue: z.number().optional(),
  discountAmount: z.number().optional(),
  // Payment & Sale Type
  paymentMethod: z.enum(["cash", "electronic"]).default("cash"),
  saleType: z.enum(["cash", "credit", "installment", "delivery"]).default("cash"),
  // Installment fields (required when saleType = "installment")
  installmentMonths: z.number().min(1).optional(),
  installmentDownPayment: z.number().min(0).optional(),
  // Delivery fields (required when saleType = "delivery")
  deliveryCompanyId: z.string().optional(),
  deliveryFee: z.number().min(0).optional(),
  // Electronic payment reference
  paymentReference: z.string().optional(),
});

export const updateSaleSchema = z.object({
  id: z.string(),
  sellerName: safeStringOptional,
  customerName: safeStringOptional,
  customerPhone: safeStringOptional,
  saleDate: z.string().optional(),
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
